import { get } from '../api.js';
import { esc, num, kpiCard, caliberBox, chartBase, axisStyle, emptyBox, moneyShort } from '../ui.js';

const RANGES = [
  { key: 'all', name: '全部累计' },
  { key: '30', name: '近 30 天' },
  { key: '90', name: '近 90 天' },
  { key: 'year', name: '今年' }
];

const CAL_NAME = {
  assets: '资产入库',
  assetsPublished: '已发布资产',
  assetsPending: '待审核资产',
  scenes: '场景发布',
  roadshows: '路演场次',
  signups: '路演报名',
  leads: '线索',
  leadsSigned: '已签约线索',
  tickets: '服务工单',
  ticketsDone: '已完成工单',
  deals: '成交回填',
  projects: '交易项目',
  range: '统计区间',
  street: '街道维度'
};

const barList = (items, total) => {
  if (!items?.length) return '<p class="mc-sub" style="margin:0">暂无数据</p>';
  const max = Math.max(1, ...items.map((x) => x.value));
  return `<div style="display:flex;flex-direction:column;gap:8px">
    ${items.map((x) => `<div style="display:grid;grid-template-columns:82px minmax(0,1fr) 58px;gap:8px;align-items:center">
      <span class="mc-sub" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${esc(x.name)}">${esc(x.name)}</span>
      <div style="height:10px;border-radius:6px;background:#eef3fa;overflow:hidden"><i style="display:block;height:100%;width:${Math.round((x.value / max) * 100)}%;background:linear-gradient(90deg,#0b3382,#2f6fd0)"></i></div>
      <b style="text-align:right;font-variant-numeric:tabular-nums">${num(x.value)}${total ? `<span class="mc-sub"> ${Math.round((x.value / total) * 100)}%</span>` : ''}</b>
    </div>`).join('')}
  </div>`;
};

export async function render(view, { query }) {
  document.title = '盘活驾驶舱 · 成都农交所天府新区数智招商综合服务平台';
  let from = query.from || '';
  let to = query.to || '';
  let street = query.street || '';
  let rangeKey = query.range || (from || to ? 'custom' : 'all');

  view.innerHTML = '<div class="wrap"><div class="skeleton loading-block" style="height:320px"></div></div>';

  const load = async () => {
    let data;
    try {
      data = await get('/cockpit', { from, to, street }, { fresh: true });
      syncUrl();
    } catch (e) {
      view.innerHTML = `<div class="wrap section">${emptyBox('驾驶舱加载失败', e.message)}</div>`;
      return;
    }
    render(data);
  };

  const syncUrl = () => {
    const q = new URLSearchParams();
    if (from) q.set('from', from);
    if (to) q.set('to', to);
    if (street) q.set('street', street);
    if (rangeKey !== 'all' && rangeKey !== 'custom') q.set('range', rangeKey);
    history.replaceState(null, '', `#/cockpit${q.toString() ? `?${q}` : ''}`);
  };

  const render = (data) => {
    const k = data.kpis;
    const maxFunnel = Math.max(1, ...data.funnel.map((f) => f.value));
    view.innerHTML = `
      <div class="wrap">
        <div class="section-head" style="padding-top:20px">
          <div>
            <h2>盘活驾驶舱</h2>
            <p>主链路「资产入库 → 场景发布 → 路演 → 线索 → 服务 → 成交」同源计数：资产来自底册，场景与路演来自招商发布，线索来自对接与报名，工单来自服务代办，成交沿用交易报表口径。每项指标均附口径说明。</p>
          </div>
          <a class="btn btn-ghost btn-sm" href="#/ledger">下钻交易报表 →</a>
        </div>

        <div class="mc-toolbar" style="margin-bottom:12px">
          ${RANGES.map((r) => `<button class="chip sm ${rangeKey === r.key ? 'active' : ''}" data-range="${r.key}">${r.name}</button>`).join('')}
          <span class="grow"></span>
          <div class="mc-range">
            <input class="input" id="ckFrom" type="date" value="${esc(from)}" aria-label="开始日期" />
            <span class="mc-sub">至</span>
            <input class="input" id="ckTo" type="date" value="${esc(to)}" aria-label="结束日期" />
          </div>
          <select class="input" id="ckStreet" style="width:140px">
            <option value="">全部街道</option>
            ${data.byStreet.map((s) => `<option value="${esc(s.code)}" ${street === s.code ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}
          </select>
        </div>
        <p class="range-note"><b>统计口径：</b>${esc(data.range.label)}${data.street ? ` · ${esc(data.street.name)}` : ' · 全部街道'}；资产 ${num(k.assets)} 宗、场景 ${num(k.scenes)} 个、路演 ${num(k.roadshows)} 场、线索 ${num(k.leads)} 条、工单 ${num(k.tickets)} 单、成交 ${num(k.deals)} 宗。数据更新 ${esc((data.updatedAt || '').slice(0, 16).replace('T', ' '))}</p>

        <div class="kpi-grid mc-7" style="margin-top:0">
          ${[
            { label: '资产入库', value: num(k.assets), unit: '宗', foot: [`已发布 ${num(k.assetsPublished)}`, `待审核 ${num(k.assetsPending)}`, `已落点 ${num(k.assetsGeo)}`], tip: data.caliber.assets },
            { label: '场景发布', value: num(k.scenes), unit: '个', foot: [`草稿 ${num(k.scenesDraft)}`, '公开 H5 可转发'], tip: data.caliber.scenes },
            { label: '路演活动', value: num(k.roadshows), unit: '场', foot: [`报名 ${num(k.signups)} 人次`, '四类活动'], tip: data.caliber.roadshows },
            { label: '线索沉淀', value: num(k.leads), unit: '条', foot: [`已签约 ${num(k.leadsSigned)}`, '仅后台可见'], tip: data.caliber.leads },
            { label: '服务工单', value: num(k.tickets), unit: '单', foot: [`已完成 ${num(k.ticketsDone)}`, k.rating ? `满意度 ${k.rating} 星` : '暂无评价'], tip: data.caliber.tickets },
            { label: '成交回填', value: num(k.deals), unit: '宗', foot: [`交易成交 ${num(k.dealsTrade)}`, `年化金额 ${moneyShort(k.dealAmount)}`], tip: data.caliber.deals },
            { label: '交易项目', value: num(k.projects.total), unit: '宗', foot: [`挂牌 ${num(k.projects.listed)} · 成交 ${num(k.projects.dealt)}`, `终止 ${num(k.projects.terminated)} · 其它 ${num(k.projects.other)}`], tip: data.caliber.projects }
          ].map(kpiCard).join('')}
        </div>

        <div class="panel" style="margin-top:18px">
          <div class="panel-head"><h3>盘活主链路</h3><span class="hint">条宽按各环节规模；百分比为该环节数量占资产入库的比例</span></div>
          <div class="panel-body">
            <div class="mc-funnel">
              ${data.funnel.map((f) => `<div class="mc-fn-row" title="${esc(f.tip)}">
                <b>${esc(f.label)}</b>
                <div class="mc-fn-bar"><div class="mc-fn-fill" style="width:${Math.max(1, Math.round((f.value / maxFunnel) * 100))}%"></div></div>
                <div class="mc-fn-val">${num(f.value)}<em>${f.rateOfAssets === null ? '起点' : `占资产 ${f.rateOfAssets}%`}</em></div>
              </div>`).join('')}
            </div>
            <p class="mc-sub" style="margin:12px 0 0">成交回填 = 交易成交项目数 + 已签约线索数；交易成交沿用现有 002/003 成交公告口径，不改动历史数据。存量成交发生在链路建立之前，末段数值可能高于服务工单，属正常口径现象。点击上方 KPI 或下方街道行可下钻到对应列表。</p>
          </div>
        </div>

        <div class="mc-split" style="margin-top:18px">
          <div class="panel">
            <div class="panel-head"><h3>近 12 个月新增走势</h3><span class="hint">单位：宗 / 个 / 条</span></div>
            <div class="panel-body" style="padding:6px 8px"><div id="ckChart" style="height:300px"></div></div>
          </div>
          <div class="panel">
            <div class="panel-head"><h3>资产结构</h3><span class="hint">按类型 / 状态</span></div>
            <div class="panel-body">
              <p class="mc-sub" style="margin:0 0 8px">按类型</p>
              ${barList(data.assetTypes, k.assets)}
              <div class="hr-dashed" style="margin:14px 0"></div>
              <p class="mc-sub" style="margin:0 0 8px">按状态</p>
              ${barList(data.assetStatus, k.assets)}
            </div>
          </div>
        </div>

        <div class="mc-split" style="margin-top:18px">
          <div class="panel">
            <div class="panel-head"><h3>线索漏斗与来源</h3><span class="hint">仅后台可见明细，公开端只展示汇总</span></div>
            <div class="panel-body">
              <p class="mc-sub" style="margin:0 0 8px">阶段</p>
              ${barList(data.leadStages, k.leads)}
              <div class="hr-dashed" style="margin:14px 0"></div>
              <p class="mc-sub" style="margin:0 0 8px">来源</p>
              ${barList(data.leadSources, k.leads)}
            </div>
          </div>
          <div class="panel">
            <div class="panel-head"><h3>服务工单</h3><span class="hint">按类型 / 状态</span></div>
            <div class="panel-body">
              <p class="mc-sub" style="margin:0 0 8px">按类型</p>
              ${barList(data.ticketTypes, k.tickets)}
              <div class="hr-dashed" style="margin:14px 0"></div>
              <p class="mc-sub" style="margin:0 0 8px">按状态</p>
              ${barList(data.ticketStatus, k.tickets)}
            </div>
          </div>
        </div>

        <div class="panel" style="margin-top:18px">
          <div class="panel-head"><h3>街道维度</h3><span class="hint">资产 / 场景 / 线索 / 工单；点击进入对应列表</span></div>
          <div class="panel-body" style="padding:0">
            <div class="table-wrap">
              <table class="table">
                <thead><tr><th>街道</th><th>重点片区</th><th class="num">资产</th><th class="num">已发布</th><th class="num">场景</th><th class="num">线索</th><th class="num">工单</th></tr></thead>
                <tbody>
                  ${data.byStreet.map((s) => `<tr>
                    <td><a href="#/cockpit?street=${esc(s.code)}" style="font-weight:500">${esc(s.name)}</a></td>
                    <td class="muted small">${esc((s.zone || '').split(' / ')[0])}</td>
                    <td class="num"><a href="#/assets?street=${esc(s.code)}">${num(s.assets)}</a></td>
                    <td class="num">${num(s.assetsPublished)}</td>
                    <td class="num"><a href="#/scenes?street=${esc(s.code)}">${num(s.scenes)}</a></td>
                    <td class="num">${num(s.leads)}</td>
                    <td class="num">${num(s.tickets)}</td>
                  </tr>`).join('')}
                </tbody>
              </table>
            </div>
          </div>
        </div>

        <div class="panel" style="margin-top:18px">
          <div class="panel-head"><h3>现有交易报表（下钻）</h3><span class="hint">口径不变，仅作驾驶舱下层明细</span></div>
          <div class="panel-body">
            <div class="mc-facts">
              <div class="mc-fact"><span>项目总数</span><b>${num(k.projects.total)} 宗</b></div>
              <div class="mc-fact"><span>挂牌</span><b>${num(k.projects.listed)} 宗</b></div>
              <div class="mc-fact"><span>成交</span><b>${num(k.projects.dealt)} 宗</b></div>
              <div class="mc-fact"><span>终止</span><b>${num(k.projects.terminated)} 宗</b></div>
              <div class="mc-fact"><span>其它</span><b>${num(k.projects.other)} 宗</b></div>
            </div>
            <div class="mc-actions" style="margin-top:12px">
              <a class="btn btn-primary btn-sm" href="#/ledger">盘活台账（分街道）</a>
              <a class="btn btn-ghost btn-sm" href="#/projects">交易项目列表</a>
              <a class="btn btn-quiet btn-sm" href="#/status">数据服务与同步记录</a>
            </div>
            ${caliberBox(Object.entries(data.caliber).filter(([, v]) => typeof v === 'string').map(([key, text]) => ({ name: CAL_NAME[key] || key, text })), '指标口径说明')}
          </div>
        </div>
      </div>
    `;

    const el = document.getElementById('ckChart');
    if (window.echarts && el) {
      const chart = window.echarts.init(el);
      chart.setOption({
        ...chartBase,
        grid: { left: 40, right: 16, top: 34, bottom: 28 },
        tooltip: { ...chartBase.tooltip, trigger: 'axis' },
        legend: { top: 0, right: 0, icon: 'circle', itemWidth: 8, itemHeight: 8, textStyle: { fontSize: 11.5, color: '#66748c' } },
        xAxis: { type: 'category', data: data.monthly.map((m) => m.m.replace('-', '/')), ...axisStyle({ splitLine: { show: false } }) },
        yAxis: { type: 'value', ...axisStyle() },
        series: [
          { name: '资产入库', type: 'bar', barWidth: 10, itemStyle: { borderRadius: [3, 3, 0, 0], color: '#0b3382' }, data: data.monthly.map((m) => m.assets) },
          { name: '场景发布', type: 'bar', barWidth: 10, itemStyle: { borderRadius: [3, 3, 0, 0], color: '#f29225' }, data: data.monthly.map((m) => m.scenes) },
          { name: '线索', type: 'line', smooth: true, symbolSize: 5, lineStyle: { width: 2, color: '#2f8f5b' }, itemStyle: { color: '#2f8f5b' }, data: data.monthly.map((m) => m.leads) }
        ]
      });
      const onResize = () => chart.resize();
      window.addEventListener('resize', onResize);
      view._cleanup = () => {
        window.removeEventListener('resize', onResize);
        chart.dispose();
      };
    }

    view.querySelectorAll('[data-range]').forEach((b) => b.addEventListener('click', () => {
      const key = b.dataset.range;
      rangeKey = key;
      const today = new Date(Date.now() + 8 * 3600_000);
      const iso = (d) => d.toISOString().slice(0, 10);
      if (key === 'all') { from = ''; to = ''; }
      else if (key === 'year') { from = `${today.getUTCFullYear()}-01-01`; to = iso(today); }
      else {
        const days = Number(key);
        from = iso(new Date(today.getTime() - days * 86400_000));
        to = iso(today);
      }
      load();
    }));
    document.getElementById('ckFrom').addEventListener('change', (e) => { from = e.target.value; rangeKey = 'custom'; load(); });
    document.getElementById('ckTo').addEventListener('change', (e) => { to = e.target.value; rangeKey = 'custom'; load(); });
    document.getElementById('ckStreet').addEventListener('change', (e) => { street = e.target.value; load(); });
    if (!view._bound) view._bound = true;
  };

  await load();
  syncUrl();
  return {
    cleanup: () => { if (view._cleanup) { view._cleanup(); view._cleanup = null; } },
    refresh: load
  };
}
