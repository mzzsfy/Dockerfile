// 泛域名反代
// 在环境变量中定义 `@<前缀>=<上游地址>`，例如 @github=https://github.com，
// 访问 https://github.<根域名>/path 时反代到 https://github.com/path。
// blocked_region 屏蔽地区，逗号分隔；blocked_ip 屏蔽来源 IP，逗号分隔。
// `@blocked_region@<前缀>` / `@blocked_ip@<前缀>` 只对该前缀的请求生效，与全局规则叠加。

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
    const url = new URL(request.url);
    const name = url.hostname.split('.')[0];
    const target = env['@' + name];
    if (!target) {
      return new Response('Not Found', { status: 404 });
    }
    const region = (request.headers.get('cf-ipcountry') || '').toUpperCase();
    const ip = (request.headers.get('cf-connecting-ip') || '').toUpperCase();
    const regionBlocked = [env['blocked_region'], env['@blocked_region@' + name]];
    const ipBlocked = [env['blocked_ip'], env['@blocked_ip@' + name]];
    if (regionBlocked.some((value) => blockedList(value).includes(region))) {
      return denied();
    }
    if (ipBlocked.some((value) => blockedList(value).includes(ip))) {
      return denied();
    }
    const upstream = target.replace(/\/+$/, '') + url.pathname + url.search;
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
