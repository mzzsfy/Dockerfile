# go-cqhttp

v11版本 onebot协议 的qq协议

link: <https://github.com/Mrs4s/go-cqhttp>

已停止维护

## 说明

镜像由 `go-cqhttp.yml` 在上游仓库的 Dockerfile 后追加入口脚本构建，入口脚本取本仓 `go-cqhttp/docker-entrypoint.sh`。因为覆盖了上游 `ENTRYPOINT`，脚本自己补回上游那两件事：`chown` `/app`、`/data` 给 `UID:GID`，再用 `su-exec` 以非 root 身份启动 `cqhttp`。环境变量 `token`、`ws_url` 直接拼进 `sed`，含 `/`、`#`、`&` 时会破坏配置；此时请进容器手改 `config.yml`。`echo '\n\n'` 依赖 busybox 的 echo 解释转义，仅在上游 alpine 基础镜像下成立。
