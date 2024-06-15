import test from 'node:test';
import assert from 'node:assert/strict';
import domainProxy from './reverse-proxy-domain.js';
import singleProxy from './reverse-proxy.js';

/** 替换全局 fetch，返回已发出的请求地址与恢复函数 */
function stubFetch(respond = () => new Response('ok')) {
  const urls = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (input) => {
    urls.push(String(input.url));
    return respond(input);
  };
  return { urls, restore: () => { globalThis.fetch = original; } };
}

function request(url, headers = {}) {
  return new Request(url, { headers });
}

test('单站点反代透传方法、查询串与自定义头', async () => {
  const seen = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => {
    const request = input instanceof Request ? input : null;
    seen.push({
      url: String(request ? request.url : input),
      method: request ? request.method : init.method,
      headers: new Headers(request ? request.headers : init.headers),
    });
    return new Response('ok');
  };
  try {
    // 请求体透传需要 Node 的 duplex 选项，只能在 Cloudflare 运行时验证，这里只覆盖方法与头
    const response = await singleProxy.fetch(
      new Request('https://proxy.example.com/api?q=1', {
        method: 'DELETE',
        headers: { 'x-trace': 'abc', 'content-type': 'text/plain' },
      }),
      { upstream_url: 'https://example.com' },
    );
    assert.equal(response.status, 200);
    assert.equal(seen[0].url, 'https://example.com/api?q=1');
    assert.equal(seen[0].method, 'DELETE');
    assert.equal(seen[0].headers.get('x-trace'), 'abc');
    assert.equal(seen[0].headers.get('content-type'), 'text/plain');
  } finally { globalThis.fetch = original; }
});

test('泛域名反代按 host 前缀选择上游', async () => {
  const stub = stubFetch();
  try {
    const response = await domainProxy.fetch(
      request('https://github.example.com/a/b?x=1'),
      { '@github': 'https://github.com' },
    );
    assert.equal(response.status, 200);
    assert.deepEqual(stub.urls, ['https://github.com/a/b?x=1']);
  } finally { stub.restore(); }
});

test('上游地址带结尾斜杠时不产生双斜杠', async () => {
  const stub = stubFetch();
  try {
    await domainProxy.fetch(request('https://gh.example.com/owner/repo'), { '@gh': 'https://github.com/' });
    assert.deepEqual(stub.urls, ['https://github.com/owner/repo']);
  } finally { stub.restore(); }
});

test('未配置的前缀返回 404 且不请求上游', async () => {
  const stub = stubFetch();
  try {
    const response = await domainProxy.fetch(request('https://unknown.example.com/'), { '@github': 'https://github.com' });
    assert.equal(response.status, 404);
    assert.deepEqual(stub.urls, []);
  } finally { stub.restore(); }
});

test('全局 blocked_region 命中返回 403', async () => {
  const stub = stubFetch();
  try {
    const response = await domainProxy.fetch(
      request('https://github.example.com/', { 'cf-ipcountry': 'CN' }),
      { '@github': 'https://github.com', blocked_region: 'US, CN' },
    );
    assert.equal(response.status, 403);
    assert.deepEqual(stub.urls, []);
  } finally { stub.restore(); }
});

test('仅有分域名 blocked_region 时命中返回 403', async () => {
  const stub = stubFetch();
  try {
    const response = await domainProxy.fetch(
      request('https://github.example.com/', { 'cf-ipcountry': 'CN' }),
      { '@github': 'https://github.com', '@blocked_region@github': 'CN' },
    );
    assert.equal(response.status, 403);
    assert.deepEqual(stub.urls, []);
  } finally { stub.restore(); }
});

test('分域名 blocked_region 不影响其他前缀', async () => {
  const stub = stubFetch();
  try {
    const response = await domainProxy.fetch(
      request('https://github.example.com/x', { 'cf-ipcountry': 'CN' }),
      { '@github': 'https://github.com', '@blocked_region@gitlab': 'CN' },
    );
    assert.equal(response.status, 200);
    assert.deepEqual(stub.urls, ['https://github.com/x']);
  } finally { stub.restore(); }
});

test('仅有分域名 blocked_ip 时命中返回 403 且不请求上游', async () => {
  const stub = stubFetch();
  try {
    const response = await domainProxy.fetch(
      request('https://github.example.com/', { 'cf-connecting-ip': '9.9.9.9' }),
      { '@github': 'https://github.com', '@blocked_ip@github': '1.1.1.1,9.9.9.9' },
    );
    assert.equal(response.status, 403);
    assert.deepEqual(stub.urls, []);
  } finally { stub.restore(); }
});

test('缺少国家头且未配置黑名单时正常转发', async () => {
  const stub = stubFetch();
  try {
    const response = await domainProxy.fetch(request('https://github.example.com/'), { '@github': 'https://github.com' });
    assert.equal(response.status, 200);
  } finally { stub.restore(); }
});

test('上游异常返回 502 而不是抛出', async () => {
  const stub = stubFetch(() => { throw new Error('connreset'); });
  try {
    const response = await domainProxy.fetch(request('https://github.example.com/'), { '@github': 'https://github.com' });
    assert.equal(response.status, 502);
  } finally { stub.restore(); }
});

test('单站点反代保留 upstream_url 的路径前缀', async () => {
  const stub = stubFetch();
  try {
    await singleProxy.fetch(
      request('https://proxy.example.com/x/y?q=1'),
      { upstream_url: 'https://example.com/base/' },
    );
    assert.deepEqual(stub.urls, ['https://example.com/base/x/y?q=1']);
  } finally { stub.restore(); }
});

test('单站点反代未设置 upstream_url 时返回 503', async () => {
  const response = await singleProxy.fetch(request('https://proxy.example.com/'), {});
  assert.equal(response.status, 503);
  assert.match(await response.text(), /upstream_url/);
});

test('单站点反代 upstream_url 格式错误时返回 503', async () => {
  const response = await singleProxy.fetch(request('https://proxy.example.com/'), { upstream_url: 'not-a-url' });
  assert.equal(response.status, 503);
  assert.match(await response.text(), /格式错误/);
});

test('单站点反代 blocked_ip 命中返回 403', async () => {
  const stub = stubFetch();
  try {
    const response = await singleProxy.fetch(
      request('https://proxy.example.com/', { 'cf-connecting-ip': '1.1.1.1' }),
      { upstream_url: 'https://example.com', blocked_ip: '1.1.1.1' },
    );
    assert.equal(response.status, 403);
  } finally { stub.restore(); }
});

test('单站点反代上游异常返回 502', async () => {
  const stub = stubFetch(() => { throw new Error('timeout'); });
  try {
    const response = await singleProxy.fetch(request('https://proxy.example.com/'), { upstream_url: 'https://example.com' });
    assert.equal(response.status, 502);
  } finally { stub.restore(); }
});
