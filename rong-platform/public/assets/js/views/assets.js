import { get } from '../api.js';
import { esc, num, pager, emptyBox, skeleton, debounce, dateTime, imageSrc } from '../ui.js';

const TYPE_CLASS = {
  闲置养殖场房: 'gold',
  空闲设施农用地: 'green',
  集体经营性资产: '',
  其他: 'gray'
};
const idleBadge = (s) => {
  if (!s) return '';
  const cls = s === '闲置' ? 'red' : s === '部分闲置' ? 'gold' : 'gray';
  return `<span class="mc-pill ${cls}">${esc(s)}</span>`;
};

export async function render(view, { query }) {
  document.title = '资产底册 · 成都农交所天府新区数智招商综合服务平台';
  const st = {
    q: query.q || '',
    type: query.type || '',
    street: query.street || '',
    idle: query.idle || '',
    page: Number(query.page) || 1
  };
  const [meta] = await Promise.all([get('/assets/meta')]);
  const streets = meta.streets || [];
  const types = meta.types || [];

  view.innerHTML = `
    <div class="wrap">
      <div class="section-head" style="padding-top:20px">
        <div>
          <h2>资产底册</h2>
          <p>存量资源一宗一档、一资产一码：由现有交易项目迁移生成，也支持手机端三步上报闲置资源。资产码可反查关联项目编号（xmbh）、招商场景与路演，公开端只展示已审核发布的资产。</p>
        </div>
        <div class="mc-actions">
          <a class="btn btn-gold" href="#/asset/report">上报闲置资源</a>
          <a class="btn btn-ghost" href="#/cockpit">盘活驾驶舱 →</a>
        </div>
      </div>

      <div class="mc-toolbar" style="margin-bottom:12px">
        <div class="mc-search">
          <input class="input" id="aSearch" placeholder="搜索资产名称、资产码或村（社区）" value="${esc(st.q)}" />
          <button class="btn btn-primary" id="aSearchBtn">检索</button>
        </div>
        <span class="mc-count" id="aCount"></span>
      </div>

      <div class="filterbar" style="margin-bottom:12px">
        <div class="filter-line">
          <span class="filter-label">类型</span>
          <div class="chip-row" id="aType">
            <button class="chip sm ${!st.type ? 'active' : ''}" data-v="">全部</button>
            ${types.map((t) => `<button class="chip sm ${st.type === t ? 'active' : ''}" data-v="${esc(t)}">${esc(t)} <span class="n">${num(meta.stats?.byType?.[t] || 0)}</span></button>`).join('')}
          </div>
        </div>
        <div class="filter-line">
          <span class="filter-label">街道</span>
          <div class="chip-row" id="aStreet">
            <button class="chip sm ${!st.street ? 'active' : ''}" data-v="">全部</button>
            ${streets.map((s) => `<button class="chip sm ${st.street === s.code ? 'active' : ''}" data-v="${esc(s.code)}">${esc(s.name.replace(/街道$/, ''))}</button>`).join('')}
          </div>
        </div>
        <div class="filter-line">
          <span class="filter-label">状态</span>
          <div class="chip-row" id="aIdle">
            <button class="chip sm ${!st.idle ? 'active' : ''}" data-v="">全部</button>
            ${['闲置', '部分闲置', '在用'].map((s) => `<button class="chip sm ${st.idle === s ? 'active' : ''}" data-v="${s}">${s}</button>`).join('')}
          </div>
        </div>
      </div>

      <div id="aResult"></div>
    </div>
  `;

  const result = document.getElementById('aResult');

  const syncUrl = () => {
    const q = new URLSearchParams();
    Object.entries({ q: st.q, type: st.type, street: st.street, idle: st.idle, page: st.page > 1 ? st.page : '' })
      .forEach(([k, v]) => { if (v) q.set(k, v); });
    history.replaceState(null, '', `#/assets${q.toString() ? `?${q}` : ''}`);
  };

  const card = (a) => {
    const img = a.images?.[0]
      ? `<img src="${a.images[0].startsWith('/api/') ? a.images[0] : imageSrc(a.images[0])}" alt="${esc(a.name)}" loading="lazy" onerror="this.style.display='none'" />`
      : '';
    return `<article class="pcard">
      <a class="pcard-media" href="#/asset/${esc(a.code)}">
        ${img}
        ${!img ? `<span class="ph">ASSET · ${esc(a.code)}</span>` : ''}
        <div class="pcard-badges">
          <span class="mc-pill ${TYPE_CLASS[a.type] || ''}">${esc(a.type)}</span>
          ${idleBadge(a.isIdle)}
        </div>
      </a>
      <div class="pcard-body">
        <a class="pcard-title mc-name" href="#/asset/${esc(a.code)}">${esc(a.name)}</a>
        <div class="pcard-meta">
          <div>街道：<b>${esc(a.street || '—')}</b></div>
          <div>面积：<b>${a.area ? `${num(a.area, 1)} ${esc(a.areaUnit)}` : '—'}</b></div>
          <div>关联项目：<b>${num(a.projectCount)} 宗</b></div>
          <div>关联场景：<b>${num(a.sceneCount)} 个</b></div>
        </div>
        <div class="pcard-foot">
          <span class="mc-sub">资产码 ${esc(a.code)}</span>
          <span class="mc-pill ${a.images?.length ? 'green' : 'gray'}">${a.images?.length ? `现场照片 ${a.images.length}` : '暂无照片'}</span>
        </div>
        <div class="pcard-actions">
          <a class="btn btn-quiet btn-sm pcard-act" href="#/asset/${esc(a.code)}">查看资产</a>
          ${a.projectCount ? `<a class="btn btn-ghost btn-sm pcard-act" href="#/assets?street=${encodeURIComponent(a.streetCode || '')}">同街道资产</a>` : ''}
        </div>
      </div>
    </article>`;
  };

  async function load() {
    result.innerHTML = `<div class="cards">${skeleton(6, 'pcard')}</div>`;
    try {
      const data = await get('/assets', { ...st, pageSize: 12 }, { fresh: true });
      syncUrl();
      document.getElementById('aCount').textContent = `共 ${num(data.total)} 宗已发布资产 · 更新 ${dateTime(data.updatedAt)}`;
      if (!data.items.length) {
        result.innerHTML = emptyBox('没有符合条件的资产', '试试放宽类型、街道或闲置状态；也可以上报新的闲置资源。');
        return;
      }
      result.innerHTML = `
        <div class="cards">${data.items.map(card).join('')}</div>
        ${pager(data, (p) => { st.page = p; load(); window.scrollTo({ top: 160, behavior: 'smooth' }); })}
      `;
    } catch (e) {
      result.innerHTML = emptyBox('资产底册加载失败', e.message);
    }
  }

  const bindChips = (id, key) => {
    document.getElementById(id).addEventListener('click', (e) => {
      const b = e.target.closest('[data-v]');
      if (!b) return;
      st[key] = b.dataset.v || '';
      st.page = 1;
      document.querySelectorAll(`#${id} .chip`).forEach((c) => c.classList.toggle('active', c === b));
      load();
    });
  };
  bindChips('aType', 'type');
  bindChips('aStreet', 'street');
  bindChips('aIdle', 'idle');

  const doSearch = () => { st.q = document.getElementById('aSearch').value.trim(); st.page = 1; load(); };
  document.getElementById('aSearchBtn').addEventListener('click', doSearch);
  document.getElementById('aSearch').addEventListener('keydown', (e) => { if (e.key === 'Enter') doSearch(); });
  document.getElementById('aSearch').addEventListener('input', debounce(doSearch, 420));

  await load();
  return { refresh: load };
}
