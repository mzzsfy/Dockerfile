FROM debian:trixie

ENV LANG=C.UTF-8 TZ=Asia/Shanghai

RUN sed -i -e 's|http://deb.debian.org/debian-security|https://mirrors.aliyun.com/debian-security|g' -e 's|http://deb.debian.org/debian|https://mirrors.aliyun.com/debian|g' /etc/apt/sources.list.d/debian.sources \
  && apt-get update && apt-get install --no-install-recommends -y chromium chromium-driver ffmpeg xauth xvfb tzdata && rm -rf /var/lib/apt/lists/*
