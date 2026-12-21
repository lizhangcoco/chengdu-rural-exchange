/* 最小闭环一期：领域公共件（校验、编码、限流、审计、后台鉴权、分页） */
import config from './config.js';
import db from './db.js';

export class DomainError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

/** 去除控制字符与尖括号，避免注入到页面属性；统一截断长度 */
export const clean = (v, max = 200) =>
  String(v ?? '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, max);

export const cleanMultiline = (v, max = 2000) =>
  String(v ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f<>]/g, '').trim().slice(0, max);

export const PHONE_RE = /^1[3-9]\d{9}$|^0\d{2,3}-?\d{7,8}$/;

export function needPhone(v, label = '联系电话') {
  const s = clean(v, 24);
  if (!PHONE_RE.test(s)) throw new DomainError(`请填写有效的${label}`);
  return s;
}

export const nowIso = () => new Date().toISOString();

/** 北京日期 YYYYMMDD */
export function dayKey() {
  return new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10).replace(/-/g, '');
}

/** 按日流水号：前缀 + 日期 + 4 位序号（如 LD202612210001） */
export function nextDailyCode(prefix, table, column, width = 4) {
  const day = dayKey();
  const head = `${prefix}${day}`;
  const row = db.prepare(`SELECT ${column} c FROM ${table} WHERE ${column} LIKE ? ORDER BY ${column} DESC LIMIT 1`).get(`${head}%`);
  let n = 1;
  if (row && row.c) {
    const tail = String(row.c).slice(head.length);
    if (/^\d+$/.test(tail)) n = Number(tail) + 1;
  }
  return `${head}${String(n).padStart(width, '0')}`;
}

/** 全局顺序码：前缀 + 6 位序号（如资产码 ZC000001） */
export function nextSeqCode(prefix, table, column, width = 6) {
  const row = db.prepare(`SELECT ${column} c FROM ${table} WHERE ${column} LIKE ? ORDER BY ${column} DESC LIMIT 1`).get(`${prefix}%`);
  let n = 1;
  if (row && row.c) {
    const tail = String(row.c).slice(prefix.length);
    if (/^\d+$/.test(tail)) n = Number(tail) + 1;
  }
  return `${prefix}${String(n).padStart(width, '0')}`;
}

/* ---------------- 限流：同 IP 窗口内次数 ---------------- */
const buckets = new Map();

export function rateLimit(ip, key, max = 5, windowMs = 10 * 60 * 1000) {
  const now = Date.now();
  const mapKey = `${key}|${String(ip || 'unknown')}`;
  const list = (buckets.get(mapKey) || []).filter((t) => now - t < windowMs);
  if (list.length >= max) {
    return { ok: false, retryAfter: Math.ceil((windowMs - (now - list[0])) / 1000) };
  }
  list.push(now);
  buckets.set(mapKey, list);
  if (buckets.size > 5000) {
    for (const [k, v] of buckets) if (!v.some((t) => now - t < windowMs)) buckets.delete(k);
  }
  return { ok: true };
}

export function clientIp(req) {
  const fwd = String(req?.headers?.['x-forwarded-for'] || '').split(',')[0].trim();
  return fwd || String(req?.socket?.remoteAddress || '').replace(/^::ffff:/, '') || 'unknown';
}

/* ---------------- 后台鉴权（沿用 x-admin-token + 操作人） ---------------- */
export function isAdmin(req) {
  return req?.headers?.['x-admin-token'] === config.adminToken;
}

export function requireAdmin(req) {
  if (!isAdmin(req)) throw new DomainError('管理令牌无效', 401);
}

export function actorOf(req, body) {
  const raw = String(req?.headers?.['x-admin-actor'] || body?.actor || '平台管理员');
  try {
    const s = decodeURIComponent(raw).slice(0, 40);
    return s || '平台管理员';
  } catch {
    return raw.slice(0, 40) || '平台管理员';
  }
}

/* ---------------- 审计日志 ---------------- */
export function audit(entity, entityId, action, actor, detail = '') {
  db.prepare('INSERT INTO audit_logs(entity, entity_id, action, actor, detail, created_at) VALUES(?,?,?,?,?,?)')
    .run(entity, String(entityId ?? ''), action, actor || '平台管理员', detail, nowIso());
}

export function listAudit({ entity = '', q = '', limit = 80 } = {}) {
  const w = [];
  const params = [];
  if (entity) { w.push('entity = ?'); params.push(entity); }
  if (q) {
    w.push('(entity_id LIKE ? OR action LIKE ? OR actor LIKE ? OR detail LIKE ?)');
    const like = `%${q}%`;
    params.push(like, like, like, like);
  }
  const where = w.length ? ` WHERE ${w.join(' AND ')}` : '';
  return db.prepare(`SELECT * FROM audit_logs${where} ORDER BY id DESC LIMIT ?`).all(...params, Math.min(300, Math.max(1, limit)));
}

/* ---------------- 分页与图片归一 ---------------- */
export function pageParams(query = {}, defaultSize = 12, maxSize = 60) {
  const page = Math.max(1, Number(query.page) || 1);
  const pageSize = Math.min(maxSize, Math.max(1, Number(query.pageSize) || defaultSize));
  return { page, pageSize, offset: (page - 1) * pageSize };
}

export function imageList(v) {
  let arr = v;
  if (typeof v === 'string') {
    try { arr = JSON.parse(v); } catch { arr = v.split(/[\n,]/); }
  }
  if (!Array.isArray(arr)) return [];
  return arr
    .map((s) => String(s || '').trim())
    .filter((s) => s && (s.startsWith('/') || /^https?:\/\//i.test(s)))
    .slice(0, 9);
}

/** 数字字段：空值返回 null，非法值报错 */
export function numField(v, label, { min = 0, max = 1e9 } = {}) {
  if (v === '' || v === null || v === undefined) return null;
  const n = Number(v);
  if (!Number.isFinite(n)) throw new DomainError(`${label}需填写数字`);
  if (n < min || n > max) throw new DomainError(`${label}超出合理范围`);
  return n;
}

/** 精简项目信息，用于全链路跳转与反查 */
export function projectBrief(projectId) {
  const p = db.prepare(`SELECT zcfxxid, xmbh, xmname, street, street_code, village, address,
      zcgltype, industry, area, area_unit, status, has_deal, publish_at
    FROM projects WHERE zcfxxid = ?`).get(String(projectId || ''));
  if (!p) return null;
  return {
    id: p.zcfxxid,
    xmbh: p.xmbh || '',
    name: p.xmname,
    street: p.street || '',
    streetCode: p.street_code || '',
    village: p.village || '',
    address: p.address || '',
    industry: p.industry || '',
    area: p.area ?? null,
    areaUnit: p.area_unit || '',
    status: p.status || '',
    dealt: Number(p.has_deal) === 1
  };
}

export function assetByProject(projectId) {
  return db.prepare(`SELECT a.code FROM assets a JOIN asset_projects ap ON ap.asset_code = a.code
    WHERE ap.project_id = ? LIMIT 1`).get(String(projectId || ''))?.code || '';
}
