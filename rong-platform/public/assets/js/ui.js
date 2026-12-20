/* 通用 UI 工具：转义、格式化、徽标、抽屉、提示 */

/* 源站原文地址：优先用同步落库的 source_url，回落到资产资源公告列表 */
export const SOURCE_SITE = 'https://zc.cdaee.com:18080/tianfuxinqunccq';
/* 全站统一统计口径说明：各页脚注/口径框复用同一句，避免各页表述不一致 */
export const SCOPE_NOTE = '统计口径：成都天府新区 510110、018003 资产资源类、按项目编号 xmbh 去重，不含旧区划码 510190；数据自 2024-04-17 起。';
export const sourceUrl = (p) =>
  p?.sourceUrl || p?.source_url || `${SOURCE_SITE}/jyxx/018003/resource_assets.html`;

export const esc = (s) =>
  String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

export const num = (n, d = 0) => {
  if (n === null || n === undefined || n === '' || Number.isNaN(Number(n))) return '—';
  return Number(n).toLocaleString('zh-CN', { minimumFractionDigits: d, maximumFractionDigits: d });
};

export function money(n) {
  if (n === null || n === undefined || n === '' || Number.isNaN(Number(n))) return '—';
  const v = Number(n);
  if (Math.abs(v) >= 1e8) return `${(v / 1e8).toFixed(2)} 亿元`;
  if (Math.abs(v) >= 1e4) return `${(v / 1e4).toFixed(1)} 万元`;
  return `${num(v)} 元`;
}

export function moneyShort(n) {
  if (!n) return '—';
  const v = Number(n);
  if (Math.abs(v) >= 1e8) return `${(v / 1e8).toFixed(2)}亿`;
  if (Math.abs(v) >= 1e4) return `${(v / 1e4).toFixed(1)}万`;
  return num(v);
}

export function area(a, unit = '亩') {
  if (!a) return '—';
  return `${num(a, Number(a) < 10 ? 2 : 1)} ${unit}`;
}

export function date(s) {
  if (!s) return '—';
  return String(s).slice(0, 10);
}

export function dateTime(s) {
  if (!s) return '—';
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return String(s).slice(0, 16);
  return new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit'
  }).format(d);
}

export const IND_COLORS = {
  facility_agri: '#2f8f5b',
  cold_chain: '#1a58b8',
  homestay: '#e0891f',
  commerce: '#7b5ea7',
  labor: '#b4412c',
  eco: '#0f8b8d'
};

export const industryMeta = (key, list = []) => list.find((i) => i.key === key) || { key, name: key || '其他', color: IND_COLORS[key] || '#7c8aa3' };

export function indBadge(key, list) {
  const m = industryMeta(key, list);
  return `<span class="badge badge-ind" style="background:${m.color}1f;color:${m.color}">${esc(m.name)}</span>`;
}

const CATEGORY_META = {
  listed: { name: '挂牌', cls: 'badge-listing' },
  dealt: { name: '成交', cls: 'badge-deal' },
  terminated: { name: '终止', cls: 'badge-terminated' },
  other: { name: '其它', cls: 'badge-other' }
};

/** 项目四类互斥状态徽标：优先使用接口返回的 category */
export function categoryBadge(p) {
  const m = CATEGORY_META[p?.category] || CATEGORY_META.other;
  return `<span class="badge ${m.cls}">${m.name}</span>`;
}

export function statusBadge(p) {
  if (p?.category) return categoryBadge(p);
  if (p.has_deal === 1 || p.status === '已成交') return '<span class="badge badge-dealt">已成交</span>';
  if (p.status === '竞价中') return '<span class="badge badge-open">竞价中</span>';
  if (p.status === '报名中') return '<span class="badge badge-open">报名中</span>';
  if (p.status === '已结束') return '<span class="badge badge-ghost">可对接</span>';
  return `<span class="badge badge-ghost">${esc(p.status || '挂牌中')}</span>`;
}

export function priceText(p) {
  if (!p.price) return '价格面议';
  return `${num(p.price)} <small>${esc(p.price_unit || '')}</small>`;
}

export function toast(msg, type = 'ok') {
  const root = document.getElementById('toastRoot');
  const el = document.createElement('div');
  el.className = `toast${type === 'err' ? ' err' : ''}`;
  el.textContent = msg;
  root.appendChild(el);
  setTimeout(() => el.remove(), 3200);
}

let activeDrawerClose = null;

export function openDrawer({ title, body, foot = '', onMount }) {
  const root = document.getElementById('drawerRoot');
  const lastFocus = document.activeElement;
  /* 已有弹窗时先关闭旧的，避免多层叠加与遗留监听 */
  if (activeDrawerClose) {
    try { activeDrawerClose({ silent: true }); } catch { /* ignore */ }
    activeDrawerClose = null;
  }
  root.hidden = false;
  root.innerHTML = `
    <div class="drawer-mask" data-close></div>
    <div class="drawer" role="dialog" aria-modal="true">
      <div class="drawer-head">
        <h3>${esc(title)}</h3>
        <button class="btn btn-quiet btn-sm drawer-x" type="button" data-close aria-label="关闭弹窗">×</button>
      </div>
      <div class="drawer-body">${body}</div>
      ${foot ? `<div class="drawer-foot">${foot}</div>` : ''}
    </div>`;

  const onKey = (e) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      close();
    }
  };

  const close = ({ silent = false } = {}) => {
    if (root.hidden && !root.innerHTML) return;
    document.removeEventListener('keydown', onKey);
    root.hidden = true;
    root.innerHTML = '';
    document.body.style.overflow = '';
    if (activeDrawerClose === close) activeDrawerClose = null;
    if (!silent && lastFocus && typeof lastFocus.focus === 'function' && document.contains(lastFocus)) {
      try { lastFocus.focus({ preventScroll: true }); } catch { /* ignore */ }
    }
  };

  root.querySelectorAll('[data-close]').forEach((n) => n.addEventListener('click', () => close()));
  document.body.style.overflow = 'hidden';
  document.addEventListener('keydown', onKey);
  activeDrawerClose = close;
  if (onMount) onMount(root, close);
  return close;
}

export function skeleton(n = 1, cls = 'loading-block') {
  return Array.from({ length: n }, () => `<div class="skeleton ${cls}"></div>`).join('');
}

export function emptyBox(title, sub = '') {
  return `<div class="empty"><b>${esc(title)}</b>${sub ? `<div>${esc(sub)}</div>` : ''}</div>`;
}

/** 统一 KPI 卡片：label / value / unit / foot（字符串或小指标数组）/ tip（口径说明） */
export function kpiCard({ label, value, unit = '', foot = '', tip = '' }) {
  const items = (Array.isArray(foot) ? foot : [foot]).filter(Boolean).map((t) => `<span>${esc(t)}</span>`);
  const footHtml = items.join('<i class="kpi-foot-sep" aria-hidden="true">·</i>');
  return `<div class="kpi">
    <div class="kpi-label">${esc(label)}${tip ? `<i class="kpi-tip" title="${esc(tip)}" tabindex="0" aria-label="${esc(tip)}">i</i>` : ''}</div>
    <div class="kpi-value">${value}${unit ? `<small>${esc(unit)}</small>` : ''}</div>
    ${footHtml ? `<div class="kpi-foot">${footHtml}</div>` : ''}
  </div>`;
}

/** 口径说明脚注：桌面可用 title 悬停，移动端可展开查看 */
export function caliberBox(entries, title = '指标口径说明') {
  const rows = entries.filter((x) => x && x.text);
  if (!rows.length) return '';
  const body = (x) => {
    const i = x.text.indexOf('：');
    if (i > 0 && i < 24) {
      const head = x.text.slice(0, i);
      if (x.text.startsWith(x.name) || head.includes(x.name) || x.name.includes(head)) return x.text.slice(i + 1);
    }
    return x.text;
  };
  return `<details class="caliber">
    <summary>${esc(title)}</summary>
    <ul>${rows.map((x) => `<li><b>${esc(x.name)}：</b>${esc(body(x))}</li>`).join('')}</ul>
  </details>`;
}

export function pager({ page, pages, total }, onGo) {
  if (pages <= 1) return `<div class="pager"><span class="pager-info">共 ${num(total)} 条</span></div>`;
  const btn = (p, label, disabled = false, active = false) =>
    `<button data-page="${p}" ${disabled ? 'disabled' : ''} class="${active ? 'active' : ''}">${label}</button>`;
  const list = [];
  const push = (p) => list.push(btn(p, p, false, p === page));
  const windowStart = Math.max(1, Math.min(page - 2, pages - 4));
  if (windowStart > 1) {
    push(1);
    if (windowStart > 2) list.push('<span class="muted small">…</span>');
  }
  for (let p = windowStart; p <= Math.min(pages, windowStart + 4); p++) push(p);
  if (windowStart + 4 < pages) {
    if (windowStart + 5 < pages) list.push('<span class="muted small">…</span>');
    push(pages);
  }
  const html = `<div class="pager">
    ${btn(page - 1, '上一页', page <= 1)}
    ${list.join('')}
    ${btn(page + 1, '下一页', page >= pages)}
    <span class="pager-info">共 ${num(total)} 条 / ${pages} 页</span>
  </div>`;
  setTimeout(() => {
    document.querySelectorAll('.pager [data-page]').forEach((b) => {
      b.addEventListener('click', () => {
        const p = Number(b.dataset.page);
        if (p >= 1 && p <= pages && p !== page) onGo(p);
      });
    });
  });
  return html;
}

/** ECharts 统一风格 */
export const chartBase = {
  color: ['#0b3382', '#f29225', '#1a58b8', '#2f8f5b', '#7b5ea7', '#0f8b8d'],
  textStyle: { fontFamily: '-apple-system, "PingFang SC", "Microsoft YaHei", sans-serif', color: '#37435c' },
  tooltip: {
    backgroundColor: 'rgba(8,29,74,.94)',
    borderWidth: 0,
    padding: [8, 12],
    textStyle: { color: '#fff', fontSize: 12.5 },
    extraCssText: 'border-radius:8px;box-shadow:0 8px 24px rgba(8,29,74,.25);'
  }
};

export function axisStyle(extra = {}) {
  return {
    axisLine: { lineStyle: { color: '#dbe4f2' } },
    axisTick: { show: false },
    axisLabel: { color: '#66748c', fontSize: 11.5 },
    splitLine: { lineStyle: { color: '#eef2f8' } },
    ...extra
  };
}

export function debounce(fn, ms = 260) {
  let t;
  return (...args) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...args), ms);
  };
}

export function imageSrc(url) {
  return url ? `/api/img?u=${encodeURIComponent(url)}` : '';
}

export function timeAgo(iso) {
  if (!iso) return '';
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return '';
  const diff = Date.now() - t;
  const m = Math.floor(diff / 60000);
  if (m < 1) return '刚刚';
  if (m < 60) return `${m} 分钟前`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} 小时前`;
  const d = Math.floor(h / 24);
  return `${d} 天前`;
}
