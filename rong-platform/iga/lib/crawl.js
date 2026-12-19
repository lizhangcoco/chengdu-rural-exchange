import { config } from './config.js';
import { requestJson } from './http.js';
import { loadState, persistSnapshot } from './store.js';
import { normalizeProject, normalizeDeal, summaryFromNotice, statusOf, stripHtml, imageUrl } from './normalize.js';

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

async function postJson(pathname, body, { retries = 2, timeout = S.sourceTimeoutMs } = {}) {
  let lastErr;
  for (let i = 0; i < retries; i++) {
    try {
      const json = await requestJson(`${S.apiBase}${pathname}`, {
        method: 'POST',
        headers: HEADERS,
        body: JSON.stringify(body),
        timeout
      });
      if (json && json.success === false) throw new Error(json.message || json.msg || '源站返回失败');
      return json;
    } catch (err) {
      lastErr = err;
      await sleep(400 * (i + 1));
    }
  }
  throw lastErr;
}

async function fetchProjectList() {
  const all = [];
  let pageNo = 1;
  let total = Infinity;
  while (all.length < total && pageNo <= 20) {
    const json = await postJson(S.listPath, {
      pageSize: S.pageSize,
      pageNo,
      zcgltype: 0,
      xzcode: S.xzcode,
      zt: '5',
      sffb: '1',
      mh: '1',
      fbsjstring: '1',
      mj: ''
    });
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

async function fetchDeals() {
  const all = [];
  let pageNo = 1;
  let total = Infinity;
  while (all.length < total && pageNo <= 20) {
    const json = await postJson(S.dealPath, { pageNo, pageSize: 100, companyId: S.companyId, xzcode: S.xzcode });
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

async function fetchDetail(id, zcgltype) {
  const json = await postJson(S.detailPath, { id: Number(id), zcgltype: String(zcgltype || '1') }, { retries: 1 });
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
    notice: zcxx.xmgg ? stripHtml(zcxx.xmgg).slice(0, 2200) : '',
    parcels,
    images
  };
}

/** 详情补全：只补新项目/过期项目，且单次有预算上限，保证函数不超时 */
async function enrichDetails(projects, { force = false, budget = config.detailBudget } = {}) {
  const staleBefore = Date.now() - config.detailCacheDays * 86400000;
  const targets = projects
    .filter((p) => force || !p.detail_at || Date.parse(p.detail_at) < staleBefore)
    .slice(0, budget);
  const queue = [...targets];
  let ok = 0;
  let fail = 0;

  const worker = async () => {
    while (queue.length) {
      const row = queue.shift();
      try {
        const msg = await fetchDetail(row.zcfxxid, row.zcgltype);
        const d = compactDetail(msg);
        row.detail = d;
        row.detail_at = new Date().toISOString();
        row.contact = d.contact || row.contact || '';
        row.contact_tel = d.phone || row.contact_tel || '';
        row.summary = d.notice ? summaryFromNotice(d.notice) : row.summary || '';
        row.images = d.images.length ? d.images : row.images || [];
        row.image_count = row.images.length;
        row.term_years = row.term_years ?? d.termYears ?? null;
        ok += 1;
      } catch (err) {
        fail += 1;
        console.warn(`[抓取] 详情失败 ${row.zcfxxid}: ${err.message}`);
      }
      await sleep(80);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, config.detailConcurrency) }, worker));
  return { ok, fail, total: targets.length };
}

export async function runSync({ triggerBy = 'manual', forceDetails = false } = {}) {
  const state = await loadState();
  const startedAt = new Date().toISOString();
  const t0 = Date.now();
  const stats = { status: 'ok', message: '', projects: 0, newProjects: 0, updated: 0, deals: 0, newDeals: 0, details: { ok: 0, fail: 0 } };

  try {
    const rawProjects = await fetchProjectList();
    stats.projects = rawProjects.length;
    const existing = new Map(state.projects.map((p) => [String(p.zcfxxid), p]));

    let rawDeals = [];
    try {
      rawDeals = await fetchDeals();
      stats.deals = rawDeals.length;
    } catch (err) {
      stats.status = 'partial';
      stats.message = `成交公示抓取失败：${err.message}`;
    }

    const dealIds = new Set(rawDeals.map((r) => `${r.cqjyZcfxxId}_${r.xmbh}`));
    const projectDealIds = new Set(rawDeals.map((r) => String(r.cqjyZcfxxId)));

    const merged = new Map();
    for (const raw of rawProjects) {
      const row = normalizeProject(raw, config);
      const old = existing.get(String(row.zcfxxid));
      const hasDeal = projectDealIds.has(String(row.zcfxxid));
      if (!old) stats.newProjects += 1;
      else stats.updated += 1;
      merged.set(String(row.zcfxxid), {
        ...(old || {}),
        ...row,
        images: JSON.parse(row.images || '[]'),
        status: statusOf(raw, hasDeal),
        has_deal: hasDeal ? 1 : 0,
        detail: old?.detail || [],
        detail_at: old?.detail_at || null,
        created_at: old?.created_at || startedAt
      });
    }
    // 本次未出现在列表中的旧项目保留，避免源站分页抖动导致数据丢失
    for (const [id, old] of existing) if (!merged.has(id)) merged.set(id, old);

    const nextProjects = [...merged.values()];
    const nextDeals = rawDeals.length
      ? rawDeals.map((raw) => normalizeDeal(raw)).map((d) => ({ ...d, id: dealIds.has(d.id) ? d.id : d.id }))
      : state.deals;
    const existingDealIds = new Set(state.deals.map((d) => d.id));
    stats.newDeals = nextDeals.filter((d) => !existingDealIds.has(d.id)).length;

    const details = await enrichDetails(nextProjects, { force: forceDetails });

    const maxPublish = nextProjects.map((p) => p.publish_at).filter(Boolean).sort().pop() || null;
    const maxDeal = nextDeals.map((d) => d.deal_at).filter(Boolean).sort().pop() || null;
    const finishedAt = new Date().toISOString();
    const message = [stats.message, `详情成功 ${details.ok} 宗／失败 ${details.fail} 宗`].filter(Boolean).join('；');

    const run = {
      id: (state.runs?.[0]?.id || 0) + 1,
      started_at: startedAt,
      finished_at: finishedAt,
      status: stats.status,
      trigger_by: triggerBy,
      projects_seen: stats.projects,
      projects_new: stats.newProjects,
      projects_updated: stats.updated,
      deals_seen: stats.deals,
      deals_new: stats.newDeals,
      details_ok: details.ok,
      details_fail: details.fail,
      duration_ms: Date.now() - t0,
      message
    };

    state.projects = nextProjects;
    state.deals = nextDeals;
    state.meta = {
      ...state.meta,
      last_sync_at: finishedAt,
      last_sync_status: stats.status,
      last_sync_error: null,
      data_cutoff_publish: maxPublish,
      data_cutoff_deal: maxDeal,
      source_total_projects: String(stats.projects)
    };
    state.runs = [run, ...(state.runs || [])].slice(0, 12);

    const where = await persistSnapshot(state);
    return { ok: true, ...stats, message, storage: where, run };
  } catch (err) {
    const run = {
      id: (state.runs?.[0]?.id || 0) + 1,
      started_at: startedAt,
      finished_at: new Date().toISOString(),
      status: 'failed',
      trigger_by: triggerBy,
      projects_seen: stats.projects,
      projects_new: 0,
      projects_updated: 0,
      deals_seen: stats.deals,
      deals_new: 0,
      details_ok: 0,
      details_fail: 0,
      duration_ms: Date.now() - t0,
      message: err.message
    };
    state.meta = { ...state.meta, last_sync_status: 'failed', last_sync_error: `${new Date().toISOString()} ${err.message}` };
    state.runs = [run, ...(state.runs || [])].slice(0, 12);
    await persistSnapshot(state).catch(() => {});
    return { ok: false, status: 'failed', message: err.message, run };
  }
}

/** 是否到了计划同步时段且当前数据已过期（用于无访问时的补抓判断） */
export function dueForSync(meta = {}) {
  if (!config.autoSync || running) return false;
  const last = Date.parse(meta.last_sync_at || 0) || 0;
  if (last && Date.now() - last < 3 * 3600_000) return false;

  const now = new Date();
  const hhmm = new Intl.DateTimeFormat('en-GB', {
    timeZone: config.timezone, hour: '2-digit', minute: '2-digit', hour12: false
  }).format(now);
  const [h, m] = hhmm.split(':').map(Number);
  const nowMin = h * 60 + m;
  const slots = config.scheduleTimes
    .map((t) => ({ t, min: Number(t.split(':')[0]) * 60 + Number(t.split(':')[1]) }))
    .sort((a, b) => a.min - b.min);
  const slot = [...slots].reverse().find((s) => nowMin >= s.min + config.syncSlotGraceMinutes);
  if (!slot) return false;

  const dateStr = new Intl.DateTimeFormat('en-CA', {
    timeZone: config.timezone, year: 'numeric', month: '2-digit', day: '2-digit'
  }).format(now);
  const slotEpoch = Date.parse(`${dateStr}T${slot.t}:00+08:00`);
  return !last || last < slotEpoch;
}

let running = false;

/** 访问触发的补抓：同一实例内串行，避免并发重复抓取 */
export async function maybeSyncOnRequest(meta) {
  if (running || !dueForSync(meta)) return { ran: false };
  running = true;
  try {
    const r = await runSync({ triggerBy: 'schedule-visit' });
    return { ran: true, ...r };
  } finally {
    running = false;
  }
}

export function isSyncing() {
  return running;
}
