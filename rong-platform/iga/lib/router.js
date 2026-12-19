import { config } from './config.js';
import { requestBuffer } from './http.js';
import { loadState, getState, persistDemands, applyDemands } from './store.js';
import { maybeSyncOnRequest, runSync, isSyncing } from './crawl.js';
import {
  overview, mapData, streetDetail, ledger, statusPayload, projectsList, projectDetail,
  dealsList, demandsList, policiesList, servicesList, investorsList, searchAll
} from './query.js';

const JSON_HEADERS = {
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff'
};

const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: JSON_HEADERS });
const fail = (status, error) => json({ error }, status);

const routes = [
  ['GET', /^\/overview\/?$/, (q) => overview()],
  ['GET', /^\/map\/?$/, (q) => mapData(q)],
  ['GET', /^\/streets\/?$/, () => ({ streets: config.geo.STREETS, updatedAt: getState().meta.last_sync_at })],
  ['GET', /^\/streets\/([^/]+)\/?$/, (q, m) => streetDetail(decodeURIComponent(m[1]))],
  ['GET', /^\/industries\/?$/, () => ({
    industries: config.geo.INDUSTRIES,
    scaleBands: config.geo.SCALE_BANDS,
    types: config.geo.ZCGLTYPE_NAME
  })],
  ['GET', /^\/projects\/?$/, (q) => projectsList(q)],
  ['GET', /^\/projects\/([^/]+)\/?$/, (q, m) => projectDetail(decodeURIComponent(m[1]))],
  ['GET', /^\/deals\/?$/, (q) => dealsList(q)],
  ['GET', /^\/demands\/?$/, (q) => demandsList(q)],
  ['GET', /^\/policies\/?$/, (q) => policiesList(q)],
  ['GET', /^\/services\/?$/, (q) => servicesList(q)],
  ['GET', /^\/investors\/?$/, (q) => investorsList(q)],
  ['GET', /^\/ledger\/?$/, () => ledger()],
  ['GET', /^\/status\/?$/, () => statusPayload()],
  ['GET', /^\/search\/?$/, (q) => searchAll(q)],
  ['GET', /^\/health\/?$/, () => ({
    ok: true,
    brand: config.brand,
    projects: getState().projects.length,
    updatedAt: getState().meta.last_sync_at,
    syncing: isSyncing()
  })]
];

async function handleDemandPost(request) {
  let body = {};
  try {
    body = await request.json();
  } catch {
    return fail(400, 'JSON 解析失败');
  }
  const title = String(body.title || '').trim();
  const contact = String(body.contact || '').trim();
  const phone = String(body.phone || '').trim();
  if (title.length < 6) return fail(400, '需求标题至少 6 个字');
  if (!/^1[3-9]\d{9}$|^0\d{2,3}-?\d{7,8}$/.test(phone)) return fail(400, '请填写有效的联系电话');
  if (!contact) return fail(400, '请填写联系人');

  const state = getState();
  const item = {
    id: Date.now(),
    title,
    type: String(body.type || '求租').slice(0, 20),
    industry: String(body.industry || '').slice(0, 30),
    street: String(body.street || '').slice(0, 20),
    area_need: String(body.areaNeed || '').slice(0, 40),
    budget: String(body.budget || '').slice(0, 40),
    contact: contact.slice(0, 30),
    phone,
    detail: String(body.detail || '').slice(0, 1200),
    source: '用户提交',
    status: '待审核',
    created_at: new Date().toISOString()
  };
  const next = [item, ...state.demands];
  let storage = 'memory';
  try {
    storage = await persistDemands(next);
  } catch (err) {
    console.warn('[需求] 持久化失败，已保留在内存:', err.message);
  }
  applyDemands(next);
  return json({
    ok: true,
    id: item.id,
    storage,
    message: '需求已提交，平台工作人员将在 1 个工作日内与您联系核实。'
  });
}

async function handleAdminSync(request) {
  const token = request.headers.get('x-admin-token') || '';
  if (token !== config.adminToken) return fail(401, '管理令牌无效');
  const result = await runSync({ triggerBy: 'manual' });
  return json(result, result.ok ? 200 : 502);
}

async function handleImage(request) {
  const u = new URL(request.url).searchParams.get('u') || '';
  let target;
  try {
    target = new URL(u);
  } catch {
    return new Response('bad url', { status: 400 });
  }
  if (!/^(.+\.)?cdaee\.com$/.test(target.hostname)) return new Response('host not allowed', { status: 403 });
  try {
    const { status, headers, body } = await requestBuffer(target.href, {
      headers: { Referer: `${config.source.imageBase}/`, 'User-Agent': 'Mozilla/5.0 RongPlatform' },
      timeout: 20_000,
      maxBytes: 12 * 1024 * 1024
    });
    if (status !== 200) return new Response(`upstream ${status}`, { status: 502 });
    return new Response(body, {
      status: 200,
      headers: {
        'Content-Type': headers['content-type'] || 'image/jpeg',
        'Content-Length': String(body.length),
        'Cache-Control': 'public, max-age=2592000, immutable',
        'X-Content-Type-Options': 'nosniff'
      }
    });
  } catch (err) {
    console.warn('[图片] 代理失败', target.href, err.message);
    return new Response('image fetch failed', { status: 502 });
  }
}

export default {
  async fetch(request) {
    const url = new URL(request.url);
    // IGA Pages 会把 /api 前缀剥掉后转发；这里兼容带前缀与不带前缀两种情况
    let path = url.pathname.replace(/^\/api(?=\/|$)/, '') || '/';
    if (!path.startsWith('/')) path = `/${path}`;

    const query = Object.fromEntries(url.searchParams);

    if (path === '/img' || path === '/img/') return handleImage(request);
    if (request.method === 'OPTIONS') {
      return new Response(null, {
        status: 204,
        headers: {
          'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
          'Access-Control-Allow-Headers': 'Content-Type,x-admin-token'
        }
      });
    }

    try {
      await loadState();

      if (request.method === 'POST' && /^\/demands\/?$/.test(path)) return await handleDemandPost(request);
      if (request.method === 'POST' && /^\/admin\/sync\/?$/.test(path)) return await handleAdminSync(request);

      const hit = routes.find(([method, re]) => method === request.method && re.test(path));
      if (!hit) return fail(404, '接口不存在');

      // 无人访问时无法触发定时抓取：在状态查询处做「到点补抓」
      if (path.replace(/\/$/, '') === '/status' && request.method === 'GET' && query.sync !== '0') {
        const r = await maybeSyncOnRequest(getState().meta);
        if (r.ran) query.__synced = String(r.ok);
      }

      const m = path.match(hit[1]);
      const result = hit[2](query, m);
      if (result === null || result === undefined) return fail(404, '未找到数据');
      return json(result);
    } catch (err) {
      console.error('[API] 处理异常', path, err);
      return fail(500, '服务内部错误');
    }
  }
};
