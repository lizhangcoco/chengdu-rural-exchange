import { get } from '../api.js';
import { esc, num, money, industryMeta, dateTime, sourceUrl, toast, SCOPE_NOTE } from '../ui.js';

/* 底图：天地图瓦片经服务端代理（/api/tianditu/:layer/:z/:x/:y），前端不接触密钥 */
const BASE_MODES = {
  img: { name: '影像', layers: ['img_w'] },
  img_label: { name: '影像+注记', layers: ['img_w', 'cia_w'] },
  vec: { name: '矢量', layers: ['vec_w', 'cva_w'] }
};

const METRICS = {
  projects: { key: 'projects', name: '项目总数', unit: '宗' },
  listed: { key: 'listed', name: '挂牌项目', unit: '宗' },
  dealt: { key: 'dealt', name: '成交项目', unit: '宗' },
  terminated: { key: 'terminated', name: '终止项目', unit: '宗' },
  other: { key: 'other', name: '其它项目', unit: '宗' }
};

/* 四类互斥口径：成交 > 终止 > 挂牌 > 其它；点位与图例只按 category 着色 */
const CATS = {
  listed: { key: 'listed', name: '挂牌', color: '#1f7a45' },
  dealt: { key: 'dealt', name: '成交', color: '#c2611a' },
  terminated: { key: 'terminated', name: '终止', color: '#8a94a6' },
  other: { key: 'other', name: '其它', color: '#7b5ea7' }
};
const CAT_KEYS = ['listed', 'dealt', 'terminated', 'other'];
const catKeyOf = (p) => (CATS[p.category] ? p.category : 'other');
const catColorOf = (p) => CATS[catKeyOf(p)].color;
const catNameOf = (p) => CATS[catKeyOf(p)].name;
/* 列表/卡片用的一行状态文案：挂牌日期 / 成交日期 */
const stateLineOf = (p) => {
  const parts = [];
  if (p.hasListing) parts.push(`挂牌 ${(p.publishAt || '').slice(0, 10) || '—'}`);
  if (p.hasDeal) parts.push(`成交 ${(p.dealAt || '').slice(0, 10) || '—'}`);
  return parts.join(' · ') || `${catNameOf(p)}公告`;
};

const TFX_CENTER = [30.42, 104.14];
const TFX_BOUNDS = [[30.28, 104.02], [30.54, 104.26]];

let leafletReady = null;
function loadLeaflet() {
  if (window.L) return Promise.resolve(window.L);
  if (leafletReady) return leafletReady;
  leafletReady = new Promise((resolve, reject) => {
    if (!document.querySelector('link[data-leaflet]')) {
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = '/assets/vendor/leaflet/leaflet.css';
      link.dataset.leaflet = '1';
      document.head.appendChild(link);
    }
    const s = document.createElement('script');
    s.src = '/assets/vendor/leaflet/leaflet.js';
    s.onload = () => resolve(window.L);
    s.onerror = () => reject(new Error('底图库加载失败'));
    document.body.appendChild(s);
  });
  return leafletReady;
}

export async function render(view, { state, query }) {
  const industries = state.industries;
  const st = {
    base: BASE_MODES[query.base] ? query.base : 'img_label',
    metric: METRICS[query.metric] ? query.metric : 'projects',
    industry: query.industry || '',
    year: query.year || '',
    street: query.street || '',
    view: query.view === 'matrix' ? 'matrix' : 'map',
    tab: query.tab === 'industry' ? 'industry' : 'zone',
    matrixYear: query.myear || '',
    state: ['all', ...CAT_KEYS].includes(query.state) ? query.state : 'all',
    /* 深链：#/map?project=<id|xmbh>，从项目详情“在地图上查看”进入 */
    project: query.project ? String(query.project).trim() : ''
  };
  /* 深链定位优先：忽略可能挡住目标项目的业态/年份/状态筛选，确保一定找到该点位 */
  if (st.project) {
    st.industry = '';
    st.year = '';
    st.state = 'all';
  }

  /* 统一维护地图 URL：保留筛选与当前项目，供详情页返回/前进后退恢复 */
  const mapUrl = (extra = {}) => {
    const q = new URLSearchParams({ base: st.base, metric: st.metric });
    if (st.industry) q.set('industry', st.industry);
    if (st.year) q.set('year', st.year);
    if (st.street) q.set('street', st.street);
    if (st.state !== 'all') q.set('state', st.state);
    if (st.project) q.set('project', st.project);
    for (const [k, v] of Object.entries(extra)) {
      if (v === null || v === '') q.delete(k);
      else q.set(k, v);
    }
    return `#/map?${q}`;
  };
  const writeUrl = (extra = {}) => history.replaceState(null, '', mapUrl(extra));
  const clearProject = () => { st.project = ''; };

  document.body.classList.add('route-map');

  /* 矩阵视图：与地图同一路由，独立数据源 /api/map/matrix（按 xmbh 去重，与台账同口径） */
  if (st.view === 'matrix') {
    view.innerHTML = '<div class="map-screen"><div class="map-loading">正在加载矩阵数据…</div></div>';
    const matrix = await get('/map/matrix', st.matrixYear ? { year: st.matrixYear } : {});
    return renderMatrix(view, { st, industries, matrix });
  }

  view.innerHTML = '<div class="map-screen"><div class="map-loading">正在加载影像底图…</div></div>';

  let mapData = await get('/map', { industry: st.industry, year: st.year });
  let geo = await get('/map/projects', { industry: st.industry, year: st.year });

  view.innerHTML = `
    <div class="map-screen" id="mapScreen">
      <div class="map-canvas" id="tdtMap"></div>

      <div class="map-topbar">
        <div class="map-seg" id="baseSwitch">
          ${Object.entries(BASE_MODES)
            .map(([k, m]) => `<button data-base="${k}" class="${st.base === k ? 'active' : ''}">${esc(m.name)}</button>`)
            .join('')}
        </div>
        <div class="map-topbar-right">
          <button class="map-chip map-only-desktop" id="btnShowFilters" style="display:none">筛选</button>
          <button class="map-chip map-only-desktop" id="btnShowPanel" style="display:none">街道详情</button>
          <button class="map-chip" id="btnMatrix">矩阵视图</button>
          <button class="map-chip" id="btnLocate">回到天府新区</button>
          <button class="map-chip map-only-mobile" id="btnFilters">筛选</button>
          <button class="map-chip map-only-mobile" id="btnPanel">街道详情</button>
        </div>
      </div>

      <aside class="map-sheet map-sheet-left" id="filterSheet">
        <div class="sheet-head">
          <b>筛选与图例</b>
          <button class="sheet-close" data-close="filterSheet">收起</button>
        </div>
        <div class="sheet-body">
          <div class="fld">
            <div class="fld-label">项目四类（互斥）</div>
            <div class="chip-row" id="stateChips">
              <button class="chip sm ${st.state === 'all' ? 'active' : ''}" data-state="all">全部 <b>${num(geo.stats.total)}</b></button>
              ${CAT_KEYS.map((k) => `<button class="chip sm ${st.state === k ? 'active' : ''}" data-state="${k}">${esc(CATS[k].name)} <b>${num(geo.stats[k])}</b></button>`).join('')}
            </div>
            <div class="map-state-note">挂牌 ${num(geo.stats.listed)} · 成交 ${num(geo.stats.dealt)} · 终止 ${num(geo.stats.terminated)} · 其它 ${num(geo.stats.other)}，四项互斥，合计 ${num(geo.stats.total)} 宗</div>
          </div>
          <div class="fld">
            <div class="fld-label">业态</div>
            <div class="chip-row" id="industryChips">
              <button class="chip sm ${!st.industry ? 'active' : ''}" data-ind="">全部</button>
              ${industries.map((i) => `<button class="chip sm ${st.industry === i.key ? 'active' : ''}" data-ind="${esc(i.key)}">${esc(i.name)}</button>`).join('')}
            </div>
          </div>
          <div class="fld">
            <div class="fld-label">挂牌年份</div>
            <div class="chip-row" id="yearChips">
              <button class="chip sm ${!st.year ? 'active' : ''}" data-year="">全部</button>
              ${(mapData.years || []).slice().sort().reverse().map((y) => `<button class="chip sm ${st.year === y ? 'active' : ''}" data-year="${esc(y)}">${esc(y)}</button>`).join('')}
            </div>
          </div>
          <div class="fld">
            <div class="fld-label">街道气泡指标</div>
            <div class="map-seg sm" id="metricSwitch">
              ${Object.entries(METRICS).map(([k, m]) => `<button data-metric="${k}" class="${st.metric === k ? 'active' : ''}">${esc(m.name)}</button>`).join('')}
            </div>
          </div>
          <div class="fld">
            <div class="fld-label">街道（点击定位）</div>
            <div class="street-list" id="streetList"></div>
          </div>
          <div class="fld">
            <div class="fld-label">图例（四类互斥）</div>
            <div class="map-legend">
              ${CAT_KEYS.map((k) => `<span><i class="st-${k}"></i>${esc(CATS[k].name)} ${num(geo.stats[k])}</span>`).join('')}
              <span><i class="pt"></i>社区级近似</span>
              <span><i class="pt manual"></i>人工校准</span>
              <span><i class="pt pending"></i>位置待核</span>
            </div>
            <div class="map-legend-sub">四项互斥，合计 ${num(geo.stats.total)} 宗；业态颜色仅在悬停卡片与街道面板中显示</div>
          </div>
          <div class="fld">
            <div class="fld-label">点位图层</div>
            <div class="chip-row" id="layerChips">
              <button class="chip sm active" data-layer="locatable">可定位项目</button>
              <button class="chip sm" data-layer="pending">位置待核（${num(geo.stats.pending)} 宗）</button>
            </div>
          </div>
          <div class="map-note">
            <b>四类口径（互斥）：</b>成交 = 有 002/003 成交公告；终止 = 有 006 终止公告且未成交；挂牌 = 有 001 挂牌公告且未成交、未终止（当前在挂）；其它 = 无挂牌、无成交、无终止，仅有鉴证/中止/变更等公告。判定优先级 成交 &gt; 终止 &gt; 挂牌 &gt; 其它，每个项目只归一类，四项合计 ${num(geo.stats.total)} 宗、不重叠。
            社区级 / 人工校准项目在镇级缩放（z≥11）显示独立标记，密集处自动聚合；街道级与无坐标项目（共 ${num(geo.stats.pending)} 宗）进入“位置待核”图层，按街道中心聚合，不丢点。
            <br /><b>数据：</b>与盘活台账同一套项目库，按项目编号去重，随同步与人工校正更新。
            <p class="scope-note">${esc(SCOPE_NOTE)}</p>
          </div>
        </div>
      </aside>

      <aside class="map-sheet map-sheet-right" id="panelSheet">
        <div class="sheet-head">
          <b id="panelTitle">街道详情</b>
          <button class="sheet-close" data-close="panelSheet">收起</button>
        </div>
        <div class="sheet-body" id="streetPanel">
          <div class="empty-note">点击地图气泡、街道列表或项目点位查看详情。</div>
        </div>
      </aside>

      <div class="map-foot" id="mapFoot"></div>
      <div class="point-card" id="pointCard" hidden></div>
      <div class="point-sheet" id="pointSheet" hidden></div>
    </div>
  `;

  const screen = document.getElementById('mapScreen');
  const L = await loadLeaflet();
  /* 路由已切走时容器不存在，直接结束，避免 Leaflet 抛 “Map container not found” */
  if (!document.getElementById('tdtMap')) return null;

  const map = L.map('tdtMap', {
    zoomControl: false,
    attributionControl: true,
    minZoom: 9,
    maxZoom: 18,
    center: TFX_CENTER,
    zoom: 12,
    zoomSnap: 0.5
  });
  L.control.zoom({ position: 'bottomright' }).addTo(map);
  L.control.scale({ position: 'bottomright', imperial: false, maxWidth: 130 }).addTo(map);
  window.__tdtMap = map;

  const tile = (layer) =>
    L.tileLayer(`/api/tianditu/${layer}/{z}/{x}/{y}`, {
      minZoom: 3,
      maxZoom: 18,
      maxNativeZoom: 18,
      attribution: '底图 © 天地图（影像与注记经服务端代理）',
      crossOrigin: true
    });

  let baseGroup = [];
  function applyBase() {
    baseGroup.forEach((l) => map.removeLayer(l));
    baseGroup = BASE_MODES[st.base].layers.map((l) => tile(l).addTo(map));
  }
  applyBase();

  const POINT_ZOOM = 11; /* 镇级缩放：达到该级别即显示独立项目标记 */
  let showPending = false;

  const streetLayer = L.layerGroup().addTo(map);
  const projectLayer = L.layerGroup().addTo(map);
  const pendingLayer = L.layerGroup();
  const highlightLayer = L.layerGroup().addTo(map);
  const pendingMarkers = new Map(); /* 待核图层标记：streetKey → marker，供深链打开指定街道聚合卡 */

  /* 深链目标高亮：外圈脉冲 + 内圈描边；待核项目用虚线，明确不是精确点位 */
  function highlightAt(latlng, pending = false) {
    highlightLayer.clearLayers();
    L.circleMarker(latlng, {
      radius: pending ? 19 : 17,
      color: pending ? '#d99a1f' : '#0b3382',
      weight: 2,
      opacity: 0.95,
      fill: false,
      dashArray: pending ? '4 5' : null,
      className: 'pc-highlight'
    }).addTo(highlightLayer);
    L.circleMarker(latlng, {
      radius: pending ? 14 : 12,
      color: '#ffffff',
      weight: 3,
      opacity: 0.95,
      fill: false
    }).addTo(highlightLayer);
  }
  function clearHighlight() {
    highlightLayer.clearLayers();
  }

  const shortName = (n) => String(n || '').replace('街道', '');
  const dominant = (s) => {
    let best = null;
    let n = -1;
    for (const [k, v] of Object.entries(s.mix || {})) if (v > n) { n = v; best = k; }
    return industryMeta(best, industries);
  };

  function renderBubbles() {
    streetLayer.clearLayers();
    const max = Math.max(1, ...mapData.streets.map((s) => s[METRICS[st.metric].key] || 0));
    mapData.streets.forEach((s) => {
      const v = s[METRICS[st.metric].key] || 0;
      if (!v && s.code === 'unknown') return;
      const ind = dominant(s);
      const r = 9 + 18 * Math.sqrt(v / max);
      /* 气泡主色：选择某类指标时用该类颜色，否则用数量最多的类别颜色；业态在 tooltip 次显示 */
      const topCat = CAT_KEYS.reduce((a, k) => ((s[k] || 0) > (s[a] || 0) ? k : a), 'listed');
      const fill = CATS[st.metric === 'projects' ? topCat : st.metric].color;
      const marker = L.circleMarker([s.lat, s.lng], {
        radius: r,
        color: '#ffffff',
        weight: 2,
        fillColor: fill,
        fillOpacity: 0.82
      }).addTo(streetLayer);
      marker.bindTooltip(
        `<b>${esc(s.name)}</b><br/>挂牌 ${num(s.listed || 0)} · 成交 ${num(s.dealt || 0)} · 终止 ${num(s.terminated || 0)} · 其它 ${num(s.other || 0)}<br/>四项互斥，合计 ${num(s.projects || 0)} 宗 · 主要业态 ${esc(ind.name)}<br/>${esc(METRICS[st.metric].name)} ${num(v)} ${esc(METRICS[st.metric].unit)}`,
        { direction: 'top', offset: [0, -r], className: 'tdt-tip' }
      );
      marker.bindTooltip(`${esc(shortName(s.name))} ${num(v)}`, {
        permanent: true,
        direction: 'center',
        className: 'tdt-bubble-label'
      });
      marker.on('click', () => selectStreet(s.code, { fly: true, open: true }));
    });
  }

  /* ---------- 点位详情卡（悬停跟随 / 移动端底部卡） ---------- */
  const cardEl = document.getElementById('pointCard');
  const sheetEl = document.getElementById('pointSheet');
  let hideTimer = null;

  /* ≤1180（手机/平板）用底部抽屉承载点位详情，与 CSS 断点保持一致 */
  const isMobile = () => window.innerWidth <= 1180;

  /* 源站公告链接：只输出绝对地址；相对地址按源站域名补全，空值不显示死按钮 */
  const SOURCE_ORIGIN = 'https://zc.cdaee.com';
  function noticeUrl(p) {
    const raw = String(p.sourceUrl || '').trim();
    if (!raw) return '';
    if (/^https?:\/\//i.test(raw)) return raw;
    if (raw.startsWith('//')) return `https:${raw}`;
    return `${SOURCE_ORIGIN}${raw.startsWith('/') ? '' : '/'}${raw}`;
  }

  function priceText(p) {
    const unit = p.priceUnit ? ` ${esc(p.priceUnit)}` : '';
    if (p.hasDeal) {
      /* 成交总额是“万元”级金额，不再叠加挂牌计价单位（元/年、元/亩/年） */
      if (p.dealAmount) return { label: '成交价', value: money(p.dealAmount) };
      if (p.dealPrice) return { label: '成交价', value: `${num(p.dealPrice)}${unit}` };
    }
    if (p.price) return { label: '挂牌价', value: `${num(p.price)}${unit}` };
    return { label: '价格', value: '面议' };
  }

  function detailHtml(p, { close = false } = {}) {
    const ind = industryMeta(p.industry, industries);
    const area = p.area ? `${num(p.area, 2)} ${esc(p.areaUnit || '')}` : '未标注';
    const price = priceText(p);
    const pub = (p.publishAt || '').slice(0, 10) || '—';
    const dealAt = (p.dealAt || '').slice(0, 10) || '—';
    const loc = [p.street, p.village].filter(Boolean).join(' · ') || '—';
    const url = noticeUrl(p);
    const stateBadge = `<span class="pc-badge st-${catKeyOf(p)}">${esc(catNameOf(p))}</span>`;
    const precisionName = p.hasCoord === false ? '无坐标·待核'
      : p.precision === 'manual' ? '人工校准'
        : p.precision === 'community' ? '社区级近似' : '街道中心·待核';
    const precisionClass = p.precision === 'manual' ? 'manual' : p.precision === 'community' ? 'approx' : 'pending';
    const pendingNote = p.precision === 'street'
      ? '<div class="pc-pending-note">位置待核：该项目仅有街道级位置，地图按街道中心展示，不代表地块精确坐标。</div>'
      : '';
    return `
      ${close ? '<button class="pc-close" data-pc-close type="button" aria-label="关闭详情">×</button>' : ''}
      <div class="pc-title">${esc(p.name)}</div>
      <div class="pc-sub">
        ${stateBadge}
        <span class="pc-badge st">${esc(p.status || '—')}</span>
        <span class="pc-badge" style="background:${ind.color}1a;color:${ind.color}">${esc(ind.name)}</span>
        <span class="pc-badge ${precisionClass}">${precisionName}</span>
      </div>
      ${pendingNote}
      <div class="pc-rows">
        <div><span>项目编号</span><b>${esc(p.xmbh || p.id)}</b></div>
        <div><span>街道 / 村</span><b>${esc(loc)}</b></div>
        <div><span>面积</span><b>${area}</b></div>
        <div><span>${price.label}</span><b>${price.value}</b></div>
        ${p.hasListing ? `<div><span>挂牌日期</span><b>${esc(pub)}</b></div>` : ''}
        ${p.hasDeal ? `<div><span>成交日期</span><b>${esc(dealAt)}</b></div>` : ''}
      </div>
      <div class="pc-actions">
        <a class="btn btn-primary btn-sm" href="#/project/${esc(p.id)}">项目详情</a>
        ${url
          ? `<a class="btn btn-ghost btn-sm" href="${esc(url)}" target="_blank" rel="noopener noreferrer">进入交易系统</a>`
          : '<span class="pc-nolink">暂无原文链接</span>'}
      </div>`;
  }

  function positionCard(ev) {
    const pad = 16;
    const rect = cardEl.getBoundingClientRect();
    let x = ev.clientX + pad;
    let y = ev.clientY + pad;
    if (x + rect.width > window.innerWidth - 8) x = ev.clientX - rect.width - pad;
    if (y + rect.height > window.innerHeight - 8) y = ev.clientY - rect.height - pad;
    cardEl.style.left = `${Math.max(8, x)}px`;
    cardEl.style.top = `${Math.max(8, y)}px`;
  }

  let pinned = false;

  function showCard(html, ev) {
    if (pinned) return;
    clearTimeout(hideTimer);
    cardEl.innerHTML = html;
    cardEl.hidden = false;
    positionCard(ev);
  }

  function hideCard(delay = 0) {
    clearTimeout(hideTimer);
    if (pinned) return;
    if (!delay) { cardEl.hidden = true; return; }
    hideTimer = setTimeout(() => { cardEl.hidden = true; }, delay);
  }

  /* 点击标记后固定详情卡：卡片不随鼠标移出消失，可从容移入并点击按钮 */
  function pinCard(html, latlng) {
    pinned = true;
    clearTimeout(hideTimer);
    cardEl.innerHTML = html;
    cardEl.classList.add('pinned');
    cardEl.hidden = false;
    if (latlng) {
      const pt = map.latLngToContainerPoint(latlng);
      const box = map.getContainer().getBoundingClientRect();
      positionCard({ clientX: box.left + pt.x, clientY: box.top + pt.y });
    }
  }

  function unpinCard() {
    if (!pinned) return;
    pinned = false;
    cardEl.classList.remove('pinned');
    hideCard(0);
    clearHighlight();
    if (st.project) {
      st.project = '';
      writeUrl({ project: null });
    }
  }

  /* 聚合卡内滚动到当前深链目标行，避免只落在聚合中心 */
  function markTargetIn(el) {
    const hit = el?.querySelector?.('.is-target');
    if (hit) hit.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }

  cardEl.addEventListener('mouseenter', () => clearTimeout(hideTimer));
  cardEl.addEventListener('mouseleave', () => {
    if (!pinned) hideCard(140);
  });
  /* 卡片内的点击/拖拽不能传给地图，避免触发拖拽或缩放 */
  if (L.DomEvent?.disableClickPropagation) {
    L.DomEvent.disableClickPropagation(cardEl);
    L.DomEvent.disableScrollPropagation(cardEl);
  }
  ['mousedown', 'mouseup', 'click', 'dblclick', 'pointerdown', 'touchstart'].forEach((type) => {
    cardEl.addEventListener(type, (e) => e.stopPropagation());
  });
  cardEl.addEventListener('click', (e) => {
    if (e.target.closest('[data-pc-close]')) unpinCard();
  });

  function bindHover(marker, html) {
    marker.on('mouseover', (e) => {
      if (pinned) return;
      showCard(html, e.originalEvent);
    });
    marker.on('mousemove', (e) => {
      if (!pinned) positionCard(e.originalEvent);
    });
    /* 离开标记后留 420ms 宽限，便于鼠标从容移入卡片 */
    marker.on('mouseout', () => {
      if (!pinned) hideCard(420);
    });
  }

  function openSheet(list, { targetId = '' } = {}) {
    const many = list.length > 1;
    const ordered = targetId ? [...list].sort((a, b) => (b.id === targetId) - (a.id === targetId)) : list;
    sheetEl.innerHTML = `
      <div class="ps-head">
        <b>${many ? `${esc(list[0].street || '')} · ${list.length} 宗项目` : '项目点位'}</b>
        <button class="sheet-close" id="psClose">关闭</button>
      </div>
      <div class="ps-body">
        ${many
          ? `${ordered.slice(0, 12).map((p) => {
              const url = noticeUrl(p);
              return `<div class="ps-row ${p.id === targetId ? 'is-target' : ''}">
              <a href="#/project/${esc(p.id)}">${esc(p.name)}</a>${p.id === targetId ? '<span class="pc-target-tag">当前定位</span>' : ''}
              <div class="small muted">${esc(stateLineOf(p))} · ${p.area ? `${num(p.area, 2)} ${esc(p.areaUnit || '')}` : '面积未标注'} · ${esc(p.status || '')} · ${esc(priceText(p).value)}${
                url
                  ? ` · <a href="${esc(url)}" target="_blank" rel="noopener noreferrer">进入交易系统</a>`
                  : ' · <span>暂无原文链接</span>'
              }</div>
            </div>`;
            }).join('')}${list.length > 12 ? '<div class="small muted">仅显示前 12 宗，更多请到项目库查看。</div>' : ''}`
          : detailHtml(list[0])}
      </div>`;
    sheetEl.hidden = false;
    document.getElementById('psClose').addEventListener('click', () => { sheetEl.hidden = true; });
    const hit = sheetEl.querySelector('.ps-row.is-target');
    if (hit) hit.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }

  function popupFor(list, { close = false, targetId = '' } = {}) {
    if (list.length === 1) return detailHtml(list[0], { close });
    /* 深链目标置顶：同坐标聚合多宗时，目标项目必须出现在卡片首屏并高亮 */
    const ordered = targetId ? [...list].sort((a, b) => (b.id === targetId) - (a.id === targetId)) : list;
    const rows = ordered.slice(0, 8).map((p) => {
      const url = noticeUrl(p);
      return `<div class="tdt-pending-row ${p.id === targetId ? 'is-target' : ''}">
        <a href="#/project/${esc(p.id)}">${esc(p.name)}</a>${p.id === targetId ? '<span class="pc-target-tag">当前定位</span>' : ''}
        <div class="small muted">${esc(stateLineOf(p))} · ${p.area ? `${num(p.area, 2)} ${esc(p.areaUnit || '')}` : '面积未标注'} · ${esc(p.status || '')}${
          url
            ? ` · <a href="${esc(url)}" target="_blank" rel="noopener noreferrer">进入交易系统</a>`
            : ' · <span>暂无原文链接</span>'
        }</div>
      </div>`;
    }).join('');
    return `${close ? '<button class="pc-close" data-pc-close type="button" aria-label="关闭详情">×</button>' : ''}
      <div class="pc-title">${esc(list[0].street || '')} · ${list.length} 宗项目${targetId ? '<span class="pc-target-tag">已定位目标</span>' : ''}</div>
      <div class="pc-rows"><div><span>点位</span><b>同一村/社区近似坐标，非地块级</b></div></div>
      <div class="tdt-pending-list">${rows}${list.length > 8 ? '<div class="small muted">仅显示前 8 宗。</div>' : ''}</div>`;
  }

  function clusterPoints(points, zoom, size) {
    const buckets = new Map();
    points.forEach((p) => {
      const pt = map.project([p.lat, p.lng], zoom);
      const k = `${Math.floor(pt.x / size)}:${Math.floor(pt.y / size)}`;
      if (!buckets.has(k)) buckets.set(k, { points: [], x: 0, y: 0 });
      const b = buckets.get(k);
      b.points.push(p);
      b.x += pt.x;
      b.y += pt.y;
    });
    return [...buckets.values()].map((b) => ({
      points: b.points,
      latlng: map.unproject([b.x / b.points.length, b.y / b.points.length], zoom)
    }));
  }

  /* 四类筛选：全部 = 挂牌 + 成交 + 终止 + 其它（都展示，便于核对不丢点）；其余按 category 精确匹配 */
  const matchState = (p) => st.state === 'all' || catKeyOf(p) === st.state;

  /* 可定位项目：community / manual；按当前缩放聚合或打独立点 */
  function renderProjects() {
    projectLayer.clearLayers();
    hideCard();
    const locatable = geo.points.filter((p) => (p.precision === 'community' || p.precision === 'manual') && matchState(p));
    const list = locatable;
    const zoom = map.getZoom();

    if (zoom < POINT_ZOOM) {
      /* 低缩放：网格聚合，点击放大到项目点 */
      clusterPoints(list, zoom, 92).forEach((c) => {
        if (c.points.length === 1) {
          const p = c.points[0];
          L.circleMarker(c.latlng, {
            radius: 7, color: p.precision === 'manual' ? '#0b3382' : '#fff', weight: 2,
            fillColor: catColorOf(p), fillOpacity: 0.95, bubblingMouseEvents: false
          }).addTo(projectLayer)
            .on('click', () => {
              st.project = p.id;
              writeUrl({ project: p.id });
              if (isMobile()) openSheet([p]);
              else map.setView(c.latlng, POINT_ZOOM + 1);
            });
          return;
        }
        const r = Math.min(30, 13 + 7 * Math.sqrt(c.points.length));
        const m = L.circleMarker(c.latlng, {
          radius: r, color: '#fff', weight: 2, fillColor: '#0b3382', fillOpacity: 0.82
        }).addTo(projectLayer);
        m.bindTooltip(`<b>${c.points.length} 宗</b><br/>点击放大查看`, { direction: 'top', offset: [0, -r], className: 'tdt-tip' });
        m.bindTooltip(`<span class="cluster-label">${c.points.length}</span>`, {
          permanent: true, direction: 'center', className: 'tdt-cluster-label'
        });
        m.on('click', () => map.setView(c.latlng, Math.min(15, zoom + 2)));
      });
      return;
    }

    /* 镇级及以上：同一坐标合并，避免完全重叠；独立标记支持悬停详情 */
    const byPoint = new Map();
    list.forEach((p) => {
      const k = `${p.lat.toFixed(5)},${p.lng.toFixed(5)}`;
      if (!byPoint.has(k)) byPoint.set(k, []);
      byPoint.get(k).push(p);
    });
    byPoint.forEach((group) => {
      const p = group[0];
      const marker = L.circleMarker([p.lat, p.lng], {
        radius: group.length > 1 ? 9 : 7.5,
        color: p.precision === 'manual' ? '#0b3382' : '#fff',
        weight: 2,
        fillColor: catColorOf(p),
        fillOpacity: 0.95,
        bubblingMouseEvents: false
      }).addTo(projectLayer);

      if (!isMobile()) {
        /* 悬停预览 + 点击固定（固定后卡片可从容移入并点击按钮） */
        const hoverHtml = detailHtml(p) + (group.length > 1
          ? `<div class="pc-more">同一村/社区近似坐标下共 ${group.length} 宗，点击标记查看全部</div>`
          : '');
        const pinHtml = group.length > 1 ? popupFor(group, { close: true, targetId: p.id }) : detailHtml(p, { close: true });
        bindHover(marker, hoverHtml);
        marker.on('click', (e) => {
          /* 阻止继续冒泡到地图，避免“点标记→固定卡片”后又被地图空白点击取消 */
          if (e.originalEvent) L.DomEvent.stopPropagation(e.originalEvent);
          st.project = p.id;
          writeUrl({ project: p.id });
          highlightAt([p.lat, p.lng]);
          pinCard(pinHtml, [p.lat, p.lng]);
          markTargetIn(cardEl);
        });
      } else {
        marker.on('click', (e) => {
          if (e.originalEvent) L.DomEvent.stopPropagation(e.originalEvent);
          st.project = p.id;
          writeUrl({ project: p.id });
          hideCard();
          openSheet(group, { targetId: p.id });
        });
      }
    });
  }

  /* 待核图层：街道中心聚合，默认不展开 */
  function renderPending() {
    pendingLayer.clearLayers();
    pendingMarkers.clear();
    if (!showPending) {
      if (map.hasLayer(pendingLayer)) map.removeLayer(pendingLayer);
      return;
    }
    if (!map.hasLayer(pendingLayer)) map.addLayer(pendingLayer);
    const pending = geo.points.filter((p) => p.precision !== 'community' && p.precision !== 'manual' && matchState(p));
    const list = pending;
    const target = st.project ? geo.points.find((p) => p.id === st.project || (p.xmbh && p.xmbh === st.project)) : null;
    const targetId = target ? target.id : '';
    const byStreet = new Map();
    list.forEach((p) => {
      const key = p.streetCode || p.street || 'unknown';
      if (!byStreet.has(key)) byStreet.set(key, []);
      byStreet.get(key).push(p);
    });
    byStreet.forEach((group, key) => {
      const first = group[0];
      const avg = group.reduce((a, p) => [a[0] + p.lat / group.length, a[1] + p.lng / group.length], [0, 0]);
      const coords = Number.isFinite(avg[0]) && avg[0] ? avg : streetCenter(key) || [first.lat, first.lng];
      const icon = L.divIcon({
        className: 'tdt-pending',
        html: `<span>${group.length} 宗<br/>位置待核</span>`,
        iconSize: [58, 40],
        iconAnchor: [29, 20]
      });
      const catCount = (k) => group.filter((p) => catKeyOf(p) === k).length;
      const rows = group.slice(0, 8).map((p) => `<div class="tdt-pending-row ${p.id === targetId ? 'is-target' : ''}">
          <a href="#/project/${esc(p.id)}">${esc(p.name)}</a>${p.id === targetId ? '<span class="pc-target-tag">当前定位 · 位置待核</span>' : ''}
          <div class="small muted">${esc(stateLineOf(p))} · ${p.area ? `${num(p.area, 2)} ${esc(p.areaUnit || '')}` : '面积未标注'} · ${esc(p.status || '')}</div>
        </div>`).join('');
      const marker = L.marker(coords, { icon })
        .addTo(pendingLayer)
        .bindPopup(
          `<div class="tdt-pop">
            <div class="tdt-pop-title">${esc(first.street || '未归属街道')} · ${group.length} 宗</div>
            <div class="tdt-pop-note">挂牌 ${catCount('listed')} · 成交 ${catCount('dealt')} · 终止 ${catCount('terminated')} · 其它 ${catCount('other')} 宗（四项互斥，合计 ${group.length} 宗）；未定位到村/社区，按街道中心聚合展示，位置待核。</div>
            <div class="tdt-pending-list">${rows}${group.length > 8 ? '<div class="small muted">仅显示前 8 宗，更多请到项目库筛选该街道。</div>' : ''}</div>
            <div class="tdt-pop-actions"><a class="btn btn-ghost btn-sm" href="#/projects?street=${esc(first.streetCode || '')}">查看该街道项目</a></div>
          </div>`,
          { maxWidth: 340, autoPan: false }
        );
      pendingMarkers.set(key, marker);
    });
  }

  const streetCenter = (code) => {
    const s = mapData.streets.find((x) => x.code === code);
    return s ? [s.lat, s.lng] : null;
  };

  /* 待核项目归属：优先街道编码，其次按街道名称反查，最后归入 unknown */
  const streetCodeOf = (p) => p.streetCode || (mapData.streets.find((s) => s.name === p.street)?.code) || 'unknown';
  const streetKeyOf = (p) => p.streetCode || p.street || 'unknown';

  /* 深链定位：可定位项目居中放大并固定卡片；待核项目回落街道中心并打开待核聚合卡 */
  async function focusProject(p) {
    if (!p) return false;
    st.project = p.id;
    if (p.precision === 'street') {
      showPending = true;
      document.querySelectorAll('#layerChips .chip').forEach((x) => x.classList.toggle('active', x.dataset.layer === 'pending'));
      const code = streetCodeOf(p);
      if (code !== 'unknown') await selectStreet(code, { fly: false });
      map.setView(streetCenter(code) || [p.lat, p.lng], 14, { animate: false });
      renderBubbles();
      renderProjects();
      renderPending();
      const marker = pendingMarkers.get(streetKeyOf(p));
      const ll = marker ? marker.getLatLng() : (streetCenter(code) || [p.lat, p.lng]);
      /* 以实际聚合点为中心，保证弹窗落在两侧面板之间的可视区 */
      map.setView(ll, 14, { animate: false });
      highlightAt(ll, true);
      if (marker) {
        marker.openPopup();
        markTargetIn(marker.getPopup()?.getElement());
        /* 移动端顶部工具条会遮住弹窗顶端：把聚合点下移到弹窗完整可见的位置 */
        if (isMobile()) map.panInside(ll, { paddingTopLeft: [8, 400], paddingBottomRight: [8, 24], animate: false });
      }
      writeUrl({ project: p.id, street: code === 'unknown' ? null : code });
      return true;
    }
    map.setView([p.lat, p.lng], 16, { animate: false });
    renderBubbles();
    renderProjects();
    renderPending();
    highlightAt([p.lat, p.lng]);
    /* 同一村/社区坐标可能聚合多宗：卡片列出全部并高亮当前项目，不是只落到聚合中心 */
    const group = geo.points.filter((x) => (x.precision === 'community' || x.precision === 'manual')
      && x.lat.toFixed(5) === p.lat.toFixed(5) && x.lng.toFixed(5) === p.lng.toFixed(5) && matchState(x));
    const list = group.length ? group : [p];
    if (isMobile()) {
      openSheet(list, { targetId: p.id });
    } else {
      pinCard(list.length > 1 ? popupFor(list, { close: true, targetId: p.id }) : detailHtml(p, { close: true }), [p.lat, p.lng]);
      markTargetIn(cardEl);
    }
    if (p.streetCode) selectStreet(p.streetCode, { fly: false });
    writeUrl({ project: p.id });
    return true;
  }

  function syncBubbleVisibility() {
    const lowZoom = map.getZoom() < POINT_ZOOM;
    if (lowZoom) {
      if (!map.hasLayer(streetLayer)) {
        map.addLayer(streetLayer);
        /* 重新绑定一次，确保常驻街道名标签在图层重新显示后可见 */
        renderBubbles();
      }
    } else if (map.hasLayer(streetLayer)) {
      map.removeLayer(streetLayer);
    }
    renderProjects();
    renderPending();
    document.getElementById('mapFoot').dataset.zoom = lowZoom ? 'out' : 'in';
  }

  function renderStreetList() {
    const list = [...mapData.streets].sort((a, b) => (b[METRICS[st.metric].key] || 0) - (a[METRICS[st.metric].key] || 0));
    const max = Math.max(1, ...list.map((s) => s[METRICS[st.metric].key] || 0));
    document.getElementById('streetList').innerHTML = list
      .map(
        (s) => `<button data-street="${esc(s.code)}" class="${st.street === s.code ? 'active' : ''}">
          <span class="nm">${esc(shortName(s.name))}</span>
          <span class="n">${num(s[METRICS[st.metric].key] || 0)}${esc(METRICS[st.metric].unit)}</span>
          <span class="bar"><i style="width:${((s[METRICS[st.metric].key] || 0) / max) * 100}%"></i></span>
        </button>`
      )
      .join('');
  }

  function renderFoot() {
    const indName = st.industry ? industryMeta(st.industry, industries).name : '全部业态';
    const y = st.year ? `${st.year} 年挂牌` : '全部年份';
    const compact = window.innerWidth <= 900;
    const total = num(mapData.streets.reduce((a, s) => a + (s[METRICS[st.metric].key] || 0), 0));
    const stTxt = `挂牌 <b>${num(geo.stats.listed)}</b> · 成交 <b>${num(geo.stats.dealt)}</b> · 终止 <b>${num(geo.stats.terminated)}</b> · 其它 <b>${num(geo.stats.other)}</b> · 待核 <b>${num(geo.stats.pending)}</b>`;
    const loc = geo.community + geo.manual;
    const stateName = st.state === 'all' ? '全部' : CATS[st.state].name;
    const dotColor = st.state === 'all' ? '#0b3382' : CATS[st.state].color;
    document.getElementById('mapFoot').innerHTML = compact
      ? `<span class="foot-dot" style="background:${dotColor}"></span>
         <b>${esc(stateName)}</b> · ${stTxt} · 合计 ${num(geo.stats.total)} 宗 · 已定位 ${num(loc)}（社区级 ${num(geo.community)}${geo.manual ? ` / 人工校准 ${num(geo.manual)}` : ''}）`
      : `
      <span class="foot-dot" style="background:${dotColor}"></span>
      <b>${esc(stateName)}</b> · ${esc(indName)} · ${esc(y)} · 项目 <b>${num(geo.total)}</b> 宗（四类互斥合计）· ${stTxt}
      · 已定位 <b>${num(loc)}</b> 宗（社区级 ${num(geo.community)}${geo.manual ? ` / 人工校准 ${num(geo.manual)}` : ''}）
      <span class="foot-sep">|</span> 数据更新 ${esc(dateTime(mapData.updatedAt) || '—')}
      <span class="foot-sep">|</span> ${esc(METRICS[st.metric].name)}合计 <b>${total}</b> ${esc(METRICS[st.metric].unit)}
    `;
  }

  async function selectStreet(code, { fly = false, open = false } = {}) {
    st.street = code;
    renderStreetList();
    renderProjects();
    renderPending();
    if (fly) {
      const c = streetCenter(code);
      if (c) map.flyTo(c, Math.max(POINT_ZOOM + 1, map.getZoom()), { duration: 0.6 });
    }
    const panel = document.getElementById('streetPanel');
    panel.innerHTML = '<div class="skeleton loading-block" style="height:120px"></div>';
    try {
      const d = await get(`/streets/${code}`);
      panel.innerHTML = streetPanelHtml(d);
      document.getElementById('panelTitle').textContent = d.name;
      if (open && window.innerWidth <= 1180) document.getElementById('panelSheet').classList.add('open');
    } catch (e) {
      panel.innerHTML = `<div class="empty-note">${esc(e.message || '街道详情加载失败')}</div>`;
    }
    const url = mapUrl({ project: st.project || null });
    history.replaceState(null, '', url);
  }

  function streetPanelHtml(d) {
    const s = d.stats || {};
    const mix = d.mix || [];
    const totalMix = mix.reduce((a, b) => a + b.n, 0) || 1;
    return `
      <div class="mp-head">
        <div class="mp-title">
          <span class="badge badge-ghost">${num(s.villages)} 个村（社区）</span>
          <span class="badge badge-listing">挂牌 ${num(s.listed)}</span>
          <span class="badge badge-deal">成交 ${num(s.dealt)}</span>
          <span class="badge badge-terminated">终止 ${num(s.terminated)}</span>
          <span class="badge badge-other">其它 ${num(s.other)}</span>
          <span class="badge badge-pending">待核 ${num(d.geo?.pending)}</span>
        </div>
        <span class="mp-zone">${esc(d.zone || '—')}</span>
        <p class="mp-intro">${esc(d.intro || '')}</p>
        ${d.geo && d.geo.locatable
          ? `<p class="mp-geo-tip">该街道可定位 ${num(d.geo.locatable)} 宗（社区级近似 / 人工校准）已在村/社区坐标打点；待核 ${num(d.geo.pending)} 宗（挂牌 ${num(d.geo.pendingListed)} / 成交 ${num(d.geo.pendingDealt)} / 终止 ${num(d.geo.pendingTerminated)} / 其它 ${num(d.geo.pendingOther)}）在“位置待核”图层按街道中心聚合。</p>`
          : '<p class="mp-geo-tip warn">该街道暂无可定位到村/社区的项目，地图仅按街道中心聚合展示，位置待核；可在后台“坐标修正”中人工校准。</p>'}
        <div class="mp-stats">
          <div class="mp-stat"><b>${num(s.projects)}</b><span>项目总数（宗）</span></div>
          <div class="mp-stat"><b>${num(s.listed)}</b><span>挂牌（宗）</span></div>
          <div class="mp-stat"><b>${num(s.dealt)}</b><span>成交（宗）</span></div>
          <div class="mp-stat"><b>${num(s.terminated)}</b><span>终止（宗）</span></div>
          <div class="mp-stat"><b>${num(s.other)}</b><span>其它（宗）</span></div>
          <div class="mp-stat"><b>${num(s.villages)}</b><span>覆盖村（社区）</span></div>
        </div>
      </div>

      <div class="mp-section">
        <h4>资源与产业基础</h4>
        ${
          mix.length
            ? mix
                .map((m) => {
                  const meta = industryMeta(m.industry, industries);
                  return `<div class="mix-row">
                    <div class="flex between small"><span><i class="dot" style="background:${meta.color}"></i>${esc(meta.name)}</span><span class="muted">${num(m.n)} 宗 · ${num((m.n / totalMix) * 100, 0)}%</span></div>
                    <div class="mix-bar"><i style="width:${(m.n / totalMix) * 100}%;background:${meta.color}"></i></div>
                  </div>`;
                })
                .join('')
            : '<p class="small muted">暂无可归类项目。</p>'
        }
      </div>

      <div class="mp-section">
        <h4>盘活重点</h4>
        <p class="small" style="line-height:1.75;color:#37435c">${esc(d.focus || '')}</p>
        <div class="ktags" style="margin-top:8px">${(d.tags || []).map((t) => `<span class="ktag">${esc(t)}</span>`).join('')}</div>
      </div>

      <div class="mp-section">
        <h4>产业准入参考</h4>
        <ul class="admit-list">
          ${(d.industries || []).map((k) => { const m = industryMeta(k, industries); return `<li><b style="color:${m.color}">${esc(m.name)}</b>：${esc(m.desc || '')}</li>`; }).join('') || '<li>按国土空间规划与产业准入目录执行。</li>'}
        </ul>
      </div>

      <div class="mp-section">
        <h4>适用政策法规</h4>
        ${
          (d.policies || []).length
            ? `<div class="list-rows">${d.policies
                .map(
                  (p) => `<a class="row-item" href="#/policies?q=${encodeURIComponent(p.title)}" style="padding:8px">
                    <div class="row-main"><span class="row-title" style="font-size:var(--fs-sm)">${esc(p.title)}</span>
                    <div class="row-meta"><span>${esc(p.level)} · ${esc(p.category)}</span></div></div>
                  </a>`
                )
                .join('')}</div>`
            : '<p class="small muted">暂无定向政策，可查阅政策库。</p>'
        }
      </div>

      <div class="mp-section">
        <h4>重点交易项目</h4>
        ${
          (d.topProjects || []).length
            ? `<div class="list-rows">${d.topProjects
                .map(
                  (p) => `<div class="row-wrap">
                    <a class="row-item" href="#/project/${esc(p.zcfxxid)}" style="padding:8px">
                      <div class="row-main">
                        <span class="row-title" style="font-size:var(--fs-sm)">${esc(p.xmname)}</span>
                        <div class="row-meta">
                          <span>${p.area ? `${num(p.area, 1)} ${esc(p.area_unit)}` : '—'}</span>
                          <span>${esc(p.price_unit || '')}</span>
                          <span>${({ listed: '挂牌', dealt: '成交', terminated: '终止', other: '其它' })[p.category] || '—'}</span>
                        </div>
                      </div>
                    </a>
                    <a class="row-ext" href="${esc(sourceUrl(p))}" target="_blank" rel="noopener noreferrer">进入交易系统</a>
                  </div>`
                )
                .join('')}</div>`
            : '<p class="small muted">暂无项目。</p>'
        }
      </div>

      <div class="mp-section">
        <h4>联系与对接</h4>
        <div class="contact-name">${esc(d.contact || '')}</div>
        <div class="contact-line">工作日 9:00—17:00 · 可通过项目详情在线对接，或发布对接需求</div>
      </div>

      <div class="mp-actions">
        ${d.code === 'unknown' ? '<a class="btn btn-primary btn-sm" href="#/projects">查看全部项目</a>' : `<a class="btn btn-primary btn-sm" href="#/projects?street=${esc(d.code)}">该街道项目</a>`}
        <a class="btn btn-ghost btn-sm" href="#/demands?post=1&street=${encodeURIComponent(d.name)}">发布对接需求</a>
      </div>
    `;
  }

  /* ---------- 事件 ---------- */
  document.getElementById('baseSwitch').addEventListener('click', (e) => {
    const b = e.target.closest('[data-base]');
    if (!b) return;
    st.base = b.dataset.base;
    document.querySelectorAll('#baseSwitch button').forEach((x) => x.classList.toggle('active', x === b));
    applyBase();
  });

  document.getElementById('metricSwitch').addEventListener('click', (e) => {
    const b = e.target.closest('[data-metric]');
    if (!b) return;
    st.metric = b.dataset.metric;
    document.querySelectorAll('#metricSwitch button').forEach((x) => x.classList.toggle('active', x === b));
    renderBubbles();
    renderStreetList();
    renderFoot();
  });

  document.getElementById('industryChips').addEventListener('click', (e) => {
    const b = e.target.closest('[data-ind]');
    if (!b) return;
    st.industry = b.dataset.ind || '';
    clearProject();
    document.querySelectorAll('#industryChips .chip').forEach((x) => x.classList.toggle('active', x === b));
    reload();
  });

  document.getElementById('stateChips').addEventListener('click', (e) => {
    const b = e.target.closest('[data-state]');
    if (!b) return;
    st.state = b.dataset.state;
    clearProject();
    document.querySelectorAll('#stateChips .chip').forEach((x) => x.classList.toggle('active', x === b));
    renderProjects();
    renderPending();
    renderFoot();
    writeUrl({ project: null });
  });

  document.getElementById('yearChips').addEventListener('click', (e) => {
    const b = e.target.closest('[data-year]');
    if (!b) return;
    st.year = b.dataset.year || '';
    clearProject();
    document.querySelectorAll('#yearChips .chip').forEach((x) => x.classList.toggle('active', x === b));
    reload();
  });

  document.getElementById('streetList').addEventListener('click', (e) => {
    const b = e.target.closest('[data-street]');
    if (b) { clearProject(); selectStreet(b.dataset.street, { fly: true, open: true }); }
  });

  document.getElementById('layerChips').addEventListener('click', (e) => {
    const b = e.target.closest('[data-layer]');
    if (!b) return;
    showPending = b.dataset.layer === 'pending';
    document.querySelectorAll('#layerChips .chip').forEach((x) => x.classList.toggle('active', x === b));
    renderPending();
  });

  document.getElementById('btnLocate').addEventListener('click', () => {
    clearProject();
    unpinCard();
    clearHighlight();
    writeUrl({ project: null });
    map.flyToBounds(TFX_BOUNDS, { duration: 0.6 });
  });

  document.getElementById('btnMatrix').addEventListener('click', () => {
    location.hash = `#/map?${new URLSearchParams({
      view: 'matrix',
      tab: st.tab,
      ...(st.year ? { myear: st.year } : {})
    })}`;
  });

  document.querySelectorAll('[data-close]').forEach((b) => {
    b.addEventListener('click', () => {
      const el = document.getElementById(b.dataset.close);
      if (window.innerWidth <= 1180) {
        el.classList.remove('open');
      } else {
        el.classList.add('collapsed');
        syncRestoreChips();
      }
    });
  });

  function syncRestoreChips() {
    const f = document.getElementById('filterSheet');
    const p = document.getElementById('panelSheet');
    document.getElementById('btnShowFilters').style.display = f.classList.contains('collapsed') ? '' : 'none';
    document.getElementById('btnShowPanel').style.display = p.classList.contains('collapsed') ? '' : 'none';
  }
  document.getElementById('btnShowFilters').addEventListener('click', () => {
    document.getElementById('filterSheet').classList.remove('collapsed');
    syncRestoreChips();
  });
  document.getElementById('btnShowPanel').addEventListener('click', () => {
    document.getElementById('panelSheet').classList.remove('collapsed');
    syncRestoreChips();
  });

  const btnFilters = document.getElementById('btnFilters');
  const btnPanel = document.getElementById('btnPanel');
  if (btnFilters) btnFilters.addEventListener('click', () => document.getElementById('filterSheet').classList.toggle('open'));
  if (btnPanel) btnPanel.addEventListener('click', () => document.getElementById('panelSheet').classList.toggle('open'));

  map.on('zoomend', syncBubbleVisibility);

  async function reload() {
    const [md, g] = await Promise.all([
      get('/map', { industry: st.industry, year: st.year }),
      get('/map/projects', { industry: st.industry, year: st.year })
    ]);
    mapData = md;
    geo = g;
    renderBubbles();
    renderStreetList();
    renderProjects();
    renderPending();
    renderFoot();
    writeUrl();
  }

  function fitHeight() {
    const top = screen.getBoundingClientRect().top;
    /* 低高度横屏（640×360 / 844×390）不设 480 下限，地图铺满剩余视口即可 */
    screen.style.height = `${Math.max(200, window.innerHeight - top)}px`;
    map.invalidateSize();
  }

  renderBubbles();
  renderStreetList();
  renderFoot();
  syncBubbleVisibility();
  fitHeight();
  const qz = Number(query.z);
  const qlat = Number(query.lat);
  const qlng = Number(query.lng);
  if (qz >= 9 && Number.isFinite(qlat) && Number.isFinite(qlng)) {
    map.setView([qlat, qlng], qz, { animate: false });
  } else {
    map.fitBounds(TFX_BOUNDS, { animate: false });
  }

  if (st.street) {
    selectStreet(st.street, { fly: false });
  } else if (!st.project) {
    /* 默认展示示范街道详情，地图保持全域视野 */
    selectStreet('510190007', { fly: false });
  }

  /* 深链定位（#/map?project=<id|xmbh>）：在地图与图层初始化完成后执行，确保卡片/聚合卡/高亮可打开 */
  if (st.project) {
    const target = geo.points.find((p) => p.id === st.project || (p.xmbh && p.xmbh === st.project));
    if (target) {
      await focusProject(target);
    } else {
      st.project = '';
      writeUrl({ project: null });
      toast('未找到该项目点位，已返回地图默认视图', 'err');
    }
  }

  const onResize = () => {
    fitHeight();
    renderFoot();
  };
  window.addEventListener('resize', onResize);

  /* 点击地图空白处 / 按 Esc 取消固定详情卡 */
  map.on('click', unpinCard);
  const onKeyDown = (e) => {
    if (e.key === 'Escape') unpinCard();
  };
  document.addEventListener('keydown', onKeyDown);

  return () => {
    window.removeEventListener('resize', onResize);
    document.removeEventListener('keydown', onKeyDown);
    document.body.classList.remove('route-map');
    delete window.__tdtMap;
    map.remove();
  };
}

/* ---------------- 矩阵视图：片区矩阵 / 业态矩阵 ---------------- */

/** 颜色分级：0 为空格，非零按占最大值比例分 4 档（与图例一致） */
function levelOf(n, max) {
  if (!n) return 0;
  if (!max) return 1;
  const r = n / max;
  return r <= 0.25 ? 1 : r <= 0.5 ? 2 : r <= 0.75 ? 3 : 4;
}

function legendHtml(max) {
  const t1 = Math.max(1, Math.ceil(max * 0.25));
  const t2 = Math.max(t1 + 1, Math.ceil(max * 0.5));
  const t3 = Math.max(t2 + 1, Math.ceil(max * 0.75));
  return `
    <span class="mx-lg"><i class="lv0"></i>0</span>
    <span class="mx-lg"><i class="lv1"></i>1–${t1}</span>
    <span class="mx-lg"><i class="lv2"></i>${t1 + 1}–${t2}</span>
    <span class="mx-lg"><i class="lv3"></i>${t2 + 1}–${t3}</span>
    <span class="mx-lg"><i class="lv4"></i>≥${t3 + 1}</span>`;
}

function zoneMatrixHtml(m, max, industries) {
  return `<div class="mx-zone">${m.streets
    .map((s) => {
      const lv = levelOf(s.projects, max);
      const pct = max ? Math.round((s.projects / max) * 100) : 0;
      const ind = Object.entries(s.mix || {})
        .filter(([, n]) => n > 0)
        .sort((a, b) => b[1] - a[1])[0];
      const indName = ind ? industryMeta(ind[0], industries).name : '暂无归类';
      const tip = `${s.name}${s.zone ? ` · ${s.zone}` : ''}：项目总数 ${s.projects} 宗（挂牌 ${s.listed} / 成交 ${s.dealt} / 终止 ${s.terminated} / 其它 ${s.other}，四项互斥）；主导业态 ${indName}`;
      return `<button class="mx-zone-cell lv${lv}" data-street="${esc(s.code)}" data-tip="${esc(tip)}">
        <span class="mz-top">
          <span class="mz-name">${esc(s.name)}</span>
          <span class="mz-zone">${esc(s.zone || '—')}</span>
        </span>
        <b class="mz-n">${num(s.projects)}<small> 宗</small></b>
        <span class="mz-meta">挂牌 ${num(s.listed)} · 成交 ${num(s.dealt)} · 终止 ${num(s.terminated)}</span>
        <span class="mz-bar"><i style="width:${pct}%"></i></span>
      </button>`;
    })
    .join('')}</div>`;
}

function industryMatrixHtml(m, max) {
  const inds = m.industries || [];
  const t = m.totals || {};
  const indTotal = (k) => (t.mix ? t.mix[k] || 0 : 0);
  return `<div class="mx-table-wrap">
    <table class="mx-table">
      <thead>
        <tr>
          <th class="mx-corner">街道 \\ 业态</th>
          ${inds.map((i) => `<th><button class="mx-ind" data-ind="${esc(i.key)}" data-tip="查看「${esc(i.name)}」全部项目">${esc(i.name)}</button></th>`).join('')}
          <th class="mx-total-head">合计</th>
        </tr>
      </thead>
      <tbody>
        ${m.streets
          .map((s) => {
            const cells = inds
              .map((i) => {
                const n = (s.mix || {})[i.key] || 0;
                const cm = (s.catMix || {})[i.key] || {};
                const tip = `${s.name} · ${i.name}：${n} 宗（挂牌 ${cm.listed || 0} / 成交 ${cm.dealt || 0} / 终止 ${cm.terminated || 0} / 其它 ${cm.other || 0}，四项互斥）`;
                return `<td><button class="mx-cell lv${levelOf(n, max)}${n ? '' : ' zero'}" data-street="${esc(s.code)}" data-ind="${esc(i.key)}" data-tip="${esc(tip)}">${n}</button></td>`;
              })
              .join('');
            return `<tr>
              <th class="mx-rowhead"><button class="mx-street" data-street="${esc(s.code)}" data-tip="查看「${esc(s.name)}」全部项目">${esc(s.name)}</button></th>
              ${cells}
              <td class="mx-total">${num(s.projects)}</td>
            </tr>`;
          })
          .join('')}
      </tbody>
      <tfoot>
        <tr>
          <th class="mx-rowhead">合计</th>
          ${inds.map((i) => `<td class="mx-total">${num(indTotal(i.key))}</td>`).join('')}
          <td class="mx-total mx-grand">${num(t.projects || 0)}</td>
        </tr>
      </tfoot>
    </table>
    <div class="mx-scroll-hint">← 左右滑动查看全部业态 →</div>
  </div>`;
}

function renderMatrix(view, { st, industries, matrix }) {
  const qs = () => {
    const p = new URLSearchParams({ view: 'matrix', tab: st.tab });
    if (st.matrixYear) p.set('myear', st.matrixYear);
    return p.toString();
  };
  const goProjects = (street, ind) => {
    const p = new URLSearchParams();
    if (street && street !== 'unknown') p.set('street', street);
    if (ind) p.set('industry', ind);
    location.hash = `#/projects${p.toString() ? `?${p}` : ''}`;
  };

  view.innerHTML = `
    <div class="map-screen mx-screen" id="matrixScreen">
      <div class="mx-top">
        <div class="map-seg" id="mxTabs">
          <button data-tab="zone" class="${st.tab === 'zone' ? 'active' : ''}">片区矩阵</button>
          <button data-tab="industry" class="${st.tab === 'industry' ? 'active' : ''}">业态矩阵</button>
        </div>
        <div class="mx-top-right">
          <span class="mx-updated map-only-desktop">数据更新 ${esc(dateTime(matrix.updatedAt) || '—')}</span>
          <button class="map-chip" id="btnBackMap">返回地图</button>
        </div>
      </div>

      <div class="mx-body">
        <div class="mx-filter">
          <span class="mx-filter-label">挂牌年份</span>
          <div class="chip-row" id="mxYears">
            <button class="chip sm ${!st.matrixYear ? 'active' : ''}" data-year="">全部</button>
            ${(matrix.years || [])
              .slice()
              .sort()
              .reverse()
              .map((y) => `<button class="chip sm ${st.matrixYear === y ? 'active' : ''}" data-year="${esc(y)}">${esc(y)}</button>`)
              .join('')}
          </div>
          <span class="mx-filter-note">口径：与盘活台账同一套项目库，按项目编号（xmbh）去重，随同步与年份动态更新。</span>
        </div>
        <div id="mxView"></div>
        <p class="mx-note scope-note" id="mxNote"></p>
      </div>

      <div class="mx-foot" id="mxFoot"></div>
      <div class="mx-tip" id="mxTip" hidden></div>
    </div>`;

  const tip = document.getElementById('mxTip');
  const hideTip = () => { tip.hidden = true; };
  const moveTip = (e) => {
    const pad = 14;
    const r = tip.getBoundingClientRect();
    let x = e.clientX + pad;
    let y = e.clientY + pad;
    if (x + r.width > window.innerWidth - 8) x = e.clientX - r.width - pad;
    if (y + r.height > window.innerHeight - 8) y = e.clientY - r.height - pad;
    tip.style.left = `${Math.max(8, x)}px`;
    tip.style.top = `${Math.max(8, y)}px`;
  };
  const bindTips = (root) => {
    root.querySelectorAll('[data-tip]').forEach((el) => {
      el.addEventListener('mouseenter', (e) => {
        tip.textContent = el.dataset.tip;
        tip.hidden = false;
        moveTip(e);
      });
      el.addEventListener('mousemove', moveTip);
      el.addEventListener('mouseleave', hideTip);
      el.addEventListener('blur', hideTip);
    });
  };

  function paint() {
    const maxStreet = Math.max(1, ...matrix.streets.map((s) => s.projects));
    let maxCell = 1;
    for (const s of matrix.streets) {
      for (const v of Object.values(s.mix || {})) if (v > maxCell) maxCell = v;
    }
    const max = st.tab === 'zone' ? maxStreet : maxCell;
    const box = document.getElementById('mxView');
    box.innerHTML = st.tab === 'zone' ? zoneMatrixHtml(matrix, max, industries) : industryMatrixHtml(matrix, max);

    const mxCaliber = (matrix.caliber || {})[st.tab === 'zone' ? 'zone' : 'industry'] || '';
    document.getElementById('mxNote').textContent = mxCaliber ? `${mxCaliber} ${SCOPE_NOTE}` : SCOPE_NOTE;
    document.getElementById('mxFoot').innerHTML = `
      <span class="mx-foot-label">颜色分级</span>
      ${legendHtml(max)}
      <span class="mx-foot-sep">|</span>
      <span>合计 <b>${num(matrix.totals.projects)}</b> 宗 · 挂牌 <b>${num(matrix.totals.listed)}</b> · 成交 <b>${num(matrix.totals.dealt)}</b> · 终止 <b>${num(matrix.totals.terminated)}</b> · 其它 <b>${num(matrix.totals.other)}</b>（四项互斥）</span>
      <span class="mx-foot-sep">|</span>
      <span>${esc(st.matrixYear ? `${st.matrixYear} 年挂牌` : '全部年份')} · ${esc(dateTime(matrix.updatedAt) || '')}</span>`;

    /* 点击：跳到筛选后的项目列表；悬停：显示明细 */
    box.querySelectorAll('.mx-zone-cell').forEach((el) => {
      el.addEventListener('click', () => goProjects(el.dataset.street));
    });
    box.querySelectorAll('.mx-street').forEach((el) => {
      el.addEventListener('click', () => goProjects(el.dataset.street));
    });
    box.querySelectorAll('.mx-ind').forEach((el) => {
      el.addEventListener('click', () => goProjects('', el.dataset.ind));
    });
    box.querySelectorAll('.mx-cell').forEach((el) => {
      el.addEventListener('click', () => goProjects(el.dataset.street, el.dataset.ind));
    });
    bindTips(box);
    hideTip();
  }

  document.getElementById('mxTabs').addEventListener('click', (e) => {
    const b = e.target.closest('[data-tab]');
    if (!b) return;
    st.tab = b.dataset.tab;
    document.querySelectorAll('#mxTabs button').forEach((x) => x.classList.toggle('active', x === b));
    history.replaceState(null, '', `#/map?${qs()}`);
    paint();
  });

  document.getElementById('mxYears').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-year]');
    if (!b) return;
    st.matrixYear = b.dataset.year || '';
    document.querySelectorAll('#mxYears .chip').forEach((x) => x.classList.toggle('active', x === b));
    history.replaceState(null, '', `#/map?${qs()}`);
    try {
      matrix = await get('/map/matrix', st.matrixYear ? { year: st.matrixYear } : {});
      paint();
    } catch (err) {
      document.getElementById('mxView').innerHTML = `<div class="empty-note">${esc(err.message || '矩阵数据加载失败')}</div>`;
    }
  });

  document.getElementById('btnBackMap').addEventListener('click', () => {
    location.hash = `#/map${st.matrixYear ? `?year=${encodeURIComponent(st.matrixYear)}` : ''}`;
  });

  paint();
  return () => {
    document.body.classList.remove('route-map');
  };
}
