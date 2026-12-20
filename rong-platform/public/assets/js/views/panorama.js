import { esc, num, date, imageSrc, toast } from '../ui.js';
import { PanoViewer } from '../pano-viewer.js';
import { loadPanoramaProjects } from '../panorama-data.js';
import { openPanoramaRequest } from '../pano-request.js';

const CAT_LABEL = { listed: '挂牌中', dealt: '已成交', terminated: '已终止', other: '其它' };
const statusOf = (p) => p.status || CAT_LABEL[p.category] || '其它';
const areaOf = (p) => (p.area ? `${num(p.area, p.area <= 10 ? 2 : 1)} ${esc(p.area_unit || '㎡')}` : '面积未标注');
const priceOf = (p) => (p.price ? `${num(p.price, p.price % 1 ? 2 : 0)} ${esc(p.price_unit || '')}` : '价格面议');

const ICONS = {
  auto: '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M20 11a8 8 0 1 0-2.3 5.7M20 5v6h-6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  plus: '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M12 5v14M5 12h14" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
  minus: '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M5 12h14" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
  reset: '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M4 4v6h6M4.6 13a8 8 0 1 0 1.7-6.2" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  full: '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  pin: '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path d="M12 21s7-5.6 7-11a7 7 0 1 0-14 0c0 5.4 7 11 7 11Z" fill="none" stroke="currentColor" stroke-width="1.6"/><circle cx="12" cy="10" r="2.4" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>',
  cube: '<svg viewBox="0 0 48 48" width="42" height="42" aria-hidden="true"><path d="M24 5 41 14.5v19L24 43 7 33.5v-19L24 5Z" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="m7 14.5 17 9.8 17-9.8M24 24.3V43" fill="none" stroke="currentColor" stroke-width="1.4"/></svg>'
};

export async function render(view, { params }) {
  view.innerHTML = '<div class="pano-page"><div class="pano-boot"><i></i><span>正在进入全景看地…</span></div></div>';
  let data;
  try {
    data = await loadPanoramaProjects();
  } catch (e) {
    view.innerHTML = `<div class="wrap section"><div class="empty"><b>全景看地暂不可用</b><div>${esc(e.message)}</div></div></div>`;
    return;
  }
  if (!data.items.length) {
    view.innerHTML = '<div class="wrap section"><div class="empty"><b>暂无全景项目</b><div>全景影像接入后将在这里展示。</div></div></div>';
    return;
  }

  let idx = data.items.findIndex((it) => [it.id, it.xmbh, it.projectId].includes(params.id));
  if (idx < 0) idx = 0;

  view.innerHTML = `
    <div class="pano-page">
      <section class="pano-stage" id="panoStage" aria-label="全景看地">
        <div class="pano-media">
          <canvas id="panoCanvas" tabindex="0" aria-label="360 度全景画面，可拖拽旋转"></canvas>
          <div class="pano-fallback" id="panoFallback" hidden>
            <img id="panoFallbackImg" alt="" />
            <div class="pano-fallback-tip"><b>已切换为平面预览</b><span id="panoFallbackMsg">当前设备暂不支持 3D 全景渲染</span></div>
          </div>
          <div class="pano-empty" id="panoEmpty" hidden>
            <span class="pano-empty-icon">${ICONS.cube}</span>
            <b>该项目暂无全景影像</b>
            <p>可申请平台上门拍摄，拍摄完成后将在此展示 360° 全景。</p>
            <button class="btn btn-gold btn-sm" data-apply>申请全景拍摄</button>
            <a class="pano-empty-upload" href="#/panorama-upload?project=${encodeURIComponent(data.items[idx].projectId)}">我有全景图，去上传 →</a>
          </div>
          <div class="pano-loading" id="panoLoading"><i></i><span>全景影像加载中</span></div>
          <div class="pano-vignette"></div>
          <div class="pano-hotspots" id="panoHotspots"></div>
          <div class="pano-hs-pop" id="panoHsPop" hidden></div>
        </div>

        <div class="pano-toolbar">
          <a class="pano-back" href="#/projects">← 交易项目</a>
          <div class="pano-toolbar-side">
            <span class="pano-live"><i></i>360° 全景 · 示例影像</span>
            <span class="pano-mode" id="panoMode" hidden>兼容模式</span>
          </div>
        </div>

        <div class="pano-ctrls" role="toolbar" aria-label="全景控制">
          <button type="button" class="pano-ctrl" id="panoAuto" title="自动旋转" aria-pressed="false">${ICONS.auto}<span>自动旋转</span></button>
          <button type="button" class="pano-ctrl pano-ctrl-icon" id="panoZoomIn" title="放大" aria-label="放大">${ICONS.plus}</button>
          <button type="button" class="pano-ctrl pano-ctrl-icon" id="panoZoomOut" title="缩小" aria-label="缩小">${ICONS.minus}</button>
          <button type="button" class="pano-ctrl" id="panoReset" title="复位视角">${ICONS.reset}<span>复位</span></button>
          <button type="button" class="pano-ctrl" id="panoFull" title="全屏">${ICONS.full}<span>全屏</span></button>
        </div>

        <div class="pano-compass" aria-hidden="true"><span>N</span><i></i></div>
        <div class="pano-thumbs" id="panoThumbs" aria-label="切换全景项目"></div>
        <aside class="pano-info is-open" id="panoInfo" aria-label="项目信息"></aside>
        <div class="pano-hint" id="panoHint">拖拽旋转 · 滚轮 / 双指缩放 · 双击复位</div>
      </section>

      <section class="pano-about">
        <div class="wrap pano-about-grid">
          <div>
            <span class="pano-eyebrow">PANORAMA · FIELD VIEW</span>
            <h2>先看全景，再到现场</h2>
            <p>把地块、道路、院落与周边环境装进一块屏幕。全景用于线上初筛和踏勘准备，正式交易仍以公告、合同与现场交割为准。</p>
            <a class="btn btn-ghost btn-sm pano-up-entry" href="#/panorama-upload">上传全景素材</a>
            <span class="pano-up-entry-hint">项目方、街道可自助上传，审核通过后自动上线</span>
          </div>
          <ol class="pano-steps">
            <li><b>01</b><span><strong>在线浏览</strong>拖拽查看地块全貌，热点定位道路、边界与现状设施。</span></li>
            <li><b>02</b><span><strong>预约带看</strong>通过项目详情或服务热线预约现场踏勘。</span></li>
            <li><b>03</b><span><strong>申请拍摄</strong>暂无全景的项目可提交拍摄需求，由平台统一安排。</span></li>
          </ol>
        </div>
        <div class="wrap pano-disclaimer">
          <b>影像与数据说明：</b>${esc(data.notice)} 项目名称、位置、面积、状态与价格来自交易系统实时接口，全景场景为本地示例素材；正式接入时只需替换配置中的影像地址与热点坐标，无需改动页面逻辑。
        </div>
      </section>

      <div class="pano-modal" id="panoModal" hidden>
        <div class="pano-modal-mask" data-apply-close></div>
        <div class="pano-modal-card" role="dialog" aria-modal="true" aria-labelledby="panoModalTitle">
          <button type="button" class="pano-modal-x" data-apply-close aria-label="关闭">×</button>
          <span class="pano-eyebrow">PANORAMA SERVICE</span>
          <h3 id="panoModalTitle">申请全景拍摄</h3>
          <p>平台可预约地面/无人机全景拍摄，覆盖项目全貌、地块边界、道路接入与周边配套。拍摄完成后接入“全景看地”，并同步到项目详情页。</p>
          <div class="pano-modal-rows">
            <div><span>服务热线</span><a href="tel:${esc(data.contact?.hotline || '028-64572723')}">${esc(data.contact?.hotline || '028-64572723')}</a></div>
            <div><span>服务时间</span><b>${esc(data.contact?.hours || '工作日 9:00-17:00')}</b></div>
          </div>
          <div class="pano-modal-actions">
            <button type="button" class="btn btn-gold btn-sm" id="panoReqGo">填写拍摄需求</button>
            <button type="button" class="btn btn-ghost btn-sm" data-apply-close>稍后再说</button>
          </div>
          <p class="pano-modal-note">提交后生成受理编号，专员 1 个工作日内电话确认拍摄时间。</p>
        </div>
      </div>
    </div>
  `;

  const $ = (s) => view.querySelector(s);
  const stage = $('#panoStage');
  const canvas = $('#panoCanvas');
  const info = $('#panoInfo');
  const thumbs = $('#panoThumbs');
  const hotLayer = $('#panoHotspots');
  const hsPop = $('#panoHsPop');
  const loading = $('#panoLoading');
  const empty = $('#panoEmpty');
  const fallback = $('#panoFallback');
  const fallbackImg = $('#panoFallbackImg');
  const autoBtn = $('#panoAuto');
  const modal = $('#panoModal');
  let current = idx;
  let autoOn = false;
  let webglFailed = false;

  const statusClass = (p) => `is-${p.category || 'other'}`;

  const thumbHTML = (it, i) => {
    const p = it.project;
    const pic = it.thumb || (p.images?.[0] ? imageSrc(p.images[0]) : '');
    return `<button type="button" class="pano-thumb ${i === current ? 'active' : ''}" data-i="${i}" aria-label="${esc(p.xmname)}" aria-pressed="${i === current}">
      <span class="pano-thumb-pic" style="${pic ? `background-image:url('${esc(pic)}')` : ''}">
        ${it.panorama ? '' : '<em>待拍摄</em>'}
        <i class="pano-thumb-dot ${statusClass(p)}"></i>
      </span>
      <span class="pano-thumb-txt"><b>${esc(p.village || p.street || '天府新区')}</b><small>${esc(CAT_LABEL[p.category] || '其它')}</small></span>
    </button>`;
  };

  const infoHTML = (it) => {
    const p = it.project;
    return `
      <button type="button" class="pano-sheet-handle" data-sheet aria-label="展开或收起项目信息"><i></i></button>
      <div class="pano-info-head">
        <span class="pano-pill ${statusClass(p)}">${esc(statusOf(p))}</span>
        <span class="pano-scene">${esc(it.scene || '全景示例')}</span>
      </div>
      <h1 class="pano-title">${esc(p.xmname)}</h1>
      <div class="pano-loc">${ICONS.pin}<span>${esc(p.street || '—')}${p.village ? ` · ${esc(p.village)}` : ''}</span></div>
      <div class="pano-mini"><span>${areaOf(p)}</span><i></i><span>${esc(statusOf(p))}</span><i></i><span>${priceOf(p)}</span></div>
      <div class="pano-facts">
        <div><span>标的面积</span><b>${areaOf(p)}</b></div>
        <div><span>项目状态</span><b>${esc(statusOf(p))}</b></div>
        <div><span>挂牌价格</span><b>${priceOf(p)}</b></div>
        <div><span>项目编号</span><b class="mono">${esc(p.xmbh || p.zcfxxid)}</b></div>
      </div>
      <div class="pano-info-more">
        <div class="pano-contact"><span>看地咨询</span><a href="tel:${esc(data.contact?.hotline || '')}">${esc(data.contact?.hotline || '')}</a><small>${esc(data.contact?.hours || '')}</small></div>
        <p class="pano-note">${esc(data.notice)}</p>
      </div>
      <div class="pano-actions">
        <a class="btn btn-gold btn-sm" href="#/project/${encodeURIComponent(p.zcfxxid)}">查看项目详情</a>
        <a class="btn pano-btn-dark btn-sm" href="#/map?project=${encodeURIComponent(p.zcfxxid)}">在地图上查看</a>
        <button type="button" class="btn pano-btn-line btn-sm" data-apply>申请拍摄</button>
      </div>
      <div class="pano-info-foot">发布 ${esc(date(p.publish_at))} · 数据来自交易系统</div>
    `;
  };

  const renderHotspots = (list) => {
    hotLayer.innerHTML = list
      .map(
        (h, i) => `<button type="button" class="pano-hot" style="left:${h.x}px;top:${h.y}px" data-h="${i}" aria-label="${esc(h.label)}">
          <i></i><span>${esc(h.label)}</span>
        </button>`
      )
      .join('');
    hotLayer._list = list;
  };

  const viewer = new PanoViewer(canvas, {
    onMode: (mode) => {
      if (mode === '2d') {
        stage.classList.add('is-compat');
        $('#panoMode').hidden = false;
      }
    },
    onProgress: (on) => {
      if (!webglFailed) loading.hidden = !on;
    },
    onReady: () => {
      loading.hidden = true;
      stage.classList.add('is-ready');
    },
    onError: (msg) => {
      loading.hidden = true;
      webglFailed = true;
      const it = data.items[current];
      if (it?.panorama) {
        fallbackImg.src = it.panorama;
        fallback.hidden = false;
        $('#panoFallbackMsg').textContent = msg;
        fallbackFor = it.id;
      }
      toast(msg, 'err');
    },
    onHotspots: renderHotspots
  });

  const setAuto = (on) => {
    autoOn = on;
    viewer.setAuto(on);
    autoBtn.classList.toggle('is-on', on);
    autoBtn.setAttribute('aria-pressed', String(on));
    autoBtn.querySelector('span').textContent = on ? '停止旋转' : '自动旋转';
  };

  const showEmpty = (it) => {
    empty.hidden = !!it.panorama;
    canvas.style.visibility = it.panorama ? '' : 'hidden';
    hotLayer.innerHTML = '';
    hsPop.hidden = true;
    loading.hidden = true;
    fallback.hidden = true;
    if (!it.panorama) {
      stage.classList.add('is-empty');
      viewer.setHotspots([]);
      setAuto(false);
    } else {
      stage.classList.remove('is-empty');
    }
  };

  const isMobile = () => window.matchMedia('(max-width: 760px)').matches;
  const select = (i, { push = true } = {}) => {
    const it = data.items[i];
    if (!it) return;
    current = i;
    const p = it.project;
    thumbs.querySelectorAll('.pano-thumb').forEach((el, k) => {
      el.classList.toggle('active', k === i);
      el.setAttribute('aria-pressed', String(k === i));
    });
    info.innerHTML = infoHTML(it);
    info.classList.toggle('is-open', !isMobile());
    showEmpty(it);
    if (it.panorama && !webglFailed) {
      hsPop.hidden = true;
      viewer.setSource(it.panorama, {
        yaw: it.initialYaw || 0,
        pitch: (it.initialPitch || 0) + (isMobile() ? -0.17 : 0),
        fov: 78,
        hotspots: it.hotspots || []
      });
    } else if (it.panorama && webglFailed) {
      fallbackImg.src = it.panorama;
      fallback.hidden = false;
    }
    document.title = `${p.xmname} · 全景看地 · 成都农交所天府新区数智招商综合服务平台`;
    if (push) history.replaceState(null, '', `#/panorama/${encodeURIComponent(it.id)}`);
    thumbs.querySelector('.pano-thumb.active')?.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' });
  };

  thumbs.innerHTML = data.items.map(thumbHTML).join('');

  thumbs.addEventListener('click', (e) => {
    const b = e.target.closest('.pano-thumb');
    if (!b) return;
    select(Number(b.dataset.i));
  });

  hotLayer.addEventListener('click', (e) => {
    const b = e.target.closest('.pano-hot');
    if (!b) return;
    const h = hotLayer._list?.[Number(b.dataset.h)];
    if (!h) return;
    viewer.animateTo(h.yaw, h.pitch, 70);
    hsPop.innerHTML = `<b>${esc(h.label)}</b><span>${esc(h.text || '')}</span>`;
    hsPop.hidden = false;
    hsPop.style.left = `${Math.max(14, Math.min(h.x, stage.clientWidth - 14))}px`;
    hsPop.style.top = `${Math.max(14, h.y - 10)}px`;
  });

  stage.addEventListener('pointerdown', (e) => {
    if (!e.target.closest('.pano-hot') && !e.target.closest('.pano-hotspots')) hsPop.hidden = true;
  }, { passive: true });

  autoBtn.addEventListener('click', () => setAuto(!autoOn));
  $('#panoZoomIn').addEventListener('click', () => viewer.zoomBy(-1));
  $('#panoZoomOut').addEventListener('click', () => viewer.zoomBy(1));
  $('#panoReset').addEventListener('click', () => {
    viewer.reset();
    hsPop.hidden = true;
  });

  const toggleFull = async () => {
    const doc = document;
    const el = stage;
    try {
      if (doc.fullscreenElement || doc.webkitFullscreenElement) {
        await (doc.exitFullscreen?.() || doc.webkitExitFullscreen?.());
      } else if (el.requestFullscreen || el.webkitRequestFullscreen) {
        await (el.requestFullscreen?.() || el.webkitRequestFullscreen());
      } else {
        el.classList.toggle('is-fauxfull');
      }
    } catch {
      el.classList.toggle('is-fauxfull');
    }
    setTimeout(() => viewer.resize(), 260);
  };
  $('#panoFull').addEventListener('click', toggleFull);
  const onFs = () => {
    const on = !!(document.fullscreenElement || document.webkitFullscreenElement);
    stage.classList.toggle('is-fs', on);
    setTimeout(() => viewer.resize(), 220);
  };
  document.addEventListener('fullscreenchange', onFs);
  document.addEventListener('webkitfullscreenchange', onFs);

  const openModal = () => {
    modal.hidden = false;
    document.body.style.overflow = 'hidden';
    modal.querySelector('[data-apply-close]')?.focus?.();
  };
  const closeModal = () => {
    modal.hidden = true;
    document.body.style.overflow = '';
  };
  stage.addEventListener('click', (e) => {
    if (e.target.closest('[data-apply]')) openModal();
    if (e.target.closest('[data-sheet]')) info.classList.toggle('is-open');
  });
  modal.addEventListener('click', (e) => {
    if (e.target.closest('[data-apply-close]')) {
      closeModal();
      return;
    }
    if (e.target.closest('#panoReqGo')) {
      const it = data.items[current];
      closeModal();
      openPanoramaRequest({
        projectId: it?.projectId,
        projectName: it?.project?.xmname || '',
        xmbh: it?.project?.xmbh || '',
        source: '全景看地'
      });
    }
  });
  const onKey = (e) => {
    if (!modal.hidden) {
      if (e.key === 'Escape') closeModal();
      return;
    }
    if (document.activeElement !== canvas && !stage.contains(document.activeElement)) return;
    const step = 0.09;
    if (e.key === 'ArrowLeft') viewer.yaw -= step;
    else if (e.key === 'ArrowRight') viewer.yaw += step;
    else if (e.key === 'ArrowUp') viewer.pitch = Math.min(1.15, viewer.pitch + step * 0.6);
    else if (e.key === 'ArrowDown') viewer.pitch = Math.max(-1.15, viewer.pitch - step * 0.6);
    else if (e.key === '+' || e.key === '=') viewer.zoomBy(-1);
    else if (e.key === '-') viewer.zoomBy(1);
    else if (e.key.toLowerCase() === 'r') viewer.reset();
    else if (e.key.toLowerCase() === 'f') toggleFull();
    else if (e.key === ' ') setAuto(!autoOn);
    else return;
    e.preventDefault();
    viewer._dirty();
  };
  canvas.addEventListener('keydown', onKey);
  const onModalKey = (e) => { if (e.key === 'Escape' && !modal.hidden) closeModal(); };
  document.addEventListener('keydown', onModalKey);

  select(idx, { push: false });

  return () => {
    viewer.destroy();
    document.removeEventListener('fullscreenchange', onFs);
    document.removeEventListener('webkitfullscreenchange', onFs);
    document.removeEventListener('keydown', onModalKey);
    document.body.style.overflow = '';
    if (document.fullscreenElement || document.webkitFullscreenElement) {
      (document.exitFullscreen?.() || document.webkitExitFullscreen?.())?.catch?.(() => {});
    }
  };
}
