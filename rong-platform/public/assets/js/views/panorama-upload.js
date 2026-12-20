import { esc, num, toast, debounce } from '../ui.js';

const MIN_W = 2048;
const MIN_H = 1024;
const MAX_BYTES = 20 * 1024 * 1024;
const TYPES = ['image/jpeg', 'image/png', 'image/webp'];

const fmtSize = (n) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

export async function render(view, { query }) {
  view.innerHTML = `
    <div class="wrap pano-up">
      <div class="crumbs"><a href="#/panorama">全景看地</a> / <span class="muted">上传全景素材</span></div>

      <header class="pano-up-head">
        <span class="pano-eyebrow">PANORAMA UPLOAD</span>
        <h1>上传全景素材</h1>
        <p>选择项目、拖入一张 2:1 全景图，提交后由平台审核。审核通过会自动出现在「全景看地」和项目详情页，无需填写任何配置。</p>
        <ul class="pano-up-tips">
          <li><b>2:1 比例</b>建议 4096×2048，最低 2048×1024</li>
          <li><b>≤ 20MB</b>支持 JPEG / PNG / WebP</li>
          <li><b>手机拍摄</b>用系统「全景 / 球形」模式，或横向分段拍摄后拼接导出</li>
        </ul>
      </header>

      <section class="pano-up-card" id="upStep1">
        <div class="pano-up-card-head">
          <span class="pano-up-no">1</span>
          <div><h2>选择项目</h2><p>支持项目名称、项目编号、街道或村名检索</p></div>
        </div>
        <div class="pano-up-search">
          <input id="upSearch" class="input" type="search" placeholder="例如：瓦窑村 / 510110004022026003 / 兴隆街道" autocomplete="off" />
          <span class="pano-up-search-hint">输入关键词后从列表中选择</span>
        </div>
        <div class="pano-up-results" id="upResults"><div class="pano-up-loading">正在加载项目…</div></div>
        <div class="pano-up-selected" id="upSelected" hidden></div>
      </section>

      <section class="pano-up-card" id="upStep2">
        <div class="pano-up-card-head">
          <span class="pano-up-no">2</span>
          <div><h2>选择全景图</h2><p>客户端会校验比例与尺寸，并自动压缩、生成缩略图</p></div>
        </div>

        <div class="pano-up-drop" id="upDrop" tabindex="0" role="button" aria-label="选择或拖入全景图片">
          <input id="upFile" type="file" accept="image/jpeg,image/png,image/webp" hidden />
          <div class="pano-up-drop-inner">
            <svg viewBox="0 0 48 48" width="40" height="40" aria-hidden="true"><path d="M24 32V12m0 0-7 7m7-7 7 7" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><path d="M8 30v4a6 6 0 0 0 6 6h20a6 6 0 0 0 6-6v-4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>
            <b>拖拽全景图到这里，或点击选择</b>
            <span>2:1 等距柱状全景图 · JPEG / PNG / WebP · ≤20MB</span>
          </div>
        </div>

        <div class="pano-up-preview" id="upPreview" hidden>
          <div class="pano-up-preview-pic"><img id="upPreviewImg" alt="全景图预览" /></div>
          <div class="pano-up-preview-meta">
            <b id="upPreviewName"></b>
            <span id="upPreviewSize"></span>
            <span class="pano-up-badge-ok" id="upPreviewCheck"></span>
            <button type="button" class="btn btn-ghost btn-sm" id="upRemove">重新选择</button>
          </div>
        </div>
        <p class="pano-up-error" id="upFileError" hidden></p>

        <div class="pano-up-fields">
          <label class="pano-up-field">
            <span>场景名（可选）</span>
            <input id="upScene" class="input" maxlength="30" placeholder="如：项目东侧入口 / 塘堰水面" />
          </label>
          <label class="pano-up-field">
            <span>上传人 / 单位（可选）</span>
            <input id="upBy" class="input" maxlength="20" placeholder="仅用于内部核对，不公开" />
          </label>
        </div>

        <label class="pano-up-agree">
          <input type="checkbox" id="upAgree" />
          <span>我确认拥有该影像的使用权，并同意平台在项目展示中使用（不填写手机号等个人信息）</span>
        </label>

        <div class="pano-up-actions">
          <button type="button" class="btn btn-gold" id="upSubmit" disabled>提交审核</button>
          <span class="hint" id="upActionHint">请先选择项目与全景图</span>
        </div>
        <div class="pano-up-progress" id="upProgress" hidden><i></i><span id="upProgressText">正在压缩并上传…</span></div>
      </section>

      <section class="pano-up-result" id="upResult" hidden></section>

      <section class="pano-up-note">
        <h3>审核与使用说明</h3>
        <p>提交后素材进入待审核队列，不会立即公开；审核通过后按项目编号自动接入，替换该项目原有全景。比例不符、尺寸不足或文件损坏会被直接拦截。影像仅用于项目展示，正式交易以公告与现场交割为准。</p>
          <p>如项目暂无全景，也可在「全景看地」页点击「申请全景拍摄」，由平台安排拍摄。</p>
      </section>
    </div>
  `;

  const $ = (s) => view.querySelector(s);
  const searchInput = $('#upSearch');
  const resultsBox = $('#upResults');
  const selectedBox = $('#upSelected');
  const drop = $('#upDrop');
  const fileInput = $('#upFile');
  const preview = $('#upPreview');
  const previewImg = $('#upPreviewImg');
  const previewName = $('#upPreviewName');
  const previewSize = $('#upPreviewSize');
  const previewCheck = $('#upPreviewCheck');
  const fileError = $('#upFileError');
  const sceneInput = $('#upScene');
  const byInput = $('#upBy');
  const agree = $('#upAgree');
  const submitBtn = $('#upSubmit');
  const actionHint = $('#upActionHint');
  const progress = $('#upProgress');
  const progressText = $('#upProgressText');
  const resultBox = $('#upResult');
  const step2 = $('#upStep2');

  let project = null;
  let file = null;
  let dims = null;
  let previewUrl = '';
  let submitting = false;
  let seq = 0;

  const statusText = (p) => p.status || '—';

  function updateSubmit() {
    const ok = Boolean(project && file && dims && agree.checked && !submitting);
    submitBtn.disabled = !ok;
    if (submitting) actionHint.textContent = '正在上传，请稍候…';
    else if (!project) actionHint.textContent = '请先选择项目';
    else if (!file || !dims) actionHint.textContent = '请选择一张 2:1 全景图';
    else if (!agree.checked) actionHint.textContent = '请勾选影像使用确认';
    else actionHint.textContent = `将上传 ${dims.width}×${dims.height}，提交后进入待审核`;
  }

  function renderResults(items) {
    if (!items.length) {
      resultsBox.innerHTML = '<div class="pano-up-empty">没有匹配的项目，换个关键词试试（项目名称、编号或街道）。</div>';
      return;
    }
    resultsBox.innerHTML = items.map((p) => `
      <button type="button" class="pano-up-row" data-id="${esc(p.id)}">
        <span class="pano-up-row-main">
          <b>${esc(p.name)}</b>
          <span class="pano-up-row-meta">
            <em>${esc(p.xmbh || p.id)}</em>
            <em>${esc(p.street || '—')}${p.village ? ` · ${esc(p.village)}` : ''}</em>
            <em>${esc(statusText(p))}</em>
          </span>
        </span>
        <span class="pano-up-row-side ${p.hasPano ? 'is-has' : ''}">${p.hasPano ? '已有全景' : '暂无全景'}</span>
      </button>
    `).join('');
    resultsBox.querySelectorAll('.pano-up-row').forEach((btn) => {
      btn.addEventListener('click', () => {
        const item = items.find((x) => x.id === btn.dataset.id);
        if (item) selectProject(item);
      });
    });
  }

  function selectProject(p) {
    project = p;
    selectedBox.hidden = false;
    selectedBox.innerHTML = `
      <div class="pano-up-selected-card">
        <div>
          <span class="pano-up-selected-tag">已选择项目</span>
          <b>${esc(p.name)}</b>
          <span class="pano-up-row-meta">
            <em>${esc(p.xmbh || p.id)}</em>
            <em>${esc(p.street || '—')}${p.village ? ` · ${esc(p.village)}` : ''}</em>
            <em>${esc(statusText(p))}</em>
          </span>
        </div>
        <span class="pano-up-row-side ${p.hasPano ? 'is-has' : ''}">${p.hasPano ? '已有全景，将替换' : '暂无全景'}</span>
        <button type="button" class="btn btn-ghost btn-sm" id="upReselect">重新选择</button>
      </div>
    `;
    selectedBox.querySelector('#upReselect').addEventListener('click', () => {
      project = null;
      selectedBox.hidden = true;
      searchInput.focus();
      updateSubmit();
    });
    resultsBox.innerHTML = '';
    searchInput.value = p.name;
    step2.scrollIntoView({ behavior: 'smooth', block: 'start' });
    updateSubmit();
  }

  async function runSearch(kw = '') {
    const my = ++seq;
    resultsBox.innerHTML = '<div class="pano-up-loading">检索中…</div>';
    try {
      const res = await fetch(`/api/panorama/projects?q=${encodeURIComponent(kw)}&limit=20`, { headers: { Accept: 'application/json' } });
      const data = await res.json();
      if (my !== seq) return;
      if (!res.ok) throw new Error(data.error || '检索失败');
      renderResults(data.items || []);
    } catch (e) {
      if (my !== seq) return;
      resultsBox.innerHTML = `<div class="pano-up-empty">检索失败：${esc(e.message)}</div>`;
    }
  }

  function resetFile() {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = '';
    file = null;
    dims = null;
    preview.hidden = true;
    previewImg.removeAttribute('src');
    fileError.hidden = true;
    fileInput.value = '';
    updateSubmit();
  }

  function showFileError(msg) {
    fileError.hidden = false;
    fileError.textContent = msg;
    preview.hidden = true;
    updateSubmit();
  }

  async function decode(fileObj) {
    if (window.createImageBitmap) {
      try {
        return await createImageBitmap(fileObj, { imageOrientation: 'from-image' });
      } catch { /* 回退到 Image */ }
    }
    const url = URL.createObjectURL(fileObj);
    try {
      return await new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error('图片解码失败'));
        img.src = url;
      });
    } finally {
      setTimeout(() => URL.revokeObjectURL(url), 8000);
    }
  }

  async function handleFile(f) {
    if (!f) return;
    if (!TYPES.includes(f.type)) return showFileError('仅支持 JPEG / PNG / WebP 格式');
    if (f.size > MAX_BYTES) return showFileError(`文件 ${fmtSize(f.size)} 超过 20MB 限制，请压缩后再上传`);
    let bmp;
    try {
      bmp = await decode(f);
    } catch {
      return showFileError('图片无法解码，请换一张或重新导出');
    }
    const width = bmp.width || bmp.naturalWidth;
    const height = bmp.height || bmp.naturalHeight;
    if (!width || !height) return showFileError('无法读取图片尺寸');
    if (width < MIN_W || height < MIN_H) {
      return showFileError(`尺寸不足：当前 ${width}×${height}，至少 ${MIN_W}×${MIN_H}`);
    }
    const ratio = width / height;
    if (Math.abs(ratio - 2) > 0.04) {
      return showFileError(`比例需为 2:1：当前 ${width}×${height}（宽高比 ${ratio.toFixed(2)}）`);
    }
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = URL.createObjectURL(f);
    file = f;
    dims = { width, height, bitmap: bmp };
    fileError.hidden = true;
    preview.hidden = false;
    previewImg.src = previewUrl;
    previewName.textContent = f.name;
    previewSize.textContent = `${width}×${height} · ${fmtSize(f.size)}`;
    previewCheck.textContent = '比例与尺寸校验通过';
    updateSubmit();
  }

  function canvasToBlob(canvas, quality) {
    return new Promise((resolve, reject) => {
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('图片压缩失败'))), 'image/jpeg', quality);
    });
  }

  async function buildUploads(srcW, srcH, bitmap) {
    const w = Math.min(srcW, 4096);
    const h = Math.round((w * srcH) / srcW);
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(bitmap, 0, 0, w, h);
    const full = await canvasToBlob(canvas, 0.92);

    const thumb = document.createElement('canvas');
    thumb.width = 640;
    thumb.height = 320;
    const tctx = thumb.getContext('2d');
    tctx.drawImage(canvas, 0, 0, w, h, 0, 0, 640, 320);
    const thumbBlob = await canvasToBlob(thumb, 0.86);
    return { full, thumb: thumbBlob };
  }

  async function submit() {
    if (submitting || !project || !file || !dims) return;
    submitting = true;
    updateSubmit();
    progress.hidden = false;
    progressText.textContent = '正在压缩全景图并生成缩略图…';
    try {
      const { full, thumb } = await buildUploads(dims.width, dims.height, dims.bitmap);
      progressText.textContent = '正在上传（原图 + 缩略图）…';
      const fd = new FormData();
      fd.append('projectId', project.id);
      fd.append('scene', sceneInput.value.trim());
      fd.append('uploader', byInput.value.trim());
      fd.append('full', full, `${project.id}.jpg`);
      fd.append('thumb', thumb, `${project.id}-thumb.jpg`);
      const res = await fetch('/api/panorama/uploads', { method: 'POST', body: fd });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `提交失败（${res.status}）`);
      showSuccess(data);
    } catch (e) {
      toast(e.message, 'err');
      progress.hidden = true;
      submitting = false;
      updateSubmit();
    }
  }

  function showSuccess(data) {
    progress.hidden = true;
    submitting = false;
    step2.hidden = true;
    selectedBox.hidden = true;
    resultsBox.innerHTML = '';
    resultBox.hidden = false;
    resultBox.innerHTML = `
      <div class="pano-up-result-card">
        <span class="pano-up-result-icon">✓</span>
        <span class="pano-eyebrow">RECEIVED</span>
        <h2>已受理，等待审核</h2>
        <p>平台将在 1–3 个工作日内完成审核，通过后自动上线到「全景看地」，无需再做任何操作。</p>
        <div class="pano-up-receipt">
          <span>受理编号</span><b>${esc(data.code)}</b>
        </div>
        <div class="pano-up-receipt-rows">
          <div><span>项目</span><b>${esc(data.projectName)}</b></div>
          <div><span>项目编号</span><b>${esc(data.xmbh || data.projectId)}</b></div>
          <div><span>当前状态</span><b>${esc(data.message || '待审核')}</b></div>
        </div>
        <div class="pano-up-result-actions">
          <a class="btn btn-gold btn-sm" href="#/panorama/${encodeURIComponent(data.projectId)}">查看项目全景页</a>
          <button type="button" class="btn btn-ghost btn-sm" id="upAgain">再上传一张</button>
        </div>
        <p class="hint">请记录受理编号，审核进度可向服务热线 028-64572723 查询。</p>
      </div>
    `;
    resultBox.querySelector('#upAgain').addEventListener('click', () => {
      resultBox.hidden = true;
      step2.hidden = false;
      project = null;
      resetFile();
      sceneInput.value = '';
      byInput.value = '';
      agree.checked = false;
      searchInput.value = '';
      runSearch('');
      updateSubmit();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  const onSearch = debounce(() => runSearch(searchInput.value.trim()), 280);
  searchInput.addEventListener('input', onSearch);
  drop.addEventListener('click', () => fileInput.click());
  drop.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      fileInput.click();
    }
  });
  fileInput.addEventListener('change', () => handleFile(fileInput.files?.[0]));
  ['dragenter', 'dragover'].forEach((t) => drop.addEventListener(t, (e) => {
    e.preventDefault();
    drop.classList.add('is-over');
  }));
  ['dragleave', 'drop'].forEach((t) => drop.addEventListener(t, (e) => {
    e.preventDefault();
    drop.classList.remove('is-over');
  }));
  drop.addEventListener('drop', (e) => {
    const f = e.dataTransfer?.files?.[0];
    if (f) handleFile(f);
  });
  $('#upRemove').addEventListener('click', resetFile);
  agree.addEventListener('change', updateSubmit);
  submitBtn.addEventListener('click', submit);

  runSearch('');
  if (query.project) {
    try {
      const r = await fetch(`/api/panorama/projects?q=${encodeURIComponent(query.project)}&limit=5`, { headers: { Accept: 'application/json' } });
      const d = await r.json();
      const hit = (d.items || []).find((x) => x.id === query.project) || (d.items || [])[0];
      if (hit) selectProject(hit);
    } catch { /* ignore */ }
  }
  updateSubmit();

  return () => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
  };
}
