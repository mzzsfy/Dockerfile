#!/bin/sh
. /usr/local/bin/dsh-environment.sh

if ! /usr/local/bin/dsh-env ensure-dsh; then
  echo "[entrypoint] DSH 安装失败，容器无法启动；新建容器需要网络访问 npm registry" >&2
  exit 1
fi

home="${DSH_HOME:-/root/.dsh}"
journal="$home/container/minimumReleaseAge"
default_age=$((60 * 6))

# 上次被 SIGKILL 时全局配置停在 0，只能靠下次启动按 journal 补回
restore_release_age() {
  [ -f "$journal" ] || return 0
  saved=$(cat "$journal")
  [ -n "$saved" ] || saved=$default_age
  if ! pnpm config set minimumReleaseAge "$saved" --global; then
    echo "[entrypoint] 恢复 minimumReleaseAge 失败，下次启动重试" >&2
    return 1
  fi
  rm -f "$journal"
}

install_plugins() {
  pkg="$home/profiles/web/package.json"
  for p in dshmarket dsh-web-startup-auth @mzzsfy/dsh-auto-trust-all; do
    /usr/local/bin/node -e '
      const fs = require("fs")
      try {
        const bundles = ((JSON.parse(fs.readFileSync(process.argv[1])).dsh || {}).profile || {}).bundles || []
        process.exit(bundles.includes(process.argv[2]) ? 0 : 1)
      } catch { process.exit(1) }
    ' "$pkg" "$p" && continue
    echo "installing plugin: $p"
    if ! dsh plugin --profile web add "$p" < /dev/null; then
      echo "[entrypoint] 插件安装失败: $p" >&2
      return 1
    fi
  done
}

if [ "${1:-}" = --prepare ]; then
  mkdir -p "$home/container"
  # 并发 --prepare 以先写入的原值为准，避免第二次把 0 当成原值
  if [ ! -f "$journal" ]; then
    orig=$(pnpm config get minimumReleaseAge --global)
    printf '%s' "$orig" > "$journal"
  fi
  if ! pnpm config set minimumReleaseAge 0 --global; then
    echo "[entrypoint] 关闭 minimumReleaseAge 失败，插件版本可能滞后" >&2
    restore_release_age
    exit 1
  fi
  if ! install_plugins; then
    restore_release_age
    exit 1
  fi
  restore_release_age || exit 1
  exit 0
fi

restore_release_age || exit 1
exec /usr/local/bin/node /usr/local/lib/dsh-env/environment.mjs start-dsh
