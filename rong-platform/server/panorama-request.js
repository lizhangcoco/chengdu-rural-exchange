/* 全景拍摄需求：独立受理记录（不写 demands 表）、校验、限流与状态流转 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import config from './config.js';
import { db } from './db.js';
import { audit } from './domain.js';

const DATA_DIR = path.join(config.dbFile, '..');
const FILE = path.join(DATA_DIR, 'panorama-requests.json');

export const STATUSES = ['待受理', '已联系', '已排期', '已完成', '已取消'];

class ReqError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

function readStore() {
  try {
    const data = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    return { version: 1, requests: Array.isArray(data.requests) ? data.requests : [] };
  } catch {
    return { version: 1, requests: [] };
  }
}

function writeStore(data) {
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  const tmp = `${FILE}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`);
  fs.renameSync(tmp, FILE);
}

/* ---------------- 限流：同 IP 10 分钟 5 次 ---------------- */
const hits = new Map();
const WINDOW_MS = 10 * 60 * 1000;
const MAX_HITS = 5;

export function checkRate(ip) {
  const now = Date.now();
  const key = String(ip || 'unknown');
  const list = (hits.get(key) || []).filter((t) => now - t < WINDOW_MS);
  if (list.length >= MAX_HITS) {
    return { ok: false, retryAfter: Math.ceil((WINDOW_MS - (now - list[0])) / 1000) };
  }
  list.push(now);
  hits.set(key, list);
  if (hits.size > 5000) {
    for (const [k, v] of hits) if (!v.some((t) => now - t < WINDOW_MS)) hits.delete(k);
  }
  return { ok: true };
}

const clean = (v, max) => String(v ?? '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, max);
const hashIp = (ip) => crypto.createHash('sha256').update(String(ip || '')).digest('hex').slice(0, 12);
const PHONE_RE = /^1[3-9]\d{9}$|^0\d{2,3}-?\d{7,8}$/;

function nextCode() {
  const day = new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10).replace(/-/g, '');
  const used = new Set(readStore().requests.map((r) => r.code));
  for (let i = 0; i < 30; i++) {
    const code = `PS${day}${String(Math.floor(Math.random() * 10000)).padStart(4, '0')}`;
    if (!used.has(code)) return code;
  }
  return `PS${day}${Date.now().toString().slice(-6)}`;
}

function validDate(s) {
  const v = String(s || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return null;
  const t = Date.parse(`${v}T00:00:00+08:00`);
  if (Number.isNaN(t)) return null;
  const today = Date.parse(`${new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10)}T00:00:00+08:00`);
  if (t < today - 86400_000) return '期望拍摄时间不能早于今天';
  if (t > today + 730 * 86400_000) return '期望拍摄时间过远，请选择两年内日期';
  return null;
}

export function createRequest({ body = {}, ip = '' } = {}) {
  const projectId = clean(body.projectId, 64);
  const contact = clean(body.contact, 40);
  const phone = clean(body.phone, 24);
  const expectDate = clean(body.expectDate, 10);
  const expectSlot = clean(body.expectSlot, 20);
  const scene = clean(body.scene, 300);

  if (!projectId) throw new ReqError('请选择需要拍摄的项目');
  const project = db.prepare('SELECT zcfxxid, xmbh, xmname, street, village FROM projects WHERE zcfxxid = ?').get(projectId);
  if (!project) throw new ReqError('项目不存在，请重新选择');
  if (!contact) throw new ReqError('请填写联系人');
  if (contact.length < 2) throw new ReqError('联系人姓名至少 2 个字');
  if (!PHONE_RE.test(phone)) throw new ReqError('请填写有效的联系电话');
  const dateErr = validDate(expectDate);
  if (dateErr === null && !/^\d{4}-\d{2}-\d{2}$/.test(expectDate)) throw new ReqError('请选择期望拍摄时间');
  if (typeof dateErr === 'string') throw new ReqError(dateErr);

  const code = nextCode();
  const now = new Date().toISOString();
  const rec = {
    code,
    projectId: project.zcfxxid,
    projectName: project.xmname || '',
    xmbh: project.xmbh || '',
    street: project.street || '',
    village: project.village || '',
    contact,
    phone,
    expectDate,
    expectSlot,
    scene,
    status: '待受理',
    adminNote: '',
    source: clean(body.source, 20) || '全景看地',
    ipHash: hashIp(ip),
    createdAt: now,
    updatedAt: now
  };
  const store = readStore();
  store.requests.push(rec);
  writeStore(store);
  return {
    ok: true,
    code,
    status: rec.status,
    expectDate,
    projectName: rec.projectName,
    message: `拍摄需求已提交，受理编号 ${code}。平台将在 1 个工作日内与您确认拍摄安排。`
  };
}

const publicView = (r) => ({
  code: r.code,
  projectId: r.projectId,
  projectName: r.projectName,
  xmbh: r.xmbh,
  street: r.street,
  expectDate: r.expectDate,
  expectSlot: r.expectSlot,
  status: r.status,
  adminNote: r.adminNote || '',
  createdAt: r.createdAt,
  updatedAt: r.updatedAt
});

/** 公开查询：受理编号 + 手机号后四位 */
export function getRequest(code, phoneTail = '') {
  const tail = String(phoneTail || '').replace(/\D/g, '').slice(-4);
  const rec = readStore().requests.find((r) => r.code === String(code || '').trim().toUpperCase());
  if (!rec) throw new ReqError('未找到该受理编号，请核对后重试', 404);
  if (tail.length !== 4) throw new ReqError('请填写手机号后四位', 400);
  if (String(rec.phone).replace(/\D/g, '').slice(-4) !== tail) throw new ReqError('手机号后四位与提交记录不一致', 403);
  return { ok: true, item: publicView(rec) };
}

export function listRequests({ status = '', q = '' } = {}) {
  const kw = String(q || '').trim();
  const rows = readStore().requests
    .filter((r) => (status ? r.status === status : true))
    .filter((r) => (kw ? `${r.code}${r.projectName}${r.xmbh}${r.contact}${r.phone}${r.street}`.includes(kw) : true))
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  const stats = Object.fromEntries(STATUSES.map((s) => [s, rows.filter((r) => r.status === s).length]));
  return {
    total: rows.length,
    items: rows.map((r) => ({ ...r, ipHash: undefined })),
    stats,
    statuses: STATUSES
  };
}

export function updateRequest(code, { status, note = '', actor = '平台管理员' } = {}) {
  const key = String(code || '').trim().toUpperCase();
  if (!STATUSES.includes(status)) throw new ReqError('状态不合法');
  const store = readStore();
  const rec = store.requests.find((r) => r.code === key);
  if (!rec) throw new ReqError('受理记录不存在', 404);
  rec.status = status;
  rec.adminNote = clean(note, 300);
  rec.reviewer = clean(actor, 40);
  rec.updatedAt = new Date().toISOString();
  writeStore(store);
  audit('pano-request', key, '状态变更', rec.reviewer, `拍摄需求 ${key} → ${status}${rec.adminNote ? `；${rec.adminNote}` : ''}`);
  return { ok: true, code: key, status, message: `已更新为「${status}」` };
}

export const internals = { FILE };
