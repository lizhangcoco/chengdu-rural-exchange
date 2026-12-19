# 蓉综合服务平台 · 天府新区乡村资源对接专区

成都农交所「蓉交易」品牌下的创新试点平台，面向四川天府新区（直管区）9 个街道，
按《成都农交所助力发展集体经济推动活村兴村工作方案》完成「乡村资源对接专区」建设：
精选项目、需求大厅、产业地图、政策查询、服务机构、投资人库与增收台账。

- 项目与成交数据 **全部来自成都农交所天府新区交易数据**（门户 https://zc.cdaee.com/tianfuxinqu ，
  数据接口 https://cq.cdaee.com:2002 ，xzcode=510190，companyId=6）
- 后台每日 **06:30 / 11:30 / 16:30 / 21:30**（Asia/Shanghai）定时增量抓取，失败自动重试并保留历史数据
- 零 npm 依赖：Node 22 内置 `node:sqlite` + 原生 `http`，前端原生 ES Modules + 本地 ECharts

## 快速启动

```bash
# Node >= 22.5（使用内置 node:sqlite）
node -v

cp .env.example .env      # 修改 ADMIN_TOKEN 等
node scripts/sync-once.js  # 首次抓取真实数据入库（约 20 秒）
node server/index.js       # 默认 http://127.0.0.1:8787
```

也可以直接用 `npm start`，或 `docker build -f deploy/Dockerfile -t rong-platform . && docker run -p 8787:8787 -v $PWD/data:/app/data rong-platform`。

## 目录结构

```
server/
  index.js      HTTP 服务：静态资源、REST API、图片代理、定时任务
  config.js     环境变量与数据源配置
  db.js         SQLite 建表、种子数据装载、同步记录
  crawler.js    抓取天府新区挂牌项目 / 成交公示 / 项目详情，增量 upsert
  normalize.js  街道识别、业态打标、面积与价格口径归一
  api.js        全部查询接口
  geo.js        9 个街道、业态、规模档位等基础口径
public/
  index.html    单页外壳
  assets/js/    app.js 路由 + views/ 各栏目 + mapcore.js 产业地图
  assets/geo/   成都市、区（市）县边界（DataV 公开数据，离线可用）
  vendor/       ECharts 5.5.1（本地化，不依赖 CDN）
data/
  seed/         街道档案、政策要点库、服务事项、需求、成都边界
  rong.db       运行时数据库（首次启动自动创建）
  cache/img/    源站图片代理缓存
deploy/         nginx.conf、systemd 单元、Dockerfile
scripts/        sync-once.js 手工同步脚本
```

## 配置项（.env）

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `PORT` / `HOST` | 8787 / 0.0.0.0 | 监听端口与地址 |
| `DB_FILE` | ./data/rong.db | SQLite 文件路径 |
| `ADMIN_TOKEN` | rong-tfx-2027 | 后台「立即同步」所需令牌，**上线务必修改** |
| `SYNC_TIMES` | 06:30,11:30,16:30,21:30 | 每日定时抓取时段 |
| `SYNC_ON_BOOT` | true | 启动时若库存数据超过 N 小时则补抓一次 |
| `DETAIL_CONCURRENCY` | 4 | 详情抓取并发 |
| `DETAIL_CACHE_DAYS` | 7 | 详情缓存天数（联系人、四至、公告） |

如部署环境需经 HTTP 代理访问外网，服务会自动识别 `HTTPS_PROXY` / `HTTP_PROXY` 并通过 CONNECT 隧道访问。

## 数据口径（重要）

源站数据存在若干不规范之处，平台按以下规则清洗，**不改写源站原始值**，并在页面标注口径：

1. **面积**：源站面积字段未标单位，按交易品种与名称识别「亩 / ㎡」并折算亩当量；单宗超过 10 万亩视为录入异常，不参与汇总。
2. **价格**：计价单位编码不统一（同为“元/亩/年”文本），按编码、品种与名称语义推断为「元/亩/年 / 元/年 / 一次性 / 作价入股总额」，详情页展示原始口径。
3. **溢价率**：仅对租金类口径（元/亩/年、元/年）计算，作价入股与一次性转让不计入溢价统计。
4. **成交金额**：源站原值合计，含租金年化与作价入股总额等不同口径，仅反映规模量级，不作为财政/审计口径的成交金额。
5. **街道归属**：按行政区划代码第 4 段识别，缺失时按名称与坐落匹配；无法识别的计入「未归属街道」，地图不展示。
6. **数据时效**：页面分别展示「数据同步时间」与「源站数据截止时间」，不将历史数据表述为实时数据。

源站近期无新增挂牌（挂牌数据截止 2025-11-26，成交截止 2025-12-04），
平台按原样呈现并公开展示截止时间；源站恢复更新后，定时任务会自动纳入新数据。

## 产业地图

按方案「选区域—看产业—查政策」三层组织，同页联动地块信息、产业准入、扶持政策与联系人：

- **地理态势**：成都市区（市）县边界作底图（离线 GeoJSON），9 个街道按「项目数 / 成交宗数 / 挂牌面积 / 平均溢价率」四类指标映射气泡大小，颜色为主导业态；可叠加业态与挂牌年份筛选，支持缩放、全屏查看与导出图片。
- **片区矩阵**：9 个街道按地理方位排布为六边形矩阵，适合汇报场景快速比较。
- **业态矩阵**：街道 × 业态的聚集度矩阵，单格点击即联动右侧详情。
- 右侧面板固定展示：区域概况、六项核心指标、产业基础结构、盘活重点、产业准入参考、适用政策、重点项目与联系专员。

街道坐标为街道驻地近似点位，页面明确标注「点位示意 · 行政界线以主管部门公布为准」，不使用未经核实的行政界线数据。

## 部署

### 方式 A：自有服务器（一键脚本）

```bash
# 上传本目录到服务器后执行（自动同步代码、生成随机令牌、首次抓库、装 systemd 与 Nginx）
sudo bash deploy/install.sh /srv/rong-platform
```

脚本会打印本机地址、对外地址与管理令牌。等价的手工步骤如下：

```bash
# 1. 放置代码
sudo mkdir -p /srv/rong-platform && sudo chown -R www-data:www-data /srv/rong-platform
# 将本目录内容同步到 /srv/rong-platform

# 2. 配置
cd /srv/rong-platform && cp .env.example .env && vi .env

# 3. 首次抓取
sudo -u www-data node scripts/sync-once.js

# 4. systemd
sudo cp deploy/rong-platform.service /etc/systemd/system/
sudo systemctl daemon-reload && sudo systemctl enable --now rong-platform

# 5. Nginx
sudo cp deploy/nginx.conf /etc/nginx/conf.d/rong-platform.conf
sudo vi /etc/nginx/conf.d/rong-platform.conf   # 修改 server_name 与 root
sudo nginx -t && sudo systemctl reload nginx
```

上线检查清单：

- [ ] `.env` 中 `ADMIN_TOKEN` 已改为强随机值
- [ ] `systemctl status rong-platform` 正常，`curl -I http://127.0.0.1:8787/healthz` 返回 200
- [ ] `#/status` 页面显示「同步正常」，源站数据截止时间与源站一致
- [ ] `data/` 目录对服务账号可写（SQLite 与图片缓存）
- [ ] 如需 HTTPS，用 certbot 或网关证书配置，并开启 HSTS

### 方式 B：CloudBase 云托管（沿用现有环境，最快拿到公网测试地址）

现有成都农交所演示站的后端已运行在 CloudBase 云托管（形如
`https://<envId>-<serviceId>.ap-shanghai.app.tcloudbase.com`），本平台可直接作为同一环境下的新服务部署，
无需另购服务器：

```bash
npm i -g @cloudbase/cli        # 或 npx @cloudbase/cli
tcb login                      # 需环境管理员扫码登录
cd rong-platform
tcb run deploy rong-platform \
  --envId <你的环境ID> \
  --path . \
  --dockerfile deploy/Dockerfile \
  --port 8787
```

部署完成后 CloudBase 会返回形如
`https://<envId>-<随机后缀>.ap-shanghai.app.tcloudbase.com` 的公网 HTTPS 地址，即为测试人员访问地址。
若使用控制台：云托管 → 新建服务 → 上传代码包（含 `deploy/Dockerfile`）→ 端口填 8787 → 部署。

注意：云托管容器内 `data/` 为临时盘，重启会丢库。生产建议挂载 CFS 并将 `DB_FILE` 指向挂载目录，
或改为每日定时同步 `scripts/sync-once.js`（容器重启后自动重建数据）。

上线检查清单：

## 运维

- 手工同步：`node scripts/sync-once.js`（追加 `--force` 强制刷新全部详情）
- 后台同步：`#/status` 页输入管理令牌后「立即同步」
- 数据备份：备份 `data/rong.db`（WAL 模式，建议 `sqlite3 data/rong.db ".backup backup.db"`）
- 日志：systemd 环境下 `journalctl -u rong-platform -f`；同步记录同时落库，可在 `#/status` 查看最近 12 次
- 政策/服务/街道档案：直接修改 `data/seed/*.json` 后重启服务（启动时覆盖写库）

## 边界

- 农交所不直接经营集体资产、不参与收益分配；平台只做信息发布、交易组织与全过程服务。
- 政策库为要点整理与检索入口，条文、补贴标准与申报流程以发文机关正式文件为准。
- 需求大厅中的「平台发布」条目由平台按方案整理，用户提交需经电话核验后上架。
