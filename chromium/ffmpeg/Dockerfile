FROM debian:trixie

ENV LANG=C.UTF-8 TZ=Asia/Shanghai

RUN apt-get update && apt-get install --no-install-recommends -y chromium chromium-driver ffmpeg xauth xvfb tzdata && rm -rf /var/lib/apt/lists/*
