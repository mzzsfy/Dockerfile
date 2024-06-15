import test from 'node:test';
import assert from 'node:assert/strict';
import worker from './custom-common-image.js';

function stubFetch(respond = () => new Response('ok')) {
  const urls = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (input) => {
    urls.push(typeof input === 'string' ? input : String(input.url));
    return respond(input);
  };
  return { urls, restore: () => { globalThis.fetch = original; } };
}

test('路径前缀映射到对应上游', async () => {
  const stub = stubFetch();
  try {
    await worker.fetch(new Request('https://mirror.example.com/ubuntu/dists/jammy/Release'));
    assert.deepEqual(stub.urls, ['http://archive.ubuntu.com/ubuntu/dists/jammy/Release']);
  } finally { stub.restore(); }
});

test('带替换段的路径保留替换后的前缀', async () => {
  const stub = stubFetch();
  try {
    await worker.fetch(new Request('https://mirror.example.com/ubuntu/security/dists/jammy/Release'));
    assert.deepEqual(stub.urls, ['http://security.ubuntu.com/ubuntu/dists/jammy/Release']);
  } finally { stub.restore(); }
});

test('pypi 与 rust 只剥离自身前缀', async () => {
  const stub = stubFetch();
  try {
    await worker.fetch(new Request('https://mirror.example.com/pypi/simple/requests/'));
    await worker.fetch(new Request('https://mirror.example.com/rust/dist/channel-rust-stable.toml'));
    assert.deepEqual(stub.urls, [
      'https://pypi.org/simple/requests/',
      'https://static.rust-lang.org/dist/channel-rust-stable.toml',
    ]);
  } finally { stub.restore(); }
});

test('前缀必须按路径段匹配，/ubuntux 不透传', async () => {
  const stub = stubFetch();
  try {
    for (const path of ['/ubuntux/foo', '/debianx/foo', '/centos-plus/foo']) {
      const response = await worker.fetch(new Request('https://mirror.example.com' + path));
      assert.equal(response.status, 404, path);
    }
    assert.deepEqual(stub.urls, []);
  } finally { stub.restore(); }
});

test('不把 cookie 与 authorization 转给第三方明文上游', async () => {
  const seen = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => { seen.push(new Headers(init.headers)); return new Response('ok'); };
  try {
    await worker.fetch(new Request('https://mirror.example.com/debian/dists/x', {
      headers: { cookie: 'session=secret', authorization: 'Bearer tok', accept: 'text/plain', 'user-agent': 'apt' },
    }));
    assert.equal(seen[0].get('cookie'), null);
    assert.equal(seen[0].get('authorization'), null);
    assert.equal(seen[0].get('accept'), 'text/plain');
    assert.equal(seen[0].get('user-agent'), 'apt');
  } finally { globalThis.fetch = original; }
});

test('查询串透传，上游失败返回 502', async () => {
  const ok = stubFetch();
  try {
    await worker.fetch(new Request('https://mirror.example.com/debian/dists/bullseye/Release?x=1'));
    assert.deepEqual(ok.urls, ['http://ftp.debian.org/debian/dists/bullseye/Release?x=1']);
  } finally { ok.restore(); }
  const bad = stubFetch(() => { throw new Error('connreset'); });
  try {
    const response = await worker.fetch(new Request('https://mirror.example.com/debian/'));
    assert.equal(response.status, 502);
  } finally { bad.restore(); }
});
