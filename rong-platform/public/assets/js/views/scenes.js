import { get } from '../api.js';
import { esc, num, pager, emptyBox, skeleton, debounce, imageSrc, industryMeta } from '../ui.js';

export async function render(view, { query, state }) {
  document.title = '招商场景库 · 成都农交所天府新区数智招商综合服务平台';
  const st = {
    q: query.q || '',
    type: query.type || '',
    street: query.street || '',
    page: Number(query.page) || 1
  };
  const meta = await get('/assets/meta');
  const streets = meta.streets || [];
  const types = ['种植养殖', '设施农业', '冷链加工', '民宿文旅', '商贸服务', '仓储物流', '其他'];

  view.innerHTML = `
    <div class="wrap">
      <div class="section-head" style="padding-top:20px">
        <div>
          <h2>招商场景库</h2>
          <p>把资产与项目包装成“招商一页纸”：位置、面积、主导业态、投资规模、回报测算、政策包与周边配套一次讲清。场景可转发 H5，在线“我要对接”直达招商专员。</p>
        </div>
        <div class="mc-actions">
          <a class="btn btn-ghost" href="#/roadshows">看路演发布 →</a>
          <a class="btn btn-quiet" href="#/assets">从资产底册找资源</a>
        </div>
      </div>

      <div class="mc-toolbar" style="margin-bottom:12px">
        <div class="mc-search">
          <input class="input" id="sSearch" placeholder="搜索场景名称、位置或主导业态" value="${esc(st.q)}" />
          <button class="btn btn-primary" id="sSearchBtn">检索</button>
        </div>
        <span class="mc-count" id="sCount"></span>
      </div>

      <div class="filterbar" style="margin-bottom:12px">
        <div class="filter-line">
          <span class="filter-label">类型</span>
          <div class="chip-row" id="sType">
            <button class="chip sm ${!st.type ? 'active' : ''}" data-v="">全部</button>
            ${types.map((t) => `<button class="chip sm ${st.type === t ? 'active' : ''}" data-v="${esc(t)}">${esc(t)}</button>`).join('')}
          </div>
        </div>
        <div class="filter-line">
          <span class="filter-label">街道</span>
          <div class="chip-row" id="sStreet">
            <button class="chip sm ${!st.street ? 'active' : ''}" data-v="">全部</button>
            ${streets.map((s) => `<button class="chip sm ${st.street === s.code ? 'active' : ''}" data-v="${esc(s.code)}">${esc(s.name.replace(/街道$/, ''))}</button>`).join('')}
          </div>
        </div>
      </div>

      <div id="sResult"></div>
    </div>
  `;

  const result = document.getElementById('sResult');

  const card = (s) => {
    const img = s.images?.[0]
      ? `<img src="${s.images[0].startsWith('/api/') ? s.images[0] : imageSrc(s.images[0])}" alt="${esc(s.name)}" loading="lazy" onerror="this.style.display='none'" />`
      : '';
    return `<article class="pcard">
      <a class="pcard-media" href="#/scene/${encodeURIComponent(s.id)}">
        ${img}
        ${!img ? '<span class="ph">SCENE · INVESTMENT</span>' : ''}
        <div class="pcard-badges"><span class="mc-pill gold">${esc(s.type)}</span>${s.signupCount ? `<span class="mc-pill green">${num(s.signupCount)} 人报名路演</span>` : ''}</div>
      </a>
      <div class="pcard-body">
        <a class="pcard-title mc-name" href="#/scene/${encodeURIComponent(s.id)}">${esc(s.name)}</a>
        <div class="pcard-meta">
          <div>位置：<b>${esc(s.street || '—')}</b></div>
          <div>面积：<b>${s.area ? `${num(s.area, 1)} ${esc(s.areaUnit)}` : '—'}</b></div>
          <div>主导业态：<b>${esc(industryMeta(s.industry, state.industries).name)}</b></div>
          <div>投资规模：<b>${esc(s.investScale || '面议')}</b></div>
        </div>
        <div class="pcard-foot">
          <span class="mc-sub">场景码 ${esc(s.code)}</span>
          <span class="mc-sub">${esc((s.publishAt || s.createdAt || '').slice(0, 10))}</span>
        </div>
        <div class="pcard-actions">
          <a class="btn btn-primary btn-sm pcard-act" href="#/scene/${encodeURIComponent(s.id)}">查看一页纸</a>
          <a class="btn btn-ghost btn-sm pcard-act" href="#/scene/${encodeURIComponent(s.id)}">我要对接</a>
        </div>
      </div>
    </article>`;
  };

  const syncUrl = () => {
    const q = new URLSearchParams();
    Object.entries({ q: st.q, type: st.type, street: st.street, page: st.page > 1 ? st.page : '' })
      .forEach(([k, v]) => { if (v) q.set(k, v); });
    history.replaceState(null, '', `#/scenes${q.toString() ? `?${q}` : ''}`);
  };

  async function load() {
    result.innerHTML = `<div class="cards">${skeleton(6, 'pcard')}</div>`;
    try {
      const data = await get('/scenes', { ...st, pageSize: 12 }, { fresh: true });
      state.sceneTypes = data.types || types;
      syncUrl();
      document.getElementById('sCount').textContent = `共 ${num(data.total)} 个已发布场景`;
      if (!data.items.length) {
        result.innerHTML = emptyBox('暂无已发布场景', '场景由平台从资产底册与交易项目中筛选包装，发布后将在这里展示。');
        return;
      }
      result.innerHTML = `
        <div class="cards">${data.items.map(card).join('')}</div>
        ${pager(data, (p) => { st.page = p; load(); window.scrollTo({ top: 160, behavior: 'smooth' }); })}
      `;
    } catch (e) {
      result.innerHTML = emptyBox('场景库加载失败', e.message);
    }
  }

  document.getElementById('sType').addEventListener('click', (e) => {
    const b = e.target.closest('[data-v]');
    if (!b) return;
    st.type = b.dataset.v || '';
    st.page = 1;
    document.querySelectorAll('#sType .chip').forEach((c) => c.classList.toggle('active', c === b));
    load();
  });
  document.getElementById('sStreet').addEventListener('click', (e) => {
    const b = e.target.closest('[data-v]');
    if (!b) return;
    st.street = b.dataset.v || '';
    st.page = 1;
    document.querySelectorAll('#sStreet .chip').forEach((c) => c.classList.toggle('active', c === b));
    load();
  });
  const doSearch = () => { st.q = document.getElementById('sSearch').value.trim(); st.page = 1; load(); };
  document.getElementById('sSearchBtn').addEventListener('click', doSearch);
  document.getElementById('sSearch').addEventListener('keydown', (e) => { if (e.key === 'Enter') doSearch(); });
  document.getElementById('sSearch').addEventListener('input', debounce(doSearch, 420));

  await load();
  return { refresh: load };
}
