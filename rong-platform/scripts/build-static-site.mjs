/**
 * 生成「我的站点 · 新建部署」可直接上传的纯静态发布包（无需后端即可完整浏览）。
 * 输入：public/（前端）+ iga/data/snapshot.js（当前数据快照）
 * 输出：site-static/（文件夹）+ site-static.zip
 *
 * 用法：node scripts/build-static-site.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { makeBuildInfo, writeBuild } from './stamp-build.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const SRC = path.join(ROOT, 'public');
const SNAP = path.join(ROOT, 'iga', 'data', 'snapshot.js');
const OUT = path.join(ROOT, 'site-static');
const ZIP = path.join(ROOT, 'site-static.zip');

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });

const copyDir = (from, to) => {
  fs.mkdirSync(to, { recursive: true });
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    const s = path.join(from, entry.name);
    const d = path.join(to, entry.name);
    if (entry.isDirectory()) copyDir(s, d);
    else fs.copyFileSync(s, d);
  }
};

/* 构建号：写入脚本 URL 的 ?v=，避免 CDN/浏览器继续使用上一版 JS（旧版存在首屏 /api 穿透竞态）
 * 与环境角标使用同一构建号（本地时间 + 短 commit） */
const BUILD_INFO = makeBuildInfo({ channel: 'static' });
const BUILD = process.env.BUILD_ID || BUILD_INFO.build;

copyDir(path.join(SRC, 'assets'), path.join(OUT, 'assets'));
copyDir(path.join(SRC, 'vendor'), path.join(OUT, 'vendor'));
/* 环境角标：静态包内重新生成一份（channel=static，构建号与 index.html 的 ?v= 一致） */
writeBuild(path.join(OUT, 'assets', 'build.js'), { ...BUILD_INFO, build: BUILD });
fs.mkdirSync(path.join(OUT, 'assets', 'data'), { recursive: true });
fs.copyFileSync(SNAP, path.join(OUT, 'assets', 'data', 'snapshot.js'));

/* ---------- 1. index.html：绝对路径改相对 + 注入静态 API 适配层 ---------- */

/* 头部引导：在 <head> 里同步接管 /api/* 请求，先排队、待适配层安装后按序放行。
 * 不依赖 module 求值顺序、也不依赖 static-api.js 是不是最新缓存，从根上消除首屏穿透 404。 */
const apiBridge = `<script>
/* 静态发布包引导：接住 /api/*，适配层安装后按序放行（不依赖模块加载顺序） */
(function () {
  var w = window;
  var nativeFetch = w.fetch.bind(w);
  var handler = null;
  var queue = [];
  function isApi(url) {
    return url.origin === location.origin && (url.pathname === '/api' || url.pathname.indexOf('/api/') === 0);
  }
  function dispatch(input, init) {
    var url;
    try { url = new URL(typeof input === 'string' ? input : input.url, location.href); }
    catch (e) { return nativeFetch(input, init); }
    if (!isApi(url)) return nativeFetch(input, init);
    if (handler) return handler(input, init || {});
    return new Promise(function (resolve, reject) { queue.push([input, init || {}, resolve, reject]); });
  }
  Object.defineProperty(w, 'fetch', {
    configurable: true,
    get: function () { return dispatch; },
    set: function (fn) {
      handler = fn;
      var pending = queue.splice(0);
      pending.forEach(function (q) {
        Promise.resolve(handler(q[0], q[1])).then(q[2], q[3]);
      });
    }
  });
})();
</script>`;

let html = fs.readFileSync(path.join(SRC, 'index.html'), 'utf8');
html = html.replaceAll('"/assets/', '"./assets/').replaceAll('"/vendor/', '"./vendor/');
html = html.replace('<meta charset="utf-8" />', '<meta charset="utf-8" />\n' + apiBridge);
html = html.replace(
  '<script type="module" src="./assets/js/app.js"></script>',
  '<script type="module">\n  /* 静态包：以静态 import 保证 /api 适配层先于应用启动 */\n  import \'./assets/js/static-api.js?v=' + BUILD + '\';\n  import \'./assets/js/app.js?v=' + BUILD + '\';\n</script>'
);
html = html.replace(
  '<link rel="stylesheet" href="./assets/css/app.css" />',
  '<link rel="stylesheet" href="./assets/css/app.css?v=' + BUILD + '" />\n<!-- 静态发布包：/api/* 由 assets/js/static-api.js 在浏览器内应答，数据为打包时快照 -->'
);
html = html.replace('<script src="./vendor/echarts.min.js"></script>', '<script src="./vendor/echarts.min.js?v=' + BUILD + '"></script>');
html = html.replace('</head>', '<meta name="build" content="' + BUILD + '" />\n</head>');
fs.writeFileSync(path.join(OUT, 'index.html'), html);

/* ---------- 2. 前端小改：geo 相对路径、图片直连源站 ---------- */
const mapcore = path.join(OUT, 'assets', 'js', 'mapcore.js');
fs.writeFileSync(
  mapcore,
  fs.readFileSync(mapcore, 'utf8').replace("fetch('/assets/geo/chengdu.json')", "fetch('./assets/geo/chengdu.json')")
);

const ui = path.join(OUT, 'assets', 'js', 'ui.js');
const uiSrc = fs.readFileSync(ui, 'utf8');
const patchedUi = uiSrc.replace(
  'return url ? `/api/img?u=${encodeURIComponent(url)}` : \'\';',
  "return url || ''; // 静态包：源站图片为公网绝对地址，浏览器直连"
);
if (patchedUi === uiSrc) throw new Error('ui.js 图片函数未匹配，构建中止');
fs.writeFileSync(ui, patchedUi);

/* ---------- 3. 复用服务端查询逻辑（geo / query），补浏览器版 store 与 config ---------- */
fs.copyFileSync(path.join(ROOT, 'iga', 'lib', 'geo.js'), path.join(OUT, 'assets', 'js', 'geo.js'));
fs.copyFileSync(path.join(ROOT, 'iga', 'lib', 'query.js'), path.join(OUT, 'assets', 'js', 'query.js'));

const configSrc = `/* 静态发布包配置（由 scripts/build-static-site.mjs 生成） */
import { STREETS, INDUSTRIES, SCALE_BANDS, ZCGLTYPE_NAME } from './geo.js';

export const config = {
  brand: '蓉交易 · 天府新区招商综合服务平台',
  areaName: '四川天府新区',
  timezone: 'Asia/Shanghai',
  adminToken: '',
  scheduleTimes: ['06:30', '11:30', '16:30', '21:30'],
  autoSync: false,
  source: {
    portal: 'https://zc.cdaee.com/tianfuxinqu',
    apiBase: 'https://cq.cdaee.com:2002',
    imageBase: 'https://cq.cdaee.com:2002/upload',
    xzcode: '510190',
    companyId: 6
  },
  geo: { STREETS, INDUSTRIES, SCALE_BANDS, ZCGLTYPE_NAME }
};

export default config;
`;
fs.writeFileSync(path.join(OUT, 'assets', 'js', 'config.js'), configSrc);

const storeSrc = `/* 浏览器版数据仓库（由 scripts/build-static-site.mjs 生成） */
import SNAPSHOT from '../data/snapshot.js';

const LS_KEY = 'rong-demands-local';
let state = null;

function readLocal() {
  try {
    return JSON.parse(localStorage.getItem(LS_KEY) || '[]');
  } catch {
    return [];
  }
}

export function loadState() {
  if (state) return state;
  state = {
    projects: SNAPSHOT.projects,
    deals: SNAPSHOT.deals,
    demands: [...readLocal(), ...SNAPSHOT.demands],
    policies: SNAPSHOT.policies,
    services: SNAPSHOT.services,
    streets: SNAPSHOT.streets,
    meta: { ...SNAPSHOT.meta },
    runs: SNAPSHOT.runs
  };
  return state;
}

export function getState() {
  return state || loadState();
}

export function applyDemands(list) {
  getState().demands = list;
}

/** 静态包无后端：用户提交的需求存浏览器本地，便于同机演示 */
export function persistDemands(list) {
  try {
    localStorage.setItem(LS_KEY, JSON.stringify(list.filter((d) => d.source === '用户提交')));
  } catch {
    /* 隐私模式下忽略 */
  }
}

export { SNAPSHOT };
`;
fs.writeFileSync(path.join(OUT, 'assets', 'js', 'store.js'), storeSrc);

/* ---------- 4. 静态 API 适配层：拦截 /api/* 在浏览器内应答 ---------- */
const apiSrc = `/* 静态发布包的 /api/* 适配层（由 scripts/build-static-site.mjs 生成）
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
  [/^\\/overview\\/?$/, () => Q.overview()],
  [/^\\/map\\/?$/, (q) => Q.mapData(q)],
  [/^\\/streets\\/?$/, () => ({ streets: config.geo.STREETS, updatedAt: getState().meta.last_sync_at })],
  [/^\\/streets\\/([^/]+)\\/?$/, (q, m) => Q.streetDetail(decodeURIComponent(m[1]))],
  [/^\\/industries\\/?$/, () => ({
    industries: config.geo.INDUSTRIES,
    scaleBands: config.geo.SCALE_BANDS,
    types: config.geo.ZCGLTYPE_NAME
  })],
  [/^\\/projects\\/?$/, (q) => Q.projectsList(q)],
  [/^\\/projects\\/([^/]+)\\/?$/, (q, m) => Q.projectDetail(decodeURIComponent(m[1]))],
  [/^\\/deals\\/?$/, (q) => Q.dealsList(q)],
  [/^\\/demands\\/?$/, (q) => Q.demandsList(q)],
  [/^\\/policies\\/?$/, (q) => Q.policiesList(q)],
  [/^\\/services\\/?$/, (q) => Q.servicesList(q)],
  [/^\\/investors\\/?$/, (q) => Q.investorsList(q)],
  [/^\\/ledger\\/?$/, () => Q.ledger()],
  [/^\\/search\\/?$/, (q) => Q.searchAll(q)],
  [/^\\/health\\/?$/, () => ({ ok: true, mode: 'static', build: '${BUILD}', projects: getState().projects.length, updatedAt: getState().meta.last_sync_at })]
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
  if (!/^1[3-9]\\d{9}$|^0\\d{2,3}-?\\d{7,8}$/.test(phone)) return json({ error: '请填写有效的联系电话' }, 400);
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
  const path = url.pathname.replace(/^\\/api(?=\\/|$)/, '') || '/';
  const query = Object.fromEntries(url.searchParams);

  if (path === '/img' || path === '/img/') {
    const target = url.searchParams.get('u') || '';
    return target ? json({ error: '静态包请直连源站图片', url: target }, 404) : json({ error: 'bad url' }, 400);
  }
  if (method === 'POST' && /^\\/demands\\/?$/.test(path)) return handleDemandPost(new Request(url.toString(), init));
  if (method === 'POST' && /^\\/admin\\/sync\\/?$/.test(path)) {
    return json({
      ok: false,
      error: '当前为静态发布包，不含抓取与入库服务。数据为打包时快照，如需定时同步请使用服务端版或由运维代跑同步后重新发布。'
    }, 501);
  }
  if (method !== 'GET') return json({ error: '接口不存在' }, 404);

  if (path.replace(/\\/$/, '') === '/status') return json(statusPayload());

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
document.documentElement.dataset.build = '${BUILD}';
ensure();
`;
fs.writeFileSync(path.join(OUT, 'assets', 'js', 'static-api.js'), apiSrc);

/* ---------- 5. 打包 zip ---------- */
let zipInfo = '';
try {
  fs.rmSync(ZIP, { force: true });
  execFileSync('zip', ['-qr', ZIP, '.'], { cwd: OUT });
  zipInfo = `压缩包 ${path.relative(ROOT, ZIP)}（${(fs.statSync(ZIP).size / 1024 / 1024).toFixed(2)} MB）`;
} catch (err) {
  zipInfo = `zip 打包跳过：${err.message}`;
}

const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).reduce((a, e) => {
  const p = path.join(dir, e.name);
  return e.isDirectory() ? a + walk(p) : a + fs.statSync(p).size;
}, 0);

console.log(`静态发布包已生成：${OUT}`);
console.log(`文件数 ${fs.readdirSync(OUT, { recursive: true }).length} 个，体积 ${(walk(OUT) / 1024 / 1024).toFixed(2)} MB`);
console.log(`数据快照 ${(fs.statSync(path.join(OUT, 'assets', 'data', 'snapshot.js')).size / 1024 / 1024).toFixed(2)} MB`);
console.log(zipInfo);
