# dujiaoka

<https://github.com/assimon/dujiaoka>

基础镜像 `webhippie/php-nginx:8.1`(上游 `:7` 已停止更新;dujiaoka 为 Laravel 6,兼容上限 PHP 8.1;上游已归档,8.1 未获上游声明验证,部署后请自行冒烟)

## 构建

本目录只放 Dockerfile 与构建前后脚本,不含应用源码:镜像由 `Actions-buildUtils` 在构建时拉取上游仓库作为上下文,`COPY . /app` 拿到的就是上游源码。因此无法在本目录直接 `docker build`。构建用 `composer update` 而不是 `install`,依赖版本不固定。

构建后由 `buildBefore.sh` 放宽 `/app` 权限并写入 `install.lock`;Laravel 需要 `storage` 与 `bootstrap/cache` 可写,`chmod -R 777 /app` 是沿用的脚本行为,权限偏宽,自行部署时可收窄到这两个目录。

构建时 composer 默认源替换为阿里云 Packagist 镜像（`https://mirrors.aliyun.com/composer/`）。

## 已知限制

- PHP 8.1 已结束安全支持,基础镜像不再获得 CVE 修复;升级 PHP 会越过 Laravel 6 的兼容上限,需要先迁移应用。
- 构建不固定 composer 依赖版本,同一 commit 在不同时间构建的产物可能不同。
