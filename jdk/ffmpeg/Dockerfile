FROM eclipse-temurin:8-jdk

# 基础镜像自带 LC_ALL=en_US.UTF-8，不覆盖它会让 LANG 形同虚设
ENV LANG=C.UTF-8 LC_ALL=C.UTF-8 TZ=Asia/Shanghai

# 基础镜像 apt 源为 Ubuntu (archive.ubuntu.com)，换成阿里云镜像
RUN sed -i -e 's|http://archive.ubuntu.com/ubuntu/|https://mirrors.aliyun.com/ubuntu/|g' -e 's|http://security.ubuntu.com/ubuntu/|https://mirrors.aliyun.com/ubuntu/|g' /etc/apt/sources.list.d/ubuntu.sources \
  && apt-get update && apt-get install --no-install-recommends -y ffmpeg lame tzdata && rm -rf /var/lib/apt/lists/*
