import { get, post } from '../api.js';
import { esc, num, emptyBox, toast, openDrawer, dateTime } from '../ui.js';

const TYPE_HINT = {
  咨询: '政策、流程与选址咨询',
  代办: '备案、登记、材料代跑',
  评估: '资产价值与项目可行性评估',
  法律: '合同审查、权属与纠纷咨询',
  金融: '融资产品匹配与需求转办'
};

const statusClass = (s) => (s === '已完成' ? 'green' : s === '已取消' ? 'gray' : s === '待受理' ? 'gold' : '');

export function openTicketQuery(prefill = '') {
  openDrawer({
    title: '查询服务工单',
    body: `
      <div class="form-grid">
        <div class="field full"><label>工单号 *</label><input class="input mono" id="tqCode" value="${esc(prefill)}" placeholder="GD + 日期 + 序号" /></div>
        <div class="field full"><label>手机号后四位 *</label><input class="input" id="tqPhone" inputmode="numeric" maxlength="4" /></div>
      </div>
      <div id="tqResult" style="margin-top:14px"></div>`,
    foot: '<button class="btn btn-primary" id="tqGo">查询</button>',
    onMount: (root) => {
      const go = async () => {
        const code = root.querySelector('#tqCode').value.trim().toUpperCase();
        const tail = root.querySelector('#tqPhone').value.replace(/\D/g, '');
        if (!code) return toast('请填写工单号', 'err');
        if (tail.length !== 4) return toast('请填写手机号后四位', 'err');
        const box = root.querySelector('#tqResult');
        box.innerHTML = '<div class="skeleton loading-block" style="height:120px"></div>';
        try {
          const t = await get(`/assist/tickets/${encodeURIComponent(code)}`, { phone: tail }, { fresh: true });
          box.innerHTML = `
            <div class="panel"><div class="panel-body">
              <div class="flex between center gap-8"><b>${esc(t.title)}</b><span class="mc-pill ${statusClass(t.status)}">${esc(t.status)}</span></div>
              <div class="mc-kv" style="margin-top:8px">
                <span>工单号</span><b class="mono">${esc(t.code)}</b>
                <span>类型</span><b>${esc(t.type)}</b>
                <span>机构</span><b>${esc(t.orgName || '平台派单')}</b>
                <span>承办人</span><b>${esc(t.assignee || '待分配')}</b>
              </div>
              <div class="timeline" style="margin-top:12px">
                ${(t.progress || []).map((p) => `<div class="timeline-item ${p.status === '已完成' ? 'done' : ''}">
                  <b>${esc(p.status)}</b><span>${esc((p.at || '').slice(0, 16).replace('T', ' '))} · ${esc(p.actor || '')}</span>
                  <div class="mc-sub">${esc(p.note || '')}</div>
                </div>`).join('')}
              </div>
              ${t.status === '已完成' && !t.rating ? `
                <div class="hr-dashed" style="margin:12px 0"></div>
                <div class="field"><label>服务评价</label>
                  <div class="mc-share" id="rateRow">${[1, 2, 3, 4, 5].map((n) => `<button class="btn btn-quiet btn-sm" data-star="${n}">${n} 星</button>`).join('')}</div>
                  <textarea class="textarea" id="rateComment" maxlength="500" placeholder="可补充评价（选填）" style="margin-top:8px"></textarea>
                  <button class="btn btn-primary btn-sm" id="rateSubmit" style="margin-top:8px">提交评价</button>
                </div>` : ''}
              ${t.rating ? `<div class="note" style="margin-top:10px">已评价 ${t.rating} 星${t.comment ? `：${esc(t.comment)}` : ''}</div>` : ''}
            </div></div>`;
          let star = 5;
          box.querySelectorAll('[data-star]').forEach((b) => b.addEventListener('click', () => {
            star = Number(b.dataset.star);
            box.querySelectorAll('[data-star]').forEach((x) => x.classList.toggle('btn-primary', Number(x.dataset.star) <= star));
          }));
          const rateBtn = box.querySelector('#rateSubmit');
          if (rateBtn) {
            rateBtn.addEventListener('click', async () => {
              rateBtn.disabled = true;
              try {
                await post(`/assist/tickets/${encodeURIComponent(t.code)}/rate`, { phone: tail, rating: star, comment: box.querySelector('#rateComment').value.trim() });
                toast('评价已提交');
                go();
              } catch (e) {
                toast(e.message, 'err');
                rateBtn.disabled = false;
              }
            });
          }
        } catch (e) {
          box.innerHTML = `<div class="empty"><b>${esc(e.message)}</b><div>请核对工单号与手机号后四位。</div></div>`;
        }
      };
      root.querySelector('#tqGo').addEventListener('click', go);
      root.querySelector('#tqCode').addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
    }
  });
}

function openApply({ orgs = [], preset = {} } = {}) {
  openDrawer({
    title: '申请服务 / 融资转办',
    body: `
      <div class="note" style="margin-bottom:14px;line-height:1.8">提交后生成工单号，平台 1 个工作日内派单并电话联系；工单进度可凭工单号与手机号后四位查询。</div>
      <div class="form-grid">
        <div class="field"><label>服务类型 *</label><select class="input" id="apType">${Object.keys(TYPE_HINT).map((t) => `<option ${preset.type === t ? 'selected' : ''}>${t}</option>`).join('')}</select></div>
        <div class="field"><label>服务机构</label><select class="input" id="apOrg"><option value="">由平台推荐</option>${orgs.map((o) => `<option value="${esc(o.id)}" ${preset.orgId === o.id ? 'selected' : ''}>${esc(o.name)}（${esc(o.type)}）</option>`).join('')}</select></div>
        <div class="field full"><label>需求标题 *</label><input class="input" id="apTitle" maxlength="100" value="${esc(preset.title || '')}" placeholder="如：设施农用地备案代办" /></div>
        <div class="field"><label>申请人 *</label><input class="input" id="apName" maxlength="40" placeholder="姓名" /></div>
        <div class="field"><label>联系电话 *</label><input class="input" id="apPhone" inputmode="tel" maxlength="24" /></div>
        <div class="field full"><label>需求说明</label><textarea class="textarea" id="apDetail" maxlength="1000" placeholder="请描述现状、期望完成时间与已有材料">${esc(preset.detail || '')}</textarea></div>
      </div>
      <p class="form-hint mt-12" id="apHint">${esc(TYPE_HINT[preset.type || '咨询'])}</p>`,
    foot: '<button class="btn btn-primary" id="apSubmit">提交申请</button>',
    onMount: (root) => {
      root.querySelector('#apType').addEventListener('change', (e) => {
        root.querySelector('#apHint').textContent = TYPE_HINT[e.target.value] || '';
      });
      root.querySelector('#apSubmit').addEventListener('click', async () => {
        const payload = {
          type: root.querySelector('#apType').value,
          orgId: root.querySelector('#apOrg').value,
          title: root.querySelector('#apTitle').value.trim(),
          applicant: root.querySelector('#apName').value.trim(),
          phone: root.querySelector('#apPhone').value.trim(),
          detail: root.querySelector('#apDetail').value.trim(),
          sceneId: preset.sceneId || '', assetCode: preset.assetCode || '', projectId: preset.projectId || ''
        };
        if (payload.title.length < 4) return toast('请填写需求标题（不少于 4 个字）', 'err');
        if (payload.applicant.length < 2) return toast('请填写申请人姓名', 'err');
        if (!/^1[3-9]\d{9}$|^0\d{2,3}-?\d{7,8}$/.test(payload.phone)) return toast('请填写有效联系电话', 'err');
        const btn = root.querySelector('#apSubmit');
        btn.disabled = true;
        try {
          const r = await post('/assist/tickets', payload);
          const body = root.querySelector('.drawer-body');
          const foot = root.querySelector('.drawer-foot');
          body.innerHTML = `<div style="text-align:center;padding:10px 0">
            <span class="mc-pill green" style="font-size:var(--fs-sm)">提交成功</span>
            <h3 style="margin:14px 0 6px">工单号 <span class="mono">${esc(r.code)}</span></h3>
            <p class="mc-sub" style="line-height:1.9">${esc(r.message)}</p>
          </div>`;
          foot.innerHTML = '<button class="btn btn-quiet btn-sm" id="apQuery">查询进度</button><button class="btn btn-primary btn-sm" id="apDone">完成</button>';
          foot.querySelector('#apQuery').addEventListener('click', () => openTicketQuery(r.code));
          foot.querySelector('#apDone').addEventListener('click', () => {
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

export async function render(view, { query }) {
  document.title = '服务代办与轻量金融 · 成都农交所天府新区数智招商综合服务平台';
  view.innerHTML = '<div class="wrap"><div class="skeleton loading-block" style="height:260px"></div></div>';
  let data;
  try {
    data = await get('/assist/overview', {}, { fresh: true });
  } catch (e) {
    view.innerHTML = `<div class="wrap section">${emptyBox('服务大厅加载失败', e.message)}</div>`;
    return;
  }
  const preset = { type: query.type || '咨询', sceneId: query.scene || '', assetCode: query.asset || '', projectId: query.project || '' };

  const itemCards = data.items.length ? data.items.map((i) => `<article class="panel">
    <div class="panel-body">
      <div class="flex between center gap-8"><b class="mc-name">${esc(i.name)}</b><span class="mc-pill gold">${esc(i.category)}</span></div>
      <div class="mc-sub" style="margin-top:6px">${esc(i.orgName || '平台推荐机构')}${i.duration ? ` · ${esc(i.duration)}` : ''}${i.price ? ` · ${esc(i.price)}` : ''}</div>
      ${i.intro ? `<p class="mc-rich" style="margin:8px 0 0">${esc(i.intro)}</p>` : ''}
      <div class="mc-actions" style="margin-top:10px"><button class="btn btn-quiet btn-sm" data-apply="${esc(i.category)}" data-title="${esc(i.name)}" data-org="${esc(i.orgId || '')}">申请该服务</button></div>
    </div>
  </article>`).join('') : '<div class="empty">服务目录整理中</div>';

  const orgCards = data.orgs.length ? data.orgs.map((o) => `<article class="panel">
    <div class="panel-body">
      <div class="flex between center gap-8"><b class="mc-name">${esc(o.name)}</b><span class="mc-pill">${esc(o.type)}</span></div>
      ${o.intro ? `<p class="mc-rich" style="margin:8px 0 0">${esc(o.intro)}</p>` : ''}
      <div class="mc-sub" style="margin-top:8px">服务区域：${esc(o.area || '天府新区')} · 联系人：${esc(o.contact || '平台专员')}</div>
    </div>
  </article>`).join('') : '<div class="empty">暂无入驻机构</div>';

  const financeCards = data.finance.length ? data.finance.map((f) => `<article class="panel">
    <div class="panel-body">
      <div class="flex between center gap-8"><b class="mc-name">${esc(f.name)}</b><span class="mc-pill green">${esc(f.org || '合作机构')}</span></div>
      <div class="mc-facts" style="margin-top:10px;grid-template-columns:repeat(2,minmax(0,1fr))">
        <div class="mc-fact"><span>额度</span><b>${esc(f.amountRange || '—')}</b></div>
        <div class="mc-fact"><span>利率</span><b>${esc(f.rate || '—')}</b></div>
        <div class="mc-fact"><span>期限</span><b>${esc(f.term || '—')}</b></div>
        <div class="mc-fact"><span>担保方式</span><b>${esc(f.guarantee || '—')}</b></div>
      </div>
      ${f.tags?.length ? `<div class="mc-share" style="margin-top:8px">${f.tags.map((t) => `<span class="mc-pill">${esc(t)}</span>`).join('')}</div>` : ''}
      <div class="mc-actions" style="margin-top:10px"><button class="btn btn-quiet btn-sm" data-apply="金融" data-title="${esc(f.name)}融资需求">咨询融资</button></div>
    </div>
  </article>`).join('') : '<div class="empty">金融产品整理中</div>';

  view.innerHTML = `
    <div class="wrap">
      <div class="section-head" style="padding-top:20px">
        <div>
          <h2>服务代办与轻量金融</h2>
          <p>咨询、代办、评估、法律、金融五类服务一站式申请：平台派单、进度可查、完成后可评价。金融产品仅作信息展示与融资需求转办，不涉及资金监管与线上放款。</p>
        </div>
        <div class="mc-actions">
          <button class="btn btn-primary" id="apOpen">申请服务</button>
          <button class="btn btn-ghost" id="tqOpen">查询工单</button>
        </div>
      </div>

      <div class="kpi-grid mc-4" style="margin:0 0 16px">
        <div class="kpi"><div class="kpi-label">入驻机构</div><div class="kpi-value">${num(data.stats.orgs)}<small>家</small></div></div>
        <div class="kpi"><div class="kpi-label">服务事项</div><div class="kpi-value">${num(data.stats.items)}<small>项</small></div></div>
        <div class="kpi"><div class="kpi-label">金融产品</div><div class="kpi-value">${num(data.stats.finance)}<small>个</small></div></div>
        <div class="kpi"><div class="kpi-label">已完成工单</div><div class="kpi-value">${num(data.stats.completed)}<small>单</small></div><div class="kpi-foot"><span>${data.stats.avgRating ? `满意度 ${data.stats.avgRating} 星` : '暂无评价'}</span></div></div>
      </div>

      <div class="mc-tabs" id="assistTabs">
        <button class="chip active" data-sec="apply">申请与查询</button>
        <button class="chip" data-sec="items">服务目录</button>
        <button class="chip" data-sec="orgs">服务机构</button>
        <button class="chip" data-sec="finance">金融产品</button>
      </div>

      <section data-sec="apply">
        <div class="mc-split">
          <div class="panel">
            <div class="panel-head"><h3>提交服务申请</h3><span class="hint">1 个工作日内派单</span></div>
            <div class="panel-body">
              <div class="form-grid">
                <div class="field"><label>服务类型 *</label><select class="input" id="fType">${Object.keys(TYPE_HINT).map((t) => `<option ${preset.type === t ? 'selected' : ''}>${t}</option>`).join('')}</select></div>
                <div class="field"><label>服务机构</label><select class="input" id="fOrg"><option value="">由平台推荐</option>${data.orgs.map((o) => `<option value="${esc(o.id)}">${esc(o.name)}（${esc(o.type)}）</option>`).join('')}</select></div>
                <div class="field full"><label>需求标题 *</label><input class="input" id="fTitle" maxlength="100" placeholder="如：设施农用地备案代办" /></div>
                <div class="field"><label>申请人 *</label><input class="input" id="fName" maxlength="40" /></div>
                <div class="field"><label>联系电话 *</label><input class="input" id="fPhone" inputmode="tel" maxlength="24" /></div>
                <div class="field full"><label>需求说明</label><textarea class="textarea" id="fDetail" maxlength="1000" placeholder="现状、期望完成时间、已有材料"></textarea></div>
              </div>
              <p class="form-hint mt-12" id="fHint">${esc(TYPE_HINT[preset.type || '咨询'])}</p>
              <div class="mc-actions" style="margin-top:14px">
                <button class="btn btn-primary" id="fSubmit">提交申请</button>
                <button class="btn btn-quiet" id="fQuery">查询工单进度</button>
              </div>
              ${(preset.sceneId || preset.assetCode || preset.projectId) ? `<p class="mc-sub" style="margin:10px 0 0">已关联：${preset.sceneId ? `场景 ${esc(preset.sceneId)}` : ''}${preset.assetCode ? ` 资产 ${esc(preset.assetCode)}` : ''}${preset.projectId ? ` 项目 ${esc(preset.projectId)}` : ''}</p>` : ''}
            </div>
          </div>
          <div class="panel">
            <div class="panel-head"><h3>服务流程</h3></div>
            <div class="panel-body">
              <div class="timeline">
                <div class="timeline-item done"><b>提交申请</b><span>填写需求与联系方式</span></div>
                <div class="timeline-item"><b>平台派单</b><span>匹配服务机构与承办人</span></div>
                <div class="timeline-item"><b>办理中</b><span>进度与材料在线留痕</span></div>
                <div class="timeline-item"><b>完成评价</b><span>凭工单号查询并评价</span></div>
              </div>
              <p class="mc-sub" style="margin:12px 0 0">${esc(data.caliber || '')}</p>
            </div>
          </div>
        </div>
      </section>

      <section data-sec="items" hidden><div class="cards">${itemCards}</div></section>
      <section data-sec="orgs" hidden><div class="cards">${orgCards}</div></section>
      <section data-sec="finance" hidden><div class="cards">${financeCards}</div></section>
    </div>
  `;

  document.getElementById('apOpen').addEventListener('click', () => openApply({ orgs: data.orgs, preset }));
  document.getElementById('tqOpen').addEventListener('click', () => openTicketQuery(''));
  document.getElementById('fQuery').addEventListener('click', () => openTicketQuery(''));

  document.getElementById('assistTabs').addEventListener('click', (e) => {
    const b = e.target.closest('[data-sec]');
    if (!b) return;
    document.querySelectorAll('#assistTabs .chip').forEach((c) => c.classList.toggle('active', c === b));
    document.querySelectorAll('main section[data-sec]').forEach((s) => { s.hidden = s.dataset.sec !== b.dataset.sec; });
  });

  view.querySelectorAll('[data-apply]').forEach((b) => b.addEventListener('click', () => {
    openApply({
      orgs: data.orgs,
      preset: {
        type: b.dataset.apply,
        title: b.dataset.title,
        orgId: b.dataset.org || '',
        sceneId: preset.sceneId, assetCode: preset.assetCode, projectId: preset.projectId
      }
    });
  }));

  document.getElementById('fType').addEventListener('change', (e) => {
    document.getElementById('fHint').textContent = TYPE_HINT[e.target.value] || '';
  });
  document.getElementById('fSubmit').addEventListener('click', async () => {
    const payload = {
      type: document.getElementById('fType').value,
      orgId: document.getElementById('fOrg').value,
      title: document.getElementById('fTitle').value.trim(),
      applicant: document.getElementById('fName').value.trim(),
      phone: document.getElementById('fPhone').value.trim(),
      detail: document.getElementById('fDetail').value.trim(),
      sceneId: preset.sceneId, assetCode: preset.assetCode, projectId: preset.projectId
    };
    if (payload.title.length < 4) return toast('请填写需求标题（不少于 4 个字）', 'err');
    if (payload.applicant.length < 2) return toast('请填写申请人姓名', 'err');
    if (!/^1[3-9]\d{9}$|^0\d{2,3}-?\d{7,8}$/.test(payload.phone)) return toast('请填写有效联系电话', 'err');
    const btn = document.getElementById('fSubmit');
    btn.disabled = true;
    try {
      const r = await post('/assist/tickets', payload);
      toast(r.message);
      openTicketQuery(r.code);
    } catch (e) {
      toast(e.message, 'err');
    } finally {
      btn.disabled = false;
    }
  });
}
