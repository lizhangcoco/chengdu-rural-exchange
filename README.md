# 成都农交所 · 农村集体经济组织综合服务平台

## 用途

成都农交所综合服务前端单页应用：项目/资源展示、组织信息、资讯、申报与文件上传。页面通过 CloudBase 云函数 `dbapi` 读写云数据库，并通过 CloudBase JS SDK 直传云存储。

## 目录结构

```
chengdu-rural-exchange/
├── index.html                     # 页面结构、样式、业务逻辑与数据适配
├── config.js                      # 运行配置：API_URL、环境 ID、区域、publishableKey
├── cloudbase.bundle.js            # CloudBase JS SDK（第三方，禁止手改）
├── docs/
│   ├── cloudbase-api-contract.md  # 云函数接口契约
│   └── release-checklist.md       # 发布清单与 ?v= 规则
├── scripts/smoke-static.js        # 静态页 smoke 检查
└── README.md
```

## 启动方式

无构建，推荐静态托管：

```bash
python3 -m http.server 8080
# 打开 http://localhost:8080/
```

也可以直接双击 `index.html` 打开；由于依赖远程云函数与云存储，建议通过 HTTP 方式访问。

启动前确认 `config.js` 已加载且配置正确；`index.html` 中两个脚本标签必须保持：

```html
<script src="config.js?v=5.5.0"></script>
<script src="cloudbase.bundle.js?v=5.5.0"></script>
```

## 数据维护

- 运行配置统一在 `config.js`：`apiUrl`、`cloudbase.env`、`cloudbase.region`、`cloudbase.publishableKey`、上传前缀。
- 业务数据在 CloudBase 云数据库，集合包括 `users_profile`、`applications`、`factor_items`、`news_feed`、`organizations`；字段模型由云函数定义。
- 接口请求/响应格式见 [docs/cloudbase-api-contract.md](docs/cloudbase-api-contract.md)。
- 修改数据模型时必须同步云函数与 `index.html` 中的适配层，不能只改页面。
- `publishableKey` 是客户端公钥，可随前端发布，但仍应通过配置集中管理。

## 发布 / 回滚

按 [docs/release-checklist.md](docs/release-checklist.md) 执行：

1. 修改配置只改 `config.js`；
2. 递增 `config.js` 与 `cloudbase.bundle.js` 标签的 `?v=` 版本号；
3. 运行 `node scripts/smoke-static.js`；
4. 上传 `index.html`、`config.js`、`cloudbase.bundle.js` 并刷新 CDN；
5. 回滚时回退提交并重新上传三个文件。

## 已知限制

- 仓库只含前端，云函数与云数据库实现不在本仓库；接口不可用时页面会提示服务连接失败。
- `cloudbase.bundle.js` 为第三方压缩 SDK，不能手工修改；升级需替换整份 bundle 并递增 `?v=`。
- 依赖远程 CloudBase 域名与云存储，内网/离线环境无法完成登录与数据加载。
- 页面为单文件实现，`index.html` 较大；新增功能时注意与云函数字段保持同步。
