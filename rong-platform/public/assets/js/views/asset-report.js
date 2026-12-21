import { get, post } from '../api.js';
import { esc, openDrawer, toast } from '../ui.js';

const state = {
  step: 1,
  photos: [],
  lng: null,
  lat: null,
  locText: ''
};

function readImage(file) {
  if (window.createImageBitmap) return createImageBitmap(file, { imageOrientation: 'from-image' }).catch(() => readFallback(file));
  return readFallback(file);
}
function readFallback(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('图片解码失败')); };
    img.src = url;
  });
}
const toBlob = (canvas, q) => new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('图片压缩失败'))), 'image/jpeg', q));

async function prepare(file) {
  if (!file || !/^image\//.test(file.type)) throw new Error('请选择图片文件');
  if (file.size > 20 * 1024 * 1024) throw new Error('单张照片不能超过 20MB');
  const bmp = await readImage(file);
  const w0 = bmp.width || bmp.naturalWidth;
  const h0 = bmp.height || bmp.naturalHeight;
  const max = 1600;
  const scale = Math.min(1, max / Math.max(w0, h0));
  const w = Math.max(1, Math.round(w0 * scale));
  const h = Math.max(1, Math.round(h0 * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  canvas.getContext('2d').drawImage(bmp, 0, 0, w, h);
  const blob = await toBlob(canvas, 0.84);
  if (blob.size > 5.6 * 1024 * 1024) throw new Error('压缩后仍超过 6MB，请更换照片');
  return new File([blob], 'photo.jpg', { type: 'image/jpeg' });
}

export function openReportQuery(prefill = '') {
  openDrawer({
    title: '查询资产上报进度',
    body: `
      <div class="form-grid">
        <div class="field full"><label>资产码 *</label><input class="input mono" id="rqCode" value="${esc(prefill)}" placeholder="ZC + 6 位序号" /></div>
        <div class="field full"><label>上报手机号后四位 *</label><input class="input" id="rqPhone" inputmode="numeric" maxlength="4" placeholder="提交时预留手机号后四位" /></div>
      </div>
      <div id="rqResult" style="margin-top:14px"></div>`,
    foot: '<button class="btn btn-primary" id="rqGo">查询</button>',
    onMount: (root) => {
      root.querySelector('#rqGo').addEventListener('click', async () => {
        const code = root.querySelector('#rqCode').value.trim().toUpperCase();
        const tail = root.querySelector('#rqPhone').value.replace(/\D/g, '');
        if (!code) return toast('请填写资产码', 'err');
        if (tail.length !== 4) return toast('请填写手机号后四位', 'err');
        const box = root.querySelector('#rqResult');
        box.innerHTML = '<div class="skeleton loading-block" style="height:88px"></div>';
        try {
          const r = await get(`/assets/report/${encodeURIComponent(code)}`, { phone: tail }, { fresh: true });
          box.innerHTML = `<div class="panel"><div class="panel-body">
            <div class="flex between center gap-8"><b>${esc(r.name)}</b><span class="mc-pill">${esc(r.status)}</span></div>
            <div class="mc-kv" style="margin-top:8px">
              <span>资产码</span><b class="mono">${esc(r.code)}</b>
              <span>类型</span><b>${esc(r.type)}</b>
              <span>街道</span><b>${esc(r.street || '—')}</b>
              <span>提交时间</span><b>${esc((r.createdAt || '').slice(0, 10))}</b>
            </div>
            <div class="note" style="margin-top:10px">${esc(r.note)}</div>
          </div></div>`;
        } catch (e) {
          box.innerHTML = `<div class="empty"><b>${esc(e.message)}</b><div>请核对资产码与手机号后四位。</div></div>`;
        }
      });
    }
  });
}

export async function render(view) {
  document.title = '闲置资源上报 · 成都农交所天府新区数智招商综合服务平台';
  state.step = 1;
  state.photos = [];
  state.lng = null;
  state.lat = null;
  state.locText = '';
  const meta = await get('/assets/meta');
  const types = meta.types || [];
  const streets = meta.streets || [];
  const ownerTypes = meta.ownerTypes || ['村集体', '组集体', '街道代管', '其他'];
  const idleStates = meta.idleStates || ['闲置', '部分闲置', '在用'];

  view.innerHTML = `
    <div class="wrap">
      <div class="section-head" style="padding-top:18px">
        <div>
          <h2>闲置资源上报</h2>
          <p>三步完成：定位拍照 → 权属面积与闲置状态 → 提交审核。提交后生成资产码，平台审核通过后在资产底册公开展示；联系方式仅用于核实，不公开。</p>
        </div>
        <div class="mc-actions">
          <button class="btn btn-ghost btn-sm" id="rqOpen">查询上报进度</button>
          <a class="btn btn-quiet btn-sm" href="#/assets">返回资产底册</a>
        </div>
      </div>

      <ol class="mc-steps" id="steps">
        <li class="mc-step active" data-step="1"><i>1</i><div><b>定位拍照</b><span>现场照片与位置</span></div></li>
        <li class="mc-step" data-step="2"><i>2</i><div><b>权属与现状</b><span>面积 / 闲置 / 设施</span></div></li>
        <li class="mc-step" data-step="3"><i>3</i><div><b>提交审核</b><span>联系人与确认</span></div></li>
      </ol>

      <div class="panel">
        <div class="panel-body">
          <section class="mc-pane active" data-pane="1">
            <h3 style="margin-top:0">现场照片</h3>
            <p class="mc-sub" style="margin-top:0">最多 3 张，建议拍到房屋主体、场地全貌与进出门牌；手机相册或直接拍照均可，上传前自动压缩。</p>
            <div class="mc-thumbs" id="thumbs"></div>
            <input type="file" id="photoInput" accept="image/*" capture="environment" hidden />
            <div class="hr-dashed" style="margin:18px 0"></div>
            <h3 style="margin-top:0">位置定位</h3>
            <p class="mc-sub" style="margin-top:0">在资产现场点击定位，记录经纬度便于地图落点；未开启定位也可提交，审核时由工作人员补录。</p>
            <div class="mc-loc">
              <button class="btn btn-primary" id="locBtn" type="button">获取当前位置</button>
              <span class="mc-sub" id="locText">未定位</span>
            </div>
            <div class="mc-form-actions">
              <button class="btn btn-primary" id="toStep2" type="button">下一步：权属与现状</button>
            </div>
          </section>

          <section class="mc-pane" data-pane="2">
            <div class="form-grid">
              <div class="field full"><label>资产名称 *</label><input class="input" id="fName" maxlength="80" placeholder="如：永兴街道南新村原养殖场房" /></div>
              <div class="field"><label>资产类型 *</label><select class="input" id="fType">${types.map((t) => `<option>${esc(t)}</option>`).join('')}</select></div>
              <div class="field"><label>所在街道 *</label><select class="input" id="fStreet"><option value="">请选择</option>${streets.map((s) => `<option value="${esc(s.code)}">${esc(s.name)}</option>`).join('')}</select></div>
              <div class="field"><label>村 / 社区</label><input class="input" id="fVillage" maxlength="30" /></div>
              <div class="field full"><label>坐落地址</label><input class="input" id="fAddress" maxlength="120" placeholder="组别、道路或门牌" /></div>
              <div class="field"><label>面积 *</label><input class="input" id="fArea" inputmode="decimal" placeholder="如 860" /></div>
              <div class="field"><label>面积单位</label><select class="input" id="fAreaUnit"><option>㎡</option><option>亩</option><option>平方米</option></select></div>
              <div class="field"><label>闲置状态 *</label><select class="input" id="fIdle">${idleStates.map((s) => `<option>${esc(s)}</option>`).join('')}</select></div>
              <div class="field"><label>设施类型</label><input class="input" id="fFacility" maxlength="30" placeholder="如 养殖圈舍 / 农业设施 / 商业用房" /></div>
              <div class="field"><label>权属单位 *</label><input class="input" id="fOwner" maxlength="60" placeholder="所有权人，如 南新村股份经济合作联合社" /></div>
              <div class="field"><label>权属类型</label><select class="input" id="fOwnerType">${ownerTypes.map((s) => `<option>${esc(s)}</option>`).join('')}</select></div>
            </div>
            <div class="mc-form-actions">
              <button class="btn btn-quiet" id="backStep1" type="button">上一步</button>
              <button class="btn btn-primary" id="toStep3" type="button">下一步：提交审核</button>
            </div>
          </section>

          <section class="mc-pane" data-pane="3">
            <div class="form-grid">
              <div class="field"><label>联系人 *</label><input class="input" id="fContact" maxlength="40" placeholder="姓名" /></div>
              <div class="field"><label>联系电话 *</label><input class="input" id="fPhone" inputmode="tel" maxlength="24" placeholder="手机号或座机" /></div>
              <div class="field full"><label>补充说明</label><textarea class="textarea" id="fNote" maxlength="500" placeholder="如：房屋建成年代、水电配套、权属材料情况、期望盘活方式"></textarea></div>
            </div>
            <div class="note" style="margin-top:14px;line-height:1.8">
              <b>提交前请确认：</b>资产信息真实、照片为现场拍摄；平台审核通过后公开名称、位置、面积与照片，<b>联系人姓名与电话不公开</b>，仅用于审核核实与对接服务。
            </div>
            <div id="reviewBox" class="mc-kv" style="margin-top:14px"></div>
            <div class="mc-form-actions">
              <button class="btn btn-quiet" id="backStep2" type="button">上一步</button>
              <button class="btn btn-gold" id="submitBtn" type="button">提交审核</button>
            </div>
          </section>
        </div>
      </div>
    </div>
  `;

  const steps = [...view.querySelectorAll('.mc-step')];
  const panes = [...view.querySelectorAll('.mc-pane')];
  const show = (n) => {
    state.step = n;
    steps.forEach((el) => {
      const i = Number(el.dataset.step);
      el.classList.toggle('active', i === n);
      el.classList.toggle('done', i < n);
    });
    panes.forEach((p) => p.classList.toggle('active', Number(p.dataset.pane) === n));
    if (n === 3) renderReview();
    window.scrollTo({ top: 140, behavior: 'smooth' });
  };

  const renderThumbs = () => {
    const box = view.querySelector('#thumbs');
    box.innerHTML = state.photos.map((p, i) => `
      <div class="mc-thumb"><img src="${p.url}" alt="现场照片 ${i + 1}" /><button type="button" class="mc-thumb-x" data-del="${i}" aria-label="删除第 ${i + 1} 张照片">×</button></div>
    `).join('') + (state.photos.length < 3 ? '<div class="mc-thumb-add" id="thumbAdd"><b>＋</b><span>拍照 / 上传</span></div>' : '');
    const add = box.querySelector('#thumbAdd');
    if (add) add.addEventListener('click', () => view.querySelector('#photoInput').click());
    box.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', () => {
      const i = Number(b.dataset.del);
      URL.revokeObjectURL(state.photos[i].url);
      state.photos.splice(i, 1);
      renderThumbs();
    }));
  };
  renderThumbs();

  view.querySelector('#photoInput').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (state.photos.length >= 3) return;
    try {
      const prepared = await prepare(file);
      state.photos.push({ file: prepared, url: URL.createObjectURL(prepared) });
      renderThumbs();
    } catch (err) {
      toast(err.message, 'err');
    }
  });

  view.querySelector('#locBtn').addEventListener('click', () => {
    if (!navigator.geolocation) return toast('当前浏览器不支持定位，可直接下一步', 'err');
    const btn = view.querySelector('#locBtn');
    btn.disabled = true;
    view.querySelector('#locText').textContent = '定位中…';
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        state.lng = pos.coords.longitude;
        state.lat = pos.coords.latitude;
        state.locText = `已定位 ${state.lng.toFixed(6)}, ${state.lat.toFixed(6)}（精度约 ${Math.round(pos.coords.accuracy || 0)} 米）`;
        view.querySelector('#locText').textContent = state.locText;
        btn.disabled = false;
      },
      () => {
        view.querySelector('#locText').textContent = '定位失败，可继续提交由工作人员补录';
        btn.disabled = false;
      },
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 60000 }
    );
  });

  const val = (id) => view.querySelector(id).value.trim();
  view.querySelector('#rqOpen').addEventListener('click', () => openReportQuery(''));

  view.querySelector('#toStep2').addEventListener('click', () => {
    if (!state.photos.length) return toast('请至少上传 1 张现场照片', 'err');
    show(2);
  });
  view.querySelector('#backStep1').addEventListener('click', () => show(1));

  const validate2 = () => {
    if (val('#fName').length < 4) return '请填写资产名称（不少于 4 个字）';
    if (!val('#fType')) return '请选择资产类型';
    if (!val('#fStreet')) return '请选择所在街道';
    const area = Number(val('#fArea'));
    if (!Number.isFinite(area) || area <= 0) return '请填写有效面积';
    if (!val('#fOwner')) return '请填写权属单位';
    return '';
  };
  view.querySelector('#toStep3').addEventListener('click', () => {
    const err = validate2();
    if (err) return toast(err, 'err');
    show(3);
  });
  view.querySelector('#backStep2').addEventListener('click', () => show(2));

  function renderReview() {
    const streetName = streets.find((s) => s.code === val('#fStreet'))?.name || '—';
    view.querySelector('#reviewBox').innerHTML = `
      <span>资产名称</span><b>${esc(val('#fName'))}</b>
      <span>资产类型</span><b>${esc(val('#fType'))}</b>
      <span>位置</span><b>${esc(streetName)} ${esc(val('#fVillage'))} ${esc(val('#fAddress'))}</b>
      <span>面积</span><b>${esc(val('#fArea'))} ${esc(val('#fAreaUnit'))}</b>
      <span>现状</span><b>${esc(val('#fIdle'))} · ${esc(val('#fFacility') || '设施类型待核')}</b>
      <span>权属</span><b>${esc(val('#fOwner'))}（${esc(val('#fOwnerType'))}）</b>
      <span>照片</span><b>${state.photos.length} 张</b>
      <span>定位</span><b>${state.lng ? `${state.lng.toFixed(6)}, ${state.lat.toFixed(6)}` : '未定位'}</b>`;
  }

  view.querySelector('#submitBtn').addEventListener('click', async () => {
    const contact = val('#fContact');
    const phone = val('#fPhone');
    if (contact.length < 2) return toast('请填写联系人姓名（不少于 2 个字）', 'err');
    if (!/^1[3-9]\d{9}$|^0\d{2,3}-?\d{7,8}$/.test(phone)) return toast('请填写有效的联系电话', 'err');
    const btn = view.querySelector('#submitBtn');
    btn.disabled = true;
    btn.textContent = '提交中…';
    try {
      const fd = new FormData();
      const fields = {
        name: val('#fName'), type: val('#fType'), street: val('#fStreet'), village: val('#fVillage'),
        address: val('#fAddress'), area: val('#fArea'), areaUnit: val('#fAreaUnit'),
        ownerName: val('#fOwner'), ownerType: val('#fOwnerType'), isIdle: val('#fIdle'),
        facilityType: val('#fFacility'), contact, phone, note: val('#fNote')
      };
      if (state.lng) { fields.lng = String(state.lng); fields.lat = String(state.lat); }
      Object.entries(fields).forEach(([k, v]) => fd.append(k, v));
      state.photos.forEach((p, i) => fd.append(`photo${i + 1}`, p.file, `photo${i + 1}.jpg`));
      const res = await fetch('/api/assets/report', { method: 'POST', body: fd });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `提交失败（${res.status}）`);
      receipt(view, data);
    } catch (e) {
      toast(e.message, 'err');
      btn.disabled = false;
      btn.textContent = '提交审核';
    }
  });

  function receipt(root, data) {
    root.innerHTML = `<div class="wrap"><div class="panel" style="max-width:720px;margin:24px auto">
      <div class="panel-body" style="text-align:center;padding:34px 20px">
        <span class="mc-pill green" style="font-size:var(--fs-sm)">提交成功</span>
        <h2 style="margin:14px 0 6px">资产码 <span class="mono">${esc(data.code)}</span></h2>
        <p class="mc-sub" style="line-height:1.9;margin:0">${esc(data.message)}<br>请保存资产码与手机号，审核进度可随时查询。</p>
        <div class="mc-actions" style="justify-content:center;margin-top:20px">
          <button class="btn btn-primary" id="rcQuery">查询审核进度</button>
          <a class="btn btn-quiet" href="#/assets">返回资产底册</a>
          <a class="btn btn-ghost" href="#/asset/report">再报一宗</a>
        </div>
      </div>
    </div></div>`;
    root.querySelector('#rcQuery').addEventListener('click', () => openReportQuery(data.code));
  }

  return null;
}
