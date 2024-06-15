# CloudFlare worker 相关脚本

- [docker 镜像加速仓库](./docker-image.js) 支持泛域名和单域名仓库前缀两种模式
- [聚合通用加速仓库](./custom-common-image.js) 用于 apt yum pipy 等依赖下载加速 [泛域名版本](./custom-common-image-domain.js)
- [通用反代](./reverse-proxy.js) 通过环境变量控制,反代任意网站,支持 ip,地域黑名单 [泛域名版本](./reverse-proxy-domain.js)
- [vless+ws](./vless-ws.js) 上游直连 [上游为 socks5 使用这个](./vless-ws-socks5upstream.js)

[泛域名教程.md](./泛域名教程.md)

## reverse-proxy.js / reverse-proxy-domain.js

两个文件都是无状态反代，`fetch` 直接透传方法、请求体与请求头；上游异常时返回 502，配置缺失或格式错误返回 503，都不抛出异常。

**两个脚本本身不做鉴权**，知道域名的任何人都能借它出网。公网部署必须自己加访问控制（Cloudflare Access、WAF 规则或只在内网解析），`blocked_region`/`blocked_ip` 只是黑名单，不能替代鉴权。

`reverse-proxy.js` 反代单个站点：

| 变量 | 说明 |
| --- | --- |
| `upstream_url` | 上游站点，例如 `https://example.com`；配置的路径前缀会保留 |
| `blocked_region` | 逗号分隔的国家代码，命中 `cf-ipcountry` 时返回 403 |
| `blocked_ip` | 逗号分隔的客户端 IP，命中 `cf-connecting-ip` 时返回 403 |

`reverse-proxy-domain.js` 按泛域名首段选择上游，`@<前缀>=<上游地址>` 定义路由：

| 变量 | 说明 |
| --- | --- |
| `@<前缀>` | 例如 `@github=https://github.com`，访问 `github.example.com/a` 反代到 `https://github.com/a` |
| `blocked_region` / `blocked_ip` | 全局黑名单，规则同单站点版本 |
| `@blocked_region@<前缀>` / `@blocked_ip@<前缀>` | 只对该前缀生效的黑名单，与全局规则叠加 |

未定义的前缀返回 404。黑名单只做字符串匹配（不解析网段），地区和 IP 都按大写比较，条目允许带空格。

## custom-common-image.js / custom-common-image-domain.js

按路径前缀（或泛域名）把 apt/yum/pip/rust 等请求转到公共源。只转发 `accept`、`accept-encoding`、`range`、`if-*`、`user-agent` 这类内容协商头：`cookie`、`authorization`、`cf-*` 一律丢弃，避免把访问者凭据送到第三方明文上游（映射表里多数源是 `http://`）。上游异常返回 502。

把 apt、yum、pypi、rust 等常用源按路径或泛域名映射到固定上游，映射表在文件顶部的 `custom` 常量里，改映射需要重新部署 Worker。两个文件只做前缀拼接与透传，不缓存、不改写响应。`custom-common-image.js` 以路径首段匹配（`/debian`、`/pypi/simple`），纯前缀比较按 `custom` 的书写顺序命中，更具体的前缀必须排在前面（`debian-security` 在 `debian` 之前）。`custom-common-image-domain.js` 以 host 首段精确匹配（`debian.example.com`），没有顺序要求。

## docker-image.js

单文件 Cloudflare Worker，按 Docker Registry HTTP API V2 透传。参考
[DaoCloud public-image-mirror](https://github.com/DaoCloud/public-image-mirror) 的仓库前缀方式和
registry 列表，但不做镜像存储、懒同步或摘要校验，只做边缘代理。

### 两种访问模式

host 模式，保留原有用法，需要 `proxyMode=host`：

```bash
docker pull docker.example.com/library/nginx
docker pull ghcr.example.com/owner/repo:tag
```

把 `docker.example.com` 配到 Docker 的 `registry-mirrors` 只适用于 Docker Hub。

path 模式，单域名承载所有 registry，前缀位于 repository 内，是默认的 `proxyMode=path`：

```bash
docker pull mirror.example.com/docker.io/library/nginx
docker pull mirror.example.com/ghcr.io/owner/repo:tag
docker pull mirror.example.com/mcr.microsoft.com/dotnet/runtime:8.0
```

Docker 客户端实际请求的是 `/v2/docker.io/library/nginx/manifests/...`，因此不需要为每个 registry
配置泛域名或证书。path 模式的中性域名 `/v2/` 由 Worker 直接返回 Docker Hub 等价的认证 challenge，
不依赖上游 Docker Hub 可达。

两种模式互斥，由 `proxyMode` 切换：

- `proxyMode=host`：只用泛域名，host 首段决定 registry；路径中出现 registry 前缀返回 400。
- `proxyMode=path`：默认值；host 不参与路由，路径前缀决定 registry；无前缀默认 Docker Hub。

### push

Docker 凭据按 registry host 隔离，push 前必须登录 Worker 域名，而不是只登录 Docker Hub。下面的命令按
当前 `proxyMode` 选择：

```bash
# proxyMode=host，Docker Hub 凭据
docker login dockerimg.mzzsfy.eu.org
docker tag app dockerimg.mzzsfy.eu.org/<namespace>/app:tag
docker push dockerimg.mzzsfy.eu.org/<namespace>/app:tag

# proxyMode=path，仍然登录 Worker 域名
docker login mirror.example.com
docker tag app mirror.example.com/docker.io/<namespace>/app:tag
docker push mirror.example.com/docker.io/<namespace>/app:tag

# proxyMode=host，GHCR 等私有 registry 使用独立 host
docker login ghcr.example.com
docker tag app ghcr.example.com/<owner>/app:tag
docker push ghcr.example.com/<owner>/app:tag

# proxyMode=path，GHCR 也走路径前缀
docker tag app mirror.example.com/ghcr.io/<owner>/app:tag
docker push mirror.example.com/ghcr.io/<owner>/app:tag
```

设置 `whitelist` 时，必须把 push 的目标命名空间加进去，例如 `<namespace>/` 或
`docker.io/<namespace>/**`。path 模式一个域名只能保存一套 Docker 凭据，多个私有 registry
建议使用 `proxyMode=host` 分别登录。Cloudflare Workers 有请求体大小限制，超大镜像层可能失败。

### 支持的 registry

| registry | 泛域名模式 | 路径模式 |
| --- | --- | --- |
| `docker.io` | `docker.example.com` | `mirror.example.com/docker.io/` |
| `ghcr.io` | `ghcr.example.com` | `mirror.example.com/ghcr.io/` |
| `gcr.io` | `gcr.example.com` | `mirror.example.com/gcr.io/` |
| `k8s.gcr.io` | `k8s-gcr.example.com` | `mirror.example.com/k8s.gcr.io/` |
| `registry.k8s.io` | `k8s.example.com` | `mirror.example.com/registry.k8s.io/` |
| `quay.io` | `quay.example.com` | `mirror.example.com/quay.io/` |
| `mcr.microsoft.com` | `mcr.example.com` | `mirror.example.com/mcr.microsoft.com/` |
| `nvcr.io` | `nvcr.example.com` | `mirror.example.com/nvcr.io/` |
| `docker.elastic.co` | `elastic.example.com` | `mirror.example.com/docker.elastic.co/` |
| `dhi.io` | `dhi.example.com` | `mirror.example.com/dhi.io/` |
| `docker.cloudsmith.io` | `cloudsmith.example.com` | `mirror.example.com/docker.cloudsmith.io/` |

`example.com` 是泛域名根，`mirror.example.com` 是 Worker 当前域名；部署时替换成实际域名。
path 模式只接受完整的 registry 域名前缀，不能写 `ghcr`、`mcr` 这类 host 别名；未知的带点前缀返回 403。
`proxyMode=host` 时路径前缀返回 400，host 模式未知首段默认 Docker Hub。

### 环境变量

| 变量 | 说明 |
| --- | --- |
| `whitelist` | 允许的仓库列表，逗号或空白分隔；非通配项按前缀匹配；为空表示不限制 |
| `proxyMode` | `host` 泛域名模式，`path` 路径模式；默认 `path` |
| `indexText` | 根路径返回的自定义纯文本；未设置或空字符串时返回内置说明页；`defaultIndex` 优先 |
| `helpIndexPath` | 额外帮助页路径，例如 `/help`；未设置或空字符串不启用；始终返回内置说明页，绕过 `indexText`、`defaultIndex` |
| `strictDomain` | `true` 时，未知 host 的无前缀仓库请求被拒绝；path 模式的已知 registry 前缀仍可用 |
| `defaultIndex` | 非 `/v2` 路径反代的上游地址，例如 `https://hub.docker.com`；路径段不做剥离，pathname 与查询串原样带到上游，请求头去掉 `authorization` |
| `debug` | `true` 时错误响应携带上游错误信息 |

### 白名单

匹配的是 repository，Docker Hub 官方镜像已补全为 `library/`：

```text
library                  官方镜像及 library 下所有仓库
library/                 同上
mzzsfy                   mzzsfy 下所有仓库
mzzsfy/tts               mzzsfy/tts 及同前缀仓库
docker.io/library/*      Docker Hub 官方镜像，仅一层
ghcr.io/owner/**         GHCR owner 下任意层级
```

规则：

- 无通配符：按前缀匹配，`library` 会放行 `library/nginx`，`mzzsfy/tts` 也会放行 `mzzsfy/ttsx`。
- 单独的 `*` 或 `**` 匹配全部仓库。
- `/*`：只匹配一层；`/**`：匹配任意层。
- 首段是已知 registry 时，按 `<registry>/<repository>` 完整名匹配；否则只匹配 repository，对所有 registry 生效。
- 要限定某个 registry，写完整前缀，例如 `ghcr.io/owner/**`。
- 空白项会被忽略；只有空白或逗号而没有有效规则时拒绝所有仓库，不会退化成不限制。
- 只有未设置或空字符串才表示不限制。

建议公网部署时始终设置 `whitelist`。不设置时任何知道地址的人都能通过 Worker 拉取、推送公开可达的仓库。

### 行为说明

- 非 `/v2` 路径优先反代 `defaultIndex`（除第一段路径外的所有路径都转给该上游，等于把上游的整站
  暴露在这个域名下，配置前想清楚）；未设置时 `indexText` 非空返回该纯文本；再否则浏览器返回当前
  `proxyMode` 对应的说明页，非浏览器客户端返回 `ok`。
- 设置 `helpIndexPath=/help` 后，`/help` 始终返回当前 `proxyMode` 的内置说明页，绕过 `indexText`
  和 `defaultIndex`；根路径的 `indexText`、`defaultIndex` 遮蔽逻辑不变。
- 所有 `/v2/<repo>/...` 请求统一解析 repository，manifests、blobs、blob 上传、tags/list、referrers 都会做
  Docker Hub 短名补全和白名单检查。
- `proxyMode=host` 只按 host 首段路由；`proxyMode=path` 忽略 host，只按路径前缀路由。
- 上游 401 的 `Www-Authenticate` realm 会被编码为 Worker 的 token 路径；支持 quay 的 `/v2/auth`、
  elastic 的外部认证域等非标准路径。token 请求中的 scope 会剥离 path 模式前缀并按目标 registry
  发现认证端点。
- GET/HEAD 的上游 3xx 重定向在服务端代理；跨域时剥离 `Authorization`、`Cookie` 等请求头。其他方法的 3xx 保留给客户端处理。
- 上游 2xx 的同源 `Location` 会改写回 Worker；path 模式会补上 registry 前缀，保证 blob 上传的后续 PATCH/PUT 仍然经过 Worker。
- `mcr.microsoft.com` 的 `/v2/` 不返回认证 challenge，token 请求会得到匿名 token，公开镜像可正常拉取。
- 响应会移除上游的 CSP、HSTS、Alt-Svc、Set-Cookie 等 origin 相关头，避免污染 Worker 域名。

### 限制

- 不做镜像缓存、去重、懒同步、30 天保留；这些都是真正 registry mirror 的能力，Worker 只透传。
- 不校验摘要与源站一致；摘要由客户端和上游 registry 保证。
- 公开仓库直接可用。
- 同一 registry 的 Basic 凭据会转发给受信任的 token endpoint；跨 registry 发现时不会转发；token 请求中的 Bearer 不透传。
- `mcr.microsoft.com` 等无 challenge 的 registry 只保证公开镜像。
- Cloudflare Workers 有请求数、CPU、子请求和响应体限制；大流量场景应配置白名单并考虑自建 registry。
- 不支持未列出的 registry（例如 `registry.ollama.ai`）。

### 测试

```bash
node --test cf-worker/docker-image.test.mjs
```

测试使用 mock fetch 覆盖 host/path 路由、token、白名单、重定向、CORS、错误处理和严格域名模式；push 的
POST/PATCH/PUT 与 manifest 流程另外用真实匿名 registry 做过端到端验证。

### 部署

把 `docker-image.js` 作为 ES Module Worker 粘贴到 Cloudflare 控制台即可，无需构建步骤或 wrangler 配置。
host 模式需要为每个 registry 配置自定义域或路由；path 模式只需要一个域名。
