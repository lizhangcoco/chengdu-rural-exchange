/* 资产底册：存量项目一宗一资产迁移、公开上报、后台审核发布下架、xmbh 一对多合并 */
import fs from 'node:fs';
import path from 'node:path';
import config from './config.js';
import db, { getMeta, setMeta } from './db.js';
import { STREETS } from './geo.js';
import { sniffImage } from './panorama.js';
import {
  DomainError, clean, cleanMultiline, needPhone, nowIso, nextSeqCode,
  audit, imageList, numField, projectBrief, assetByProject
} from './domain.js';

export const ASSET_TYPES = ['闲置养殖场房', '空闲设施农用地', '集体经营性资产', '其他'];
export const ASSET_STATUS = ['待审核', '已发布', '已下架'];
export const OWNER_TYPES = ['村集体', '组集体', '街道代管', '其他'];
export const IDLE_STATES = ['闲置', '部分闲置', '在用'];

const UPLOAD_DIR = path.join(config.dbFile, '..', 'asset-photos');
const MAX_PHOTO = 6 * 1024 * 1024;
export const PHOTO_PREFIX = '/api/assets/photo/';

const STREET_BY_CODE = new Map(STREETS.map((s) => [s.code, s]));
const STREET_BY_NAME = new Map(STREETS.map((s) => [s.name.replace(/街道$/, ''), s]));

function resolveStreet(input) {
  const v = clean(input, 20);
  if (!v) return null;
  if (STREET_BY_CODE.has(v)) return STREET_BY_CODE.get(v);
  const key = v.replace(/街道$/, '');
  if (STREET_BY_NAME.has(key)) return STREET_BY_NAME.get(key);
  return null;
}

function inferAssetType(name, zcgltype) {
  const n = String(name || '');
  if (/养殖|猪场|牛场|鸡场|鸭场|鹅场|兔场|羊场|圈舍|畜舍|孵化|鱼苗/.test(n)) return '闲置养殖场房';
  if (/设施农用地|大棚|温室|育苗|烘干|晾晒|农机|仓储|库房|加工房|冻库|冷库/.test(n)) return '空闲设施农用地';
  if (String(zcgltype) === '3') return '集体经营性资产';
  if (/底商|商铺|办公楼|办公室|校舍|厂房|市场|综合体|集体建设|安置房/.test(n)) return '集体经营性资产';
  return '其他';
}

function inferFacility(type, name) {
  const n = String(name || '');
  if (type === '闲置养殖场房') return '养殖圈舍';
  if (/冷库|冻库/.test(n)) return '冷链设施';
  if (/大棚|温室/.test(n)) return '农业设施';
  if (/底商|商铺/.test(n)) return '商业用房';
  if (/校舍/.test(n)) return '公共用房';
  if (type === '空闲设施农用地') return '农业设施用地';
  return '';
}

const linkCountSql = '(SELECT COUNT(*) FROM asset_projects ap WHERE ap.asset_code = a.code)';

function rowPublic(r) {
  return {
    code: r.code,
    name: r.name,
    type: r.type,
    street: r.street || '',
    streetCode: r.street_code || '',
    village: r.village || '',
    address: r.address || '',
    area: r.area ?? null,
    areaUnit: r.area_unit || '',
    isIdle: r.is_idle || '',
    facilityType: r.facility_type || '',
    ownerName: r.owner_name || '',
    ownerType: r.owner_type || '',
    status: r.status,
    source: r.source,
    lng: r.lng ?? null,
    lat: r.lat ?? null,
    images: imageList(r.images),
    projectCount: r.project_count || 0,
    sceneCount: r.scene_count || 0,
    createdAt: r.created_at,
    updatedAt: r.updated_at
  };
}

/* ---------------- 存量项目迁移：一宗（xmbh）一资产，可重复执行 ---------------- */
export function ensureAssetMigration({ actor = '存量迁移' } = {}) {
  const rows = db.prepare(`SELECT zcfxxid, xmbh, xmname, street_code, street, village, address,
      zcgltype, industry, area, area_unit, owner_name, owner_type, images, publish_at, created_at
    FROM projects ORDER BY COALESCE(publish_at, created_at) DESC`).all();
  const seen = new Set(
    db.prepare('SELECT xmbh FROM asset_projects WHERE xmbh IS NOT NULL AND xmbh <> ?').all('').map((r) => r.xmbh)
  );
  let created = 0;
  db.exec('BEGIN');
  try {
    const insAsset = db.prepare(`INSERT INTO assets(code,name,type,street_code,street,village,address,
        area,area_unit,owner_name,owner_type,is_idle,facility_type,lng,lat,source,status,images,note,
        created_by,updated_by,created_at,updated_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
    const insLink = db.prepare(`INSERT INTO asset_projects(asset_code,project_id,xmbh,xmname,link_type,created_at)
      VALUES(?,?,?,?,?,?) ON CONFLICT(project_id) DO NOTHING`);
    const geoStmt = db.prepare('SELECT lng, lat FROM project_geo WHERE project_id = ?');
    const now = nowIso();
    for (const p of rows) {
      const key = p.xmbh || p.zcfxxid;
      if (seen.has(key)) continue;
      seen.add(key);
      const code = nextSeqCode('ZC', 'assets', 'code', 6);
      const type = inferAssetType(p.xmname, p.zcgltype);
      const geo = geoStmt.get(p.zcfxxid) || {};
      insAsset.run(
        code, p.xmname, type, p.street_code || '', p.street || '', p.village || '', p.address || '',
        p.area ?? null, p.area_unit || '', p.owner_name || '', p.owner_type || '村集体',
        '闲置', inferFacility(type, p.xmname), geo.lng ?? null, geo.lat ?? null,
        '存量迁移', '已发布', p.images || '[]',
        '由源站交易项目迁移生成，一宗项目一宗资产；后台可合并多个项目编号到同一资产。',
        actor, actor, now, now
      );
      insLink.run(code, p.zcfxxid, p.xmbh || '', p.xmname, '存量迁移', now);
      created += 1;
    }
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
  const total = db.prepare('SELECT COUNT(*) c FROM assets').get().c || 0;
  if (created) {
    setMeta('assets_migrated_at', nowIso());
    setMeta('assets_migrated_count', total);
    audit('asset', 'batch', '迁移', actor, `新增 ${created} 宗存量资产，累计 ${total} 宗`);
  }
  return { created, total };
}

/* ---------------- 公开列表 / 详情 ---------------- */
export function publicList(query = {}) {
  const w = ["a.status = '已发布'"];
  const params = [];
  if (query.type) { w.push('a.type = ?'); params.push(query.type); }
  if (query.street) {
    const s = resolveStreet(query.street);
    if (s) { w.push('a.street_code = ?'); params.push(s.code); }
  }
  if (query.idle) { w.push('a.is_idle = ?'); params.push(query.idle); }
  if (query.q) {
    const like = `%${clean(query.q, 40)}%`;
    w.push('(a.name LIKE ? OR a.address LIKE ? OR a.village LIKE ? OR a.code LIKE ? OR a.owner_name LIKE ?)');
    params.push(like, like, like, like, like);
  }
  const where = ` WHERE ${w.join(' AND ')}`;
  const page = Math.max(1, Number(query.page) || 1);
  const pageSize = Math.min(48, Math.max(1, Number(query.pageSize) || 12));
  const total = db.prepare(`SELECT COUNT(*) c FROM assets a${where}`).get(...params).c;
  const rows = db.prepare(`SELECT a.*, ${linkCountSql} project_count,
      (SELECT COUNT(*) FROM scenes s WHERE s.asset_code = a.code AND s.status = '已发布') scene_count
    FROM assets a${where} ORDER BY COALESCE(a.updated_at, a.created_at) DESC, a.code DESC LIMIT ? OFFSET ?`)
    .all(...params, pageSize, (page - 1) * pageSize);
  const stats = db.prepare(`SELECT type, COUNT(*) n FROM assets WHERE status = '已发布' GROUP BY type`).all();
  return {
    total,
    page,
    pageSize,
    pages: Math.ceil(total / pageSize),
    items: rows.map(rowPublic),
    stats: Object.fromEntries(stats.map((s) => [s.type, s.n])),
    updatedAt: getMeta('assets_migrated_at')
  };
}

export function publicDetail(code) {
  const row = db.prepare(`SELECT a.*, ${linkCountSql} project_count FROM assets a WHERE a.code = ?`).get(String(code || ''));
  if (!row || row.status !== '已发布') return null;
  const projects = db.prepare(`SELECT ap.project_id, ap.xmbh, ap.xmname, p.status, p.area, p.area_unit,
      p.industry, p.publish_at, p.has_deal
    FROM asset_projects ap LEFT JOIN projects p ON p.zcfxxid = ap.project_id
    WHERE ap.asset_code = ? ORDER BY ap.created_at`).all(row.code)
    .map((p) => ({
      id: p.project_id,
      xmbh: p.xmbh || '',
      name: p.xmname || '',
      status: p.status || '',
      dealt: Number(p.has_deal) === 1,
      area: p.area ?? null,
      areaUnit: p.area_unit || '',
      industry: p.industry || '',
      publishAt: p.publish_at || ''
    }));
  const deals = db.prepare(`SELECT d.id, d.xmbh, d.xmname, d.deal_amount, d.deal_price, d.winner, d.deal_at
    FROM deals d JOIN asset_projects ap ON ap.xmbh = d.xmbh WHERE ap.asset_code = ? ORDER BY d.deal_at DESC`)
    .all(row.code);
  const scenes = db.prepare(`SELECT id, code, name, type, status, area, area_unit, industry, publish_at
    FROM scenes WHERE asset_code = ? AND status = '已发布' ORDER BY COALESCE(publish_at, created_at) DESC`)
    .all(row.code).map((s) => ({
      id: s.id, code: s.code, name: s.name, type: s.type,
      area: s.area, areaUnit: s.area_unit, industry: s.industry
    }));
  return { ...rowPublic(row), projects, deals, scenes, caliber: '资产码为平台资产底册唯一编码；一个资产可关联多个交易项目编号（xmbh），已合并展示。' };
}

export function findByProject(projectId) {
  const code = assetByProject(projectId);
  if (!code) return null;
  const row = db.prepare('SELECT code, name, type, status FROM assets WHERE code = ?').get(code);
  return row || null;
}

export function assetStats() {
  const byType = db.prepare("SELECT type, COUNT(*) n FROM assets WHERE status = '已发布' GROUP BY type").all();
  const byStatus = db.prepare('SELECT status, COUNT(*) n FROM assets GROUP BY status').all();
  const total = db.prepare('SELECT COUNT(*) c FROM assets').get().c || 0;
  const linked = db.prepare('SELECT COUNT(DISTINCT asset_code) c FROM asset_projects').get().c || 0;
  const projects = db.prepare('SELECT COUNT(*) c FROM asset_projects').get().c || 0;
  const geo = db.prepare('SELECT COUNT(*) c FROM assets WHERE lng IS NOT NULL AND lat IS NOT NULL').get().c || 0;
  return {
    total,
    linkedAssets: linked,
    linkedProjects: projects,
    geocoded: geo,
    byType: Object.fromEntries(byType.map((r) => [r.type, r.n])),
    byStatus: Object.fromEntries(byStatus.map((r) => [r.status, r.n]))
  };
}

/* ---------------- 公开上报（multipart：字段 + 最多 3 张照片） ---------------- */
export function createReport({ fields = {}, files = {}, ip = '' } = {}) {
  const name = clean(fields.name, 80);
  const type = clean(fields.type, 20);
  const street = resolveStreet(fields.street);
  const village = clean(fields.village, 30);
  const address = clean(fields.address, 120);
  const area = numField(fields.area, '面积', { min: 0.01, max: 1e7 });
  const areaUnit = clean(fields.areaUnit, 10) === '平方米' ? '㎡' : clean(fields.areaUnit, 10) || '亩';
  const ownerName = clean(fields.ownerName, 60);
  const ownerType = clean(fields.ownerType, 20) || '村集体';
  const isIdle = clean(fields.isIdle, 10) || '闲置';
  const facilityType = clean(fields.facilityType, 30);
  const contact = clean(fields.contact, 40);
  const phone = clean(fields.phone, 24);
  const note = cleanMultiline(fields.note, 500);
  const lng = numField(fields.lng, '经度', { min: 73, max: 136 });
  const lat = numField(fields.lat, '纬度', { min: 3, max: 54 });

  if (name.length < 4) throw new DomainError('请填写资产名称（不少于 4 个字）');
  if (!ASSET_TYPES.includes(type)) throw new DomainError('请选择资产类型');
  if (!street) throw new DomainError('请选择所在街道');
  if (area === null) throw new DomainError('请填写面积');
  if (!ownerName) throw new DomainError('请填写权属单位（所有权人）');
  if (!OWNER_TYPES.includes(ownerType)) throw new DomainError('权属类型不合法');
  if (!IDLE_STATES.includes(isIdle)) throw new DomainError('闲置状态不合法');
  if (contact.length < 2) throw new DomainError('请填写联系人姓名（不少于 2 个字）');
  if (!/^1[3-9]\d{9}$|^0\d{2,3}-?\d{7,8}$/.test(phone)) throw new DomainError('请填写有效的联系电话');
  if ((lng === null) !== (lat === null)) throw new DomainError('定位需同时提供经度与纬度');

  const photos = ['photo1', 'photo2', 'photo3']
    .map((k) => files[k])
    .filter((f) => f && f.data && f.data.length);
  if (photos.length > 3) throw new DomainError('最多上传 3 张照片');
  for (const f of photos) {
    if (f.data.length > MAX_PHOTO) throw new DomainError('单张照片不能超过 6MB，请压缩后重试', 413);
    if (!sniffImage(f.data)) throw new DomainError('照片格式仅支持 JPEG / PNG / WebP', 415);
  }

  const code = nextSeqCode('ZC', 'assets', 'code', 6);
  const images = [];
  if (photos.length) {
    fs.mkdirSync(UPLOAD_DIR, { recursive: true });
    photos.forEach((f, i) => {
      const meta = sniffImage(f.data);
      const file = `${code}-${i + 1}.${meta.ext}`;
      fs.writeFileSync(path.join(UPLOAD_DIR, file), f.data);
      images.push(`${PHOTO_PREFIX}${file}`);
    });
  }
  const now = nowIso();
  db.prepare(`INSERT INTO assets(code,name,type,street_code,street,village,address,area,area_unit,
      owner_name,owner_type,is_idle,facility_type,lng,lat,source,status,contact,phone,images,note,
      report_code,created_by,updated_by,created_at,updated_at)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
    code, name, type, street.code, street.name, village, address, area, areaUnit,
    ownerName, ownerType, isIdle, facilityType, lng, lat,
    '公开上报', '待审核', contact, phone, JSON.stringify(images), note,
    code, '公众上报', '公众上报', now, now
  );
  audit('asset', code, '上报', contact, `公开上报：${name}（${type}）IP ${String(ip || '').slice(0, 40)}`);
  return {
    ok: true,
    code,
    status: '待审核',
    message: `资产上报已提交，资产码 ${code}。平台审核通过后将在资产底册公开展示。`,
    photos: images.length
  };
}

/** 上报进度查询：资产码 + 手机号后四位 */
export function getReport(code, phoneTail) {
  const row = db.prepare('SELECT * FROM assets WHERE code = ? AND source = ?').get(String(code || ''), '公开上报');
  if (!row) throw new DomainError('资产码不存在，请核对', 404);
  const tail = String(phoneTail || '').replace(/\D/g, '').slice(-4);
  if (!tail || !String(row.phone || '').endsWith(tail)) throw new DomainError('手机号后四位不匹配', 403);
  return {
    code: row.code,
    name: row.name,
    type: row.type,
    status: row.status,
    street: row.street,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    note: row.status === '已发布' ? '已通过审核并公开展示。' : row.status === '已下架' ? '已下架，如有疑问请联系平台。' : '待平台审核，通常 1 个工作日内完成。'
  };
}

/* ---------------- 后台管理 ---------------- */
export function adminList(query = {}) {
  const w = [];
  const params = [];
  if (query.status) { w.push('a.status = ?'); params.push(query.status); }
  if (query.type) { w.push('a.type = ?'); params.push(query.type); }
  if (query.source) { w.push('a.source = ?'); params.push(query.source); }
  if (query.street) {
    const s = resolveStreet(query.street);
    if (s) { w.push('a.street_code = ?'); params.push(s.code); }
  }
  if (query.q) {
    const like = `%${clean(query.q, 40)}%`;
    w.push('(a.name LIKE ? OR a.code LIKE ? OR a.address LIKE ? OR a.owner_name LIKE ? OR a.phone LIKE ?)');
    params.push(like, like, like, like, like);
  }
  const where = w.length ? ` WHERE ${w.join(' AND ')}` : '';
  const rows = db.prepare(`SELECT a.*, ${linkCountSql} project_count,
      (SELECT COUNT(*) FROM scenes s WHERE s.asset_code = a.code) scene_count
    FROM assets a${where} ORDER BY CASE a.status WHEN '待审核' THEN 0 ELSE 1 END, COALESCE(a.updated_at, a.created_at) DESC LIMIT 300`)
    .all(...params);
  const stats = db.prepare('SELECT status, COUNT(*) n FROM assets GROUP BY status').all();
  const stat = Object.fromEntries(stats.map((r) => [r.status, r.n]));
  return {
    total: rows.length,
    stats: { all: Object.values(stat).reduce((a, b) => a + b, 0), ...stat },
    items: rows.map((r) => ({
      ...rowPublic(r),
      ownerName: r.owner_name || '',
      ownerType: r.owner_type || '',
      contact: r.contact || '',
      phone: r.phone || '',
      note: r.note || '',
      reportCode: r.report_code || '',
      createdBy: r.created_by || '',
      updatedBy: r.updated_by || ''
    })),
    updatedAt: getMeta('assets_migrated_at')
  };
}

export function adminDetail(code) {
  const row = db.prepare(`SELECT a.*, ${linkCountSql} project_count FROM assets a WHERE a.code = ?`).get(String(code || ''));
  if (!row) throw new DomainError('资产不存在', 404);
  const links = db.prepare(`SELECT ap.project_id, ap.xmbh, ap.xmname, ap.link_type, ap.created_at,
      p.status, p.area, p.area_unit, p.has_deal
    FROM asset_projects ap LEFT JOIN projects p ON p.zcfxxid = ap.project_id
    WHERE ap.asset_code = ? ORDER BY ap.created_at`).all(row.code);
  const scenes = db.prepare('SELECT id, code, name, status FROM scenes WHERE asset_code = ?').all(row.code);
  const logs = db.prepare("SELECT * FROM audit_logs WHERE entity = 'asset' AND entity_id = ? ORDER BY id DESC LIMIT 50").all(row.code);
  return {
    ...rowPublic(row), ownerName: row.owner_name || '', contact: row.contact || '', phone: row.phone || '',
    note: row.note || '', adminNote: row.admin_note || '', reviewer: row.reviewer || '', links, scenes, logs
  };
}

/**
 * 后台新增/编辑资产。code 为空则新建。
 * 编辑时只覆盖传入字段，避免误清空。
 */
export function adminSave(code, body = {}, actor = '平台管理员') {
  const cur = code ? db.prepare('SELECT * FROM assets WHERE code = ?').get(String(code)) : null;
  if (code && !cur) throw new DomainError('资产不存在', 404);
  const pick = (k, max = 200) => (body[k] !== undefined ? clean(body[k], max) : undefined);
  const name = pick('name', 80);
  const type = pick('type', 20);
  const streetRaw = pick('street', 20);
  const area = body.area !== undefined ? numField(body.area, '面积', { min: 0, max: 1e7 }) : undefined;
  const lng = body.lng !== undefined && body.lng !== '' ? numField(body.lng, '经度', { min: 73, max: 136 }) : undefined;
  const lat = body.lat !== undefined && body.lat !== '' ? numField(body.lat, '纬度', { min: 3, max: 54 }) : undefined;

  if (!cur) {
    if (!name || name.length < 2) throw new DomainError('请填写资产名称');
    if (!ASSET_TYPES.includes(type)) throw new DomainError('请选择资产类型');
    if (area === null || area === undefined) throw new DomainError('请填写面积');
  }
  if (type !== undefined && !ASSET_TYPES.includes(type)) throw new DomainError('资产类型不合法');
  const street = streetRaw !== undefined ? resolveStreet(streetRaw) : undefined;
  if (streetRaw && !street) throw new DomainError('街道不合法');
  if (body.status !== undefined && !ASSET_STATUS.includes(clean(body.status, 10))) {
    throw new DomainError('状态不合法（待审核/已发布/已下架）');
  }

  const now = nowIso();
  if (!cur) {
    const newCode = nextSeqCode('ZC', 'assets', 'code', 6);
    db.prepare(`INSERT INTO assets(code,name,type,street_code,street,village,address,area,area_unit,
        owner_name,owner_type,is_idle,facility_type,lng,lat,source,status,contact,phone,images,note,
        report_code,created_by,updated_by,created_at,updated_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      newCode, name, type, street?.code || '', street?.name || '', clean(body.village, 30), clean(body.address, 120),
      area ?? null, clean(body.areaUnit, 10) || '亩',
      clean(body.ownerName, 60), clean(body.ownerType, 20) || '村集体',
      clean(body.isIdle, 10) || '闲置', clean(body.facilityType, 30),
      lng ?? null, lat ?? null, '后台新增', '待审核',
      clean(body.contact, 40), clean(body.phone, 24),
      JSON.stringify(imageList(body.images)), cleanMultiline(body.note, 500), '',
      actor, actor, now, now
    );
    audit('asset', newCode, '新增', actor, `后台新增资产：${name}`);
    return adminDetail(newCode);
  }

  const sets = [];
  const params = [];
  const put = (col, val) => { if (val !== undefined) { sets.push(`${col} = ?`); params.push(val); } };
  put('name', name);
  put('type', type);
  if (street !== undefined) { put('street_code', street?.code || ''); put('street', street?.name || ''); }
  put('village', pick('village', 30));
  put('address', pick('address', 120));
  put('area', area);
  put('area_unit', pick('areaUnit', 10));
  put('owner_name', pick('ownerName', 60));
  put('owner_type', pick('ownerType', 20));
  put('is_idle', pick('isIdle', 10));
  put('facility_type', pick('facilityType', 30));
  put('lng', lng);
  put('lat', lat);
  put('contact', pick('contact', 40));
  put('phone', pick('phone', 24));
  put('note', body.note !== undefined ? cleanMultiline(body.note, 500) : undefined);
  if (body.images !== undefined) put('images', JSON.stringify(imageList(body.images)));
  if (body.status !== undefined) put('status', clean(body.status, 10));
  put('updated_by', actor);
  put('updated_at', now);
  db.prepare(`UPDATE assets SET ${sets.join(', ')} WHERE code = ?`).run(...params, cur.code);
  audit('asset', cur.code, body.status && body.status !== cur.status ? '状态变更' : '编辑', actor,
    `${cur.name}${body.status && body.status !== cur.status ? `：${cur.status} → ${body.status}` : ''}`);
  return adminDetail(cur.code);
}

/** 审核发布 / 下架 / 退回待审（可附审核说明与处理人） */
export function adminStatus(code, status, actor = '平台管理员', note = '') {
  const s = clean(status, 10);
  if (!ASSET_STATUS.includes(s)) throw new DomainError('状态不合法（待审核/已发布/已下架）');
  const row = db.prepare('SELECT code, name, status FROM assets WHERE code = ?').get(String(code || ''));
  if (!row) throw new DomainError('资产不存在', 404);
  const text = cleanMultiline(note, 500);
  db.prepare('UPDATE assets SET status = ?, admin_note = ?, reviewer = ?, updated_by = ?, updated_at = ? WHERE code = ?')
    .run(s, text, actor, actor, nowIso(), row.code);
  audit('asset', row.code, s === '已发布' ? '发布' : s === '已下架' ? '下架' : '退回待审', actor,
    `${row.name}：${row.status} → ${s}${text ? `；${text}` : ''}`);
  return { ok: true, code: row.code, status: s, message: `已${s === '已发布' ? '发布' : s === '已下架' ? '下架' : '退回待审'}` };
}

/** 合并：把一个 xmbh（可能含多条挂牌记录）挂到目标资产 */
export function adminLink(code, { xmbh = '', projectId = '' } = {}, actor = '平台管理员') {
  const asset = db.prepare('SELECT * FROM assets WHERE code = ?').get(String(code || ''));
  if (!asset) throw new DomainError('资产不存在', 404);
  const kw = clean(xmbh || projectId, 64);
  if (!kw) throw new DomainError('请提供项目编号 xmbh 或项目 ID');
  const rows = db.prepare('SELECT zcfxxid, xmbh, xmname FROM projects WHERE xmbh = ? OR zcfxxid = ?').all(kw, kw);
  if (!rows.length) throw new DomainError('项目不存在，请核对项目编号', 404);

  const now = nowIso();
  const del = db.prepare('DELETE FROM asset_projects WHERE project_id = ? AND asset_code <> ?');
  const ins = db.prepare(`INSERT INTO asset_projects(asset_code,project_id,xmbh,xmname,link_type,created_at)
    VALUES(?,?,?,?,?,?) ON CONFLICT(project_id) DO UPDATE SET asset_code = excluded.asset_code, link_type = excluded.link_type`);
  let moved = 0;
  db.exec('BEGIN');
  try {
    for (const r of rows) {
      del.run(r.zcfxxid, asset.code);
      ins.run(asset.code, r.zcfxxid, r.xmbh || '', r.xmname || '', '后台合并', now);
      moved += 1;
    }
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
  audit('asset', asset.code, '合并项目', actor, `合并 ${rows[0].xmbh || kw}（${moved} 条挂牌记录）到资产 ${asset.name}`);
  /* 合并后清理被搬空且无场景引用的存量迁移资产，保证资产底册不出现空壳 */
  const empties = db.prepare(`SELECT code, name FROM assets
    WHERE source = '存量迁移' AND code <> ?
      AND NOT EXISTS (SELECT 1 FROM asset_projects ap WHERE ap.asset_code = assets.code)
      AND NOT EXISTS (SELECT 1 FROM scenes s WHERE s.asset_code = assets.code)`).all(asset.code);
  for (const e of empties) {
    db.prepare('DELETE FROM assets WHERE code = ?').run(e.code);
    audit('asset', e.code, '合并清理', actor, `项目已合并到 ${asset.code}，清理空壳资产 ${e.name}`);
  }
  return { ok: true, moved, cleaned: empties.length, detail: adminDetail(asset.code) };
}

export function adminUnlink(code, projectId, actor = '平台管理员') {
  const r = db.prepare('DELETE FROM asset_projects WHERE asset_code = ? AND project_id = ?').run(String(code || ''), String(projectId || ''));
  if (!r.changes) throw new DomainError('关联不存在', 404);
  audit('asset', code, '解除关联', actor, `移除项目 ${projectId}`);
  return { ok: true, detail: adminDetail(code) };
}

export function adminDelete(code, actor = '平台管理员') {
  const row = db.prepare('SELECT * FROM assets WHERE code = ?').get(String(code || ''));
  if (!row) throw new DomainError('资产不存在', 404);
  if (row.source === '存量迁移') throw new DomainError('存量迁移资产受保护，不可删除；如需隐藏请下架');
  const used = db.prepare('SELECT COUNT(*) c FROM scenes WHERE asset_code = ?').get(row.code).c;
  if (used) throw new DomainError(`该资产已被 ${used} 个场景引用，请先解除关联`);
  db.prepare('DELETE FROM asset_projects WHERE asset_code = ?').run(row.code);
  db.prepare('DELETE FROM assets WHERE code = ?').run(row.code);
  for (const img of imageList(row.images)) {
    if (!img.startsWith(PHOTO_PREFIX)) continue;
    try { fs.unlinkSync(path.join(UPLOAD_DIR, path.basename(img))); } catch { /* 文件已不存在 */ }
  }
  audit('asset', row.code, '删除', actor, `删除资产：${row.name}`);
  return { ok: true };
}

/** 后台合并/建场景时的项目检索 */
export function searchProjectsForLink(q = '', limit = 20) {
  const kw = clean(q, 40);
  const rows = kw
    ? db.prepare(`SELECT zcfxxid id, xmbh, xmname name, street, village, status FROM projects
        WHERE xmname LIKE ? OR xmbh LIKE ? OR street LIKE ? OR village LIKE ?
        ORDER BY COALESCE(publish_at, created_at) DESC LIMIT ?`).all(`%${kw}%`, `%${kw}%`, `%${kw}%`, `%${kw}%`, limit)
    : db.prepare(`SELECT zcfxxid id, xmbh, xmname name, street, village, status FROM projects
        ORDER BY COALESCE(publish_at, created_at) DESC LIMIT ?`).all(limit);
  const linked = new Map(db.prepare('SELECT project_id, asset_code FROM asset_projects').all().map((r) => [r.project_id, r.asset_code]));
  return rows.map((r) => ({ ...r, assetCode: linked.get(r.id) || '' }));
}

/** 照片访问控制：已发布资产公开；待审/下架仅后台凭 token 可见 */
export function resolveAssetPhoto(file) {
  const name = path.basename(String(file || ''));
  const m = /^(ZC\d{6})-\d\.(jpg|jpeg|png|webp)$/.exec(name);
  if (!m) return null;
  const full = path.join(UPLOAD_DIR, name);
  if (!fs.existsSync(full)) return null;
  const row = db.prepare('SELECT code, status FROM assets WHERE code = ?').get(m[1]);
  if (!row) return null;
  const mime = m[2] === 'png' ? 'image/png' : m[2] === 'webp' ? 'image/webp' : 'image/jpeg';
  return { file: full, mime, status: row.status, code: row.code };
}

export { projectBrief };
