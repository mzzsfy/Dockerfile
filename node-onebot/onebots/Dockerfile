FROM node:24-alpine

ENV LANG=C.UTF-8 TZ=Asia/Shanghai

ADD --chmod=0755 ./docker-entrypoint.sh /docker-entrypoint.sh
RUN apk add --no-cache tzdata && npm i onebots -g && npm cache clean -f

VOLUME ["/data"]

ENTRYPOINT ["/docker-entrypoint.sh"]
