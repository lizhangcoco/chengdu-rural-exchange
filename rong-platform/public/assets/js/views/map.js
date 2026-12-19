import { get } from '../api.js';
import { esc, num, money, industryMeta, chartBase, axisStyle, sourceUrl, dateTime, caliberBox } from '../ui.js';
import { ensureChengdu, bubbleOption, METRICS } from '../mapcore.js';

const HEX_ORDER = ['510190001', '510190002', '510190006', '510190003', '510190004', '510190005', '510190008', '510190007', '510190009'];

export async function render(view, { state, query }) {
  const industries = state.industries;
  const st = {
    view: query.view === 'hex' || query.view === 'matrix' ? query.view : 'geo',
    metric: METRICS[query.metric] ? query.metric : 'projects',
    industry: query.industry || '',
    year: query.year || '',
    street: query.street || '510190007'
  };

  let mapData = await get('/map', { industry: st.industry, year: st.year });

  view.innerHTML = `
    <div class="wrap">
      <div class="section-head" style="padding-top:20px">
        <div>
          <h2>资源地图</h2>
          <p>按“选区域—看资源—查政策”三层组织：选定街道，即可同页查看资源与产业基础、产业准入、适用政策法规与联系人。</p>
        </div>
        <div class="flex gap-8">
          <button class="btn btn-quiet btn-sm" id="mapReset">重置筛选</button>
          <button class="btn btn-ghost btn-sm" id="mapExport">导出地图</button>
        </div>
      </div>

      <div class="map-page">
        <aside class="map-rail">
          <div class="rail-block">
            <h4>视图</h4>
            <div class="segmented" id="viewSwitch">
              <button data-view="geo" class="${st.view === 'geo' ? 'active' : ''}">地理分布</button>
              <button data-view="hex" class="${st.view === 'hex' ? 'active' : ''}">片区矩阵</button>
              <button data-view="matrix" class="${st.view === 'matrix' ? 'active' : ''}">业态矩阵</button>
            </div>
          </div>

          <div class="rail-block">
            <h4>指标</h4>
            <div class="metric-list" id="metricList">
              ${Object.entries(METRICS)
                .map(
                  ([k, m]) => `<button data-metric="${k}" class="${st.metric === k ? 'active' : ''}">
                    <span>${esc(m.name)}</span><span class="n">${esc(m.unit)}</span>
                  </button>`
                )
                .join('')}
            </div>
          </div>

          <div class="rail-block">
            <h4>业态</h4>
            <div class="chip-row" id="industryChips">
              <button class="chip sm ${!st.industry ? 'active' : ''}" data-ind="">全部</button>
              ${industries
                .map(
                  (i) => `<button class="chip sm ${st.industry === i.key ? 'active' : ''}" data-ind="${esc(i.key)}">
                    <span class="swatch" style="width:8px;height:8px;border-radius:2px;background:${i.color};display:inline-block"></span>${esc(i.name)}
                  </button>`
                )
                .join('')}
            </div>
          </div>

          <div class="rail-block">
            <h4>挂牌年份</h4>
            <div class="chip-row" id="yearChips">
              <button class="chip sm ${!st.year ? 'active' : ''}" data-year="">全部</button>
              ${(mapData.years || []).slice().sort().reverse().map((y) => `
                <button class="chip sm ${st.year === y ? 'active' : ''}" data-year="${esc(y)}">${esc(y)}</button>`).join('')}
            </div>
          </div>

          <div class="rail-block" style="flex:1">
            <h4>街道排行</h4>
            <div class="street-rank" id="streetRank"></div>
          </div>
        </aside>

        <section class="map-stage">
          <div class="map-head">
            <div>
              <h3 id="mapTitle">全域态势</h3>
              <div class="sub" id="mapSub"></div>
            </div>
            <div class="small muted" id="mapMeta"></div>
          </div>
          <div class="map-legend-bar" id="mapLegend"></div>
          <div id="stageBody" style="flex:1;display:flex;flex-direction:column;min-height:0"></div>
        </section>

        <aside class="map-panel">
          <div class="panel-scroll" id="mapPanel"></div>
        </aside>
      </div>
      <p class="range-note"><b>统计范围：</b>项目 ${esc((mapData.range?.publishFrom && mapData.range?.publishTo) ? `${mapData.range.publishFrom} 至 ${mapData.range.publishTo}` : '暂无数据')} · 成交 ${esc((mapData.range?.dealFrom && mapData.range?.dealTo) ? `${mapData.range.dealFrom} 至 ${mapData.range.dealTo}` : '暂无数据')}（按 publish_at / deal_at 的 MIN/MAX 实时计算，与项目库同一套数据）</p>
      ${caliberBox([
        { name: '项目总数', text: mapData.caliber?.projectTotal },
        { name: '成交项目', text: mapData.caliber?.dealt },
        { name: '终止项目', text: mapData.caliber?.terminated },
        { name: '投资主体', text: mapData.caliber?.investors },
        { name: '数据完整度（不作 KPI）', text: mapData.caliber?.areaMu },
        { name: '未归属街道', text: mapData.caliber?.unknownStreet }
      ], '地图指标口径')}
    </div>
  `;

  let chart = null;
  let detail = null;

  const stageBody = document.getElementById('stageBody');
  const panel = document.getElementById('mapPanel');

  const legend = () => {
    document.getElementById('mapLegend').innerHTML = `
      <span class="lg-hint">气泡大小＝${esc(METRICS[st.metric].name)}，颜色＝主导业态</span>
      ${industries
        .map((i) => `<span class="lg-chip"><i style="background:${i.color}"></i>${esc(i.name)}</span>`)
        .join('')}
      <span class="lg-note">点位为街道驻地近似坐标 · 统计与项目列表来自项目库实时同步 · 项目按项目编号去重、成交按成交公告去重 · 界线以主管部门公布为准</span>`;
  };

  const headline = () => {
    const sel = st.street ? mapData.streets.find((s) => s.code === st.street) : null;
    document.getElementById('mapTitle').textContent = sel ? sel.name : '全域态势';
    const indName = st.industry ? industryMeta(st.industry, industries).name : '全部业态';
    const y = st.year ? `${st.year} 年挂牌` : '全部年份';
    document.getElementById('mapSub').textContent = `${indName} · ${y} · 指标：${METRICS[st.metric].name}`;
    const total = mapData.streets.reduce((a, s) => a + (s[st.metric] || 0), 0);
    const p = mapData.streets.reduce((a, s) => a + s.projects, 0);
    document.getElementById('mapMeta').innerHTML = `共 <b>${num(p)}</b> 宗项目 · ${esc(METRICS[st.metric].name)}合计 <b>${num(total)}</b> ${esc(METRICS[st.metric].unit)} · 数据更新 <b>${esc(dateTime(mapData.updatedAt) || '—')}</b>`;
  };

  const rank = () => {
    const list = [...mapData.streets].sort((a, b) => (b[st.metric] || 0) - (a[st.metric] || 0));
    const max = Math.max(1, ...list.map((s) => s[st.metric] || 0));
    document.getElementById('streetRank').innerHTML = list
      .map(
        (s) => `<button data-street="${esc(s.code)}" class="${st.street === s.code ? 'active' : ''}">
          <span>${esc(s.name.replace('街道', ''))}</span>
          <span class="n">${num(s[st.metric] || 0)}${esc(METRICS[st.metric].unit)}</span>
          <span class="bar"><i style="width:${((s[st.metric] || 0) / max) * 100}%"></i></span>
        </button>`
      )
      .join('');
  };

  const drawStage = async () => {
    const isGeo = st.view === 'geo';
    document.getElementById('mapLegend').style.display = isGeo ? '' : 'none';
    if (isGeo) {
      stageBody.innerHTML = '<div id="mapCanvas" class="map-canvas"></div>';
      await ensureChengdu();
      const el = document.getElementById('mapCanvas');
      if (chart) { chart.dispose(); chart = null; }
      chart = window.echarts.init(el, null, { renderer: 'canvas' });
      chart.setOption(bubbleOption({ streets: mapData.streets, industries, metric: st.metric, selected: st.street }));
      chart.on('click', (p) => {
        const code = p.data?.code;
        if (code) selectStreet(code);
      });
    } else if (st.view === 'hex') {
      if (chart) { chart.dispose(); chart = null; }
      const list = HEX_ORDER.map((c) => mapData.streets.find((s) => s.code === c)).filter(Boolean);
      const unknown = mapData.streets.find((s) => s.code === 'unknown');
      if (unknown) list.push(unknown);
      stageBody.innerHTML = `<div class="hex-wrap">
        ${list
          .map((s) => {
            const ind = dominant(s);
            return `<button class="hex ${st.street === s.code ? 'active' : ''}" data-street="${esc(s.code)}"
              style="${st.street === s.code ? '' : `background:${ind.color}14`}">
              <b>${esc(s.name.replace('街道', ''))}</b>
              <span>${esc((s.zone || '').split(' / ')[0].replace('片区', ''))}</span>
              <i>${num(s[st.metric] || 0)}<small style="font-size:var(--fs-2xs);font-weight:400"> ${esc(METRICS[st.metric].unit)}</small></i>
            </button>`;
          })
          .join('')}
      </div>`;
    } else {
      if (chart) { chart.dispose(); chart = null; }
      stageBody.innerHTML = `<div class="matrix">
        <table>
          <thead><tr><th style="text-align:left">街道 \\ 业态</th>${industries.map((i) => `<th>${esc(i.name)}</th>`).join('')}<th>合计</th></tr></thead>
          <tbody>
            ${mapData.streets
              .map((s) => {
                const total = Object.values(s.mix || {}).reduce((a, b) => a + b, 0);
                return `<tr>
                  <td class="rowname">${esc(s.name)}</td>
                  ${industries
                    .map((i) => {
                      const n = s.mix?.[i.key] || 0;
                      const strong = n > 0 ? Math.min(0.82, 0.12 + (n / Math.max(1, total)) * 2.2) : 0;
                      return `<td><button class="cell ${n ? '' : 'empty'} ${st.street === s.code && st.industry === i.key ? 'sel' : ''}"
                        data-street="${esc(s.code)}" data-ind="${esc(i.key)}"
                        style="${n ? `background:${hexA(i.color, strong)};color:${strong > 0.5 ? '#fff' : i.color};border-color:transparent` : ''}">${n || '·'}</button></td>`;
                    })
                    .join('')}
                  <td><b style="font-size:var(--fs-xs)">${num(total)}</b></td>
                </tr>`;
              })
              .join('')}
          </tbody>
        </table>
      </div>`;
    }
    bindStage();
  };

  const dominant = (s) => {
    let best = null;
    let n = -1;
    for (const [k, v] of Object.entries(s.mix || {})) if (v > n) { n = v; best = k; }
    return industryMeta(best, industries);
  };

  const bindStage = () => {
    stageBody.querySelectorAll('[data-street]').forEach((el) => {
      el.addEventListener('click', () => {
        const ind = el.dataset.ind;
        if (ind) {
          st.industry = st.industry === ind ? '' : ind;
          syncChips();
          reload();
        }
        selectStreet(el.dataset.street);
      });
    });
  };

  async function selectStreet(code, { scroll = true } = {}) {
    st.street = code;
    if (st.view === 'geo' && chart) {
      chart.setOption(bubbleOption({ streets: mapData.streets, industries, metric: st.metric, selected: code }), { replaceMerge: ['series'] });
    }
    rank();
    headline();
    stageBody.querySelectorAll('[data-street]').forEach((el) => {
      if (!el.dataset.ind) el.classList.toggle('active', el.dataset.street === code);
    });
    panel.innerHTML = '<div style="padding:16px"><div class="skeleton" style="height:120px"></div></div>';
    detail = await get(`/streets/${code}`);
    renderPanel();
    if (scroll && window.innerWidth < 900) panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
    const url = `#/map?${new URLSearchParams({ view: st.view, metric: st.metric, ...(st.industry ? { industry: st.industry } : {}), ...(st.year ? { year: st.year } : {}), street: code })}`;
    history.replaceState(null, '', url);
  }

  function renderPanel() {
    if (!detail) { panel.innerHTML = '<div class="empty">未选择区域</div>'; return; }
    const d = detail;
    const s = d.stats;
    panel.innerHTML = `
      <div class="mp-head">
        <div class="mp-title">
          <h3>${esc(d.name)}</h3>
          <span class="badge badge-ghost">${num(s.villages)} 个村（社区）</span>
        </div>
        <span class="mp-zone">${esc(d.zone || '—')}</span>
        <p class="mp-intro">${esc(d.intro || '')}</p>
        <div class="mp-stats">
          <div class="mp-stat"><b>${num(s.projects)}</b><span>在库项目（宗）</span></div>
          <div class="mp-stat"><b>${num(s.area, 0)}</b><span>挂牌面积（亩）</span></div>
          <div class="mp-stat"><b>${num(s.deals)}</b><span>成交宗数</span></div>
          <div class="mp-stat"><b>${num(s.open)}</b><span>可继续对接</span></div>
          <div class="mp-stat"><b>${money(s.rentAmount)}</b><span>年化租金成交额</span></div>
        </div>
        <p class="small muted" style="margin-top:8px">项目数按项目编号去重；面积按亩当量合计，仅覆盖已标注面积的项目，作为数据完整度参考，不作为业绩指标。${s.equityAmount ? `另作价入股总额 ${money(s.equityAmount)}，与租金口径不可相加。` : ''}</p>
      </div>

      <div class="mp-section">
        <h4>资源与产业基础</h4>
        <div style="display:flex;flex-direction:column;gap:8px">
          ${
            d.mix.length
              ? d.mix
                  .map((m) => {
                    const meta = industryMeta(m.industry, industries);
                    const total = d.mix.reduce((a, b) => a + b.n, 0);
                    return `<div>
                      <div class="flex between small" style="margin-bottom:3px">
                        <span><span class="dot" style="display:inline-block;width:8px;height:8px;border-radius:2px;background:${meta.color};margin-right:6px"></span>${esc(meta.name)}</span>
                        <span class="muted">${num(m.n)} 宗 · ${num((m.n / total) * 100, 0)}%</span>
                      </div>
                      <div style="height:5px;border-radius:3px;background:#eef2f8;overflow:hidden">
                        <i style="display:block;height:100%;width:${(m.n / total) * 100}%;background:${meta.color}"></i>
                      </div>
                    </div>`;
                  })
                  .join('')
              : '<p class="small muted">暂无可归类项目。</p>'
          }
        </div>
      </div>

      <div class="mp-section">
        <h4>盘活重点</h4>
        <p class="small" style="line-height:1.75;color:#37435c">${esc(d.focus || '')}</p>
        <div class="ktags" style="margin-top:8px">
          ${(d.tags || []).map((t) => `<span class="ktag">${esc(t)}</span>`).join('')}
        </div>
      </div>

      <div class="mp-section">
        <h4>产业准入参考</h4>
        <ul class="admit-list">
          ${(d.industries || [])
            .map((k) => {
              const m = industryMeta(k, industries);
              return `<li><b style="color:${m.color}">${esc(m.name)}</b>：${esc(m.desc || '')}</li>`;
            })
            .join('') || '<li>按国土空间规划与产业准入目录执行。</li>'}
        </ul>
      </div>

      <div class="mp-section">
        <h4>适用政策法规</h4>
        ${
          d.policies?.length
            ? `<div class="list-rows">${d.policies
                .map(
                  (p) => `<a class="row-item" href="#/policies?q=${encodeURIComponent(p.title)}" style="padding:8px">
                    <div class="row-main"><span class="row-title" style="font-size:var(--fs-sm)">${esc(p.title)}</span>
                    <div class="row-meta"><span>${esc(p.level)} · ${esc(p.category)}</span></div></div>
                  </a>`
                )
                .join('')}</div>`
            : '<p class="small muted">暂无定向政策，可查阅政策库。</p>'
        }
      </div>

      <div class="mp-section">
        <h4>重点交易项目</h4>
        ${
          d.topProjects?.length
            ? `<div class="list-rows">${d.topProjects
                .map(
                  (p) => `<div class="row-wrap">
                    <a class="row-item" href="#/project/${esc(p.zcfxxid)}" style="padding:8px">
                      <div class="row-main">
                        <span class="row-title" style="font-size:var(--fs-sm)">${esc(p.xmname)}</span>
                        <div class="row-meta">
                          <span>${p.area ? `${num(p.area, 1)} ${esc(p.area_unit)}` : '—'}</span>
                          <span>${esc(p.price_unit || '')}</span>
                          <span>${p.has_deal ? '已成交' : '可对接'}</span>
                        </div>
                      </div>
                    </a>
                    <a class="row-ext" href="${sourceUrl(p)}" target="_blank" rel="noopener noreferrer">进入交易系统</a>
                  </div>`
                )
                .join('')}</div>`
            : '<p class="small muted">暂无项目。</p>'
        }
      </div>

      <div class="mp-section">
        <h4>联系与对接</h4>
        <div class="contact-name">${esc(d.contact)}</div>
        <div class="contact-line">工作日 9:00—17:00 · 可通过项目详情在线对接，或发布对接需求</div>
      </div>

      <div class="mp-actions">
        ${d.code === 'unknown'
          ? '<a class="btn btn-primary btn-sm" href="#/projects">查看全部项目</a>'
          : `<a class="btn btn-primary btn-sm" href="#/projects?street=${esc(d.code)}">该街道项目</a>`}
        <a class="btn btn-ghost btn-sm" href="#/demands?post=1&street=${encodeURIComponent(d.name)}">发布对接需求</a>
      </div>
    `;
  }

  const syncChips = () => {
    document.querySelectorAll('#industryChips .chip').forEach((c) => c.classList.toggle('active', (c.dataset.ind || '') === st.industry));
    document.querySelectorAll('#yearChips .chip').forEach((c) => c.classList.toggle('active', (c.dataset.year || '') === st.year));
    document.querySelectorAll('#metricList button').forEach((c) => c.classList.toggle('active', c.dataset.metric === st.metric));
    document.querySelectorAll('#viewSwitch button').forEach((c) => c.classList.toggle('active', c.dataset.view === st.view));
  };

  async function reload() {
    mapData = await get('/map', { industry: st.industry, year: st.year });
    rank();
    headline();
    await drawStage();
  }

  // 事件绑定
  document.getElementById('viewSwitch').addEventListener('click', (e) => {
    const b = e.target.closest('[data-view]');
    if (!b) return;
    st.view = b.dataset.view;
    syncChips();
    drawStage();
  });
  document.getElementById('metricList').addEventListener('click', (e) => {
    const b = e.target.closest('[data-metric]');
    if (!b) return;
    st.metric = b.dataset.metric;
    syncChips();
    rank();
    headline();
    drawStage();
  });
  document.getElementById('industryChips').addEventListener('click', (e) => {
    const b = e.target.closest('[data-ind]');
    if (!b) return;
    st.industry = b.dataset.ind || '';
    syncChips();
    reload();
  });
  document.getElementById('yearChips').addEventListener('click', (e) => {
    const b = e.target.closest('[data-year]');
    if (!b) return;
    st.year = b.dataset.year || '';
    syncChips();
    reload();
  });
  document.getElementById('streetRank').addEventListener('click', (e) => {
    const b = e.target.closest('[data-street]');
    if (b) selectStreet(b.dataset.street);
  });
  document.getElementById('mapReset').addEventListener('click', () => {
    st.industry = '';
    st.year = '';
    st.metric = 'projects';
    st.view = 'geo';
    st.street = '510190007';
    syncChips();
    reload().then(() => selectStreet('510190007', { scroll: false }));
  });
  document.getElementById('mapExport').addEventListener('click', async () => {
    if (!chart) {
      window.print();
      return;
    }
    const url = chart.getDataURL({ pixelRatio: 2, backgroundColor: '#fff' });
    const a = document.createElement('a');
    a.href = url;
    a.download = `天府新区资源地图-${METRICS[st.metric].name}.png`;
    a.click();
  });

  legend();
  rank();
  headline();
  await drawStage();
  await selectStreet(st.street, { scroll: false });

  const onResize = () => { if (chart) chart.resize(); };
  window.addEventListener('resize', onResize);
  return () => {
    window.removeEventListener('resize', onResize);
    if (chart) chart.dispose();
  };
}

function hexA(hex, alpha) {
  const h = hex.replace('#', '');
  const r = parseInt(h.slice(0, 2), 16);
  const g = parseInt(h.slice(2, 4), 16);
  const b = parseInt(h.slice(4, 6), 16);
  return `rgba(${r},${g},${b},${alpha.toFixed(2)})`;
}
