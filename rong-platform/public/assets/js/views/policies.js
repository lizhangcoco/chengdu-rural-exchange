import { get } from '../api.js';
import { esc, num, emptyBox, industryMeta } from '../ui.js';

export async function render(view, { state, query }) {
  const industries = state.industries;
  const st = { q: query.q || '', level: '', category: '', industry: '' };

  view.innerHTML = `
    <div class="wrap">
      <div class="section-head" style="padding-top:20px">
        <div>
          <h2>政策法规</h2>
          <p>按“层级—类别—业态—区域”组织的政策法规要点库，配合资源地图实现「选区域、看产业、查政策」同页联动；条文以官方正式发布为准。</p>
        </div>
        <a class="more" href="#/map">在资源地图中查看 →</a>
      </div>

      <div class="filterbar">
        <div class="filter-line">
          <div class="filter-search">
            <input class="input" id="qInput" placeholder="搜索政策名称、发文机关、文号" value="${esc(st.q)}" />
            <button class="btn btn-primary" id="qBtn">检索</button>
          </div>
          <span class="small muted" id="qCount"></span>
        </div>
        <div class="filter-line">
          <span class="filter-label">层级</span>
          <div class="chip-row" id="qLevel"></div>
        </div>
        <div class="filter-line">
          <span class="filter-label">类别</span>
          <div class="chip-row" id="qCat"></div>
        </div>
        <div class="filter-line">
          <span class="filter-label">业态</span>
          <div class="chip-row" id="qInd">
            <button class="chip sm active" data-ind="">不限</button>
            ${industries.map((i) => `<button class="chip sm" data-ind="${esc(i.key)}">${esc(i.name)}</button>`).join('')}
          </div>
        </div>
      </div>

      <div id="qList" style="margin-top:16px"></div>
    </div>
  `;

  const listEl = document.getElementById('qList');
  let meta = { levels: [], categories: [] };

  const renderChips = () => {
    document.getElementById('qLevel').innerHTML = `<button class="chip sm ${!st.level ? 'active' : ''}" data-level="">全部</button>` +
      meta.levels.map((l) => `<button class="chip sm ${st.level === l ? 'active' : ''}" data-level="${esc(l)}">${esc(l)}</button>`).join('');
    document.getElementById('qCat').innerHTML = `<button class="chip sm ${!st.category ? 'active' : ''}" data-cat="">全部</button>` +
      meta.categories.map((c) => `<button class="chip sm ${st.category === c ? 'active' : ''}" data-cat="${esc(c)}">${esc(c)}</button>`).join('');
  };

  async function load() {
    listEl.innerHTML = '<div class="skeleton loading-block"></div>';
    const data = await get('/policies', { q: st.q, level: st.level, category: st.category, industry: st.industry });
    if (!listEl.isConnected) return;
    meta = { levels: data.levels, categories: data.categories };
    renderChips();
    document.getElementById('qCount').textContent = `共 ${num(data.total)} 条`;
    if (!data.items.length) {
      listEl.innerHTML = emptyBox('没有匹配的政策法规', '试着更换层级、类别或关键词。');
      return;
    }
    listEl.innerHTML = `
      <div style="display:flex;flex-direction:column;gap:12px">
        ${data.items
          .map(
            (p, i) => `<article class="panel">
              <div class="panel-body">
                <div class="flex between center gap-8" style="flex-wrap:wrap">
                  <div class="flex gap-8 center" style="flex-wrap:wrap">
                    <span class="badge ${p.level === '国家' ? 'badge-dealt' : p.level === '平台' ? 'badge-ghost' : 'badge-key'}">${esc(p.level)}</span>
                    <span class="badge">${esc(p.category)}</span>
                    ${p.hot ? '<span class="badge badge-danger">常用</span>' : ''}
                    ${p.effective && p.effective.includes('拟出台') ? '<span class="badge badge-open">拟出台</span>' : ''}
                  </div>
                  <button class="btn btn-quiet btn-sm" data-toggle="${i}">要点与依据</button>
                </div>
                <h3 style="font-size:var(--fs-lg);line-height:1.5;margin:10px 0 8px">${esc(p.title)}</h3>
                <p class="small" style="color:#465268;line-height:1.75">${esc(p.summary)}</p>
                <div class="row-meta" style="margin-top:10px">
                  <span>${esc(p.issuer || '—')}</span>
                  ${p.doc_no ? `<span>${esc(p.doc_no)}</span>` : ''}
                  ${p.effective ? `<span>${esc(p.effective)}</span>` : ''}
                  ${p.apply_to ? `<span>适用：${esc(p.apply_to)}</span>` : ''}
                </div>
                <div id="polBody${i}" style="display:none;margin-top:12px">
                  <div class="hr-dashed"></div>
                  ${p.points?.length ? `<ul class="admit-list" style="line-height:1.85">${p.points.map((pt) => `<li>${esc(pt)}</li>`).join('')}</ul>` : ''}
                  ${
                    p.industries?.length
                      ? `<div class="ktags mt-12">${p.industries.map((k) => `<span class="ktag" style="border-color:${industryMeta(k, industries).color};color:${industryMeta(k, industries).color}">${esc(industryMeta(k, industries).name)}</span>`).join('')}</div>`
                      : ''
                  }
                  <div class="form-hint mt-12">本条为平台整理的要点摘要，具体申报条件、补贴标准与办理流程以发文机关正式文件为准；可致电 028-64572723 获取政策解读与申报辅导。</div>
                </div>
              </div>
            </article>`
          )
          .join('')}
      </div>`;
    listEl.querySelectorAll('[data-toggle]').forEach((b) => {
      b.addEventListener('click', () => {
        const body = document.getElementById(`polBody${b.dataset.toggle}`);
        const show = body.style.display === 'none';
        body.style.display = show ? 'block' : 'none';
        b.textContent = show ? '收起' : '要点与依据';
      });
    });
  }

  document.getElementById('qBtn').addEventListener('click', () => { st.q = document.getElementById('qInput').value.trim(); load(); });
  document.getElementById('qInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') { st.q = e.target.value.trim(); load(); } });
  document.getElementById('qLevel').addEventListener('click', (e) => {
    const b = e.target.closest('[data-level]');
    if (!b) return;
    st.level = b.dataset.level;
    load();
  });
  document.getElementById('qCat').addEventListener('click', (e) => {
    const b = e.target.closest('[data-cat]');
    if (!b) return;
    st.category = b.dataset.cat;
    load();
  });
  document.getElementById('qInd').addEventListener('click', (e) => {
    const b = e.target.closest('[data-ind]');
    if (!b) return;
    st.industry = b.dataset.ind;
    document.querySelectorAll('#qInd .chip').forEach((c) => c.classList.toggle('active', c === b));
    load();
  });

  await load();
}
