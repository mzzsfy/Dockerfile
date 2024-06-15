// 单站点反代：upstream_url 指定上游站点，blocked_region / blocked_ip 为逗号分隔的黑名单

/** 逗号分隔的黑名单，忽略空白项，统一大写比较 */
function blockedList(value) {
  return String(value || '')
    .split(',')
    .map((item) => item.trim().toUpperCase())
    .filter(Boolean);
}

function denied() {
  return new Response('Access denied: Your region or IP is blocked.', { status: 403 });
}

export default {
  async fetch(request, env) {
    const region = (request.headers.get('cf-ipcountry') || '').toUpperCase();
    const ip = (request.headers.get('cf-connecting-ip') || '').toUpperCase();
    if (blockedList(env['blocked_region']).includes(region)) {
      return denied();
    }
    if (blockedList(env['blocked_ip']).includes(ip)) {
      return denied();
    }
    if (!env['upstream_url']) {
      return new Response('环境变量upstream_url未设置,格式：https://xxxx.com', {status: 503});
    }
    let upstream;
    try {
      upstream = new URL(env['upstream_url']);
    } catch (error) {
      return new Response('环境变量upstream_url格式错误,格式：https://xxxx.com', {status: 503});
    }
    const url = new URL(request.url);
    // 保留 upstream_url 自带的路径前缀，避免配置 https://example.com/base 时前缀被丢弃
    upstream.pathname = upstream.pathname.replace(/\/+$/, '') + url.pathname;
    upstream.search = url.search;
    try {
      return await fetch(new Request(upstream, {
        body: request.body,
        headers: request.headers,
        method: request.method,
        redirect: request.redirect,
      }));
    } catch (error) {
      return new Response(`Bad Gateway: ${error.message}`, { status: 502 });
    }
  },
};
