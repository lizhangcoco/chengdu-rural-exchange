import { get, post } from './api.js';
import { esc, openDrawer, toast, dateTime } from './ui.js';

const KEY = 'rong_inquiries_v1';
const STATUS_CLASS = { 待处理: 'badge-open', 已联系: 'badge-key', 已完成: 'badge-dealt', 已关闭: 'badge-ghost' };

function readLocal() {
  try {
    const list = JSON.parse(localStorage.getItem(KEY) || '[]');
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

function saveLocal(rec) {
  const list = readLocal().filter((x) => x.code !== rec.code);
  list.unshift(rec);
  localStorage.setItem(KEY, JSON.stringify(list.slice(0, 20)));
}

const badge = (status) =>
  `<span class="badge ${STATUS_CLASS[status] || 'badge-ghost'}">${esc(status || '待处理')}</span>`;

function copyText(text) {
  if (navigator.clipboard?.writeText) {
    navigator.clipboard.writeText(text).then(() => toast('受理编号已复制'), () => toast('复制失败，请手动记录', 'err'));
  } else {
    toast(`受理编号：${text}`);
  }
}

/** 提交成功后的回执面板 */
function showReceipt(root, { code, projectName }, onDone) {
  const body = root.querySelector('.drawer-body');
  const foot = root.querySelector('.drawer-foot');
  body.innerHTML = `
    <div style="text-align:center;padding:8px 0 4px">
      <div class="badge badge-dealt" style="font-size:var(--fs-sm)">提交成功</div>
      <h3 style="margin:14px 0 6px;font-size:var(--fs-xl)">受理编号 <span class="mono" id="rcCode">${esc(code)}</span></h3>
      <p class="small muted" style="line-height:1.8">${esc(projectName || '')}${projectName ? '<br>' : ''}平台将在 1 个工作日内电话联系您；请妥善保存编号，凭编号与手机号后四位查询处理进度。</p>
    </div>
    <div class="note" style="margin-top:14px;line-height:1.8">处理流程：待处理 → 已联系（专员电话沟通）→ 已完成。您可随时在“我的对接”中查看状态。</div>`;
  foot.innerHTML = `
    <button class="btn btn-quiet btn-sm" id="rcCopy">复制编号</button>
    <button class="btn btn-ghost btn-sm" id="rcQuery">查看处理进度</button>
    <button class="btn btn-primary btn-sm" id="rcDone">完成</button>`;
  foot.querySelector('#rcCopy').addEventListener('click', () => copyText(code));
  foot.querySelector('#rcDone').addEventListener('click', () => {
    onDone && onDone();
    const closeBtn = root.querySelector('.drawer-head [data-close]');
    if (closeBtn) closeBtn.click();
  });
  foot.querySelector('#rcQuery').addEventListener('click', () => {
    openQueryDrawer(code);
  });
}

/**
 * 联系对接表单（机会清单卡片 / 项目详情共用）
 * @param {{source:string, title?:string, projectId?:string, demandId?:number, projectName?:string, defaultMessage?:string}} opts
 */
export function openInquiry(opts = {}) {
  const { source = '机会清单', projectId, demandId, projectName, defaultMessage = '' } = opts;
  const title = projectName || opts.title || '';
  openDrawer({
    title: '联系对接',
    body: `
      <div class="note" style="margin-bottom:14px;line-height:1.8">
        ${title ? `对接对象：<b>${esc(title)}</b><br>` : ''}
        提交后生成受理编号，平台专员 1 个工作日内电话联系您；可在“我的对接”中查询处理进度。
      </div>
      <div class="form-grid">
        <div class="field"><label>联系人 / 单位 *</label><input class="input" id="qName" maxlength="40" placeholder="您的姓名或单位名称" /></div>
        <div class="field"><label>联系电话 *</label><input class="input" id="qPhone" inputmode="tel" placeholder="手机号或座机" /></div>
        <div class="field full"><label>留言</label><textarea class="textarea" id="qMsg" maxlength="800" placeholder="如：意向地块、投资规模、希望的对接方式与时间">${esc(defaultMessage)}</textarea></div>
      </div>
      <div class="form-hint mt-12">联系方式仅用于本次对接，不在页面公开展示。</div>`,
    foot: '<button class="btn btn-primary" id="qSubmit">提交对接申请</button>',
    onMount: (root, close) => {
      root.querySelector('#qSubmit').addEventListener('click', async () => {
        const name = root.querySelector('#qName').value.trim();
        const phone = root.querySelector('#qPhone').value.trim();
        const message = root.querySelector('#qMsg').value.trim();
        if (!name) return toast('请填写联系人', 'err');
        if (!/^1[3-9]\d{9}$|^0\d{2,3}-?\d{7,8}$/.test(phone)) return toast('请填写有效联系电话', 'err');
        const btn = root.querySelector('#qSubmit');
        btn.disabled = true;
        try {
          const r = await post('/inquiries', { name, phone, message, source, projectId, demandId });
          saveLocal({ code: r.code, phone, title, at: new Date().toISOString() });
          showReceipt(root, { code: r.code, projectName: title });
        } catch (e) {
          toast(e.message, 'err');
        } finally {
          btn.disabled = false;
        }
      });
    }
  });
}

/** 凭受理编号 + 手机号后四位查询 */
export function openQueryDrawer(prefillCode = '') {
  openDrawer({
    title: '查询对接进度',
    body: `
      <div class="form-grid">
        <div class="field full"><label>受理编号 *</label><input class="input mono" id="sCode" value="${esc(prefillCode)}" placeholder="DJ + 受理日期 + 4 位序号" /></div>
        <div class="field full"><label>手机号后四位 *</label><input class="input" id="sPhone" inputmode="numeric" maxlength="4" placeholder="提交时预留手机号后四位" /></div>
      </div>
      <div id="sResult" style="margin-top:14px"></div>`,
    foot: '<button class="btn btn-primary" id="sGo">查询</button>',
    onMount: (root) => {
      root.querySelector('#sGo').addEventListener('click', async () => {
        const code = root.querySelector('#sCode').value.trim().toUpperCase();
        const tail = root.querySelector('#sPhone').value.replace(/\D/g, '');
        const box = root.querySelector('#sResult');
        if (!code) return toast('请填写受理编号', 'err');
        if (tail.length !== 4) return toast('请填写手机号后四位', 'err');
        box.innerHTML = '<div class="skeleton loading-block" style="height:88px"></div>';
        try {
          const r = await get(`/inquiries/${encodeURIComponent(code)}`, { phone: tail }, { fresh: true });
          const it = r.item;
          box.innerHTML = `
            <div class="panel"><div class="panel-body">
              <div class="flex between center gap-8">
                <b>${esc(it.projectName || '对接申请')}</b>${badge(it.status)}
              </div>
              <div class="row-meta" style="margin-top:8px">
                <span class="mono">${esc(it.code)}</span><span>${esc(it.phone)}</span><span>提交 ${esc(dateTime(it.createdAt))}</span>
              </div>
              ${it.message ? `<p class="small" style="margin-top:10px;color:#465268;line-height:1.75">留言：${esc(it.message)}</p>` : ''}
              ${it.adminNote ? `<div class="note" style="margin-top:10px">平台处理说明：${esc(it.adminNote)}</div>` : ''}
              <div class="small muted" style="margin-top:10px">最近更新 ${esc(dateTime(it.updatedAt))}</div>
            </div></div>`;
        } catch (e) {
          box.innerHTML = `<div class="empty"><b>${esc(e.message)}</b><div>请核对受理编号与手机号后四位。</div></div>`;
        }
      });
    }
  });
}

/** 我的对接记录（本地保存的受理编号 + 实时状态） */
export function openMyInquiries() {
  const list = readLocal();
  openDrawer({
    title: '我的对接',
    body: `
      <div id="myList">
        ${list.length
          ? list
              .map(
                (x) => `<div class="panel" style="margin-bottom:10px"><div class="panel-body">
                  <div class="flex between center gap-8">
                    <b style="font-size:var(--fs-base)">${esc(x.title || '对接申请')}</b>
                    <span class="mono small">${esc(x.code)}</span>
                  </div>
                  <div class="flex between center mt-12">
                    <span class="small muted">提交于 ${esc(dateTime(x.at))}</span>
                    <button class="btn btn-ghost btn-sm" data-code="${esc(x.code)}">查询状态</button>
                  </div>
                </div></div>`
              )
              .join('')
          : '<div class="empty"><b>暂无提交记录</b><div>在本机提交对接申请后，受理编号会自动保存在这里。</div></div>'}
      </div>
      <div class="hr-dashed" style="margin:16px 0"></div>
      <button class="btn btn-quiet btn-sm w100" id="manualQuery">用受理编号查询其它记录</button>`,
    onMount: (root) => {
      root.querySelectorAll('[data-code]').forEach((b) => {
        b.addEventListener('click', () => openQueryDrawer(b.dataset.code));
      });
      root.querySelector('#manualQuery').addEventListener('click', () => openQueryDrawer(''));
    }
  });
}
