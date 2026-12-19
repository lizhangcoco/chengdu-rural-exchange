/* ============================================================
   招商综合服务平台 · 后端 API 服务
   零依赖：node:http + node:crypto + node:sqlite（Node ≥ 22.5）
   架构：SQLite 持久化 / 文档型集合存储 / 会话认证 /
         管理端 CRUD API + 公开端只读 API + 表单提交 API
   运行：node server.js  （环境变量 PORT 默认 9001）
   ============================================================ */
'use strict';

const http = require('http');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const PORT = parseInt(process.env.PORT || '9001', 10);
const HOST = process.env.HOST || '0.0.0.0';
const ROOT = path.resolve(__dirname, '..');          /* 平台根目录（公开端 + 管理端静态文件） */
const DATA_DIR = path.join(__dirname, 'data');
const DB_PATH = path.join(DATA_DIR, 'platform.db');
const SEED_PATH = path.join(__dirname, 'seed-data.json');
const SESSION_TTL = 12 * 3600 * 1000;                 /* 会话 12 小时 */
const BODY_LIMIT = 512 * 1024;                        /* 请求体上限 512KB */

/* ---------- 数据库 ---------- */
let db;
try {
  const { DatabaseSync } = require('node:sqlite');
  fs.mkdirSync(DATA_DIR, { recursive: true });
  db = new DatabaseSync(DB_PATH);
  db.exec(`
    CREATE TABLE IF NOT EXISTS users(
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT UNIQUE NOT NULL,
      pass_salt TEXT NOT NULL,
      pass_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'editor',
      display TEXT DEFAULT '',
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sessions(
      token TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL,
      expires_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS contacts(
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      org TEXT, tel TEXT, msg TEXT, pid TEXT,
      status TEXT DEFAULT '新',
      created_at TEXT NOT NULL,
      ip TEXT
    );
    CREATE TABLE IF NOT EXISTS docs(
      coll TEXT NOT NULL,
      id TEXT NOT NULL,
      data TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY(coll, id)
    );
    CREATE TABLE IF NOT EXISTS config(
      key TEXT PRIMARY KEY,
      data TEXT NOT NULL,
      updated_at TEXT
    );
  `);
} catch (e) {
  console.error('[FATAL] node:sqlite 不可用，无法启动后端：', e.message);
  process.exit(1);
}

const now = () => new Date().toISOString().replace('T', ' ').slice(0, 19);

/* ---------- 种子数据 ---------- */
function seedIfNeeded() {
  const cfgCount = db.prepare('SELECT COUNT(*) AS c FROM config').get().c;
  const docCount = db.prepare('SELECT COUNT(*) AS c FROM docs').get().c;
  if (cfgCount === 0 && docCount === 0) {
    const seed = JSON.parse(fs.readFileSync(SEED_PATH, 'utf8'));
    const cfgKeys = ['meta', 'biz', 'statuses', 'streets', 'mapDecor', 'channels', 'monthly', 'milestones', 'chains'];
    cfgKeys.forEach(k => {
      if (seed[k] !== undefined) {
        db.prepare('INSERT INTO config(key, data, updated_at) VALUES(?,?,?)').run(k, JSON.stringify(seed[k]), now());
      }
    });
    const docCols = ['projects', 'policies', 'faqs', 'demands', 'agencies', 'listings', 'auctions', 'results', 'roadshows', 'news'];
    docCols.forEach(coll => {
      (seed[coll] || []).forEach((row, i) => {
        const id = row.id || row.code || ('S' + (i + 1));
        const data = Object.assign({}, row);
        if (!data.id) data.id = id;
        db.prepare('INSERT INTO docs(coll, id, data, updated_at) VALUES(?,?,?,?)').run(coll, String(id), JSON.stringify(data), now());
      });
    });
    console.log('[SEED] 已导入演示数据：', docCols.join(', '));
  }
  db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(Date.now());
  maybeBackup();
}
/* ---------- 每日备份 ---------- */
let lastBackupDay = '';
function maybeBackup() {
  const day = new Date().toISOString().slice(0, 10);
  if (day === lastBackupDay) return;
  lastBackupDay = day;
  try {
    const p = path.join(DATA_DIR, 'backup-' + day + '.db').replace(/'/g, '');
    if (!fs.existsSync(p)) db.exec("VACUUM INTO '" + p + "'");
    /* 只保留最近 14 个备份 */
    const backups = fs.readdirSync(DATA_DIR).filter(f => /^backup-.*\.db$/.test(f)).sort();
    while (backups.length > 14) fs.unlinkSync(path.join(DATA_DIR, backups.shift()));
  } catch (e) { console.error('[BACKUP] 失败：', e.message); }
}
setInterval(maybeBackup, 6 * 3600 * 1000).unref();

seedIfNeeded();

/* ---------- 集合定义（校验 + 管理端表单） ---------- */
const DOC_COLL = ['projects', 'policies', 'faqs', 'demands', 'agencies', 'listings', 'auctions', 'results', 'roadshows', 'news'];
const CONFIG_KEYS = ['meta', 'biz', 'statuses', 'streets', 'mapDecor', 'channels', 'monthly', 'milestones', 'chains'];

function cfg(key) {
  const row = db.prepare('SELECT data FROM config WHERE key = ?').get(key);
  return row ? JSON.parse(row.data) : null;
}
function streetOptions() { return (cfg('streets') || []).map(s => ({ v: s.id, l: s.name })); }
function bizOptions() { return (cfg('biz') || []).map(b => ({ v: b.id, l: b.name })); }
function statusOptions() { return (cfg('statuses') || []).map(s => ({ v: s.id, l: s.name })); }

const SCHEMAS = {
  projects: {
    title: '招商项目', canCreate: true,
    fields: [
      { key: 'id', label: '项目编码', type: 'text', required: true, hint: '如 YX-024（街道缩写-序号）' },
      { key: 'name', label: '标的名称', type: 'text', required: true },
      { key: 'street', label: '所属街道', type: 'select', options: streetOptions(), required: true },
      { key: 'village', label: '村（社区）/片区', type: 'text', required: true },
      { key: 'biz', label: '业态', type: 'select', options: bizOptions(), required: true },
      { key: 'asset', label: '标的类型', type: 'text', required: true, hint: '土地经营权/养殖场房/闲置校舍/临街商铺/林权/水域滩涂/集体建设用地/片区开发/股权合作/集体物业 等' },
      { key: 'status', label: '入库状态', type: 'select', options: statusOptions(), required: true },
      { key: 'traded', label: '已有成交记录', type: 'bool' },
      { key: 'listed', label: '当前挂牌中', type: 'bool' },
      { key: 'auction', label: '网络竞价安排', type: 'bool' },
      { key: 'area', label: '面积规模（显示）', type: 'text', required: true, hint: '如 8,600 ㎡ / 375 亩' },
      { key: 'areaVal', label: '面积数值', type: 'number' },
      { key: 'unit', label: '计量单位', type: 'select', options: [{ v: '㎡', l: '平方米' }, { v: '亩', l: '亩' }, { v: '项', l: '项' }, { v: '片区', l: '片区' }] },
      { key: 'price', label: '价格（显示）', type: 'text' },
      { key: 'priceVal', label: '价格数值（万元/年）', type: 'number' },
      { key: 'term', label: '合作期限', type: 'text' },
      { key: 'invest', label: '投资参考', type: 'text' },
      { key: 'watch', label: '关注数', type: 'number' },
      { key: 'owner', label: '权属单位', type: 'text', required: true },
      { key: 'landuse', label: '现状与规划管控', type: 'textarea' },
      { key: 'access', label: '产业准入', type: 'textarea' },
      { key: 'policies', label: '适用政策（逗号分隔编号）', type: 'tags', hint: '如 p6, p8, p9（见政策管理）' },
      { key: 'x', label: '地图坐标 X（0-1000）', type: 'number' },
      { key: 'y', label: '地图坐标 Y（0-680）', type: 'number' },
      { key: 'desc', label: '项目概况', type: 'textarea', required: true },
      { key: 'highlight', label: '亮点标签', type: 'text' }
    ],
    list: ['id', 'name', 'street', 'biz', 'status', 'price']
  },
  policies: {
    title: '政策库', canCreate: true,
    fields: [
      { key: 'id', label: '政策编号', type: 'text', required: true, hint: '如 p15' },
      { key: 'level', label: '层级', type: 'select', options: [{ v: '国家', l: '国家' }, { v: '四川省', l: '四川省' }, { v: '成都市', l: '成都市' }, { v: '天府新区', l: '天府新区' }], required: true },
      { key: 'title', label: '政策名称', type: 'text', required: true },
      { key: 'org', label: '发文机关', type: 'text' },
      { key: 'no', label: '文号', type: 'text' },
      { key: 'date', label: '日期', type: 'text' },
      { key: 'summary', label: '摘要', type: 'textarea' },
      { key: 'tags', label: '标签（逗号分隔）', type: 'tags' }
    ],
    list: ['id', 'level', 'title', 'org', 'date']
  },
  faqs: {
    title: '标准问答', canCreate: true,
    fields: [
      { key: 'id', label: '编号', type: 'text', required: true, hint: '如 F8' },
      { key: 'q', label: '问题', type: 'text', required: true },
      { key: 'a', label: '解答', type: 'textarea', required: true }
    ],
    list: ['id', 'q']
  },
  demands: {
    title: '需求大厅', canCreate: true,
    fields: [
      { key: 'id', label: '需求编号', type: 'text', required: true, hint: '如 D-2026-012' },
      { key: 'org', label: '投资单位', type: 'text', required: true },
      { key: 'type', label: '意向业态', type: 'select', options: bizOptions(), required: true },
      { key: 'area', label: '意向区域', type: 'text' },
      { key: 'scale', label: '规模要求', type: 'text' },
      { key: 'budget', label: '投资预算', type: 'text' },
      { key: 'desc', label: '需求说明', type: 'textarea' },
      { key: 'date', label: '发布日期', type: 'text', hint: '如 2026-12-18' },
      { key: 'matched', label: '已匹配标的数', type: 'number' },
      { key: 'status', label: '状态', type: 'select', options: [{ v: '待审核', l: '待审核' }, { v: '已发布', l: '已发布' }, { v: '撮合中', l: '撮合中' }, { v: '看地安排中', l: '看地安排中' }, { v: '已成交', l: '已成交' }, { v: '已驳回', l: '已驳回' }], required: true }
    ],
    list: ['id', 'org', 'type', 'budget', 'date', 'status']
  },
  agencies: {
    title: '服务机构库', canCreate: true,
    fields: [
      { key: 'id', label: '机构编号', type: 'text', required: true, hint: '如 A19' },
      { key: 'cat', label: '类别', type: 'select', options: ['评估', '测绘', '设计', '法律', '财税', '运营', '金融'].map(c => ({ v: c, l: c })), required: true },
      { key: 'name', label: '机构名称', type: 'text', required: true },
      { key: 'qual', label: '资质', type: 'text' },
      { key: 'scope', label: '服务范围', type: 'textarea' },
      { key: 'since', label: '入驻时间', type: 'text' },
      { key: 'credit', label: '信用评价', type: 'select', options: ['A', 'B+', 'B', '—'].map(c => ({ v: c, l: c })) }
    ],
    list: ['id', 'cat', 'name', 'qual', 'credit']
  },
  listings: {
    title: '挂牌公告', canCreate: true,
    fields: [
      { key: 'code', label: '项目编码', type: 'text', required: true, hint: '对应招商项目编码，如 YX-006' },
      { key: 'name', label: '标的名称', type: 'text', required: true },
      { key: 'start', label: '挂牌时间', type: 'text', required: true },
      { key: 'end', label: '截止时间', type: 'text', required: true },
      { key: 'price', label: '价格', type: 'text' },
      { key: 'status', label: '状态', type: 'select', options: [{ v: '挂牌中', l: '挂牌中' }, { v: '竞价中', l: '竞价中' }, { v: '已截止', l: '已截止' }], required: true },
      { key: 'views', label: '浏览次数', type: 'number' }
    ],
    list: ['code', 'name', 'start', 'end', 'status']
  },
  auctions: {
    title: '竞价大厅', canCreate: true,
    fields: [
      { key: 'code', label: '项目编码', type: 'text', required: true },
      { key: 'name', label: '竞价标的', type: 'text', required: true },
      { key: 'kind', label: '交易品种', type: 'text' },
      { key: 'status', label: '状态', type: 'select', options: [{ v: '未开始', l: '未开始' }, { v: '进行中', l: '进行中' }, { v: '已结束', l: '已结束' }], required: true },
      { key: 'rounds', label: '当前轮次', type: 'number' },
      { key: 'current', label: '当前报价', type: 'text' },
      { key: 'base', label: '起始价', type: 'text' },
      { key: 'end', label: '开始/截止时间', type: 'text' },
      { key: 'bidders', label: '意向方数量', type: 'number' }
    ],
    list: ['code', 'name', 'status', 'current', 'end']
  },
  results: {
    title: '成交公示', canCreate: true,
    fields: [
      { key: 'code', label: '项目编码', type: 'text', required: true },
      { key: 'name', label: '成交标的', type: 'text', required: true },
      { key: 'final', label: '成交价', type: 'text', required: true },
      { key: 'base', label: '底价', type: 'text' },
      { key: 'premium', label: '溢价率', type: 'text' },
      { key: 'date', label: '成交日期', type: 'text' },
      { key: 'kind', label: '交易品种', type: 'text' }
    ],
    list: ['code', 'name', 'final', 'premium', 'date']
  },
  roadshows: {
    title: '路演专场', canCreate: true,
    fields: [
      { key: 'q', label: '季度', type: 'text', required: true, hint: '如 2027 年第一季度' },
      { key: 'theme', label: '专场主题', type: 'text', required: true },
      { key: 'date', label: '时间', type: 'text', required: true },
      { key: 'channel', label: '渠道', type: 'text' },
      { key: 'projects', label: '推介标的数', type: 'number' },
      { key: 'status', label: '状态', type: 'select', options: [{ v: '预告', l: '预告' }, { v: '已举办', l: '已举办' }], required: true },
      { key: 'desc', label: '说明', type: 'textarea' }
    ],
    list: ['q', 'theme', 'date', 'status']
  },
  news: {
    title: '平台动态', canCreate: true,
    fields: [
      { key: 'date', label: '日期', type: 'text', required: true, hint: '如 2026-12-18' },
      { key: 'title', label: '标题', type: 'text', required: true }
    ],
    list: ['date', 'title']
  }
};

function schemaFor(coll) {
  const s = SCHEMAS[coll];
  if (!s) return null;
  return Object.assign({}, s, { fields: s.fields.map(f => Object.assign({}, f)) });
}

/* ---------- 通用工具 ---------- */
function j(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(body);
}
function hashPassword(password, salt) {
  salt = salt || crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return { salt, hash };
}
function verifyPassword(password, salt, expect) {
  try {
    const h = crypto.scryptSync(String(password), salt, 64);
    return crypto.timingSafeEqual(h, Buffer.from(expect, 'hex'));
  } catch (e) { return false; }
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', c => {
      size += c.length;
      if (size > BODY_LIMIT) { reject(new Error('payload too large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
      catch (e) { reject(new Error('invalid json')); }
    });
    req.on('error', reject);
  });
}

/* ---------- 认证 ---------- */
function createUser(username, password, role, display) {
  const { salt, hash } = hashPassword(password);
  db.prepare('INSERT INTO users(username, pass_salt, pass_hash, role, display, created_at) VALUES(?,?,?,?,?,?)')
    .run(username, salt, hash, role, display || username, now());
}
function userCount() { return db.prepare('SELECT COUNT(*) AS c FROM users').get().c; }
function findUser(username) { return db.prepare('SELECT * FROM users WHERE username = ?').get(username); }
function publicUser(u) { return { id: u.id, username: u.username, role: u.role, display: u.display, created_at: u.created_at }; }

function createSession(userId) {
  const token = crypto.randomBytes(32).toString('hex');
  db.prepare('INSERT INTO sessions(token, user_id, expires_at) VALUES(?,?,?)').run(token, userId, Date.now() + SESSION_TTL);
  return token;
}
function userForToken(token) {
  if (!token) return null;
  const s = db.prepare('SELECT * FROM sessions WHERE token = ?').get(token);
  if (!s || s.expires_at < Date.now()) return null;
  const u = db.prepare('SELECT * FROM users WHERE id = ?').get(s.user_id);
  return u || null;
}

/* 登录失败限速（内存，按 IP） */
const loginFails = {};
function loginRateOk(ip) {
  const rec = loginFails[ip];
  if (!rec) return true;
  return !(rec.count >= 10 && Date.now() - rec.last < 10 * 60 * 1000);
}
function noteLoginFail(ip) {
  const rec = loginFails[ip] || { count: 0, last: 0 };
  if (Date.now() - rec.last > 3600 * 1000) rec.count = 0;
  rec.count++; rec.last = Date.now();
  loginFails[ip] = rec;
}
/* 公开提交限速（内存，按 IP，每小时 20 次） */
const publicPosts = {};
function publicRateOk(ip) {
  const rec = publicPosts[ip] || { count: 0, last: 0 };
  if (Date.now() - rec.last > 3600 * 1000) { rec.count = 0; }
  return rec.count < 20;
}
function notePublicPost(ip) {
  const rec = publicPosts[ip] || { count: 0, last: 0 };
  if (Date.now() - rec.last > 3600 * 1000) rec.count = 0;
  rec.count++; rec.last = Date.now();
  publicPosts[ip] = rec;
}

/* ---------- 文档集合读写 ---------- */
function listDocs(coll) {
  return db.prepare('SELECT data FROM docs WHERE coll = ? ORDER BY rowid').all(coll).map(r => JSON.parse(r.data));
}
function getDoc(coll, id) {
  const r = db.prepare('SELECT data FROM docs WHERE coll = ? AND id = ?').get(coll, id);
  return r ? JSON.parse(r.data) : null;
}
function putDoc(coll, id, data) {
  db.prepare('INSERT INTO docs(coll, id, data, updated_at) VALUES(?,?,?,?) ON CONFLICT(coll, id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at')
    .run(coll, String(id), JSON.stringify(data), now());
}
function delDoc(coll, id) {
  db.prepare('DELETE FROM docs WHERE coll = ? AND id = ?').run(coll, String(id));
}
function nextAutoId(coll, prefix) {
  const n = db.prepare('SELECT COUNT(*) AS c FROM docs WHERE coll = ?').get(coll).c;
  return prefix + (n + 1);
}

/* 校验并规整一条记录 */
function sanitizeRecord(coll, input, existingId) {
  const schema = SCHEMAS[coll];
  if (!schema) return { err: '未知集合' };
  const out = {};
  let id = existingId;
  for (const f of schema.fields) {
    let v = input[f.key];
    if (f.type === 'bool') { v = !!v; out[f.key] = v; continue; }
    if (v === undefined || v === null || v === '') {
      if (f.required) return { err: '「' + f.label + '」为必填项' };
      if (f.key === 'id' || (coll === 'listings' && f.key === 'code')) continue;
      out[f.key] = (f.type === 'number') ? 0 : (f.type === 'tags' ? [] : '');
      continue;
    }
    if (f.type === 'number') {
      const n = parseFloat(v);
      if (isNaN(n)) return { err: '「' + f.label + '」需为数字' };
      out[f.key] = n;
      continue;
    }
    if (f.type === 'select') {
      const s = String(v);
      if (f.options && f.options.length && !f.options.some(o => o.v === s)) return { err: '「' + f.label + '」取值不合法' };
      out[f.key] = s;
      continue;
    }
    if (f.type === 'tags') {
      const arr = Array.isArray(v) ? v : String(v).split(/[,，、\s]+/).filter(Boolean);
      out[f.key] = arr.slice(0, 20).map(x => String(x).trim());
      continue;
    }
    /* text / textarea */
    const s = String(v).trim();
    if (s.length > (f.type === 'textarea' ? 4000 : 200)) return { err: '「' + f.label + '」内容过长' };
    out[f.key] = s;
    if (f.key === 'id' || (coll === 'listings' && f.key === 'code')) id = s;
  }
  if (coll === 'listings' && !out.code) return { err: '「项目编码」为必填项' };
  /* id 默认生成 */
  if (!id && !out.id) {
    const prefix = { projects: 'X', policies: 'p', faqs: 'F', demands: 'D', agencies: 'A', listings: 'L', auctions: 'A', results: 'R', roadshows: 'RS', news: 'N' }[coll] || 'X';
    id = prefix + Date.now().toString(36);
    out.id = id;
  } else if (id && !out.id) {
    out.id = id;
  }
  /* id 唯一性 */
  const idField = (coll === 'listings') ? 'code' : 'id';
  const checkId = id || out.id;
  const dup = listDocs(coll).some(d => String(d[idField]) === String(checkId) && String(d.id) !== String(existingId || ''));
  if (dup) return { err: '编号已存在：' + checkId };
  return { data: out, id: String(checkId) };
}

/* ---------- 静态文件 ---------- */
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8', '.ico': 'image/x-icon', '.map': 'application/json'
};
function serveStatic(req, res, pathname) {
  let p = decodeURIComponent(pathname);
  if (p === '/admin') { res.writeHead(301, { Location: '/admin/' }); res.end(); return; }
  if (p === '/') p = '/index.html';
  if (p === '/admin/') p = '/admin/index.html';
  const file = path.normalize(path.join(ROOT, p));
  if (!file.startsWith(ROOT)) { res.writeHead(403); res.end('Forbidden'); return; }
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('Not Found'); return; }
    const ext = path.extname(file).toLowerCase();
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Content-Length': st.size, 'Cache-Control': 'no-cache' });
    fs.createReadStream(file).pipe(res);
  });
}

/* ---------- API 处理 ---------- */
async function handleApi(req, res, pathname, query) {
  const ip = req.socket.remoteAddress || '?';
  const method = req.method;
  const parts = pathname.split('/').filter(Boolean); /* ['api', ...] */
  const a = parts.slice(1);

  /* --- 公开端点 --- */
  if (method === 'GET' && pathname === '/api/health') return j(res, 200, { ok: true, time: now() });
  if (method === 'GET' && pathname === '/api/auth/status') return j(res, 200, { setup: userCount() > 0 });

  if (method === 'POST' && pathname === '/api/auth/setup') {
    if (userCount() > 0) return j(res, 403, { ok: false, msg: '系统已初始化，请直接登录' });
    const body = await readBody(req);
    const username = String(body.username || '').trim(), password = String(body.password || '');
    if (!/^[a-zA-Z0-9_]{3,20}$/.test(username)) return j(res, 400, { ok: false, msg: '用户名需为 3-20 位字母数字下划线' });
    if (password.length < 8) return j(res, 400, { ok: false, msg: '密码至少 8 位' });
    createUser(username, password, 'admin', body.display || '系统管理员');
    console.log('[AUTH] 初始管理员创建:', username);
    return j(res, 200, { ok: true });
  }

  if (method === 'POST' && pathname === '/api/auth/login') {
    if (!loginRateOk(ip)) return j(res, 429, { ok: false, msg: '失败次数过多，请 10 分钟后再试' });
    const body = await readBody(req);
    const u = findUser(String(body.username || '').trim());
    if (!u || !verifyPassword(body.password, u.pass_salt, u.pass_hash)) {
      noteLoginFail(ip);
      return j(res, 401, { ok: false, msg: '用户名或密码错误' });
    }
    const token = createSession(u.id);
    console.log('[AUTH] 登录成功:', u.username);
    return j(res, 200, { ok: true, token, user: publicUser(u) });
  }

  if (method === 'GET' && pathname === '/api/bootstrap') {
    const data = {};
    CONFIG_KEYS.forEach(k => { data[k] = cfg(k); });
    DOC_COLL.forEach(coll => {
      data[coll] = listDocs(coll);
      if (coll === 'demands') data[coll] = data[coll].filter(d => d.status !== '待审核' && d.status !== '已驳回');
    });
    return j(res, 200, { data });
  }

  if (method === 'POST' && pathname === '/api/demands') {
    if (!publicRateOk(ip)) return j(res, 429, { ok: false, msg: '提交过于频繁，请稍后再试' });
    const body = await readBody(req);
    const org = String(body.org || '').trim(), desc = String(body.desc || '').trim();
    if (!org || org.length > 100) return j(res, 400, { ok: false, msg: '请填写投资单位名称' });
    if (desc.length > 1000) return j(res, 400, { ok: false, msg: '需求说明过长' });
    const b = bizOptions();
    const type = b.some(o => o.v === body.type) ? body.type : (b[0] ? b[0].v : 'fa');
    const rec = {
      id: 'D-' + Date.now().toString(36).toUpperCase(),
      org, person: String(body.person || '').slice(0, 50), type,
      area: String(body.area || '').slice(0, 100), scale: '',
      budget: String(body.budget || '').slice(0, 50), desc: desc || '（待补充说明）',
      date: now().slice(0, 10), matched: 0, status: '待审核',
      tel: String(body.tel || '').slice(0, 30)
    };
    putDoc('demands', rec.id, rec);
    notePublicPost(ip);
    console.log('[DEMAND] 新需求提交:', rec.id, org);
    return j(res, 200, { ok: true, id: rec.id });
  }

  if (method === 'POST' && pathname === '/api/contacts') {
    if (!publicRateOk(ip)) return j(res, 429, { ok: false, msg: '提交过于频繁，请稍后再试' });
    const body = await readBody(req);
    const org = String(body.org || '').trim(), tel = String(body.tel || '').trim();
    if (!org || org.length > 100) return j(res, 400, { ok: false, msg: '请填写单位或姓名' });
    if (!tel || tel.length > 30) return j(res, 400, { ok: false, msg: '请填写联系电话' });
    const r = db.prepare('INSERT INTO contacts(org, tel, msg, pid, status, created_at, ip) VALUES(?,?,?,?,?,?,?)')
      .run(org, tel, String(body.msg || '').slice(0, 1000), String(body.pid || '').slice(0, 100), '新', now(), ip);
    notePublicPost(ip);
    console.log('[CONTACT] 新对接登记:', r.lastInsertRowid, org);
    return j(res, 200, { ok: true, id: r.lastInsertRowid });
  }

  /* --- 以下需要登录 --- */
  const authHeader = req.headers['authorization'] || '';
  const token = authHeader.replace(/^Bearer\s+/i, '');
  const user = userForToken(token);
  if (!user) return j(res, 401, { ok: false, msg: '未登录或会话已过期' });

  if (method === 'POST' && pathname === '/api/auth/logout') {
    db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
    return j(res, 200, { ok: true });
  }
  if (method === 'GET' && pathname === '/api/auth/me') return j(res, 200, { ok: true, user: publicUser(user) });

  if (method === 'GET' && pathname === '/api/admin/overview') {
    const projects = listDocs('projects');
    const demands = listDocs('demands');
    const contacts = db.prepare('SELECT * FROM contacts ORDER BY id DESC LIMIT 10').all();
    return j(res, 200, {
      ok: true,
      counts: {
        projects: projects.length,
        ready: projects.filter(p => p.status === 'ready').length,
        open: projects.filter(p => p.status === 'open').length,
        hold: projects.filter(p => p.status === 'hold').length,
        listings: listDocs('listings').length,
        results: listDocs('results').length,
        demands: demands.length,
        pendingDemands: demands.filter(d => d.status === '待审核').length,
        contacts: db.prepare('SELECT COUNT(*) AS c FROM contacts').get().c,
        newContacts: db.prepare("SELECT COUNT(*) AS c FROM contacts WHERE status = '新'").get().c,
        policies: listDocs('policies').length,
        agencies: listDocs('agencies').length,
        users: userCount()
      },
      recentContacts: contacts,
      pendingDemands: demands.filter(d => d.status === '待审核').slice(0, 10)
    });
  }

  if (method === 'GET' && pathname === '/api/admin/schema') {
    const out = {};
    Object.keys(SCHEMAS).forEach(coll => { out[coll] = schemaFor(coll); });
    return j(res, 200, { ok: true, schemas: out, collections: Object.keys(SCHEMAS) });
  }

  if (method === 'GET' && pathname === '/api/admin/meta') return j(res, 200, { ok: true, meta: cfg('meta') });
  if (method === 'PUT' && pathname === '/api/admin/meta') {
    if (user.role !== 'admin') return j(res, 403, { ok: false, msg: '需要管理员权限' });
    const body = await readBody(req);
    const m = cfg('meta') || {};
    ['hotline', 'version', 'dataAsOf'].forEach(k => {
      if (body[k] !== undefined) m[k] = String(body[k]).slice(0, 200);
    });
    db.prepare('INSERT INTO config(key, data, updated_at) VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at')
      .run('meta', JSON.stringify(m), now());
    return j(res, 200, { ok: true, meta: m });
  }

  if (pathname === '/api/admin/contacts') {
    if (method === 'GET') return j(res, 200, { ok: true, list: db.prepare('SELECT * FROM contacts ORDER BY id DESC LIMIT 500').all() });
    if (method === 'PUT' && a[1]) {
      const body = await readBody(req);
      const st = ['新', '跟进中', '已对接', '已关闭'].includes(body.status) ? body.status : '新';
      db.prepare('UPDATE contacts SET status = ? WHERE id = ?').run(st, a[1]);
      return j(res, 200, { ok: true });
    }
  }

  if (pathname === '/api/admin/users') {
    if (user.role !== 'admin') return j(res, 403, { ok: false, msg: '需要管理员权限' });
    if (method === 'GET') return j(res, 200, { ok: true, list: db.prepare('SELECT id, username, role, display, created_at FROM users ORDER BY id').all() });
    if (method === 'POST') {
      const body = await readBody(req);
      const username = String(body.username || '').trim(), password = String(body.password || '');
      if (!/^[a-zA-Z0-9_]{3,20}$/.test(username)) return j(res, 400, { ok: false, msg: '用户名需为 3-20 位字母数字下划线' });
      if (findUser(username)) return j(res, 400, { ok: false, msg: '用户名已存在' });
      if (password.length < 8) return j(res, 400, { ok: false, msg: '密码至少 8 位' });
      const role = body.role === 'admin' ? 'admin' : 'editor';
      createUser(username, password, role, body.display || username);
      return j(res, 200, { ok: true });
    }
    if (method === 'PUT' && a[1]) {
      const body = await readBody(req);
      const target = db.prepare('SELECT * FROM users WHERE id = ?').get(a[1]);
      if (!target) return j(res, 404, { ok: false, msg: '用户不存在' });
      const role = body.role === 'admin' ? 'admin' : (body.role === 'editor' ? 'editor' : target.role);
      if (target.role === 'admin' && role !== 'admin') {
        const admins = db.prepare("SELECT COUNT(*) AS c FROM users WHERE role = 'admin'").get().c;
        if (admins <= 1) return j(res, 400, { ok: false, msg: '不能降级最后一个管理员' });
      }
      if (body.password) {
        if (String(body.password).length < 8) return j(res, 400, { ok: false, msg: '密码至少 8 位' });
        const { salt, hash } = hashPassword(body.password);
        db.prepare('UPDATE users SET pass_salt = ?, pass_hash = ?, role = ?, display = ? WHERE id = ?')
          .run(salt, hash, role, String(body.display || target.display).slice(0, 50), a[1]);
        db.prepare('DELETE FROM sessions WHERE user_id = ?').run(a[1]);
      } else {
        db.prepare('UPDATE users SET role = ?, display = ? WHERE id = ?').run(role, String(body.display || target.display).slice(0, 50), a[1]);
      }
      return j(res, 200, { ok: true });
    }
    if (method === 'DELETE' && a[1]) {
      const target = db.prepare('SELECT * FROM users WHERE id = ?').get(a[1]);
      if (!target) return j(res, 404, { ok: false, msg: '用户不存在' });
      if (target.id === user.id) return j(res, 400, { ok: false, msg: '不能删除当前登录账号' });
      if (target.role === 'admin') {
        const admins = db.prepare("SELECT COUNT(*) AS c FROM users WHERE role = 'admin'").get().c;
        if (admins <= 1) return j(res, 400, { ok: false, msg: '不能删除最后一个管理员' });
      }
      db.prepare('DELETE FROM users WHERE id = ?').run(a[1]);
      db.prepare('DELETE FROM sessions WHERE user_id = ?').run(a[1]);
      return j(res, 200, { ok: true });
    }
  }

  /* --- 通用文档集合 CRUD --- */
  if (a[0] === 'admin' && DOC_COLL.includes(a[1])) {
    const coll = a[1];
    if (method === 'GET' && !a[2]) return j(res, 200, { ok: true, list: listDocs(coll) });
    if (method === 'POST' && !a[2]) {
      const body = await readBody(req);
      const r = sanitizeRecord(coll, body, null);
      if (r.err) return j(res, 400, { ok: false, msg: r.err });
      putDoc(coll, r.id, r.data);
      console.log('[ADMIN] 新增', coll, r.id);
      return j(res, 200, { ok: true, id: r.id, data: r.data });
    }
    if ((method === 'PUT' || method === 'DELETE') && a[2]) {
      const id = a[2];
      const existing = getDoc(coll, id);
      if (!existing) return j(res, 404, { ok: false, msg: '记录不存在' });
      if (method === 'DELETE') {
        delDoc(coll, id);
        console.log('[ADMIN] 删除', coll, id);
        return j(res, 200, { ok: true });
      }
      const body = await readBody(req);
      const r = sanitizeRecord(coll, body, id);
      if (r.err) return j(res, 400, { ok: false, msg: r.err });
      if (r.id !== id) { delDoc(coll, id); }
      putDoc(coll, r.id, r.data);
      console.log('[ADMIN] 更新', coll, r.id);
      return j(res, 200, { ok: true, id: r.id, data: r.data });
    }
  }

  return j(res, 404, { ok: false, msg: '接口不存在' });
}

/* ---------- 服务器 ---------- */
const server = http.createServer((req, res) => {
  const t0 = Date.now();
  const u = new URL(req.url, 'http://x');
  const pathname = u.pathname;
  if (pathname.startsWith('/api/')) {
    handleApi(req, res, pathname, u.searchParams).catch(e => {
      console.error('[API ERROR]', req.method, pathname, e.message);
      if (!res.headersSent) j(res, 500, { ok: false, msg: '服务器内部错误' });
    });
  } else if (req.method === 'GET' || req.method === 'HEAD') {
    serveStatic(req, res, pathname);
  } else {
    res.writeHead(405); res.end('Method Not Allowed');
  }
});
server.on('error', function (e) {
  console.error('[FATAL] 端口监听失败:', e.code, e.message);
  process.exit(1);
});
server.listen(PORT, HOST, () => {
  console.log('[START] 招商综合服务平台后端已启动:', HOST + ':' + PORT);
  console.log('[START] 数据库:', DB_PATH);
  console.log('[START] 静态根目录:', ROOT);
  console.log('[START] 初始化状态:', userCount() > 0 ? '已有管理员' : '首次运行，请在管理端创建管理员');
});
process.on('SIGTERM', () => { console.log('[STOP] 收到终止信号'); process.exit(0); });
process.on('uncaughtException', e => { console.error('[UNCAUGHT]', e); });
