# 发布清单（成都农交所）

## 发布前

1. 确认改动只涉及允许的文件：
   - 运行配置：`config.js`
   - 页面逻辑/样式：`index.html`
   - 文档：`docs/`、`README.md`
   - 禁止手工修改 `cloudbase.bundle.js`（第三方 SDK）。
2. 检查 `config.js` 中 `apiUrl`、`cloudbase.env`、`cloudbase.region` 与目标环境一致。
3. 执行静态 smoke：

```bash
node scripts/smoke-static.js
```

要求全部 PASS，重点确认：

- `config.js` 与 `cloudbase.bundle.js` 都通过 `?v=` 加载且版本号一致；
- 首页不再内联环境 ID 与 API URL；
- 本地资源引用无 404。

4. 浏览器打开首页，确认登录页/项目列表可渲染；如需验证云函数，执行一次登录与列表查询。

## 版本号规则

- `index.html` 中以下两个标签必须带 `?v=`，且版本号保持一致：

```html
<script src="config.js?v=5.5.0"></script>
<script src="cloudbase.bundle.js?v=5.5.0"></script>
```

- 只要 `config.js` 或 `cloudbase.bundle.js` 内容变化，就同时递增两个标签的 `?v=`（例如 `5.5.0` → `5.5.1`），以绕过 CDN/浏览器缓存。
- 版本号必须出现在 `config.js` 之前加载的顺序：先 `config.js`，再 SDK，最后页面内联脚本。

## 发布步骤

1. 提交代码到独立分支并评审。
2. 上传/发布以下文件到静态托管根目录，保持相对路径不变：
   - `index.html`
   - `config.js`
   - `cloudbase.bundle.js`
3. 刷新 CDN 缓存，访问首页确认 `?v=` 已更新。
4. 冒烟：登录、项目列表、详情、文件上传（如涉及）。

## 回滚

- 回退到上一个发布提交并重新上传三个文件；`?v=` 随提交一起回退。
- 若仅配置错误，修改 `config.js` 并递增版本号即可，无需回退页面。
- 云函数/数据库变更不在本仓库内，回滚时需单独确认云端版本。

## 禁止事项

- 不直接修改压缩后的 `cloudbase.bundle.js`。
- 不在 `index.html` 中重新硬编码环境 ID、API URL 或 `publishableKey`。
- 不跳过 smoke 检查直接发布。
