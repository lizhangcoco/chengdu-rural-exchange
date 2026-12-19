import config from './config.js';
import db, { recordSync, setMeta, getMeta } from './db.js';
import { requestJson } from './http.js';
import { normalizeProject, normalizeDeal, summaryFromNotice, statusOf, stripHtml, imageUrl } from './normalize.js';
import { STREET_BY_NAME, scaleBand } from './geo.js';

const S = config.source;
const HEADERS = {
  'Content-Type': 'application/json;charset=UTF-8',
  operation: 'portal',
  company: '1',
  Accept: 'application/json, text/plain, */*',
  'User-Agent': 'RongPlatformCrawler/1.0 (+tc.cdaee.com)'
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** 源站两种返回信封：{msg:{data,totalCount}} 或 {data,totalCount} */
function envelope(json) {
  const cand = json?.msg && typeof json.msg === 'object' && (Array.isArray(json.msg.data) || json.msg.totalCount !== undefined)
    ? json.msg
    : json;
  return { total: Number(cand?.totalCount ?? 0), rows: Array.isArray(cand?.data) ? cand.data : [] };
}

async function postJson(pathname, body, { retries = S.retries } = {}) {
  let lastErr;
  for (let i = 0; i < retries; i++) {
    try {
      const url = `${S.apiBase}${pathname}`;
      const json = await requestJson(url, {
        method: 'POST',
        headers: HEADERS,
        body: JSON.stringify(body),
        timeout: S.timeoutMs
      });
      if (json && json.success === false) throw new Error(json.message || json.msg || '源站返回失败');
      return json;
    } catch (err) {
      lastErr = err;
      await sleep(600 * (i + 1));
    }
  }
  throw lastErr;
}

/** 拉取天府新区全部挂牌项目（zcgltype=0 为全部品种） */
export async function fetchProjectList() {
  const all = [];
  let pageNo = 1;
  let total = Infinity;
  while (all.length < total && pageNo <= 20) {
    const body = {
      pageSize: S.pageSize,
      pageNo,
      zcgltype: 0,
      xzcode: S.xzcode,
      zt: '5',
      sffb: '1',
      mh: '1',
      fbsjstring: '1',
      mj: ''
    };
    const json = await postJson(S.listPath, body);
    const { total: t, rows } = envelope(json);
    total = t || rows.length;
    all.push(...rows);
    if (!rows.length || rows.length < S.pageSize) break;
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

/** 新平台（四川省农村产权综合交易平台·天府新区子站）按分类分页拉取 */
export async function fetchPortal2Category(category) {
  const P2 = config.portal2;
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
      timeout: S.timeoutMs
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

/** 挂牌公告（项目主表） */
export async function fetchPortal2Projects() {
  const rows = await fetchPortal2Category(config.portal2.category);
  const seen = new Set();
  return rows.filter((r) => {
    const key = String(r.xmbh || r.id || '');
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** 成交公告 + 成交公示：同一项目编号优先取“成交公告”（字段更全） */
export async function fetchPortal2Deals() {
  const P2 = config.portal2;
  const [notices, deals] = await Promise.all([
    fetchPortal2Category(P2.dealCategory),
    fetchPortal2Category(P2.dealNoticeCategory)
  ]);
  const seen = new Set();
  const out = [];
  for (const rec of [...notices, ...deals]) {
    const key = String(rec.xmbh || rec.id || '');
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(rec);
  }
  return out;
}

const MU_TO_SQM = 666.6667;

function toIso(s) {
  if (!s) return null;
  const d = new Date(String(s).replace(' ', 'T') + '+08:00');
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

/** 新平台公告行 → 入库行（无 zcfxxid，由调用方按项目编号映射） */
export function normalizeAnnouncement(rec) {
  const P2 = config.portal2;
  const title = String(rec.title || rec.customtitle || '').replace(/\s+/g, ' ').trim();
  const xmname = title.replace(/[（(]第[一二三四五六七八九十]+次[）)]/g, '').replace(/流转公告(变更)?$/, '').trim();
  const addr = String(rec.xmdz || '');
  const segs = addr.split('/').filter(Boolean);
  const streetName = segs.length ? segs[segs.length - 1] : '';
  const street = STREET_BY_NAME.get(streetName.replace('街道', '')) || {
    code: 'unknown', name: streetName || '未归属街道', zone: ''
  };
  const vm = `${xmname}${addr}`.match(/([\u4e00-\u9fa5]{2,8}?(?:村|社区))/);

  const bdlx = String(rec.bdlx || '');
  const rawArea = Number(rec.tdmj || rec.syzbmj || 0) || 0;
  const SQM_RE = /㎡|平方米|平米|房屋|商铺|铺面|门面|中心|广场|停车场|厂房|厂|库房|仓库|办公楼|市场|用房|公寓|小区|公司/;
  const looksSqm = /㎡|平方米|平米/.test(xmname)
    || (/^zczy002/.test(bdlx) && !/亩/.test(xmname))
    || (!/^zczy003/.test(bdlx) && SQM_RE.test(xmname));
  const area = rawArea;
  const areaUnit = looksSqm ? '㎡' : '亩';
  const MAX_REASONABLE_MU = 100000;
  const areaMu = !rawArea ? 0
    : looksSqm ? +(rawArea / MU_TO_SQM).toFixed(2)
      : rawArea > MAX_REASONABLE_MU ? 0
        : rawArea;

  const price = Number(rec.gpjg || 0) || null;
  const dw = String(rec.gpjgdw || '').trim();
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
  }
  const band = scaleBand(amount || 0);

  const zcgltype = /^zczy003/.test(bdlx) ? '1' : /^zczy004/.test(bdlx) ? '2' : /^zczy002/.test(bdlx) ? '3' : '9';
  const ctype = String(rec.zrtype || '');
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

  const summary = String(rec.content || '')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim().slice(0, 320);
  const owner = (summary.match(/(?:流出方|转让方|出租方|委托方)[：:]\s*([\u4e00-\u9fa5A-Za-z0-9（）()·]{4,40})/) || [])[1] || '';
  const image = rec.listimg ? `${P2.site}${rec.listimg.startsWith('/') ? '' : '/'}${rec.listimg}` : null;

  return {
    zcfxxid: '',
    xmbh: String(rec.xmbh || ''),
    xmname,
    street_code: street.code,
    street: street.name,
    zone: street.zone || '',
    village: vm ? vm[1] : '',
    zcgltype,
    zctype: ctype,
    industry: /^zczy003/.test(bdlx) ? 'facility_agri' : /^zczy002/.test(bdlx) ? 'commerce' : 'eco',
    scale_band: band ? band.key : '',
    area,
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

/** 新平台成交公告/公示 → 成交明细行（正文里带受让方、成交价、成交时间） */
export function normalizePortal2Deal(rec, projectId) {
  const base = normalizeAnnouncement(rec);
  const text = String(rec.content || '')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ');
  const grab = (re) => {
    const m = text.match(re);
    return m ? m[1].trim() : '';
  };
  const winner = grab(/受让方(?:名称)?[：:]?\s*([\u4e00-\u9fa5A-Za-z0-9（）()·]{2,40}?)(?=转出|成交|交易|项目名称|项目编号|咨询|$)/);
  const owner = grab(/转让方(?:名称)?[：:]?\s*([\u4e00-\u9fa5A-Za-z0-9（）()·]{2,50}?)(?=受让方|转出|成交|项目|交易|$)/)
    || base.owner_name;
  const listPrice = Number(grab(/(?:成交)?项目底价\s*([0-9.]+)/)) || Number(rec.gpjg || 0) || null;
  const dealPrice = Number(grab(/成交单价\s*([0-9.]+)/))
    || Number(grab(/成交价格[：:]?\s*([0-9.]+)/)) || listPrice;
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

/** 拉取成交公示 */
export async function fetchDeals() {
  const all = [];
  let pageNo = 1;
  let total = Infinity;
  while (all.length < total && pageNo <= 20) {
    const json = await postJson(S.dealPath, {
      pageNo,
      pageSize: 100,
      companyId: S.companyId,
      xzcode: S.xzcode
    });
    const { total: t, rows } = envelope(json);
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

export async function fetchDetail(id, zcgltype) {
  const json = await postJson(S.detailPath, { id: Number(id), zcgltype: String(zcgltype || '1') });
  return json.msg || {};
}

function compactDetail(msg) {
  const zcfxx = msg.cqjyZcfxx || {};
  const zcxx = msg.cqjyZcxx || {};
  const parcels = (msg.cqjyTdxxList || []).map((t) => ({
    name: t.dkname,
    area: t.mj,
    address: t.zladdress,
    east: t.zeast,
    south: t.zsouth,
    west: t.zwest,
    north: t.znorth,
    landType: t.tdxz || t.tdqx || ''
  }));
  const images = (msg.cqjyXmtp || []).map((p) => imageUrl(p.url || p.tp, S.imageBase)).filter(Boolean);
  return {
    contact: zcfxx.gsfrdbr || zcfxx.lxr || '',
    phone: zcfxx.tel || zcfxx.lxdh || '',
    deposit: zcxx.jybzj ?? null,
    bidStep: zcxx.jtjg ?? null,
    termYears: zcxx.zcqx ?? null,
    payMode: zcxx.fqmx || '',
    notice: zcxx.xmgg ? stripHtml(zcxx.xmgg).slice(0, 6000) : '',
    noticeHtml: zcxx.xmgg || '',
    parcels,
    images,
    attachments: (msg.cqjyZcfxxZyjcsqList?.cqjyZcfxxZyjcsqList || []).slice(0, 6)
  };
}

const upsertProject = db.prepare(`
INSERT INTO projects (zcfxxid, xmbh, xmname, street_code, street, zone, village, zcgltype, zctype, industry,
  scale_band, area, area_unit, area_mu, term_years, price, price_unit, annual_amount, amount, owner_name, owner_type,
  address, status, publish_at, apply_start, apply_end, bid_start, bid_end, images, image_count, is_key, source_url,
  created_at, updated_at)
VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
ON CONFLICT(zcfxxid) DO UPDATE SET
  xmbh=excluded.xmbh, xmname=excluded.xmname, street_code=excluded.street_code, street=excluded.street,
  zone=excluded.zone, village=excluded.village, zcgltype=excluded.zcgltype, industry=excluded.industry,
  scale_band=excluded.scale_band, area=excluded.area, area_unit=excluded.area_unit, area_mu=excluded.area_mu,
  term_years=COALESCE(excluded.term_years, projects.term_years), price=excluded.price, price_unit=excluded.price_unit,
  annual_amount=excluded.annual_amount, amount=excluded.amount, owner_name=excluded.owner_name,
  owner_type=excluded.owner_type, address=excluded.address, status=excluded.status, publish_at=excluded.publish_at,
  apply_start=excluded.apply_start, apply_end=excluded.apply_end, bid_start=excluded.bid_start, bid_end=excluded.bid_end,
  images=excluded.images, image_count=excluded.image_count, is_key=excluded.is_key,
  source_url=COALESCE(excluded.source_url, projects.source_url), updated_at=excluded.updated_at
`);

const upsertDeal = db.prepare(`
INSERT INTO deals (id, project_id, xmbh, xmname, street_code, street, zcgltype, industry, area_mu, price_unit,
  list_price, deal_price, deal_amount, list_amount, premium, winner, owner_name, deal_at, created_at, updated_at)
VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
ON CONFLICT(id) DO UPDATE SET
  xmname=excluded.xmname, street_code=excluded.street_code, street=excluded.street, industry=excluded.industry,
  area_mu=excluded.area_mu, list_price=excluded.list_price, deal_price=excluded.deal_price,
  deal_amount=excluded.deal_amount, list_amount=excluded.list_amount, premium=excluded.premium,
  winner=excluded.winner, deal_at=excluded.deal_at, updated_at=excluded.updated_at
`);

const existingIds = () => new Set(db.prepare('SELECT zcfxxid FROM projects').all().map((r) => r.zcfxxid));

/** 新平台公告自带简介：仅在库内简介为空时写入，避免覆盖已抓取的详情摘要 */
const fillSummaryIfEmpty = db.prepare("UPDATE projects SET summary = ? WHERE zcfxxid = ? AND (summary IS NULL OR summary = '')");

/* ---------- 源站原文地址（天府新区交易平台公告详情） ----------
   源站详情页形如：
   https://zc.cdaee.com:18080/tianfuxinqunccq/jyxx/018003/018003001/018003001001/20251126/1cqjygg-14395.html
   公告 ID 与日期无法从 zcfxxid 推导，因此在同步时用项目编号/名称检索源站索引，
   优先取挂牌公告（018003001001），把真实链接落库到 projects.source_url。 */
const SRC = {
  site: 'https://zc.cdaee.com:18080/tianfuxinqunccq',
  search: 'https://zc.cdaee.com:18080/inteligentsearch_new/rest/esinteligentsearch/getFullTextDataNew',
  cnum: '006'
};

function buildSourceUrl(linkurl) {
  if (!linkurl) return null;
  return /^https?:\/\//.test(linkurl) ? linkurl : SRC.site + linkurl;
}

export async function resolveSourceUrl({ xmbh, xmname }) {
  const keys = [xmbh, xmname].filter(Boolean);
  for (const wd of keys) {
    try {
      const json = await requestJson(SRC.search, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json;charset=UTF-8',
          Referer: `${SRC.site}/jyxx/018003/resource_assets.html`
        },
        body: JSON.stringify({
          pn: 0, rn: 20, wd, fields: 'title', cnum: SRC.cnum,
          sort: '{"webdate":"0","id":"0"}', noParticiple: '1', noWd: true
        }),
        timeout: 20000
      });
      const records = json?.result?.records || [];
      if (!records.length) continue;
      const hit = records.find((r) => r.categorynum === '018003001001' && r.linkurl)
        || records.find((r) => r.linkurl);
      if (hit) return buildSourceUrl(hit.linkurl);
    } catch (err) {
      console.warn(`[抓取] 原文地址解析失败 ${wd}: ${err.message}`);
    }
  }
  return null;
}

/** 补全缺失的源站原文地址（并发 4） */
export async function backfillSourceUrls(limit = 100) {
  const rows = db.prepare(`SELECT zcfxxid, xmbh, xmname FROM projects
    WHERE source_url IS NULL OR source_url = '' ORDER BY COALESCE(publish_at, created_at) DESC LIMIT ?`).all(limit);
  const queue = [...rows];
  let ok = 0;
  const upd = db.prepare('UPDATE projects SET source_url = ? WHERE zcfxxid = ?');
  const worker = async () => {
    while (queue.length) {
      const row = queue.shift();
      const url = await resolveSourceUrl(row);
      if (url) { upd.run(url, row.zcfxxid); ok += 1; }
      await sleep(80);
    }
  };
  await Promise.all(Array.from({ length: 4 }, worker));
  return { ok, fail: rows.length - ok, total: rows.length };
}

/** 详情补全（含联系人、四至、保证金、公告要点），带缓存与并发控制 */
async function enrichDetails(ids, { force = false } = {}) {
  const cacheDays = S.detailCacheDays;
  const staleBefore = Date.now() - cacheDays * 86400000;
  const targets = [];
  const rowStmt = db.prepare('SELECT zcfxxid, zcgltype, detail_at, contact, contact_tel, summary, images FROM projects WHERE zcfxxid = ?');
  for (const id of ids) {
    const row = rowStmt.get(id);
    if (!row) continue;
    const fresh = row.detail_at && Date.parse(row.detail_at) > staleBefore;
    if (!force && fresh) continue;
    targets.push(row);
  }

  let ok = 0;
  let fail = 0;
  const queue = [...targets];
  const worker = async () => {
    while (queue.length) {
      const row = queue.shift();
      try {
        const msg = await fetchDetail(row.zcfxxid, row.zcgltype);
        const d = compactDetail(msg);
        const images = d.images.length ? JSON.stringify(d.images) : row.images;
        const summary = d.notice ? summaryFromNotice(d.notice) : row.summary || '';
        db.prepare(`UPDATE projects SET contact = ?, contact_tel = ?, summary = ?, detail_json = ?, detail_at = ?,
          images = ?, image_count = ?, term_years = COALESCE(term_years, ?), updated_at = ? WHERE zcfxxid = ?`)
          .run(d.contact, d.phone, summary, JSON.stringify(d), new Date().toISOString(), images,
            JSON.parse(images || '[]').length, d.termYears, new Date().toISOString(), row.zcfxxid);
        ok += 1;
      } catch (err) {
        fail += 1;
        console.warn(`[抓取] 详情失败 ${row.zcfxxid}: ${err.message}`);
      }
      await sleep(120);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, S.detailConcurrency) }, worker));
  return { ok, fail, total: targets.length };
}

/** 全量同步：列表 + 成交 + 详情补全 + 状态刷新 */
export async function runSync({ triggerBy = 'schedule', forceDetails = false, onLog = () => {} } = {}) {
  const startedAt = new Date().toISOString();
  const t0 = Date.now();
  const before = existingIds();
  const stats = { status: 'ok', message: '', projects: 0, newProjects: 0, updated: 0, deals: 0, newDeals: 0, details: { ok: 0, fail: 0 } };

  try {
    onLog('拉取挂牌项目列表（成都系统）…');
    const rawProjects = await fetchProjectList();

    let p2Raw = [];
    try {
      onLog('拉取挂牌公告（天府新区新平台）…');
      p2Raw = await fetchPortal2Projects();
      onLog(`新平台挂牌公告 ${p2Raw.length} 条`);
    } catch (err) {
      stats.status = 'partial';
      stats.message = `新平台公告抓取失败：${err.message}`;
      console.warn('[抓取] 新平台公告失败', err.message);
    }

    const idByXmbh = new Map(
      db.prepare("SELECT xmbh, zcfxxid FROM projects WHERE xmbh IS NOT NULL AND xmbh <> ''").all()
        .map((r) => [String(r.xmbh), r.zcfxxid])
    );
    const normalized = [
      ...rawProjects.map((raw) => ({ raw, row: normalizeProject(raw, config) })),
      ...p2Raw.map((rec) => {
        const row = normalizeAnnouncement(rec);
        row.zcfxxid = idByXmbh.get(row.xmbh) || `tfxq-${row.xmbh || rec.id}`;
        return { raw: rec, row };
      })
    ];
    const uniqueRows = [...new Map(normalized.map((x) => [x.row.zcfxxid, x])).values()];
    stats.projects = uniqueRows.length;

    const existingDeal = new Set(
      db.prepare('SELECT project_id FROM deals').all().map((r) => String(r.project_id))
    );

    for (const { raw, row } of uniqueRows) {
      if (!before.has(row.zcfxxid)) stats.newProjects += 1;
      else stats.updated += 1;
      const status = row.status || statusOf(raw, existingDeal.has(row.zcfxxid));
      upsertProject.run(
        row.zcfxxid, row.xmbh, row.xmname, row.street_code, row.street, row.zone, row.village, row.zcgltype,
        row.zctype, row.industry, row.scale_band, row.area, row.area_unit, row.area_mu, row.term_years,
        row.price, row.price_unit, row.annual_amount, row.amount, row.owner_name, row.owner_type, row.address,
        status, row.publish_at, row.apply_start, row.apply_end, row.bid_start, row.bid_end, row.images,
        row.image_count, row.is_key, row.source_url || null, startedAt, row.updated_at
      );
      if (row.summary) fillSummaryIfEmpty.run(row.summary, row.zcfxxid);
    }

    onLog('拉取成交公示…');
    let rawDeals = [];
    try {
      rawDeals = await fetchDeals();
      stats.deals = rawDeals.length;
      const existingDeals = new Set(db.prepare('SELECT id FROM deals').all().map((r) => r.id));
      for (const raw of rawDeals) {
        const d = normalizeDeal(raw);
        if (!existingDeals.has(d.id)) stats.newDeals += 1;
        upsertDeal.run(d.id, d.project_id, d.xmbh, d.xmname, d.street_code, d.street, d.zcgltype, d.industry,
          d.area_mu, d.price_unit, d.list_price, d.deal_price, d.deal_amount, d.list_amount, d.premium,
          d.winner, d.owner_name, d.deal_at, startedAt, d.updated_at);
      }
    } catch (err) {
      stats.status = 'partial';
      stats.message = `成交公示抓取失败：${err.message}`;
      console.warn('[抓取] 成交公示失败', err.message);
    }

    // 新平台成交公告/公示：按项目编号挂到已有项目，已由旧系统记过成交的项目不重复计
    onLog('拉取新平台成交数据…');
    try {
      const p2Deals = await fetchPortal2Deals();
      const projByXmbh = new Map(
        db.prepare("SELECT xmbh, zcfxxid FROM projects WHERE xmbh IS NOT NULL AND xmbh <> ''").all()
          .map((r) => [String(r.xmbh), r.zcfxxid])
      );
      const dealIds = new Set(db.prepare('SELECT id FROM deals').all().map((r) => r.id));
      const dealtProjects = new Set(
        db.prepare('SELECT project_id FROM deals WHERE project_id IS NOT NULL').all().map((r) => String(r.project_id))
      );
      let p2Added = 0;
      for (const rec of p2Deals) {
        const pid = projByXmbh.get(String(rec.xmbh || ''));
        if (!pid) continue;
        const id = `tfxq-${rec.xmbh}`;
        if (dealtProjects.has(String(pid)) && !dealIds.has(id)) continue;
        const d = normalizePortal2Deal(rec, pid);
        if (!dealIds.has(d.id)) { p2Added += 1; stats.newDeals += 1; }
        upsertDeal.run(d.id, d.project_id, d.xmbh, d.xmname, d.street_code, d.street, d.zcgltype, d.industry,
          d.area_mu, d.price_unit, d.list_price, d.deal_price, d.deal_amount, d.list_amount, d.premium,
          d.winner, d.owner_name, d.deal_at, startedAt, d.updated_at);
        dealIds.add(d.id);
        dealtProjects.add(String(pid));
      }
      onLog(`新平台成交入库 ${p2Added} 宗`);
      stats.deals = db.prepare('SELECT COUNT(*) AS c FROM deals').get()?.c || stats.deals;
    } catch (err) {
      stats.status = 'partial';
      stats.message = [stats.message, `新平台成交抓取失败：${err.message}`].filter(Boolean).join('；');
      console.warn('[抓取] 新平台成交失败', err.message);
    }

    // 成交回写：项目状态置为已成交
    db.exec("UPDATE projects SET has_deal = 0");
    db.exec("UPDATE projects SET has_deal = 1 WHERE zcfxxid IN (SELECT project_id FROM deals WHERE project_id IS NOT NULL)");
    db.exec("UPDATE projects SET status = '已成交' WHERE has_deal = 1");

    onLog('补全项目详情…');
    /* 仅成都系统（数字 ID）支持详情接口；新平台公告行已在列表字段中带齐信息 */
    const allIds = db.prepare('SELECT zcfxxid FROM projects ORDER BY COALESCE(publish_at, created_at) DESC').all()
      .map((r) => r.zcfxxid).filter((id) => /^\d+$/.test(String(id)));
    stats.details = await enrichDetails(allIds, { force: forceDetails });

    onLog('补全源站原文地址…');
    let src = { ok: 0, fail: 0, total: 0 };
    try {
      src = await backfillSourceUrls(120);
      onLog(`原文地址补全 ${src.ok}/${src.total}`);
    } catch (err) {
      console.warn('[抓取] 原文地址补全失败', err.message);
    }

    const maxPublish = db.prepare('SELECT MAX(publish_at) AS m FROM projects').get()?.m || null;
    const maxDeal = db.prepare('SELECT MAX(deal_at) AS m FROM deals').get()?.m || null;
    setMeta('last_sync_at', new Date().toISOString());
    setMeta('last_sync_status', stats.status);
    setMeta('data_cutoff_publish', maxPublish);
    setMeta('data_cutoff_deal', maxDeal);
    setMeta('source_total_projects', String(stats.projects));

    const message = [stats.message, `详情成功 ${stats.details.ok} 宗／失败 ${stats.details.fail} 宗`].filter(Boolean).join('；');
    recordSync({
      started_at: startedAt,
      finished_at: new Date().toISOString(),
      status: stats.status,
      trigger_by: triggerBy,
      projects_seen: stats.projects,
      projects_new: stats.newProjects,
      projects_updated: stats.updated,
      deals_seen: stats.deals,
      deals_new: stats.newDeals,
      details_ok: stats.details.ok,
      details_fail: stats.details.fail,
      duration_ms: Date.now() - t0,
      message
    });
    onLog(`同步完成：项目 ${stats.projects} 宗，成交 ${stats.deals} 宗，耗时 ${((Date.now() - t0) / 1000).toFixed(1)}s`);
    return { ok: true, ...stats, message };
  } catch (err) {
    console.error('[抓取] 同步失败', err);
    recordSync({
      started_at: startedAt,
      finished_at: new Date().toISOString(),
      status: 'failed',
      trigger_by: triggerBy,
      projects_seen: stats.projects,
      deals_seen: stats.deals,
      duration_ms: Date.now() - t0,
      message: err.message
    });
    setMeta('last_sync_status', 'failed');
    setMeta('last_sync_error', `${new Date().toISOString()} ${err.message}`);
    return { ok: false, status: 'failed', message: err.message };
  }
}

export function lastSync() {
  return db.prepare('SELECT * FROM sync_runs ORDER BY id DESC LIMIT 1').get() || null;
}

export { getMeta };
