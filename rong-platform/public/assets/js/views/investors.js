import { get } from '../api.js';
import { esc, num, money, emptyBox, industryMeta } from '../ui.js';

export async function render(view, { state }) {
  const industries = state.industries;
  const st = { industry: '', scale: '', q: '' };

  view.innerHTML = `
    <div class="wrap">
      <div class="section-head" style="padding-top:20px">
        <div>
          <h2>投资人库</h2>
          <p>按业态和投资规模分类，与项目库双向推送、定期更新。当前库内主体由平台成交公示中的竞得主体聚合生成，均为真实参与天府新区农村产权交易的投资人。</p>
        </div>
        <a class="more" href="#/projects">匹配项目 →</a>
      </div>

      <div class="kpi-grid" style="grid-template-columns:repeat(3,minmax(0,1fr));margin-top:0">
        <div class="kpi"><div class="kpi-label">投资主体</div><div class="kpi-value" id="ivTotal">—</div><div class="kpi-foot">按竞得主体去重统计</div></div>
        <div class="kpi"><div class="kpi-label">累计成交宗数</div><div class="kpi-value" id="ivDeals">—</div><div class="kpi-foot">含企业、合作社与集体主体</div></div>
        <div class="kpi"><div class="kpi-label">库内成交规模</div><div class="kpi-value" id="ivAmount">—</div><div class="kpi-foot">源站口径合计，仅反映量级</div></div>
      </div>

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

  async function load() {
    listEl.innerHTML = '<div class="skeleton loading-block"></div>';
    const data = await get('/investors', { industry: st.industry, scale: st.scale, q: st.q });
    if (!listEl.isConnected) return;
    document.getElementById('ivTotal').textContent = `${num(data.all)} 家`;
    document.getElementById('ivDeals').textContent = `${num(data.totalDeals)} 宗`;
    document.getElementById('ivAmount').textContent = money(data.items.reduce((a, x) => a + x.amount, 0));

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
    listEl.innerHTML = `
      <div class="muted small" style="margin-bottom:10px">共 ${num(data.total)} 个主体${data.items.length > 24 ? `，当前展示成交规模前 24 个` : ''}</div>
      <div class="cards" style="grid-template-columns:repeat(3,minmax(0,1fr))">
        ${visible
          .map(
            (v) => `<article class="panel">
              <div class="panel-body">
                <div class="flex between center gap-8">
                  <span class="badge badge-key">${esc(v.scale)}</span>
                  <span class="small muted">${num(v.deals)} 宗成交</span>
                </div>
                <h3 style="font-size:15px;margin:9px 0 8px;line-height:1.45">${esc(v.name)}</h3>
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
                <div class="hr-dashed"></div>
                <div class="flex between center">
                  <span class="small muted">成交规模 ${money(v.amount)}</span>
                  <span class="small muted">${esc(v.firstDeal)} 起</span>
                </div>
              </div>
            </article>`
          )
          .join('')}
      </div>
      <div class="note mt-16">
        <b>说明：</b>投资人库按方案“先从平台注册主体、历次参与竞价的主体渠道汇集”的要求建设，当前展示的是已在天府新区农村产权交易平台成交的竞得主体。
        如需定向对接某类投资人，可由平台按业态与投资规模匹配合适主体，联系电话 028-64572723。
      </div>`;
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
