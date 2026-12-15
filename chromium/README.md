# chromium

无头浏览器基础镜像，基于 `debian:trixie` 的发行版 chromium，不含 Node。

- `base/`：chromium + chromium-driver
- `ffmpeg/`：在 base 基础上加 ffmpeg、xauth、xvfb，供录屏/截图与虚拟显示场景

两个镜像都设置 `LANG=C.UTF-8`、`TZ=Asia/Shanghai` 并安装 tzdata，默认以 root 运行，无 `CMD`；按需挂载
或覆盖入口即可（例如 `--entrypoint` 指定驱动脚本）。镜像由 `Actions-buildUtils` 构建，本仓没有对应
workflow。

构建时 apt 源替换为阿里云镜像（`mirrors.aliyun.com`）以加速国内构建。
