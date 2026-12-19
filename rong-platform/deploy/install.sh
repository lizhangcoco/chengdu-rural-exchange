#!/usr/bin/env bash
# 蓉综合服务平台 · 一键部署脚本（Linux + systemd + 可选 Nginx）
# 用法：sudo bash deploy/install.sh [安装目录]   默认 /srv/rong-platform
set -euo pipefail

SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
APP_DIR="${1:-/srv/rong-platform}"
NODE_BIN="$(command -v node || true)"

if [[ -z "$NODE_BIN" ]]; then
  echo "未找到 node，请先安装 Node.js >= 22.5（需内置 node:sqlite）"; exit 1
fi
NODE_MAJOR="$("$NODE_BIN" -p 'process.versions.node.split(".")[0]')"
if [[ "$NODE_MAJOR" -lt 22 ]]; then
  echo "当前 Node 版本 $("$NODE_BIN" -v)，需要 >= 22.5"; exit 1
fi

echo "==> 同步代码到 $APP_DIR"
mkdir -p "$APP_DIR"
if command -v rsync >/dev/null; then
  rsync -a --delete \
    --exclude '.git' --exclude 'data/cache' --exclude 'data/*.db*' --exclude '.env' \
    "$SRC"/ "$APP_DIR"/
else
  cp -a "$SRC"/. "$APP_DIR"/
  rm -rf "$APP_DIR/.git" "$APP_DIR/data/cache" "$APP_DIR"/data/*.db* 2>/dev/null || true
fi

if [[ ! -f "$APP_DIR/.env" ]]; then
  echo "==> 生成 .env（管理令牌随机）"
  cp "$APP_DIR/.env.example" "$APP_DIR/.env"
  TOKEN="$(head -c 18 /dev/urandom | base64 | tr -d '/+=' | head -c 24)"
  sed -i "s/^ADMIN_TOKEN=.*/ADMIN_TOKEN=${TOKEN}/" "$APP_DIR/.env"
  sed -i "s/^HOST=.*/HOST=127.0.0.1/" "$APP_DIR/.env"
fi

SVC_USER="${SUDO_USER:-$(id -un)}"
chown -R "$SVC_USER":"$SVC_USER" "$APP_DIR"
chmod 600 "$APP_DIR/.env" || true

echo "==> 首次抓取真实数据"
(cd "$APP_DIR" && sudo -u "$SVC_USER" "$NODE_BIN" scripts/sync-once.js) || {
  echo "首次抓取失败：请检查服务器出网/代理设置，服务仍会以空库启动并定时重试"; }

echo "==> 安装 systemd 单元"
sed -e "s#/srv/rong-platform#${APP_DIR}#g" -e "s/^User=.*/User=${SVC_USER}/" -e "s/^Group=.*/Group=$(id -gn "$SVC_USER")/" \
  "$APP_DIR/deploy/rong-platform.service" > /etc/systemd/system/rong-platform.service
sed -i "s#^ExecStart=.*#ExecStart=${NODE_BIN} server/index.js#" /etc/systemd/system/rong-platform.service
systemctl daemon-reload
systemctl enable --now rong-platform
sleep 2
systemctl --no-pager --lines=0 status rong-platform || true

if command -v nginx >/dev/null; then
  echo "==> 安装 Nginx 反向代理（请修改 server_name）"
  sed -e "s#server_name .*#server_name _;#" -e "s#root /srv/rong-platform/public;#root ${APP_DIR}/public;#" \
    "$APP_DIR/deploy/nginx.conf" > /etc/nginx/conf.d/rong-platform.conf
  nginx -t && systemctl reload nginx
fi

PORT="$(grep -E '^PORT=' "$APP_DIR/.env" | cut -d= -f2)"
echo
echo "部署完成："
echo "  本机访问      http://127.0.0.1:${PORT:-8787}"
echo "  对外访问      http://<服务器公网IP或域名>/（已装 Nginx 时）"
echo "  同步状态      http://<域名>/#/status"
echo "  管理令牌      $(grep -E '^ADMIN_TOKEN=' "$APP_DIR/.env" | cut -d= -f2)"
echo "  日志          journalctl -u rong-platform -f"
