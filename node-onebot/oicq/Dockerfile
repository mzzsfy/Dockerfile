FROM node:alpine

ENV LANG=C.UTF-8 TZ=Asia/Shanghai

ADD --chmod=0755 ./docker-entrypoint.sh /docker-entrypoint.sh
RUN apk add --no-cache tzdata && npm i oicq@1 -g && npm cache clean -f

ENTRYPOINT ["/docker-entrypoint.sh"]
