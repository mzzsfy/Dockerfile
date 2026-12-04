# 一些自用的 dockerfile

[![](https://hits.seeyoufarm.com/api/count/incr/badge.svg?url=https%3A%2F%2Fgithub.com%2Fmzzsfy%2FDockerfile&count_bg=%2379C83D&title_bg=%23555555&icon=&icon_color=%23E7E7E7&title=hits&edge_flat=false)](https://github.com/mzzsfy)  

搭配 https://github.com/mzzsfy/Actions-buildUtils 使用

## 目录

| 目录 | 内容 |
|---|---|
| [caddy](./caddy) | 带 DNS 插件的 Caddy 镜像，按插件矩阵定时构建 |
| [chromium](./chromium) | `base` 无头 chromium，`ffmpeg` 追加 ffmpeg、xauth、xvfb |
| [dsh](./dsh) | DeepSeek Harness 镜像：环境持久化、工具链管理、启动钩子 |
| [dujiaoka](./dujiaoka) | 发卡系统 dujiaoka 镜像 |
| [go-cqhttp](./go-cqhttp) | go-cqhttp 入口脚本，构建时追加到上游 Dockerfile |
| [jdk](./jdk) | `ffmpeg`：JDK 加 ffmpeg、lame |
| [node-onebot](./node-onebot) | onebots / oicq 两个 OneBot 实现的镜像 |
| [newapi_plugins](./newapi_plugins) | 自建 NewAPI 实例的请求处理插件与配套配置 |
| [cf-worker](./cf-worker) | Cloudflare Worker 脚本：镜像加速、反代、socks5 |
| [game](./game) | 浏览器飞行游戏，多份实现用于对比 |

`.github/workflows` 里是各镜像的定时构建与验收：上游未更新时按 `check-upstream.sh` 跳过构建，改动 Workflow 或目录本身需要手动触发。

## 约定

- 每个镜像目录自带 `README.md`，写清基础镜像、构建方式和已知限制；没有 README 的目录属于纯脚本或素材。
- 需要定时构建的镜像在 `.github/workflows/<名字>.yml` 里定义，其余镜像由 `Actions-buildUtils` 统一构建。
- 定时构建只在 `schedule` 触发时跳过未更新的上游，`workflow_dispatch` 一律构建。
- `cf-worker` 下的脚本是可直接粘贴到 Cloudflare 控制台的单文件 Worker，除 `docker-image.js` 外没有构建步骤；`docker-image.js` 的行为与限制见其 [README](./cf-worker/README.md)。
