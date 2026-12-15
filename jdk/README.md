# jdk

`ffmpeg/`：`eclipse-temurin:8-jdk` 加 ffmpeg、lame，供需要 Java 与音视频转码的容器使用。

设置 `LANG=C.UTF-8`、`TZ=Asia/Shanghai` 并安装 tzdata。JDK 8 是历史选择，新项目应改用更新的
Temurin 版本；镜像由 `Actions-buildUtils` 构建，本仓没有对应 workflow。

基础镜像为 Ubuntu，构建时 apt 源替换为阿里云镜像（`mirrors.aliyun.com`）。
