import crypto from 'node:crypto';
import config from './config.js';
import db, { recordSync, setMeta, getMeta } from './db.js';
import { requestJson, requestBuffer } from './http.js';
import { STREET_BY_NAME, scaleBand } from './geo.js';
import { normalizeProject, normalizeDeal, statusOf } from './normalize.js';

const P2 = config.portal2;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const MU_TO_SQM = 666.6667;
const MERGED_FLAG = 'merged-v1';

/* 旧系统（成都农交所）仅用于首次历史合并，之后不再轮询 */
const LEGACY = {
  apiBase: 'https://cq.cdaee.com:2002',
  listPath: '/api/CqjyCqzcgl/selectZcfxxAndZcxxExtByZcgltypeToPage',
  dealPath: '/api/MHJjdt/gsgg/selectCjgsList',
  imageBase: 'https://cq.cdaee.com:2002/upload',
  xzcode: '510190',
  companyId: 6
};
const LEGACY_HEADERS = {
  'Content-Type': 'application/json;charset=UTF-8',
  operation: 'portal',
  company: '1',
  Accept: 'application/json, text/plain, */*'
};

/* ---------------- 新平台检索接口 ---------------- */

/** 按分类号分页拉取（新平台全文检索接口） */
export async function fetchPortal2Category(category) {
  const condition = [{
    fieldName: 'categorynum', equal: category, notEqual: null,
    equalList: null, notEqualList: null, isLike: true, likeType: 2
  }];
  const all = [];
  let offset = 0;
  let total = Infinity;
  for (let page = 0; page < P2.maxPages && all.length < total; page++) {
    const json = await requestJson(P2.search, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json;charset=UTF-8',
        Referer: `${P2.site}${P2.base}/jyxx/018003/resource_assets.html`
      },
      body: JSON.stringify({
        token: '', pn: offset, rn: P2.pageSize, sdt: '', edt: '', wd: '', inc_wd: '', exc_wd: '',
        fields: '', cnum: P2.cnum, sort: '{"webdate":"0","id":"0"}', ssort: '', cl: 5000,
        terminal: '', condition, time: null, highlights: '', statistics: null,
        unionCondition: null, accuracy: '', noParticiple: '1', searchRange: null, noWd: true
      }),
      timeout: P2.timeoutMs
    });
    const res = json?.result || {};
    const rows = Array.isArray(res.records) ? res.records : [];
    total = Number(res.totalcount || 0) || rows.length;
    all.push(...rows);
    if (rows.length < P2.pageSize) break;
    offset += P2.pageSize;
  }
  return all;
}

const dedupeByXmbh = (rows) => {
  const seen = new Set();
  return rows.filter((r) => {
    const key = String(r.xmbh || r.id || '');
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
};

/** 挂牌公告（项目主表） */
export async function fetchPortal2Projects() {
  return dedupeByXmbh(await fetchPortal2Category(P2.category));
}

/** 成交公告 + 成交公示：同一项目编号优先取“成交公告”（字段更全） */
export async function fetchPortal2Deals() {
  const [notices, notices2] = await Promise.all([
    fetchPortal2Category(P2.dealCategory),
    fetchPortal2Category(P2.dealNoticeCategory)
  ]);
  return dedupeByXmbh([...notices, ...notices2]);
}

/* ---------------- 归一化 ---------------- */

const toIso = (s) => {
  if (!s) return null;
  const d = new Date(String(s).replace(' ', 'T') + '+08:00');
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
};

const textOf = (s) => String(s || '')
  .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();

/** 从地址/项目名解析街道（源站地址常见空格或斜杠分隔，且末段可能是村/社区） */
function resolveStreet(addr, name) {
  const a = String(addr || '');
  const n = String(name || '');
  const text = `${a} ${n}`;
  for (const [k, v] of STREET_BY_NAME) if (text.includes(`${k}街道`)) return v;
  for (const [k, v] of STREET_BY_NAME) if (a.includes(k)) return v;
  for (const [k, v] of STREET_BY_NAME) if (n.includes(k)) return v;
  return null;
}

/** 修复历史行街道归属（早期按“/”切分地址，导致“万安街道 双泉村”整体落入 unknown） */
export function repairStreetCodes() {
  const rows = db.prepare(`SELECT zcfxxid, address, xmname FROM projects
    WHERE street_code = 'unknown' OR street_code IS NULL OR street IS NULL`).all();
  const upd = db.prepare('UPDATE projects SET street_code = ?, street = ?, zone = ? WHERE zcfxxid = ?');
  let fixed = 0;
  for (const r of rows) {
    const s = resolveStreet(r.address, r.xmname);
    if (s) { upd.run(s.code, s.name, s.zone || '', r.zcfxxid); fixed++; }
  }
  /* 成交记录跟随项目归属，保证地图与台账口径一致 */
  db.prepare(`UPDATE deals SET street_code = (SELECT p.street_code FROM projects p WHERE p.zcfxxid = deals.project_id),
      street = (SELECT p.street FROM projects p WHERE p.zcfxxid = deals.project_id)
    WHERE project_id IS NOT NULL AND EXISTS (SELECT 1 FROM projects p WHERE p.zcfxxid = deals.project_id)`).run();
  return fixed;
}

/** 公告行 → 项目行 */
export function normalizeAnnouncement(rec) {
  const title = textOf(rec.title || rec.customtitle);
  const xmname = title
    .replace(/[（(]第[一二三四五六七八九十]+次[）)]/g, '')
    .replace(/(流转|招租|交易|出租)?公告(变更)?$/, '')
    .trim();
  const addr = String(rec.xmdz || '');
  const street = resolveStreet(addr, xmname) || { code: 'unknown', name: '未归属街道', zone: '' };
  const vm = `${xmname}${addr}`.match(/([\u4e00-\u9fa5]{2,8}?(?:村|社区))/);

  const bdlx = String(rec.bdlx || '');
  const rawArea = Number(rec.tdmj || rec.syzbmj || 0) || 0;
  const SQM_RE = /㎡|平方米|平米|房屋|商铺|铺面|门面|中心|广场|停车场|厂房|厂|库房|仓库|办公楼|市场|用房|公寓|小区|公司/;
  const looksSqm = /㎡|平方米|平米/.test(xmname)
    || (/^zczy002/.test(bdlx) && !/亩/.test(xmname))
    || (!/^zczy003/.test(bdlx) && SQM_RE.test(xmname));
  const areaUnit = looksSqm ? '㎡' : '亩';
  const areaMu = !rawArea ? 0
    : looksSqm ? +(rawArea / MU_TO_SQM).toFixed(2)
      : rawArea > 100000 ? 0
        : rawArea;

  const price = Number(rec.gpjg || 0) || null;
  const dw = textOf(rec.gpjgdw);
  let priceUnit = dw || '按源站口径';
  let annual = null;
  let amount = price;
  if (/%/.test(dw)) {
    priceUnit = '投资回报率（%）';
    annual = null;
    amount = null;
  } else if (/亩/.test(dw) && /年/.test(dw)) {
    annual = price && areaMu ? +(price * areaMu).toFixed(2) : null;
    amount = annual;
  } else if (/年/.test(dw)) {
    annual = price;
    amount = price;
  } else if (/月/.test(dw)) {
    annual = price ? +(price * 12).toFixed(2) : null;
    amount = annual;
  }
  const band = scaleBand(amount || 0);

  const zcgltype = /^zczy003/.test(bdlx) ? '1' : /^zczy004/.test(bdlx) ? '2' : /^zczy002/.test(bdlx) ? '3' : '9';
  const years = Number(rec.zcqx || 0) || 0;
  const months = Number(rec.zcqxmonth || 0) || 0;
  const termYears = years || months ? Math.max(1, Math.round(years + months / 12)) : null;

  const bidEnd = Date.parse(rec.bidendtime) || NaN;
  const applyEnd = Date.parse(rec.bmenddate) || NaN;
  const state = String(rec.projectstate || '');
  const now = Date.now();
  let status = '挂牌中';
  if (state === 'ycj') status = '已成交';
  else if (state === 'zz' || /终止公告/.test(title)) status = '已终止';
  else if (Number.isFinite(bidEnd) && now > bidEnd) status = '已结束';
  else if (Number.isFinite(applyEnd) && now <= applyEnd) status = '报名中';

  const summary = textOf(rec.content).slice(0, 320);
  const owner = (summary.match(/(?:流出方|转让方|出租方|委托方)[：:]\s*([\u4e00-\u9fa5A-Za-z0-9（）()·]{4,40})/) || [])[1] || '';
  const image = rec.listimg ? `${P2.site}${rec.listimg.startsWith('/') ? '' : '/'}${rec.listimg}` : null;

  return {
    zcfxxid: `tfxq-${rec.xmbh}`,
    xmbh: String(rec.xmbh || ''),
    xmname,
    street_code: street.code,
    street: street.name,
    zone: street.zone || '',
    village: vm ? vm[1] : '',
    zcgltype,
    zctype: textOf(rec.zrtype),
    industry: /^zczy003/.test(bdlx) ? 'facility_agri' : /^zczy002/.test(bdlx) ? 'commerce' : 'eco',
    scale_band: band.key,
    area: rawArea,
    area_unit: areaUnit,
    area_mu: areaMu,
    term_years: termYears,
    price,
    price_unit: priceUnit,
    annual_amount: annual,
    amount,
    owner_name: owner,
    owner_type: /股份经济合作|经济合作社|集体经济组织/.test(owner) ? '集体经济组织' : owner ? '经营主体' : '其他',
    address: addr.replace(/\//g, ' ').trim(),
    status,
    publish_at: toIso(rec.webdate),
    apply_start: toIso(rec.bmstartdate),
    apply_end: toIso(rec.bmenddate),
    bid_start: toIso(rec.bidstarttime),
    bid_end: toIso(rec.bidendtime),
    images: JSON.stringify(image ? [image] : []),
    image_count: image ? 1 : 0,
    is_key: 0,
    summary,
    source_url: rec.linkurl ? `${P2.site}${rec.linkurl.startsWith('/') ? '' : '/'}${rec.linkurl}` : null,
    updated_at: new Date().toISOString()
  };
}

/** 成交公告详情页：从表格行里读取受让方/转让方/价格/成交时间 */
function parseDealHtml(html) {
  const cell = (x) => String(x)
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
  const rows = [...String(html).matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)]
    .map((m) => [...m[1].matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi)].map((x) => cell(x[1])));
  const map = {};
  for (const cells of rows) {
    if (cells.length < 2 || !cells[0]) continue;
    const key = cells[0].replace(/[：:]$/, '');
    if (!map[key]) map[key] = cells[1];
  }
  const text = cell(html);
  const fromText = (re) => {
    const m = text.match(re);
    return m ? m[1].trim() : '';
  };
  const winner = map['受让方'] || map['竞得人'] || map['成交方'] || map['受让方名称']
    || fromText(/受让方(?:名称)?[：:]?\s*([\u4e00-\u9fa5A-Za-z0-9（）()·\-]{2,50}?)\s*(?=转出|成交|交易|项目|公示|备注|附件|咨询|电话|$)/);
  const owner = map['转让方'] || map['流出方'] || map['委托方']
    || fromText(/转让方(?:名称)?[：:]?\s*([\u4e00-\u9fa5A-Za-z0-9（）()·\-]{2,60}?)\s*(?=受让方|转出|成交|交易|项目|公示|备注|附件|$)/);
  const num = (v) => {
    const m = String(v || '').replace(/,/g, '').match(/([0-9]+(?:\.[0-9]+)?)/);
    return m ? Number(m[1]) : null;
  };
  const dealAtRaw = map['成交时间'] || fromText(/成交时间\s*([0-9]{4}-[0-9]{2}-[0-9]{2}(?:\s+[0-9:]{5,8})?)/);
  const dealAt = dealAtRaw && /\d{4}-\d{2}-\d{2}/.test(dealAtRaw)
    ? new Date(dealAtRaw.replace(' ', 'T') + '+08:00').toISOString()
    : null;
  return {
    winner: winner || '',
    owner: owner || '',
    listPrice: num(map['项目底价'] || map['成交项目底价'] || map['挂牌价格']),
    dealPrice: num(map['成交单价'] || map['成交价格']),
    dealAt
  };
}

/** 抓取成交公告详情页（跟随一次 301/302） */
async function fetchDealDetail(url) {
  try {
    const get = (u) => requestBuffer(u, {
      timeout: P2.timeoutMs,
      maxBytes: 4_000_000,
      headers: { 'User-Agent': 'Mozilla/5.0 RongPlatform' }
    });
    let { status, headers, body } = await get(url);
    if (status >= 300 && status < 400 && headers?.location) {
      const next = new URL(headers.location, url).href;
      ({ status, body } = await get(next));
    }
    if (status >= 400) return null;
    const html = body.toString('utf8');
    if (!/受让方|竞得人|成交/.test(html)) return null;
    return parseDealHtml(html);
  } catch (err) {
    console.warn(`[成交] 详情解析失败 ${url}: ${err.message}`);
    return null;
  }
}

/** 成交公告/公示 → 成交明细行 */
export function normalizePortal2Deal(rec, projectId) {
  const base = normalizeAnnouncement(rec);
  const text = textOf(rec.content);
  const grab = (re) => {
    const m = text.match(re);
    return m ? m[1].trim() : '';
  };
  const winner = grab(/受让方(?:名称)?[：:]?\s*([\u4e00-\u9fa5A-Za-z0-9（）()·]{2,40}?)\s*(?=转出|成交|交易|项目名称|项目编号|咨询|$)/);
  const owner = grab(/转让方(?:名称)?[：:]?\s*([\u4e00-\u9fa5A-Za-z0-9（）()·]{2,50}?)\s*(?=受让方|转出|成交|项目|交易|$)/)
    || base.owner_name;
  const listPrice = Number(grab(/(?:成交)?项目底价\s*([0-9.]+)/)) || Number(rec.gpjg || 0) || null;
  const dealPrice = Number(grab(/成交单价\s*([0-9.]+)/))
    || Number(grab(/成交价格?[：:]?\s*([0-9.]+)/)) || listPrice;
  const dealAtRaw = grab(/成交时间\s*([0-9]{4}-[0-9]{2}-[0-9]{2}(?:\s+[0-9:]{5,8})?)/);
  const dealAt = dealAtRaw
    ? new Date(dealAtRaw.replace(' ', 'T') + '+08:00').toISOString()
    : base.publish_at;
  const unit = base.price_unit;
  const premiumEligible = /元\/年|元\/亩\/年|元\/月/.test(unit);
  const premium = premiumEligible && listPrice > 0 && dealPrice > 0
    ? +(((dealPrice - listPrice) / listPrice) * 100).toFixed(2)
    : null;
  const scale = unit === '元/亩/年' ? (base.area_mu || 1) : /元\/月/.test(unit) ? 12 : 1;

  return {
    id: `tfxq-${rec.xmbh}`,
    project_id: projectId,
    xmbh: String(rec.xmbh || ''),
    xmname: base.xmname,
    street_code: base.street_code,
    street: base.street,
    zcgltype: base.zcgltype,
    industry: base.industry,
    area_mu: base.area_mu,
    price_unit: unit,
    list_price: listPrice || null,
    deal_price: dealPrice || null,
    deal_amount: dealPrice ? +(dealPrice * scale).toFixed(2) : null,
    list_amount: listPrice ? +(listPrice * scale).toFixed(2) : null,
    premium,
    winner,
    owner_name: owner,
    deal_at: dealAt,
    updated_at: new Date().toISOString()
  };
}

/* ---------------- 入库 ---------------- */

const projectHash = (r) => crypto.createHash('sha1').update(JSON.stringify([
  r.xmname, r.street, r.status, r.price, r.price_unit, r.area, r.area_mu, r.term_years,
  r.publish_at, r.apply_start, r.apply_end, r.bid_start, r.bid_end, r.images, r.source_url, r.summary
])).digest('hex');

const dealHash = (d) => crypto.createHash('sha1').update(JSON.stringify([
  d.xmname, d.list_price, d.deal_price, d.deal_amount, d.premium, d.winner, d.deal_at, d.price_unit
])).digest('hex');

const upsertProject = db.prepare(`
INSERT INTO projects (zcfxxid, xmbh, xmname, street_code, street, zone, village, zcgltype, zctype, industry,
  scale_band, area, area_unit, area_mu, term_years, price, price_unit, annual_amount, amount, owner_name, owner_type,
  address, status, publish_at, apply_start, apply_end, bid_start, bid_end, images, image_count, is_key, source_url,
  summary, sync_hash, created_at, updated_at)
VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
ON CONFLICT(zcfxxid) DO UPDATE SET
  xmbh=excluded.xmbh, xmname=excluded.xmname, street_code=excluded.street_code, street=excluded.street,
  zone=excluded.zone, village=excluded.village, zcgltype=excluded.zcgltype, zctype=excluded.zctype,
  industry=excluded.industry, scale_band=excluded.scale_band, area=excluded.area, area_unit=excluded.area_unit,
  area_mu=excluded.area_mu, term_years=excluded.term_years, price=excluded.price, price_unit=excluded.price_unit,
  annual_amount=excluded.annual_amount, amount=excluded.amount, owner_name=excluded.owner_name,
  owner_type=excluded.owner_type, address=excluded.address, status=excluded.status, publish_at=excluded.publish_at,
  apply_start=excluded.apply_start, apply_end=excluded.apply_end, bid_start=excluded.bid_start, bid_end=excluded.bid_end,
  images=excluded.images, image_count=excluded.image_count, is_key=excluded.is_key,
  source_url=COALESCE(excluded.source_url, projects.source_url),
  summary=COALESCE(NULLIF(excluded.summary, ''), projects.summary),
  sync_hash=excluded.sync_hash, updated_at=excluded.updated_at
`);

const upsertDeal = db.prepare(`
INSERT INTO deals (id, project_id, xmbh, xmname, street_code, street, zcgltype, industry, area_mu, price_unit,
  list_price, deal_price, deal_amount, list_amount, premium, winner, owner_name, deal_at, sync_hash, created_at, updated_at)
VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
ON CONFLICT(id) DO UPDATE SET
  project_id=excluded.project_id, xmname=excluded.xmname, street_code=excluded.street_code, street=excluded.street,
  industry=excluded.industry, area_mu=excluded.area_mu, price_unit=excluded.price_unit,
  list_price=excluded.list_price, deal_price=excluded.deal_price, deal_amount=excluded.deal_amount,
  list_amount=excluded.list_amount, premium=excluded.premium, winner=excluded.winner,
  owner_name=excluded.owner_name, deal_at=excluded.deal_at, sync_hash=excluded.sync_hash, updated_at=excluded.updated_at
`);

/* ---------------- 旧系统历史合并（仅一次） ---------------- */

function legacyEnvelope(json) {
  const cand = json?.msg && typeof json.msg === 'object' && (Array.isArray(json.msg.data) || json.msg.totalCount !== undefined)
    ? json.msg
    : json;
  return { total: Number(cand?.totalCount ?? 0), rows: Array.isArray(cand?.data) ? cand.data : [] };
}

async function legacyPost(pathname, body) {
  return requestJson(`${LEGACY.apiBase}${pathname}`, {
    method: 'POST', headers: LEGACY_HEADERS, body: JSON.stringify(body), timeout: P2.timeoutMs
  });
}

async function fetchLegacyProjects() {
  const all = [];
  let pageNo = 1;
  let total = Infinity;
  while (all.length < total && pageNo <= 20) {
    const json = await legacyPost(LEGACY.listPath, {
      pageSize: 200, pageNo, zcgltype: 0, xzcode: LEGACY.xzcode,
      zt: '5', sffb: '1', mh: '1', fbsjstring: '1', mj: ''
    });
    const { total: t, rows } = legacyEnvelope(json);
    total = t || rows.length;
    all.push(...rows);
    if (!rows.length || rows.length < 200) break;
    pageNo += 1;
  }
  const seen = new Set();
  return all.filter((r) => {
    const id = String(r.zcfxxid);
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}

async function fetchLegacyDeals() {
  const all = [];
  let pageNo = 1;
  let total = Infinity;
  while (all.length < total && pageNo <= 20) {
    const json = await legacyPost(LEGACY.dealPath, {
      pageNo, pageSize: 100, companyId: LEGACY.companyId, xzcode: LEGACY.xzcode
    });
    const { total: t, rows } = legacyEnvelope(json);
    total = t || rows.length;
    all.push(...rows);
    if (!rows.length || rows.length < 100) break;
    pageNo += 1;
  }
  const seen = new Set();
  return all.filter((r) => {
    const id = `${r.cqjyZcfxxId}_${r.xmbh}`;
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}

/** 把旧系统历史项目/成交并入库（不删除任何已有数据） */
export async function mergeLegacyHistory({ onLog = () => {} } = {}) {
  const startedAt = new Date().toISOString();
  const cfg = { source: { imageBase: LEGACY.imageBase } };

  onLog('拉取旧系统历史挂牌项目…');
  const rawProjects = await fetchLegacyProjects();
  onLog(`旧系统历史项目 ${rawProjects.length} 条`);

  let rawDeals = [];
  try {
    onLog('拉取旧系统历史成交…');
    rawDeals = await fetchLegacyDeals();
  } catch (err) {
    console.warn('[合并] 旧系统成交抓取失败', err.message);
  }

  const dealProjectIds = new Set(
    db.prepare('SELECT project_id FROM deals WHERE project_id IS NOT NULL').all().map((r) => String(r.project_id))
  );
  const dealIds = new Set(db.prepare('SELECT id FROM deals').all().map((r) => r.id));
  const existing = new Map(
    db.prepare('SELECT zcfxxid, sync_hash FROM projects').all().map((r) => [r.zcfxxid, r.sync_hash])
  );
  let newProjects = 0;
  let newDeals = 0;

  for (const raw of rawDeals) {
    const d = normalizeDeal(raw);
    if (dealIds.has(d.id)) continue;
    if (d.project_id && dealProjectIds.has(String(d.project_id))) continue;
    upsertDeal.run(d.id, d.project_id, d.xmbh, d.xmname, d.street_code, d.street, d.zcgltype, d.industry,
      d.area_mu, d.price_unit, d.list_price, d.deal_price, d.deal_amount, d.list_amount, d.premium,
      d.winner, d.owner_name, d.deal_at, null, startedAt, d.updated_at);
    dealIds.add(d.id);
    if (d.project_id) dealProjectIds.add(String(d.project_id));
    newDeals += 1;
  }

  for (const raw of rawProjects) {
    const row = normalizeProject(raw, cfg);
    const hash = projectHash(row);
    if (!existing.has(row.zcfxxid)) newProjects += 1;
    upsertProject.run(
      row.zcfxxid, row.xmbh, row.xmname, row.street_code, row.street, row.zone, row.village, row.zcgltype,
      row.zctype, row.industry, row.scale_band, row.area, row.area_unit, row.area_mu, row.term_years,
      row.price, row.price_unit, row.annual_amount, row.amount, row.owner_name, row.owner_type, row.address,
      statusOf(raw, dealProjectIds.has(String(row.zcfxxid))), row.publish_at, row.apply_start, row.apply_end,
      row.bid_start, row.bid_end, row.images, row.image_count, row.is_key, null, '', hash, startedAt, row.updated_at
    );
  }

  return { projects: rawProjects.length, deals: rawDeals.length, newProjects, newDeals };
}

/* ---------------- 同步 ---------------- */

async function withRetry(label, fn, onLog) {
  let lastErr;
  for (let i = 1; i <= P2.retries; i++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      const wait = 800 * 2 ** (i - 1);
      onLog?.(`${label} 第 ${i} 次失败：${err.message}，${wait}ms 后重试`);
      await sleep(wait);
    }
  }
  throw lastErr;
}

/**
 * 近实时同步
 * - 首次运行先把旧系统历史项目/成交合并入库（仅一次），之后不再请求旧系统
 * - 日常仅从新平台增量更新项目、状态、价格、报名/竞价时间与 source_url
 * - 历史行保留：新平台已下架的老项目不会被删除
 */
export async function runSync({ triggerBy = 'poll', onLog = () => {}, force = false } = {}) {
  const startedAt = new Date().toISOString();
  const t0 = Date.now();
  const stats = {
    status: 'ok', message: '', projects: 0, newProjects: 0, updated: 0, removed: 0,
    deals: 0, newDeals: 0, removedDeals: 0, skippedDeals: 0, changed: 0
  };

  try {
    onLog('拉取新平台挂牌公告…');
    const rawProjects = await withRetry('挂牌公告', () => fetchPortal2Projects(), onLog);
    const rows = rawProjects.map(normalizeAnnouncement);

    if (getMeta('data_source') !== MERGED_FLAG) {
      const legacy = await withRetry('旧系统历史合并', () => mergeLegacyHistory({ onLog }), onLog);
      setMeta('data_source', MERGED_FLAG);
      setMeta('legacy_merged_at', new Date().toISOString());
      onLog(`旧系统历史合并完成：项目 ${legacy.projects} 条、成交 ${legacy.deals} 条（此后不再轮询旧系统）`);
    }

    const idByXmbh = new Map(
      db.prepare("SELECT xmbh, zcfxxid FROM projects WHERE xmbh IS NOT NULL AND xmbh <> ''").all()
        .map((r) => [String(r.xmbh), r.zcfxxid])
    );
    const existing = new Map(
      db.prepare('SELECT zcfxxid, sync_hash FROM projects').all().map((r) => [r.zcfxxid, r.sync_hash])
    );
    for (const r of rows) {
      r.zcfxxid = idByXmbh.get(r.xmbh) || r.zcfxxid;
      const hash = projectHash(r);
      const prev = existing.get(r.zcfxxid);
      if (!existing.has(r.zcfxxid)) {
        stats.newProjects += 1;
        upsertProject.run(
          r.zcfxxid, r.xmbh, r.xmname, r.street_code, r.street, r.zone, r.village, r.zcgltype, r.zctype,
          r.industry, r.scale_band, r.area, r.area_unit, r.area_mu, r.term_years, r.price, r.price_unit,
          r.annual_amount, r.amount, r.owner_name, r.owner_type, r.address, r.status, r.publish_at,
          r.apply_start, r.apply_end, r.bid_start, r.bid_end, r.images, r.image_count, r.is_key,
          r.source_url, r.summary, hash, startedAt, r.updated_at
        );
      } else if (prev !== hash) {
        stats.updated += 1;
        upsertProject.run(
          r.zcfxxid, r.xmbh, r.xmname, r.street_code, r.street, r.zone, r.village, r.zcgltype, r.zctype,
          r.industry, r.scale_band, r.area, r.area_unit, r.area_mu, r.term_years, r.price, r.price_unit,
          r.annual_amount, r.amount, r.owner_name, r.owner_type, r.address, r.status, r.publish_at,
          r.apply_start, r.apply_end, r.bid_start, r.bid_end, r.images, r.image_count, r.is_key,
          r.source_url, r.summary, hash, r.updated_at
        );
      }
    }
    /* 旧系统历史项目保留在库中，不因新平台缺失而删除 */
    stats.projects = db.prepare('SELECT COUNT(*) c FROM projects').get().c;

    onLog('拉取新平台成交公告…');
    const rawDeals = await withRetry('成交公告', () => fetchPortal2Deals(), onLog);
    const projByXmbh = new Map(
      db.prepare("SELECT xmbh, zcfxxid FROM projects WHERE xmbh IS NOT NULL AND xmbh <> ''").all()
        .map((r) => [String(r.xmbh), r.zcfxxid])
    );
    const existingDeals = new Map(
      db.prepare('SELECT id, sync_hash FROM deals').all().map((r) => [r.id, r.sync_hash])
    );
    const dealtProjects = new Set(
      db.prepare('SELECT project_id FROM deals WHERE project_id IS NOT NULL').all().map((r) => String(r.project_id))
    );
    let detailFetched = 0;
    for (const rec of rawDeals) {
      const pid = projByXmbh.get(String(rec.xmbh || ''));
      if (!pid) { stats.skippedDeals += 1; continue; }
      const d = normalizePortal2Deal(rec, pid);
      /* 检索快照可能截断正文：缺受让方时回源成交公告详情页补全（每次最多 12 条） */
      if ((!d.winner || !d.owner_name) && rec.linkurl && detailFetched < 12) {
        detailFetched += 1;
        const info = await fetchDealDetail(`${P2.site}${rec.linkurl.startsWith('/') ? '' : '/'}${rec.linkurl}`);
        if (info) {
          d.winner = d.winner || info.winner;
          d.owner_name = d.owner_name || info.owner;
          if (!d.deal_at && info.dealAt) d.deal_at = info.dealAt;
          if (!d.list_price && info.listPrice) d.list_price = info.listPrice;
          if (!d.deal_price && info.dealPrice) d.deal_price = info.dealPrice;
        }
      }
      const hash = dealHash(d);
      const prev = existingDeals.get(d.id);
      const isNewDeal = !existingDeals.has(d.id);
      /* 旧系统已有成交记录的项目不重复计数 */
      if (isNewDeal && dealtProjects.has(String(pid))) { stats.skippedDeals += 1; continue; }
      if (isNewDeal) stats.newDeals += 1;
      else if (prev === hash) { dealtProjects.add(String(pid)); continue; }
      else stats.changed += 1;
      upsertDeal.run(d.id, d.project_id, d.xmbh, d.xmname, d.street_code, d.street, d.zcgltype, d.industry,
        d.area_mu, d.price_unit, d.list_price, d.deal_price, d.deal_amount, d.list_amount, d.premium,
        d.winner, d.owner_name, d.deal_at, hash, startedAt, d.updated_at);
      dealtProjects.add(String(pid));
    }
    /* 历史成交保留，不因新平台缺失而删除 */
    stats.deals = db.prepare('SELECT COUNT(*) c FROM deals').get().c;

    db.exec('UPDATE projects SET has_deal = 0');
    db.exec('UPDATE projects SET has_deal = 1 WHERE zcfxxid IN (SELECT project_id FROM deals)');
    db.exec("UPDATE projects SET status = '已成交' WHERE has_deal = 1 AND status <> '已成交'");

    const maxPublish = db.prepare('SELECT MAX(publish_at) m FROM projects').get()?.m || null;
    const maxDeal = db.prepare('SELECT MAX(deal_at) m FROM deals').get()?.m || null;
    const now = new Date().toISOString();
    setMeta('last_sync_at', now);
    setMeta('last_sync_status', 'ok');
    setMeta('last_sync_error', '');
    setMeta('data_cutoff_publish', maxPublish);
    setMeta('data_cutoff_deal', maxDeal);
    setMeta('source_total_projects', String(stats.projects));
    setMeta('data_version', `${Date.parse(now)}`);

    const dirty = stats.newProjects + stats.updated + stats.removed + stats.newDeals + stats.removedDeals + stats.changed;
    const message = `项目 ${stats.projects} 宗（新增 ${stats.newProjects}、更新 ${stats.updated}、移除 ${stats.removed}）；成交 ${stats.deals} 宗`;
    if (dirty || force) {
      recordSync({
        started_at: startedAt, finished_at: now, status: 'ok', trigger_by: triggerBy,
        projects_seen: stats.projects, projects_new: stats.newProjects, projects_updated: stats.updated,
        deals_seen: stats.deals, deals_new: stats.newDeals,
        details_ok: 0, details_fail: stats.skippedDeals, duration_ms: Date.now() - t0, message
      });
    }
    if (dirty) onLog(`有更新：${message}`);
    return { ok: true, ...stats, message };
  } catch (err) {
    const now = new Date().toISOString();
    setMeta('last_sync_status', 'failed');
    setMeta('last_sync_error', `${now} ${err.message}`);
    recordSync({
      started_at: startedAt, finished_at: now, status: 'failed', trigger_by: triggerBy,
      projects_seen: stats.projects, deals_seen: stats.deals,
      duration_ms: Date.now() - t0, message: err.message
    });
    console.error('[同步] 失败', err.message);
    return { ok: false, status: 'failed', message: err.message };
  }
}

export function lastSync() {
  return db.prepare('SELECT * FROM sync_runs ORDER BY id DESC LIMIT 1').get() || null;
}

export { getMeta };
