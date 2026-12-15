FROM node:24-alpine

ENV LANG=C.UTF-8 TZ=Asia/Shanghai

ADD --chmod=0755 ./docker-entrypoint.sh /docker-entrypoint.sh
RUN sed -i -e 's|https://dl-cdn.alpinelinux.org|https://mirrors.aliyun.com|g' -e 's|https://cdn.alpinelinux.org|https://mirrors.aliyun.com/alpine|g' /etc/apk/repositories \
  && apk add --no-cache tzdata \
  && npm config set registry https://registry.npmmirror.com \
  && npm i onebots -g && npm cache clean -f

VOLUME ["/data"]

ENTRYPOINT ["/docker-entrypoint.sh"]
