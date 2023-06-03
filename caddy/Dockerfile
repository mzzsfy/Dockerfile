FROM caddy:builder AS builder

# 插件名由构建参数给出，CI 用 build-args 传入，单独构建时也必须给
ARG plugin
RUN test -n "${plugin}" && xcaddy build \
    --with github.com/caddy-dns/${plugin}

FROM caddy
ENV LANG=C.UTF-8 TZ=Asia/Shanghai
RUN apk update && \
    apk add --no-cache tzdata ca-certificates && \
    update-ca-certificates && \
    rm -rf /var/cache/apk/*

COPY --from=builder /usr/bin/caddy /usr/bin/caddy
