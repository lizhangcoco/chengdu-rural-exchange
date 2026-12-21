import { get, post } from '../api.js';
import { esc, num, emptyBox, toast, openDrawer } from '../ui.js';

function dateText(s) {
  const str = String(s || '').trim();
  if (!str) return '—';
  const d = new Date(str.replace(' ', 'T'));
  if (Number.isNaN(d.getTime())) return str;
  return new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit'
  }).format(d);
}

function openSignup(rs) {
  openDrawer({
    title: '活动报名',
    body: `
      <div class="note" style="margin-bottom:14px;line-height:1.8">
        活动：<b>${esc(rs.title)}</b><br>
        ${esc(dateText(rs.startAt))} · ${esc(rs.place || '线上活动')}<br>
        报名审核通过后，会务组将通过电话或短信通知参会方式。
      </div>
      <div class="form-grid">
        <div class="field"><label>姓名 *</label><input class="input" id="suName" maxlength="40" placeholder="参会人姓名" /></div>
        <div class="field"><label>联系电话 *</label><input class="input" id="suPhone" inputmode="tel" maxlength="24" placeholder="手机号" /></div>
        <div class="field"><label>单位 / 机构</label><input class="input" id="suOrg" maxlength="80" /></div>
        <div class="field"><label>参会人数</label><input class="input" id="suPeople" inputmode="numeric" value="1" maxlength="2" /></div>
        <div class="field full"><label>关注方向 / 备注</label><textarea class="textarea" id="suRemark" maxlength="300" placeholder="如：关注设施农业场景、希望现场洽谈"></textarea></div>
      </div>`,
    foot: '<button class="btn btn-primary" id="suSubmit">提交报名</button>',
    onMount: (root) => {
      root.querySelector('#suSubmit').addEventListener('click', async () => {
        const name = root.querySelector('#suName').value.trim();
        const phone = root.querySelector('#suPhone').value.trim();
        const org = root.querySelector('#suOrg').value.trim();
        const people = Number(root.querySelector('#suPeople').value) || 1;
        const remark = root.querySelector('#suRemark').value.trim();
        if (name.length < 2) return toast('请填写参会人姓名', 'err');
        if (!/^1[3-9]\d{9}$|^0\d{2,3}-?\d{7,8}$/.test(phone)) return toast('请填写有效联系电话', 'err');
        const btn = root.querySelector('#suSubmit');
        btn.disabled = true;
        try {
          const r = await post(`/roadshows/${encodeURIComponent(rs.id)}/signup`, { name, phone, org, people, remark });
          const body = root.querySelector('.drawer-body');
          const foot = root.querySelector('.drawer-foot');
          body.innerHTML = `<div style="text-align:center;padding:10px 0">
            <span class="mc-pill green" style="font-size:var(--fs-sm)">报名成功</span>
            <h3 style="margin:14px 0 6px">报名编号 <span class="mono">${esc(r.code)}</span></h3>
            <p class="mc-sub" style="line-height:1.9">${esc(r.message)}</p>
          </div>`;
          foot.innerHTML = '<button class="btn btn-primary btn-sm" id="suDone">完成</button>';
          foot.querySelector('#suDone').addEventListener('click', () => {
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

export async function render(view, { params }) {
  let rs;
  try {
    rs = await get(`/roadshows/${encodeURIComponent(params.id)}`, {}, { fresh: true });
  } catch (e) {
    view.innerHTML = `<div class="wrap section">${emptyBox('活动不存在或未公开', e.message)}</div>`;
    return;
  }
  document.title = `${rs.title} · 路演活动 · 成都农交所天府新区数智招商综合服务平台`;
  const shareUrl = `${location.origin}${location.pathname}#/roadshow/${rs.id}`;

  view.innerHTML = `
    <div class="wrap" style="padding-top:18px">
      <div class="section-head" style="align-items:flex-start">
        <div style="min-width:0">
          <div class="mc-share" style="margin-bottom:8px">
            <span class="mc-pill ${rs.status === '报名中' ? 'green' : 'gray'}">${esc(rs.status)}</span>
            <span class="mc-pill gold">${esc(rs.type)}</span>
            <span class="mc-pill">活动码 ${esc(rs.code)}</span>
          </div>
          <h2 class="mc-name" style="margin:0">${esc(rs.title)}</h2>
          <p>${esc(dateText(rs.startAt))}${rs.endAt ? ` — ${esc(dateText(rs.endAt))}` : ''} · ${esc(rs.place || '线上活动')}</p>
        </div>
        <div class="mc-actions">
          ${rs.canSignup ? '<button class="btn btn-gold" id="rsSignup">立即报名</button>' : ''}
          <button class="btn btn-ghost" id="rsShare">转发活动</button>
        </div>
      </div>

      <div class="mc-facts" style="margin-bottom:16px">
        <div class="mc-fact"><span>活动时间</span><b>${esc(dateText(rs.startAt))}</b></div>
        <div class="mc-fact"><span>活动形式</span><b>${esc(rs.place || '线上')}${rs.onlineUrl ? ' · 线上同步' : ''}</b></div>
        <div class="mc-fact"><span>已报名</span><b>${num(rs.signupCount)} 人</b></div>
        <div class="mc-fact"><span>关联场景</span><b>${num(rs.scenes?.length || 0)} 个</b></div>
      </div>

      <div class="mc-split">
        <div>
          <div class="panel">
            <div class="panel-head"><h3>活动议程</h3><span class="hint">以现场安排为准</span></div>
            <div class="panel-body"><div class="mc-rich">${esc(rs.agenda || '议程整理中，报名后将收到最新安排。')}</div></div>
          </div>

          ${rs.scenes?.length ? `
          <div class="panel" style="margin-top:16px">
            <div class="panel-head"><h3>关联招商场景</h3><span class="hint">路演发布 / 现场踏勘</span></div>
            <div class="panel-body">
              <div class="cards" style="grid-template-columns:repeat(auto-fill,minmax(220px,1fr))">
                ${rs.scenes.map((s) => s.unpublished
                  ? `<div class="panel"><div class="panel-body"><b class="mc-name">${esc(s.name)}</b><div class="mc-sub" style="margin-top:4px">场景整理中</div></div></div>`
                  : `<a class="panel" href="#/scene/${encodeURIComponent(s.id)}" style="text-decoration:none"><div class="panel-body">
                      <div class="flex between center gap-8"><b class="mc-name">${esc(s.name)}</b><span class="mc-pill">${esc(s.type)}</span></div>
                      <div class="mc-sub" style="margin-top:4px">${s.area ? `${num(s.area, 1)} ${esc(s.areaUnit)}` : ''}</div>
                    </div></a>`).join('')}
              </div>
            </div>
          </div>` : ''}

          ${(rs.materialUrl || rs.replayUrl) ? `
          <div class="panel" style="margin-top:16px">
            <div class="panel-head"><h3>活动资料与回放</h3></div>
            <div class="panel-body mc-actions">
              ${rs.materialUrl ? `<a class="btn btn-primary" href="${esc(rs.materialUrl)}" target="_blank" rel="noopener">下载路演资料</a>` : ''}
              ${rs.replayUrl ? `<a class="btn btn-ghost" href="${esc(rs.replayUrl)}" target="_blank" rel="noopener">观看回放</a>` : ''}
            </div>
          </div>` : ''}
        </div>

        <aside>
          <div class="panel">
            <div class="panel-head"><h3>参与方式</h3></div>
            <div class="panel-body" style="display:flex;flex-direction:column;gap:10px">
              <div class="mc-kv">
                <span>活动形式</span><b>${esc(rs.place || '线上')}</b>
                ${rs.onlineUrl ? `<span>线上入口</span><b><a href="${esc(rs.onlineUrl)}" target="_blank" rel="noopener">进入线上会场</a></b>` : ''}
                <span>报名状态</span><b>${esc(rs.status)}</b>
              </div>
              ${rs.canSignup ? '<button class="btn btn-gold w100" id="rsSignup2">立即报名</button>' : '<p class="mc-sub" style="margin:0">本场活动报名已结束，可观看回放或联系平台专员。</p>'}
              <a class="btn btn-quiet w100" href="#/assist">需要代办 / 金融支持</a>
            </div>
          </div>

          <div class="panel" style="margin-top:16px">
            <div class="panel-head"><h3>分享</h3></div>
            <div class="panel-body">
              <div class="mc-share">
                <input class="input" id="rsShareInput" readonly value="${esc(shareUrl)}" />
                <button class="btn btn-quiet btn-sm" id="rsCopy">复制</button>
              </div>
              <p class="mc-sub" style="margin:10px 0 0">${esc(rs.caliber || '')}</p>
            </div>
          </div>
        </aside>
      </div>
    </div>
  `;

  const bind = (id) => document.getElementById(id)?.addEventListener('click', () => openSignup(rs));
  bind('rsSignup');
  bind('rsSignup2');
  const doShare = async () => {
    if (navigator.share) {
      try { await navigator.share({ title: rs.title, text: `${rs.title} · ${rs.type}`, url: shareUrl }); return; } catch { /* ignore */ }
    }
    try {
      await navigator.clipboard.writeText(shareUrl);
      toast('链接已复制');
    } catch {
      document.getElementById('rsShareInput').select();
    }
  };
  document.getElementById('rsShare').addEventListener('click', doShare);
  document.getElementById('rsCopy').addEventListener('click', doShare);
}
