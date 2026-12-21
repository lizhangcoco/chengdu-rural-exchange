import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import config from './config.js';

fs.mkdirSync(path.dirname(config.dbFile), { recursive: true });

export const db = new DatabaseSync(config.dbFile);
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA synchronous = NORMAL;');
db.exec('PRAGMA busy_timeout = 5000;');

db.exec(`
CREATE TABLE IF NOT EXISTS projects (
  zcfxxid TEXT PRIMARY KEY,
  xmbh TEXT, xmname TEXT NOT NULL,
  street_code TEXT, street TEXT, zone TEXT, village TEXT,
  zcgltype TEXT, zctype TEXT, industry TEXT, scale_band TEXT,
  area REAL, area_unit TEXT, area_mu REAL, term_years INTEGER,
  price REAL, price_unit TEXT, annual_amount REAL, amount REAL,
  owner_name TEXT, owner_type TEXT, address TEXT,
  status TEXT DEFAULT '挂牌中',
  publish_at TEXT, apply_start TEXT, apply_end TEXT, bid_start TEXT, bid_end TEXT,
  contact TEXT, contact_tel TEXT, summary TEXT,
  images TEXT, image_count INTEGER DEFAULT 0,
  is_key INTEGER DEFAULT 0, has_deal INTEGER DEFAULT 0,
  detail_json TEXT, detail_at TEXT,
  created_at TEXT, updated_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_projects_street ON projects(street_code);
CREATE INDEX IF NOT EXISTS idx_projects_industry ON projects(industry);
CREATE INDEX IF NOT EXISTS idx_projects_publish ON projects(publish_at DESC);

CREATE TABLE IF NOT EXISTS deals (
  id TEXT PRIMARY KEY,
  project_id TEXT, xmbh TEXT, xmname TEXT,
  street_code TEXT, street TEXT, zcgltype TEXT, industry TEXT,
  area_mu REAL, price_unit TEXT,
  list_price REAL, deal_price REAL, deal_amount REAL, list_amount REAL,
  premium REAL, winner TEXT, owner_name TEXT, deal_at TEXT,
  created_at TEXT, updated_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_deals_street ON deals(street_code);
CREATE INDEX IF NOT EXISTS idx_deals_at ON deals(deal_at DESC);

/* 公告明细：挂牌、成交公示、成交公告、鉴证、终止、变更等全部公告逐条留痕 */
CREATE TABLE IF NOT EXISTS announcements (
  id TEXT PRIMARY KEY,
  project_id TEXT, xmbh TEXT, category TEXT, category_name TEXT,
  title TEXT, publish_at TEXT, source_url TEXT,
  created_at TEXT, updated_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_ann_xmbh ON announcements(xmbh);
CREATE INDEX IF NOT EXISTS idx_ann_category ON announcements(category);
CREATE INDEX IF NOT EXISTS idx_ann_publish ON announcements(publish_at DESC);

CREATE TABLE IF NOT EXISTS sync_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  started_at TEXT, finished_at TEXT, status TEXT,
  trigger_by TEXT, projects_seen INTEGER, projects_new INTEGER, projects_updated INTEGER,
  deals_seen INTEGER, deals_new INTEGER, details_ok INTEGER, details_fail INTEGER,
  duration_ms INTEGER, message TEXT
);

CREATE TABLE IF NOT EXISTS demands (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL, type TEXT, industry TEXT, street TEXT,
  village TEXT, address TEXT,
  area_need TEXT, budget TEXT,
  area REAL, area_unit TEXT, price REAL, price_unit TEXT, term TEXT,
  contact TEXT, phone TEXT,
  detail TEXT, source TEXT DEFAULT '平台征集', status TEXT DEFAULT '已发布',
  source_type TEXT DEFAULT '平台征集', source_url TEXT, source_note TEXT,
  phone_public INTEGER DEFAULT 0,
  project_id TEXT, xmbh TEXT,
  created_by TEXT, updated_by TEXT,
  created_at TEXT, updated_at TEXT
);

/* 机会清单操作日志：谁在何时新增/修改/上下架/删除 */
CREATE TABLE IF NOT EXISTS demand_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  demand_id INTEGER, action TEXT, actor TEXT, detail TEXT, created_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_demand_logs_demand ON demand_logs(demand_id);

/* 对接申请：用户提交 → 后台处理 → 用户凭受理编号与手机号后四位查询 */
CREATE TABLE IF NOT EXISTS inquiries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT UNIQUE NOT NULL,
  project_id TEXT, xmbh TEXT, project_name TEXT,
  demand_id INTEGER,
  name TEXT NOT NULL, phone TEXT NOT NULL, message TEXT,
  source TEXT DEFAULT '项目详情',
  status TEXT DEFAULT '待处理',
  admin_note TEXT,
  created_at TEXT, updated_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_inquiries_code ON inquiries(code);
CREATE INDEX IF NOT EXISTS idx_inquiries_status ON inquiries(status);

CREATE TABLE IF NOT EXISTS policies (
  id TEXT PRIMARY KEY, title TEXT, level TEXT, category TEXT, issuer TEXT,
  doc_no TEXT, publish_date TEXT, effective TEXT, apply_to TEXT,
  industries TEXT, streets TEXT, summary TEXT, points TEXT, url TEXT,
  hot INTEGER DEFAULT 0
);

CREATE TABLE IF NOT EXISTS services (
  id TEXT PRIMARY KEY, name TEXT, category TEXT, org TEXT, intro TEXT,
  strengths TEXT, contact TEXT, phone TEXT, area TEXT, rating REAL, cases INTEGER
);

CREATE TABLE IF NOT EXISTS investors (
  id TEXT PRIMARY KEY, name TEXT, type TEXT, industries TEXT, scale TEXT,
  region TEXT, intent TEXT, contact TEXT, phone TEXT, joined_at TEXT
);

CREATE TABLE IF NOT EXISTS streets (
  code TEXT PRIMARY KEY, name TEXT, lng REAL, lat REAL, zone TEXT,
  tags TEXT, focus TEXT, industries TEXT, intro TEXT, contact TEXT, phone TEXT
);

CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT);

/* 项目坐标：天地图地理编码落点，precision = community（村/社区近似）/ street（街道中心，位置待核）/ manual（人工校准） */
CREATE TABLE IF NOT EXISTS project_geo (
  project_id TEXT PRIMARY KEY,
  lng REAL, lat REAL,
  precision TEXT DEFAULT 'street',
  level TEXT, score REAL,
  query_text TEXT, source TEXT DEFAULT 'tianditu',
  updated_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_project_geo_precision ON project_geo(precision);

/* 坐标修正审计：谁在何时把哪宗项目的坐标从哪改到哪（含清除） */
CREATE TABLE IF NOT EXISTS geo_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id TEXT, action TEXT, actor TEXT,
  old_lng REAL, old_lat REAL, old_precision TEXT,
  new_lng REAL, new_lat REAL, new_precision TEXT,
  note TEXT, created_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_geo_logs_project ON geo_logs(project_id);
`);

/* ------------------------------------------------------------------
 * 最小闭环一期：资产底册 → 场景 → 路演 → 线索 → 服务工单 → 成交
 * 全部 CREATE IF NOT EXISTS / ALTER 兜底，可重复执行；不改动既有项目与 KPI 表
 * ------------------------------------------------------------------ */
db.exec(`
/* 资产底册：一宗一资产（项目为空亦可，如公开上报的闲置资源） */
CREATE TABLE IF NOT EXISTS assets (
  code TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  type TEXT NOT NULL,
  street_code TEXT, street TEXT, village TEXT, address TEXT,
  area REAL, area_unit TEXT,
  owner_name TEXT, owner_type TEXT,
  is_idle TEXT DEFAULT '闲置',
  facility_type TEXT,
  lng REAL, lat REAL,
  source TEXT DEFAULT '后台新增',
  status TEXT DEFAULT '待审核',
  contact TEXT, phone TEXT,
  images TEXT, note TEXT,
  report_code TEXT,
  created_by TEXT, updated_by TEXT,
  created_at TEXT, updated_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_assets_status ON assets(status);
CREATE INDEX IF NOT EXISTS idx_assets_type ON assets(type);
CREATE INDEX IF NOT EXISTS idx_assets_street ON assets(street_code);

/* 资产 ↔ 项目编号：一个资产可合并多个 xmbh，一个项目只归属一个资产 */
CREATE TABLE IF NOT EXISTS asset_projects (
  asset_code TEXT NOT NULL,
  project_id TEXT NOT NULL,
  xmbh TEXT, xmname TEXT,
  link_type TEXT DEFAULT '存量迁移',
  created_at TEXT,
  PRIMARY KEY (asset_code, project_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_asset_projects_pid ON asset_projects(project_id);
CREATE INDEX IF NOT EXISTS idx_asset_projects_xmbh ON asset_projects(xmbh);

/* 场景库（招商一页纸 / 可转发 H5） */
CREATE TABLE IF NOT EXISTS scenes (
  id TEXT PRIMARY KEY, code TEXT,
  name TEXT NOT NULL, type TEXT,
  street_code TEXT, street TEXT, village TEXT, address TEXT,
  area REAL, area_unit TEXT, industry TEXT,
  invest_scale TEXT, return_model TEXT, policy_pack TEXT, surround TEXT,
  contact TEXT, phone TEXT,
  images TEXT, panorama_url TEXT, lng REAL, lat REAL,
  asset_code TEXT, project_id TEXT,
  status TEXT DEFAULT '草稿', publish_at TEXT,
  created_by TEXT, updated_by TEXT, created_at TEXT, updated_at TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_scenes_code ON scenes(code);
CREATE INDEX IF NOT EXISTS idx_scenes_status ON scenes(status);
CREATE INDEX IF NOT EXISTS idx_scenes_type ON scenes(type);

/* 路演活动 */
CREATE TABLE IF NOT EXISTS roadshows (
  id TEXT PRIMARY KEY, code TEXT,
  title TEXT NOT NULL, type TEXT,
  start_at TEXT, end_at TEXT, place TEXT, online_url TEXT,
  agenda TEXT, scene_ids TEXT, cover TEXT,
  material_url TEXT, replay_url TEXT,
  status TEXT DEFAULT '草稿',
  created_by TEXT, updated_by TEXT, created_at TEXT, updated_at TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_roadshows_code ON roadshows(code);
CREATE INDEX IF NOT EXISTS idx_roadshows_status ON roadshows(status);

CREATE TABLE IF NOT EXISTS roadshow_signups (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT, roadshow_id TEXT, name TEXT, org TEXT, phone TEXT,
  people INTEGER DEFAULT 1, remark TEXT,
  status TEXT DEFAULT '待审核', lead_id TEXT, ip_hash TEXT,
  created_at TEXT, updated_at TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_signups_code ON roadshow_signups(code);
CREATE INDEX IF NOT EXISTS idx_signups_roadshow ON roadshow_signups(roadshow_id);

/* 线索池 / 招商工作台（仅后台可见） */
CREATE TABLE IF NOT EXISTS leads (
  id TEXT PRIMARY KEY, code TEXT,
  name TEXT, phone TEXT, org TEXT,
  source TEXT, source_ref TEXT, source_name TEXT,
  asset_code TEXT, project_id TEXT, scene_id TEXT, roadshow_id TEXT,
  stage TEXT DEFAULT '新线索', owner TEXT,
  next_action TEXT, next_at TEXT, note TEXT,
  created_at TEXT, updated_at TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_leads_code ON leads(code);
CREATE INDEX IF NOT EXISTS idx_leads_stage ON leads(stage);
CREATE INDEX IF NOT EXISTS idx_leads_source ON leads(source);

CREATE TABLE IF NOT EXISTS lead_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  lead_id TEXT, action TEXT, actor TEXT, detail TEXT, created_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_lead_logs_lead ON lead_logs(lead_id);

/* 服务机构 / 服务目录 / 工单 / 金融产品 */
CREATE TABLE IF NOT EXISTS service_orgs (
  id TEXT PRIMARY KEY, name TEXT, type TEXT, intro TEXT,
  contact TEXT, phone TEXT, area TEXT,
  status TEXT DEFAULT '已入驻',
  created_by TEXT, updated_by TEXT, created_at TEXT, updated_at TEXT
);
CREATE TABLE IF NOT EXISTS service_items (
  id TEXT PRIMARY KEY, org_id TEXT, name TEXT, category TEXT,
  price TEXT, duration TEXT, intro TEXT,
  status TEXT DEFAULT '上架',
  created_by TEXT, updated_by TEXT, created_at TEXT, updated_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_service_items_org ON service_items(org_id);

CREATE TABLE IF NOT EXISTS tickets (
  id TEXT PRIMARY KEY, code TEXT,
  type TEXT, title TEXT, detail TEXT,
  applicant TEXT, phone TEXT,
  org_id TEXT, assignee TEXT,
  asset_code TEXT, project_id TEXT, scene_id TEXT, lead_id TEXT,
  status TEXT DEFAULT '待受理',
  progress TEXT, rating INTEGER, comment TEXT,
  created_by TEXT, updated_by TEXT, created_at TEXT, updated_at TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_tickets_code ON tickets(code);
CREATE INDEX IF NOT EXISTS idx_tickets_status ON tickets(status);
CREATE INDEX IF NOT EXISTS idx_tickets_lead ON tickets(lead_id);

CREATE TABLE IF NOT EXISTS ticket_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ticket_id TEXT, action TEXT, actor TEXT, detail TEXT, created_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_ticket_logs_ticket ON ticket_logs(ticket_id);

CREATE TABLE IF NOT EXISTS finance_products (
  id TEXT PRIMARY KEY, name TEXT, org TEXT,
  amount_range TEXT, rate TEXT, term TEXT, guarantee TEXT, tags TEXT,
  status TEXT DEFAULT '上架',
  created_by TEXT, updated_by TEXT, created_at TEXT, updated_at TEXT
);

/* 统一操作日志：资产/场景/路演/线索/工单/金融等所有后台写操作 */
CREATE TABLE IF NOT EXISTS audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  entity TEXT, entity_id TEXT, action TEXT, actor TEXT, detail TEXT, created_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_audit_entity ON audit_logs(entity);
CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs(created_at DESC);
`);

/* 迁移：源站原文地址（早期库无此列） */
try { db.exec('ALTER TABLE projects ADD COLUMN source_url TEXT'); } catch { /* 已存在 */ }
try { db.exec('ALTER TABLE projects ADD COLUMN sync_hash TEXT'); } catch { /* 已存在 */ }
try { db.exec('ALTER TABLE deals ADD COLUMN sync_hash TEXT'); } catch { /* 已存在 */ }
/* 全量公告口径字段：挂牌/鉴证/终止、公告条数、最近公告时间 */
for (const col of [
  'has_listing INTEGER DEFAULT 0', 'has_cert INTEGER DEFAULT 0',
  'has_terminated INTEGER DEFAULT 0', 'has_suspended INTEGER DEFAULT 0',
  'announcement_count INTEGER DEFAULT 0', 'last_announce_at TEXT'
]) {
  try { db.exec(`ALTER TABLE projects ADD COLUMN ${col}`); } catch { /* 已存在 */ }
}
try { db.exec('ALTER TABLE demands ADD COLUMN source_note TEXT'); } catch { /* 已存在 */ }
try { db.exec('ALTER TABLE demands ADD COLUMN project_id TEXT'); } catch { /* 已存在 */ }
try { db.exec('ALTER TABLE demands ADD COLUMN xmbh TEXT'); } catch { /* 已存在 */ }
/* 机会清单管理字段（人工录入 / 来源 / 公开范围 / 操作留痕） */
for (const col of [
  'village TEXT', 'address TEXT', 'area REAL', 'area_unit TEXT',
  'price REAL', 'price_unit TEXT', 'term TEXT', 'source_type TEXT',
  'source_url TEXT', 'phone_public INTEGER DEFAULT 0', 'updated_at TEXT',
  'created_by TEXT', 'updated_by TEXT'
]) {
  try { db.exec(`ALTER TABLE demands ADD COLUMN ${col}`); } catch { /* 已存在 */ }
}

/* 坐标修正：备注与操作人（人工校准留痕，已有记录为空） */
for (const col of ['note TEXT', 'updated_by TEXT']) {
  try { db.exec(`ALTER TABLE project_geo ADD COLUMN ${col}`); } catch { /* 已存在 */ }
}

/* 综合受理：审核说明与处理人（资产上报 / 路演报名 / 咨询 / 需求） */
for (const col of ['admin_note TEXT', 'reviewer TEXT']) {
  try { db.exec(`ALTER TABLE assets ADD COLUMN ${col}`); } catch { /* 已存在 */ }
  try { db.exec(`ALTER TABLE roadshow_signups ADD COLUMN ${col}`); } catch { /* 已存在 */ }
}
try { db.exec('ALTER TABLE inquiries ADD COLUMN handler TEXT'); } catch { /* 已存在 */ }
try { db.exec('ALTER TABLE demands ADD COLUMN handler TEXT'); } catch { /* 已存在 */ }

/* 状态统一为 草稿 / 已发布 / 已下架；来源统一为 源站公告 / 人工录入 / 平台征集 */
db.exec(`UPDATE demands SET status = '已发布' WHERE status IN ('对接中', '已上架');
  UPDATE demands SET status = '草稿' WHERE status = '待审核';
  UPDATE demands SET status = '已下架' WHERE status = '已驳回';
  UPDATE demands SET source_type = '平台征集' WHERE source_type IS NULL AND source = '平台征集';
  UPDATE demands SET source_type = '人工录入' WHERE source_type IS NULL;
  UPDATE demands SET updated_at = COALESCE(updated_at, created_at) WHERE updated_at IS NULL`);

/* 历史“平台发布”条目实为运营整理、无源站公告可溯源：统一改标“平台征集”并写入说明 */
db.exec(`UPDATE demands SET source = '平台征集',
  source_note = COALESCE(source_note, '平台运营整理，非源站挂牌公告，无项目编号可溯源')
  WHERE source = '平台发布'`);

export function getMeta(k, d = null) {
  const row = db.prepare('SELECT v FROM meta WHERE k = ?').get(k);
  return row ? row.v : d;
}

export function setMeta(k, v) {
  db.prepare('INSERT INTO meta(k, v) VALUES(?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v').run(k, String(v));
}

/** 种子数据：每次启动覆盖写（便于运营直接改 JSON 生效） */
export function loadSeed() {
  const dir = config.seedDir;
  const read = (f) => {
    const p = path.join(dir, f);
    return fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : null;
  };

  const streets = read('streets.json');
  if (Array.isArray(streets)) {
    const st = db.prepare(`INSERT INTO streets(code,name,lng,lat,zone,tags,focus,industries,intro,contact,phone)
      VALUES(?,?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(code) DO UPDATE SET name=excluded.name,lng=excluded.lng,lat=excluded.lat,zone=excluded.zone,
      tags=excluded.tags,focus=excluded.focus,industries=excluded.industries,intro=excluded.intro,
      contact=excluded.contact,phone=excluded.phone`);
    for (const s of streets) {
      st.run(s.code, s.name, s.lng, s.lat, s.zone, JSON.stringify(s.tags || []), s.focus || '',
        JSON.stringify(s.industries || []), s.intro || '', s.contact || '', s.phone || '');
    }
  }

  const policies = read('policies.json');
  if (Array.isArray(policies)) {
    db.exec('DELETE FROM policies');
    const st = db.prepare(`INSERT INTO policies(id,title,level,category,issuer,doc_no,publish_date,effective,apply_to,
      industries,streets,summary,points,url,hot) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
    for (const p of policies) {
      st.run(p.id, p.title, p.level, p.category, p.issuer || '', p.docNo || '', p.publishDate || '',
        p.effective || '', p.applyTo || '', JSON.stringify(p.industries || []), JSON.stringify(p.streets || []),
        p.summary || '', JSON.stringify(p.points || []), p.url || '', p.hot ? 1 : 0);
    }
  }

  const services = read('services.json');
  if (Array.isArray(services)) {
    db.exec('DELETE FROM services');
    const st = db.prepare(`INSERT INTO services(id,name,category,org,intro,strengths,contact,phone,area,rating,cases)
      VALUES(?,?,?,?,?,?,?,?,?,?,?)`);
    for (const s of services) {
      st.run(s.id, s.name, s.category, s.org || '', s.intro || '', JSON.stringify(s.strengths || []),
        s.contact || '', s.phone || '', s.area || '', s.rating || null, s.cases || 0);
    }
  }

  const investors = read('investors.json');
  if (Array.isArray(investors)) {
    db.exec('DELETE FROM investors');
    const st = db.prepare(`INSERT INTO investors(id,name,type,industries,scale,region,intent,contact,phone,joined_at)
      VALUES(?,?,?,?,?,?,?,?,?,?)`);
    for (const i of investors) {
      st.run(i.id, i.name, i.type || '', JSON.stringify(i.industries || []), i.scale || '', i.region || '',
        i.intent || '', i.contact || '', i.phone || '', i.joinedAt || '');
    }
  }

  const demands = read('demands.json');
  if (Array.isArray(demands)) {
    const count = db.prepare("SELECT COUNT(*) AS c FROM demands WHERE source IN ('平台征集', '平台发布')").get();
    if (!count || count.c === 0) {
      const st = db.prepare(`INSERT INTO demands(title,type,industry,street,area_need,budget,contact,phone,detail,source,status,created_at,source_note,source_type,phone_public,updated_at,created_by,updated_by)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
      for (const d of demands) {
        st.run(d.title, d.type || '', d.industry || '', d.street || '', d.areaNeed || '', d.budget || '',
          d.contact || '', d.phone || '', d.detail || '', '平台征集', '已发布', d.createdAt || new Date().toISOString(),
          d.sourceNote || '平台运营整理，非源站挂牌公告，无项目编号可溯源', '平台征集', 0,
          d.createdAt || new Date().toISOString(), '平台运营', '平台运营');
      }
    }
  }
}

export function recordSync(row) {
  db.prepare(`INSERT INTO sync_runs(started_at,finished_at,status,trigger_by,projects_seen,projects_new,
    projects_updated,deals_seen,deals_new,details_ok,details_fail,duration_ms,message)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
    row.started_at, row.finished_at, row.status, row.trigger_by,
    row.projects_seen || 0, row.projects_new || 0, row.projects_updated || 0,
    row.deals_seen || 0, row.deals_new || 0, row.details_ok || 0, row.details_fail || 0,
    row.duration_ms || 0, row.message || ''
  );
}

export default db;
