import { get, post } from '../api.js';
import { esc, num, openDrawer, toast, emptyBox, industryMeta, date, caliberBox } from '../ui.js';
import { openInquiry, openMyInquiries } from '../inquiry.js';

export async function render(view, { state, query }) {
  const industries = state.industries;
  const st = { q: query.q || '', type: '', industry: '' };

  view.innerHTML = `
    <div class="wrap">
      <div class="section-head" style="padding-top:20px">
        <div>
          <h2>机会清单</h2>
          <p>村集体、投资主体与运营方均可在此发布机会与需求。平台 1 个工作日内电话核验，并安排专员跟办看地、洽谈与签约。</p>
        </div>
        <div class="flex gap-8">
          <button class="btn btn-ghost" id="myInquiry">我的对接</button>
          <button class="btn btn-primary" id="postDemand">我要发布需求</button>
        </div>
      </div>

      <div class="note" style="margin-bottom:14px;line-height:1.8">
        <b>数据说明：</b>本页仅展示平台审核发布的对接机会。来源分为“源站公告”（附公告原文链接）、“人工录入”与“平台征集”（非源站公告，已在条目上标注）。
        如需查看可溯源的挂牌项目，请前往 <a href="#/projects" style="color:#0b3382">交易项目库</a>；点击“联系对接”提交后生成受理编号，可在“我的对接”中查询进度。
      </div>

      <div class="filterbar">
        <div class="filter-line">
          <div class="filter-search">
            <input class="input" id="dSearch" placeholder="搜索机会或需求标题与内容" value="${esc(st.q)}" />
          </div>
          <div class="chip-row" id="dType">
            <button class="chip sm active" data-type="">全部类型</button>
            <button class="chip sm" data-type="求租">求租</button>
            <button class="chip sm" data-type="招商">招商</button>
            <button class="chip sm" data-type="合作">合作</button>
            <button class="chip sm" data-type="预约看地">预约看地</button>
          </div>
        </div>
        <div class="filter-line">
          <span class="filter-label">业态</span>
          <div class="chip-row" id="dInd">
            <button class="chip sm active" data-ind="">全部</button>
            ${industries.map((i) => `<button class="chip sm" data-ind="${esc(i.key)}">${esc(i.name)}</button>`).join('')}
          </div>
        </div>
      </div>

      <div id="dList" style="margin-top:16px"></div>
    </div>
  `;

  const list = document.getElementById('dList');

  async function load() {
    list.innerHTML = '<div class="skeleton loading-block"></div>';
    const data = await get('/demands', { q: st.q, type: st.type, industry: st.industry }, { fresh: true });
    if (!data.items.length) {
      list.innerHTML = emptyBox('暂无匹配的机会或需求', '换个业态或类型看看，也可以直接发布您的需求。');
      return;
    }
    list.innerHTML = `
      <div class="muted small" style="margin-bottom:10px">共 ${num(data.total)} 条机会与需求 · 已发布 ${num(data.stats ? data.stats.published : data.total)} 条（平台征集 ${num(data.stats ? data.stats.collected : 0)} · 源站公告 ${num(data.stats ? data.stats.official : 0)} · 人工录入 ${num(data.stats ? data.stats.manual : 0)}）</div>
      ${caliberBox([{ name: '机会清单', text: data.caliber }], '统计口径')}
      <div class="cards">
        ${data.items
          .map((d) => {
            const ind = industries.find((i) => i.name === d.industry);
            return `<article class="panel">
              <div class="panel-body">
                <div class="flex between center gap-8">
                  <div class="flex gap-8 center" style="flex-wrap:wrap">
                    <span class="badge ${d.type === '招商' ? 'badge-key' : 'badge-open'}">${esc(d.type || '需求')}</span>
                    ${ind ? `<span class="badge" style="background:${ind.color}1a;color:${ind.color}">${esc(ind.name)}</span>` : ''}
                    ${d.source_type === '源站公告'
                      ? '<span class="badge badge-dealt">源站公告</span>'
                      : `<span class="badge badge-ghost" title="非源站公告，来源见条目说明">${esc(d.source_type || '平台征集')}·非源站公告</span>`}
                    ${d.status === '待审核' ? '<span class="badge badge-ghost">待审核</span>' : ''}
                  </div>
                  <span class="small muted" style="white-space:nowrap">${esc(date(d.created_at))}</span>
                </div>
                <h3 style="font-size:var(--fs-lg);line-height:1.5;margin:10px 0 8px">${esc(d.title)}</h3>
                <p class="small" style="color:#465268;line-height:1.75;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden">${esc(d.detail)}</p>
                <div class="row-meta" style="margin-top:10px">
                  <span>${esc([d.street, d.village].filter(Boolean).join(' · ') || '全域')}</span>
                  ${d.area_need ? `<span>面积 ${esc(d.area_need)}</span>` : ''}
                  ${d.budget ? `<span>价格 ${esc(d.budget)}</span>` : ''}
                  ${d.term ? `<span>期限 ${esc(d.term)}</span>` : ''}
                </div>
                ${d.address ? `<div class="small muted" style="margin-top:6px">坐落：${esc(d.address)}</div>` : ''}
                <div class="hr-dashed"></div>
                <button class="btn btn-ghost btn-sm w100" data-inquiry="${d.id}" data-title="${esc(d.title)}">联系对接</button>
                ${d.source_url ? `<div style="margin-top:8px"><a class="small" href="${esc(d.source_url)}" target="_blank" rel="noopener noreferrer" style="color:#0b3382">查看来源 →</a></div>` : ''}
                ${d.source_note ? `<div class="small muted" style="margin-top:8px;line-height:1.7">${esc(d.source_note)}</div>` : ''}
              </div>
            </article>`;
          })
          .join('')}
      </div>`;
    list.querySelectorAll('[data-inquiry]').forEach((b) => {
      b.addEventListener('click', () => {
        openInquiry({
          source: '机会清单',
          title: b.dataset.title,
          demandId: Number(b.dataset.inquiry),
          projectName: b.dataset.title,
          defaultMessage: `我对「${b.dataset.title}」感兴趣，希望进一步了解对接条件。`
        });
      });
    });
  }

  const openForm = () => {
    openDrawer({
      title: '发布需求',
      body: `
        <div class="note" style="margin-bottom:14px">平台核验联系方式后上架；涉及具体地块的需求，专员会协助匹配交易项目库中的可对接项目。</div>
        <div class="form-grid">
          <div class="field full"><label>需求标题 *</label><input class="input" id="fTitle" placeholder="如：寻求 500 亩连片农用地种植合作" maxlength="60" /></div>
          <div class="field"><label>需求类型</label>
            <select class="select" id="fType">
              <option>求租</option><option>招商</option><option>合作</option><option>预约看地</option>
            </select>
          </div>
          <div class="field"><label>意向业态</label>
            <select class="select" id="fInd">
              <option value="">不限</option>
              ${industries.map((i) => `<option value="${esc(i.name)}">${esc(i.name)}</option>`).join('')}
            </select>
          </div>
          <div class="field"><label>意向街道</label>
            <select class="select" id="fStreet">
              <option value="">不限</option>
              ${['华阳街道', '万安街道', '正兴街道', '兴隆街道', '煎茶街道', '新兴街道', '永兴街道', '籍田街道', '太平街道']
                .map((s) => `<option ${query.street === s ? 'selected' : ''}>${s}</option>`)
                .join('')}
            </select>
          </div>
          <div class="field"><label>意向规模</label><input class="input" id="fArea" placeholder="如 300—800 亩 / 2000 ㎡" /></div>
          <div class="field"><label>预算或租金预期</label><input class="input" id="fBudget" placeholder="如 年租金 20—40 万元" /></div>
          <div class="field"><label>联系人 *</label><input class="input" id="fContact" placeholder="姓名或单位" /></div>
          <div class="field"><label>联系电话 *</label><input class="input" id="fPhone" placeholder="手机号或座机" /></div>
          <div class="field full"><label>需求说明</label><textarea class="textarea" id="fDetail" placeholder="说明用途、时间要求、配套条件等，便于平台精准匹配"></textarea></div>
        </div>
        <div class="form-hint mt-12">联系电话仅用于平台核验与内部对接，不会在机会清单前台展示。</div>`,
      foot: '<button class="btn btn-primary" id="fSubmit">提交需求</button>',
      onMount: (root, close) => {
        root.querySelector('#fSubmit').addEventListener('click', async () => {
          const val = (id) => root.querySelector(`#${id}`).value.trim();
          const title = val('fTitle');
          if (title.length < 6) return toast('需求标题至少 6 个字', 'err');
          if (!val('fContact')) return toast('请填写联系人', 'err');
          if (!/^1[3-9]\d{9}$|^0\d{2,3}-?\d{7,8}$/.test(val('fPhone'))) return toast('请填写有效联系电话', 'err');
          try {
            const r = await post('/demands', {
              title, type: val('fType'), industry: val('fInd'), street: val('fStreet'),
              areaNeed: val('fArea'), budget: val('fBudget'), contact: val('fContact'),
              phone: val('fPhone'), detail: val('fDetail')
            });
            toast(r.message || '已提交');
            close();
            load();
          } catch (e) {
            toast(e.message, 'err');
          }
        });
      }
    });
  };

  document.getElementById('postDemand').addEventListener('click', openForm);
  document.getElementById('myInquiry').addEventListener('click', openMyInquiries);

  /* 页头/首页“发布需求”链接：已在本页时 hash 不变不会触发路由，改为直接打开（复用同一弹窗） */
  const onDocClick = (e) => {
    const a = e.target.closest('a[href="#/demands?post=1"]');
    if (!a) return;
    e.preventDefault();
    openForm();
  };
  document.addEventListener('click', onDocClick);
  document.getElementById('dSearch').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { st.q = e.target.value.trim(); load(); }
  });
  document.getElementById('dType').addEventListener('click', (e) => {
    const b = e.target.closest('[data-type]');
    if (!b) return;
    st.type = b.dataset.type;
    document.querySelectorAll('#dType .chip').forEach((c) => c.classList.toggle('active', c === b));
    load();
  });
  document.getElementById('dInd').addEventListener('click', (e) => {
    const b = e.target.closest('[data-ind]');
    if (!b) return;
    st.industry = b.dataset.ind;
    document.querySelectorAll('#dInd .chip').forEach((c) => c.classList.toggle('active', c === b));
    load();
  });

  await load();
  if (query.post === '1') {
    openForm();
    /* 清掉 post 参数：避免刷新时重复弹窗，也让页头链接后续点击能正常触发 */
    try { history.replaceState(null, '', '#/demands'); } catch { /* ignore */ }
  }

  return () => document.removeEventListener('click', onDocClick);
}
