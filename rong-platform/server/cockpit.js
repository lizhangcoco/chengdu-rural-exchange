/* 盘活驾驶舱：主链路漏斗、资产/场景/路演/线索/工单/成交同源计数，支持日期与街道维度 */
import db from './db.js';
import { STREETS } from './geo.js';
import { clean } from './domain.js';

export const CALIBER2 = {
  assets: '资产入库：资产底册中全部资产（含待审核、已发布、已下架），按资产码去重；存量项目迁移为一宗项目一宗资产，后台合并多个 xmbh 后资产数会少于项目数。',
  assetsPublished: '已发布资产：状态为“已发布”且在资产底册公开展示的资产数。',
  assetsPending: '待审核资产：公众上报或后台新增后尚未审核的资产数，前台不可见。',
  scenes: '场景发布：状态为“已发布”的招商场景数，按场景编码去重；一个场景可关联一个资产或一个交易项目。',
  roadshows: '路演场次：状态为“报名中”“已结束”的路演活动场次；草稿与已下架不计入。',
  signups: '路演报名：路演报名记录数（不含已拒绝），每场活动同手机号仅计一次。',
  leads: '线索：场景“我要对接”、项目对接、路演报名等渠道统一沉淀的线索数，按线索号去重；线索池仅后台可见。',
  leadsSigned: '已签约线索：招商工作台中阶段为“已签约”的线索数，作为成交回填的补充口径。',
  tickets: '服务工单：咨询、代办、评估、法律、金融五类工单总数，含各状态。',
  ticketsDone: '已完成工单：状态为“已完成”的工单数，可被申请人评价。',
  deals: '成交回填：交易成交项目数（按项目编号去重）与已签约线索数之和；交易成交来自现有交易报表口径，未改变历史数据。',
  projects: '交易项目：沿用现有全站口径，按项目编号 xmbh 去重，四项互斥（挂牌/成交/终止/其它）合计等于项目总数。',
  range: '统计区间按各业务记录的创建/发布时间过滤：资产按入库时间、场景按发布时间、路演按开始时间、线索与工单按创建时间、成交按成交时间；不选日期即为全部累计。',
  street: '街道维度按资产/场景所属街道统计；线索、工单按关联的场景、资产或项目所在街道归属；路演为区级活动，不按街道拆分。'
};

const inRange = (col, from, to, params) => {
  const w = [];
  if (from) { w.push(`substr(${col}, 1, 10) >= ?`); params.push(from); }
  if (to) { w.push(`substr(${col}, 1, 10) <= ?`); params.push(to); }
  return w;
};

const one = (sql, ...params) => {
  const r = db.prepare(sql).get(...params);
  return r || {};
};

const groupCount = (sql, ...params) => db.prepare(sql).all(...params).map((r) => ({ name: r.k || '未标注', value: r.n || 0 }));

function leadStreetExpr() {
  return `(EXISTS (SELECT 1 FROM scenes s WHERE s.id = l.scene_id AND s.street_code = ?)
    OR EXISTS (SELECT 1 FROM assets a WHERE a.code = l.asset_code AND a.street_code = ?)
    OR EXISTS (SELECT 1 FROM projects p WHERE p.zcfxxid = l.project_id AND p.street_code = ?))`;
}

function ticketStreetExpr() {
  return `(EXISTS (SELECT 1 FROM scenes s WHERE s.id = t.scene_id AND s.street_code = ?)
    OR EXISTS (SELECT 1 FROM assets a WHERE a.code = t.asset_code AND a.street_code = ?)
    OR EXISTS (SELECT 1 FROM projects p WHERE p.zcfxxid = t.project_id AND p.street_code = ?))`;
}

export function cockpit(query = {}) {
  const from = clean(query.from, 10);
  const to = clean(query.to, 10);
  const streetCode = clean(query.street, 20);
  const street = STREETS.find((s) => s.code === streetCode || s.name === streetCode) || null;

  /* ---- 资产 ---- */
  const aW = [];
  const aP = [];
  if (street) { aW.push('street_code = ?'); aP.push(street.code); }
  aW.push(...inRange('created_at', from, to, aP));
  const aw = aW.length ? ` WHERE ${aW.join(' AND ')}` : '';
  const assetAll = one(`SELECT COUNT(*) total,
      SUM(CASE WHEN status = '已发布' THEN 1 ELSE 0 END) published,
      SUM(CASE WHEN status = '待审核' THEN 1 ELSE 0 END) pending,
      SUM(CASE WHEN lng IS NOT NULL AND lat IS NOT NULL THEN 1 ELSE 0 END) geo
    FROM assets${aw}`, ...aP);

  /* ---- 场景 ---- */
  const sW = ["status = '已发布'"];
  const sP = [];
  if (street) { sW.push('street_code = ?'); sP.push(street.code); }
  sW.push(...inRange('COALESCE(publish_at, created_at)', from, to, sP));
  const sw = ` WHERE ${sW.join(' AND ')}`;
  const scenePublished = one(`SELECT COUNT(*) c FROM scenes${sw}`, ...sP).c || 0;
  const sceneDraft = one(`SELECT COUNT(*) c FROM scenes WHERE status = '草稿'${street ? ' AND street_code = ?' : ''}`,
    ...(street ? [street.code] : [])).c || 0;

  /* ---- 路演 ---- */
  const rW = ["status IN ('报名中','已结束')"];
  const rP = [];
  rW.push(...inRange('start_at', from, to, rP));
  const roadshows = one(`SELECT COUNT(*) c FROM roadshows WHERE ${rW.join(' AND ')}`, ...rP).c || 0;
  const signups = one(`SELECT COUNT(*) c FROM roadshow_signups rs JOIN roadshows r ON r.id = rs.roadshow_id
    WHERE r.status IN ('报名中','已结束') AND rs.status <> ?${from ? " AND substr(rs.created_at,1,10) >= ?" : ''}${to ? " AND substr(rs.created_at,1,10) <= ?" : ''}`,
    '已拒绝', ...(from ? [from] : []), ...(to ? [to] : [])).c || 0;

  /* ---- 线索 ---- */
  const lW = [];
  const lP = [];
  if (street) { lW.push(leadStreetExpr()); lP.push(street.code, street.code, street.code); }
  lW.push(...inRange('created_at', from, to, lP));
  const lw = lW.length ? ` WHERE ${lW.join(' AND ')}` : '';
  const leadTotal = one(`SELECT COUNT(*) c FROM leads l${lw}`, ...lP).c || 0;
  const leadsSigned = one(`SELECT COUNT(*) c FROM leads l${lw ? `${lw} AND` : ' WHERE'} l.stage = '已签约'`, ...lP).c || 0;
  const leadStages = groupCount(`SELECT stage k, COUNT(*) n FROM leads l${lw} GROUP BY stage`, ...lP);
  const leadSources = groupCount(`SELECT source k, COUNT(*) n FROM leads l${lw} GROUP BY source`, ...lP);

  /* ---- 工单 ---- */
  const tW = [];
  const tP = [];
  if (street) { tW.push(ticketStreetExpr()); tP.push(street.code, street.code, street.code); }
  tW.push(...inRange('created_at', from, to, tP));
  const tw = tW.length ? ` WHERE ${tW.join(' AND ')}` : '';
  const ticketTotal = one(`SELECT COUNT(*) c FROM tickets t${tw}`, ...tP).c || 0;
  const ticketsDone = one(`SELECT COUNT(*) c FROM tickets t${tw ? `${tw} AND` : ' WHERE'} t.status = '已完成'`, ...tP).c || 0;
  const ratingAvg = one(`SELECT AVG(rating) a FROM tickets t${tw}${tw ? ' AND' : ' WHERE'} t.rating IS NOT NULL`, ...tP).a;
  const ticketStatus = groupCount(`SELECT status k, COUNT(*) n FROM tickets t${tw} GROUP BY status`, ...tP);
  const ticketTypes = groupCount(`SELECT type k, COUNT(*) n FROM tickets t${tw} GROUP BY type`, ...tP);

  /* ---- 成交（交易报表口径 + 已签约线索） ---- */
  const dW = [];
  const dP = [];
  dW.push(...inRange('deal_at', from, to, dP));
  const dw = dW.length ? ` WHERE ${dW.join(' AND ')}` : '';
  const deal = one(`SELECT COUNT(*) c, COUNT(DISTINCT xmbh) p, SUM(COALESCE(deal_amount, 0)) amt FROM deals${dw}`, ...dP);
  const deals = (deal.c || 0) + leadsSigned;

  /* ---- 现有交易报表（下钻） ---- */
  const proj = one(`SELECT COUNT(DISTINCT NULLIF(xmbh, '')) total,
      SUM(CASE WHEN has_deal = 1 THEN 1 ELSE 0 END) dealt,
      SUM(CASE WHEN has_deal = 0 AND has_terminated = 1 THEN 1 ELSE 0 END) terminated,
      SUM(CASE WHEN has_deal = 0 AND has_terminated = 0 AND has_listing = 1 THEN 1 ELSE 0 END) listed,
      SUM(CASE WHEN has_deal = 0 AND has_terminated = 0 AND has_listing = 0 THEN 1 ELSE 0 END) other
    FROM projects`);

  const assetTypes = groupCount(`SELECT type k, COUNT(*) n FROM assets${aw} GROUP BY type`, ...aP);
  const assetStatus = groupCount(`SELECT status k, COUNT(*) n FROM assets${aw} GROUP BY status`, ...aP);
  const sceneTypes = groupCount(`SELECT type k, COUNT(*) n FROM scenes${sw} GROUP BY type`, ...sP);
  const roadshowTypes = groupCount(`SELECT type k, COUNT(*) n FROM roadshows WHERE ${rW.join(' AND ')} GROUP BY type`, ...rP);

  /* ---- 街道维度 ---- */
  const streetRows = STREETS.map((s) => {
    const a = one("SELECT COUNT(*) c, SUM(CASE WHEN status = '已发布' THEN 1 ELSE 0 END) p FROM assets WHERE street_code = ?", s.code);
    const sc = one("SELECT COUNT(*) c FROM scenes WHERE status = '已发布' AND street_code = ?", s.code).c || 0;
    const ld = one(`SELECT COUNT(*) c FROM leads l WHERE ${leadStreetExpr()}`, s.code, s.code, s.code).c || 0;
    const tk = one(`SELECT COUNT(*) c FROM tickets t WHERE ${ticketStreetExpr()}`, s.code, s.code, s.code).c || 0;
    return {
      code: s.code, name: s.name, zone: s.zone,
      assets: a.c || 0, assetsPublished: a.p || 0,
      scenes: sc, leads: ld, tickets: tk
    };
  });

  /* ---- 近 12 个月走势 ---- */
  const months = [];
  const now = new Date();
  for (let i = 11; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    months.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
  }
  const monthly = months.map((m) => ({
    m,
    assets: one("SELECT COUNT(*) c FROM assets WHERE substr(created_at, 1, 7) = ?", m).c || 0,
    scenes: one("SELECT COUNT(*) c FROM scenes WHERE status = '已发布' AND substr(COALESCE(publish_at, created_at), 1, 7) = ?", m).c || 0,
    leads: one('SELECT COUNT(*) c FROM leads WHERE substr(created_at, 1, 7) = ?', m).c || 0
  }));

  const kpis = {
    assets: assetAll.total || 0,
    assetsPublished: assetAll.published || 0,
    assetsPending: assetAll.pending || 0,
    assetsGeo: assetAll.geo || 0,
    scenes: scenePublished,
    scenesDraft: sceneDraft,
    roadshows,
    signups,
    leads: leadTotal,
    leadsSigned,
    tickets: ticketTotal,
    ticketsDone,
    deals,
    dealAmount: deal.amt || 0,
    dealsTrade: deal.p || 0,
    rating: ratingAvg ? Math.round(ratingAvg * 10) / 10 : null,
    projects: {
      total: proj.total || 0,
      listed: proj.listed || 0,
      dealt: proj.dealt || 0,
      terminated: proj.terminated || 0,
      other: proj.other || 0
    }
  };

  const funnelSteps = [
    { key: 'assets', label: '资产入库', value: kpis.assets, tip: CALIBER2.assets },
    { key: 'scenes', label: '场景发布', value: kpis.scenes, tip: CALIBER2.scenes },
    { key: 'roadshows', label: '路演活动', value: kpis.roadshows, tip: CALIBER2.roadshows },
    { key: 'leads', label: '线索沉淀', value: kpis.leads, tip: CALIBER2.leads },
    { key: 'tickets', label: '服务工单', value: kpis.tickets, tip: CALIBER2.tickets },
    { key: 'deals', label: '成交回填', value: kpis.deals, tip: CALIBER2.deals }
  ];
  const funnel = funnelSteps.map((s, i) => ({
    ...s,
    rate: i === 0 ? null : (funnelSteps[i - 1].value ? Math.round((s.value / funnelSteps[i - 1].value) * 1000) / 10 : null),
    rateOfAssets: kpis.assets ? Math.round((s.value / kpis.assets) * 1000) / 10 : null
  }));

  return {
    range: { from, to, label: from || to ? `${from || '起'} 至 ${to || '今'}` : '全部累计' },
    street: street ? { code: street.code, name: street.name } : null,
    kpis,
    funnel,
    assetTypes,
    assetStatus,
    sceneTypes,
    roadshowTypes,
    leadStages,
    leadSources,
    ticketStatus,
    ticketTypes,
    byStreet: streetRows,
    monthly,
    updatedAt: new Date().toISOString(),
    caliber: CALIBER2
  };
}
