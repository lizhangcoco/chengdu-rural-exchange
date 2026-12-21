import { get } from '../api.js';
import { esc, num, indBadge, statusBadge, imageSrc, pager, emptyBox, skeleton, debounce, date, dateTime, sourceUrl, caliberBox, SCOPE_NOTE } from '../ui.js';

export async function render(view, { state, query }) {
  const st = {
    q: query.q || '',
    industry: query.industry || '',
    street: query.street || '',
    scale: query.scale || '',
    status: query.status || '',
    sort: query.sort || 'publish',
    page: Number(query.page) || 1,
    pageSize: 12
  };
  const industries = state.industries;
  const scales = state.scaleBands;
  /* 从地图返回列表时用于恢复滚动位置（筛选与页码已在 URL 中） */
  const returnState = (() => {
    try {
      const v = JSON.parse(sessionStorage.getItem('projects:return') || 'null');
      sessionStorage.removeItem('projects:return');
      return v;
    } catch {
      return null;
    }
  })();

  view.innerHTML = `
    <div class="wrap">
      <div class="section-head" style="padding-top:20px">
        <div>
          <h2>交易项目</h2>
          <p>交易项目库与摸底建档同步生成，按设施农业、冷链加工、民宿文旅、商贸服务、劳务合作等业态归类，一宗一档、动态更新；挂牌、报名、竞价与成交状态随源站同步。</p>
        </div>
        <a class="more" href="#/map">在资源地图上选址 →</a>
      </div>

      <div class="filterbar">
        <div class="filter-line">
          <div class="filter-search">
            <input class="input" id="pSearch" placeholder="搜索项目名称、坐落或转出方" value="${esc(st.q)}" />
            <button class="btn btn-primary" id="pSearchBtn">检索</button>
          </div>
          <select class="select" id="pSort" style="width:150px">
            <option value="publish" ${st.sort === 'publish' ? 'selected' : ''}>最新发布</option>
            <option value="area" ${st.sort === 'area' ? 'selected' : ''}>面积从大到小</option>
            <option value="price" ${st.sort === 'price' ? 'selected' : ''}>挂牌价从高到低</option>
          </select>
        </div>
        <div class="filter-line">
          <span class="filter-label">业态</span>
          <div class="chip-row" id="pIndustry">
            <button class="chip sm ${!st.industry ? 'active' : ''}" data-ind="">全部</button>
            ${industries.map((i) => `<button class="chip sm ${st.industry === i.key ? 'active' : ''}" data-ind="${esc(i.key)}">${esc(i.name)}</button>`).join('')}
          </div>
        </div>
        <div class="filter-line">
          <span class="filter-label">街道</span>
          <div class="chip-row" id="pStreet">
            <button class="chip sm ${!st.street ? 'active' : ''}" data-street="">全部</button>
            ${['510190001', '510190002', '510190003', '510190004', '510190005', '510190006', '510190007', '510190008', '510190009']
              .map((code, i) => `<button class="chip sm ${st.street === code ? 'active' : ''}" data-street="${code}">${['华阳', '万安', '正兴', '兴隆', '煎茶', '新兴', '永兴', '籍田', '太平'][i]}</button>`)
              .join('')}
          </div>
        </div>
        <div class="filter-line">
          <span class="filter-label">状态</span>
          <div class="chip-row" id="pStatus">
            <button class="chip sm ${!st.status ? 'active' : ''}" data-status="">全部</button>
            <button class="chip sm ${st.status === 'listed' ? 'active' : ''}" data-status="listed">挂牌</button>
            <button class="chip sm ${st.status === 'dealt' ? 'active' : ''}" data-status="dealt">成交</button>
            <button class="chip sm ${st.status === 'terminated' ? 'active' : ''}" data-status="terminated">终止</button>
            <button class="chip sm ${st.status === 'other' ? 'active' : ''}" data-status="other">其它</button>
          </div>
        </div>
        <div class="filter-line">
          <span class="filter-label">规模</span>
          <div class="chip-row" id="pScale">
            <button class="chip sm ${!st.scale ? 'active' : ''}" data-scale="">不限</button>
            ${scales.map((s) => `<button class="chip sm ${st.scale === s.key ? 'active' : ''}" data-scale="${esc(s.key)}">${esc(s.name)}</button>`).join('')}
          </div>
        </div>
      </div>

      <div id="pResult" style="margin-top:16px"></div>
    </div>
  `;

  const result = document.getElementById('pResult');

  /* 卡片“在地图上查看”：只记录返回位置，不冒泡触发整卡跳详情 */
  result.addEventListener('click', (e) => {
    const a = e.target.closest('[data-map-project]');
    if (!a) return;
    e.stopPropagation();
    try {
      sessionStorage.setItem('projects:return', JSON.stringify({ hash: location.hash, scrollY: window.scrollY, at: Date.now() }));
    } catch { /* 隐私模式下忽略 */ }
  });

  const syncChips = () => {
    document.querySelectorAll('#pIndustry .chip').forEach((c) => c.classList.toggle('active', (c.dataset.ind || '') === st.industry));
    document.querySelectorAll('#pStreet .chip').forEach((c) => c.classList.toggle('active', (c.dataset.street || '') === st.street));
    document.querySelectorAll('#pStatus .chip').forEach((c) => c.classList.toggle('active', (c.dataset.status || '') === st.status));
    document.querySelectorAll('#pScale .chip').forEach((c) => c.classList.toggle('active', (c.dataset.scale || '') === st.scale));
  };

  const syncUrl = () => {
    const q = new URLSearchParams();
    Object.entries({ q: st.q, industry: st.industry, street: st.street, scale: st.scale, status: st.status, sort: st.sort, page: st.page > 1 ? st.page : '' })
      .forEach(([k, v]) => { if (v) q.set(k, v); });
    history.replaceState(null, '', `#/projects${q.toString() ? `?${q}` : ''}`);
  };

  async function load(silent = false) {
    if (!silent) result.innerHTML = `<div class="cards">${skeleton(6, 'pcard')}</div>`;
    const data = await get('/projects', {
      q: st.q, industry: st.industry, street: st.street, scale: st.scale, status: st.status,
      sort: st.sort, page: st.page, pageSize: st.pageSize
    });
    syncUrl();
    if (!data.items.length) {
      result.innerHTML = emptyBox('没有符合条件的交易项目', '试着放宽业态、街道或规模条件。');
      return;
    }
    result.innerHTML = `
      <div class="flex between center" style="margin-bottom:10px">
        <span class="small muted">共 <b>${num(data.announcements)}</b> 个项目（按项目编号去重）/ <b>${num(data.total)}</b> 个标的展示${data.multiListingGroups ? `（${num(data.multiListingGroups)} 个标的多次挂牌，已合并展示，公告明细保留在详情页）` : ''}${st.q ? `，关键词“${esc(st.q)}”` : ''}</span>
        <span class="small muted">数据更新 ${esc(dateTime(data.updatedAt))} · 第 ${data.page} / ${data.pages} 页</span>
      </div>
      <p class="small muted" style="margin:-2px 0 10px">四类互斥（当前筛选）：挂牌 <b>${num(data.categories.listed)}</b> · 成交 <b>${num(data.categories.dealt)}</b> · 终止 <b>${num(data.categories.terminated)}</b> · 其它 <b>${num(data.categories.other)}</b>，合计 <b>${num(data.categories.total)}</b> 宗</p>
      <p class="scope-note" style="margin:0 0 10px">${esc(SCOPE_NOTE)}</p>
      ${caliberBox([
        { name: '项目四类口径', text: data.caliber.category },
        { name: '项目总数', text: data.caliber.projectTotal }
      ], '统计口径')}
      <div class="cards">
        ${data.items.map(card).join('')}
      </div>
      ${pager(data, (p) => { st.page = p; load(); window.scrollTo({ top: 200, behavior: 'smooth' }); })}
    `;
  }

  const card = (p) => {
    const img = p.images?.[0] ? `<img src="${imageSrc(p.images[0])}" alt="${esc(p.xmname)}" loading="lazy" onerror="this.style.display='none'" />` : '';
    return `<article class="pcard">
      <a class="pcard-media" href="#/project/${esc(p.zcfxxid)}">
        ${img}
        ${!img ? '<span class="ph">TIANFU · RURAL PROPERTY</span>' : ''}
        <div class="pcard-badges">${indBadge(p.industry, industries)}${p.is_key ? '<span class="badge badge-key">重点推荐</span>' : ''}${p.listingCount > 1 ? `<span class="badge badge-ghost">共 ${num(p.listingCount)} 次挂牌</span>` : ''}</div>
      </a>
      <div class="pcard-body">
        <a class="pcard-title" href="#/project/${esc(p.zcfxxid)}">${esc(p.xmname)}</a>
        <div class="pcard-meta">
          <div>街道：<b>${esc(p.street || '—')}</b></div>
          <div>面积：<b>${p.area ? `${num(p.area, 1)} ${esc(p.area_unit)}` : '—'}</b></div>
          <div>期限：<b>${p.term_years ? `${num(p.term_years)} 年` : '—'}</b></div>
          <div>发布：<b>${esc(date(p.publish_at))}</b></div>
        </div>
        <div class="pcard-foot">
          <span class="pcard-price">${p.price ? `${num(p.price)} <small>${esc(p.price_unit)}</small>` : '价格面议'}</span>
          ${statusBadge(p)}
        </div>
        <div class="pcard-actions">
          <a class="btn btn-quiet btn-sm pcard-act" href="#/project/${esc(p.zcfxxid)}">查看详情</a>
          <a class="btn btn-ghost btn-sm pcard-act pcard-map" href="#/map?project=${encodeURIComponent(p.zcfxxid)}" data-map-project="${esc(p.zcfxxid)}">在地图上查看</a>
        </div>
        <a class="pcard-ext" href="${sourceUrl(p)}" target="_blank" rel="noopener noreferrer">进入交易系统</a>
      </div>
    </article>`;
  };

  document.getElementById('pSearchBtn').addEventListener('click', () => {
    st.q = document.getElementById('pSearch').value.trim();
    st.page = 1;
    load();
  });
  document.getElementById('pSearch').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      st.q = e.target.value.trim();
      st.page = 1;
      load();
    }
  });
  const dSearch = debounce(() => {
    st.q = document.getElementById('pSearch').value.trim();
    st.page = 1;
    load();
  }, 420);
  document.getElementById('pSearch').addEventListener('input', dSearch);
  document.getElementById('pSort').addEventListener('change', (e) => { st.sort = e.target.value; st.page = 1; load(); });

  document.getElementById('pIndustry').addEventListener('click', (e) => {
    const b = e.target.closest('[data-ind]');
    if (!b) return;
    st.industry = b.dataset.ind || '';
    st.page = 1;
    syncChips();
    load();
  });
  document.getElementById('pStreet').addEventListener('click', (e) => {
    const b = e.target.closest('[data-street]');
    if (!b) return;
    st.street = b.dataset.street || '';
    st.page = 1;
    syncChips();
    load();
  });
  document.getElementById('pStatus').addEventListener('click', (e) => {
    const b = e.target.closest('[data-status]');
    if (!b) return;
    st.status = b.dataset.status || '';
    st.page = 1;
    syncChips();
    load();
  });
  document.getElementById('pScale').addEventListener('click', (e) => {
    const b = e.target.closest('[data-scale]');
    if (!b) return;
    st.scale = b.dataset.scale || '';
    st.page = 1;
    syncChips();
    load();
  });

  await load();
  if (returnState && returnState.hash === location.hash && Date.now() - Number(returnState.at || 0) < 30 * 60 * 1000) {
    requestAnimationFrame(() => window.scrollTo({ top: Number(returnState.scrollY) || 0, behavior: 'auto' }));
  }
  return { refresh: () => load(true) };
}
