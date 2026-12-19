/* 静态发布包的 /api/* 适配层（由 scripts/build-static-site.mjs 生成）
 * 复用服务端查询逻辑，在浏览器内直接应答；不含抓取、入库等常驻能力。 */
globalThis.process = globalThis.process || { env: {} };

/* 依赖延迟加载，但 fetch 拦截必须同步安装，避免首屏请求早于适配层就绪 */
let Q = null;
let config = null;
let getState = null;
let applyDemands = null;
let persistDemands = null;
let loading = null;
const ensure = () =>
  (loading ||= (async () => {
    if (Q) return;
    const store = await import('./store.js');
    const query = await import('./query.js');
    const cfg = await import('./config.js');
    store.loadState();
    Q = query;
    config = cfg.config;
    getState = store.getState;
    applyDemands = store.applyDemands;
    persistDemands = store.persistDemands;
  })());

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json; charset=utf-8' } });

const routes = [
  [/^\/overview\/?$/, () => Q.overview()],
  [/^\/map\/?$/, (q) => Q.mapData(q)],
  [/^\/streets\/?$/, () => ({ streets: config.geo.STREETS, updatedAt: getState().meta.last_sync_at })],
  [/^\/streets\/([^/]+)\/?$/, (q, m) => Q.streetDetail(decodeURIComponent(m[1]))],
  [/^\/industries\/?$/, () => ({
    industries: config.geo.INDUSTRIES,
    scaleBands: config.geo.SCALE_BANDS,
    types: config.geo.ZCGLTYPE_NAME
  })],
  [/^\/projects\/?$/, (q) => Q.projectsList(q)],
  [/^\/projects\/([^/]+)\/?$/, (q, m) => Q.projectDetail(decodeURIComponent(m[1]))],
  [/^\/deals\/?$/, (q) => Q.dealsList(q)],
  [/^\/demands\/?$/, (q) => Q.demandsList(q)],
  [/^\/policies\/?$/, (q) => Q.policiesList(q)],
  [/^\/services\/?$/, (q) => Q.servicesList(q)],
  [/^\/investors\/?$/, (q) => Q.investorsList(q)],
  [/^\/ledger\/?$/, () => Q.ledger()],
  [/^\/search\/?$/, (q) => Q.searchAll(q)],
  [/^\/health\/?$/, () => ({ ok: true, mode: 'static', build: '20261219.1915-519d3c5', projects: getState().projects.length, updatedAt: getState().meta.last_sync_at })]
];

function statusPayload() {
  const s = Q.statusPayload();
  s.runtime = {
    mode: 'static-package',
    storage: '数据内嵌快照（打包时导出）',
    scheduleMode: '静态包不含常驻抓取；同步由服务端版负责',
    autoSync: false
  };
  return s;
}

async function handleDemandPost(request) {
  let body = {};
  try {
    body = await request.json();
  } catch {
    return json({ error: 'JSON 解析失败' }, 400);
  }
  const title = String(body.title || '').trim();
  const contact = String(body.contact || '').trim();
  const phone = String(body.phone || '').trim();
  if (title.length < 6) return json({ error: '需求标题至少 6 个字' }, 400);
  if (!/^1[3-9]\d{9}$|^0\d{2,3}-?\d{7,8}$/.test(phone)) return json({ error: '请填写有效的联系电话' }, 400);
  if (!contact) return json({ error: '请填写联系人' }, 400);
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
  applyDemands(next);
  persistDemands(next);
  return json({ ok: true, id: item.id, storage: 'localStorage', message: '需求已提交（演示环境保存在本机浏览器），平台工作人员将在 1 个工作日内与您联系核实。' });
}

async function handleApi(url, init) {
  await ensure();
  const method = (init.method || 'GET').toUpperCase();
  const path = url.pathname.replace(/^\/api(?=\/|$)/, '') || '/';
  const query = Object.fromEntries(url.searchParams);

  if (path === '/img' || path === '/img/') {
    const target = url.searchParams.get('u') || '';
    return target ? json({ error: '静态包请直连源站图片', url: target }, 404) : json({ error: 'bad url' }, 400);
  }
  if (method === 'POST' && /^\/demands\/?$/.test(path)) return handleDemandPost(new Request(url.toString(), init));
  if (method === 'POST' && /^\/admin\/sync\/?$/.test(path)) {
    return json({
      ok: false,
      error: '当前为静态发布包，不含抓取与入库服务。数据为打包时快照，如需定时同步请使用服务端版或由运维代跑同步后重新发布。'
    }, 501);
  }
  if (method !== 'GET') return json({ error: '接口不存在' }, 404);

  if (path.replace(/\/$/, '') === '/status') return json(statusPayload());

  for (const [re, fn] of routes) {
    const m = path.match(re);
    if (!m) continue;
    const result = fn(query, m);
    if (result === null || result === undefined) return json({ error: '未找到数据' }, 404);
    return json(result);
  }
  return json({ error: '接口不存在' }, 404);
}

/* 先安装 fetch 拦截，再加载数据快照，保证首屏请求不会穿透到服务器 */
const origFetch = window.fetch.bind(window);
window.fetch = (input, init = {}) => {
  const raw = typeof input === 'string' ? input : input.url;
  let url;
  try {
    url = new URL(raw, location.href);
  } catch {
    return origFetch(input, init);
  }
  if (url.origin === location.origin && (url.pathname === '/api' || url.pathname.startsWith('/api/'))) {
    return handleApi(url, init);
  }
  return origFetch(input, init);
};

// 标记运行模式，便于排查
document.documentElement.dataset.runtime = 'static';
document.documentElement.dataset.build = '20261219.1915-519d3c5';
ensure();
