# CloudBase 云函数接口契约（v5.5.0）

本文档描述 `index.html` 通过 `config.js` 中 `apiUrl` 调用的 HTTP 云函数契约。服务端实现位于 CloudBase 云函数 `dbapi`，本仓库不包含后端代码。

## 传输约定

- 方法：`POST`
- 地址：`APP_CONFIG.apiUrl`
- 请求头：`Content-Type: application/json`
- 请求体：JSON 对象，必须包含 `action`
- 成功响应：`{ "code": 0, ... }`
- 失败响应：`{ "code": <非 0>, "message": "<错误信息>" }`

## 数据操作

| action | 请求字段 | 成功响应字段 |
|---|---|---|
| `query` | `collection`, `query`, `limit`, `skip`, `orderBy` | `data: []`, `requestId` |
| `count` | `collection`, `query` | `total` |
| `add` | `collection`, `data` | `ids`, `_id` |
| `update` | `collection`, `id`, `data` | `updated` |
| `delete` | `collection`, `id` | `deleted` |

`query` 为等值条件对象；`orderBy` 为 `{ field, direction }`，`direction` 取 `asc` / `desc`。

## 文件操作

| action | 请求字段 | 成功响应字段 |
|---|---|---|
| `getFileUrl` | `fileID`, `maxAge` | `fileList: [{ downloadUrl, fileID? }]` |
| `getFileUrls` | `fileIDs`, `maxAge` | `fileList: []` |

文件上传走 CloudBase JS SDK 直传：

```js
cbApp.uploadFile({ cloudPath, filePath }) // 返回 { fileID }
```

上传成功后通过 `getFileUrl` 换取临时下载地址。

## 集合清单

前端使用的集合：

- `users_profile`：用户资料
- `applications`：项目/申请
- `factor_items`：要素资源
- `news_feed`：资讯动态
- `organizations`：村集体经济组织

字段模型由云函数与云数据库定义；前端按上述集合名和通用响应字段读取，新增字段需同步云函数与页面适配层。

## 鉴权与错误

- 未携带有效会话时，云函数可能返回 `code: -401` 与 `"会话已过期，请重新登录"`；页面会停留在登录态并提示。
- 业务错误统一使用 `code` + `message`，前端 `apiCall` 对 `code !== 0` 直接抛错。
- 客户端只持有 `publishableKey`（匿名/客户端公钥），不是服务端密钥。
