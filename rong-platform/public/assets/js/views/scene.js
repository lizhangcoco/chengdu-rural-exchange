import { get, post } from '../api.js';
import { esc, num, emptyBox, toast, openDrawer, imageSrc, industryMeta } from '../ui.js';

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

function openConnect(scene) {
  openDrawer({
    title: '我要对接',
    body: `
      <div class="note" style="margin-bottom:14px;line-height:1.8">
        对接场景：<b>${esc(scene.name)}</b><br>
        提交后生成对接编号，平台招商专员 1 个工作日内电话联系您；联系方式不在页面公开展示。
      </div>
      <div class="form-grid">
        <div class="field"><label>联系人 / 单位 *</label><input class="input" id="cName" maxlength="40" placeholder="姓名或单位名称" /></div>
        <div class="field"><label>联系电话 *</label><input class="input" id="cPhone" inputmode="tel" maxlength="24" placeholder="手机号或座机" /></div>
        <div class="field full"><label>意向说明</label><textarea class="textarea" id="cMsg" maxlength="800" placeholder="如：意向业态、投资规模、希望对接方式与时间">${esc(`咨询场景 ${scene.code}（${scene.type}，${scene.area || ''}${scene.areaUnit || ''}）`)}</textarea></div>
      </div>
      <div class="form-hint mt-12">联系方式仅用于本次对接，不公开展示。</div>`,
    foot: '<button class="btn btn-primary" id="cSubmit">提交对接</button>',
    onMount: (root) => {
      root.querySelector('#cSubmit').addEventListener('click', async () => {
        const name = root.querySelector('#cName').value.trim();
        const phone = root.querySelector('#cPhone').value.trim();
        const message = root.querySelector('#cMsg').value.trim();
        if (name.length < 2) return toast('请填写联系人姓名', 'err');
        if (!/^1[3-9]\d{9}$|^0\d{2,3}-?\d{7,8}$/.test(phone)) return toast('请填写有效联系电话', 'err');
        const btn = root.querySelector('#cSubmit');
        btn.disabled = true;
        try {
          const r = await post(`/scenes/${encodeURIComponent(scene.id)}/connect`, { name, phone, org: name, message });
          const body = root.querySelector('.drawer-body');
          const foot = root.querySelector('.drawer-foot');
          body.innerHTML = `<div style="text-align:center;padding:10px 0">
            <span class="mc-pill green" style="font-size:var(--fs-sm)">提交成功</span>
            <h3 style="margin:14px 0 6px">对接编号 <span class="mono">${esc(r.code)}</span></h3>
            <p class="mc-sub" style="line-height:1.9">${esc(r.message)}</p>
          </div>`;
          foot.innerHTML = '<button class="btn btn-primary btn-sm" id="cDone">完成</button>';
          foot.querySelector('#cDone').addEventListener('click', () => {
            const closeBtn = root.querySelector('.drawer-head [data-close]');
            if (closeBtn) closeBtn.click();
          });
        } catch (e) {
          toast(e.message, 'err');
        } finally {
          btn.disabled = false;
        }
      });
    }
  });
}

export async function render(view, { params, state }) {
  let s;
  try {
    s = await get(`/scenes/${encodeURIComponent(params.id)}`, {}, { fresh: true });
  } catch (e) {
    view.innerHTML = `<div class="wrap section">${emptyBox('场景不存在或未发布', e.message)}</div>`;
    return;
  }
  document.title = `${s.name} · 招商场景 · 成都农交所天府新区数智招商综合服务平台`;
  const cover = s.images?.[0] ? (s.images[0].startsWith('/api/') ? s.images[0] : imageSrc(s.images[0])) : '';
  const shareUrl = `${location.origin}${location.pathname}#/scene/${s.id}`;
  const industry = industryMeta(s.industry, state.industries).name;

  view.innerHTML = `
    <div class="wrap" style="padding-top:18px">
      <div class="mc-cover">
        ${cover ? `<img src="${cover}" alt="${esc(s.name)}" />` : ''}
        <div class="mc-cover-in">
          <div class="mc-share" style="margin-bottom:8px">
            <span class="mc-pill gold">${esc(s.type)}</span>
            <span class="mc-pill gray">场景码 ${esc(s.code)}</span>
          </div>
          <h1>${esc(s.name)}</h1>
          <div style="font-size:var(--fs-sm);opacity:.9">${esc(s.street || '')}${s.village ? ` · ${esc(s.village)}` : ''}${s.address ? ` · ${esc(s.address)}` : ''}</div>
        </div>
      </div>

      <div class="mc-actions" style="margin:14px 0 16px">
        <button class="btn btn-gold" id="sConnect">我要对接</button>
        <button class="btn btn-ghost" id="sShare">转发 / 复制链接</button>
        <a class="btn btn-quiet" href="#/assist?scene=${encodeURIComponent(s.id)}">申请代办服务</a>
        ${s.asset ? `<a class="btn btn-quiet" href="#/asset/${encodeURIComponent(s.asset.code)}">查看资产底册</a>` : ''}
      </div>

      <div class="mc-facts" style="margin-bottom:16px">
        <div class="mc-fact"><span>面积</span><b>${s.area ? `${num(s.area, 1)} ${esc(s.areaUnit)}` : '—'}</b></div>
        <div class="mc-fact"><span>主导业态</span><b>${esc(industry)}</b></div>
        <div class="mc-fact"><span>投资规模</span><b>${esc(s.investScale || '面议')}</b></div>
        <div class="mc-fact"><span>所在街道</span><b>${esc(s.street || '—')}</b></div>
      </div>

      <div class="mc-split">
        <div>
          <div class="panel">
            <div class="panel-head"><h3>招商一页纸</h3><span class="hint">公开信息，可转发</span></div>
            <div class="panel-body" style="display:flex;flex-direction:column;gap:16px">
              <div><b>回报测算</b><div class="mc-rich" style="margin-top:6px">${esc(s.returnModel || '平台可协助测算，具体以双方洽谈为准。')}</div></div>
              <div><b>政策包</b><div class="mc-rich" style="margin-top:6px">${esc(s.policyPack || '按天府新区现行乡村产业与集体经济扶持政策执行，平台可协助匹配。')}</div></div>
              <div><b>周边配套</b><div class="mc-rich" style="margin-top:6px">${esc(s.surround || '交通、水电与用工条件以现场踏勘为准。')}</div></div>
            </div>
          </div>

          ${s.images?.length > 1 ? `
          <div class="panel" style="margin-top:16px">
            <div class="panel-head"><h3>场景图片</h3><span class="hint">共 ${s.images.length} 张</span></div>
            <div class="panel-body">
              <div class="mc-thumbs" style="grid-template-columns:repeat(auto-fill,minmax(120px,1fr))">
                ${s.images.map((u, i) => `<a class="mc-thumb" href="${u.startsWith('/api/') ? u : imageSrc(u)}" target="_blank" rel="noopener"><img src="${u.startsWith('/api/') ? u : imageSrc(u)}" alt="${esc(s.name)} 图片 ${i + 1}" loading="lazy" /></a>`).join('')}
              </div>
            </div>
          </div>` : ''}

          ${s.panoramaUrl ? `
          <div class="panel" style="margin-top:16px">
            <div class="panel-head"><h3>全景看地</h3></div>
            <div class="panel-body"><a class="btn btn-primary" href="${esc(s.panoramaUrl)}" target="_blank" rel="noopener">打开全景</a></div>
          </div>` : ''}

          ${s.roadshows?.length ? `
          <div class="panel" style="margin-top:16px">
            <div class="panel-head"><h3>相关路演</h3><span class="hint">报名后可收到会务通知</span></div>
            <div class="panel-body" style="display:flex;flex-direction:column;gap:10px">
              ${s.roadshows.map((r) => `<a class="panel" href="#/roadshow/${encodeURIComponent(r.id)}" style="text-decoration:none">
                <div class="panel-body" style="padding:12px 14px">
                  <div class="flex between center gap-8"><b class="mc-name">${esc(r.title)}</b><span class="mc-pill">${esc(r.type)}</span></div>
                  <div class="mc-sub" style="margin-top:4px">${esc((r.startAt || '').slice(0, 16))} · ${esc(r.place || '线上')}</div>
                </div>
              </a>`).join('')}
            </div>
          </div>` : ''}
        </div>

        <aside>
          <div class="panel">
            <div class="panel-head"><h3>场景要素</h3></div>
            <div class="panel-body">
              <div class="mc-kv">
                <span>场景码</span><b class="mono">${esc(s.code)}</b>
                <span>类型</span><b>${esc(s.type)}</b>
                <span>主导业态</span><b>${esc(industry)}</b>
                <span>面积</span><b>${s.area ? `${num(s.area, 1)} ${esc(s.areaUnit)}` : '—'}</b>
                <span>投资规模</span><b>${esc(s.investScale || '面议')}</b>
                <span>联系人</span><b>${esc(s.contact || '平台招商专员')}</b>
              </div>
              <div class="hr-dashed" style="margin:12px 0"></div>
              <p class="mc-sub" style="margin:0 0 10px">${esc(s.caliber || '')}</p>
              <div class="mc-share">
                <input class="input" id="sShareInput" readonly value="${esc(shareUrl)}" />
                <button class="btn btn-quiet btn-sm" id="sCopy">复制</button>
              </div>
            </div>
          </div>

          ${s.asset ? `
          <div class="panel" style="margin-top:16px">
            <div class="panel-head"><h3>关联资产</h3></div>
            <div class="panel-body">
              <a href="#/asset/${encodeURIComponent(s.asset.code)}" style="text-decoration:none">
                <b class="mc-name">${esc(s.asset.name)}</b>
                <div class="mc-sub" style="margin-top:4px">${esc(s.asset.code)} · ${esc(s.asset.type)}${s.asset.area ? ` · ${num(s.asset.area, 1)} ${esc(s.asset.areaUnit)}` : ''}</div>
              </a>
              ${s.assetProjects?.length ? `<div class="hr-dashed" style="margin:10px 0"></div><div class="mc-sub">关联项目 ${s.assetProjects.length} 宗：${s.assetProjects.slice(0, 3).map((p) => `<a href="#/project/${encodeURIComponent(p.id)}">${esc(p.xmbh || p.id)}</a>`).join('、')}</div>` : ''}
            </div>
          </div>` : ''}

          ${s.project ? `
          <div class="panel" style="margin-top:16px">
            <div class="panel-head"><h3>关联交易项目</h3></div>
            <div class="panel-body">
              <a href="#/project/${encodeURIComponent(s.project.id)}" style="text-decoration:none">
                <b class="mc-name">${esc(s.project.name)}</b>
                <div class="mc-sub" style="margin-top:4px">${esc(s.project.xmbh || '')} · ${esc(s.project.status || '')}</div>
              </a>
            </div>
          </div>` : ''}

          ${s.lng && s.lat ? `
          <div class="panel" style="margin-top:16px">
            <div class="panel-head"><h3>场景位置</h3></div>
            <div class="panel-body">
              <div id="sceneMap" style="height:220px;border-radius:10px;overflow:hidden;border:1px solid var(--line);background:#e8eef7;isolation:isolate"></div>
              <p class="mc-sub" style="margin:8px 0 0">点位示意，具体边界以现场踏勘与主管部门公布为准。</p>
            </div>
          </div>` : ''}
        </aside>
      </div>
    </div>
  `;

  document.getElementById('sConnect').addEventListener('click', () => openConnect(s));
  const doShare = async () => {
    if (navigator.share) {
      try { await navigator.share({ title: s.name, text: `${s.name} · ${s.type}招商场景`, url: shareUrl }); return; } catch { /* 用户取消 */ }
    }
    try {
      await navigator.clipboard.writeText(shareUrl);
      toast('链接已复制，可直接转发微信');
    } catch {
      document.getElementById('sShareInput').select();
      toast('请手动复制链接');
    }
  };
  document.getElementById('sShare').addEventListener('click', doShare);
  document.getElementById('sCopy').addEventListener('click', doShare);

  let map = null;
  if (s.lng && s.lat && document.getElementById('sceneMap')) {
    try {
      const L = await ensureLeaflet();
      if (!document.getElementById('sceneMap')) return;
      map = L.map('sceneMap', { zoomControl: true, scrollWheelZoom: false }).setView([s.lat, s.lng], 14);
      L.tileLayer('/api/tianditu/img_w/{z}/{x}/{y}', { maxZoom: 18, attribution: '底图 © 天地图' }).addTo(map);
      L.tileLayer('/api/tianditu/cia_w/{z}/{x}/{y}', { maxZoom: 18 }).addTo(map);
      L.circleMarker([s.lat, s.lng], { radius: 7, color: '#0b3382', weight: 2, fillColor: '#f29225', fillOpacity: 1 }).addTo(map);
    } catch { /* ignore */ }
  }
  return () => { if (map) { try { map.remove(); } catch { /* ignore */ } } };
}
