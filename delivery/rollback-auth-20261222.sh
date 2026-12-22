#!/usr/bin/env bash
# v16 第一批回滚：恢复后台账号/防灌/回收站上线前的代码与 .env
# 用法：在任意目录执行 bash rollback-auth-20261222.sh
set -euo pipefail
APP=/srv/rong-jiaoyi
PKG="$(cd "$(dirname "$0")" && pwd)/rong-jiaoyi-rollback-auth-20261222.tar.gz"
[ -f "$PKG" ] || { echo "缺少回滚包：$PKG"; exit 1; }
[ -d "$APP" ] || { echo "应用目录不存在：$APP"; exit 1; }

echo "[1/4] 解包回滚文件到 $APP"
tar xzf "$PKG" -C "$APP"

echo "[2/4] 恢复属主"
chown rongjy:rongjy "$APP/.env" "$APP/server"/*.js "$APP/public/admin.html" "$APP/public/assets/css/app.css" \
  "$APP/public/assets/js/inquiry.js" "$APP/public/assets/js/marker.js" "$APP/public/assets/js/pano-request.js" \
  "$APP/public/assets/js/views/asset-report.js" "$APP/public/assets/js/views/assist.js" \
  "$APP/public/assets/js/views/demands.js" "$APP/public/assets/js/views/panorama-upload.js" \
  "$APP/public/assets/js/views/roadshow.js" "$APP/public/assets/js/views/scene.js" \
  "$APP/public/assets/js/views/status.js" 2>/dev/null || true

echo "[3/4] 重启服务"
systemctl restart rong-jiaoyi
sleep 2
systemctl is-active rong-jiaoyi

echo "[4/4] 健康检查"
curl -s -o /dev/null -w 'home=%{http_code}\n' "http://127.0.0.1:8083/"
curl -s -o /dev/null -w 'healthz=%{http_code}\n' "http://127.0.0.1:8083/healthz"
echo "回滚完成。新增数据表与 roadshows.deleted_at 保留，不影响旧版本；如需清理请先备份数据库。"
