import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import config from './config.js';
import { dispatch } from './api.js';
import { runSync, lastSync, repairStreetCodes } from './crawler.js';
import { loadSeed, getMeta } from './db.js';
import { rawRequest } from './http.js';
import { handleTileRequest } from './tianditu.js';
import { checkRate, createSubmission, saveEntry, parseMultipart, resolveSubmissionImage } from './panorama.js';
import { execFile } from 'node:child_process';
import { ensureAssetMigration, createReport as createAssetReport, resolveAssetPhoto } from './asset.js';
import { rateLimit } from './domain.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CACHE_DIR = path.join(config.dbFile, '..', 'cache', 'img');
fs.mkdirSync(CACHE_DIR, { recursive: true });

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8'
};

function send(res, status, body, headers = {}) {
  res.writeHead(status, {
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    ...headers
  });
  res.end(body);
}

function serveStatic(req, res, pathname) {
  let rel = decodeURIComponent(pathname.replace(/^\/+/, ''));
  if (!rel || rel.endsWith('/')) rel = `${rel}index.html`;
  /* 待审素材仅后台可见，禁止直接静态访问 */
  if (rel.startsWith('assets/panorama/pending/')) return send(res, 403, 'Forbidden');
  const file = path.resolve(config.publicDir, rel);
  if (!file.startsWith(config.publicDir)) return send(res, 403, 'Forbidden');
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    // SPA 回退
    const index = path.join(config.publicDir, 'index.html');
    if (pathname.startsWith('/assets') || pathname.startsWith('/vendor')) return send(res, 404, 'Not Found');
    const html = fs.readFileSync(index);
    return send(res, 200, html, { 'Content-Type': MIME['.html'], 'Cache-Control': 'no-cache' });
  }
  const ext = path.extname(file).toLowerCase();
  const longCache = /\.(png|jpg|jpeg|webp|svg|woff2|ico)$/.test(ext);
  const stream = fs.createReadStream(file);
  res.writeHead(200, {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Cache-Control': longCache ? 'public, max-age=604800' : 'no-cache'
  });
  stream.pipe(res);
}

async function handleImage(req, res, query) {
  const u = query.get('u') || '';
  let target;
  try {
    target = new URL(u);
  } catch {
    return send(res, 400, 'bad url');
  }
  if (!/^(.+\.)?cdaee\.com$/.test(target.hostname)) return send(res, 403, 'host not allowed');
  const key = crypto.createHash('md5').update(target.href).digest('hex');
  const cacheFile = path.join(CACHE_DIR, key);
  const metaFile = `${cacheFile}.json`;
  if (fs.existsSync(cacheFile)) {
    const meta = JSON.parse(fs.readFileSync(metaFile, 'utf8'));
    res.writeHead(200, { 'Content-Type': meta.type, 'Cache-Control': 'public, max-age=2592000' });
    return fs.createReadStream(cacheFile).pipe(res);
  }
  try {
    const upstream = await rawRequest(target.href, {
      headers: { Referer: `${config.portal2.site}/`, 'User-Agent': 'Mozilla/5.0 RongPlatform' },
      timeout: 30000
    });
    if (upstream.statusCode !== 200) {
      upstream.resume();
      return send(res, 502, `upstream ${upstream.statusCode}`);
    }
    const type = upstream.headers['content-type'] || 'image/jpeg';
    const chunks = [];
    let size = 0;
    let aborted = false;
    for await (const chunk of upstream) {
      size += chunk.length;
      if (size > 12 * 1024 * 1024) { aborted = true; break; }
      chunks.push(chunk);
    }
    if (aborted) return send(res, 413, 'image too large');
    const buf = Buffer.concat(chunks);
    fs.writeFileSync(cacheFile, buf);
    fs.writeFileSync(metaFile, JSON.stringify({ type, size, at: new Date().toISOString() }));
    res.writeHead(200, {
      'Content-Type': type,
      'Cache-Control': 'public, max-age=2592000',
      'Content-Length': buf.length
    });
    res.end(buf);
  } catch (err) {
    console.warn('[图片] 代理失败', target.href, err.message);
    send(res, 502, 'image fetch failed');
  }
}

/* ---------------- 全景素材上传（multipart，无第三方依赖） ---------------- */
const jsonHeaders = { 'Content-Type': MIME['.json'] };
const json = (res, status, obj, headers = {}) => send(res, status, JSON.stringify(obj), { ...jsonHeaders, ...headers });

function clientIp(req) {
  const raw = String(req.socket?.remoteAddress || '');
  return raw.replace(/^::ffff:/, '') || 'unknown';
}

async function readMultipart(req, res, limit) {
  const type = String(req.headers['content-type'] || '');
  const m = /boundary=(?:"([^"]+)"|([^;]+))/i.exec(type);
  if (!/^multipart\/form-data/i.test(type) || !m) {
    json(res, 415, { error: '请使用 multipart/form-data 上传' });
    return null;
  }
  const boundary = (m[1] || m[2] || '').trim();
  let size = 0;
  let overflow = false;
  const chunks = [];
  await new Promise((resolve) => {
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) overflow = true;
      else chunks.push(c);
    });
    req.on('end', resolve);
    req.on('error', resolve);
    req.on('close', resolve);
  });
  if (overflow) {
    json(res, 413, { error: `上传内容超过 ${Math.round(limit / 1048576)}MB 限制` });
    return null;
  }
  try {
    return parseMultipart(Buffer.concat(chunks), boundary);
  } catch (e) {
    json(res, 400, { error: e.message || '上传数据解析失败' });
    return null;
  }
}

async function handlePublicUpload(req, res) {
  const rate = checkRate(clientIp(req));
  if (!rate.ok) {
    res.setHeader('Retry-After', String(rate.retryAfter));
    return json(res, 429, { error: `上传过于频繁，请约 ${Math.ceil(rate.retryAfter / 60)} 分钟后再试` });
  }
  const form = await readMultipart(req, res, 24 * 1024 * 1024);
  if (!form) return;
  try {
    const result = await createSubmission({ fields: form.fields, files: form.files, ip: clientIp(req) });
    json(res, 200, result);
  } catch (e) {
    json(res, e.status || 400, { error: e.message || '提交失败' });
  }
}

async function handleAdminUpload(req, res) {
  if (req.headers['x-admin-token'] !== config.adminToken) return json(res, 401, { error: '管理令牌无效' });
  const form = await readMultipart(req, res, 24 * 1024 * 1024);
  if (!form) return;
  try {
    const actorRaw = String(req.headers['x-admin-actor'] || '平台管理员');
    let actor = actorRaw;
    try { actor = decodeURIComponent(actorRaw); } catch { /* keep */ }
    const result = await saveEntry({ fields: form.fields, files: form.files, actor: actor.slice(0, 40) });
    json(res, 200, result);
  } catch (e) {
    json(res, e.status || 400, { error: e.message || '上传失败' });
  }
}

async function handleAdminImage(req, res, url) {
  if (req.headers['x-admin-token'] !== config.adminToken) return json(res, 401, { error: '管理令牌无效' });
  const m = /^\/api\/admin\/panorama\/image\/([A-Za-z0-9]{6,24})$/.exec(url.pathname);
  if (!m) return json(res, 404, { error: '接口不存在' });
  const kind = url.searchParams.get('kind') === 'thumb' ? 'thumb' : 'full';
  const hit = resolveSubmissionImage(m[1], kind);
  if (!hit) return json(res, 404, { error: '预览图不存在' });
  res.writeHead(200, {
    'Content-Type': hit.mime,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff'
  });
  return fs.createReadStream(hit.file).pipe(res);
}

/* ---------------- 资产上报（multipart，最多 3 张现场照片） ---------------- */
async function handleAssetReport(req, res) {
  const rate = rateLimit(clientIp(req), 'asset-report', 5);
  if (!rate.ok) {
    res.setHeader('Retry-After', String(rate.retryAfter));
    return json(res, 429, { error: `提交过于频繁，请约 ${Math.ceil(rate.retryAfter / 60)} 分钟后再试` });
  }
  const form = await readMultipart(req, res, 20 * 1024 * 1024);
  if (!form) return;
  try {
    json(res, 200, createAssetReport({ fields: form.fields, files: form.files, ip: clientIp(req) }));
  } catch (e) {
    json(res, e.status || 400, { error: e.message || '提交失败' });
  }
}

/* 资产照片：已发布公开；待审/下架仅后台可见 */
function serveAssetPhoto(req, res, url) {
  const file = decodeURIComponent(url.pathname.split('/').pop() || '');
  const hit = resolveAssetPhoto(file);
  if (!hit) return send(res, 404, 'Not Found');
  if (hit.status !== '已发布' && req.headers['x-admin-token'] !== config.adminToken) {
    return send(res, 403, 'Forbidden');
  }
  res.writeHead(200, {
    'Content-Type': hit.mime,
    'Cache-Control': hit.status === '已发布' ? 'public, max-age=86400' : 'no-store',
    'X-Content-Type-Options': 'nosniff'
  });
  return fs.createReadStream(hit.file).pipe(res);
}

async function handleApi(req, res, url) {
  const found = dispatch(req.method, url.pathname, Object.fromEntries(url.searchParams), null, req);
  if (!found) return send(res, 404, JSON.stringify({ error: '接口不存在' }), { 'Content-Type': MIME['.json'] });

  let body = {};
  if (req.method === 'POST' || req.method === 'PUT') {
    const raw = await new Promise((resolve, reject) => {
      let data = '';
      req.on('data', (c) => {
        data += c;
        if (data.length > 200_000) reject(new Error('请求体过大'));
      });
      req.on('end', () => resolve(data));
      req.on('error', reject);
    }).catch((e) => ({ __error: e.message }));
    if (raw && raw.__error) return send(res, 413, JSON.stringify({ error: raw.__error }), { 'Content-Type': MIME['.json'] });
    if (raw) {
      try {
        body = JSON.parse(raw || '{}');
      } catch {
        return send(res, 400, JSON.stringify({ error: 'JSON 解析失败' }), { 'Content-Type': MIME['.json'] });
      }
    }
  }
  const fn = found.handler;
  let result;
  try {
    result = await fn(Object.fromEntries(url.searchParams), found.params, body, req);
  } catch (e) {
    if (e && e.status) return json(res, e.status, { error: e.message });
    throw e;
  }
  if (result === null || result === undefined) {
    return send(res, 404, JSON.stringify({ error: '未找到数据' }), { 'Content-Type': MIME['.json'] });
  }
  if (result.__status) {
    const { __status, ...rest } = result;
    return send(res, __status, JSON.stringify(rest), { 'Content-Type': MIME['.json'] });
  }
  const payload = result && typeof result === 'object' && !Array.isArray(result)
    ? { ...result, syncedAt: getMeta('last_sync_at') || null, dataVersion: getMeta('data_version') || null }
    : result;
  send(res, 200, JSON.stringify(payload), { 'Content-Type': MIME['.json'], 'Cache-Control': 'no-store' });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  try {
    if (url.pathname === '/api/img') return handleImage(req, res, url.searchParams);
    if (url.pathname.startsWith('/api/tianditu/')) {
      return await handleTileRequest(res, url.pathname.split('/').slice(3));
    }
    if (url.pathname === '/api/panorama/uploads' && req.method === 'POST') return await handlePublicUpload(req, res);
    if (url.pathname === '/api/assets/report' && req.method === 'POST') return await handleAssetReport(req, res);
    if (url.pathname.startsWith('/api/assets/photo/')) return serveAssetPhoto(req, res, url);
    if (url.pathname === '/api/admin/panorama/upload' && req.method === 'POST') return await handleAdminUpload(req, res);
    if (url.pathname.startsWith('/api/admin/panorama/image/')) return await handleAdminImage(req, res, url);
    if (url.pathname.startsWith('/api/')) return await handleApi(req, res, url);
    if (url.pathname === '/healthz') return send(res, 200, 'ok', { 'Content-Type': 'text/plain' });
    return serveStatic(req, res, url.pathname);
  } catch (err) {
    console.error('[服务] 请求异常', req.url, err);
    send(res, 500, JSON.stringify({ error: '服务内部错误' }), { 'Content-Type': MIME['.json'] });
  }
});

/* ---------------- 近实时轮询 ---------------- */
let pollTimer = null;
let syncing = false;
let pollFailures = 0;
let geocoding = false;

/* 同步完成后增量补项目坐标（只处理缺坐标/街道级过期的记录，失败不影响主流程） */
function geocodeIncremental() {
  if (geocoding || !config.tianditu?.tk) return;
  geocoding = true;
  const script = fileURLToPath(new URL('../scripts/geocode-projects.js', import.meta.url));
  execFile(
    process.execPath,
    [script, '--limit=30'],
    { env: process.env, timeout: 10 * 60_000 },
    (err, stdout) => {
      geocoding = false;
      if (err) {
        console.warn('[地理编码] 增量补坐标失败', err.message);
        return;
      }
      const last = String(stdout || '').trim().split('\n').filter(Boolean).pop();
      if (last) console.log(last);
    }
  );
}

function schedulePoll(delayMs) {
  if (pollTimer) clearTimeout(pollTimer);
  const base = delayMs ?? config.portal2.pollSeconds * 1000;
  const jitter = Math.floor(Math.random() * config.portal2.pollJitterSeconds * 1000);
  const wait = Math.max(20_000, base + jitter);
  console.log(`[轮询] 下次同步约 ${new Date(Date.now() + wait).toLocaleString('zh-CN', { timeZone: config.timezone })}（间隔 ${Math.round(wait / 1000)}s）`);
  pollTimer = setTimeout(pollOnce, wait);
}

async function pollOnce() {
  if (syncing) return schedulePoll();
  syncing = true;
  let ok = true;
  try {
    const r = await runSync({ triggerBy: 'poll' });
    ok = r.ok !== false;
  } catch (e) {
    ok = false;
    console.error('[轮询] 同步异常', e);
  } finally {
    syncing = false;
  }
  if (ok) {
    pollFailures = 0;
    geocodeIncremental();
    schedulePoll();
  } else {
    pollFailures += 1;
    const backoff = Math.min(config.portal2.pollSeconds * 1000 * 2 ** pollFailures, 30 * 60_000);
    console.log(`[轮询] 第 ${pollFailures} 次失败，${Math.round(backoff / 1000)}s 后重试`);
    schedulePoll(backoff);
  }
}

loadSeed();
const streetFixed = repairStreetCodes();
if (streetFixed) console.log(`[修复] 街道归属补全 ${streetFixed} 个项目`);
try {
  const migrated = ensureAssetMigration();
  if (migrated.created) console.log(`[资产] 存量项目迁移新增 ${migrated.created} 宗，累计 ${migrated.total} 宗`);
} catch (e) {
  console.error('[资产] 存量迁移失败', e.message);
}

server.listen(config.port, config.host, async () => {
  console.log(`成都农交所天府新区数智招商综合服务平台已启动：http://${config.host}:${config.port}`);
  console.log(`数据源：${config.portal2.portal}（新平台），轮询间隔 ${config.portal2.pollSeconds}s`);
  pollOnce();
  console.log(`[启动] 当前库内数据截止：${getMeta('data_cutoff_publish') || '—'}`);
});

process.on('SIGTERM', () => {
  console.log('收到 SIGTERM，关闭服务');
  server.close(() => process.exit(0));
});
