import { get } from './api.js';
import { esc, dateTime, toast, debounce } from './ui.js';

export const state = {
  industries: [],
  scaleBands: [],
  types: {},
  overview: null
};

const routes = [
  { re: /^\/?$/, key: 'home', load: () => import('./views/home.js') },
  { re: /^\/projects\/?$/, key: 'projects', load: () => import('./views/projects.js') },
  { re: /^\/project\/([\w-]+)\/?$/, key: 'projects', load: () => import('./views/project.js'), params: ['id'] },
  { re: /^\/demands\/?$/, key: 'demands', load: () => import('./views/demands.js') },
  { re: /^\/map\/?$/, key: 'map', load: () => import('./views/map.js') },
  { re: /^\/panorama\/?$/, key: 'panorama', load: () => import('./views/panorama.js') },
  { re: /^\/panorama-upload\/?$/, key: 'panorama', load: () => import('./views/panorama-upload.js') },
  { re: /^\/panorama\/([\w-]+)\/?$/, key: 'panorama', load: () => import('./views/panorama.js'), params: ['id'] },
  { re: /^\/asset\/report\/?$/, key: 'assets', load: () => import('./views/asset-report.js') },
  { re: /^\/asset\/([\w-]+)\/?$/, key: 'assets', load: () => import('./views/asset.js'), params: ['id'] },
  { re: /^\/assets\/?$/, key: 'assets', load: () => import('./views/assets.js') },
  { re: /^\/scene\/([\w-]+)\/?$/, key: 'scenes', load: () => import('./views/scene.js'), params: ['id'] },
  { re: /^\/scenes\/?$/, key: 'scenes', load: () => import('./views/scenes.js') },
  { re: /^\/roadshow\/([\w-]+)\/?$/, key: 'roadshows', load: () => import('./views/roadshow.js'), params: ['id'] },
  { re: /^\/roadshows\/?$/, key: 'roadshows', load: () => import('./views/roadshows.js') },
  { re: /^\/cockpit\/?$/, key: 'cockpit', load: () => import('./views/cockpit.js') },
  { re: /^\/assist\/?$/, key: 'assist', load: () => import('./views/assist.js') },
  { re: /^\/policies\/?$/, key: 'policies', load: () => import('./views/policies.js') },
  { re: /^\/services\/?$/, key: 'services', load: () => import('./views/services.js') },
  { re: /^\/investors\/?$/, key: 'investors', load: () => import('./views/investors.js') },
  { re: /^\/ledger\/?$/, key: 'ledger', load: () => import('./views/ledger.js') },
  { re: /^\/status\/?$/, key: 'status', load: () => import('./views/status.js') }
];

function parseHash() {
  const raw = location.hash.replace(/^#/, '') || '/';
  const [path, query = ''] = raw.split('?');
  return { path: path || '/', query: Object.fromEntries(new URLSearchParams(query)) };
}

let cleanup = null;
let currentKey = '';
let refreshHook = null;
let lastRefreshAt = 0;
let refreshing = false;

/* 页面数据自动刷新：每小时一次；每分钟检查一次是否到点（文案与定时器共用此常量） */
const REFRESH_INTERVAL_MS = 60 * 60 * 1000;
const REFRESH_TICK_MS = 60 * 1000;

function disposeCharts(container) {
  if (!window.echarts) return;
  container.querySelectorAll('div').forEach((el) => {
    const inst = window.echarts.getInstanceByDom(el);
    if (inst) inst.dispose();
  });
}

async function renderRoute() {
  const { path, query } = parseHash();
  const view = document.getElementById('view');
  const hit = routes.find((r) => r.re.test(path));
  if (!hit) {
    view.innerHTML = '<div class="wrap section"><div class="empty"><b>页面不存在</b><div>请从导航栏重新选择栏目。</div></div></div>';
    return;
  }
  if (typeof cleanup === 'function') {
    try { cleanup(); } catch { /* ignore */ }
    cleanup = null;
  }
  disposeCharts(view);
  document.querySelectorAll('#nav a').forEach((a) => a.classList.toggle('active', a.dataset.route === hit.key));
  document.getElementById('navMore')?.classList.remove('open');
  document.getElementById('navMore')?.classList.toggle('has-active', Boolean(document.querySelector(`#nav .nav-sub a[data-route="${hit.key}"]`)));
  document.getElementById('nav').classList.remove('open');

  const m = path.match(hit.re);
  const params = {};
  if (hit.params) hit.params.forEach((name, i) => { params[name] = decodeURIComponent(m[i + 1] || ''); });

  const mod = await hit.load().catch((e) => {
    console.error(e);
    return null;
  });
  if (!mod) {
    view.innerHTML = `<div class="wrap section">${'<div class="empty"><b>页面加载失败</b><div>请刷新后重试。</div></div>'}</div>`;
    return;
  }
  view.innerHTML = '<div class="wrap"><div class="skeleton loading-block"></div></div>';
  const isSame = currentKey === `${hit.key}:${JSON.stringify(params)}`;
  currentKey = `${hit.key}:${JSON.stringify(params)}`;
  refreshHook = null;
  if (!isSame) window.scrollTo({ top: 0, behavior: 'instant' in window ? 'instant' : 'auto' });
  try {
    const out = await mod.render(view, { params, query, state, navigate });
    if (typeof out === 'function') {
      cleanup = out;
    } else if (out && typeof out === 'object') {
      cleanup = out.cleanup || null;
      refreshHook = typeof out.refresh === 'function' ? out.refresh : null;
    }
    markScrollableTables(view);
  } catch (err) {
    console.error(err);
    view.innerHTML = `<div class="wrap section"><div class="empty"><b>内容加载失败</b><div>${esc(err.message || '未知错误')}</div></div></div>`;
  }
}

/* 静默刷新当前视图（不重建筛选与滚动位置） */
export async function softRefresh(reason = 'timer') {
  if (refreshing || !refreshHook || document.hidden) return;
  refreshing = true;
  try {
    await refreshHook(reason);
    lastRefreshAt = Date.now();
    loadDatabar();
  } catch (err) {
    console.warn('数据刷新失败', err);
  } finally {
    refreshing = false;
  }
}

export function navigate(hash) {
  if (location.hash === hash) renderRoute();
  else location.hash = hash;
}

/* 宽表：标记可横向滚动，给出滑动提示与键盘可达性 */
function markScrollableTables(root) {
  root.querySelectorAll('.table-wrap').forEach((w) => {
    const scrollable = w.scrollWidth > w.clientWidth + 2;
    w.classList.toggle('is-scrollable', scrollable);
    if (scrollable) {
      w.setAttribute('tabindex', '0');
      w.setAttribute('aria-label', '表格较宽，可左右滑动查看');
    } else {
      w.removeAttribute('tabindex');
      w.removeAttribute('aria-label');
    }
  });
}

/* ---------------- 数据同步条 ---------------- */
function pollText(schedule) {
  if (!schedule) return '近实时同步';
  if (typeof schedule === 'number') return `每 ${Math.round(schedule / 60)} 分钟`;
  if (Array.isArray(schedule)) return `每日 ${schedule.join(' / ')}`;
  const sec = Number(schedule.intervalSeconds) || 0;
  return sec ? `每 ${Math.max(1, Math.round(sec / 60))} 分钟` : '近实时同步';
}

async function loadDatabar() {
  const box = document.getElementById('databarInner');
  try {
    const s = await get('/status');
    state.status = s;
    const ok = s.lastStatus === 'ok' || s.lastStatus === 'partial';
    const cutoffPublish = (s.cutoffs?.publish || '').slice(0, 10);
    const cutoffDeal = (s.cutoffs?.deal || '').slice(0, 10);
    box.innerHTML = `
      <span class="databar-item"><i class="pulse ${ok ? '' : 'warn'}"></i>数据同步 <b>${esc(dateTime(s.lastSync))}</b></span>
      <span class="databar-sep">|</span>
      <span class="databar-item">源站数据截止：挂牌 <b>${esc(cutoffPublish || '—')}</b> · 成交 <b>${esc(cutoffDeal || '—')}</b></span>
      <span class="databar-sep">|</span>
      <span class="databar-item">自动同步 ${esc(pollText(s.schedule))}（北京时间），页面每小时自动刷新</span>
      <span class="databar-sep">|</span>
      <a class="databar-item" href="#/status">查看数据服务与同步记录 →</a>
    `;
    const badge = document.getElementById('syncBadge');
    if (badge) badge.classList.toggle('is-warn', !ok);
  } catch {
    box.innerHTML = '<span class="databar-item"><i class="pulse warn"></i>数据服务连接中…</span>';
  }
}

/* ---------------- 全局搜索 ---------------- */
function initSearch() {
  const layer = document.getElementById('searchLayer');
  const input = document.getElementById('searchInput');
  const results = document.getElementById('searchResults');
  const open = () => {
    layer.hidden = false;
    setTimeout(() => input.focus(), 30);
  };
  const close = () => { layer.hidden = true; };

  document.getElementById('searchBtn').addEventListener('click', open);
  document.getElementById('searchClose').addEventListener('click', close);
  layer.addEventListener('click', (e) => { if (e.target === layer) close(); });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { close(); document.getElementById('nav').classList.remove('open'); document.getElementById('navMore')?.classList.remove('open'); }
    if (e.key === 'Enter' && !layer.hidden) {
      const q = input.value.trim();
      if (q) { close(); navigate(`#/projects?q=${encodeURIComponent(q)}`); }
    }
  });

  const run = debounce(async () => {
    const q = input.value.trim();
    if (q.length < 2) {
      results.innerHTML = '<p class="muted small" style="padding:10px">至少输入 2 个字开始检索。</p>';
      return;
    }
    results.innerHTML = '<p class="muted small" style="padding:10px">检索中…</p>';
    try {
      const r = await get('/search', { q });
      const blocks = [];
      if (r.projects?.length) {
        blocks.push('<div class="sr-group">交易项目</div>');
        r.projects.forEach((p) => {
          blocks.push(`<a class="sr-item" href="#/project/${esc(p.id)}"><span class="badge">${esc(p.industry || '项目')}</span><span>${esc(p.title)}</span></a>`);
        });
      }
      if (r.assets?.length) {
        blocks.push('<div class="sr-group">资产底册</div>');
        r.assets.forEach((p) => {
          blocks.push(`<a class="sr-item" href="#/asset/${esc(p.code)}"><span class="badge badge-ghost">${esc(p.type || '资产')}</span><span>${esc(p.name)}</span></a>`);
        });
      }
      if (r.scenes?.length) {
        blocks.push('<div class="sr-group">招商场景</div>');
        r.scenes.forEach((p) => {
          blocks.push(`<a class="sr-item" href="#/scene/${esc(p.id)}"><span class="badge badge-key">${esc(p.type || '场景')}</span><span>${esc(p.name)}</span></a>`);
        });
      }
      if (r.roadshows?.length) {
        blocks.push('<div class="sr-group">路演活动</div>');
        r.roadshows.forEach((p) => {
          blocks.push(`<a class="sr-item" href="#/roadshow/${esc(p.id)}"><span class="badge badge-open">${esc(p.type || '路演')}</span><span>${esc(p.title)}</span></a>`);
        });
      }
      if (r.policies?.length) {
        blocks.push('<div class="sr-group">政策法规</div>');
        r.policies.forEach((p) => {
          blocks.push(`<a class="sr-item" href="#/policies?q=${encodeURIComponent(q)}"><span class="badge badge-key">${esc(p.level || '政策')}</span><span>${esc(p.title)}</span></a>`);
        });
      }
      if (r.demands?.length) {
        blocks.push('<div class="sr-group">机会清单</div>');
        r.demands.forEach((p) => {
          blocks.push(`<a class="sr-item" href="#/demands?q=${encodeURIComponent(q)}"><span class="badge badge-open">${esc(p.type || '需求')}</span><span>${esc(p.title)}</span></a>`);
        });
      }
      results.innerHTML = blocks.length ? blocks.join('') : '<p class="muted small" style="padding:10px">未找到匹配内容，试试“冷链”“塘堰”“永兴”等关键词。</p>';
      results.querySelectorAll('a').forEach((a) => a.addEventListener('click', close));
    } catch (e) {
      results.innerHTML = `<p class="muted small" style="padding:10px">检索失败：${esc(e.message)}</p>`;
    }
  }, 280);
  input.addEventListener('input', run);
}

async function boot() {
  document.getElementById('year').textContent = new Date().getFullYear();
  const menuBtn = document.getElementById('menuBtn');
  const navEl = document.getElementById('nav');
  const setMenu = (open) => {
    navEl.classList.toggle('open', open);
    menuBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
    document.body.classList.toggle('nav-open', open);
  };
  menuBtn.addEventListener('click', () => setMenu(!navEl.classList.contains('open')));
  navEl.addEventListener('click', (e) => { if (e.target.tagName === 'A') setMenu(false); });
  window.addEventListener('resize', () => { if (window.innerWidth > 900) setMenu(false); });
  const navMore = document.getElementById('navMore');
  const moreBtn = navMore?.querySelector('.nav-more-btn');
  if (navMore && moreBtn) {
    const setMore = (open) => {
      navMore.classList.toggle('open', open);
      moreBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
    };
    moreBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      setMore(!navMore.classList.contains('open'));
    });
    navMore.querySelectorAll('.nav-sub a').forEach((a) => a.addEventListener('click', () => setMore(false)));
    document.addEventListener('click', (e) => { if (!navMore.contains(e.target)) setMore(false); });
  }
  initSearch();
  window.addEventListener('hashchange', renderRoute);
  try {
    const meta = await get('/industries');
    state.industries = meta.industries || [];
    state.scaleBands = meta.scaleBands || [];
    state.types = meta.types || {};
  } catch (e) {
    toast('基础配置加载失败，请刷新', 'err');
  }
  loadDatabar();
  renderRoute();
  setInterval(loadDatabar, 5 * 60 * 1000);
  /* 页面打开/回到前台/定时（默认每小时）静默刷新当前列表或详情 */
  setInterval(() => {
    if (Date.now() - lastRefreshAt >= REFRESH_INTERVAL_MS) softRefresh('timer');
  }, REFRESH_TICK_MS);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) softRefresh('visible'); });
  window.addEventListener('focus', () => softRefresh('focus'));
}

boot();
