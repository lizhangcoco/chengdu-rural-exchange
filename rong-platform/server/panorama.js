/* 全景素材：校验、待审记录、审核发布、清单原子写与审计（无第三方依赖） */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import config from './config.js';
import { db } from './db.js';

const PUBLIC_DIR = config.publicDir;
export const PANORAMA_DIR = path.join(PUBLIC_DIR, 'assets', 'panorama');
export const PENDING_DIR = path.join(PANORAMA_DIR, 'pending');
const MANIFEST_FILE = path.join(PUBLIC_DIR, 'assets', 'data', 'panoramas.json');
const DATA_DIR = path.join(config.dbFile, '..');
const RECORDS_FILE = path.join(DATA_DIR, 'panorama-records.json');
const AUDIT_FILE = path.join(DATA_DIR, 'panorama-audit.jsonl');
const BACKUP_DIR = path.join(DATA_DIR, 'panorama-backups');

const FULL_MAX = 20 * 1024 * 1024;
const THUMB_MAX = 1024 * 1024;
export const LIMITS = { fullMax: FULL_MAX, thumbMax: THUMB_MAX, minWidth: 2048, minHeight: 1024, ratio: 2, ratioTolerance: 0.02 };

fs.mkdirSync(PENDING_DIR, { recursive: true });
fs.mkdirSync(BACKUP_DIR, { recursive: true });

const ID_RE = /^[A-Za-z0-9_-]{4,64}$/;
const CODE_RE = /^[A-Z0-9]{6,24}$/;

class PanoError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}
export { PanoError };

/* ---------------- 序列化写：避免并发审核互相覆盖 ---------------- */
let chain = Promise.resolve();
function withLock(fn) {
  const run = chain.then(fn, fn);
  chain = run.then(() => undefined, () => undefined);
  return run;
}

function writeJsonAtomic(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`);
  fs.renameSync(tmp, file);
}

function backupManifest() {
  if (!fs.existsSync(MANIFEST_FILE)) return;
  const ts = new Date().toISOString().replace(/[:.]/g, '-');
  const dest = path.join(BACKUP_DIR, `panoramas-${ts}.json`);
  fs.copyFileSync(MANIFEST_FILE, dest);
  const files = fs.readdirSync(BACKUP_DIR).filter((f) => f.startsWith('panoramas-')).sort();
  for (const old of files.slice(0, Math.max(0, files.length - 20))) {
    try { fs.unlinkSync(path.join(BACKUP_DIR, old)); } catch { /* ignore */ }
  }
}

export function readManifest() {
  try {
    const data = JSON.parse(fs.readFileSync(MANIFEST_FILE, 'utf8'));
    return { version: 1, ...data, items: Array.isArray(data.items) ? data.items : [] };
  } catch {
    return { version: 1, updatedAt: new Date().toISOString().slice(0, 10), items: [] };
  }
}

function saveManifest(data) {
  backupManifest();
  data.updatedAt = new Date().toISOString().slice(0, 10);
  writeJsonAtomic(MANIFEST_FILE, data);
}

/* ---------------- 待审记录 ---------------- */
function readRecords() {
  try {
    const data = JSON.parse(fs.readFileSync(RECORDS_FILE, 'utf8'));
    return { version: 1, records: Array.isArray(data.records) ? data.records : [] };
  } catch {
    return { version: 1, records: [] };
  }
}

function saveRecords(data) {
  writeJsonAtomic(RECORDS_FILE, data);
}

function audit(entry) {
  fs.appendFileSync(AUDIT_FILE, `${JSON.stringify({ at: new Date().toISOString(), ...entry })}\n`);
}

export function listAudit(limit = 100) {
  if (!fs.existsSync(AUDIT_FILE)) return [];
  const lines = fs.readFileSync(AUDIT_FILE, 'utf8').trim().split('\n').filter(Boolean).slice(-Math.min(500, Math.max(1, limit)));
  return lines.map((l) => {
    try { return JSON.parse(l); } catch { return null; }
  }).filter(Boolean).reverse();
}

/* ---------------- 图片识别（magic + 尺寸） ---------------- */
function jpegMeta(buf) {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return null;
  let i = 2;
  while (i + 9 < buf.length) {
    if (buf[i] !== 0xff) { i += 1; continue; }
    const marker = buf[i + 1];
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { i += 2; continue; }
    if (marker === 0xd9 || marker === 0xda) break;
    const len = buf.readUInt16BE(i + 2);
    if (len < 2) break;
    const isSof = marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker);
    if (isSof && i + 9 <= buf.length) {
      return { type: 'jpeg', height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7), ext: 'jpg', mime: 'image/jpeg' };
    }
    i += 2 + len;
  }
  return null;
}

function pngMeta(buf) {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  if (buf.length < 24 || !buf.subarray(0, 8).equals(sig)) return null;
  return { type: 'png', width: buf.readUInt32BE(16), height: buf.readUInt32BE(20), ext: 'png', mime: 'image/png' };
}

function webpMeta(buf) {
  if (buf.length < 30 || buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WEBP') return null;
  const chunk = buf.toString('ascii', 12, 16);
  if (chunk === 'VP8X') {
    return { type: 'webp', width: 1 + buf.readUIntLE(24, 3), height: 1 + buf.readUIntLE(27, 3), ext: 'webp', mime: 'image/webp' };
  }
  if (chunk === 'VP8 ') {
    return { type: 'webp', width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff, ext: 'webp', mime: 'image/webp' };
  }
  if (chunk === 'VP8L') {
    const b = buf;
    const width = 1 + (((b[22] & 0x3f) << 8) | b[21]);
    const height = 1 + (((b[24] & 0xf) << 10) | (b[23] << 2) | ((b[22] & 0xc0) >> 6));
    return { type: 'webp', width, height, ext: 'webp', mime: 'image/webp' };
  }
  return null;
}

export function sniffImage(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 16) return null;
  return jpegMeta(buf) || pngMeta(buf) || webpMeta(buf);
}

function ratioOk(w, h) {
  if (!w || !h) return false;
  const r = w / h;
  return Math.abs(r - LIMITS.ratio) <= LIMITS.ratioTolerance * LIMITS.ratio;
}

function validateFull(buf) {
  if (!buf || !buf.length) throw new PanoError('请上传全景原图');
  if (buf.length > FULL_MAX) throw new PanoError(`全景原图超过 ${Math.round(FULL_MAX / 1048576)}MB 限制`, 413);
  const meta = sniffImage(buf);
  if (!meta) throw new PanoError('无法识别的图片格式，请上传 JPEG / PNG / WebP', 415);
  if (meta.width < LIMITS.minWidth || meta.height < LIMITS.minHeight) {
    throw new PanoError(`全景图尺寸不足：当前 ${meta.width}×${meta.height}，至少 ${LIMITS.minWidth}×${LIMITS.minHeight}`);
  }
  if (!ratioOk(meta.width, meta.height)) {
    throw new PanoError(`全景图比例需为 2:1：当前 ${meta.width}×${meta.height}（宽高比 ${(meta.width / meta.height).toFixed(2)}）`);
  }
  if (meta.width > 16384 || meta.height > 8192) throw new PanoError('全景图尺寸超出上限（最大 16384×8192）');
  return meta;
}

function validateThumb(buf) {
  if (!buf || !buf.length) throw new PanoError('缩略图缺失，请刷新页面重试');
  if (buf.length > THUMB_MAX) throw new PanoError('缩略图超过 1MB 限制', 413);
  const meta = sniffImage(buf);
  if (!meta) throw new PanoError('缩略图格式无效', 415);
  if (meta.width < 320 || meta.height < 160 || !ratioOk(meta.width, meta.height)) {
    throw new PanoError(`缩略图需为 2:1 且不小于 320×160（当前 ${meta.width}×${meta.height}）`);
  }
  return meta;
}

/* ---------------- 项目 ---------------- */
const PROJECT_SQL = `SELECT zcfxxid id, xmbh, xmname name, street, street_code streetCode, village, status,
  area, area_unit areaUnit, price, price_unit priceUnit FROM projects`;

export function getProject(projectId) {
  if (!ID_RE.test(String(projectId || ''))) return null;
  return db.prepare(`${PROJECT_SQL} WHERE zcfxxid = ?`).get(projectId) || null;
}

export function searchProjects(q = '', limit = 20) {
  const kw = String(q || '').trim();
  const panoSet = new Set(readManifest().items.map((it) => it.projectId));
  const rows = kw
    ? db.prepare(`${PROJECT_SQL} WHERE xmname LIKE ? OR xmbh LIKE ? OR street LIKE ? OR village LIKE ? OR zcfxxid = ?
        ORDER BY COALESCE(publish_at, created_at) DESC LIMIT ?`).all(`%${kw}%`, `%${kw}%`, `%${kw}%`, `%${kw}%`, kw, limit)
    : db.prepare(`${PROJECT_SQL} ORDER BY COALESCE(publish_at, created_at) DESC LIMIT ?`).all(limit);
  return rows.map((r) => ({ ...r, hasPano: panoSet.has(r.id) }));
}

/* ---------------- 限流 ---------------- */
const hits = new Map();
const WINDOW_MS = 10 * 60 * 1000;
const MAX_HITS = 5;

export function checkRate(ip) {
  const now = Date.now();
  const key = String(ip || 'unknown');
  const list = (hits.get(key) || []).filter((t) => now - t < WINDOW_MS);
  if (list.length >= MAX_HITS) {
    const retry = Math.ceil((WINDOW_MS - (now - list[0])) / 1000);
    return { ok: false, retryAfter: retry };
  }
  list.push(now);
  hits.set(key, list);
  if (hits.size > 5000) {
    for (const [k, v] of hits) if (!v.some((t) => now - t < WINDOW_MS)) hits.delete(k);
  }
  return { ok: true };
}

/* ---------------- multipart 解析 ---------------- */
export function parseMultipart(buf, boundary) {
  const result = { fields: {}, files: {} };
  const dash = Buffer.from(`--${boundary}`);
  let pos = buf.indexOf(dash);
  if (pos < 0) throw new PanoError('上传数据格式无效', 400);
  while (pos >= 0) {
    const start = pos + dash.length;
    if (buf.toString('ascii', start, start + 2) === '--') break;
    const headStart = start + 2;
    const headEnd = buf.indexOf('\r\n\r\n', headStart);
    if (headEnd < 0) break;
    const headers = buf.toString('utf8', headStart, headEnd);
    const next = buf.indexOf(dash, headEnd + 4);
    if (next < 0) break;
    const content = buf.subarray(headEnd + 4, Math.max(headEnd + 4, next - 2));
    const nameMatch = /name="([^"]+)"/i.exec(headers);
    const fileMatch = /filename="([^"]*)"/i.exec(headers);
    const typeMatch = /content-type:\s*([^\r\n;]+)/i.exec(headers);
    const name = nameMatch ? nameMatch[1] : '';
    if (name && fileMatch) {
      result.files[name] = {
        filename: path.basename(fileMatch[1] || ''),
        type: (typeMatch ? typeMatch[1] : '').trim().toLowerCase(),
        data: Buffer.from(content)
      };
    } else if (name) {
      result.fields[name] = content.toString('utf8').trim();
    }
    pos = next;
  }
  return result;
}

const cleanText = (v, max) => String(v ?? '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, max);

function defaultScene(project) {
  const place = project?.village || project?.street || '项目';
  return `${place}全景`;
}

function makeCode(prefix = 'P') {
  const t = Date.now().toString(36).toUpperCase().slice(-5);
  const r = crypto.randomBytes(3).toString('hex').toUpperCase().slice(0, 4);
  return `${prefix}${t}${r}`;
}

const hashIp = (ip) => crypto.createHash('sha256').update(String(ip || '')).digest('hex').slice(0, 12);

/* ---------------- 提交（公开） ---------------- */
export function createSubmission({ fields, files, ip }) {
  return withLock(() => {
    const project = getProject(fields.projectId);
    if (!project) throw new PanoError('项目不存在，请重新选择', 400);
    const full = files?.full?.data;
    const thumb = files?.thumb?.data;
    const meta = validateFull(full);
    const tmeta = validateThumb(thumb);

    const code = makeCode('P');
    const fullName = `${code}.${meta.ext}`;
    const thumbName = `${code}-thumb.${tmeta.ext}`;
    fs.writeFileSync(path.join(PENDING_DIR, fullName), full);
    fs.writeFileSync(path.join(PENDING_DIR, thumbName), thumb);

    const store = readRecords();
    const record = {
      code,
      projectId: project.id,
      projectName: project.name,
      xmbh: project.xmbh || '',
      street: project.street || '',
      scene: cleanText(fields.scene, 30) || defaultScene(project),
      uploader: cleanText(fields.uploader, 20),
      status: 'pending',
      source: 'public',
      width: meta.width,
      height: meta.height,
      size: full.length,
      thumbSize: thumb.length,
      mime: meta.mime,
      ext: meta.ext,
      ipHash: hashIp(ip),
      note: '',
      createdAt: new Date().toISOString(),
      reviewedAt: null,
      reviewer: '',
      files: { full: `pending/${fullName}`, thumb: `pending/${thumbName}` }
    };
    store.records.push(record);
    saveRecords(store);
    audit({ action: '提交', actor: record.uploader || '公众', code, projectId: project.id, projectName: project.name, status: 'pending', note: record.scene });
    return publicRecord(record);
  });
}

function publicRecord(r) {
  return {
    code: r.code,
    status: r.status,
    projectId: r.projectId,
    projectName: r.projectName,
    xmbh: r.xmbh,
    scene: r.scene,
    createdAt: r.createdAt,
    message: r.status === 'pending' ? '已受理，等待平台审核' : r.status === 'approved' ? '已通过审核' : r.status === 'rejected' ? '未通过审核' : '记录已删除'
  };
}

export function getSubmission(code) {
  if (!CODE_RE.test(String(code || ''))) return null;
  const rec = readRecords().records.find((r) => r.code === code);
  return rec ? publicRecord(rec) : null;
}

export function listSubmissions(status = '', q = '') {
  const kw = String(q || '').trim();
  const rows = readRecords().records
    .filter((r) => (status ? r.status === status : true))
    .filter((r) => (kw ? `${r.projectName}${r.xmbh}${r.code}${r.street}`.includes(kw) : true))
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  return rows.map((r) => ({ ...r, ipHash: undefined }));
}

export function summary() {
  const rows = readRecords().records;
  const count = (s) => rows.filter((r) => r.status === s).length;
  return { pending: count('pending'), approved: count('approved'), rejected: count('rejected'), entries: readManifest().items.length };
}

/* ---------------- 审核 ---------------- */
function mergeEntry(manifest, record, finalName, thumbName) {
  const prev = manifest.items.find((it) => it.projectId === record.projectId);
  const entry = {
    projectId: record.projectId,
    scene: record.scene || defaultScene(getProject(record.projectId)),
    panorama: `/assets/panorama/${finalName}`,
    initialYaw: prev?.initialYaw ?? 0,
    initialPitch: prev?.initialPitch ?? 0,
    hotspots: Array.isArray(prev?.hotspots) ? prev.hotspots : [],
    thumb: `/assets/panorama/${thumbName}`
  };
  if (prev) manifest.items = manifest.items.map((it) => (it.projectId === record.projectId ? entry : it));
  else manifest.items.push(entry);
  return entry;
}

export function approveSubmission(code, { note = '', actor = '平台管理员' } = {}) {
  return withLock(() => {
    const store = readRecords();
    const rec = store.records.find((r) => r.code === code);
    if (!rec) throw new PanoError('受理记录不存在', 404);
    if (rec.status === 'approved') throw new PanoError('该素材已通过审核', 409);
    if (rec.status === 'deleted') throw new PanoError('该记录已删除', 409);
    const project = getProject(rec.projectId);
    if (!project) throw new PanoError('对应项目已不存在，无法发布', 409);
    const fullSrc = safePanoPath(rec.files.full);
    const thumbSrc = safePanoPath(rec.files.thumb);
    if (!fs.existsSync(fullSrc) || !fs.existsSync(thumbSrc)) throw new PanoError('素材文件缺失，无法发布', 409);

    const finalName = `${rec.projectId}.${rec.ext || 'jpg'}`;
    const thumbName = `thumb-${rec.projectId}.jpg`;
    fs.renameSync(fullSrc, path.join(PANORAMA_DIR, finalName));
    fs.renameSync(thumbSrc, path.join(PANORAMA_DIR, thumbName));

    const manifest = readManifest();
    const entry = mergeEntry(manifest, rec, finalName, thumbName);
    saveManifest(manifest);

    rec.status = 'approved';
    rec.reviewedAt = new Date().toISOString();
    rec.reviewer = actor;
    rec.note = cleanText(note, 200);
    rec.files = { full: finalName, thumb: thumbName };
    saveRecords(store);
    audit({ action: '通过', actor, code, projectId: rec.projectId, projectName: rec.projectName, status: 'approved', note: rec.note });
    return { ok: true, entry, record: { ...rec, ipHash: undefined } };
  });
}

export function rejectSubmission(code, { note = '', actor = '平台管理员', removeFiles = false } = {}) {
  return withLock(() => {
    const store = readRecords();
    const rec = store.records.find((r) => r.code === code);
    if (!rec) throw new PanoError('受理记录不存在', 404);
    if (rec.status === 'approved') throw new PanoError('已通过的素材请先在“已通过”中删除或替换', 409);
    rec.status = 'rejected';
    rec.reviewedAt = new Date().toISOString();
    rec.reviewer = actor;
    rec.note = cleanText(note, 200);
    if (removeFiles) {
      removeRecordFiles(rec);
      rec.files = { full: null, thumb: null };
    }
    saveRecords(store);
    audit({ action: removeFiles ? '驳回并删除' : '驳回', actor, code, projectId: rec.projectId, projectName: rec.projectName, status: 'rejected', note: rec.note });
    return { ok: true };
  });
}

export function deleteSubmission(code, { actor = '平台管理员' } = {}) {
  return withLock(() => {
    const store = readRecords();
    const idx = store.records.findIndex((r) => r.code === code);
    if (idx < 0) throw new PanoError('受理记录不存在', 404);
    const rec = store.records[idx];
    removeRecordFiles(rec);
    rec.files = { full: null, thumb: null };
    rec.status = 'deleted';
    rec.reviewedAt = new Date().toISOString();
    rec.reviewer = actor;
    saveRecords(store);
    audit({ action: '删除记录', actor, code, projectId: rec.projectId, projectName: rec.projectName, status: 'deleted' });
    return { ok: true };
  });
}

function removeRecordFiles(rec) {
  for (const rel of [rec.files?.full, rec.files?.thumb]) {
    if (!rel) continue;
    try {
      const file = safePanoPath(rel);
      if (fs.existsSync(file)) fs.unlinkSync(file);
    } catch { /* ignore */ }
  }
}

/* ---------------- 后台直传 / 替换 ---------------- */
export function saveEntry({ fields, files, actor = '平台管理员' }) {
  return withLock(() => {
    const project = getProject(fields.projectId);
    if (!project) throw new PanoError('项目不存在，请重新选择', 400);
    const full = files?.full?.data;
    const thumb = files?.thumb?.data;
    const meta = validateFull(full);
    const tmeta = validateThumb(thumb);

    const finalName = `${project.id}.${meta.ext}`;
    const thumbName = `thumb-${project.id}.jpg`;
    fs.writeFileSync(path.join(PANORAMA_DIR, finalName), full);
    fs.writeFileSync(path.join(PANORAMA_DIR, thumbName), thumb);

    const store = readRecords();
    const prevApproved = store.records.find((r) => r.projectId === project.id && r.status === 'approved');
    const code = makeCode('A');
    const rec = {
      code,
      projectId: project.id,
      projectName: project.name,
      xmbh: project.xmbh || '',
      street: project.street || '',
      scene: cleanText(fields.scene, 30) || (prevApproved?.scene || defaultScene(project)),
      uploader: cleanText(fields.uploader, 20),
      status: 'approved',
      source: 'admin',
      width: meta.width,
      height: meta.height,
      size: full.length,
      thumbSize: thumb.length,
      mime: meta.mime,
      ext: meta.ext,
      ipHash: '',
      note: cleanText(fields.note, 200),
      createdAt: new Date().toISOString(),
      reviewedAt: new Date().toISOString(),
      reviewer: actor,
      files: { full: finalName, thumb: thumbName }
    };
    store.records.push(rec);
    saveRecords(store);

    const manifest = readManifest();
    const entry = mergeEntry(manifest, rec, finalName, thumbName);
    saveManifest(manifest);
    audit({ action: '后台上传', actor, code, projectId: project.id, projectName: project.name, status: 'approved', note: rec.scene });
    return { ok: true, entry, record: { ...rec, ipHash: undefined } };
  });
}

/* ---------------- 清单条目 ---------------- */
export function listEntries() {
  const manifest = readManifest();
  const projects = new Map();
  for (const it of manifest.items) {
    const p = getProject(it.projectId);
    projects.set(it.projectId, p);
  }
  return manifest.items.map((it) => ({
    ...it,
    projectName: projects.get(it.projectId)?.name || it.projectId,
    xmbh: projects.get(it.projectId)?.xmbh || '',
    street: projects.get(it.projectId)?.street || '',
    hasPanorama: Boolean(it.panorama)
  }));
}

export function deleteEntry(projectId, { actor = '平台管理员' } = {}) {
  return withLock(() => {
    const manifest = readManifest();
    const target = manifest.items.find((it) => it.projectId === projectId);
    if (!target) throw new PanoError('清单中不存在该项目', 404);
    const referenced = new Set(manifest.items.filter((it) => it.projectId !== projectId).map((it) => it.panorama).filter(Boolean));
    manifest.items = manifest.items.filter((it) => it.projectId !== projectId);
    saveManifest(manifest);

    for (const web of [target.panorama, target.thumb]) {
      if (!web || referenced.has(web)) continue;
      try {
        const file = safePanoPath(web);
        if (fs.existsSync(file)) fs.unlinkSync(file);
      } catch { /* ignore */ }
    }

    const store = readRecords();
    let touched = false;
    for (const rec of store.records) {
      if (rec.projectId === projectId && rec.status === 'approved') {
        rec.status = 'deleted';
        rec.reviewedAt = new Date().toISOString();
        rec.reviewer = actor;
        touched = true;
      }
    }
    if (touched) saveRecords(store);
    audit({ action: '删除条目', actor, projectId, projectName: target.projectId, status: 'deleted', note: target.scene || '' });
    return { ok: true };
  });
}

/* ---------------- 路径安全 ---------------- */
export function safePanoPath(rel) {
  const raw = String(rel || '').replace(/^\/assets\/panorama\//, '');
  if (raw.includes('..') || raw.includes('\\') || raw.startsWith('/')) throw new PanoError('非法文件路径', 400);
  const file = path.resolve(PANORAMA_DIR, raw);
  if (!file.startsWith(PANORAMA_DIR + path.sep)) throw new PanoError('非法文件路径', 400);
  return file;
}

/** 管理员预览：按受理编号取图，待审与已通过均可 */
export function resolveSubmissionImage(code, kind = 'full') {
  if (!CODE_RE.test(String(code || ''))) return null;
  const rec = readRecords().records.find((r) => r.code === code);
  if (!rec) return null;
  const rel = kind === 'thumb' ? rec.files?.thumb : rec.files?.full;
  if (!rel) return null;
  let file;
  try { file = safePanoPath(rel); } catch { return null; }
  if (!fs.existsSync(file)) return null;
  return { file, mime: kind === 'thumb' ? 'image/jpeg' : rec.mime || 'image/jpeg' };
}

export const internals = { MANIFEST_FILE, RECORDS_FILE, AUDIT_FILE, BACKUP_DIR };
