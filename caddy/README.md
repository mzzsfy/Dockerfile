# auto build caddy with dns plugin

build log  
<https://github.com/mzzsfy/Dockerfile/actions/workflows/caddy.yml>

more dns plugin
<https://github.com/mzzsfy/Dockerfile/blob/main/.github/workflows/caddy.yml>

单独的镜像目录也能构建，插件名通过构建参数传入：

构建时 apk 源替换为阿里云镜像（`mirrors.aliyun.com`）。

```shell
docker build --build-arg plugin=cloudflare -t caddy-dns:cloudflare ./caddy
```

some tags: cloudflare,alidns,azure,tencentcloud

```shell
docker run -it --name caddy mzzsfy/caddy-dns:<tag> #not exist latest

docker run -it --name caddy mzzsfy/caddy-dns:alidns

docker run -it --name caddy mzzsfy/caddy-dns:cloudflare
```

