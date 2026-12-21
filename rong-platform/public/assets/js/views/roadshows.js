import { get } from '../api.js';
import { esc, num, emptyBox, skeleton, debounce } from '../ui.js';

const TYPES = ['创客分享', '金融助力', '场景发布', '资源推介'];

function dateParts(s) {
  const str = String(s || '');
  const d = new Date(str.replace(' ', 'T'));
  if (Number.isNaN(d.getTime())) return { day: '—', mon: '', time: str.slice(11, 16) };
  return {
    day: String(d.getDate()).padStart(2, '0'),
    mon: `${d.getMonth() + 1} 月`,
    time: `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
  };
}

export async function render(view, { query }) {
  document.title = '路演活动 · 成都农交所天府新区数智招商综合服务平台';
  const st = { q: query.q || '', type: query.type || '' };
  view.innerHTML = `
    <div class="wrap">
      <div class="section-head" style="padding-top:20px">
        <div>
          <h2>路演活动</h2>
          <p>创客分享、金融助力、场景发布、资源推介四类活动，线上线下同步。报名后生成对接编号，平台专员跟进；活动资料与回放长期留存。</p>
        </div>
        <div class="mc-actions">
          <a class="btn btn-ghost" href="#/scenes">看场景库 →</a>
        </div>
      </div>

      <div class="mc-toolbar" style="margin-bottom:12px">
        <div class="mc-search">
          <input class="input" id="rSearch" placeholder="搜索活动标题或地点" value="${esc(st.q)}" />
          <button class="btn btn-primary" id="rSearchBtn">检索</button>
        </div>
        <span class="mc-count" id="rCount"></span>
      </div>
      <div class="filterbar" style="margin-bottom:12px">
        <div class="filter-line">
          <span class="filter-label">类型</span>
          <div class="chip-row" id="rType">
            <button class="chip sm ${!st.type ? 'active' : ''}" data-v="">全部</button>
            ${TYPES.map((t) => `<button class="chip sm ${st.type === t ? 'active' : ''}" data-v="${t}">${t}</button>`).join('')}
          </div>
        </div>
      </div>
      <div id="rResult"></div>
    </div>
  `;

  const result = document.getElementById('rResult');

  const card = (r) => {
    const d = dateParts(r.startAt);
    return `<article class="panel" style="margin-bottom:12px">
      <div class="mc-ev">
        <div class="mc-date"><b>${esc(d.day)}</b><span>${esc(d.mon)} ${esc(d.time)}</span></div>
        <div class="mc-ev-body">
          <div class="mc-share">
            <span class="mc-pill ${r.status === '报名中' ? 'green' : 'gray'}">${esc(r.status)}</span>
            <span class="mc-pill gold">${esc(r.type)}</span>
            ${r.signupCount ? `<span class="mc-pill">${num(r.signupCount)} 人已报名</span>` : ''}
          </div>
          <a class="mc-ev-title" href="#/roadshow/${encodeURIComponent(r.id)}">${esc(r.title)}</a>
          <div class="mc-sub">${esc(r.place || '线上活动')}${r.onlineUrl ? ' · 支持线上参与' : ''}</div>
          ${r.agenda ? `<div class="mc-sub" style="overflow:hidden;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical">${esc(r.agenda)}</div>` : ''}
          <div class="mc-actions" style="margin-top:2px">
            <a class="btn btn-primary btn-sm" href="#/roadshow/${encodeURIComponent(r.id)}">${r.status === '报名中' ? '查看并报名' : '查看回顾'}</a>
            ${r.scenes?.length ? `<a class="btn btn-quiet btn-sm" href="#/scene/${encodeURIComponent(r.scenes[0].id)}">关联场景</a>` : ''}
          </div>
        </div>
      </div>
    </article>`;
  };

  async function load() {
    result.innerHTML = `<div class="skeleton loading-block" style="height:180px"></div>`;
    try {
      const data = await get('/roadshows', st, { fresh: true });
      document.getElementById('rCount').textContent = `共 ${num(data.total)} 场活动`;
      if (!data.items.length) {
        result.innerHTML = emptyBox('暂无路演活动', '活动开放报名后会在这里展示，请关注场景库与公众号通知。');
        return;
      }
      result.innerHTML = data.items.map(card).join('');
    } catch (e) {
      result.innerHTML = emptyBox('路演加载失败', e.message);
    }
  }

  document.getElementById('rType').addEventListener('click', (e) => {
    const b = e.target.closest('[data-v]');
    if (!b) return;
    st.type = b.dataset.v || '';
    document.querySelectorAll('#rType .chip').forEach((c) => c.classList.toggle('active', c === b));
    load();
  });
  const doSearch = () => { st.q = document.getElementById('rSearch').value.trim(); load(); };
  document.getElementById('rSearchBtn').addEventListener('click', doSearch);
  document.getElementById('rSearch').addEventListener('keydown', (e) => { if (e.key === 'Enter') doSearch(); });
  document.getElementById('rSearch').addEventListener('input', debounce(doSearch, 420));

  await load();
  return { refresh: load };
}
