import config from './config.js';
import db, { getMeta, setMeta } from './db.js';
import { STREETS, INDUSTRIES, SCALE_BANDS, ZCGLTYPE_NAME, TFX_GEO_BOUNDS } from './geo.js';
import { lastSync, runSync } from './crawler.js';
import { geocode } from './tianditu.js';
import {
  searchProjects, getSubmission, listSubmissions, summary,
  approveSubmission, rejectSubmission, deleteSubmission,
  listEntries, deleteEntry, listAudit
} from './panorama.js';
import {
  createRequest as createPanoRequest, getRequest as getPanoRequest,
  listRequests as listPanoRequests, updateRequest as updatePanoRequest,
  checkRate as allowPanoRequest
} from './panorama-request.js';
import * as asset from './asset.js';
import * as scene from './scene.js';
import * as roadshow from './roadshow.js';
import * as lead from './lead.js';
import * as assist from './assist.js';
import { cockpit } from './cockpit.js';
import { queueSummary, queueUpdate } from './queue.js';
import {
  requireAdmin, actorOf, rateLimit, clientIp, audit, listAudit as listAuditLogs
} from './domain.js';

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
  if (status === 'listed') w.push(`${alias}.has_deal = 0 AND ${alias}.has_terminated = 0 AND ${alias}.has_listing = 1`);
  if (status === 'terminated') w.push(`${alias}.has_deal = 0 AND ${alias}.has_terminated = 1`);
  if (status === 'other') w.push(`${alias}.has_deal = 0 AND ${alias}.has_terminated = 0 AND ${alias}.has_listing = 0`);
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

/* 项目状态四类口径（互斥）：成交 > 终止 > 挂牌 > 其它，每个项目只落一类 */
const CATEGORY_SQL = (a = 'p') => `CASE
    WHEN ${a}.has_deal = 1 THEN 'dealt'
    WHEN ${a}.has_terminated = 1 THEN 'terminated'
    WHEN ${a}.has_listing = 1 THEN 'listed'
    ELSE 'other' END`;
const categoryOf = (r) => (r.has_deal ? 'dealt' : r.has_terminated ? 'terminated' : r.has_listing ? 'listed' : 'other');

function projectRow(r) {
  const { detail_json, ...rest } = r;
  return {
    ...rest,
    images: parseList(r.images),
    zcgltypeName: ZCGLTYPE_NAME[r.zcgltype] || '其他资源',
    listingCount: r.listing_count || 1,
    publishDate: (r.publish_at || '').slice(0, 10),
    category: categoryOf(r)
  };
}

/* ---------------- 全站 KPI 统一口径（唯一计算入口，随同步实时更新） ---------------- */
const RENT_UNITS = ['元/年', '元/亩/年'];
const EQUITY_UNIT = '元（作价入股总额）';
const RENT_SQL = RENT_UNITS.map((u) => `'${u}'`).join(',');

/** 口径说明：前端 tooltip / 脚注统一引用，避免各页面各说各话 */
export const CALIBER = {
  projectTotal: '项目总数：按源站项目编号（xmbh）去重统计，一个项目多次挂牌、成交、鉴证只计 1 个项目，含已终止项目；只统计成都天府新区（510110），不含眉山。',
  category: '项目状态四类口径（四项互斥，合计等于项目总数）：成交 = 有成交公告（002/003）；终止 = 有终止公告（006）且未成交；挂牌 = 有挂牌公告（001）且未成交、未终止，即当前在挂；其它 = 无挂牌、无成交、无终止，仅有鉴证/中止/变更等公告。判定优先级：成交 > 终止 > 挂牌 > 其它，每个项目只归一类。',
  listed: '挂牌项目数（当前在挂）：有挂牌公告（001），且未成交、未终止的项目数，按项目编号去重。',
  dealt: '成交项目数：有成交公告（003）或成交公示（002）的项目数，按项目编号去重；有成交即计入成交，不再重复计入挂牌或终止。',
  certified: '鉴证项目数（明细口径）：发布过交易鉴证公告（004）的项目数，按项目编号（xmbh）去重；仅作明细，不参与四类互斥统计。',
  terminated: '终止项目数：有终止公告（006）且未成交的项目数，按项目编号去重；成交后终止的项目仍计成交。',
  other: '其它项目数：无挂牌、无成交、无终止公告，仅有鉴证、中止、变更等公告的项目数，按项目编号去重。',
  projectOpen: '可对接项目：未成交、未鉴证、未终止、未中止的项目（挂牌中、报名中、已结束），按项目编号去重。',
  signing: '报名中：源站报名截止时间晚于当前时间且未成交的项目数，随同步实时更新。',
  dealTotal: '成交记录数：按项目编号去重后的成交公告（优先 003，其次 002）条数，1 条成交记录对应 1 个项目。',
  investors: '投资主体：按成交公告受让方（竞得方）名称去重统计，仅统计能解析出受让方的成交记录。',
  streetsCovered: '街道覆盖：按项目坐落识别出的天府新区直管区街道数，最多 9 个。',
  villagesCovered: '村（社区）覆盖：按项目名称/坐落解析出的村（社区）去重计数，解析不到的不计入。',
  unknownStreet: '未归属街道：源站未给出可识别街道或坐落的项目，单列统计，不计入街道覆盖数。',
  newProjects30: '近 30 天新增：按项目发布时间（publish_at，源站 webdate）落在最近 30 天内统计，不按入库时间。',
  announcements: '公告明细：按公告类别逐条统计（挂牌、成交公示、成交公告、鉴证、终止等），同一项目可有多条公告，不与项目数混用。',
  areaMu: '挂牌面积（仅数据完整度）：按源站面积折算亩当量（㎡ ÷ 666.67）后合计；未标注面积的不计入，单宗超过 10 万亩的异常值不计入，覆盖 N/M 宗。',
  rentAmount: '年化租金成交额（仅数据完整度）：仅统计计价单位为“元/年”“元/亩/年”且有成交金额的成交记录，按年折算后合计；覆盖 N/M 宗，不作为全站 KPI。',
  equityAmount: '作价入股总额（仅数据完整度）：仅统计计价单位为“元（作价入股总额）”的成交记录；与租金口径不同，不可相加。',
  otherDealCount: '投资回报率、源站未标注单位等其他计价口径的成交记录，只计数、不参与任何金额合计。',
  demandPublished: '机会清单：仅统计状态为“已发布”的条目，按来源类型分为源站公告 / 平台征集 / 人工录入，三类不混用。',
  policies: '政策法规：平台整理的要点条目数，非源站同步数据。',
  services: '办事指南：平台整理的服务事项条目数，非源站同步数据。'
};

function metricsPayload() {
  const since30 = new Date(Date.now() - 30 * 86400000).toISOString();
  const p = db.prepare(`SELECT COUNT(*) total, COUNT(DISTINCT NULLIF(xmbh, '')) uid,
      SUM(CASE WHEN has_deal = 1 THEN 1 ELSE 0 END) dealt,
      SUM(CASE WHEN has_deal = 0 AND has_terminated = 1 THEN 1 ELSE 0 END) terminated,
      SUM(CASE WHEN has_deal = 0 AND has_terminated = 0 AND has_listing = 1 THEN 1 ELSE 0 END) listed,
      SUM(CASE WHEN has_deal = 0 AND has_terminated = 0 AND has_listing = 0 THEN 1 ELSE 0 END) other,
      SUM(CASE WHEN has_listing = 1 THEN 1 ELSE 0 END) listing_any,
      SUM(CASE WHEN has_terminated = 1 THEN 1 ELSE 0 END) terminated_any,
      SUM(CASE WHEN has_cert = 1 THEN 1 ELSE 0 END) certified,
      SUM(CASE WHEN has_suspended = 1 THEN 1 ELSE 0 END) suspended,
      SUM(CASE WHEN has_deal = 0 AND has_cert = 0 AND has_terminated = 0 AND has_suspended = 0
        THEN 1 ELSE 0 END) open,
      SUM(CASE WHEN status = '报名中' THEN 1 ELSE 0 END) signing,
      SUM(CASE WHEN area_mu > 0 AND area_mu <= 100000 THEN area_mu ELSE 0 END) area,
      SUM(CASE WHEN area_mu > 0 THEN 1 ELSE 0 END) area_projects,
      COUNT(DISTINCT CASE WHEN street_code LIKE '510190%' THEN street_code END) streets,
      COUNT(DISTINCT CASE WHEN village <> '' THEN village END) villages,
      SUM(CASE WHEN street_code NOT LIKE '510190%' THEN 1 ELSE 0 END) unknown_street,
      SUM(CASE WHEN publish_at >= ? THEN 1 ELSE 0 END) last30,
      MIN(publish_at) min_publish, MAX(publish_at) latest_publish
    FROM projects`).get(since30);
  const d = db.prepare(`SELECT COUNT(*) total, COUNT(DISTINCT project_id) projects,
      SUM(CASE WHEN deal_amount IS NULL OR deal_amount <= 0 THEN 1 ELSE 0 END) amount_missing,
      SUM(CASE WHEN winner IS NOT NULL AND winner <> '' THEN 1 ELSE 0 END) winner_ok,
      SUM(CASE WHEN price_unit IN (${RENT_SQL}) THEN deal_amount ELSE 0 END) rent,
      SUM(CASE WHEN price_unit IN (${RENT_SQL}) AND deal_amount > 0 THEN 1 ELSE 0 END) rent_deals,
      SUM(CASE WHEN price_unit = ? THEN deal_amount ELSE 0 END) equity,
      SUM(CASE WHEN price_unit = ? THEN 1 ELSE 0 END) equity_deals,
      SUM(CASE WHEN price_unit NOT IN (${RENT_SQL}) AND price_unit <> ? THEN 1 ELSE 0 END) other_count,
      MIN(deal_at) min_deal, MAX(deal_at) latest_deal
    FROM deals`).get(EQUITY_UNIT, EQUITY_UNIT, EQUITY_UNIT);
  const ann = db.prepare(`SELECT COUNT(*) total,
      SUM(CASE WHEN category = '001' THEN 1 ELSE 0 END) listing,
      SUM(CASE WHEN category = '002' THEN 1 ELSE 0 END) notice,
      SUM(CASE WHEN category = '003' THEN 1 ELSE 0 END) deal,
      SUM(CASE WHEN category = '004' THEN 1 ELSE 0 END) cert,
      COUNT(DISTINCT CASE WHEN category = '004' THEN xmbh END) cert_projects,
      SUM(CASE WHEN category = '005' THEN 1 ELSE 0 END) suspended,
      SUM(CASE WHEN category = '006' THEN 1 ELSE 0 END) terminated,
      SUM(CASE WHEN category = '009' THEN 1 ELSE 0 END) changed
    FROM announcements`).get();
  const dm = db.prepare(`SELECT COUNT(*) total,
      SUM(CASE WHEN status = '已发布' THEN 1 ELSE 0 END) published,
      SUM(CASE WHEN status = '已发布' AND source_type = '源站公告' THEN 1 ELSE 0 END) official,
      SUM(CASE WHEN status = '已发布' AND source_type = '平台征集' THEN 1 ELSE 0 END) collected,
      SUM(CASE WHEN status = '已发布' AND source_type = '人工录入' THEN 1 ELSE 0 END) manual,
      SUM(CASE WHEN status = '草稿' THEN 1 ELSE 0 END) draft
    FROM demands`).get();
  const investors = db.prepare("SELECT COUNT(DISTINCT winner) c FROM deals WHERE winner IS NOT NULL AND winner <> ''").get().c || 0;
  const policies = db.prepare('SELECT COUNT(*) c FROM policies').get().c || 0;
  const services = db.prepare('SELECT COUNT(*) c FROM services').get().c || 0;
  const inquiries = db.prepare('SELECT COUNT(*) c FROM inquiries').get().c || 0;
  const total = p.total || 0;
  const dealt = p.dealt || 0;
  /* 全站唯一四类口径：四项互斥，合计 = 项目总数 */
  const categories = {
    total,
    listed: p.listed || 0,
    dealt,
    terminated: p.terminated || 0,
    other: p.other || 0
  };
  const day = (s) => String(s || '').slice(0, 10);
  const span = (a, b) => (a && b ? `${a} 至 ${b}` : '暂无数据');
  const range = {
    publishFrom: day(p.min_publish),
    publishTo: day(p.latest_publish),
    dealFrom: day(d.min_deal),
    dealTo: day(d.latest_deal)
  };
  const caliber = {
    ...CALIBER,
    category: `${CALIBER.category}当前挂牌 ${categories.listed} 宗、成交 ${categories.dealt} 宗、终止 ${categories.terminated} 宗、其它 ${categories.other} 宗，四项互斥，合计 ${categories.total} 宗。`,
    projectTotal: `${CALIBER.projectTotal}覆盖 ${p.streets || 0} 个街道 / ${p.villages || 0} 个村（社区），另有 ${p.unknown_street || 0} 宗源站未标注街道单列；统计范围：${span(range.publishFrom, range.publishTo)}（源站发布时间，MIN/MAX 实时计算）。`,
    listed: `${CALIBER.listed}统计范围：${span(range.publishFrom, range.publishTo)}。`,
    dealt: `${CALIBER.dealt}统计范围：${span(range.dealFrom, range.dealTo)}（成交公告/公示时间）。`,
    terminated: `${CALIBER.terminated}统计范围：${span(range.publishFrom, range.publishTo)}。`,
    other: `${CALIBER.other}统计范围：${span(range.publishFrom, range.publishTo)}。`,
    certified: `${CALIBER.certified}当前库内鉴证公告（004）${ann.cert || 0} 条，去重后 ${ann.cert_projects || 0} 宗；统计范围：${span(range.publishFrom, range.publishTo)}。`,
    projectOpen: `${CALIBER.projectOpen}统计范围：${span(range.publishFrom, range.publishTo)}。`,
    investors: `${CALIBER.investors}统计范围：${span(range.dealFrom, range.dealTo)}；覆盖 ${d.winner_ok || 0}/${d.total || 0} 条成交记录。`,
    newProjects30: `${CALIBER.newProjects30}统计范围：${span(range.publishFrom, range.publishTo)}。`
  };
  return {
    updatedAt: getMeta('last_sync_at'),
    schedule: { intervalSeconds: config.portal2.pollSeconds, jitterSeconds: config.portal2.pollJitterSeconds },
    dataCutoff: { publish: getMeta('data_cutoff_publish'), deal: getMeta('data_cutoff_deal') },
    range,
    categories,
    kpis: {
      /* 全量可算、口径唯一的 KPI */
      projectTotal: total,
      projectUid: p.uid || 0,
      listed: categories.listed,
      dealt: categories.dealt,
      terminated: categories.terminated,
      other: categories.other,
      categorySum: categories.listed + categories.dealt + categories.terminated + categories.other,
      hasListingTotal: p.listing_any || 0,
      hasTerminatedTotal: p.terminated_any || 0,
      certified: p.certified || 0,
      certProjects: ann.cert_projects || 0,
      suspended: p.suspended || 0,
      projectOpen: p.open || 0,
      signing: p.signing || 0,
      investors,
      streetsCovered: p.streets || 0,
      villagesCovered: p.villages || 0,
      unknownStreet: p.unknown_street || 0,
      newProjects30: p.last30 || 0,
      /* 公告口径（与项目数分开命名，避免混用） */
      announcementTotal: ann.total || 0,
      annListing: ann.listing || 0,
      annDealNotice: ann.notice || 0,
      annDeal: ann.deal || 0,
      annCert: ann.cert || 0,
      annTerminated: ann.terminated || 0,
      annChanged: ann.changed || 0,
      dealTotal: d.total || 0,
      dealProjects: d.projects || 0,
      /* 数据完整度（不作为 headline KPI） */
      areaMu: round(p.area, 1),
      areaProjects: p.area_projects || 0,
      areaMissing: total - (p.area_projects || 0),
      areaCoverage: `${p.area_projects || 0}/${total}`,
      amountCovered: (d.total || 0) - (d.amount_missing || 0),
      amountMissingDeals: d.amount_missing || 0,
      amountCoverage: `${(d.total || 0) - (d.amount_missing || 0)}/${d.total || 0}`,
      rentAmount: round(d.rent, 0),
      rentDeals: d.rent_deals || 0,
      equityAmount: round(d.equity, 0),
      equityDeals: d.equity_deals || 0,
      otherDealCount: d.other_count || 0,
      winnerCoverage: `${d.winner_ok || 0}/${d.total || 0}`,
      policies,
      services,
      inquiries,
      demandTotal: dm.total || 0,
      demandPublished: dm.published || 0,
      demandOfficial: dm.official || 0,
      demandCollected: dm.collected || 0,
      demandManual: dm.manual || 0,
      demandDraft: dm.draft || 0
    },
    caliber
  };
}

function overview() {
  const m = metricsPayload();
  const byIndustry = db.prepare(`SELECT industry, COUNT(*) n, SUM(area_mu) area, SUM(amount) amount
      FROM projects GROUP BY industry ORDER BY n DESC`).all();
  const byStreet = db.prepare(`SELECT street_code, street, COUNT(*) n FROM projects GROUP BY street_code ORDER BY n DESC`).all();
  const recentProjects = db.prepare(`SELECT zcfxxid, xmname, street, industry, area, area_unit, price, price_unit,
      publish_at, status, has_listing, has_deal, has_terminated, image_count, source_url FROM projects ORDER BY publish_at DESC LIMIT 6`).all()
    .map((r) => ({ ...r, category: categoryOf(r) }));
  const recentDeals = db.prepare(`SELECT id, project_id, xmname, street, industry, deal_amount, deal_price, price_unit,
      premium, winner, deal_at FROM deals ORDER BY deal_at DESC LIMIT 6`).all();
  const monthly = db.prepare(`SELECT substr(deal_at, 1, 7) m, COUNT(*) n,
      SUM(CASE WHEN price_unit IN (${RENT_SQL}) THEN deal_amount ELSE 0 END) rent
    FROM deals WHERE deal_at IS NOT NULL GROUP BY m ORDER BY m`).all();
  return {
    ...m,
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
      SUM(CASE WHEN has_deal = 1 THEN 1 ELSE 0 END) dealt,
      SUM(CASE WHEN has_deal = 0 AND has_terminated = 1 THEN 1 ELSE 0 END) terminated,
      SUM(CASE WHEN has_deal = 0 AND has_terminated = 0 AND has_listing = 1 THEN 1 ELSE 0 END) listed,
      SUM(CASE WHEN has_deal = 0 AND has_terminated = 0 AND has_listing = 0 THEN 1 ELSE 0 END) other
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
  const DEAL_METRICS = `COUNT(*) n,
      SUM(CASE WHEN d.price_unit IN (${RENT_SQL}) THEN d.deal_amount ELSE 0 END) rent_amount,
      SUM(CASE WHEN d.price_unit = ? THEN d.deal_amount ELSE 0 END) equity_amount,
      SUM(CASE WHEN d.premium > 0 THEN 1 ELSE 0 END) premium_deals`;
  const dealRows = db.prepare(`SELECT d.street_code, ${DEAL_METRICS}
    FROM deals d${dealWhere.length ? ` WHERE ${dealWhere.join(' AND ')}` : ''} GROUP BY d.street_code`).all(EQUITY_UNIT, ...dealParams);

  const mixRows = db.prepare(`SELECT street_code, industry, COUNT(*) n FROM projects p${where}
    GROUP BY street_code, industry`).all(...params);

  const years = db.prepare(`SELECT DISTINCT substr(publish_at,1,4) y FROM projects WHERE publish_at IS NOT NULL ORDER BY y`).all().map((r) => r.y);

  /* 四类互斥合计（与项目点位、台账同口径，按项目计数） */
  const catTotals = db.prepare(`SELECT COUNT(*) total,
      SUM(CASE WHEN has_deal = 1 THEN 1 ELSE 0 END) dealt,
      SUM(CASE WHEN has_deal = 0 AND has_terminated = 1 THEN 1 ELSE 0 END) terminated,
      SUM(CASE WHEN has_deal = 0 AND has_terminated = 0 AND has_listing = 1 THEN 1 ELSE 0 END) listed,
      SUM(CASE WHEN has_deal = 0 AND has_terminated = 0 AND has_listing = 0 THEN 1 ELSE 0 END) other
    FROM projects p${where}`).get(...params);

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
      listed: 0,
      dealt: 0,
      terminated: 0,
      other: 0,
      area: 0,
      amount: 0,
      deals: 0,
      dealAmount: 0,
      rentAmount: 0,
      equityAmount: 0,
      premiumDeals: 0,
      mix: {}
    });
  }
  for (const r of rows) {
    const x = byCode.get(r.street_code);
    if (x) Object.assign(x, {
      projects: r.n,
      area: round(r.area, 1),
      amount: round(r.amount, 0),
      listed: r.listed || 0,
      dealt: r.dealt || 0,
      terminated: r.terminated || 0,
      other: r.other || 0
    });
  }
  for (const r of dealRows) {
    const x = byCode.get(r.street_code);
    if (x) Object.assign(x, {
      deals: r.n,
      dealAmount: round((r.rent_amount || 0) + (r.equity_amount || 0), 0),
      rentAmount: round(r.rent_amount, 0),
      equityAmount: round(r.equity_amount, 0),
      premiumDeals: r.premium_deals || 0
    });
  }
  for (const r of mixRows) {
    const x = byCode.get(r.street_code);
    if (x) x.mix[r.industry] = r.n;
  }
  /* 未归属街道的项目也纳入地图聚合，保证地图合计与项目库一致（不做丢弃） */
  const unknownWhere = `${where ? `${where} AND` : ' WHERE'} p.street_code NOT LIKE '510190%'`;
  const uP = db.prepare(`SELECT COUNT(*) n, SUM(area_mu) area, SUM(amount) amount,
      SUM(CASE WHEN has_deal = 1 THEN 1 ELSE 0 END) dealt,
      SUM(CASE WHEN has_deal = 0 AND has_terminated = 1 THEN 1 ELSE 0 END) terminated,
      SUM(CASE WHEN has_deal = 0 AND has_terminated = 0 AND has_listing = 1 THEN 1 ELSE 0 END) listed,
      SUM(CASE WHEN has_deal = 0 AND has_terminated = 0 AND has_listing = 0 THEN 1 ELSE 0 END) other,
      COUNT(DISTINCT village) villages
    FROM projects p${unknownWhere}`).get(...params);
  if (uP && uP.n) {
    const uD = db.prepare(`SELECT ${DEAL_METRICS}
      FROM deals d WHERE ${dealWhere.length ? `${dealWhere.join(' AND ')} AND` : ''} d.street_code NOT LIKE '510190%'`)
      .get(EQUITY_UNIT, ...dealParams);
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
      listed: uP.listed || 0,
      dealt: uP.dealt || 0,
      terminated: uP.terminated || 0,
      other: uP.other || 0,
      deals: (uD && uD.n) || 0,
      dealAmount: round((uD?.rent_amount || 0) + (uD?.equity_amount || 0), 0),
      rentAmount: round(uD?.rent_amount, 0),
      equityAmount: round(uD?.equity_amount, 0),
      premiumDeals: (uD && uD.premium_deals) || 0,
      mix,
      synthetic: true
    });
  }
  const list = [...byCode.values()];
  const meta = metricsPayload();
  const geoCov = db.prepare('SELECT precision, COUNT(*) c FROM project_geo GROUP BY precision').all()
    .reduce((a, r) => ({ ...a, [r.precision]: r.c }), {});
  return {
    updatedAt: getMeta('last_sync_at'),
    caliber: meta.caliber,
    range: meta.range,
    years,
    industries: INDUSTRIES,
    streets: list,
    geoCoverage: {
      community: geoCov.community || 0,
      street: geoCov.street || 0,
      manual: geoCov.manual || 0,
      located: (geoCov.community || 0) + (geoCov.street || 0) + (geoCov.manual || 0),
      updatedAt: getMeta('geo_updated_at')
    },
    maxProjects: Math.max(1, ...list.map((s) => s.projects)),
    maxAmount: Math.max(1, ...list.map((s) => s.amount)),
    maxDealAmount: Math.max(1, ...list.map((s) => s.dealAmount)),
    categories: {
      total: catTotals?.total || 0,
      listed: catTotals?.listed || 0,
      dealt: catTotals?.dealt || 0,
      terminated: catTotals?.terminated || 0,
      other: catTotals?.other || 0
    },
    zones: STREETS.map((s) => ({ code: s.code, name: s.zone, lng: s.lng, lat: s.lat, street: s.name }))
  };
}

/* 地图项目点位：坐标来自 project_geo；precision=community/manual（可定位）| street（街道中心，位置待核）| none（无坐标，落街道中心）
   状态口径：四类互斥（成交 > 终止 > 挂牌 > 其它），每个点位只带一个 category */
function mapProjects(query) {
  const w = [];
  const params = [];
  if (query.industry) { w.push('p.industry = ?'); params.push(query.industry); }
  if (query.year) { w.push('substr(p.publish_at,1,4) = ?'); params.push(String(query.year)); }
  if (query.street) { w.push('p.street_code = ?'); params.push(query.street); }
  const where = w.length ? ` WHERE ${w.join(' AND ')}` : '';
  const total = db.prepare(`SELECT COUNT(*) c FROM projects p${where}`).get(...params).c;
  /* LEFT JOIN：没有坐标记录的项目也必须返回，落街道中心进入“位置待核”图层，避免漏点 */
  const rows = db.prepare(`SELECT p.zcfxxid id, p.xmbh, p.xmname name, p.street, p.street_code streetCode,
      p.village, p.address, p.industry, p.area, p.area_unit areaUnit, p.price, p.price_unit priceUnit,
      p.status, p.has_listing hasListing, p.has_deal hasDeal, p.has_terminated hasTerminated,
      p.publish_at publishAt, p.source_url sourceUrl,
      g.lng, g.lat, g.precision,
      (SELECT d.deal_price FROM deals d WHERE d.project_id = p.zcfxxid ORDER BY d.deal_at DESC LIMIT 1) dealPrice,
      (SELECT d.deal_amount FROM deals d WHERE d.project_id = p.zcfxxid ORDER BY d.deal_at DESC LIMIT 1) dealAmount,
      (SELECT d.deal_at FROM deals d WHERE d.project_id = p.zcfxxid ORDER BY d.deal_at DESC LIMIT 1) dealAt
    FROM projects p LEFT JOIN project_geo g ON g.project_id = p.zcfxxid${where}
    ORDER BY p.publish_at DESC`).all(...params);
  const streetCenterOf = (code) => {
    const s = STREETS.find((x) => x.code === code);
    return s ? [s.lng, s.lat] : [104.21, 30.30];
  };
  const points = rows.map((r) => {
    const hasGeo = Number.isFinite(r.lng) && Number.isFinite(r.lat);
    const [clng, clat] = hasGeo ? [r.lng, r.lat] : streetCenterOf(r.streetCode);
    /* 无坐标项目按街道中心落点，precision 仍报 street（待核），另用 hasCoord=false 区分 */
    const precision = hasGeo && ['community', 'manual'].includes(r.precision) ? r.precision : 'street';
    return {
      id: r.id,
      xmbh: r.xmbh || '',
      name: r.name,
      street: r.street,
      streetCode: r.streetCode,
      village: r.village || '',
      address: r.address || '',
      industry: r.industry,
      lng: clng,
      lat: clat,
      precision,
      hasCoord: hasGeo,
      area: r.area,
      areaUnit: r.areaUnit,
      price: r.price,
      priceUnit: r.priceUnit,
      status: r.status,
      hasListing: !!r.hasListing,
      hasDeal: !!r.hasDeal,
      hasTerminated: !!r.hasTerminated,
      category: r.hasDeal ? 'dealt' : r.hasTerminated ? 'terminated' : r.hasListing ? 'listed' : 'other',
      dealPrice: r.dealPrice ?? null,
      dealAmount: r.dealAmount ?? null,
      dealAt: r.dealAt || '',
      publishAt: r.publishAt,
      sourceUrl: r.sourceUrl || ''
    };
  });
  const community = points.filter((p) => p.precision === 'community').length;
  const manual = points.filter((p) => p.precision === 'manual').length;
  const street = points.filter((p) => p.precision === 'street').length;
  const noCoord = points.filter((p) => !p.hasCoord).length;
  const byCat = (list, cat) => list.filter((p) => p.category === cat).length;
  const pendingPoints = points.filter((p) => p.precision !== 'community' && p.precision !== 'manual');
  const stats = {
    total: points.length,
    listed: byCat(points, 'listed'),
    dealt: byCat(points, 'dealt'),
    terminated: byCat(points, 'terminated'),
    other: byCat(points, 'other'),
    pending: street,
    pendingListed: byCat(pendingPoints, 'listed'),
    pendingDealt: byCat(pendingPoints, 'dealt'),
    pendingTerminated: byCat(pendingPoints, 'terminated'),
    pendingOther: byCat(pendingPoints, 'other')
  };
  return {
    total,
    located: community + manual,
    withCoords: points.length,
    community,
    manual,
    street,
    none: noCoord,
    coverage: total ? Number((((points.length - noCoord) / total) * 100).toFixed(1)) : 0,
    updatedAt: getMeta('geo_updated_at'),
    stats,
    points
  };
}

/* 矩阵视图（片区矩阵 / 业态矩阵）：街道 × 业态项目数，按 xmbh 去重，四类口径与盘活台账一致 */
function matrixData(query) {
  const year = query.year ? String(query.year) : '';
  const params = [];
  const where = year ? ' WHERE substr(p.publish_at, 1, 4) = ?' : '';
  if (year) params.push(year);

  /* 同一项目编号多次挂牌只计 1 宗：先按 xmbh 归并，再按街道 / 业态 / 四类状态聚合 */
  const rows = db.prepare(`SELECT p.street_code, p.industry, ${CATEGORY_SQL('p')} category,
      COUNT(*) n, SUM(p.area_mu) area
    FROM (SELECT xmbh, MAX(street_code) street_code, MAX(industry) industry,
        MAX(has_deal) has_deal, MAX(has_terminated) has_terminated, MAX(has_listing) has_listing,
        MAX(area_mu) area_mu, MAX(publish_at) publish_at
      FROM projects GROUP BY xmbh) p${where}
    GROUP BY p.street_code, p.industry, category`).all(...params);

  const known = new Set(INDUSTRIES.map((i) => i.key));
  const extra = rows.some((r) => !known.has(r.industry));
  const industryKeys = [...INDUSTRIES.map((i) => i.key), ...(extra ? ['other'] : [])];
  const emptyCats = () => ({ listed: 0, dealt: 0, terminated: 0, other: 0 });

  const byCode = new Map();
  for (const s of STREETS) {
    byCode.set(s.code, {
      code: s.code, name: s.name, zone: s.zone, synthetic: false,
      projects: 0, ...emptyCats(), area: 0, mix: {}, catMix: {}
    });
  }
  const unknown = {
    code: 'unknown', name: '未归属街道', zone: '源站地址待核', synthetic: true,
    projects: 0, ...emptyCats(), area: 0, mix: {}, catMix: {}
  };
  for (const r of rows) {
    const key = byCode.has(r.street_code) ? r.street_code : 'unknown';
    const s = key === 'unknown' ? unknown : byCode.get(key);
    const ind = known.has(r.industry) ? r.industry : 'other';
    s.projects += r.n;
    s[r.category] += r.n;
    s.area += r.area || 0;
    s.mix[ind] = (s.mix[ind] || 0) + r.n;
    if (!s.catMix[ind]) s.catMix[ind] = emptyCats();
    s.catMix[ind][r.category] += r.n;
  }
  const streets = [...byCode.values()];
  if (unknown.projects) streets.push(unknown);

  const totals = { projects: 0, ...emptyCats(), area: 0, mix: {} };
  for (const s of streets) {
    totals.projects += s.projects;
    for (const c of ['listed', 'dealt', 'terminated', 'other']) totals[c] += s[c];
    totals.area += s.area;
    for (const k of industryKeys) totals.mix[k] = (totals.mix[k] || 0) + (s.mix[k] || 0);
  }
  for (const s of streets) s.area = round(s.area, 1);
  totals.area = round(totals.area, 1);

  const years = db.prepare(`SELECT DISTINCT substr(publish_at,1,4) y FROM projects WHERE publish_at IS NOT NULL ORDER BY y`).all().map((r) => r.y);

  return {
    updatedAt: getMeta('last_sync_at'),
    year,
    years,
    industries: [...INDUSTRIES, ...(extra ? [{ key: 'other', name: '其他业态', color: '#8a93a6' }] : [])],
    streets,
    totals,
    caliber: {
      matrix: '矩阵口径：与盘活台账同一套项目库，按项目编号（xmbh）去重，一个项目只计 1 宗，并按四类互斥状态归类（成交 > 终止 > 挂牌 > 其它）；街道按源站坐落识别，识别不到的单列“未归属街道”；业态按项目资源类型归类；年份按源站挂牌时间（publish_at）动态取值。',
      zone: '片区矩阵：行＝街道，单元格为该街道在所选年份的项目总数，颜色按数量分级；悬停显示挂牌 / 成交 / 终止 / 其它四类计数，四项互斥合计等于单元格项目数。',
      industry: '业态矩阵：行＝街道、列＝业态，单元格为项目数；悬停显示该单元格的四类构成；行合计＝该街道项目数，列合计＝该业态项目数，右下角合计＝全域项目数。'
    }
  };
}

function streetDetail(code) {
  const isUnknown = code === 'unknown';
  const meta = isUnknown ? null : db.prepare('SELECT * FROM streets WHERE code = ?').get(code);
  const s = isUnknown ? null : STREETS.find((x) => x.code === code);
  if (!isUnknown && !meta && !s) return null;
  const cond = isUnknown ? "street_code NOT LIKE '510190%'" : 'street_code = ?';
  const args = isUnknown ? [] : [code];
  const p = db.prepare(`SELECT COUNT(*) n, SUM(area_mu) area, SUM(amount) amount,
      SUM(CASE WHEN has_deal = 1 THEN 1 ELSE 0 END) dealt,
      SUM(CASE WHEN has_deal = 0 AND has_terminated = 1 THEN 1 ELSE 0 END) terminated,
      SUM(CASE WHEN has_deal = 0 AND has_terminated = 0 AND has_listing = 1 THEN 1 ELSE 0 END) listed,
      SUM(CASE WHEN has_deal = 0 AND has_terminated = 0 AND has_listing = 0 THEN 1 ELSE 0 END) other,
      SUM(CASE WHEN has_deal = 0 THEN 1 ELSE 0 END) open, COUNT(DISTINCT village) villages
      FROM projects WHERE ${cond}`).get(...args);
  const d = db.prepare(`SELECT COUNT(*) n,
      SUM(CASE WHEN price_unit IN (${RENT_SQL}) THEN deal_amount ELSE 0 END) rent_amount,
      SUM(CASE WHEN price_unit = ? THEN deal_amount ELSE 0 END) equity_amount,
      SUM(CASE WHEN premium > 0 THEN 1 ELSE 0 END) premium_deals,
      SUM(CASE WHEN premium = 0 THEN 1 ELSE 0 END) base_deals
      FROM deals WHERE ${cond}`).get(EQUITY_UNIT, ...args);
  const mix = db.prepare(`SELECT industry, COUNT(*) n, SUM(area_mu) area FROM projects WHERE ${cond} GROUP BY industry ORDER BY n DESC`).all(...args);
  const top = db.prepare(`SELECT zcfxxid, xmname, industry, area, area_unit, price, price_unit, status,
      has_listing, has_deal, has_terminated, publish_at, image_count, source_url
      FROM projects WHERE ${cond} ORDER BY COALESCE(amount, 0) DESC LIMIT 6`).all(...args)
    .map((r) => ({ ...r, category: categoryOf(r) }));
  const deals = db.prepare(`SELECT id, project_id, xmname, deal_amount, deal_price, price_unit, premium, winner, deal_at
      FROM deals WHERE ${cond} ORDER BY deal_at DESC LIMIT 5`).all(...args);
  /* 点位可定位口径：community/manual 视为可独立打点，其余（街道中心/未落点）为待核 */
  const geoCond = isUnknown ? "p.street_code NOT LIKE '510190%'" : 'p.street_code = ?';
  const g = db.prepare(`SELECT
      SUM(CASE WHEN g.precision IN ('community', 'manual') THEN 1 ELSE 0 END) locatable,
      SUM(CASE WHEN g.precision IN ('community', 'manual') THEN 0 ELSE 1 END) pending,
      SUM(CASE WHEN g.precision = 'community' THEN 1 ELSE 0 END) community,
      SUM(CASE WHEN g.precision = 'manual' THEN 1 ELSE 0 END) manual,
      SUM(CASE WHEN (g.precision IS NULL OR g.precision NOT IN ('community', 'manual')) AND p.has_deal = 1 THEN 1 ELSE 0 END) pending_dealt,
      SUM(CASE WHEN (g.precision IS NULL OR g.precision NOT IN ('community', 'manual')) AND p.has_deal = 0 AND p.has_terminated = 1 THEN 1 ELSE 0 END) pending_terminated,
      SUM(CASE WHEN (g.precision IS NULL OR g.precision NOT IN ('community', 'manual')) AND p.has_deal = 0 AND p.has_terminated = 0 AND p.has_listing = 1 THEN 1 ELSE 0 END) pending_listed,
      SUM(CASE WHEN (g.precision IS NULL OR g.precision NOT IN ('community', 'manual')) AND p.has_deal = 0 AND p.has_terminated = 0 AND p.has_listing = 0 THEN 1 ELSE 0 END) pending_other
    FROM projects p LEFT JOIN project_geo g ON g.project_id = p.zcfxxid WHERE ${geoCond}`).get(...args);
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
    phone: '',
    stats: {
      projects: p.n || 0,
      area: round(p.area, 1),
      amount: round(p.amount, 0),
      listed: p.listed || 0,
      dealt: p.dealt || 0,
      terminated: p.terminated || 0,
      other: p.other || 0,
      open: p.open || 0,
      villages: p.villages || 0,
      deals: d.n || 0,
      rentAmount: round(d.rent_amount, 0),
      equityAmount: round(d.equity_amount, 0),
      premiumDeals: d.premium_deals || 0,
      baseDeals: d.base_deals || 0
    },
    geo: {
      locatable: g?.locatable || 0,
      pending: g?.pending || 0,
      pendingListed: g?.pending_listed || 0,
      pendingDealt: g?.pending_dealt || 0,
      pendingTerminated: g?.pending_terminated || 0,
      pendingOther: g?.pending_other || 0,
      community: g?.community || 0,
      manual: g?.manual || 0,
      total: (g?.locatable || 0) + (g?.pending || 0)
    },
    mix,
    topProjects: top,
    recentDeals: deals,
    policies: policyRows
  };
}

function ledger() {
  const m = metricsPayload();
  const rows = db.prepare(`SELECT p.street_code, p.street, COUNT(*) projects,
      SUM(CASE WHEN p.has_deal = 1 THEN 1 ELSE 0 END) dealt,
      SUM(CASE WHEN p.has_deal = 0 AND p.has_terminated = 1 THEN 1 ELSE 0 END) terminated,
      SUM(CASE WHEN p.has_deal = 0 AND p.has_terminated = 0 AND p.has_listing = 1 THEN 1 ELSE 0 END) listed,
      SUM(CASE WHEN p.has_deal = 0 AND p.has_terminated = 0 AND p.has_listing = 0 THEN 1 ELSE 0 END) other,
      COUNT(DISTINCT CASE WHEN p.village <> '' THEN p.village END) villages,
      SUM(CASE WHEN p.area_mu > 0 AND p.area_mu <= 100000 THEN p.area_mu ELSE 0 END) area
    FROM projects p GROUP BY p.street_code`).all();
  const dealRows = db.prepare(`SELECT street_code, COUNT(*) deals,
      SUM(CASE WHEN price_unit IN (${RENT_SQL}) THEN deal_amount ELSE 0 END) rentAmount,
      SUM(CASE WHEN price_unit = ? THEN deal_amount ELSE 0 END) equityAmount,
      SUM(CASE WHEN premium > 0 THEN 1 ELSE 0 END) premiumDeals
    FROM deals GROUP BY street_code`).all(EQUITY_UNIT);
  const dm = new Map(dealRows.map((r) => [r.street_code, r]));
  const list = STREETS.map((s) => {
    const r = rows.find((x) => x.street_code === s.code) || {};
    const d = dm.get(s.code) || {};
    return {
      code: s.code,
      name: s.name,
      zone: s.zone,
      projects: r.projects || 0,
      listed: r.listed || 0,
      dealt: r.dealt || 0,
      terminated: r.terminated || 0,
      other: r.other || 0,
      villages: r.villages || 0,
      area: round(r.area, 1),
      deals: d.deals || 0,
      rentAmount: round(d.rentAmount, 0),
      equityAmount: round(d.equityAmount, 0),
      premiumDeals: d.premiumDeals || 0
    };
  });
  // 未能归属到 9 个街道的记录单列一行，保证台账合计与项目库一致
  const unknownP = db.prepare(`SELECT COUNT(*) projects,
      SUM(CASE WHEN has_deal = 1 THEN 1 ELSE 0 END) dealt,
      SUM(CASE WHEN has_deal = 0 AND has_terminated = 1 THEN 1 ELSE 0 END) terminated,
      SUM(CASE WHEN has_deal = 0 AND has_terminated = 0 AND has_listing = 1 THEN 1 ELSE 0 END) listed,
      SUM(CASE WHEN has_deal = 0 AND has_terminated = 0 AND has_listing = 0 THEN 1 ELSE 0 END) other,
      COUNT(DISTINCT CASE WHEN village <> '' THEN village END) villages,
      SUM(CASE WHEN area_mu > 0 AND area_mu <= 100000 THEN area_mu ELSE 0 END) area
    FROM projects WHERE street_code NOT LIKE '510190%'`).get();
  const unknownD = db.prepare(`SELECT COUNT(*) deals,
      SUM(CASE WHEN price_unit IN (${RENT_SQL}) THEN deal_amount ELSE 0 END) rentAmount,
      SUM(CASE WHEN price_unit = ? THEN deal_amount ELSE 0 END) equityAmount,
      SUM(CASE WHEN premium > 0 THEN 1 ELSE 0 END) premiumDeals
    FROM deals WHERE street_code NOT LIKE '510190%'`).get(EQUITY_UNIT);
  if (unknownP?.projects) {
    list.push({
      code: 'unknown',
      name: '未归属街道',
      zone: '待属地核实',
      projects: unknownP.projects || 0,
      listed: unknownP.listed || 0,
      dealt: unknownP.dealt || 0,
      terminated: unknownP.terminated || 0,
      other: unknownP.other || 0,
      villages: unknownP.villages || 0,
      area: round(unknownP.area, 1),
      deals: unknownD.deals || 0,
      rentAmount: round(unknownD.rentAmount, 0),
      equityAmount: round(unknownD.equityAmount, 0),
      premiumDeals: unknownD.premiumDeals || 0
    });
  }
  /* 合计直接取统一四类口径，确保与首页、地图、矩阵、街道面板同名指标一致 */
  const totals = {
    projects: m.categories.total,
    listed: m.categories.listed,
    dealt: m.categories.dealt,
    terminated: m.categories.terminated,
    other: m.categories.other,
    villages: m.kpis.villagesCovered,
    area: m.kpis.areaMu,
    deals: m.kpis.dealTotal,
    rentAmount: m.kpis.rentAmount,
    equityAmount: m.kpis.equityAmount,
    premiumDeals: db.prepare('SELECT COUNT(*) c FROM deals WHERE premium > 0').get().c || 0
  };
  const monthly = db.prepare(`SELECT substr(deal_at,1,7) m, COUNT(*) n,
      SUM(CASE WHEN price_unit IN (${RENT_SQL}) THEN deal_amount ELSE 0 END) rent
    FROM deals WHERE deal_at IS NOT NULL GROUP BY m ORDER BY m`).all();
  return { ...m, list, totals, monthly, cutoff: getMeta('data_cutoff_deal') };
}

function statusPayload() {
  const runs = db.prepare('SELECT * FROM sync_runs ORDER BY id DESC LIMIT 12').all();
  const k = metricsPayload().kpis;
  const counts = {
    projects: k.projectTotal,
    listed: k.listed,
    dealt: k.dealt,
    terminated: k.terminated,
    other: k.other,
    deals: k.dealTotal,
    certified: k.certified,
    annCert: k.annCert,
    demands: k.demandTotal,
    demandsPublished: k.demandPublished,
    inquiries: k.inquiries,
    policies: k.policies,
    services: k.services,
    investors: k.investors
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

/** 前台输出：只展示已发布；联系电话作为内部信息留存，不在机会清单公开展示 */
function demandPublic(r) {
  const area = r.area !== null && r.area !== '' && r.area !== undefined
    ? `${r.area}${r.area_unit ? ` ${r.area_unit}` : ''}` : r.area_need;
  const budget = r.price !== null && r.price !== '' && r.price !== undefined
    ? `${r.price}${r.price_unit ? ` ${r.price_unit}` : ''}` : r.budget;
  return { ...r, area_need: area, budget, phone_public: 0, phone: '' };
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

/* ---------------- 坐标修正（后台）：列表 / 人工校准 / 重新地理编码 / 清除 + 审计 ---------------- */
const GEO_PRECISION_NAME = { community: '社区级', street: '街道级', manual: '人工校准', none: '待核' };

const inTfx = (lng, lat) =>
  Number.isFinite(lng) && Number.isFinite(lat) &&
  lng >= TFX_GEO_BOUNDS.minLng && lng <= TFX_GEO_BOUNDS.maxLng &&
  lat >= TFX_GEO_BOUNDS.minLat && lat <= TFX_GEO_BOUNDS.maxLat;

function writeGeoLog(projectId, action, actor, oldRow, next, note) {
  db.prepare(`INSERT INTO geo_logs(project_id, action, actor, old_lng, old_lat, old_precision,
      new_lng, new_lat, new_precision, note, created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)`).run(
    projectId, action, actor || '平台管理员',
    oldRow?.lng ?? null, oldRow?.lat ?? null, oldRow?.precision ?? null,
    next?.lng ?? null, next?.lat ?? null, next?.precision ?? null,
    note || '', new Date().toISOString()
  );
}

function adminGeoList(query) {
  const w = [];
  const params = [];
  if (query.street) { w.push('p.street_code = ?'); params.push(String(query.street)); }
  if (query.precision === 'none') w.push('g.precision IS NULL');
  else if (query.precision) { w.push("COALESCE(g.precision, 'none') = ?"); params.push(String(query.precision)); }
  if (query.q) {
    const like = `%${String(query.q).trim()}%`;
    w.push('(p.xmname LIKE ? OR p.xmbh LIKE ? OR p.address LIKE ? OR p.village LIKE ?)');
    params.push(like, like, like, like);
  }
  const where = w.length ? ` WHERE ${w.join(' AND ')}` : '';
  const rows = db.prepare(`SELECT p.zcfxxid id, p.xmbh, p.xmname name, p.street, p.street_code streetCode,
      p.village, p.address, p.industry, p.status,
      g.lng, g.lat, COALESCE(g.precision, 'none') precision, g.source, g.level,
      g.note, g.updated_by updatedBy, g.updated_at updatedAt
    FROM projects p LEFT JOIN project_geo g ON g.project_id = p.zcfxxid${where}
    ORDER BY CASE COALESCE(g.precision, 'none') WHEN 'manual' THEN 0 WHEN 'street' THEN 1 WHEN 'community' THEN 2 ELSE 3 END,
      p.publish_at DESC LIMIT 500`).all(...params);
  const statRows = db.prepare(`SELECT COALESCE(g.precision, 'none') k, COUNT(*) c
    FROM projects p LEFT JOIN project_geo g ON g.project_id = p.zcfxxid GROUP BY COALESCE(g.precision, 'none')`).all();
  const stats = { all: 0, community: 0, street: 0, manual: 0, none: 0 };
  for (const r of statRows) { stats[r.k] = r.c; stats.all += r.c; }
  return {
    total: rows.length,
    stats,
    items: rows.map((r) => ({
      ...r,
      precisionName: GEO_PRECISION_NAME[r.precision] || r.precision,
      lng: r.lng ?? null,
      lat: r.lat ?? null,
      source: r.source || '',
      note: r.note || '',
      updatedBy: r.updatedBy || ''
    })),
    bounds: TFX_GEO_BOUNDS,
    updatedAt: getMeta('geo_updated_at')
  };
}

function adminGeoSave(projectId, body, actor) {
  const p = db.prepare('SELECT zcfxxid, xmbh, xmname FROM projects WHERE zcfxxid = ?').get(projectId);
  if (!p) return { __status: 404, error: '项目不存在' };
  const note = String(body.note ?? '').trim().slice(0, 200);
  const old = db.prepare('SELECT * FROM project_geo WHERE project_id = ?').get(projectId) || null;

  if (body.clear) {
    db.prepare('DELETE FROM project_geo WHERE project_id = ?').run(projectId);
    writeGeoLog(projectId, '清除坐标', actor, old, null, note);
    setMeta('geo_updated_at', new Date().toISOString());
    return { ok: true, cleared: true, id: projectId, geo: null };
  }

  const lng = Number(body.lng);
  const lat = Number(body.lat);
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) return { __status: 400, error: '请填写有效的经纬度' };
  if (!inTfx(lng, lat)) {
    return {
      __status: 400,
      error: `坐标超出天府新区范围（经度 ${TFX_GEO_BOUNDS.minLng}–${TFX_GEO_BOUNDS.maxLng}，纬度 ${TFX_GEO_BOUNDS.minLat}–${TFX_GEO_BOUNDS.maxLat}），请检查是否填反经纬度`
    };
  }
  const now = new Date().toISOString();
  db.prepare(`INSERT INTO project_geo(project_id, lng, lat, precision, level, score, query_text, source, note, updated_by, updated_at)
      VALUES(?,?,?,'manual',?,0,?,'manual',?,?,?)
    ON CONFLICT(project_id) DO UPDATE SET lng=excluded.lng, lat=excluded.lat, precision='manual',
      level=excluded.level, score=0, query_text=excluded.query_text, source='manual',
      note=excluded.note, updated_by=excluded.updated_by, updated_at=excluded.updated_at`)
    .run(projectId, lng, lat, String(body.level || '人工校准').slice(0, 40),
      String(body.query_text || '后台人工校准').slice(0, 160), note, actor, now);
  writeGeoLog(projectId, '人工校准', actor, old, { lng, lat, precision: 'manual' }, note);
  setMeta('geo_updated_at', now);
  const geo = db.prepare('SELECT lng, lat, precision, level, source, note, updated_by, updated_at FROM project_geo WHERE project_id = ?').get(projectId);
  return { ok: true, id: projectId, geo: { ...geo, precisionName: GEO_PRECISION_NAME[geo.precision] || geo.precision } };
}

function adminGeoLogs(projectId) {
  const rows = db.prepare(`SELECT g.*, p.xmname name FROM geo_logs g LEFT JOIN projects p ON p.zcfxxid = g.project_id
    WHERE g.project_id = ? ORDER BY g.id DESC LIMIT 100`).all(projectId);
  return { items: rows, projectId };
}

async function adminGeoGeocode(projectId, body) {
  const p = db.prepare('SELECT zcfxxid, xmname, street, street_code, village, address FROM projects WHERE zcfxxid = ?').get(projectId);
  if (!p) return { __status: 404, error: '项目不存在' };
  const clean = (v) => String(v || '').replace(/^四川省?/, '').replace(/^成都市?/, '').replace(/^天府新区/, '').replace(/^直管区/, '').replace(/^新区/, '').trim();
  const village = clean(p.village).replace(new RegExp(`^${p.street || ''}`), '').trim();
  const queries = [];
  const custom = String(body.q || '').trim();
  if (custom) queries.push(custom.slice(0, 120));
  /* 天地图对“街道+村/社区”不加市名时匹配更准（加“成都市天府新区”会退回乡镇街道级） */
  if (p.street && village) queries.push(`${p.street}${village}`);
  if (p.street) queries.push(p.street);
  if (village) queries.push(`天府新区${village}`);
  if (p.address) queries.push(/^(四川|成都|天府新区)/.test(p.address) ? p.address.slice(0, 120) : `成都市天府新区${p.address}`.slice(0, 120));
  const center = STREETS.find((s) => s.code === p.street_code) || STREETS.find((s) => s.name === p.street) || null;
  const distKm = (a, b) => {
    const R = 6371;
    const dLat = ((b.lat - a.lat) * Math.PI) / 180;
    const dLng = ((b.lng - a.lng) * Math.PI) / 180;
    const h = Math.sin(dLat / 2) ** 2 + Math.cos((a.lat * Math.PI) / 180) * Math.cos((b.lat * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(h));
  };
  for (const q of [...new Set(queries)]) {
    if (!q) continue;
    let hit = null;
    try {
      hit = await geocode(q);
    } catch {
      hit = null;
    }
    if (!hit) continue;
    if (center && distKm(center, hit) > 20) continue;
    if (!inTfx(hit.lng, hit.lat)) continue;
    const precise = /社区村落|村庄|社区/.test(hit.level || '') && !!village;
    return {
      ok: true,
      lng: hit.lng,
      lat: hit.lat,
      level: hit.level || '',
      score: hit.score || 0,
      query: q,
      precision: precise ? 'community' : 'street',
      precisionName: precise ? '社区级' : '街道级'
    };
  }
  return { __status: 404, error: '按地址未找到匹配坐标，可手动输入经纬度或拖动地图标记' };
}

/* ---------------- 首页数据驾驶舱：近 12 个月四类走势 + 四类存量构成（实时 SQL） ---------------- */
const CATEGORY_ORDER = [
  { key: 'listed', name: '挂牌' },
  { key: 'dealt', name: '成交' },
  { key: 'terminated', name: '终止' },
  { key: 'other', name: '其它' }
];

function dashboardPayload() {
  const m = metricsPayload();
  const now = new Date();
  const months = [];
  for (let i = 11; i >= 0; i--) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
    months.push(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`);
  }
  /* 每个项目按“判定月份”归入四类之一：成交按成交时间、终止按终止公告时间、挂牌/其它按挂牌发布时间。
     全周期四类合计 = 项目总数，互斥不重叠；按北京时间归属月份。 */
  const flow = db.prepare(`WITH b AS (
      SELECT zcfxxid, xmbh, has_deal, has_terminated, has_listing, publish_at,
        ${CATEGORY_SQL('projects')} category
      FROM projects
    ), d AS (SELECT project_id, MAX(deal_at) deal_at FROM deals GROUP BY project_id),
    t AS (SELECT xmbh, MAX(publish_at) terminate_at FROM announcements WHERE category = '006' GROUP BY xmbh)
    SELECT substr(datetime(COALESCE(CASE b.category WHEN 'dealt' THEN d.deal_at WHEN 'terminated' THEN t.terminate_at ELSE b.publish_at END, b.publish_at), '+8 hours'), 1, 7) m,
      b.category category, COUNT(*) c
    FROM b LEFT JOIN d ON d.project_id = b.zcfxxid LEFT JOIN t ON t.xmbh = b.xmbh
    GROUP BY m, b.category`).all();
  const flowMap = new Map(flow.map((r) => [`${r.m}|${r.category}`, r.c]));
  const series = CATEGORY_ORDER.map((c) => ({
    key: c.key,
    name: c.name,
    data: months.map((x) => flowMap.get(`${x}|${c.key}`) || 0)
  }));

  const statusMix = CATEGORY_ORDER.map((c) => ({
    key: c.key,
    name: c.name,
    value: m.categories[c.key]
  }));
  const mixTotal = m.categories.total;

  const span = (a, b) => (a && b ? `${a} 至 ${b}` : '暂无数据');
  const trendCaliber = `四类走势：按项目编号（xmbh）去重，每个项目按其判定月份归入一类——成交按成交公告时间（deals.deal_at）、终止按终止公告时间（006）、挂牌及其它按挂牌发布时间（projects.publish_at）；按北京时间归属月份，统计最近 12 个月，无数据月份计 0。`;
  const mixCaliber = `项目状态构成：按项目编号（xmbh）去重，四项互斥（成交 > 终止 > 挂牌 > 其它），每个项目只归一类，合计等于项目总数 ${m.categories.total} 宗。`;

  return {
    updatedAt: m.updatedAt,
    range: m.range,
    total: m.categories.total,
    dealt: m.categories.dealt,
    investors: m.kpis.investors,
    categories: m.categories,
    trend: {
      months,
      series
    },
    statusMix,
    mixTotal,
    caliber: {
      trend: `${trendCaliber}统计范围：${span(m.range.publishFrom, m.range.publishTo)}；成交范围：${span(m.range.dealFrom, m.range.dealTo)}。`,
      statusMix: mixCaliber
    }
  };
}

/** 后台统一鉴权包装：沿用 x-admin-token，失败抛 401 由上层转 JSON */
const adm = (fn) => (q, params, body, req) => {
  requireAdmin(req);
  return fn(q, params, body || {}, req);
};

export const handlers = {
  'GET /api/overview': () => overview(),
  'GET /api/metrics': () => metricsPayload(),
  'GET /api/dashboard': () => dashboardPayload(),
  'GET /api/map': (q) => mapData(q),
  'GET /api/map/projects': (q) => mapProjects(q),
  'GET /api/map/matrix': (q) => matrixData(q),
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
    const orderG = order.replace(/\bp\./g, '');
    /* 同一项目名称的多次挂牌归并为一条主记录（保留最新），挂牌公告不删除 */
    const total = db.prepare(`SELECT COUNT(DISTINCT p.xmname) c FROM projects p${where}`).get(...params).c;
    const announcements = db.prepare(`SELECT COUNT(*) c FROM projects p${where}`).get(...params).c;
    const multiListingGroups = db.prepare(`SELECT COUNT(*) c FROM (
      SELECT p.xmname FROM projects p${where} GROUP BY p.xmname HAVING COUNT(*) > 1)`).get(...params).c;
    const rows = db.prepare(`WITH f AS (SELECT p.* FROM projects p${where}),
      g AS (SELECT f.*, COUNT(*) OVER (PARTITION BY f.xmname) listing_count,
        ROW_NUMBER() OVER (PARTITION BY f.xmname ORDER BY COALESCE(f.publish_at, f.created_at) DESC, f.xmbh DESC) rn
        FROM f)
      SELECT * FROM g WHERE rn = 1 ORDER BY ${orderG} LIMIT ? OFFSET ?`)
      .all(...params, pageSize, (page - 1) * pageSize).map(projectRow);
    const facets = {
      industries: db.prepare('SELECT industry key, COUNT(*) n FROM projects GROUP BY industry').all(),
      streets: db.prepare('SELECT street_code code, street name, COUNT(*) n FROM projects GROUP BY street_code').all(),
      scales: db.prepare('SELECT scale_band key, COUNT(*) n FROM projects GROUP BY scale_band').all(),
      categories: db.prepare(`SELECT ${CATEGORY_SQL('p')} category, COUNT(*) n FROM projects p${where} GROUP BY category`).all(...params)
    };
    const categories = { total: announcements, listed: 0, dealt: 0, terminated: 0, other: 0 };
    for (const r of facets.categories) categories[r.category] = r.n;
    return {
      total,
      announcements,
      multiListingGroups,
      page,
      pageSize,
      pages: Math.ceil(total / pageSize),
      items: rows,
      facets,
      categories,
      updatedAt: getMeta('last_sync_at'),
      caliber: metricsPayload().caliber
    };
  },
  'GET /api/projects/:id': (q, params) => {
    const row = db.prepare('SELECT * FROM projects WHERE zcfxxid = ?').get(params.id);
    if (!row) return null;
    const detail = parseList(row.detail_json);
    const deal = db.prepare('SELECT * FROM deals WHERE project_id = ? ORDER BY deal_at DESC LIMIT 1').get(params.id);
    const listings = db.prepare(`SELECT zcfxxid, xmbh, publish_at, status, has_deal, price, price_unit
      FROM projects WHERE xmname = ? ORDER BY COALESCE(publish_at, created_at) DESC, xmbh DESC`).all(row.xmname);
    const similar = db.prepare(`SELECT zcfxxid, xmname, street, industry, area, area_unit, price, price_unit, status
      FROM projects WHERE street_code = ? AND industry = ? AND zcfxxid != ? LIMIT 4`).all(row.street_code, row.industry, params.id);
    const announcements = db.prepare(`SELECT id, category, category_name, title, publish_at, source_url
      FROM announcements WHERE xmbh = ? ORDER BY publish_at DESC`).all(row.xmbh);
    const geo = db.prepare('SELECT lng, lat, precision, level, source, note, updated_by, updated_at FROM project_geo WHERE project_id = ?').get(params.id) || null;
    return {
      ...projectRow(row), detail, deal: deal || null, listings, listingCount: listings.length,
      announcements, similar, geo
    };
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
    const total = db.prepare(`SELECT COUNT(*) c FROM demands${where}`).get(...params).c;
    const items = db.prepare(`SELECT * FROM demands${where} ORDER BY COALESCE(updated_at, created_at) DESC LIMIT 60`).all(...params)
      .map(demandPublic);
    const k = metricsPayload().kpis;
    return {
      total,
      items,
      stats: {
        published: k.demandPublished,
        official: k.demandOfficial,
        collected: k.demandCollected,
        manual: k.demandManual,
        draft: k.demandDraft
      },
      caliber: CALIBER.demandPublished
    };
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
    if (!allowInquiry(ip)) return { __status: 429, error: '提交过于频繁，请稍后再试' };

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
    /* 线索池：项目详情对接 / 在线对接统一沉淀（失败不影响受理主流程） */
    try {
      lead.createLead({
        name, phone,
        source: projectId ? '项目' : '在线对接',
        sourceRef: projectId || (demandId ? `demand-${demandId}` : 'general'),
        sourceName: projectName || demandTitle || '在线对接',
        projectId: projectId || '',
        note: message
      }, { actor: '公众提交' });
    } catch { /* 线索沉淀失败不影响对接受理 */ }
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
    const old = db.prepare('SELECT status FROM inquiries WHERE code = ?').get(code);
    const note = String(body.note || '').slice(0, 500);
    const actor = adminActor(req, body);
    const info = db.prepare('UPDATE inquiries SET status = ?, admin_note = ?, handler = ?, updated_at = ? WHERE code = ?')
      .run(status, note, actor, new Date().toISOString(), code);
    if (!info.changes) return { __status: 404, error: '受理编号不存在' };
    audit('inquiry', code, '状态变更', actor, `${old?.status || '—'} → ${status}${note ? `；${note}` : ''}`);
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
    audit('demand', id, action, actor, `${r.title}${old.status !== r.status ? `：${old.status} → ${r.status}` : ''}`);
    return { ok: true, id, status: r.status, action, changed };
  },

  'DELETE /api/admin/demands/:id': (q, params, body, req) => {
    if (req.headers['x-admin-token'] !== config.adminToken) return { __status: 401, error: '管理令牌无效' };
    const id = Number(params.id);
    const old = db.prepare('SELECT id, title, status FROM demands WHERE id = ?').get(id);
    if (!old) return { __status: 404, error: '机会条目不存在' };
    db.prepare('DELETE FROM demands WHERE id = ?').run(id);
    const actor = adminActor(req, body);
    logDemand(id, '删除', actor, `删除「${old.title}」（原状态 ${old.status}）`);
    audit('demand', id, '删除', actor, `删除「${old.title}」（原状态 ${old.status}）`);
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
    const k = metricsPayload().kpis;
    return {
      total: items.length,
      items: items.slice(0, 100),
      all: k.investors,
      totalDeals: k.dealTotal,
      rentAmount: k.rentAmount,
      equityAmount: k.equityAmount,
      dealProjects: k.dealProjects,
      winnerCoverage: k.winnerCoverage,
      scales: SCALE_BANDS.map((b) => b.name),
      updatedAt: getMeta('last_sync_at'),
      caliber: {
        investors: CALIBER.investors,
        dealTotal: CALIBER.dealTotal,
        rentAmount: CALIBER.rentAmount,
        equityAmount: CALIBER.equityAmount
      }
    };
  },
  'GET /api/ledger': () => ledger(),
  'GET /api/status': () => statusPayload(),
  'GET /api/search': (q) => {
    const kw = (q.q || '').trim();
    if (!kw) return { projects: [], policies: [], demands: [], assets: [], scenes: [], roadshows: [] };
    const like = `%${kw}%`;
    const indKey = INDUSTRIES.find((i) => i.name === kw || (kw.length >= 2 && i.name.includes(kw)))?.key;
    return {
      projects: db.prepare(`SELECT zcfxxid id, xmname title, street, industry, status FROM projects
        WHERE xmname LIKE ? OR address LIKE ? OR owner_name LIKE ?${indKey ? ' OR industry = ?' : ''} LIMIT 6`)
        .all(...(indKey ? [like, like, like, indKey] : [like, like, like])),
      policies: db.prepare('SELECT id, title, level FROM policies WHERE title LIKE ? OR summary LIKE ? LIMIT 5').all(like, like),
      demands: db.prepare("SELECT id, title, type FROM demands WHERE title LIKE ? AND NOT (source = '用户提交' AND status IN ('待审核', '已驳回')) LIMIT 4").all(like),
      assets: db.prepare("SELECT code, name, type FROM assets WHERE status = '已发布' AND (name LIKE ? OR code LIKE ? OR address LIKE ? OR village LIKE ?) LIMIT 5")
        .all(like, like, like, like),
      scenes: db.prepare("SELECT id, name, type FROM scenes WHERE status = '已发布' AND (name LIKE ? OR code LIKE ? OR address LIKE ? OR industry LIKE ?) LIMIT 5")
        .all(like, like, like, like),
      roadshows: db.prepare("SELECT id, title, type FROM roadshows WHERE status IN ('报名中','已结束') AND (title LIKE ? OR place LIKE ?) LIMIT 4")
        .all(like, like)
    };
  },
  /* ---------------- 坐标修正后台（复用 admin token 鉴权） ---------------- */
  'GET /api/admin/geo': (q, params, body, req) => {
    if (req.headers['x-admin-token'] !== config.adminToken) return { __status: 401, error: '管理令牌无效' };
    return adminGeoList(q);
  },
  'GET /api/admin/geo/:id/logs': (q, params, body, req) => {
    if (req.headers['x-admin-token'] !== config.adminToken) return { __status: 401, error: '管理令牌无效' };
    return adminGeoLogs(params.id);
  },
  'POST /api/admin/geo/:id': (q, params, body, req) => {
    if (req.headers['x-admin-token'] !== config.adminToken) return { __status: 401, error: '管理令牌无效' };
    return adminGeoSave(params.id, body || {}, adminActor(req, body));
  },
  'POST /api/admin/geo/:id/geocode': async (q, params, body, req) => {
    if (req.headers['x-admin-token'] !== config.adminToken) return { __status: 401, error: '管理令牌无效' };
    return adminGeoGeocode(params.id, body || {});
  },
  /* ---------------- 全景素材：公开检索与受理查询 ---------------- */
  'GET /api/panorama/projects': (q) => {
    const kw = String(q.q || '').trim().slice(0, 40);
    return { items: searchProjects(kw, Math.min(30, Math.max(1, Number(q.limit) || 20))) };
  },
  'GET /api/panorama/uploads/:code': (q, params) => {
    const info = getSubmission(params.code);
    if (!info) return { __status: 404, error: '受理编号不存在' };
    return info;
  },

  /* ---------------- 全景素材：后台审核 ---------------- */
  'GET /api/admin/panorama/summary': (q, params, body, req) => {
    if (req.headers['x-admin-token'] !== config.adminToken) return { __status: 401, error: '管理令牌无效' };
    return summary();
  },
  'GET /api/admin/panorama/submissions': (q, params, body, req) => {
    if (req.headers['x-admin-token'] !== config.adminToken) return { __status: 401, error: '管理令牌无效' };
    const status = ['pending', 'approved', 'rejected', 'deleted'].includes(q.status) ? q.status : '';
    return { items: listSubmissions(status, q.q || '') };
  },
  'POST /api/admin/panorama/submissions/:code/approve': (q, params, body, req) => {
    if (req.headers['x-admin-token'] !== config.adminToken) return { __status: 401, error: '管理令牌无效' };
    const actor = adminActor(req, body);
    const r = approveSubmission(params.code, { note: body?.note || '', actor });
    audit('panorama', params.code, '通过', actor, `素材通过${body?.note ? `；${body.note}` : ''}`);
    return r;
  },
  'POST /api/admin/panorama/submissions/:code/reject': (q, params, body, req) => {
    if (req.headers['x-admin-token'] !== config.adminToken) return { __status: 401, error: '管理令牌无效' };
    const actor = adminActor(req, body);
    const r = rejectSubmission(params.code, { note: body?.note || '', actor, removeFiles: Boolean(body?.removeFiles) });
    audit('panorama', params.code, '驳回', actor, `素材驳回${body?.note ? `；${body.note}` : ''}`);
    return r;
  },
  'DELETE /api/admin/panorama/submissions/:code': (q, params, body, req) => {
    if (req.headers['x-admin-token'] !== config.adminToken) return { __status: 401, error: '管理令牌无效' };
    const actor = adminActor(req, body);
    const r = deleteSubmission(params.code, { actor });
    audit('panorama', params.code, '删除', actor, '删除素材提交记录');
    return r;
  },
  'GET /api/admin/panorama/entries': (q, params, body, req) => {
    if (req.headers['x-admin-token'] !== config.adminToken) return { __status: 401, error: '管理令牌无效' };
    return { items: listEntries() };
  },
  'DELETE /api/admin/panorama/entries/:projectId': (q, params, body, req) => {
    if (req.headers['x-admin-token'] !== config.adminToken) return { __status: 401, error: '管理令牌无效' };
    return deleteEntry(params.projectId, { actor: adminActor(req, body) });
  },
  'GET /api/admin/panorama/logs': (q, params, body, req) => {
    if (req.headers['x-admin-token'] !== config.adminToken) return { __status: 401, error: '管理令牌无效' };
    return { items: listAudit(Math.min(200, Math.max(1, Number(q.limit) || 50))) };
  },

  /* ---------------- 全景拍摄需求（独立受理，不写入 demands） ---------------- */
  'POST /api/panorama-requests': (q, params, body, req) => {
    const ip = String((req.headers['x-forwarded-for'] || '').split(',')[0] || req.socket?.remoteAddress || 'unknown').trim();
    const rate = allowPanoRequest(ip);
    if (!rate.ok) return { __status: 429, error: `提交过于频繁，请约 ${Math.ceil(rate.retryAfter / 60)} 分钟后再试`, retryAfter: rate.retryAfter };
    return createPanoRequest({ body, ip });
  },
  'GET /api/panorama-requests/:code': (q, params) => getPanoRequest(params.code, q.phone),

  'GET /api/admin/panorama-requests': (q, params, body, req) => {
    if (req.headers['x-admin-token'] !== config.adminToken) return { __status: 401, error: '管理令牌无效' };
    return listPanoRequests({ status: q.status || '', q: q.q || '' });
  },
  'POST /api/admin/panorama-requests/:code': (q, params, body, req) => {
    if (req.headers['x-admin-token'] !== config.adminToken) return { __status: 401, error: '管理令牌无效' };
    return updatePanoRequest(params.code, { status: body?.status, note: body?.note || '', actor: adminActor(req, body) });
  },

  /* ================= 最小闭环一期：资产底册 / 场景库 / 路演 / 线索 / 服务金融 / 驾驶舱 ================= */

  /* -------- 公开：资产底册 -------- */
  'GET /api/assets': (q) => asset.publicList(q),
  'GET /api/assets/meta': () => ({
    types: asset.ASSET_TYPES,
    statuses: asset.ASSET_STATUS,
    ownerTypes: asset.OWNER_TYPES,
    idleStates: asset.IDLE_STATES,
    stats: asset.assetStats(),
    streets: STREETS.map((s) => ({ code: s.code, name: s.name }))
  }),
  'GET /api/assets/by-project/:id': (q, params) => ({ item: asset.findByProject(params.id) }),
  'GET /api/assets/report/:code': (q, params) => asset.getReport(params.code, q.phone),
  'GET /api/assets/:code': (q, params) => asset.publicDetail(params.code),

  /* -------- 公开：场景库与 H5 -------- */
  'GET /api/scenes': (q) => scene.publicList(q),
  'GET /api/scenes/:id': (q, params) => scene.publicDetail(params.id),
  'POST /api/scenes/:id/connect': (q, params, body, req) => {
    const guard = rateLimit(clientIp(req), 'scene-connect', 6);
    if (!guard.ok) return { __status: 429, error: `提交过于频繁，请约 ${Math.ceil(guard.retryAfter / 60)} 分钟后再试` };
    return scene.connect(params.id, body || {}, { ip: clientIp(req) });
  },

  /* -------- 公开：路演 -------- */
  'GET /api/roadshows': (q) => roadshow.publicList(q),
  'GET /api/roadshows/:id': (q, params) => roadshow.publicDetail(params.id),
  'POST /api/roadshows/:id/signup': (q, params, body, req) => {
    const guard = rateLimit(clientIp(req), 'roadshow-signup', 6);
    if (!guard.ok) return { __status: 429, error: `报名过于频繁，请约 ${Math.ceil(guard.retryAfter / 60)} 分钟后再试` };
    return roadshow.signup(params.id, body || {}, { ip: clientIp(req) });
  },

  /* -------- 公开：服务代办与轻量金融 -------- */
  'GET /api/assist/overview': () => assist.publicOverview(),
  'POST /api/assist/tickets': (q, params, body, req) => {
    const guard = rateLimit(clientIp(req), 'ticket-create', 5);
    if (!guard.ok) return { __status: 429, error: `提交过于频繁，请约 ${Math.ceil(guard.retryAfter / 60)} 分钟后再试` };
    return assist.createTicket(body || {}, { actor: '公众申请' });
  },
  'GET /api/assist/tickets/:code': (q, params) => assist.getTicket(params.code, q.phone),
  'POST /api/assist/tickets/:code/rate': (q, params, body) => assist.rateTicket(params.code, body || {}),

  /* -------- 公开：盘活驾驶舱 -------- */
  'GET /api/cockpit': (q) => cockpit(q),

  /* -------- 后台：资产 -------- */
  'GET /api/admin/assets': adm((q) => asset.adminList(q)),
  'GET /api/admin/assets/:code': adm((q, p) => asset.adminDetail(p.code)),
  'POST /api/admin/assets': adm((q, p, body, req) => asset.adminSave('', body, actorOf(req, body))),
  'POST /api/admin/assets/migrate': adm((q, p, body, req) => {
    const r = asset.ensureAssetMigration({ actor: actorOf(req, body) });
    return { ok: true, ...r, message: `已同步存量项目，新增 ${r.created} 宗，累计 ${r.total} 宗` };
  }),
  'POST /api/admin/assets/:code': adm((q, p, body, req) => asset.adminSave(p.code, body, actorOf(req, body))),
  'POST /api/admin/assets/:code/status': adm((q, p, body, req) => asset.adminStatus(p.code, body.status, actorOf(req, body))),
  'POST /api/admin/assets/:code/link': adm((q, p, body, req) => asset.adminLink(p.code, body, actorOf(req, body))),
  'POST /api/admin/assets/:code/unlink': adm((q, p, body, req) => asset.adminUnlink(p.code, body.projectId, actorOf(req, body))),
  'DELETE /api/admin/assets/:code': adm((q, p, body, req) => asset.adminDelete(p.code, actorOf(req, body))),
  'GET /api/admin/projects': adm((q) => ({ items: asset.searchProjectsForLink(q.q || '', Math.min(30, Number(q.limit) || 20)) })),

  /* -------- 后台：场景 -------- */
  'GET /api/admin/scenes': adm((q) => scene.adminList(q)),
  'GET /api/admin/scenes/:id': adm((q, p) => scene.adminDetail(p.id)),
  'POST /api/admin/scenes': adm((q, p, body, req) => scene.adminSave('', body, actorOf(req, body))),
  'POST /api/admin/scenes/:id': adm((q, p, body, req) => scene.adminSave(p.id, body, actorOf(req, body))),
  'POST /api/admin/scenes/:id/status': adm((q, p, body, req) => scene.adminStatus(p.id, body.status, actorOf(req, body))),
  'DELETE /api/admin/scenes/:id': adm((q, p, body, req) => scene.adminDelete(p.id, actorOf(req, body))),
  'GET /api/admin/scene-options': adm(() => ({ items: scene.sceneOptions() })),

  /* -------- 后台：路演 -------- */
  'GET /api/admin/roadshows': adm((q) => roadshow.adminList(q)),
  'GET /api/admin/roadshows/:id': adm((q, p) => roadshow.adminDetail(p.id)),
  'POST /api/admin/roadshows': adm((q, p, body, req) => roadshow.adminSave('', body, actorOf(req, body))),
  'POST /api/admin/roadshows/:id': adm((q, p, body, req) => roadshow.adminSave(p.id, body, actorOf(req, body))),
  'POST /api/admin/roadshows/:id/status': adm((q, p, body, req) => roadshow.adminStatus(p.id, body.status, actorOf(req, body))),
  'DELETE /api/admin/roadshows/:id': adm((q, p, body, req) => roadshow.adminDelete(p.id, actorOf(req, body))),
  'POST /api/admin/roadshow-signups/:code': adm((q, p, body, req) => roadshow.adminSignupStatus(p.code, body.status, actorOf(req, body))),

  /* -------- 后台：线索池 -------- */
  'GET /api/admin/leads': adm((q) => lead.listLeads(q)),
  'GET /api/admin/leads/:id': adm((q, p) => lead.getLead(p.id)),
  'POST /api/admin/leads/:id': adm((q, p, body, req) => lead.updateLead(p.id, body, actorOf(req, body))),
  'POST /api/admin/leads/:id/follow': adm((q, p, body, req) => lead.addFollow(p.id, body, actorOf(req, body))),

  /* -------- 后台：服务机构 / 服务目录 / 工单 / 金融产品 -------- */
  'GET /api/admin/orgs': adm(() => ({ ...assist.adminOrgs(), orgOptions: assist.orgOptions() })),
  'POST /api/admin/orgs': adm((q, p, body, req) => assist.saveOrg('', body, actorOf(req, body))),
  'POST /api/admin/orgs/:id': adm((q, p, body, req) => assist.saveOrg(p.id, body, actorOf(req, body))),
  'GET /api/admin/service-items': adm(() => ({ ...assist.adminServiceItems(), orgOptions: assist.orgOptions() })),
  'POST /api/admin/service-items': adm((q, p, body, req) => assist.saveServiceItem('', body, actorOf(req, body))),
  'POST /api/admin/service-items/:id': adm((q, p, body, req) => assist.saveServiceItem(p.id, body, actorOf(req, body))),
  'DELETE /api/admin/service-items/:id': adm((q, p, body, req) => assist.deleteServiceItem(p.id, actorOf(req, body))),
  'GET /api/admin/finance': adm(() => assist.adminFinance()),
  'POST /api/admin/finance': adm((q, p, body, req) => assist.saveFinance('', body, actorOf(req, body))),
  'POST /api/admin/finance/:id': adm((q, p, body, req) => assist.saveFinance(p.id, body, actorOf(req, body))),
  'DELETE /api/admin/finance/:id': adm((q, p, body, req) => assist.deleteFinance(p.id, actorOf(req, body))),
  'GET /api/admin/tickets': adm((q) => ({ ...assist.adminTickets(q), orgOptions: assist.orgOptions() })),
  'GET /api/admin/tickets/:code': adm((q, p) => assist.adminTicketDetail(p.code)),
  'POST /api/admin/tickets': adm((q, p, body, req) => assist.createTicket(body, { actor: actorOf(req, body) })),
  'POST /api/admin/tickets/:code/assign': adm((q, p, body, req) => assist.assignTicket(p.code, body, actorOf(req, body))),
  'POST /api/admin/tickets/:code/progress': adm((q, p, body, req) => assist.progressTicket(p.code, body, actorOf(req, body))),

  /* -------- 后台：统一操作日志与综合受理（待办） -------- */
  'GET /api/admin/audit-logs': adm((q) => ({
    items: listAuditLogs({ entity: q.entity || '', q: q.q || '', limit: Number(q.limit) || 80 })
  })),
  'GET /api/admin/ops-summary': adm(() => {
    const q = queueSummary({ limit: 5 });
    return {
      /* 兼容既有回归口径 */
      assetsPending: q.pending.byType.asset,
      scenesDraft: q.pending.byType.scene,
      roadshowsOpen: db.prepare("SELECT COUNT(*) c FROM roadshows WHERE status = '报名中'").get().c || 0,
      signupsPending: q.pending.byType.signup,
      leadsNew: q.pending.byType.lead,
      ticketsPending: q.pending.byType.ticket,
      ticketsDone: db.prepare("SELECT COUNT(*) c FROM tickets WHERE status = '已完成'").get().c || 0,
      ...q
    };
  }),
  'GET /api/admin/queue': adm((q) => queueSummary(q)),
  'POST /api/admin/queue/:module/:key': adm((q, p, body, req) =>
    queueUpdate(p.module, p.key, body || {}, actorOf(req, body))),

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
