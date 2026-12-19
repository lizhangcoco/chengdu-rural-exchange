import config from './config.js';
import db, { getMeta } from './db.js';
import { STREETS, INDUSTRIES, SCALE_BANDS, ZCGLTYPE_NAME } from './geo.js';
import { lastSync, runSync } from './crawler.js';

const round = (n, d = 2) => (Number.isFinite(+n) ? +(+n).toFixed(d) : 0);
const parseList = (s) => {
  try {
    return JSON.parse(s || '[]');
  } catch {
    return [];
  }
};

/* 对接申请：同一来源 10 分钟内最多 8 次，避免刷单 */
const inquiryHits = new Map();
function allowInquiry(ip) {
  const now = Date.now();
  const list = (inquiryHits.get(ip) || []).filter((t) => now - t < 10 * 60_000);
  if (list.length >= 8) return false;
  list.push(now);
  inquiryHits.set(ip, list);
  if (inquiryHits.size > 5000) inquiryHits.clear();
  return true;
}

/** 受理编号：DJ + 北京日期 + 4 位随机数，冲突重试 */
function nextInquiryCode() {
  const day = new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10).replace(/-/g, '');
  for (let i = 0; i < 20; i++) {
    const code = `DJ${day}${String(Math.floor(Math.random() * 10000)).padStart(4, '0')}`;
    if (!db.prepare('SELECT 1 FROM inquiries WHERE code = ?').get(code)) return code;
  }
  return `DJ${day}${Date.now().toString().slice(-6)}`;
}

function whereFrom(query, params = [], { alias = 'p' } = {}) {
  const w = [];
  const { street, industry, scale, status, q, year, key } = query;
  if (street) {
    w.push(`${alias}.street_code = ?`);
    params.push(street);
  }
  if (industry) {
    w.push(`${alias}.industry = ?`);
    params.push(industry);
  }
  if (scale) {
    w.push(`${alias}.scale_band = ?`);
    params.push(scale);
  }
  if (status === 'open') w.push(`${alias}.has_deal = 0`);
  if (status === 'dealt') w.push(`${alias}.has_deal = 1`);
  if (status === 'key') w.push(`${alias}.is_key = 1`);
  if (key === '1') w.push(`${alias}.is_key = 1`);
  if (year) {
    w.push(`substr(${alias}.publish_at, 1, 4) = ?`);
    params.push(String(year));
  }
  if (q) {
    const indKey = INDUSTRIES.find((i) => i.name === q || (q.length >= 2 && i.name.includes(q)))?.key;
    w.push(`(${alias}.xmname LIKE ? OR ${alias}.address LIKE ? OR ${alias}.owner_name LIKE ? OR ${alias}.village LIKE ?${indKey ? ` OR ${alias}.industry = ?` : ''})`);
    const like = `%${q}%`;
    params.push(like, like, like, like);
    if (indKey) params.push(indKey);
  }
  return w.length ? ` WHERE ${w.join(' AND ')}` : '';
}

function projectRow(r) {
  const { detail_json, ...rest } = r;
  return {
    ...rest,
    images: parseList(r.images),
    zcgltypeName: ZCGLTYPE_NAME[r.zcgltype] || '其他资源',
    publishDate: (r.publish_at || '').slice(0, 10)
  };
}

function overview() {
  const p = db.prepare(`SELECT COUNT(*) total, SUM(area_mu) area, SUM(amount) amount,
      SUM(has_deal) dealt, SUM(CASE WHEN has_deal = 0 THEN 1 ELSE 0 END) open,
      COUNT(DISTINCT CASE WHEN street_code LIKE '510190%' THEN street_code END) streets,
      COUNT(DISTINCT village) villages,
      MAX(publish_at) latest_publish FROM projects`).get();
  const d = db.prepare(`SELECT COUNT(*) total, SUM(deal_amount) amount, SUM(list_amount) list_amount,
      AVG(CASE WHEN premium > 0 THEN premium END) avg_premium,
      SUM(CASE WHEN premium > 0 THEN 1 ELSE 0 END) premium_count,
      MAX(premium) max_premium, MAX(deal_at) latest_deal FROM deals`).get();
  const gain = db.prepare(`SELECT SUM(CASE WHEN deal_amount > list_amount THEN deal_amount - list_amount ELSE 0 END) g
      FROM deals WHERE deal_amount IS NOT NULL AND list_amount IS NOT NULL`).get();
  const byIndustry = db.prepare(`SELECT industry, COUNT(*) n, SUM(area_mu) area, SUM(amount) amount
      FROM projects GROUP BY industry ORDER BY n DESC`).all();
  const byStreet = db.prepare(`SELECT street_code, street, COUNT(*) n FROM projects GROUP BY street_code ORDER BY n DESC`).all();
  const recentProjects = db.prepare(`SELECT zcfxxid, xmname, street, industry, area, area_unit, price, price_unit,
      publish_at, status, has_deal, image_count, source_url FROM projects ORDER BY publish_at DESC LIMIT 6`).all();
  const recentDeals = db.prepare(`SELECT id, project_id, xmname, street, industry, deal_amount, deal_price, price_unit,
      premium, winner, deal_at FROM deals ORDER BY deal_at DESC LIMIT 6`).all();
  const monthly = db.prepare(`SELECT substr(deal_at, 1, 7) m, COUNT(*) n, SUM(deal_amount) amount
      FROM deals WHERE deal_at IS NOT NULL GROUP BY m ORDER BY m`).all();
  return {
    updatedAt: getMeta('last_sync_at'),
    dataCutoff: { publish: getMeta('data_cutoff_publish'), deal: getMeta('data_cutoff_deal') },
    kpis: {
      projectTotal: p.total || 0,
      projectOpen: p.open || 0,
      dealt: p.dealt || 0,
      dealRate: p.total ? round(((p.dealt || 0) / p.total) * 100, 1) : 0,
      areaMu: round(p.area, 1),
      streetsCovered: p.streets || 0,
      villagesCovered: p.villages || 0,
      dealTotal: d.total || 0,
      dealAmount: round(d.amount, 0),
      listAmount: round(d.list_amount, 0),
      avgPremium: round(d.avg_premium, 2),
      premiumCount: d.premium_count || 0,
      premiumShare: d.total ? round(((d.premium_count || 0) / d.total) * 100, 1) : 0,
      maxPremium: round(d.max_premium, 2),
      gainEstimate: round(gain.g, 0)
    },
    byIndustry: byIndustry.map((x) => ({ ...x, name: INDUSTRIES.find((i) => i.key === x.industry)?.name || x.industry })),
    byStreet,
    recentProjects,
    recentDeals,
    monthly
  };
}

function mapData(query) {
  const params = [];
  const where = whereFrom(query, params);
  const rows = db.prepare(`SELECT street_code, COUNT(*) n, SUM(area_mu) area, SUM(amount) amount,
      SUM(has_deal) dealt, SUM(CASE WHEN has_deal = 0 THEN 1 ELSE 0 END) open
    FROM projects p${where} GROUP BY street_code`).all(...params);
  const dealParams = [];
  const dealWhere = [];
  if (query.year) {
    dealWhere.push('substr(d.deal_at,1,4) = ?');
    dealParams.push(String(query.year));
  }
  if (query.industry) {
    dealWhere.push('d.industry = ?');
    dealParams.push(query.industry);
  }
  if (query.street) {
    dealWhere.push('d.street_code = ?');
    dealParams.push(query.street);
  }
  const dealRows = db.prepare(`SELECT d.street_code, COUNT(*) n, SUM(d.deal_amount) amount,
      AVG(CASE WHEN d.premium > 0 THEN d.premium END) premium
    FROM deals d${dealWhere.length ? ` WHERE ${dealWhere.join(' AND ')}` : ''} GROUP BY d.street_code`).all(...dealParams);

  const mixRows = db.prepare(`SELECT street_code, industry, COUNT(*) n FROM projects p${where}
    GROUP BY street_code, industry`).all(...params);

  const years = db.prepare(`SELECT DISTINCT substr(publish_at,1,4) y FROM projects WHERE publish_at IS NOT NULL ORDER BY y`).all().map((r) => r.y);

  const byCode = new Map();
  for (const s of STREETS) {
    byCode.set(s.code, {
      code: s.code,
      name: s.name,
      lng: s.lng,
      lat: s.lat,
      zone: s.zone,
      industries: s.industries,
      tags: s.tags,
      projects: 0,
      area: 0,
      amount: 0,
      dealt: 0,
      open: 0,
      deals: 0,
      dealAmount: 0,
      premium: 0,
      mix: {}
    });
  }
  for (const r of rows) {
    const x = byCode.get(r.street_code);
    if (x) Object.assign(x, { projects: r.n, area: round(r.area, 1), amount: round(r.amount, 0), dealt: r.dealt || 0, open: r.open || 0 });
  }
  for (const r of dealRows) {
    const x = byCode.get(r.street_code);
    if (x) Object.assign(x, { deals: r.n, dealAmount: round(r.amount, 0), premium: round(r.premium, 2) });
  }
  for (const r of mixRows) {
    const x = byCode.get(r.street_code);
    if (x) x.mix[r.industry] = r.n;
  }
  /* 未归属街道的项目也纳入地图聚合，保证地图合计与项目库一致（不做丢弃） */
  const unknownWhere = `${where ? `${where} AND` : ' WHERE'} p.street_code NOT LIKE '510190%'`;
  const uP = db.prepare(`SELECT COUNT(*) n, SUM(area_mu) area, SUM(amount) amount, SUM(has_deal) dealt,
      SUM(CASE WHEN has_deal = 0 THEN 1 ELSE 0 END) open, COUNT(DISTINCT village) villages
    FROM projects p${unknownWhere}`).get(...params);
  if (uP && uP.n) {
    const uD = db.prepare(`SELECT COUNT(*) n, SUM(deal_amount) amount, AVG(CASE WHEN premium > 0 THEN premium END) premium
      FROM deals d WHERE ${dealWhere.length ? `${dealWhere.join(' AND ')} AND` : ''} d.street_code NOT LIKE '510190%'`)
      .get(...dealParams);
    const uMix = db.prepare(`SELECT industry, COUNT(*) n FROM projects p${unknownWhere} GROUP BY industry`).all(...params);
    const mix = {};
    for (const r of uMix) mix[r.industry] = r.n;
    byCode.set('unknown', {
      code: 'unknown',
      name: '未归属街道',
      lng: 104.21,
      lat: 30.30,
      zone: '源站地址待核',
      industries: [],
      tags: ['地址待核'],
      projects: uP.n,
      area: round(uP.area, 1),
      amount: round(uP.amount, 0),
      dealt: uP.dealt || 0,
      open: uP.open || 0,
      deals: (uD && uD.n) || 0,
      dealAmount: round(uD?.amount, 0),
      premium: round(uD?.premium, 2),
      mix,
      synthetic: true
    });
  }
  const list = [...byCode.values()];
  return {
    updatedAt: getMeta('last_sync_at'),
    years,
    industries: INDUSTRIES,
    streets: list,
    maxProjects: Math.max(1, ...list.map((s) => s.projects)),
    maxAmount: Math.max(1, ...list.map((s) => s.amount)),
    maxDealAmount: Math.max(1, ...list.map((s) => s.dealAmount)),
    zones: STREETS.map((s) => ({ code: s.code, name: s.zone, lng: s.lng, lat: s.lat, street: s.name }))
  };
}

function streetDetail(code) {
  const isUnknown = code === 'unknown';
  const meta = isUnknown ? null : db.prepare('SELECT * FROM streets WHERE code = ?').get(code);
  const s = isUnknown ? null : STREETS.find((x) => x.code === code);
  if (!isUnknown && !meta && !s) return null;
  const cond = isUnknown ? "street_code NOT LIKE '510190%'" : 'street_code = ?';
  const args = isUnknown ? [] : [code];
  const p = db.prepare(`SELECT COUNT(*) n, SUM(area_mu) area, SUM(amount) amount, SUM(has_deal) dealt,
      SUM(CASE WHEN has_deal = 0 THEN 1 ELSE 0 END) open, COUNT(DISTINCT village) villages
      FROM projects WHERE ${cond}`).get(...args);
  const d = db.prepare(`SELECT COUNT(*) n, SUM(deal_amount) amount, AVG(CASE WHEN premium > 0 THEN premium END) premium,
      MAX(premium) max_premium, SUM(CASE WHEN deal_amount > list_amount THEN deal_amount - list_amount ELSE 0 END) gain
      FROM deals WHERE ${cond}`).get(...args);
  const mix = db.prepare(`SELECT industry, COUNT(*) n, SUM(area_mu) area FROM projects WHERE ${cond} GROUP BY industry ORDER BY n DESC`).all(...args);
  const top = db.prepare(`SELECT zcfxxid, xmname, industry, area, area_unit, price, price_unit, status, has_deal, publish_at, image_count, source_url
      FROM projects WHERE ${cond} ORDER BY COALESCE(amount, 0) DESC LIMIT 6`).all(...args);
  const deals = db.prepare(`SELECT id, project_id, xmname, deal_amount, deal_price, price_unit, premium, winner, deal_at
      FROM deals WHERE ${cond} ORDER BY deal_at DESC LIMIT 5`).all(...args);
  const policyRows = db.prepare('SELECT id, title, level, category, summary, streets FROM policies').all()
    .filter((pol) => {
      const streets = parseList(pol.streets);
      return !streets.length || streets.includes(code);
    })
    .slice(0, 6)
    .map(({ streets, ...rest }) => rest);
  return {
    code,
    name: isUnknown ? '未归属街道' : (meta?.name || s.name),
    zone: isUnknown ? '源站地址待核' : (meta?.zone || s.zone),
    intro: isUnknown
      ? '这些项目在源站未标注可识别的街道或坐落地址，暂未归属到 9 个街道，明细与公告原文可在项目库中查看。'
      : (meta?.intro || s.intro),
    focus: isUnknown
      ? '待补充源站地址后重新归属；如您掌握项目位置信息，可通过“发布对接需求”反馈，平台核验后修正。'
      : (meta?.focus || s.focus),
    tags: isUnknown ? ['源站未标注街道', '地址待核'] : parseList(meta?.tags),
    industries: isUnknown ? [] : parseList(meta?.industries),
    contact: meta?.contact || '成都农村产权交易所天府新区分公司',
    phone: meta?.phone || '028-64572723',
    stats: {
      projects: p.n || 0,
      area: round(p.area, 1),
      amount: round(p.amount, 0),
      dealt: p.dealt || 0,
      open: p.open || 0,
      villages: p.villages || 0,
      deals: d.n || 0,
      dealAmount: round(d.amount, 0),
      avgPremium: round(d.premium, 2),
      maxPremium: round(d.max_premium, 2),
      gain: round(d.gain, 0)
    },
    mix,
    topProjects: top,
    recentDeals: deals,
    policies: policyRows
  };
}

function ledger() {
  const rows = db.prepare(`SELECT p.street_code, p.street, COUNT(*) projects,
      SUM(CASE WHEN p.has_deal = 1 THEN 1 ELSE 0 END) dealtProjects,
      COUNT(DISTINCT p.village) villages, SUM(p.area_mu) area, SUM(p.amount) amount
    FROM projects p GROUP BY p.street_code`).all();
  const dealRows = db.prepare(`SELECT street_code, COUNT(*) deals, SUM(deal_amount) dealAmount,
      AVG(CASE WHEN premium > 0 THEN premium END) avgPremium,
      SUM(CASE WHEN deal_amount > list_amount THEN deal_amount - list_amount ELSE 0 END) gain,
      MAX(premium) maxPremium FROM deals GROUP BY street_code`).all();
  const dm = new Map(dealRows.map((r) => [r.street_code, r]));
  const list = STREETS.map((s) => {
    const r = rows.find((x) => x.street_code === s.code) || {};
    const d = dm.get(s.code) || {};
    return {
      code: s.code,
      name: s.name,
      zone: s.zone,
      projects: r.projects || 0,
      villages: r.villages || 0,
      area: round(r.area, 1),
      amount: round(r.amount, 0),
      deals: d.deals || 0,
      dealAmount: round(d.dealAmount, 0),
      avgPremium: round(d.avgPremium, 2),
      maxPremium: round(d.maxPremium, 2),
      gain: round(d.gain, 0)
    };
  });
  const totals = list.reduce((a, x) => ({
    projects: a.projects + x.projects,
    deals: a.deals + x.deals,
    dealAmount: a.dealAmount + x.dealAmount,
    gain: a.gain + x.gain
  }), { projects: 0, deals: 0, dealAmount: 0, gain: 0 });
  // 未能归属到 9 个街道的记录单列一行，保证台账合计与项目库一致
  const unknownP = db.prepare(`SELECT COUNT(*) projects, COUNT(DISTINCT village) villages, SUM(area_mu) area, SUM(amount) amount
    FROM projects WHERE street_code NOT LIKE '510190%'`).get();
  const unknownD = db.prepare(`SELECT COUNT(*) deals, SUM(deal_amount) dealAmount,
    AVG(CASE WHEN premium > 0 THEN premium END) avgPremium,
    SUM(CASE WHEN deal_amount > list_amount THEN deal_amount - list_amount ELSE 0 END) gain
    FROM deals WHERE street_code NOT LIKE '510190%'`).get();
  if (unknownP?.projects) {
    list.push({
      code: 'unknown',
      name: '未归属街道',
      zone: '待属地核实',
      projects: unknownP.projects || 0,
      villages: unknownP.villages || 0,
      area: round(unknownP.area, 1),
      amount: round(unknownP.amount, 0),
      deals: unknownD.deals || 0,
      dealAmount: round(unknownD.dealAmount, 0),
      avgPremium: round(unknownD.avgPremium, 2),
      maxPremium: 0,
      gain: round(unknownD.gain, 0)
    });
    totals.projects += unknownP.projects || 0;
    totals.deals += unknownD.deals || 0;
    totals.dealAmount += round(unknownD.dealAmount, 0);
    totals.gain += round(unknownD.gain, 0);
  }
  const monthly = db.prepare(`SELECT substr(deal_at,1,7) m, COUNT(*) n, SUM(deal_amount) amount,
      AVG(CASE WHEN premium > 0 THEN premium END) premium FROM deals WHERE deal_at IS NOT NULL GROUP BY m ORDER BY m`).all();
  const overall = db.prepare(`SELECT AVG(CASE WHEN premium > 0 THEN premium END) p FROM deals`).get();
  return { list, totals, monthly, avgPremium: round(overall?.p, 2), updatedAt: getMeta('last_sync_at'), cutoff: getMeta('data_cutoff_deal') };
}

function statusPayload() {
  const runs = db.prepare('SELECT * FROM sync_runs ORDER BY id DESC LIMIT 12').all();
  const counts = {
    projects: db.prepare('SELECT COUNT(*) c FROM projects').get().c,
    deals: db.prepare('SELECT COUNT(*) c FROM deals').get().c,
    demands: db.prepare('SELECT COUNT(*) c FROM demands').get().c,
    inquiries: db.prepare('SELECT COUNT(*) c FROM inquiries').get().c,
    policies: db.prepare('SELECT COUNT(*) c FROM policies').get().c,
    services: db.prepare('SELECT COUNT(*) c FROM services').get().c,
    investors: db.prepare("SELECT COUNT(DISTINCT winner) c FROM deals WHERE winner IS NOT NULL AND winner != ''").get().c
  };
  return {
    source: {
      portal: config.portal2.portal,
      api: config.portal2.site,
      mode: '新平台挂牌公告 / 成交公告（全文检索接口）',
      region: config.source.region
    },
    schedule: { intervalSeconds: config.portal2.pollSeconds, jitterSeconds: config.portal2.pollJitterSeconds },
    timezone: config.timezone,
    lastSync: getMeta('last_sync_at'),
    lastStatus: getMeta('last_sync_status'),
    lastError: getMeta('last_sync_error'),
    cutoffs: { publish: getMeta('data_cutoff_publish'), deal: getMeta('data_cutoff_deal') },
    counts,
    runs
  };
}

/* ---------------- 机会清单（后台管理 + 来源标注 + 隐私） ---------------- */
const DEMAND_STATUS = ['草稿', '已发布', '已下架'];
const DEMAND_SOURCES = ['源站公告', '人工录入', '平台征集'];
const HOTLINE = '028-64572723';

/** 前台输出：只展示已发布；未选择公开的手机号统一用平台热线 */
function demandPublic(r) {
  const area = r.area !== null && r.area !== '' && r.area !== undefined
    ? `${r.area}${r.area_unit ? ` ${r.area_unit}` : ''}` : r.area_need;
  const budget = r.price !== null && r.price !== '' && r.price !== undefined
    ? `${r.price}${r.price_unit ? ` ${r.price_unit}` : ''}` : r.budget;
  const openPhone = Number(r.phone_public) === 1;
  return { ...r, area_need: area, budget, phone_public: openPhone ? 1 : 0, phone: openPhone ? r.phone : HOTLINE };
}

/** 后台单条录入/编辑字段校验与归一 */
function buildDemand(body = {}, base = null) {
  const str = (v, n) => String(v ?? '').trim().slice(0, n);
  const numOr = (v, d = null) => {
    if (v === '' || v === null || v === undefined) return d;
    const n = Number(v);
    return Number.isFinite(n) ? n : d;
  };
  const title = body.title !== undefined ? str(body.title, 100) : base?.title;
  if (!title) return { error: '请填写项目名称' };
  const status = body.status !== undefined ? str(body.status, 10) : (base?.status || '草稿');
  if (!DEMAND_STATUS.includes(status)) return { error: '状态不合法（草稿/已发布/已下架）' };
  const sourceType = body.sourceType !== undefined ? str(body.sourceType, 10) : (base?.source_type || '人工录入');
  if (!DEMAND_SOURCES.includes(sourceType)) return { error: '来源类型不合法（源站公告/人工录入/平台征集）' };
  const sourceUrl = body.sourceUrl !== undefined ? str(body.sourceUrl, 500) : (base?.source_url || '');
  if (sourceUrl && !/^https?:\/\//i.test(sourceUrl)) return { error: '来源链接需以 http:// 或 https:// 开头' };
  const phone = body.phone !== undefined ? str(body.phone, 30) : (base?.phone || '');
  if (phone && !/^1[3-9]\d{9}$|^0\d{2,3}-?\d{7,8}$/.test(phone)) return { error: '联系电话格式不正确' };
  const phonePublic = body.phonePublic !== undefined
    ? (body.phonePublic === true || body.phonePublic === 1 || body.phonePublic === '1' ? 1 : 0)
    : (Number(base?.phone_public) === 1 ? 1 : 0);
  return {
    row: {
      title,
      type: body.type !== undefined ? str(body.type, 20) : (base?.type || '招商'),
      industry: body.industry !== undefined ? str(body.industry, 30) : (base?.industry || ''),
      street: body.street !== undefined ? str(body.street, 20) : (base?.street || ''),
      village: body.village !== undefined ? str(body.village, 30) : (base?.village || ''),
      address: body.address !== undefined ? str(body.address, 120) : (base?.address || ''),
      area: body.area !== undefined ? numOr(body.area) : (base?.area ?? null),
      area_unit: body.areaUnit !== undefined ? str(body.areaUnit, 10) : (base?.area_unit || ''),
      price: body.price !== undefined ? numOr(body.price) : (base?.price ?? null),
      price_unit: body.priceUnit !== undefined ? str(body.priceUnit, 20) : (base?.price_unit || ''),
      term: body.term !== undefined ? str(body.term, 40) : (base?.term || ''),
      contact: body.contact !== undefined ? str(body.contact, 40) : (base?.contact || ''),
      phone,
      phone_public: phonePublic,
      detail: body.detail !== undefined ? str(body.detail, 2000) : (base?.detail || ''),
      source_type: sourceType,
      source_url: sourceUrl,
      source_note: body.sourceNote !== undefined ? str(body.sourceNote, 300) : (base?.source_note || ''),
      status
    }
  };
}

function logDemand(demandId, action, actor, detail) {
  db.prepare('INSERT INTO demand_logs(demand_id, action, actor, detail, created_at) VALUES(?,?,?,?,?)')
    .run(demandId, action, actor || '平台管理员', detail || '', new Date().toISOString());
}

const adminActor = (req, body) => {
  const raw = String(req?.headers['x-admin-actor'] || body?.actor || '平台管理员');
  try {
    return decodeURIComponent(raw).slice(0, 40);
  } catch {
    return raw.slice(0, 40);
  }
};

export const handlers = {
  'GET /api/overview': () => overview(),  'GET /api/map': (q) => mapData(q),
  'GET /api/streets': () => ({ streets: STREETS, updatedAt: getMeta('last_sync_at') }),
  'GET /api/streets/:code': (q, params) => streetDetail(params.code),
  'GET /api/industries': () => ({ industries: INDUSTRIES, scaleBands: SCALE_BANDS, types: ZCGLTYPE_NAME }),
  'GET /api/projects': (q) => {
    const page = Math.max(1, Number(q.page) || 1);
    const pageSize = Math.min(60, Math.max(1, Number(q.pageSize) || 12));
    const params = [];
    const where = whereFrom(q, params);
    const sortMap = {
      publish: 'COALESCE(p.publish_at, p.created_at) DESC',
      area: 'p.area_mu DESC',
      amount: 'COALESCE(p.amount, 0) DESC',
      price: 'COALESCE(p.price, 0) DESC'
    };
    const order = sortMap[q.sort] || sortMap.publish;
    const total = db.prepare(`SELECT COUNT(*) c FROM projects p${where}`).get(...params).c;
    const rows = db.prepare(`SELECT p.* FROM projects p${where} ORDER BY ${order} LIMIT ? OFFSET ?`)
      .all(...params, pageSize, (page - 1) * pageSize).map(projectRow);
    const facets = {
      industries: db.prepare('SELECT industry key, COUNT(*) n FROM projects GROUP BY industry').all(),
      streets: db.prepare('SELECT street_code code, street name, COUNT(*) n FROM projects GROUP BY street_code').all(),
      scales: db.prepare('SELECT scale_band key, COUNT(*) n FROM projects GROUP BY scale_band').all(),
      status: db.prepare('SELECT SUM(has_deal = 1) dealt, SUM(has_deal = 0) open, SUM(is_key = 1) key FROM projects').get()
    };
    return { total, page, pageSize, pages: Math.ceil(total / pageSize), items: rows, facets };
  },
  'GET /api/projects/:id': (q, params) => {
    const row = db.prepare('SELECT * FROM projects WHERE zcfxxid = ?').get(params.id);
    if (!row) return null;
    const detail = parseList(row.detail_json);
    const deal = db.prepare('SELECT * FROM deals WHERE project_id = ? ORDER BY deal_at DESC LIMIT 1').get(params.id);
    const similar = db.prepare(`SELECT zcfxxid, xmname, street, industry, area, area_unit, price, price_unit, status
      FROM projects WHERE street_code = ? AND industry = ? AND zcfxxid != ? LIMIT 4`).all(row.street_code, row.industry, params.id);
    return { ...projectRow(row), detail, deal: deal || null, similar };
  },
  'GET /api/deals': (q) => {
    const page = Math.max(1, Number(q.page) || 1);
    const pageSize = Math.min(60, Math.max(1, Number(q.pageSize) || 12));
    const w = [];
    const params = [];
    if (q.street) { w.push('street_code = ?'); params.push(q.street); }
    if (q.industry) { w.push('industry = ?'); params.push(q.industry); }
    if (q.premium === '1') w.push('premium > 0');
    if (q.q) { w.push('(xmname LIKE ? OR winner LIKE ?)'); params.push(`%${q.q}%`, `%${q.q}%`); }
    const where = w.length ? ` WHERE ${w.join(' AND ')}` : '';
    const total = db.prepare(`SELECT COUNT(*) c FROM deals${where}`).get(...params).c;
    const items = db.prepare(`SELECT * FROM deals${where} ORDER BY deal_at DESC LIMIT ? OFFSET ?`)
      .all(...params, pageSize, (page - 1) * pageSize);
    return { total, page, pageSize, pages: Math.ceil(total / pageSize), items };
  },
  'GET /api/demands': (q) => {
    const w = ["status = '已发布'"];
    const params = [];
    if (q.industry) { w.push('industry = ?'); params.push(q.industry); }
    if (q.street) { w.push('street = ?'); params.push(q.street); }
    if (q.type) { w.push('type = ?'); params.push(q.type); }
    if (q.sourceType) { w.push('source_type = ?'); params.push(q.sourceType); }
    if (q.q) { w.push('(title LIKE ? OR detail LIKE ? OR street LIKE ? OR village LIKE ?)'); params.push(`%${q.q}%`, `%${q.q}%`, `%${q.q}%`, `%${q.q}%`); }
    const where = ` WHERE ${w.join(' AND ')}`;
    const items = db.prepare(`SELECT * FROM demands${where} ORDER BY COALESCE(updated_at, created_at) DESC LIMIT 60`).all(...params)
      .map(demandPublic);
    return { total: items.length, items };
  },
  /** 前台“发布需求”：进入草稿，由后台核验后再发布 */
  'POST /api/demands': (q, params, body) => {
    const title = String(body.title || '').trim();
    const contact = String(body.contact || '').trim();
    const phone = String(body.phone || '').trim();
    if (title.length < 6) return { __status: 400, error: '需求标题至少 6 个字' };
    if (!/^1[3-9]\d{9}$|^0\d{2,3}-?\d{7,8}$/.test(phone)) return { __status: 400, error: '请填写有效的联系电话' };
    if (!contact) return { __status: 400, error: '请填写联系人' };
    const now = new Date().toISOString();
    const info = db.prepare(`INSERT INTO demands(title,type,industry,street,area_need,budget,contact,phone,detail,source,status,
        source_type,source_note,phone_public,created_at,updated_at,created_by,updated_by)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      title, String(body.type || '求租').slice(0, 20), String(body.industry || '').slice(0, 30),
      String(body.street || '').slice(0, 20), String(body.areaNeed || '').slice(0, 40),
      String(body.budget || '').slice(0, 40), contact.slice(0, 30), phone,
      String(body.detail || '').slice(0, 1200), '用户提交', '草稿',
      '人工录入', '用户提交，待平台核验后发布', 0, now, now, '用户提交', '用户提交'
    );
    logDemand(info.lastInsertRowid, '新增', '用户提交', `用户发布需求：${title}`);
    return { ok: true, id: info.lastInsertRowid, message: '需求已提交，平台核验后发布；工作人员将在 1 个工作日内与您联系。' };
  },

  /* ---------------- 对接申请（闭环：提交 → 持久化 → 后台处理 → 用户查询） ---------------- */

  'POST /api/inquiries': (q, params, body, req) => {
    const name = String(body.name || '').trim();
    const phone = String(body.phone || '').trim();
    const message = String(body.message || '').trim();
    if (!name) return { __status: 400, error: '请填写联系人' };
    if (name.length > 40) return { __status: 400, error: '联系人过长' };
    if (!/^1[3-9]\d{9}$|^0\d{2,3}-?\d{7,8}$/.test(phone)) return { __status: 400, error: '请填写有效的联系电话' };
    if (message.length > 800) return { __status: 400, error: '留言过长，请控制在 800 字以内' };

    const ip = String((req.headers['x-forwarded-for'] || '').split(',')[0] || req.socket?.remoteAddress || 'unknown').trim();
    if (!allowInquiry(ip)) return { __status: 429, error: '提交过于频繁，请稍后再试或直接致电 028-64572723' };

    let projectId = null;
    let xmbh = null;
    let projectName = null;
    if (body.projectId) {
      const p = db.prepare('SELECT zcfxxid, xmbh, xmname FROM projects WHERE zcfxxid = ?').get(String(body.projectId));
      if (p) {
        projectId = p.zcfxxid;
        xmbh = p.xmbh || null;
        projectName = p.xmname || null;
      }
    }
    const demandId = Number(body.demandId) || null;
    let demandTitle = null;
    if (demandId) {
      const d = db.prepare('SELECT id, title FROM demands WHERE id = ?').get(demandId);
      if (!d) return { __status: 404, error: '对接的机会已不存在' };
      demandTitle = d.title;
    }

    const code = nextInquiryCode();
    const now = new Date().toISOString();
    db.prepare(`INSERT INTO inquiries(code,project_id,xmbh,project_name,demand_id,name,phone,message,source,status,created_at,updated_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      code, projectId, xmbh, projectName || demandTitle, demandId, name, phone, message,
      String(body.source || '项目详情').slice(0, 20), '待处理', now, now
    );
    return {
      ok: true,
      code,
      status: '待处理',
      message: `对接申请已提交，受理编号 ${code}。平台将在 1 个工作日内电话联系您。`
    };
  },

  /** 用户查询：受理编号 + 手机号后四位 */
  'GET /api/inquiries/:code': (q, params) => {
    const code = String(params.code || '').trim().toUpperCase();
    const phone = String(q.phone || '').replace(/\D/g, '');
    if (phone.length < 4) return { __status: 400, error: '请输入提交时预留手机号后四位' };
    const row = db.prepare('SELECT * FROM inquiries WHERE code = ?').get(code);
    if (!row) return { __status: 404, error: '未找到该受理编号，请核对后重试' };
    if (String(row.phone).replace(/\D/g, '').slice(-4) !== phone.slice(-4)) {
      return { __status: 403, error: '手机号后四位与提交记录不一致' };
    }
    return {
      ok: true,
      item: {
        code: row.code,
        projectId: row.project_id,
        xmbh: row.xmbh,
        projectName: row.project_name,
        name: row.name,
        phone: `${String(row.phone).slice(0, 3)}****${String(row.phone).slice(-4)}`,
        message: row.message,
        source: row.source,
        status: row.status,
        adminNote: row.admin_note || '',
        createdAt: row.created_at,
        updatedAt: row.updated_at
      }
    };
  },

  'GET /api/admin/inquiries': (q, params, body, req) => {
    if (req.headers['x-admin-token'] !== config.adminToken) return { __status: 401, error: '管理令牌无效' };
    const w = [];
    const p = [];
    if (q.status) { w.push('status = ?'); p.push(q.status); }
    if (q.q) {
      w.push('(code LIKE ? OR name LIKE ? OR phone LIKE ? OR project_name LIKE ? OR message LIKE ?)');
      const like = `%${q.q}%`;
      p.push(like, like, like, like, like);
    }
    const where = w.length ? ` WHERE ${w.join(' AND ')}` : '';
    const items = db.prepare(`SELECT * FROM inquiries${where} ORDER BY created_at DESC LIMIT 200`).all(...p);
    const stats = db.prepare('SELECT status, COUNT(*) c FROM inquiries GROUP BY status').all();
    return { total: items.length, items, stats, statuses: ['待处理', '已联系', '已完成', '已关闭'] };
  },

  'POST /api/admin/inquiries/:code': (q, params, body, req) => {
    if (req.headers['x-admin-token'] !== config.adminToken) return { __status: 401, error: '管理令牌无效' };
    const code = String(params.code || '').trim().toUpperCase();
    const status = String(body.status || '').trim();
    if (!['待处理', '已联系', '已完成', '已关闭'].includes(status)) return { __status: 400, error: '状态不合法' };
    const info = db.prepare('UPDATE inquiries SET status = ?, admin_note = ?, updated_at = ? WHERE code = ?')
      .run(status, String(body.note || '').slice(0, 500), new Date().toISOString(), code);
    if (!info.changes) return { __status: 404, error: '受理编号不存在' };
    return { ok: true, code, status, message: `已更新为「${status}」` };
  },

  /** 后台查看/审核“我要发布需求”提交（原先后台无入口） */
  'GET /api/admin/demands': (q, params, body, req) => {
    if (req.headers['x-admin-token'] !== config.adminToken) return { __status: 401, error: '管理令牌无效' };
    const w = [];
    const p = [];
    if (q.status) { w.push('status = ?'); p.push(q.status); }
    if (q.sourceType) { w.push('source_type = ?'); p.push(q.sourceType); }
    if (q.q) {
      w.push('(title LIKE ? OR detail LIKE ? OR contact LIKE ? OR street LIKE ? OR village LIKE ?)');
      const like = `%${q.q}%`;
      p.push(like, like, like, like, like);
    }
    const where = w.length ? ` WHERE ${w.join(' AND ')}` : '';
    const items = db.prepare(`SELECT * FROM demands${where} ORDER BY COALESCE(updated_at, created_at) DESC LIMIT 300`).all(...p);
    const byStatus = Object.fromEntries(DEMAND_STATUS.map((s) => [s, db.prepare('SELECT COUNT(*) c FROM demands WHERE status = ?').get(s).c]));
    const bySource = Object.fromEntries(DEMAND_SOURCES.map((s) => [s, db.prepare('SELECT COUNT(*) c FROM demands WHERE source_type = ?').get(s).c]));
    return { total: items.length, items, stats: { byStatus, bySource }, statuses: DEMAND_STATUS, sources: DEMAND_SOURCES };
  },

  /** 新增：body 为单条对象，或 { items: [...] } 批量（最多 200 条） */
  'POST /api/admin/demands': (q, params, body, req) => {
    if (req.headers['x-admin-token'] !== config.adminToken) return { __status: 401, error: '管理令牌无效' };
    const batch = Array.isArray(body.items);
    const list = batch ? body.items : [body];
    if (!list.length) return { __status: 400, error: '请提供要新增的机会条目' };
    if (list.length > 200) return { __status: 400, error: '单次批量最多 200 条' };
    const actor = adminActor(req, body);
    const now = new Date().toISOString();
    const insert = db.prepare(`INSERT INTO demands(title,type,industry,street,village,address,area,area_unit,price,price_unit,term,
        contact,phone,phone_public,detail,source,status,source_type,source_url,source_note,created_at,updated_at,created_by,updated_by)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
    const items = [];
    const errors = [];
    list.forEach((raw, index) => {
      const built = buildDemand(raw || {});
      if (built.error) {
        errors.push({ index, title: String(raw?.title || ''), error: built.error });
        return;
      }
      const r = built.row;
      const info = insert.run(r.title, r.type, r.industry, r.street, r.village, r.address, r.area, r.area_unit,
        r.price, r.price_unit, r.term, r.contact, r.phone, r.phone_public, r.detail,
        r.source_type, r.status, r.source_type, r.source_url, r.source_note, now, now, actor, actor);
      logDemand(info.lastInsertRowid, '新增', actor, `新增「${r.title}」（${r.status} / ${r.source_type}）`);
      items.push({ id: Number(info.lastInsertRowid), title: r.title, status: r.status, sourceType: r.source_type });
    });
    if (!batch && errors.length) return { __status: 400, error: errors[0].error };
    return { ok: true, created: items.length, failed: errors.length, items, errors };
  },

  /** 编辑 / 发布 / 下架 / 转草稿（支持只传 status） */
  'POST /api/admin/demands/:id': (q, params, body, req) => {
    if (req.headers['x-admin-token'] !== config.adminToken) return { __status: 401, error: '管理令牌无效' };
    const id = Number(params.id);
    const old = db.prepare('SELECT * FROM demands WHERE id = ?').get(id);
    if (!old) return { __status: 404, error: '机会条目不存在' };
    const built = buildDemand(body, old);
    if (built.error) return { __status: 400, error: built.error };
    const r = built.row;
    const actor = adminActor(req, body);
    const labels = {
      title: '项目名称', type: '类型', industry: '业态', street: '街道', village: '村', address: '地址',
      area: '面积', area_unit: '面积单位', price: '价格', price_unit: '价格单位', term: '期限',
      contact: '联系人', phone: '电话', phone_public: '电话公开', detail: '简介', status: '状态',
      source_type: '来源类型', source_url: '来源链接', source_note: '来源说明'
    };
    const changed = Object.keys(labels).filter((k) => k !== 'status' && String(old[k] ?? '') !== String(r[k] ?? '')).map((k) => labels[k]);
    const action = old.status !== r.status
      ? (r.status === '已发布' ? '发布' : r.status === '已下架' ? '下架' : '转为草稿')
      : '编辑';
    db.prepare(`UPDATE demands SET title=?, type=?, industry=?, street=?, village=?, address=?, area=?, area_unit=?,
        price=?, price_unit=?, term=?, contact=?, phone=?, phone_public=?, detail=?, source=?, status=?,
        source_type=?, source_url=?, source_note=?, updated_at=?, updated_by=? WHERE id = ?`).run(
      r.title, r.type, r.industry, r.street, r.village, r.address, r.area, r.area_unit, r.price, r.price_unit,
      r.term, r.contact, r.phone, r.phone_public, r.detail, r.source_type, r.status, r.source_type, r.source_url,
      r.source_note, new Date().toISOString(), actor, id
    );
    logDemand(id, action, actor, `${action}「${r.title}」${changed.length ? `：${changed.join('、')}` : ''}${old.status !== r.status ? `（状态 ${old.status} → ${r.status}）` : ''}`);
    return { ok: true, id, status: r.status, action, changed };
  },

  'DELETE /api/admin/demands/:id': (q, params, body, req) => {
    if (req.headers['x-admin-token'] !== config.adminToken) return { __status: 401, error: '管理令牌无效' };
    const id = Number(params.id);
    const old = db.prepare('SELECT id, title, status FROM demands WHERE id = ?').get(id);
    if (!old) return { __status: 404, error: '机会条目不存在' };
    db.prepare('DELETE FROM demands WHERE id = ?').run(id);
    logDemand(id, '删除', adminActor(req, body), `删除「${old.title}」（原状态 ${old.status}）`);
    return { ok: true, id, message: '已删除' };
  },

  'GET /api/admin/demand-logs': (q, params, body, req) => {
    if (req.headers['x-admin-token'] !== config.adminToken) return { __status: 401, error: '管理令牌无效' };
    const w = [];
    const p = [];
    if (q.demandId) { w.push('l.demand_id = ?'); p.push(Number(q.demandId)); }
    const where = w.length ? ` WHERE ${w.join(' AND ')}` : '';
    const items = db.prepare(`SELECT l.*, d.title AS demand_title FROM demand_logs l
      LEFT JOIN demands d ON d.id = l.demand_id${where} ORDER BY l.id DESC LIMIT 200`).all(...p);
    return { total: items.length, items };
  },
  'GET /api/policies': (q) => {
    const rows = db.prepare('SELECT * FROM policies ORDER BY hot DESC, publish_date DESC').all().map((r) => ({
      ...r,
      industries: parseList(r.industries),
      streets: parseList(r.streets),
      points: parseList(r.points)
    }));
    const kw = (q.q || '').trim();
    const items = rows.filter((r) => {
      if (q.level && r.level !== q.level) return false;
      if (q.category && r.category !== q.category) return false;
      if (q.industry && r.industries.length && !r.industries.includes(q.industry)) return false;
      if (q.street && r.streets.length && !r.streets.includes(q.street)) return false;
      if (kw && !`${r.title}${r.summary}${r.issuer}${r.doc_no}`.includes(kw)) return false;
      return true;
    });
    const levels = [...new Set(rows.map((r) => r.level))];
    const categories = [...new Set(rows.map((r) => r.category))];
    return { total: items.length, items, levels, categories };
  },
  'GET /api/services': (q) => {
    let items = db.prepare('SELECT * FROM services ORDER BY rating DESC').all().map((r) => ({ ...r, strengths: parseList(r.strengths) }));
    if (q.category) items = items.filter((r) => r.category === q.category);
    if (q.q) items = items.filter((r) => `${r.name}${r.org}${r.intro}`.includes(q.q));
    const categories = [...new Set(db.prepare('SELECT DISTINCT category FROM services').all().map((r) => r.category))];
    return { total: items.length, items, categories };
  },
  /** 投资人库：由成交公示中的竞得主体聚合而成（真实数据，不虚构主体） */
  'GET /api/investors': (q) => {
    const rows = db.prepare(`SELECT winner, COUNT(*) deals, SUM(deal_amount) amount,
        MIN(deal_at) first_deal, MAX(deal_at) last_deal,
        GROUP_CONCAT(DISTINCT industry) industries, GROUP_CONCAT(DISTINCT street) streets,
        GROUP_CONCAT(DISTINCT owner_name) owners
      FROM deals WHERE winner IS NOT NULL AND winner != '' GROUP BY winner ORDER BY amount DESC`).all();
    const dealRows = db.prepare(`SELECT d.id, d.project_id, d.xmbh, d.xmname, d.deal_amount, d.deal_price, d.price_unit,
        d.premium, d.winner, d.owner_name, d.deal_at, p.source_url
      FROM deals d LEFT JOIN projects p ON p.zcfxxid = d.project_id
      WHERE d.winner IS NOT NULL AND d.winner != '' ORDER BY d.deal_at DESC`).all();
    const dealMap = new Map();
    for (const d of dealRows) {
      if (!dealMap.has(d.winner)) dealMap.set(d.winner, []);
      dealMap.get(d.winner).push({
        projectId: d.project_id,
        xmbh: d.xmbh,
        xmname: d.xmname,
        amount: round(d.deal_amount, 0),
        dealPrice: d.deal_price,
        priceUnit: d.price_unit,
        premium: d.premium,
        owner: d.owner_name,
        dealAt: (d.deal_at || '').slice(0, 10),
        sourceUrl: d.source_url || ''
      });
    }
    const typeOf = (name) => {
      if (/合作社|股份经济|经济联合/.test(name)) return '集体经济组织';
      if (/公司|集团|企业|农场|厂|中心|研究院|学院/.test(name)) return '企业/经营主体';
      if (/^[\u4e00-\u9fa5·]{2,6}$/.test(name)) return '个人';
      return '其他';
    };
    const list = rows.map((r) => {
      const industries = String(r.industries || '').split(',');
      const scaleKey = r.amount >= 2_000_000 ? 's5' : r.amount >= 500_000 ? 's4' : r.amount >= 200_000 ? 's3' : r.amount >= 50_000 ? 's2' : 's1';
      return {
        name: r.winner,
        type: typeOf(r.winner),
        deals: r.deals,
        amount: round(r.amount, 0),
        industries,
        streets: String(r.streets || '').split(',').filter(Boolean),
        owners: String(r.owners || '').split(',').filter(Boolean),
        scale: SCALE_BANDS.find((b) => b.key === scaleKey)?.name || '—',
        scaleKey,
        firstDeal: (r.first_deal || '').slice(0, 10),
        lastDeal: (r.last_deal || '').slice(0, 10),
        dealList: dealMap.get(r.winner) || []
      };
    });
    let items = list;
    if (q.industry) items = items.filter((r) => r.industries.includes(q.industry));
    if (q.scale) items = items.filter((r) => r.scaleKey === q.scale);
    if (q.q) items = items.filter((r) => `${r.name}${r.streets.join('')}${r.owners.join('')}`.includes(q.q));
    return {
      total: items.length,
      items: items.slice(0, 100),
      all: list.length,
      totalDeals: list.reduce((a, x) => a + x.deals, 0),
      scales: SCALE_BANDS.map((b) => b.name),
      updatedAt: getMeta('last_sync_at')
    };
  },
  'GET /api/ledger': () => ledger(),
  'GET /api/status': () => statusPayload(),
  'GET /api/search': (q) => {
    const kw = (q.q || '').trim();
    if (!kw) return { projects: [], policies: [], demands: [] };
    const like = `%${kw}%`;
    const indKey = INDUSTRIES.find((i) => i.name === kw || (kw.length >= 2 && i.name.includes(kw)))?.key;
    return {
      projects: db.prepare(`SELECT zcfxxid id, xmname title, street, industry, status FROM projects
        WHERE xmname LIKE ? OR address LIKE ? OR owner_name LIKE ?${indKey ? ' OR industry = ?' : ''} LIMIT 6`)
        .all(...(indKey ? [like, like, like, indKey] : [like, like, like])),
      policies: db.prepare('SELECT id, title, level FROM policies WHERE title LIKE ? OR summary LIKE ? LIMIT 5').all(like, like),
      demands: db.prepare("SELECT id, title, type FROM demands WHERE title LIKE ? AND NOT (source = '用户提交' AND status IN ('待审核', '已驳回')) LIMIT 4").all(like)
    };
  },
  'POST /api/admin/sync': (q, params, body, req) => {
    const token = req.headers['x-admin-token'];
    if (token !== config.adminToken) return { __status: 401, error: '管理令牌无效' };
    runSync({ triggerBy: 'manual' }).catch((e) => console.error('手动同步失败', e));
    return { ok: true, message: '已触发同步，可在下方同步记录中查看进度' };
  }
};

export function dispatch(method, pathname, query, body, req) {
  const key = `${method} ${pathname}`;
  if (handlers[key]) return { handler: handlers[key], params: {} };
  for (const k of Object.keys(handlers)) {
    const [m, p] = k.split(' ');
    if (m !== method || !p.includes(':')) continue;
    const segs = p.split('/');
    const parts = pathname.split('/');
    if (segs.length !== parts.length) continue;
    const params = {};
    let ok = true;
    for (let i = 0; i < segs.length; i++) {
      if (segs[i].startsWith(':')) params[segs[i].slice(1)] = decodeURIComponent(parts[i]);
      else if (segs[i] !== parts[i]) { ok = false; break; }
    }
    if (ok) return { handler: handlers[k], params };
  }
  return null;
}

export { lastSync };
