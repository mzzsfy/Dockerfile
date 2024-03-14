FROM eclipse-temurin:8-jdk

# 基础镜像自带 LC_ALL=en_US.UTF-8，不覆盖它会让 LANG 形同虚设
ENV LANG=C.UTF-8 LC_ALL=C.UTF-8 TZ=Asia/Shanghai

RUN apt-get update && apt-get install --no-install-recommends -y ffmpeg lame tzdata && rm -rf /var/lib/apt/lists/*
