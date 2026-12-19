import { get } from '../api.js';
import { esc, num, money, emptyBox, industryMeta, openDrawer, dateTime, kpiCard, caliberBox } from '../ui.js';

export async function render(view, { state }) {
  const industries = state.industries;
  const st = { industry: '', scale: '', q: '' };

  view.innerHTML = `
    <div class="wrap">
      <div class="section-head" style="padding-top:20px">
        <div>
          <h2>投资主体</h2>
          <p>库内主体全部由新平台成交公告的受让方（竞得方）聚合生成，随每 30 分钟同步更新，不含手工录入；点击主体可查看对应成交项目与公告原文。</p>
        </div>
        <a class="more" href="#/projects">匹配项目 →</a>
      </div>

      <div class="note" style="margin-bottom:14px;line-height:1.8">
        <b>数据说明：</b>主体名称、成交宗数与金额均来自成交公告字段与项目库聚合，不虚构主体；数据更新 <b id="ivSync">—</b>。
      </div>

      <div class="kpi-grid cols-3" id="ivKpis" style="margin-top:0"></div>
      <div id="ivCaliber"></div>

      <div class="filterbar" style="margin-top:16px">
        <div class="filter-line">
          <div class="filter-search">
            <input class="input" id="ivSearch" placeholder="搜索投资主体名称或所在街道" />
          </div>
        </div>
        <div class="filter-line">
          <span class="filter-label">业态</span>
          <div class="chip-row" id="ivInd">
            <button class="chip sm active" data-ind="">全部</button>
            ${industries.map((i) => `<button class="chip sm" data-ind="${esc(i.key)}">${esc(i.name)}</button>`).join('')}
          </div>
        </div>
        <div class="filter-line">
          <span class="filter-label">投资规模</span>
          <div class="chip-row" id="ivScale"><button class="chip sm active" data-scale="">不限</button></div>
        </div>
      </div>

      <div id="ivList" style="margin-top:16px"></div>
    </div>
  `;

  const listEl = document.getElementById('ivList');

  function showDeals(v) {
    const rows = v.dealList || [];
    openDrawer({
      title: `${v.name} · 成交项目`,
      body: `
        <div class="note" style="margin-bottom:12px;line-height:1.8">主体类型：${esc(v.type)} · 成交 ${num(v.deals)} 宗 · 成交金额合计 ${money(v.amount)}（含租金年化与作价入股，口径不一，仅反映量级）。以下记录均来自新平台成交公告，可打开项目详情或公告原文核对。</div>
        ${rows.length
          ? `<div class="list-rows">${rows
              .map(
                (d) => `<div class="row-wrap">
                  <a class="row-item" data-close href="#/project/${esc(d.projectId)}" style="padding:8px">
                    <div class="row-main">
                      <span class="row-title" style="font-size:var(--fs-sm)">${esc(d.xmname)}</span>
                      <div class="row-meta"><span class="mono">${esc(d.xmbh || d.projectId || '')}</span><span>${esc(d.dealAt || '—')}</span><span>成交 ${money(d.amount)}</span></div>
                      <div class="row-meta"><span>转让方 ${esc(d.owner || '—')}</span></div>
                    </div>
                  </a>
                  ${d.sourceUrl ? `<a class="row-ext" href="${esc(d.sourceUrl)}" target="_blank" rel="noopener noreferrer">公告原文</a>` : ''}
                </div>`
              )
              .join('')}</div>`
          : '<div class="empty"><b>暂无成交明细</b><div>该主体成交记录尚未同步。</div></div>'}
      `
    });
  }

  async function load() {
    listEl.innerHTML = '<div class="skeleton loading-block"></div>';
    const data = await get('/investors', { industry: st.industry, scale: st.scale, q: st.q });
    if (!listEl.isConnected) return;
    const cal = data.caliber || {};
    document.getElementById('ivKpis').innerHTML = [
      { label: '投资主体', value: num(data.all), unit: '家', foot: '按成交公告受让方去重', tip: cal.investors },
      { label: '成交记录', value: num(data.totalDeals), unit: '宗', foot: `关联项目 ${num(data.dealProjects)} 宗`, tip: cal.dealTotal },
      { label: '受让方覆盖', value: esc(data.winnerCoverage || '—'), unit: '', foot: '已解析受让方 / 成交记录', tip: cal.investors }
    ].map(kpiCard).join('');
    document.getElementById('ivCaliber').innerHTML = caliberBox([
      { name: '投资主体', text: cal.investors },
      { name: '成交记录', text: cal.dealTotal },
      { name: '数据完整度（不作 KPI）', text: `年化租金成交额 ${money(data.rentAmount)}（仅“元/年、元/亩/年”口径）；作价入股总额 ${money(data.equityAmount)}（仅“元（作价入股总额）”口径），二者不可相加。` }
    ], '指标口径');
    const syncEl = document.getElementById('ivSync');
    if (syncEl) syncEl.textContent = dateTime(data.updatedAt);

    const scaleBox = document.getElementById('ivScale');
    if (scaleBox.children.length <= 1) {
      scaleBox.innerHTML = `<button class="chip sm active" data-scale="">不限</button>` +
        data.scales.map((s) => `<button class="chip sm" data-scale="${esc(s)}">${esc(s)}</button>`).join('');
    }

    document.querySelectorAll('#ivScale .chip').forEach((c) => c.classList.toggle('active', (c.dataset.scale || '') === st.scale));

    if (!data.items.length) {
      listEl.innerHTML = emptyBox('暂无匹配的投资主体', '换个业态或规模条件试试。');
      return;
    }
    const visible = data.items.slice(0, 24);
    const byName = new Map(data.items.map((x) => [x.name, x]));
    listEl.innerHTML = `
      <div class="muted small" style="margin-bottom:10px">共 ${num(data.total)} 个主体${data.items.length > 24 ? `，当前展示成交金额合计前 24 个` : ''}</div>
      <div class="cards" style="grid-template-columns:repeat(auto-fill,minmax(300px,1fr))">
        ${visible
          .map(
            (v) => `<article class="panel">
              <div class="panel-body">
                <div class="flex between center gap-8">
                  <div class="flex gap-8">
                    <span class="badge badge-key">${esc(v.scale)}</span>
                    <span class="badge badge-ghost">${esc(v.type)}</span>
                  </div>
                  <span class="small muted">${num(v.deals)} 宗成交</span>
                </div>
                <h3 style="font-size:var(--fs-base);margin:9px 0 8px;line-height:1.45">${esc(v.name)}</h3>
                <div class="ktags">${v.industries
                  .filter(Boolean)
                  .map((k) => {
                    const m = industryMeta(k, industries);
                    return `<span class="ktag" style="border-color:${m.color}55;color:${m.color}">${esc(m.name)}</span>`;
                  })
                  .join('')}</div>
                <div class="row-meta" style="margin-top:10px">
                  <span>${esc(v.streets.join('、') || '—')}</span>
                </div>
                <div class="small muted" style="margin-top:6px">转让方：${esc(v.owners.slice(0, 2).join('、') || '—')}${v.owners.length > 2 ? ' 等' : ''}</div>
                <div class="hr-dashed"></div>
                <div class="flex between center">
                  <span class="small muted">成交金额合计 ${money(v.amount)}</span>
                  <button class="btn btn-ghost btn-sm" data-inv="${esc(v.name)}">成交项目</button>
                </div>
              </div>
            </article>`
          )
          .join('')}
      </div>
      <div class="note mt-16">
        <b>说明：</b>投资主体库由新平台成交公告的受让方（竞得方）聚合而成，随项目库同步更新；每条记录均可追溯到对应成交项目与公告原文，平台不虚构主体。
        如需按业态与投资规模定向匹配投资人，可通过“发布对接需求”提交意向，由平台匹配。
      </div>`;

    listEl.querySelectorAll('[data-inv]').forEach((b) => {
      b.addEventListener('click', () => {
        const v = byName.get(b.dataset.inv);
        if (v) showDeals(v);
      });
    });
  }

  document.getElementById('ivInd').addEventListener('click', (e) => {
    const b = e.target.closest('[data-ind]');
    if (!b) return;
    st.industry = b.dataset.ind;
    document.querySelectorAll('#ivInd .chip').forEach((c) => c.classList.toggle('active', c === b));
    load();
  });
  document.getElementById('ivScale').addEventListener('click', (e) => {
    const b = e.target.closest('[data-scale]');
    if (!b) return;
    st.scale = b.dataset.scale;
    document.querySelectorAll('#ivScale .chip').forEach((c) => c.classList.toggle('active', c === b));
    load();
  });
  let t;
  document.getElementById('ivSearch').addEventListener('input', (e) => {
    clearTimeout(t);
    t = setTimeout(() => { st.q = e.target.value.trim(); load(); }, 320);
  });

  await load();
}
