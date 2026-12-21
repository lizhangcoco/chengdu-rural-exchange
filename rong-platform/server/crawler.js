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

/* 源站短时间连续请求会返回 500，分类之间与翻页之间留出间隔 */
const REQUEST_GAP_MS = 1800;
/* 单分类超过该条数才按年份切片，避免触发 1 万条分页上限 */
const SLICE_LIMIT = 9000;

/** 按分类号分页拉取（可带 webdate 起止，日期筛选用 sdt/edt） */
export async function fetchCategoryRange(category, { sdt = '', edt = '' } = {}) {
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
        token: '', pn: offset, rn: P2.pageSize, sdt, edt, wd: '', inc_wd: '', exc_wd: '',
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
    await sleep(REQUEST_GAP_MS);
  }
  return { rows: all, total };
}

/**
 * 拉取单个分类的全部公告。
 * 常规量级（百条）直接翻页；若单分类超过 9000 条，按年份切片（sdt/edt 作用于 webdate），
 * 规避源站 1 万条分页上限。
 */
export async function fetchCategoryAll(category, onLog = () => {}) {
  const first = await fetchCategoryRange(category);
  if (first.total <= SLICE_LIMIT) return first.rows;
  onLog(`单分类 ${first.total} 条超过切片阈值，按年份切片拉取`);
  const rows = [...first.rows];
  const seen = new Set(rows.map((r) => `${r.id || ''}`));
  const thisYear = new Date().getFullYear();
  for (let y = 2015; y <= thisYear; y++) {
    await sleep(REQUEST_GAP_MS);
    const part = await fetchCategoryRange(category, { sdt: `${y}-01-01`, edt: `${y}-12-31` });
    for (const r of part.rows) {
      const key = `${r.id || ''}`;
      if (seen.has(key)) continue;
      seen.add(key);
      rows.push(r);
    }
  }
  return rows;
}

/**
 * 省级平台（cnum=001）天府新区资产资源公告：同一批公告的省级镜像，
 * 用来兜住“只在省级平台发布、天府新区子站没有”的项目。按 xiaqucode=510110 过滤。
 */
export async function fetchProvincialAnnouncements() {
  const conditions = [
    {
      fieldName: 'xiaqucode', equal: '510110', notEqual: null,
      equalList: null, notEqualList: null, isLike: true, likeType: 2
    },
    {
      fieldName: 'categorynum', equal: '018003', notEqual: null,
      equalList: null, notEqualList: null, isLike: true, likeType: 2
    }
  ];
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
        fields: '', cnum: '001', sort: '{"webdate":"0","id":"0"}', ssort: '', cl: 5000,
        terminal: '', condition: conditions, time: null, highlights: '', statistics: null,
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
    await sleep(REQUEST_GAP_MS);
  }
  return all.map((r) => {
    const code = String(r.categorynum || '').slice(-3);
    const meta = P2.categories.find((c) => c.code === code);
    return { ...r, __category: meta ? meta.code : code, __categoryName: meta ? meta.name : '其他公告' };
  });
}

/** 资产资源类全部公告（001 挂牌 / 002 成交公示 / 003 成交公告 / 004 鉴证 / 005 中止 / 006 终止 / 007-010 其他） */
export async function fetchAllAnnouncements(onLog = () => {}) {
  const out = [];
  for (const c of P2.categories) {
    onLog(`拉取${c.name}（${c.code}）…`);
    const rows = await withRetry(c.name, () => fetchCategoryAll(c.num, onLog), onLog);
    for (const r of rows) out.push({ ...r, __category: c.code, __categoryName: c.name });
    onLog(`${c.name} ${rows.length} 条`);
    await sleep(REQUEST_GAP_MS);
  }
  return out;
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

/** 公告标题 → 项目名称：去掉“（第二次）”“成交公告/挂牌公告/终止公告/交易鉴证”等后缀 */
export function cleanProjectName(title) {
  return textOf(title)
    .replace(/[（(]第[一二三四五六七八九十]+次[）)]/g, '')
    .replace(/(成交|挂牌|终止|中止|变更|结果|交易|流拍)?\s*(公告|公示|鉴证|结果公告|结果公示)\s*$/g, '')
    .replace(/(流转|招租|出租)$/g, '')
    .trim();
}

/** 公告行 → 项目行 */
export function normalizeAnnouncement(rec) {
  const title = textOf(rec.title || rec.customtitle);
  const xmname = cleanProjectName(title);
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

/* ---------------- 全量口径：区域过滤、公告明细、项目主记录 ---------------- */

/** 只保留成都天府新区（510110）：排除眉山（5114/MSTF_*）与其它区县测试数据 */
export function isChengduTianfu(rec) {
  const xmbh = String(rec.xmbh || '').trim();
  if (!xmbh || /^MSTF_/i.test(xmbh)) return false;
  const code = String(rec.xiaqucode || '').trim();
  if (code.startsWith('5114')) return false;
  if (code === '510110') return true;
  const addr = String(rec.xmdz || '');
  if (/眉山|彭山|仁寿|洪雅|丹棱|青神/.test(addr)) return false;
  return !code && /天府新区/.test(addr);
}

/** 公告唯一键：项目编号 + 分类 + 发布时间 + 链接（同一公告重复同步保持幂等） */
const announcementKey = (rec) => crypto.createHash('sha1')
  .update([rec.xmbh, rec.categorynum, rec.webdate, rec.linkurl || rec.title].join('|'))
  .digest('hex').slice(0, 18);

const latestOf = (list) => [...list].sort((a, b) => String(a.webdate || '').localeCompare(String(b.webdate || ''))).pop();

/**
 * 同一项目编号的全部公告 → 项目主记录。
 * 主记录优先取挂牌公告（001），无挂牌时取成交公告/公示，再退到鉴证、终止。
 * 状态优先级：终止 > 中止 > 成交 > 鉴证 > 报名中/挂牌中/已结束。
 */
export function buildProjectFromAnnouncements(anns) {
  const sorted = [...anns].sort((a, b) => String(a.webdate || '').localeCompare(String(b.webdate || '')));
  const byCat = (c) => sorted.filter((a) => a.__category === c);
  const listing = byCat('001');
  const deals = [...byCat('003'), ...byCat('002')];
  const cert = byCat('004');
  const terminated = byCat('006');
  const suspended = byCat('005');
  const base = latestOf(listing) || deals[0] || cert[0] || terminated[0] || sorted[0];
  const row = normalizeAnnouncement(base);
  const state = String(base.projectstate || '');
  let status = '挂牌中';
  if (terminated.length) status = '已终止';
  else if (suspended.length) status = '已中止';
  else if (deals.length || state === 'ycj') status = '已成交';
  else if (cert.length) status = '已鉴证';
  else {
    const now = Date.now();
    const applyEnd = Date.parse(base.bmenddate);
    const bidEnd = Date.parse(base.bidendtime);
    if (Number.isFinite(applyEnd) && now <= applyEnd) status = '报名中';
    else if (Number.isFinite(bidEnd) && now > bidEnd) status = '已结束';
  }
  return {
    ...row,
    zcfxxid: `tfxq-${base.xmbh}`,
    xmbh: String(base.xmbh || ''),
    status,
    /* 项目发布时间：有挂牌取最近一次挂牌，无挂牌取最早公告（均为源站 webdate） */
    publish_at: listing.length ? toIso(latestOf(listing).webdate) : toIso(sorted[0].webdate),
    has_listing: listing.length ? 1 : 0,
    has_cert: cert.length ? 1 : 0,
    has_terminated: terminated.length ? 1 : 0,
    has_suspended: suspended.length ? 1 : 0,
    announcement_count: sorted.length,
    last_announce_at: toIso(sorted[sorted.length - 1].webdate)
  };
}

function projectArgs(p, startedAt, hash) {
  return [
    p.zcfxxid, p.xmbh, p.xmname, p.street_code, p.street, p.zone, p.village, p.zcgltype, p.zctype,
    p.industry, p.scale_band, p.area, p.area_unit, p.area_mu, p.term_years, p.price, p.price_unit,
    p.annual_amount, p.amount, p.owner_name, p.owner_type, p.address, p.status, p.publish_at,
    p.apply_start, p.apply_end, p.bid_start, p.bid_end, p.images, p.image_count, p.is_key,
    p.source_url, p.summary, p.has_listing, p.has_cert, p.has_terminated, p.has_suspended,
    p.announcement_count, p.last_announce_at, hash, startedAt, p.updated_at
  ];
}

/* ---------------- 入库 ---------------- */

const projectHash = (r) => crypto.createHash('sha1').update(JSON.stringify([
  r.xmname, r.street, r.status, r.price, r.price_unit, r.area, r.area_mu, r.term_years,
  r.publish_at, r.apply_start, r.apply_end, r.bid_start, r.bid_end, r.images, r.source_url, r.summary,
  r.has_listing, r.has_cert, r.has_terminated, r.has_suspended, r.announcement_count, r.last_announce_at
])).digest('hex');

const dealHash = (d) => crypto.createHash('sha1').update(JSON.stringify([
  d.xmname, d.list_price, d.deal_price, d.deal_amount, d.premium, d.winner, d.deal_at, d.price_unit
])).digest('hex');

const upsertProject = db.prepare(`
INSERT INTO projects (zcfxxid, xmbh, xmname, street_code, street, zone, village, zcgltype, zctype, industry,
  scale_band, area, area_unit, area_mu, term_years, price, price_unit, annual_amount, amount, owner_name, owner_type,
  address, status, publish_at, apply_start, apply_end, bid_start, bid_end, images, image_count, is_key, source_url,
  summary, has_listing, has_cert, has_terminated, has_suspended, announcement_count, last_announce_at,
  sync_hash, created_at, updated_at)
VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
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
  has_listing=excluded.has_listing, has_cert=excluded.has_cert, has_terminated=excluded.has_terminated,
  has_suspended=excluded.has_suspended, announcement_count=excluded.announcement_count,
  last_announce_at=excluded.last_announce_at,
  sync_hash=excluded.sync_hash, updated_at=excluded.updated_at
`);

const upsertAnnouncement = db.prepare(`
INSERT INTO announcements (id, project_id, xmbh, category, category_name, title, publish_at, source_url, created_at, updated_at)
VALUES (?,?,?,?,?,?,?,?,?,?)
ON CONFLICT(id) DO UPDATE SET
  project_id=excluded.project_id, title=excluded.title, publish_at=excluded.publish_at,
  source_url=excluded.source_url, updated_at=excluded.updated_at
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
      row.bid_start, row.bid_end, row.images, row.image_count, row.is_key, null, '', 0, 0, 0, 0, 0, null,
      hash, startedAt, row.updated_at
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
 * 全量同步（成都天府新区口径）
 * - 资产资源类公告全量采集：挂牌 001、成交公示 002、成交公告 003、鉴证 004、中止 005、终止 006、变更 009 等
 * - 省级平台（cnum=001）独有项目按项目编号并入，不重复计数
 * - 只保留成都天府新区（510110），排除眉山（5114 / MSTF_*）
 * - 同一项目编号合并为 1 条项目主记录，公告明细逐条写入 announcements
 */
export async function runSync({ triggerBy = 'poll', onLog = () => {}, force = false } = {}) {
  const startedAt = new Date().toISOString();
  const t0 = Date.now();
  const stats = {
    status: 'ok', message: '', projects: 0, newProjects: 0, updated: 0, removed: 0,
    deals: 0, newDeals: 0, removedDeals: 0, skippedDeals: 0, changed: 0,
    announcements: 0, provincialExtra: 0
  };

  try {
    if (getMeta('data_source') !== MERGED_FLAG) {
      const legacy = await withRetry('旧系统历史合并', () => mergeLegacyHistory({ onLog }), onLog);
      setMeta('data_source', MERGED_FLAG);
      setMeta('legacy_merged_at', new Date().toISOString());
      onLog(`旧系统历史合并完成：项目 ${legacy.projects} 条、成交 ${legacy.deals} 条（此后不再轮询旧系统）`);
    }

    /* 1. 天府新区子站全部分类公告 */
    onLog(`采集入口：${P2.entry || P2.portal}`);
    const rawAll = await fetchAllAnnouncements(onLog);
    const mine = rawAll.filter(isChengduTianfu);
    onLog(`公告合计 ${rawAll.length} 条，成都天府新区 ${mine.length} 条（已排除眉山/其它区县）`);

    /* 2. 省级平台镜像：只补天府新区子站没有的项目编号 */
    let provincial = [];
    try {
      provincial = (await withRetry('省级平台', () => fetchProvincialAnnouncements(), onLog))
        .filter(isChengduTianfu);
      const known = new Set(mine.map((r) => String(r.xmbh)));
      provincial = provincial.filter((r) => !known.has(String(r.xmbh)));
      stats.provincialExtra = provincial.length;
      onLog(`省级平台补充公告 ${provincial.length} 条`);
    } catch (err) {
      onLog(`省级平台补充失败（不影响主站同步）：${err.message}`);
    }

    const all = [...mine, ...provincial];
    const groups = new Map();
    for (const rec of all) {
      const xmbh = String(rec.xmbh || '');
      if (!groups.has(xmbh)) groups.set(xmbh, []);
      groups.get(xmbh).push(rec);
    }
    onLog(`按项目编号去重后 ${groups.size} 个项目`);

    /* 3. 写项目主记录 + 公告明细 + 成交 */
    const idByXmbh = new Map(
      db.prepare("SELECT xmbh, zcfxxid FROM projects WHERE xmbh IS NOT NULL AND xmbh <> ''").all()
        .map((r) => [String(r.xmbh), r.zcfxxid])
    );
    const existing = new Map(
      db.prepare('SELECT zcfxxid, sync_hash FROM projects').all().map((r) => [r.zcfxxid, r.sync_hash])
    );
    const existingDeals = new Map(
      db.prepare('SELECT id, sync_hash FROM deals').all().map((r) => [r.id, r.sync_hash])
    );
    let detailFetched = 0;
    const nowIso = new Date().toISOString();

    for (const [xmbh, anns] of groups) {
      const p = buildProjectFromAnnouncements(anns);
      p.zcfxxid = idByXmbh.get(xmbh) || p.zcfxxid;
      const hash = projectHash(p);
      const prev = existing.get(p.zcfxxid);
      if (!existing.has(p.zcfxxid)) stats.newProjects += 1;
      else if (prev !== hash) stats.updated += 1;
      upsertProject.run(...projectArgs(p, startedAt, hash));

      for (const a of anns) {
        upsertAnnouncement.run(
          announcementKey(a), p.zcfxxid, xmbh, a.__category, a.__categoryName,
          textOf(a.title), toIso(a.webdate),
          a.linkurl ? `${P2.site}${a.linkurl.startsWith('/') ? '' : '/'}${a.linkurl}` : null,
          startedAt, nowIso
        );
        stats.announcements += 1;
      }

      /* 成交公告优先于成交公示；同一项目只保留 1 条成交记录 */
      const dealRec = latestOf(anns.filter((a) => a.__category === '003'))
        || latestOf(anns.filter((a) => a.__category === '002'));
      if (!dealRec) continue;
      const d = normalizePortal2Deal(dealRec, p.zcfxxid);
      d.deal_at = d.deal_at || toIso(dealRec.webdate);
      if ((!d.winner || !d.owner_name) && dealRec.linkurl && detailFetched < 40) {
        detailFetched += 1;
        const info = await fetchDealDetail(`${P2.site}${dealRec.linkurl.startsWith('/') ? '' : '/'}${dealRec.linkurl}`);
        if (info) {
          d.winner = d.winner || info.winner;
          d.owner_name = d.owner_name || info.owner;
          if (!d.deal_at && info.dealAt) d.deal_at = info.dealAt;
          if (!d.list_price && info.listPrice) d.list_price = info.listPrice;
          if (!d.deal_price && info.dealPrice) d.deal_price = info.dealPrice;
        }
        await sleep(1200);
      }
      const hashD = dealHash(d);
      const isNewDeal = !existingDeals.has(d.id);
      if (isNewDeal) stats.newDeals += 1;
      else if (existingDeals.get(d.id) !== hashD) stats.changed += 1;
      upsertDeal.run(d.id, d.project_id, d.xmbh, d.xmname, d.street_code, d.street, d.zcgltype, d.industry,
        d.area_mu, d.price_unit, d.list_price, d.deal_price, d.deal_amount, d.list_amount, d.premium,
        d.winner, d.owner_name, d.deal_at, hashD, startedAt, d.updated_at);
    }

    /* 4. 清理：旧系统重复成交记录（同一项目编号已有源站成交的）、已不在源站口径内的项目 */
    /* 成交口径统一为源站成交公告：旧系统成交记录（无源站成交公告可溯源）不再计入 */
    stats.removedDeals = db.prepare("DELETE FROM deals WHERE id NOT LIKE 'tfxq-%'").run().changes || 0;

    const covered = new Set(groups.keys());
    const stale = db.prepare("SELECT zcfxxid, xmbh FROM projects WHERE xmbh IS NOT NULL AND xmbh <> ''").all()
      .filter((r) => !covered.has(String(r.xmbh)));
    for (const r of stale) {
      db.prepare('DELETE FROM projects WHERE zcfxxid = ?').run(r.zcfxxid);
      db.prepare('DELETE FROM deals WHERE project_id = ?').run(r.zcfxxid);
      stats.removed += 1;
    }
    db.exec('DELETE FROM announcements WHERE project_id NOT IN (SELECT zcfxxid FROM projects)');

    db.exec('UPDATE projects SET has_deal = 0');
    db.exec('UPDATE projects SET has_deal = 1 WHERE zcfxxid IN (SELECT project_id FROM deals)');
    db.exec("UPDATE projects SET status = '已成交' WHERE has_deal = 1 AND status NOT IN ('已成交', '已终止', '已中止', '已鉴证')");

    stats.projects = db.prepare('SELECT COUNT(*) c FROM projects').get().c;
    stats.deals = db.prepare('SELECT COUNT(*) c FROM deals').get().c;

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
    const message = `项目 ${stats.projects} 宗（新增 ${stats.newProjects}、更新 ${stats.updated}、移除 ${stats.removed}）；`
      + `公告 ${stats.announcements} 条（省级补充 ${stats.provincialExtra}）；成交 ${stats.deals} 宗（清理重复 ${stats.removedDeals}）`;
    if (dirty || force) {
      recordSync({
        started_at: startedAt, finished_at: now, status: 'ok', trigger_by: triggerBy,
        projects_seen: stats.projects, projects_new: stats.newProjects, projects_updated: stats.updated,
        deals_seen: stats.deals, deals_new: stats.newDeals,
        details_ok: 0, details_fail: stats.skippedDeals, duration_ms: Date.now() - t0, message
      });
    }
    if (dirty) onLog(`有更新：${message}`);
    /* 同步新增项目时增量补建资产底册（失败不影响同步主流程） */
    if (stats.newProjects > 0) {
      try {
        const { ensureAssetMigration } = await import('./asset.js');
        const m = ensureAssetMigration({ actor: '同步增量' });
        if (m.created) onLog(`资产底册增量迁移 ${m.created} 宗，累计 ${m.total} 宗`);
      } catch { /* 忽略资产迁移异常 */ }
    }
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
