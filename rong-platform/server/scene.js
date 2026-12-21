/* 场景库 + 招商一页纸：新建/编辑/发布、关联资产或项目、公开 H5 详情、我要对接生成线索 */
import db from './db.js';
import { STREETS } from './geo.js';
import {
  DomainError, clean, cleanMultiline, needPhone, nowIso, nextDailyCode, audit, imageList, numField
} from './domain.js';
import { createLead } from './lead.js';

export const SCENE_TYPES = ['种植养殖', '设施农业', '冷链加工', '民宿文旅', '商贸服务', '仓储物流', '其他'];
export const SCENE_STATUS = ['草稿', '已发布', '已下架'];

const STREET_BY_CODE = new Map(STREETS.map((s) => [s.code, s]));
const STREET_BY_NAME = new Map(STREETS.map((s) => [s.name.replace(/街道$/, ''), s]));

function resolveStreet(input) {
  const v = clean(input, 20);
  if (!v) return null;
  if (STREET_BY_CODE.has(v)) return STREET_BY_CODE.get(v);
  const key = v.replace(/街道$/, '');
  return STREET_BY_NAME.get(key) || null;
}

function rowPublic(r) {
  return {
    id: r.id,
    code: r.code || r.id,
    name: r.name,
    type: r.type || '其他',
    street: r.street || '',
    streetCode: r.street_code || '',
    village: r.village || '',
    address: r.address || '',
    area: r.area ?? null,
    areaUnit: r.area_unit || '',
    industry: r.industry || '',
    investScale: r.invest_scale || '',
    returnModel: r.return_model || '',
    policyPack: r.policy_pack || '',
    surround: r.surround || '',
    contact: r.contact || '',
    images: imageList(r.images),
    panoramaUrl: r.panorama_url || '',
    lng: r.lng ?? null,
    lat: r.lat ?? null,
    assetCode: r.asset_code || '',
    projectId: r.project_id || '',
    status: r.status,
    publishAt: r.publish_at || '',
    createdAt: r.created_at,
    updatedAt: r.updated_at
  };
}

/* ---------------- 公开 ---------------- */
export function publicList(query = {}) {
  const w = ["s.status = '已发布'"];
  const params = [];
  if (query.type) { w.push('s.type = ?'); params.push(query.type); }
  if (query.street) {
    const s = resolveStreet(query.street);
    if (s) { w.push('s.street_code = ?'); params.push(s.code); }
  }
  if (query.assetCode) { w.push('s.asset_code = ?'); params.push(clean(query.assetCode, 20)); }
  if (query.q) {
    const like = `%${clean(query.q, 40)}%`;
    w.push('(s.name LIKE ? OR s.address LIKE ? OR s.village LIKE ? OR s.industry LIKE ? OR s.code LIKE ?)');
    params.push(like, like, like, like, like);
  }
  const where = ` WHERE ${w.join(' AND ')}`;
  const page = Math.max(1, Number(query.page) || 1);
  const pageSize = Math.min(48, Math.max(1, Number(query.pageSize) || 12));
  const total = db.prepare(`SELECT COUNT(*) c FROM scenes s${where}`).get(...params).c;
  const rows = db.prepare(`SELECT s.*,
      (SELECT COUNT(*) FROM roadshow_signups rs JOIN roadshows r ON r.id = rs.roadshow_id
        WHERE r.status IN ('报名中','已结束') AND r.scene_ids LIKE '%"' || s.id || '"%') signups
    FROM scenes s${where} ORDER BY COALESCE(s.publish_at, s.created_at) DESC LIMIT ? OFFSET ?`)
    .all(...params, pageSize, (page - 1) * pageSize);
  const stats = db.prepare(`SELECT type, COUNT(*) n FROM scenes WHERE status = '已发布' GROUP BY type`).all();
  return {
    total,
    page,
    pageSize,
    pages: Math.ceil(total / pageSize),
    items: rows.map((r) => ({ ...rowPublic(r), signupCount: r.signups || 0 })),
    stats: Object.fromEntries(stats.map((r) => [r.type, r.n])),
    types: SCENE_TYPES
  };
}

export function publicDetail(id) {
  const row = db.prepare('SELECT * FROM scenes WHERE id = ? OR code = ?').get(String(id || ''), String(id || ''));
  if (!row || row.status !== '已发布') return null;
  const asset = row.asset_code
    ? db.prepare('SELECT code, name, type, street, area, area_unit, status FROM assets WHERE code = ?').get(row.asset_code)
    : null;
  const project = row.project_id
    ? db.prepare('SELECT zcfxxid id, xmbh, xmname name, street, village, area, area_unit, status, has_deal FROM projects WHERE zcfxxid = ?').get(row.project_id)
    : null;
  const roadshows = db.prepare(`SELECT id, code, title, type, start_at, place, status FROM roadshows
    WHERE status IN ('报名中','已结束') AND scene_ids LIKE ? ORDER BY start_at DESC LIMIT 10`).all(`%"${row.id}"%`);
  const assetProjects = row.asset_code
    ? db.prepare('SELECT ap.project_id id, ap.xmbh, ap.xmname name, p.status FROM asset_projects ap LEFT JOIN projects p ON p.zcfxxid = ap.project_id WHERE ap.asset_code = ?').all(row.asset_code)
    : [];
  return {
    ...rowPublic(row),
    asset: asset ? { code: asset.code, name: asset.name, type: asset.type, street: asset.street, area: asset.area, areaUnit: asset.area_unit } : null,
    project: project ? { id: project.id, xmbh: project.xmbh, name: project.name, street: project.street, village: project.village, status: project.status, dealt: Number(project.has_deal) === 1 } : null,
    assetProjects,
    roadshows: roadshows.map((r) => ({ id: r.id, code: r.code, title: r.title, type: r.type, startAt: r.start_at, place: r.place, status: r.status })),
    caliber: '场景为招商一页纸展示单元，可关联资产底册或交易项目；联系方式统一通过“我要对接”由平台专员跟进，不在页面公开个人电话。'
  };
}

/** 我要对接：生成线索 */
export function connect(id, body = {}, { ip = '' } = {}) {
  const row = db.prepare('SELECT * FROM scenes WHERE id = ? OR code = ?').get(String(id || ''), String(id || ''));
  if (!row || row.status !== '已发布') throw new DomainError('场景不存在或未发布', 404);
  const res = createLead({
    name: body.name, phone: body.phone, org: body.org,
    source: '场景', sourceRef: row.id, sourceName: row.name,
    assetCode: row.asset_code || '', projectId: row.project_id || '', sceneId: row.id,
    note: body.message
  }, { actor: '公众提交' });
  return {
    ok: true,
    code: res.code,
    duplicate: res.duplicate,
    message: res.duplicate
      ? `您此前已提交过该场景对接（线索号 ${res.code}），平台专员将尽快联系您。`
      : `对接申请已提交，线索号 ${res.code}。平台专员将在 1 个工作日内与您联系。`,
    ip: undefined
  };
}

/* ---------------- 后台 ---------------- */
export function adminList(query = {}) {
  const w = [];
  const params = [];
  if (query.status) { w.push('s.status = ?'); params.push(query.status); }
  if (query.type) { w.push('s.type = ?'); params.push(query.type); }
  if (query.q) {
    const like = `%${clean(query.q, 40)}%`;
    w.push('(s.name LIKE ? OR s.code LIKE ? OR s.address LIKE ? OR s.industry LIKE ?)');
    params.push(like, like, like, like);
  }
  const where = w.length ? ` WHERE ${w.join(' AND ')}` : '';
  const rows = db.prepare(`SELECT s.*, (SELECT COUNT(*) FROM leads l WHERE l.scene_id = s.id) leads,
      (SELECT COUNT(*) FROM roadshows r WHERE r.scene_ids LIKE '%"' || s.id || '"%') roadshows
    FROM scenes s${where} ORDER BY CASE s.status WHEN '草稿' THEN 0 WHEN '已发布' THEN 1 ELSE 2 END,
      COALESCE(s.updated_at, s.created_at) DESC LIMIT 300`).all(...params);
  const stat = Object.fromEntries(db.prepare('SELECT status, COUNT(*) n FROM scenes GROUP BY status').all().map((r) => [r.status, r.n]));
  return {
    total: rows.length,
    stats: { all: Object.values(stat).reduce((a, b) => a + b, 0), ...stat },
    items: rows.map((r) => ({
      ...rowPublic(r),
      phone: r.phone || '',
      leadCount: r.leads || 0,
      roadshowCount: r.roadshows || 0,
      createdBy: r.created_by || '',
      updatedBy: r.updated_by || ''
    })),
    types: SCENE_TYPES
  };
}

export function adminDetail(id) {
  const row = db.prepare('SELECT * FROM scenes WHERE id = ? OR code = ?').get(String(id || ''), String(id || ''));
  if (!row) throw new DomainError('场景不存在', 404);
  const leads = db.prepare('SELECT id, code, name, phone, stage, source, created_at FROM leads WHERE scene_id = ? ORDER BY created_at DESC').all(row.id);
  const roadshows = db.prepare('SELECT id, code, title, type, start_at, status FROM roadshows WHERE scene_ids LIKE ? ORDER BY start_at DESC').all(`%"${row.id}"%`);
  const logs = db.prepare("SELECT * FROM audit_logs WHERE entity = 'scene' AND entity_id = ? ORDER BY id DESC LIMIT 50").all(row.id);
  return { ...rowPublic(row), phone: row.phone || '', leads, roadshows, logs };
}

function readSceneFields(body = {}) {
  const f = {};
  const str = (k, max) => { if (body[k] !== undefined) f[k] = clean(body[k], max); };
  str('name', 80);
  str('type', 20);
  str('street', 20);
  str('village', 30);
  str('address', 120);
  str('industry', 20);
  str('investScale', 40);
  str('returnModel', 500);
  str('policyPack', 500);
  str('surround', 500);
  str('contact', 40);
  str('phone', 24);
  str('panoramaUrl', 500);
  str('assetCode', 20);
  str('projectId', 64);
  str('status', 10);
  if (body.area !== undefined) f.area = numField(body.area, '面积', { min: 0, max: 1e9 });
  if (body.areaUnit !== undefined) f.area_unit = clean(body.areaUnit, 10);
  if (body.lng !== undefined && body.lng !== '') f.lng = numField(body.lng, '经度', { min: 73, max: 136 });
  if (body.lat !== undefined && body.lat !== '') f.lat = numField(body.lat, '纬度', { min: 3, max: 54 });
  if (body.images !== undefined) f.images = imageList(body.images);
  return f;
}

export function adminSave(id, body = {}, actor = '平台管理员') {
  const cur = id ? db.prepare('SELECT * FROM scenes WHERE id = ? OR code = ?').get(String(id), String(id)) : null;
  if (id && !cur) throw new DomainError('场景不存在', 404);
  const f = readSceneFields(body);
  const name = f.name !== undefined ? f.name : cur?.name;
  if (!name || name.length < 4) throw new DomainError('请填写场景名称（不少于 4 个字）');
  const type = f.type !== undefined ? f.type : (cur?.type || '其他');
  if (!SCENE_TYPES.includes(type)) throw new DomainError('场景类型不合法');
  const status = f.status !== undefined ? f.status : (cur?.status || '草稿');
  if (!SCENE_STATUS.includes(status)) throw new DomainError('状态不合法（草稿/已发布/已下架）');
  const street = f.street !== undefined ? resolveStreet(f.street) : (cur ? { code: cur.street_code, name: cur.street } : null);
  if (!street) throw new DomainError('请选择所在街道');
  if (f.phone && !/^1[3-9]\d{9}$|^0\d{2,3}-?\d{7,8}$/.test(f.phone)) throw new DomainError('联系电话格式不正确');
  const assetCode = f.assetCode !== undefined ? f.assetCode : (cur?.asset_code || '');
  if (assetCode && !db.prepare('SELECT 1 FROM assets WHERE code = ?').get(assetCode)) throw new DomainError('关联资产不存在');
  const projectId = f.projectId !== undefined ? f.projectId : (cur?.project_id || '');
  if (projectId && !db.prepare('SELECT 1 FROM projects WHERE zcfxxid = ?').get(projectId)) throw new DomainError('关联项目不存在');
  if (f.panoramaUrl && !/^\/|^https?:\/\//i.test(f.panoramaUrl)) throw new DomainError('全景链接需以 / 或 http(s):// 开头');

  const now = nowIso();
  const publishAt = status === '已发布' ? (cur?.publish_at || now) : (cur?.publish_at || '');
  if (!cur) {
    const code = nextDailyCode('CH', 'scenes', 'code', 4);
    db.prepare(`INSERT INTO scenes(id,code,name,type,street_code,street,village,address,area,area_unit,
        industry,invest_scale,return_model,policy_pack,surround,contact,phone,images,panorama_url,lng,lat,
        asset_code,project_id,status,publish_at,created_by,updated_by,created_at,updated_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      code, code, name, type, street.code, street.name,
      f.village ?? '', f.address ?? '', f.area ?? null, f.area_unit ?? '亩',
      f.industry ?? '', f.investScale ?? '', f.returnModel ?? '', f.policyPack ?? '', f.surround ?? '',
      f.contact ?? '', f.phone ?? '', JSON.stringify(f.images ?? []), f.panoramaUrl ?? '',
      f.lng ?? null, f.lat ?? null, assetCode, projectId, status, publishAt,
      actor, actor, now, now
    );
    audit('scene', code, '新增', actor, `新建场景：${name}`);
    return adminDetail(code);
  }

  const fields = {
    name, type,
    street_code: street.code, street: street.name,
    village: f.village !== undefined ? f.village : cur.village,
    address: f.address !== undefined ? f.address : cur.address,
    area: f.area !== undefined ? f.area : cur.area,
    area_unit: f.area_unit !== undefined ? f.area_unit : cur.area_unit,
    industry: f.industry !== undefined ? f.industry : cur.industry,
    invest_scale: f.investScale !== undefined ? f.investScale : cur.invest_scale,
    return_model: f.returnModel !== undefined ? f.returnModel : cur.return_model,
    policy_pack: f.policyPack !== undefined ? f.policyPack : cur.policy_pack,
    surround: f.surround !== undefined ? f.surround : cur.surround,
    contact: f.contact !== undefined ? f.contact : cur.contact,
    phone: f.phone !== undefined ? f.phone : cur.phone,
    images: f.images !== undefined ? JSON.stringify(f.images) : cur.images,
    panorama_url: f.panoramaUrl !== undefined ? f.panoramaUrl : cur.panorama_url,
    lng: f.lng !== undefined ? f.lng : cur.lng,
    lat: f.lat !== undefined ? f.lat : cur.lat,
    asset_code: assetCode,
    project_id: projectId,
    status, publish_at: publishAt,
    updated_by: actor, updated_at: now
  };
  const keys = Object.keys(fields);
  db.prepare(`UPDATE scenes SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`)
    .run(...keys.map((k) => fields[k]), cur.id);
  audit('scene', cur.id, status !== cur.status ? '状态变更' : '编辑', actor,
    `${cur.name}${status !== cur.status ? `：${cur.status} → ${status}` : ''}`);
  return adminDetail(cur.id);
}

export function adminStatus(id, status, actor = '平台管理员') {
  const s = clean(status, 10);
  if (!SCENE_STATUS.includes(s)) throw new DomainError('状态不合法');
  const row = db.prepare('SELECT * FROM scenes WHERE id = ? OR code = ?').get(String(id || ''), String(id || ''));
  if (!row) throw new DomainError('场景不存在', 404);
  const publishAt = s === '已发布' ? (row.publish_at || nowIso()) : row.publish_at;
  db.prepare('UPDATE scenes SET status = ?, publish_at = ?, updated_by = ?, updated_at = ? WHERE id = ?')
    .run(s, publishAt, actor, nowIso(), row.id);
  audit('scene', row.id, s === '已发布' ? '发布' : s === '已下架' ? '下架' : '退回草稿', actor, `${row.name}：${row.status} → ${s}`);
  return { ok: true, id: row.id, status: s, message: `已${s === '已发布' ? '发布' : s === '已下架' ? '下架' : '退回草稿'}` };
}

export function adminDelete(id, actor = '平台管理员') {
  const row = db.prepare('SELECT * FROM scenes WHERE id = ? OR code = ?').get(String(id || ''), String(id || ''));
  if (!row) throw new DomainError('场景不存在', 404);
  const leads = db.prepare('SELECT COUNT(*) c FROM leads WHERE scene_id = ?').get(row.id).c;
  if (leads) throw new DomainError(`该场景已产生 ${leads} 条线索，请先下架而不是删除`);
  const used = db.prepare('SELECT COUNT(*) c FROM roadshows WHERE scene_ids LIKE ?').get(`%"${row.id}"%`).c;
  if (used) throw new DomainError(`该场景已被 ${used} 场路演引用，请先解除关联`);
  db.prepare('DELETE FROM scenes WHERE id = ?').run(row.id);
  audit('scene', row.id, '删除', actor, `删除场景：${row.name}`);
  return { ok: true };
}

/** 路演后台选择关联场景用 */
export function sceneOptions() {
  return db.prepare("SELECT id, code, name, type, status FROM scenes WHERE status <> '已下架' ORDER BY COALESCE(updated_at, created_at) DESC LIMIT 200").all();
}

export { needPhone };
