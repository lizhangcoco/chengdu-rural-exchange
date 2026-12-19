import { getState } from './store.js';
import { config } from './config.js';
import { STREETS, INDUSTRIES, SCALE_BANDS, ZCGLTYPE_NAME, scaleBand } from './geo.js';

const round = (n, d = 2) => (Number.isFinite(+n) ? +(+n).toFixed(d) : 0);
const asList = (v) => {
  if (Array.isArray(v)) return v;
  try {
    return JSON.parse(v || '[]');
  } catch {
    return [];
  }
};
const ts = (v) => (v ? Date.parse(v) || 0 : 0);
const num = (v) => (Number.isFinite(+v) ? +v : 0);

function matchProject(p, q = {}) {
  const { street, industry, scale, status, q: kw, year, key } = q;
  if (street && p.street_code !== street) return false;
  if (industry && p.industry !== industry) return false;
  if (scale && p.scale_band !== scale) return false;
  if (status === 'open' && Number(p.has_deal) === 1) return false;
  if (status === 'dealt' && Number(p.has_deal) !== 1) return false;
  if (status === 'key' && Number(p.is_key) !== 1) return false;
  if (key === '1' && Number(p.is_key) !== 1) return false;
  if (year && String(p.publish_at || '').slice(0, 4) !== String(year)) return false;
  if (kw) {
    const text = `${p.xmname || ''}${p.address || ''}${p.owner_name || ''}${p.village || ''}`;
    const indKey = INDUSTRIES.find((i) => i.name === kw || (kw.length >= 2 && i.name.includes(kw)))?.key;
    if (!text.includes(kw) && !(indKey && p.industry === indKey)) return false;
  }
  return true;
}

function projectRow(r) {
  const { detail, ...rest } = r;
  return {
    ...rest,
    images: asList(r.images),
    zcgltypeName: ZCGLTYPE_NAME[r.zcgltype] || '其他资源',
    publishDate: String(r.publish_at || '').slice(0, 10)
  };
}

const sortProjects = (list, sort) => {
  const s = [...list];
  if (sort === 'area') s.sort((a, b) => num(b.area_mu) - num(a.area_mu));
  else if (sort === 'amount') s.sort((a, b) => num(b.amount) - num(a.amount));
  else if (sort === 'price') s.sort((a, b) => num(b.price) - num(a.price));
  else s.sort((a, b) => ts(b.publish_at || b.created_at) - ts(a.publish_at || a.created_at));
  return s;
};

export function overview() {
  const { projects, deals, meta } = getState();
  const total = projects.length;
  const dealt = projects.filter((p) => Number(p.has_deal) === 1).length;
  const area = projects.reduce((a, p) => a + num(p.area_mu), 0);
  const amount = projects.reduce((a, p) => a + num(p.amount), 0);
  const streetsSet = new Set(projects.filter((p) => String(p.street_code || '').startsWith('510190')).map((p) => p.street_code));
  const villages = new Set(projects.map((p) => p.village).filter(Boolean));

  const dealAmount = deals.reduce((a, d) => a + num(d.deal_amount), 0);
  const listAmount = deals.reduce((a, d) => a + num(d.list_amount), 0);
  const premiumDeals = deals.filter((d) => num(d.premium) > 0);
  const avgPremium = premiumDeals.length ? premiumDeals.reduce((a, d) => a + num(d.premium), 0) / premiumDeals.length : 0;
  const maxPremium = deals.reduce((a, d) => Math.max(a, num(d.premium)), 0);
  const gain = deals.reduce((a, d) => a + (num(d.deal_amount) > num(d.list_amount) ? num(d.deal_amount) - num(d.list_amount) : 0), 0);

  const byIndustry = INDUSTRIES.map((i) => {
    const rows = projects.filter((p) => p.industry === i.key);
    return rows.length ? {
      industry: i.key,
      name: i.name,
      n: rows.length,
      area: round(rows.reduce((a, p) => a + num(p.area_mu), 0), 1),
      amount: round(rows.reduce((a, p) => a + num(p.amount), 0), 0)
    } : null;
  }).filter(Boolean).sort((a, b) => b.n - a.n);

  const byStreetMap = new Map();
  for (const p of projects) {
    const key = p.street_code;
    const cur = byStreetMap.get(key) || { street_code: key, street: p.street, n: 0 };
    cur.n += 1;
    byStreetMap.set(key, cur);
  }
  const byStreet = [...byStreetMap.values()].sort((a, b) => b.n - a.n);

  const recentProjects = sortProjects(projects, 'publish').slice(0, 6).map((p) => ({
    zcfxxid: p.zcfxxid, xmname: p.xmname, street: p.street, industry: p.industry,
    area: p.area, area_unit: p.area_unit, price: p.price, price_unit: p.price_unit,
    publish_at: p.publish_at, status: p.status, has_deal: p.has_deal, image_count: p.image_count
  }));

  const recentDeals = [...deals].sort((a, b) => ts(b.deal_at) - ts(a.deal_at)).slice(0, 6).map((d) => ({
    id: d.id, project_id: d.project_id, xmname: d.xmname, street: d.street, industry: d.industry,
    deal_amount: d.deal_amount, deal_price: d.deal_price, price_unit: d.price_unit,
    premium: d.premium, winner: d.winner, deal_at: d.deal_at
  }));

  const monthMap = new Map();
  for (const d of deals) {
    if (!d.deal_at) continue;
    const m = String(d.deal_at).slice(0, 7);
    const cur = monthMap.get(m) || { m, n: 0, amount: 0 };
    cur.n += 1;
    cur.amount += num(d.deal_amount);
    monthMap.set(m, cur);
  }
  const monthly = [...monthMap.values()].sort((a, b) => (a.m < b.m ? -1 : 1))
    .map((x) => ({ ...x, amount: round(x.amount, 2) }));

  return {
    updatedAt: meta.last_sync_at,
    dataCutoff: { publish: meta.data_cutoff_publish, deal: meta.data_cutoff_deal },
    kpis: {
      projectTotal: total,
      projectOpen: total - dealt,
      dealt,
      dealRate: total ? round((dealt / total) * 100, 1) : 0,
      areaMu: round(area, 1),
      streetsCovered: streetsSet.size,
      villagesCovered: villages.size,
      dealTotal: deals.length,
      dealAmount: round(dealAmount, 0),
      listAmount: round(listAmount, 0),
      avgPremium: round(avgPremium, 2),
      premiumCount: premiumDeals.length,
      premiumShare: deals.length ? round((premiumDeals.length / deals.length) * 100, 1) : 0,
      maxPremium: round(maxPremium, 2),
      gainEstimate: round(gain, 0)
    },
    byIndustry,
    byStreet,
    recentProjects,
    recentDeals,
    monthly
  };
}

export function mapData(q = {}) {
  const { projects, deals, meta } = getState();
  const rows = projects.filter((p) => matchProject(p, q));
  const dealRows = deals.filter((d) => {
    if (q.year && String(d.deal_at || '').slice(0, 4) !== String(q.year)) return false;
    if (q.industry && d.industry !== q.industry) return false;
    if (q.street && d.street_code !== q.street) return false;
    return true;
  });

  const years = [...new Set(projects.map((p) => String(p.publish_at || '').slice(0, 4)).filter(Boolean))].sort();

  const list = STREETS.map((s) => {
    const ps = rows.filter((p) => p.street_code === s.code);
    const ds = dealRows.filter((d) => d.street_code === s.code);
    const premiumDeals = ds.filter((d) => num(d.premium) > 0);
    const mix = {};
    for (const p of ps) mix[p.industry] = (mix[p.industry] || 0) + 1;
    return {
      code: s.code,
      name: s.name,
      lng: s.lng,
      lat: s.lat,
      zone: s.zone,
      industries: s.industries,
      tags: s.tags,
      projects: ps.length,
      area: round(ps.reduce((a, p) => a + num(p.area_mu), 0), 1),
      amount: round(ps.reduce((a, p) => a + num(p.amount), 0), 0),
      dealt: ps.filter((p) => Number(p.has_deal) === 1).length,
      open: ps.filter((p) => Number(p.has_deal) !== 1).length,
      deals: ds.length,
      dealAmount: round(ds.reduce((a, d) => a + num(d.deal_amount), 0), 0),
      premium: premiumDeals.length
        ? round(premiumDeals.reduce((a, d) => a + num(d.premium), 0) / premiumDeals.length, 2)
        : 0,
      mix
    };
  });

  return {
    updatedAt: meta.last_sync_at,
    years,
    industries: INDUSTRIES,
    streets: list,
    maxProjects: Math.max(1, ...list.map((s) => s.projects)),
    maxAmount: Math.max(1, ...list.map((s) => s.amount)),
    maxDealAmount: Math.max(1, ...list.map((s) => s.dealAmount)),
    zones: STREETS.map((s) => ({ code: s.code, name: s.zone, lng: s.lng, lat: s.lat, street: s.name }))
  };
}

export function streetDetail(code) {
  const { projects, deals, streets, policies } = getState();
  const s = STREETS.find((x) => x.code === code);
  const meta = streets.find((x) => x.code === code);
  if (!s && !meta) return null;

  const ps = projects.filter((p) => p.street_code === code);
  const ds = deals.filter((d) => d.street_code === code);
  const premiumDeals = ds.filter((d) => num(d.premium) > 0);
  const gain = ds.reduce((a, d) => a + (num(d.deal_amount) > num(d.list_amount) ? num(d.deal_amount) - num(d.list_amount) : 0), 0);

  const mixMap = new Map();
  for (const p of ps) {
    const cur = mixMap.get(p.industry) || { industry: p.industry, n: 0, area: 0 };
    cur.n += 1;
    cur.area += num(p.area_mu);
    mixMap.set(p.industry, cur);
  }
  const mix = [...mixMap.values()].sort((a, b) => b.n - a.n).map((x) => ({ ...x, area: round(x.area, 1) }));

  const topProjects = [...ps].sort((a, b) => num(b.amount) - num(a.amount)).slice(0, 6).map((p) => ({
    zcfxxid: p.zcfxxid, xmname: p.xmname, industry: p.industry, area: p.area, area_unit: p.area_unit,
    price: p.price, price_unit: p.price_unit, status: p.status, has_deal: p.has_deal,
    publish_at: p.publish_at, image_count: p.image_count
  }));

  const recentDeals = [...ds].sort((a, b) => ts(b.deal_at) - ts(a.deal_at)).slice(0, 5).map((d) => ({
    id: d.id, project_id: d.project_id, xmname: d.xmname, deal_amount: d.deal_amount,
    deal_price: d.deal_price, price_unit: d.price_unit, premium: d.premium, winner: d.winner, deal_at: d.deal_at
  }));

  const policyRows = policies
    .filter((pol) => {
      const list = asList(pol.streets);
      return !list.length || list.includes(code);
    })
    .slice(0, 6)
    .map(({ streets: _streets, ...rest }) => rest);

  return {
    code,
    name: meta?.name || s.name,
    zone: meta?.zone || s.zone,
    intro: meta?.intro || s.intro,
    focus: meta?.focus || s.focus,
    tags: asList(meta?.tags),
    industries: asList(meta?.industries),
    contact: meta?.contact || '成都农村产权交易所天府新区分公司',
    phone: meta?.phone || '028-64572723',
    stats: {
      projects: ps.length,
      area: round(ps.reduce((a, p) => a + num(p.area_mu), 0), 1),
      amount: round(ps.reduce((a, p) => a + num(p.amount), 0), 0),
      dealt: ps.filter((p) => Number(p.has_deal) === 1).length,
      open: ps.filter((p) => Number(p.has_deal) !== 1).length,
      villages: new Set(ps.map((p) => p.village).filter(Boolean)).size,
      deals: ds.length,
      dealAmount: round(ds.reduce((a, d) => a + num(d.deal_amount), 0), 0),
      avgPremium: premiumDeals.length ? round(premiumDeals.reduce((a, d) => a + num(d.premium), 0) / premiumDeals.length, 2) : 0,
      maxPremium: round(ds.reduce((a, d) => Math.max(a, num(d.premium)), 0), 2),
      gain: round(gain, 0)
    },
    mix,
    topProjects,
    recentDeals,
    policies: policyRows
  };
}

export function ledger() {
  const { projects, deals, meta } = getState();
  const list = STREETS.map((s) => {
    const ps = projects.filter((p) => p.street_code === s.code);
    const ds = deals.filter((d) => d.street_code === s.code);
    const premiumDeals = ds.filter((d) => num(d.premium) > 0);
    return {
      code: s.code,
      name: s.name,
      zone: s.zone,
      projects: ps.length,
      villages: new Set(ps.map((p) => p.village).filter(Boolean)).size,
      area: round(ps.reduce((a, p) => a + num(p.area_mu), 0), 1),
      amount: round(ps.reduce((a, p) => a + num(p.amount), 0), 0),
      deals: ds.length,
      dealAmount: round(ds.reduce((a, d) => a + num(d.deal_amount), 0), 0),
      avgPremium: premiumDeals.length ? round(premiumDeals.reduce((a, d) => a + num(d.premium), 0) / premiumDeals.length, 2) : 0,
      maxPremium: round(ds.reduce((a, d) => Math.max(a, num(d.premium)), 0), 2),
      gain: round(ds.reduce((a, d) => a + (num(d.deal_amount) > num(d.list_amount) ? num(d.deal_amount) - num(d.list_amount) : 0), 0), 0)
    };
  });

  const totals = list.reduce((a, x) => ({
    projects: a.projects + x.projects,
    deals: a.deals + x.deals,
    dealAmount: a.dealAmount + x.dealAmount,
    gain: a.gain + x.gain
  }), { projects: 0, deals: 0, dealAmount: 0, gain: 0 });

  const unknownPs = projects.filter((p) => !String(p.street_code || '').startsWith('510190'));
  const unknownDs = deals.filter((d) => !String(d.street_code || '').startsWith('510190'));
  if (unknownPs.length) {
    const premiumDeals = unknownDs.filter((d) => num(d.premium) > 0);
    list.push({
      code: 'unknown',
      name: '未归属街道',
      zone: '待属地核实',
      projects: unknownPs.length,
      villages: new Set(unknownPs.map((p) => p.village).filter(Boolean)).size,
      area: round(unknownPs.reduce((a, p) => a + num(p.area_mu), 0), 1),
      amount: round(unknownPs.reduce((a, p) => a + num(p.amount), 0), 0),
      deals: unknownDs.length,
      dealAmount: round(unknownDs.reduce((a, d) => a + num(d.deal_amount), 0), 0),
      avgPremium: premiumDeals.length ? round(premiumDeals.reduce((a, d) => a + num(d.premium), 0) / premiumDeals.length, 2) : 0,
      maxPremium: 0,
      gain: round(unknownDs.reduce((a, d) => a + (num(d.deal_amount) > num(d.list_amount) ? num(d.deal_amount) - num(d.list_amount) : 0), 0), 0)
    });
    totals.projects += unknownPs.length;
    totals.deals += unknownDs.length;
    totals.dealAmount += round(unknownDs.reduce((a, d) => a + num(d.deal_amount), 0), 0);
    totals.gain += round(unknownDs.reduce((a, d) => a + (num(d.deal_amount) > num(d.list_amount) ? num(d.deal_amount) - num(d.list_amount) : 0), 0), 0);
  }

  const monthMap = new Map();
  for (const d of deals) {
    if (!d.deal_at) continue;
    const m = String(d.deal_at).slice(0, 7);
    const cur = monthMap.get(m) || { m, n: 0, amount: 0, premiumSum: 0, premiumN: 0 };
    cur.n += 1;
    cur.amount += num(d.deal_amount);
    if (num(d.premium) > 0) {
      cur.premiumSum += num(d.premium);
      cur.premiumN += 1;
    }
    monthMap.set(m, cur);
  }
  const monthly = [...monthMap.values()].sort((a, b) => (a.m < b.m ? -1 : 1)).map((x) => ({
    m: x.m,
    n: x.n,
    amount: round(x.amount, 2),
    premium: x.premiumN ? round(x.premiumSum / x.premiumN, 2) : null
  }));

  const premiumAll = deals.filter((d) => num(d.premium) > 0);
  return {
    list,
    totals,
    monthly,
    avgPremium: premiumAll.length ? round(premiumAll.reduce((a, d) => a + num(d.premium), 0) / premiumAll.length, 2) : 0,
    updatedAt: meta.last_sync_at,
    cutoff: meta.data_cutoff_deal
  };
}

export function statusPayload() {
  const { projects, deals, demands, policies, services, meta, runs } = getState();
  return {
    source: {
      portal: config.source.portal,
      api: config.source.apiBase,
      xzcode: config.source.xzcode,
      companyId: config.source.companyId,
      region: '四川天府新区（直管区）'
    },
    schedule: config.scheduleTimes,
    timezone: config.timezone,
    lastSync: meta.last_sync_at,
    lastStatus: meta.last_sync_status,
    lastError: meta.last_sync_error,
    cutoffs: { publish: meta.data_cutoff_publish, deal: meta.data_cutoff_deal },
    counts: {
      projects: projects.length,
      deals: deals.length,
      demands: demands.length,
      policies: policies.length,
      services: services.length,
      investors: new Set(deals.map((d) => d.winner).filter(Boolean)).size
    },
    runs,
    runtime: {
      mode: 'iga-pages-serverless',
      storage: '内置快照 + IGA Blob 增量覆盖',
      scheduleMode: '访问触发补抓 + 管理端手动触发（本平台无常驻进程）',
      autoSync: config.autoSync
    }
  };
}

export function projectsList(q = {}) {
  const { projects } = getState();
  const page = Math.max(1, Number(q.page) || 1);
  const pageSize = Math.min(60, Math.max(1, Number(q.pageSize) || 12));
  const rows = sortProjects(projects.filter((p) => matchProject(p, q)), q.sort);
  const total = rows.length;
  const items = rows.slice((page - 1) * pageSize, page * pageSize).map(projectRow);

  const industryMap = new Map();
  const streetMap = new Map();
  const scaleMap = new Map();
  for (const p of projects) {
    industryMap.set(p.industry, (industryMap.get(p.industry) || 0) + 1);
    const sk = p.street_code;
    const cur = streetMap.get(sk) || { code: sk, name: p.street, n: 0 };
    cur.n += 1;
    streetMap.set(sk, cur);
    scaleMap.set(p.scale_band, (scaleMap.get(p.scale_band) || 0) + 1);
  }
  return {
    total,
    page,
    pageSize,
    pages: Math.ceil(total / pageSize),
    items,
    facets: {
      industries: [...industryMap.entries()].map(([key, n]) => ({ key, n })),
      streets: [...streetMap.values()],
      scales: [...scaleMap.entries()].map(([key, n]) => ({ key, n })),
      status: {
        dealt: projects.filter((p) => Number(p.has_deal) === 1).length,
        open: projects.filter((p) => Number(p.has_deal) !== 1).length,
        key: projects.filter((p) => Number(p.is_key) === 1).length
      }
    }
  };
}

export function projectDetail(id) {
  const { projects, deals } = getState();
  const row = projects.find((p) => String(p.zcfxxid) === String(id));
  if (!row) return null;
  const deal = [...deals].filter((d) => String(d.project_id) === String(id))
    .sort((a, b) => ts(b.deal_at) - ts(a.deal_at))[0] || null;
  const similar = projects
    .filter((p) => p.street_code === row.street_code && p.industry === row.industry && String(p.zcfxxid) !== String(id))
    .slice(0, 4)
    .map((p) => ({
      zcfxxid: p.zcfxxid, xmname: p.xmname, street: p.street, industry: p.industry,
      area: p.area, area_unit: p.area_unit, price: p.price, price_unit: p.price_unit, status: p.status
    }));
  return { ...projectRow(row), detail: asList(row.detail), deal, similar };
}

export function dealsList(q = {}) {
  const { deals } = getState();
  const page = Math.max(1, Number(q.page) || 1);
  const pageSize = Math.min(60, Math.max(1, Number(q.pageSize) || 12));
  const rows = deals.filter((d) => {
    if (q.street && d.street_code !== q.street) return false;
    if (q.industry && d.industry !== q.industry) return false;
    if (q.premium === '1' && !(num(d.premium) > 0)) return false;
    if (q.q && !`${d.xmname || ''}${d.winner || ''}`.includes(q.q)) return false;
    return true;
  }).sort((a, b) => ts(b.deal_at) - ts(a.deal_at));
  return {
    total: rows.length,
    page,
    pageSize,
    pages: Math.ceil(rows.length / pageSize),
    items: rows.slice((page - 1) * pageSize, page * pageSize)
  };
}

export function demandsList(q = {}) {
  const { demands } = getState();
  const items = demands.filter((d) => {
    if (q.industry && d.industry !== q.industry) return false;
    if (q.street && d.street !== q.street) return false;
    if (q.type && d.type !== q.type) return false;
    if (q.q && !`${d.title || ''}${d.detail || ''}`.includes(q.q)) return false;
    return true;
  }).sort((a, b) => ts(b.created_at) - ts(a.created_at)).slice(0, 60);
  return { total: items.length, items };
}

export function policiesList(q = {}) {
  const { policies } = getState();
  const rows = policies.map((r) => ({ ...r, industries: asList(r.industries), streets: asList(r.streets), points: asList(r.points) }))
    .sort((a, b) => (num(b.hot) - num(a.hot)) || (String(b.publish_date || '') < String(a.publish_date || '') ? -1 : 1));
  const kw = String(q.q || '').trim();
  const items = rows.filter((r) => {
    if (q.level && r.level !== q.level) return false;
    if (q.category && r.category !== q.category) return false;
    if (q.industry && r.industries.length && !r.industries.includes(q.industry)) return false;
    if (q.street && r.streets.length && !r.streets.includes(q.street)) return false;
    if (kw && !`${r.title}${r.summary}${r.issuer}${r.doc_no}`.includes(kw)) return false;
    return true;
  });
  return {
    total: items.length,
    items,
    levels: [...new Set(rows.map((r) => r.level))],
    categories: [...new Set(rows.map((r) => r.category))]
  };
}

export function servicesList(q = {}) {
  const { services } = getState();
  let items = services.map((r) => ({ ...r, strengths: asList(r.strengths) }))
    .sort((a, b) => num(b.rating) - num(a.rating));
  if (q.category) items = items.filter((r) => r.category === q.category);
  if (q.q) items = items.filter((r) => `${r.name}${r.org}${r.intro}`.includes(q.q));
  return {
    total: items.length,
    items,
    categories: [...new Set(services.map((r) => r.category))]
  };
}

/** 投资人库：由成交公示中的竞得主体聚合（真实数据，不虚构主体） */
export function investorsList(q = {}) {
  const { deals } = getState();
  const map = new Map();
  for (const d of deals) {
    if (!d.winner) continue;
    const cur = map.get(d.winner) || {
      name: d.winner, deals: 0, amount: 0,
      industries: new Set(), streets: new Set(),
      firstDeal: d.deal_at, lastDeal: d.deal_at
    };
    cur.deals += 1;
    cur.amount += num(d.deal_amount);
    if (d.industry) cur.industries.add(d.industry);
    if (d.street) cur.streets.add(d.street);
    if (ts(d.deal_at) < ts(cur.firstDeal)) cur.firstDeal = d.deal_at;
    if (ts(d.deal_at) > ts(cur.lastDeal)) cur.lastDeal = d.deal_at;
    map.set(d.winner, cur);
  }
  const list = [...map.values()].sort((a, b) => b.amount - a.amount).map((r) => {
    const scaleKey = scaleBand(r.amount).key;
    return {
      name: r.name,
      deals: r.deals,
      amount: round(r.amount, 0),
      industries: [...r.industries],
      streets: [...r.streets],
      scale: scaleBand(r.amount).name,
      scaleKey,
      firstDeal: String(r.firstDeal || '').slice(0, 10),
      lastDeal: String(r.lastDeal || '').slice(0, 10)
    };
  });
  let items = list;
  if (q.industry) items = items.filter((r) => r.industries.includes(q.industry));
  if (q.scale) items = items.filter((r) => r.scaleKey === q.scale);
  if (q.q) items = items.filter((r) => `${r.name}${r.streets.join('')}`.includes(q.q));
  return {
    total: items.length,
    items: items.slice(0, 100),
    all: list.length,
    totalDeals: list.reduce((a, x) => a + x.deals, 0),
    scales: SCALE_BANDS.map((b) => b.name)
  };
}

export function searchAll(q = {}) {
  const kw = String(q.q || '').trim();
  if (!kw) return { projects: [], policies: [], demands: [] };
  const { projects, policies, demands } = getState();
  const indKey = INDUSTRIES.find((i) => i.name === kw || (kw.length >= 2 && i.name.includes(kw)))?.key;
  return {
    projects: projects.filter((p) => {
      const text = `${p.xmname || ''}${p.address || ''}${p.owner_name || ''}`;
      return text.includes(kw) || (indKey && p.industry === indKey);
    }).slice(0, 6).map((p) => ({ id: p.zcfxxid, title: p.xmname, street: p.street, industry: p.industry, status: p.status })),
    policies: policies.filter((p) => `${p.title || ''}${p.summary || ''}`.includes(kw)).slice(0, 5)
      .map((p) => ({ id: p.id, title: p.title, level: p.level })),
    demands: demands.filter((d) => String(d.title || '').includes(kw)).slice(0, 4)
      .map((d) => ({ id: d.id, title: d.title, type: d.type }))
  };
}

export { round, ts, num, asList };
