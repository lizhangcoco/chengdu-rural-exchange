import { get } from '../api.js';
import { esc, num, money, industryMeta, dateTime, sourceUrl } from '../ui.js';

/* 底图：天地图瓦片经服务端代理（/api/tianditu/:layer/:z/:x/:y），前端不接触密钥 */
const BASE_MODES = {
  img: { name: '影像', layers: ['img_w'] },
  img_label: { name: '影像+注记', layers: ['img_w', 'cia_w'] },
  vec: { name: '矢量', layers: ['vec_w', 'cva_w'] }
};

const METRICS = {
  projects: { key: 'projects', name: '项目总数', unit: '宗' },
  deals: { key: 'deals', name: '成交宗数', unit: '宗' },
  open: { key: 'open', name: '可对接项目', unit: '宗' }
};

/* 状态口径：挂网 = has_listing=1（有 001 挂牌公告）；成交 = has_deal=1（有 002/003 成交公告）
   两者都有归为“成交”，点位用成交色，卡片标注“挂网 + 成交” */
const STATES = {
  listing: { key: 'listing', name: '挂网', color: '#1f7a45' },
  deal: { key: 'deal', name: '成交', color: '#c2611a' },
  none: { key: 'none', name: '无公告', color: '#8a94a6' }
};

const stateKeyOf = (p) => (p.hasDeal ? 'deal' : p.hasListing ? 'listing' : 'none');
const stateNameOf = (p) => (p.hasListing && p.hasDeal ? '挂网 + 成交' : STATES[stateKeyOf(p)].name);
const stateColorOf = (p) => STATES[stateKeyOf(p)].color;
/* 列表/卡片用的一行状态文案：挂网日期 / 成交日期 */
const stateLineOf = (p) => {
  const parts = [];
  if (p.hasListing) parts.push(`挂网 ${(p.publishAt || '').slice(0, 10) || '—'}`);
  if (p.hasDeal) parts.push(`成交 ${(p.dealAt || '').slice(0, 10) || '—'}`);
  return parts.join(' · ') || '无挂网/成交公告';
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
    state: ['all', 'listing', 'deal'].includes(query.state) ? query.state : 'all'
  };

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
            <div class="fld-label">项目状态（挂网 / 成交）</div>
            <div class="chip-row" id="stateChips">
              <button class="chip sm ${st.state === 'all' ? 'active' : ''}" data-state="all">全部 <b>${num(geo.stats.total)}</b></button>
              <button class="chip sm ${st.state === 'listing' ? 'active' : ''}" data-state="listing">挂网 <b>${num(geo.stats.listing)}</b></button>
              <button class="chip sm ${st.state === 'deal' ? 'active' : ''}" data-state="deal">成交 <b>${num(geo.stats.deal)}</b></button>
            </div>
            <div class="map-state-note">挂网 ${num(geo.stats.listing)}（仅挂网 ${num(geo.stats.listingOnly)} · 挂网+成交 ${num(geo.stats.both)}）· 成交 ${num(geo.stats.deal)}（仅成交 ${num(geo.stats.dealOnly)}）· 无公告 ${num(geo.stats.neither)}</div>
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
            <div class="fld-label">图例（状态为主色）</div>
            <div class="map-legend">
              <span><i class="st-listing"></i>挂网 ${num(geo.stats.listing)}</span>
              <span><i class="st-deal"></i>成交 ${num(geo.stats.deal)}（含挂网+成交 ${num(geo.stats.both)}）</span>
              <span><i class="st-none"></i>无公告 ${num(geo.stats.neither)}</span>
              <span><i class="pt"></i>社区级近似</span>
              <span><i class="pt manual"></i>人工校准</span>
              <span><i class="pt pending"></i>位置待核</span>
            </div>
            <div class="map-legend-sub">业态颜色仅在悬停卡片与街道面板中显示</div>
          </div>
          <div class="fld">
            <div class="fld-label">点位图层</div>
            <div class="chip-row" id="layerChips">
              <button class="chip sm active" data-layer="locatable">可定位项目</button>
              <button class="chip sm" data-layer="pending">位置待核（${num(geo.stats.pending)} 宗）</button>
            </div>
          </div>
          <div class="map-note">
            <b>点位口径：</b>挂网 = 有 001 挂牌公告，成交 = 有 002/003 成交公告，两者都有归为成交并在卡片标注“挂网 + 成交”。
            社区级 / 人工校准项目在镇级缩放（z≥11）显示独立标记，密集处自动聚合；街道级与无坐标项目（共 ${num(geo.stats.pending)} 宗）进入“位置待核”图层，按街道中心聚合，不丢点。
            <br /><b>数据：</b>与盘活台账同一套项目库，按项目编号去重，随同步与人工校正更新。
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
      /* 气泡主色跟随状态：成交占比高用成交色，否则挂网色；业态在 tooltip 次显示 */
      const fill = st.metric === 'deals' || (s.dealt || 0) >= (s.open || 0) ? STATES.deal.color : STATES.listing.color;
      const marker = L.circleMarker([s.lat, s.lng], {
        radius: r,
        color: '#ffffff',
        weight: 2,
        fillColor: fill,
        fillOpacity: 0.82
      }).addTo(streetLayer);
      marker.bindTooltip(
        `<b>${esc(s.name)}</b><br/>挂网 ${num(s.listing || 0)} 宗 · 成交 ${num(s.dealt || 0)} 宗<br/>主要业态 ${esc(ind.name)}<br/>${esc(METRICS[st.metric].name)} ${num(v)} ${esc(METRICS[st.metric].unit)}`,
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

  const isMobile = () => window.innerWidth <= 900;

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
    const stateBadge = p.hasListing && p.hasDeal
      ? '<span class="pc-badge st-deal">挂网 + 成交</span>'
      : p.hasDeal
        ? '<span class="pc-badge st-deal">成交</span>'
        : p.hasListing
          ? '<span class="pc-badge st-listing">挂网</span>'
          : '<span class="pc-badge st-none">无挂网/成交公告</span>';
    const precisionName = p.hasCoord === false ? '无坐标·待核'
      : p.precision === 'manual' ? '人工校准'
        : p.precision === 'community' ? '社区级近似' : '街道中心·待核';
    const precisionClass = p.precision === 'manual' ? 'manual' : p.precision === 'community' ? 'approx' : 'pending';
    return `
      ${close ? '<button class="pc-close" data-pc-close type="button" aria-label="关闭详情">×</button>' : ''}
      <div class="pc-title">${esc(p.name)}</div>
      <div class="pc-sub">
        ${stateBadge}
        <span class="pc-badge st">${esc(p.status || '—')}</span>
        <span class="pc-badge" style="background:${ind.color}1a;color:${ind.color}">${esc(ind.name)}</span>
        <span class="pc-badge ${precisionClass}">${precisionName}</span>
      </div>
      <div class="pc-rows">
        <div><span>项目编号</span><b>${esc(p.xmbh || p.id)}</b></div>
        <div><span>街道 / 村</span><b>${esc(loc)}</b></div>
        <div><span>面积</span><b>${area}</b></div>
        <div><span>${price.label}</span><b>${price.value}</b></div>
        ${p.hasListing ? `<div><span>挂网日期</span><b>${esc(pub)}</b></div>` : ''}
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

  function openSheet(list) {
    const many = list.length > 1;
    sheetEl.innerHTML = `
      <div class="ps-head">
        <b>${many ? `${esc(list[0].street || '')} · ${list.length} 宗项目` : '项目点位'}</b>
        <button class="sheet-close" id="psClose">关闭</button>
      </div>
      <div class="ps-body">
        ${many
          ? `${list.slice(0, 12).map((p) => {
              const url = noticeUrl(p);
              return `<div class="ps-row">
              <a href="#/project/${esc(p.id)}">${esc(p.name)}</a>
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
  }

  function popupFor(list, { close = false } = {}) {
    if (list.length === 1) return detailHtml(list[0], { close });
    const rows = list.slice(0, 8).map((p) => {
      const url = noticeUrl(p);
      return `<div class="tdt-pending-row">
        <a href="#/project/${esc(p.id)}">${esc(p.name)}</a>
        <div class="small muted">${esc(stateLineOf(p))} · ${p.area ? `${num(p.area, 2)} ${esc(p.areaUnit || '')}` : '面积未标注'} · ${esc(p.status || '')}${
          url
            ? ` · <a href="${esc(url)}" target="_blank" rel="noopener noreferrer">进入交易系统</a>`
            : ' · <span>暂无原文链接</span>'
        }</div>
      </div>`;
    }).join('');
    return `${close ? '<button class="pc-close" data-pc-close type="button" aria-label="关闭详情">×</button>' : ''}
      <div class="pc-title">${esc(list[0].street || '')} · ${list.length} 宗项目</div>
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

  /* 状态筛选：全部 = 挂网 + 成交 + 无公告（都展示，便于核对不丢点）；挂网 / 成交按 has_listing / has_deal */
  const matchState = (p) => (st.state === 'all' ? true : st.state === 'listing' ? !!p.hasListing : !!p.hasDeal);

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
            fillColor: stateColorOf(p), fillOpacity: 0.95, bubblingMouseEvents: false
          }).addTo(projectLayer)
            .on('click', () => (isMobile() ? openSheet(c.points) : map.setView(c.latlng, POINT_ZOOM + 1)));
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
        fillColor: stateColorOf(p),
        fillOpacity: 0.95,
        bubblingMouseEvents: false
      }).addTo(projectLayer);

      if (!isMobile()) {
        /* 悬停预览 + 点击固定（固定后卡片可从容移入并点击按钮） */
        const hoverHtml = detailHtml(p) + (group.length > 1
          ? `<div class="pc-more">同一村/社区近似坐标下共 ${group.length} 宗，点击标记查看全部</div>`
          : '');
        const pinHtml = group.length > 1 ? popupFor(group, { close: true }) : detailHtml(p, { close: true });
        bindHover(marker, hoverHtml);
        marker.on('click', (e) => {
          /* 阻止继续冒泡到地图，避免“点标记→固定卡片”后又被地图空白点击取消 */
          if (e.originalEvent) L.DomEvent.stopPropagation(e.originalEvent);
          pinCard(pinHtml, [p.lat, p.lng]);
        });
      } else {
        marker.on('click', (e) => {
          if (e.originalEvent) L.DomEvent.stopPropagation(e.originalEvent);
          hideCard();
          openSheet(group);
        });
      }
    });
  }

  /* 待核图层：街道中心聚合，默认不展开 */
  function renderPending() {
    pendingLayer.clearLayers();
    if (!showPending) {
      if (map.hasLayer(pendingLayer)) map.removeLayer(pendingLayer);
      return;
    }
    if (!map.hasLayer(pendingLayer)) map.addLayer(pendingLayer);
    const pending = geo.points.filter((p) => p.precision !== 'community' && p.precision !== 'manual' && matchState(p));
    const list = pending;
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
      const nListing = group.filter((p) => p.hasListing).length;
      const nDeal = group.filter((p) => p.hasDeal).length;
      const rows = group.slice(0, 8).map((p) => `<div class="tdt-pending-row">
          <a href="#/project/${esc(p.id)}">${esc(p.name)}</a>
          <div class="small muted">${esc(stateLineOf(p))} · ${p.area ? `${num(p.area, 2)} ${esc(p.areaUnit || '')}` : '面积未标注'} · ${esc(p.status || '')}</div>
        </div>`).join('');
      L.marker(coords, { icon })
        .addTo(pendingLayer)
        .bindPopup(
          `<div class="tdt-pop">
            <div class="tdt-pop-title">${esc(first.street || '未归属街道')} · ${group.length} 宗</div>
            <div class="tdt-pop-note">挂网 ${nListing} 宗 · 成交 ${nDeal} 宗；未定位到村/社区，按街道中心聚合展示，位置待核。</div>
            <div class="tdt-pending-list">${rows}${group.length > 8 ? '<div class="small muted">仅显示前 8 宗，更多请到项目库筛选该街道。</div>' : ''}</div>
            <div class="tdt-pop-actions"><a class="btn btn-ghost btn-sm" href="#/projects?street=${esc(first.streetCode || '')}">查看该街道项目</a></div>
          </div>`,
          { maxWidth: 340 }
        );
    });
  }

  const streetCenter = (code) => {
    const s = mapData.streets.find((x) => x.code === code);
    return s ? [s.lat, s.lng] : null;
  };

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
    const stTxt = `挂网 <b>${num(geo.stats.listing)}</b> · 成交 <b>${num(geo.stats.deal)}</b> · 待核 <b>${num(geo.stats.pending)}</b>`;
    const loc = geo.community + geo.manual;
    const stateName = st.state === 'all' ? '全部' : st.state === 'listing' ? '挂网' : '成交';
    document.getElementById('mapFoot').innerHTML = compact
      ? `<span class="foot-dot" style="background:${st.state === 'deal' ? STATES.deal.color : st.state === 'listing' ? STATES.listing.color : '#0b3382'}"></span>
         <b>${esc(stateName)}</b> · ${stTxt} · 已定位 ${num(loc)}（社区级 ${num(geo.community)}${geo.manual ? ` / 人工校准 ${num(geo.manual)}` : ''}）`
      : `
      <span class="foot-dot" style="background:${st.state === 'deal' ? STATES.deal.color : st.state === 'listing' ? STATES.listing.color : '#0b3382'}"></span>
      <b>${esc(stateName)}</b> · ${esc(indName)} · ${esc(y)} · 项目 <b>${num(geo.total)}</b> 宗 · ${stTxt}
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
      if (open && window.innerWidth <= 900) document.getElementById('panelSheet').classList.add('open');
    } catch (e) {
      panel.innerHTML = `<div class="empty-note">${esc(e.message || '街道详情加载失败')}</div>`;
    }
    const url = `#/map?${new URLSearchParams({
      base: st.base,
      metric: st.metric,
      ...(st.industry ? { industry: st.industry } : {}),
      ...(st.year ? { year: st.year } : {}),
      ...(code ? { street: code } : {}),
      ...(st.state !== 'all' ? { state: st.state } : {})
    })}`;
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
          <span class="badge badge-listing">挂网 ${num(s.listing)}</span>
          <span class="badge badge-deal">成交 ${num(s.dealt)}</span>
          <span class="badge badge-pending">待核 ${num(d.geo?.pending)}</span>
        </div>
        <span class="mp-zone">${esc(d.zone || '—')}</span>
        <p class="mp-intro">${esc(d.intro || '')}</p>
        ${d.geo && d.geo.locatable
          ? `<p class="mp-geo-tip">该街道可定位 ${num(d.geo.locatable)} 宗（社区级近似 / 人工校准）已在村/社区坐标打点；待核 ${num(d.geo.pending)} 宗（挂网 ${num(d.geo.pendingListing)} / 成交 ${num(d.geo.pendingDeal)}）在“位置待核”图层按街道中心聚合。</p>`
          : '<p class="mp-geo-tip warn">该街道暂无可定位到村/社区的项目，地图仅按街道中心聚合展示，位置待核；可在后台“坐标修正”中人工校准。</p>'}
        <div class="mp-stats">
          <div class="mp-stat"><b>${num(s.projects)}</b><span>在库项目（宗）</span></div>
          <div class="mp-stat"><b>${num(s.area, 0)}</b><span>挂牌面积（亩）</span></div>
          <div class="mp-stat"><b>${num(s.deals)}</b><span>成交宗数</span></div>
          <div class="mp-stat"><b>${num(s.open)}</b><span>可继续对接</span></div>
          <div class="mp-stat"><b>${money(s.rentAmount)}</b><span>年化租金成交额</span></div>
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
                          <span>${p.has_deal ? '已成交' : '可对接'}</span>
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
    document.querySelectorAll('#industryChips .chip').forEach((x) => x.classList.toggle('active', x === b));
    reload();
  });

  document.getElementById('stateChips').addEventListener('click', (e) => {
    const b = e.target.closest('[data-state]');
    if (!b) return;
    st.state = b.dataset.state;
    document.querySelectorAll('#stateChips .chip').forEach((x) => x.classList.toggle('active', x === b));
    renderProjects();
    renderPending();
    renderFoot();
    const url = `#/map?${new URLSearchParams({
      base: st.base,
      metric: st.metric,
      ...(st.industry ? { industry: st.industry } : {}),
      ...(st.year ? { year: st.year } : {}),
      ...(st.street ? { street: st.street } : {}),
      ...(st.state !== 'all' ? { state: st.state } : {})
    })}`;
    history.replaceState(null, '', url);
  });

  document.getElementById('yearChips').addEventListener('click', (e) => {
    const b = e.target.closest('[data-year]');
    if (!b) return;
    st.year = b.dataset.year || '';
    document.querySelectorAll('#yearChips .chip').forEach((x) => x.classList.toggle('active', x === b));
    reload();
  });

  document.getElementById('streetList').addEventListener('click', (e) => {
    const b = e.target.closest('[data-street]');
    if (b) selectStreet(b.dataset.street, { fly: true, open: true });
  });

  document.getElementById('layerChips').addEventListener('click', (e) => {
    const b = e.target.closest('[data-layer]');
    if (!b) return;
    showPending = b.dataset.layer === 'pending';
    document.querySelectorAll('#layerChips .chip').forEach((x) => x.classList.toggle('active', x === b));
    renderPending();
  });

  document.getElementById('btnLocate').addEventListener('click', () => {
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
      if (window.innerWidth <= 900) {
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
    const url = `#/map?${new URLSearchParams({
      base: st.base,
      metric: st.metric,
      ...(st.industry ? { industry: st.industry } : {}),
      ...(st.year ? { year: st.year } : {}),
      ...(st.street ? { street: st.street } : {}),
      ...(st.state !== 'all' ? { state: st.state } : {})
    })}`;
    history.replaceState(null, '', url);
  }

  function fitHeight() {
    const top = screen.getBoundingClientRect().top;
    screen.style.height = `${Math.max(480, window.innerHeight - top)}px`;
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
  } else {
    /* 默认展示示范街道详情，地图保持全域视野 */
    selectStreet('510190007', { fly: false });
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
      const tip = `${s.name}${s.zone ? ` · ${s.zone}` : ''}：项目 ${s.projects} 宗，成交 ${s.dealt} 宗，可对接 ${s.open} 宗，挂牌面积 ${num(s.area, 0)} 亩；主导业态 ${indName}`;
      return `<button class="mx-zone-cell lv${lv}" data-street="${esc(s.code)}" data-tip="${esc(tip)}">
        <span class="mz-top">
          <span class="mz-name">${esc(s.name)}</span>
          <span class="mz-zone">${esc(s.zone || '—')}</span>
        </span>
        <b class="mz-n">${num(s.projects)}<small> 宗</small></b>
        <span class="mz-meta">成交 ${num(s.dealt)} · 可对接 ${num(s.open)}</span>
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
                const dealt = (s.dealtMix || {})[i.key] || 0;
                const open = (s.openMix || {})[i.key] || 0;
                const tip = `${s.name} · ${i.name}：${n} 宗（成交 ${dealt} 宗，可对接 ${open} 宗）`;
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
        <p class="mx-note" id="mxNote"></p>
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

    document.getElementById('mxNote').textContent = (matrix.caliber || {})[st.tab === 'zone' ? 'zone' : 'industry'] || '';
    document.getElementById('mxFoot').innerHTML = `
      <span class="mx-foot-label">颜色分级</span>
      ${legendHtml(max)}
      <span class="mx-foot-sep">|</span>
      <span>合计 <b>${num(matrix.totals.projects)}</b> 宗 · 成交 <b>${num(matrix.totals.dealt)}</b> 宗 · 可对接 <b>${num(matrix.totals.open)}</b> 宗</span>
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
