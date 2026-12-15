FROM webhippie/php-nginx:8.1
ENV NGINX_WEBROOT=/app/public
COPY . /app
WORKDIR /app
RUN composer config -g repos.packagist composer https://mirrors.aliyun.com/composer/ \
  && composer -V && composer update --ignore-platform-reqs
