#!/usr/bin/env bash
# 8083 蓉交易 · 第二批（进度查询/坐标补录/监控告警/工程化）回滚脚本
# 用法：在服务器上以 root 执行  bash rollback-batch2-20261222.sh
# 说明：回滚包为改动前源码快照（server/public/scripts/tests/docs/package.json/.env/OPS-RUNBOOK.md）
#       新增表（submission_events / asset_geo_logs / alert_logs）与 demands.code 列会保留，对旧代码无副作用
set -euo pipefail

APP=/srv/rong-jiaoyi
PKG=${PKG:-/root/rollback/rong-jiaoyi-pre-batch2-20261222-172457.tar.gz}
STAMP=$(date +%Y%m%d-%H%M%S)

if [ ! -f "$PKG" ]; then
  echo "回滚包不存在：$PKG" >&2
  exit 1
fi

echo "== 1. 回滚前再备份当前代码 =="
tar czf "/root/rollback/rong-jiaoyi-before-rollback-$STAMP.tar.gz" \
  --ignore-failed-read -C "$APP" server public scripts tests docs package.json .env OPS-RUNBOOK.md .github 2>/dev/null || true

echo "== 2. 停服并解包 =="
systemctl stop rong-jiaoyi
tar xzf "$PKG" -C "$APP"
chown -R rongjy:rongjy "$APP/server" "$APP/public"

echo "== 3. 启动并验收 =="
systemctl start rong-jiaoyi
sleep 3
systemctl is-active rong-jiaoyi
curl -s -o /dev/null -w 'healthz=%{http_code}\n' http://127.0.0.1:8083/healthz
curl -s http://127.0.0.1:8083/api/overview | head -c 120; echo

echo "== 完成：如需同时回滚数据库，见 OPS-RUNBOOK.md 第 2.1 节，恢复前先另存现场库 =="
