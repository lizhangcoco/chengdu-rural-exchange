import { get } from '../api.js';
import { esc, num, emptyBox, toast, dateTime, statusBadge, imageSrc } from '../ui.js';
import { openInquiry } from '../inquiry.js';

const imgUrl = (u) => (String(u || '').startsWith('/api/') ? u : imageSrc(u));
let leafletPromise = null;

function ensureLeaflet() {
  if (window.L) return Promise.resolve(window.L);
  if (leafletPromise) return leafletPromise;
  leafletPromise = new Promise((resolve, reject) => {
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
    s.onerror = () => reject(new Error('底图加载失败'));
    document.body.appendChild(s);
  });
  return leafletPromise;
}

function typePill(type) {
  const cls = type === '闲置养殖场房' ? 'gold' : type === '空闲设施农用地' ? 'green' : type === '集体经营性资产' ? '' : 'gray';
  return `<span class="mc-pill ${cls}">${esc(type)}</span>`;
}

export async function render(view, { params, navigate }) {
  let data;
  try {
    data = await get(`/assets/${encodeURIComponent(params.id)}`, {}, { fresh: true });
  } catch (e) {
    view.innerHTML = `<div class="wrap section">${emptyBox('资产不存在或未发布', e.message)}</div>`;
    return;
  }

  document.title = `${data.name} · 资产底册 · 成都农交所天府新区数智招商综合服务平台`;
  const firstProject = data.projects?.[0];
  const mapLink = firstProject ? `#/map?project=${encodeURIComponent(firstProject.id)}` : '';
  const shareUrl = `${location.origin}${location.pathname}#/asset/${data.code}`;

  view.innerHTML = `
    <div class="wrap">
      <div class="section-head" style="padding-top:18px">
        <div style="min-width:0">
          <div class="mc-share" style="margin-bottom:8px">
            <span class="mc-pill gray">资产码 ${esc(data.code)}</span>
            ${typePill(data.type)}
            <span class="mc-pill ${data.isIdle === '闲置' ? 'red' : data.isIdle === '部分闲置' ? 'gold' : 'gray'}">${esc(data.isIdle || '状态待核')}</span>
          </div>
          <h2 class="mc-name" style="margin:0">${esc(data.name)}</h2>
          <p>${esc(data.street || '')}${data.village ? ` · ${esc(data.village)}` : ''}${data.address ? ` · ${esc(data.address)}` : ''}</p>
        </div>
        <div class="mc-actions">
          <button class="btn btn-primary" id="aConnect">我要对接</button>
          ${mapLink ? `<a class="btn btn-ghost" href="${mapLink}">在资源地图查看</a>` : ''}
        </div>
      </div>

      <div class="mc-facts" style="margin-bottom:16px">
        <div class="mc-fact"><span>面积</span><b>${data.area ? `${num(data.area, 1)} ${esc(data.areaUnit)}` : '—'}</b></div>
        <div class="mc-fact"><span>设施类型</span><b>${esc(data.facilityType || '—')}</b></div>
        <div class="mc-fact"><span>权属单位</span><b>${esc(data.ownerName || '—')}</b></div>
        <div class="mc-fact"><span>权属类型</span><b>${esc(data.ownerType || '—')}</b></div>
        <div class="mc-fact"><span>关联项目</span><b>${num(data.projectCount)} 宗</b></div>
        <div class="mc-fact"><span>关联场景</span><b>${num(data.scenes?.length || 0)} 个</b></div>
      </div>

      <div class="mc-split">
        <div>
          ${data.images?.length ? `
          <div class="panel">
            <div class="panel-head"><h3>现场照片</h3><span class="hint">共 ${data.images.length} 张</span></div>
            <div class="panel-body">
              <div class="mc-thumbs" style="grid-template-columns:repeat(${Math.min(3, data.images.length)},minmax(0,1fr))">
                ${data.images.map((u, i) => `<a class="mc-thumb" href="${imgUrl(u)}" target="_blank" rel="noopener" aria-label="查看第 ${i + 1} 张照片"><img src="${imgUrl(u)}" alt="${esc(data.name)} 现场照片 ${i + 1}" loading="lazy" /></a>`).join('')}
              </div>
            </div>
          </div>` : ''}

          <div class="panel" style="margin-top:16px">
            <div class="panel-head"><h3>关联交易项目</h3><span class="hint">资产码 → 项目编号（xmbh）→ 交易详情</span></div>
            <div class="panel-body" style="padding:0">
              ${data.projects?.length ? `
              <div class="table-wrap">
                <table class="table">
                  <thead><tr><th>项目名称</th><th>项目编号</th><th>状态</th><th class="num">面积</th><th>操作</th></tr></thead>
                  <tbody>
                    ${data.projects.map((p) => `<tr>
                      <td style="white-space:normal;min-width:180px"><span class="mc-name">${esc(p.name)}</span></td>
                      <td class="mono small">${esc(p.xmbh || p.id)}</td>
                      <td>${statusBadge({ category: p.dealt ? 'dealt' : p.status === '已终止' ? 'terminated' : 'listed', status: p.status })}</td>
                      <td class="num">${p.area ? `${num(p.area, 1)} ${esc(p.areaUnit)}` : '—'}</td>
                      <td><a class="btn btn-quiet btn-sm" href="#/project/${encodeURIComponent(p.id)}">查看项目</a></td>
                    </tr>`).join('')}
                  </tbody>
                </table>
              </div>` : '<div class="panel-body muted small">暂无关联项目；可由后台将项目编号合并到该资产。</div>'}
            </div>
          </div>

          ${data.deals?.length ? `
          <div class="panel" style="margin-top:16px">
            <div class="panel-head"><h3>成交回填</h3><span class="hint">来自现有交易成交数据</span></div>
            <div class="panel-body" style="padding:0">
              <div class="table-wrap">
                <table class="table">
                  <thead><tr><th>项目</th><th>编号</th><th class="num">成交金额</th><th>受让方</th><th>成交时间</th></tr></thead>
                  <tbody>${data.deals.map((d) => `<tr>
                    <td style="white-space:normal">${esc(d.xmname || '')}</td>
                    <td class="mono small">${esc(d.xmbh || '')}</td>
                    <td class="num">${d.deal_amount ? num(d.deal_amount) : '—'}</td>
                    <td>${esc(d.winner || '—')}</td>
                    <td>${esc((d.deal_at || '').slice(0, 10))}</td>
                  </tr>`).join('')}</tbody>
                </table>
              </div>
            </div>
          </div>` : ''}

          ${data.scenes?.length ? `
          <div class="panel" style="margin-top:16px">
            <div class="panel-head"><h3>关联招商场景</h3><span class="hint">场景 → 路演 → 线索</span></div>
            <div class="panel-body">
              <div class="cards" style="grid-template-columns:repeat(auto-fill,minmax(220px,1fr))">
                ${data.scenes.map((s) => `<a class="panel" href="#/scene/${encodeURIComponent(s.id)}" style="text-decoration:none">
                  <div class="panel-body">
                    <div class="flex between center gap-8"><b class="mc-name">${esc(s.name)}</b><span class="mc-pill">${esc(s.type)}</span></div>
                    <div class="mc-sub" style="margin-top:6px">${s.area ? `${num(s.area, 1)} ${esc(s.areaUnit)}` : ''} ${s.industry ? `· ${esc(s.industry)}` : ''}</div>
                  </div>
                </a>`).join('')}
              </div>
            </div>
          </div>` : ''}
        </div>

        <aside>
          <div class="panel">
            <div class="panel-head"><h3>资产落点</h3><span class="hint">${data.lng && data.lat ? '已落点' : '待补录'}</span></div>
            <div class="panel-body">
              ${data.lng && data.lat ? `
                <div id="assetMap" style="height:240px;border-radius:10px;overflow:hidden;border:1px solid var(--line);background:#e8eef7;isolation:isolate"></div>
                <p class="mc-sub" style="margin:8px 0 0">坐标 ${Number(data.lng).toFixed(6)}, ${Number(data.lat).toFixed(6)} · 点位示意</p>
              ` : '<p class="mc-sub" style="margin:0">该资产暂无坐标，可在资源地图按关联项目查看，或由后台补录落点。</p>'}
            </div>
          </div>

          <div class="panel" style="margin-top:16px">
            <div class="panel-head"><h3>资产码与溯源</h3></div>
            <div class="panel-body">
              <div class="mc-kv">
                <span>资产码</span><b class="mono">${esc(data.code)}</b>
                <span>来源</span><b>${esc(data.source)}</b>
                <span>入库时间</span><b>${esc((data.createdAt || '').slice(0, 10))}</b>
                <span>更新时间</span><b>${esc(dateTime(data.updatedAt))}</b>
                <span>关联 xmbh</span><b>${data.projects?.length ? data.projects.map((p) => esc(p.xmbh || p.id)).join('、') : '—'}</b>
              </div>
              <div class="hr-dashed" style="margin:12px 0"></div>
              <p class="mc-sub" style="margin:0 0 10px">${esc(data.caliber || '')}</p>
              <div class="mc-share">
                <input class="input" id="aShareInput" readonly value="${esc(shareUrl)}" />
                <button class="btn btn-quiet btn-sm" id="aCopy">复制链接</button>
              </div>
            </div>
          </div>

          <div class="panel" style="margin-top:16px">
            <div class="panel-head"><h3>盘活服务</h3></div>
            <div class="panel-body" style="display:flex;flex-direction:column;gap:10px">
              <a class="btn btn-ghost" href="#/assist?asset=${encodeURIComponent(data.code)}">申请代办 / 评估 / 法律 / 金融</a>
              <a class="btn btn-quiet" href="#/asset/report">上报类似闲置资源</a>
              <a class="btn btn-quiet" href="#/cockpit">查看盘活驾驶舱</a>
            </div>
          </div>
        </aside>
      </div>
    </div>
  `;

  document.getElementById('aConnect').addEventListener('click', () => {
    openInquiry({
      source: '资产底册',
      title: data.name,
      projectId: firstProject?.id,
      projectName: data.name,
      defaultMessage: `咨询资产 ${data.code}（${data.type}，${data.area || ''}${data.areaUnit || ''}）的盘活与合作方式。`
    });
  });
  document.getElementById('aCopy').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(shareUrl);
      toast('链接已复制');
    } catch {
      document.getElementById('aShareInput').select();
      toast('请手动复制链接');
    }
  });

  let map = null;
  if (data.lng && data.lat && document.getElementById('assetMap')) {
    try {
      const L = await ensureLeaflet();
      if (!document.getElementById('assetMap')) return;
      map = L.map('assetMap', { zoomControl: true, scrollWheelZoom: false }).setView([data.lat, data.lng], 15);
      L.tileLayer('/api/tianditu/img_w/{z}/{x}/{y}', { maxZoom: 18, attribution: '底图 © 天地图' }).addTo(map);
      L.tileLayer('/api/tianditu/cia_w/{z}/{x}/{y}', { maxZoom: 18 }).addTo(map);
      L.circleMarker([data.lat, data.lng], { radius: 7, color: '#0b3382', weight: 2, fillColor: '#f29225', fillOpacity: 1 }).addTo(map);
    } catch { /* 底图不可用时保留占位 */ }
  }
  return () => { if (map) { try { map.remove(); } catch { /* ignore */ } } };
}
