import { get, post } from './api.js';
import { esc, openDrawer, toast } from './ui.js';

const SLOTS = ['上午 9:00-12:00', '下午 13:00-17:00', '时间待定'];

const todayStr = () => {
  const d = new Date(Date.now() + 8 * 3600_000);
  return d.toISOString().slice(0, 10);
};

function copyText(text) {
  if (navigator.clipboard?.writeText) {
    navigator.clipboard.writeText(text).then(() => toast('受理编号已复制'), () => toast('复制失败，请手动记录', 'err'));
  } else {
    toast(`受理编号：${text}`);
  }
}

function receiptHTML({ code, projectName, expectDate, slots }) {
  return `
    <div style="text-align:center;padding:8px 0 4px">
      <div class="badge badge-dealt" style="font-size:var(--fs-sm)">提交成功</div>
      <h3 style="margin:14px 0 6px;font-size:var(--fs-xl)">受理编号 <span class="mono" id="prCode">${esc(code)}</span></h3>
      <p class="small muted" style="line-height:1.8">${esc(projectName)}<br>期望拍摄 ${esc(expectDate)}${slots ? ` · ${esc(slots)}` : ''}</p>
    </div>
    <div class="note" style="margin-top:14px;line-height:1.8">平台将在 1 个工作日内电话与您确认拍摄时间、进场方式与拍摄范围；拍摄完成后影像接入「全景看地」并同步到项目详情页。</div>`;
}

/**
 * 全景拍摄需求（独立表单，提交到 /api/panorama-requests，不创建项目需求）
 * @param {{projectId?:string, projectName?:string, xmbh?:string, source?:string}} opts
 */
export function openPanoramaRequest(opts = {}) {
  const state = {
    projectId: opts.projectId || '',
    projectName: opts.projectName || '',
    xmbh: opts.xmbh || ''
  };

  const projectBox = () => (state.projectId
    ? `<div class="pr-picked">
         <span class="badge badge-key">已选项目</span>
         <b>${esc(state.projectName)}</b>
         <span class="mono small muted">${esc(state.xmbh || state.projectId)}</span>
         <button type="button" class="btn btn-quiet btn-sm" id="prChange">更换</button>
       </div>`
    : `<div class="pr-search">
         <input class="input" id="prQuery" placeholder="输入项目名称 / 编号 / 街道搜索" autocomplete="off" />
         <div class="pr-results" id="prResults"><span class="small muted">输入关键字后选择项目</span></div>
       </div>`);

  openDrawer({
    title: '全景拍摄需求',
    body: `
      <div class="note" style="margin-bottom:14px;line-height:1.8">
        平台提供地面 / 无人机全景拍摄，覆盖地块全貌、边界、道路接入与周边配套。提交后生成受理编号，专员 1 个工作日内电话确认。
      </div>
      <div class="form-grid">
        <div class="field full" id="prProjectField"><label>项目 *</label>${projectBox()}</div>
        <div class="field"><label>联系人 *</label><input class="input" id="prName" maxlength="40" placeholder="您的姓名或单位" value="" /></div>
        <div class="field"><label>联系电话 *</label><input class="input" id="prPhone" inputmode="tel" maxlength="20" placeholder="手机号或座机" /></div>
        <div class="field"><label>期望拍摄时间 *</label><input class="input" id="prDate" type="date" min="${todayStr()}" value="${todayStr()}" /></div>
        <div class="field"><label>时段</label><select class="input" id="prSlot">${SLOTS.map((s) => `<option value="${esc(s)}">${esc(s)}</option>`).join('')}</select></div>
        <div class="field full"><label>场景 / 备注</label><textarea class="textarea" id="prScene" maxlength="300" placeholder="如：希望在傍晚拍摄、需要覆盖院落与鱼塘、现场联系人等"></textarea></div>
      </div>
      <div class="form-hint mt-12">联系方式仅用于本次拍摄安排，不在页面公开展示。</div>`,
    foot: '<button class="btn btn-primary" id="prSubmit">提交拍摄需求</button>',
    onMount: (root) => {
      const results = root.querySelector('#prResults');

      const bindSearch = () => {
        const q = root.querySelector('#prQuery');
        if (!q) return;
        let timer = null;
        q.addEventListener('input', () => {
          clearTimeout(timer);
          const kw = q.value.trim();
          if (!kw) {
            results.innerHTML = '<span class="small muted">输入关键字后选择项目</span>';
            return;
          }
          results.innerHTML = '<span class="small muted">检索中…</span>';
          timer = setTimeout(async () => {
            try {
              const r = await get('/panorama/projects', { q: kw, limit: 8 });
              const items = r.items || [];
              results.innerHTML = items.length
                ? items.map((p) => `<button type="button" class="pr-opt" data-id="${esc(p.id)}" data-name="${esc(p.name)}" data-xmbh="${esc(p.xmbh || '')}">
                    <b>${esc(p.name)}</b><span class="small muted">${esc(p.xmbh || p.id)} · ${esc(p.street || '')}</span>
                  </button>`).join('')
                : '<span class="small muted">未找到匹配项目</span>';
              results.querySelectorAll('.pr-opt').forEach((b) => {
                b.addEventListener('click', () => {
                  state.projectId = b.dataset.id;
                  state.projectName = b.dataset.name;
                  state.xmbh = b.dataset.xmbh;
                  root.querySelector('#prProjectField').innerHTML = `<label>项目 *</label>${projectBox()}`;
                  bindChange();
                });
              });
            } catch (e) {
              results.innerHTML = `<span class="small muted">检索失败：${esc(e.message)}</span>`;
            }
          }, 260);
        });
      };

      const bindChange = () => {
        const btn = root.querySelector('#prChange');
        if (!btn) return;
        btn.addEventListener('click', () => {
          state.projectId = '';
          state.projectName = '';
          state.xmbh = '';
          root.querySelector('#prProjectField').innerHTML = `<label>项目 *</label>${projectBox()}`;
          bindSearch();
          root.querySelector('#prQuery')?.focus();
        });
      };

      if (state.projectId) bindChange();
      else bindSearch();

      root.querySelector('#prSubmit').addEventListener('click', async () => {
        const contact = root.querySelector('#prName').value.trim();
        const phone = root.querySelector('#prPhone').value.trim();
        const expectDate = root.querySelector('#prDate').value;
        const expectSlot = root.querySelector('#prSlot').value;
        const scene = root.querySelector('#prScene').value.trim();
        if (!state.projectId) return toast('请选择项目', 'err');
        if (!contact) return toast('请填写联系人', 'err');
        if (!/^1[3-9]\d{9}$|^0\d{2,3}-?\d{7,8}$/.test(phone)) return toast('请填写有效联系电话', 'err');
        if (!expectDate) return toast('请选择期望拍摄时间', 'err');
        const btn = root.querySelector('#prSubmit');
        btn.disabled = true;
        btn.textContent = '提交中…';
        try {
          const r = await post('/panorama-requests', {
            projectId: state.projectId,
            contact,
            phone,
            expectDate,
            expectSlot,
            scene,
            source: opts.source || '全景看地'
          });
          const body = root.querySelector('.drawer-body');
          const foot = root.querySelector('.drawer-foot');
          body.innerHTML = receiptHTML({ code: r.code, projectName: r.projectName || state.projectName, expectDate: r.expectDate || expectDate, slots: expectSlot });
          foot.innerHTML = `
            <button class="btn btn-quiet btn-sm" id="prCopy">复制编号</button>
            <button class="btn btn-primary btn-sm" id="prDone">完成</button>`;
          foot.querySelector('#prCopy').addEventListener('click', () => copyText(r.code));
          foot.querySelector('#prDone').addEventListener('click', () => {
            root.querySelector('.drawer-head [data-close]')?.click();
          });
        } catch (e) {
          toast(e.message, 'err');
          btn.disabled = false;
          btn.textContent = '提交拍摄需求';
        }
      });
    }
  });
}
