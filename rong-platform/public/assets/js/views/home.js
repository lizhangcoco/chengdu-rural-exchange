import { get } from '../api.js';
import { esc, num, money, moneyShort, indBadge, statusBadge, industryMeta, chartBase, axisStyle, date, sourceUrl, caliberBox, SCOPE_NOTE } from '../ui.js';

const steps = [
  { n: '01', t: '摸底建档', d: '逐宗核查权属、面积、现状与规划管控，形成资源、问题、措施三张清单，按可交易、可招商、暂缓盘活三类入库。' },
  { n: '02', t: '包装入库', d: '采集区位交通、基础设施、产业准入、要素成本与收益测算，形成有图、有价、有政策的挂牌项目。' },
  { n: '03', t: '进场交易', d: '统一发布公告、组织报名与公开竞价，成交结果公示；集体作为转出方免收交易服务费，小额项目适用绿色通道。' },
  { n: '04', t: '履约服务', d: '合同体检、欠租处置、鉴证融资与信用记录，把交易前后的服务链全部接起来。' }
];

export async function render(view, { state, navigate, query }) {
  view.innerHTML = '<div class="wrap"><div class="skeleton loading-block" style="height:320px"></div></div>';
  const [ov, mapData, dash, ck] = await Promise.all([
    get('/overview'), get('/map'), get('/dashboard'), get('/cockpit').catch(() => null)
  ]);
  const k = ov.kpis;
  const cal = ov.caliber || {};
  state.overview = ov;

  const topStreets = [...mapData.streets].sort((a, b) => b.projects - a.projects).slice(0, 9);
  const span = (a, b) => (a && b ? `${a} 至 ${b}` : '暂无数据');

  view.innerHTML = `
    <section class="hero">
      <div class="wrap hero-inner">
        <span class="hero-tag">成都农村产权交易所·天府新区专区</span>
        <h1>应进必进　<span>阳光交易</span><br>让农村资源变资产、资产变资本</h1>
        <p class="hero-lead">
          平台由成都农交所建设运营，面向四川天府新区提供数智化招商与农村产权交易服务。
          按“摸底建档—包装入库—进场交易—履约服务”全链条组织，挂牌、报名、竞价与成交公示全程线上留痕，
          让集体资产在公开市场中阳光定价。
        </p>
        <div class="hero-actions">
          <a class="btn btn-gold" href="#/projects">查看交易项目</a>
          <a class="btn" style="background:rgba(255,255,255,.14);color:#fff;border-color:rgba(255,255,255,.28)" href="#/map">打开资源地图</a>
          <a class="btn" style="background:transparent;color:#ffd7a4;border-color:rgba(242,146,37,.55)" href="#/demands?post=1">发布需求</a>
        </div>
      </div>
    </section>

    <div class="wrap">
      <section class="dash" aria-label="交易态势数据驾驶舱">
        <div class="dash-head">
          <div class="dash-title">
            <span class="dash-tag">数据驾驶舱 · DATA COCKPIT</span>
            <h2>交易态势</h2>
            <p>近 12 个月四类项目走势、项目状态四类互斥构成，数据随同步实时刷新；四项互斥，合计 ${num(dash.mixTotal)} 宗</p>
          </div>
          <div class="dash-stats">
            <div><b>${num(dash.mixTotal)}</b><span>项目总数</span></div>
            <i></i>
            <div><b>${num(dash.categories.listed)}</b><span>挂牌</span></div>
            <i></i>
            <div><b>${num(dash.categories.dealt)}</b><span>成交</span></div>
            <i></i>
            <div><b>${num(dash.categories.terminated)}</b><span>终止</span></div>
            <i></i>
            <div><b>${num(dash.categories.other)}</b><span>其它</span></div>
          </div>
        </div>
        <div class="dash-grid">
          <div class="dash-panel">
            <div class="dash-panel-head">
              <h3>四类项目走势</h3>
              <span>近 12 个月 · 单位：宗</span>
            </div>
            <div id="dashTrend" class="dash-chart"></div>
          </div>
          <div class="dash-panel">
            <div class="dash-panel-head">
              <h3>项目状态构成</h3>
              <span>四类互斥 · 合计 ${num(dash.mixTotal)} 宗</span>
            </div>
            <div id="dashMix" class="dash-chart"></div>
          </div>
        </div>
        <div class="dash-foot">
          <span>统计范围：项目 ${esc(span(dash.range.publishFrom, dash.range.publishTo))} · 成交 ${esc(span(dash.range.dealFrom, dash.range.dealTo))}；四类互斥，合计 ${num(dash.mixTotal)} 宗（挂牌 ${num(dash.categories.listed)} / 成交 ${num(dash.categories.dealt)} / 终止 ${num(dash.categories.terminated)} / 其它 ${num(dash.categories.other)}），每个项目只归一类</span>
          <a href="#/ledger">查看盘活台账 →</a>
        </div>
        <p class="scope-note">${esc(SCOPE_NOTE)}</p>
      </section>
      ${caliberBox([
        { name: '项目四类口径', text: cal.category },
        { name: '覆盖范围', text: `${k.streetsCovered} 个街道 / ${k.villagesCovered} 个村（社区）；另有 ${k.unknownStreet} 宗源站未标注街道，单列统计，不计入覆盖数。` },
        { name: '公告明细', text: `共 ${k.announcementTotal} 条：挂牌 ${k.annListing}、成交公示 ${k.annDealNotice}、成交公告 ${k.annDeal}、鉴证 ${k.annCert}、终止 ${k.annTerminated}、变更 ${k.annChanged}。公告条数不与项目数混用。` },
        { name: '机会清单', text: `已发布 ${k.demandPublished} 条（平台征集 ${k.demandCollected} 条、源站公告 ${k.demandOfficial} 条、人工录入 ${k.demandManual} 条）。` },
        { name: '数据完整度（不作 KPI）', text: `挂牌面积覆盖 ${k.areaCoverage} 宗；成交金额覆盖 ${k.amountCoverage} 宗；受让方覆盖 ${k.winnerCoverage} 条。` },
        { name: '数据来源', text: `成都农交所天府新区交易数据，只保留成都天府新区（510110），随同步实时更新；本页所有数字均由数据库实时计算，不含演示或静态数据。` }
      ], '指标口径与数据来源')}
    </div>

    <section class="section" style="padding-top:26px;padding-bottom:0">
      <div class="wrap">
        <div class="section-head" style="margin-bottom:12px">
          <div>
            <h2>盘活全链路</h2>
            <p>资产入库 → 场景发布 → 路演对接 → 线索跟进 → 服务代办 → 成交回填，一宗资源一条链路走通。</p>
          </div>
          <a class="more" href="#/cockpit">进入盘活驾驶舱 →</a>
        </div>
        <div class="cards" style="grid-template-columns:repeat(auto-fit,minmax(220px,1fr))">
          <a class="panel" href="#/assets" style="text-decoration:none">
            <div class="panel-body">
              <div class="flex between center gap-8"><b style="font-size:var(--fs-lg)">资产底册</b><span class="mc-pill gray">资产码</span></div>
              <div class="kpi-value" style="margin-top:6px">${num(ck?.kpis?.assets ?? 0)}<small>宗</small></div>
              <p class="mc-sub" style="margin:6px 0 0">存量项目一宗一资产，支持手机三步上报闲置资源。</p>
            </div>
          </a>
          <a class="panel" href="#/scenes" style="text-decoration:none">
            <div class="panel-body">
              <div class="flex between center gap-8"><b style="font-size:var(--fs-lg)">招商场景</b><span class="mc-pill gold">一页纸 H5</span></div>
              <div class="kpi-value" style="margin-top:6px">${num(ck?.kpis?.scenes ?? 0)}<small>个</small></div>
              <p class="mc-sub" style="margin:6px 0 0">位置、面积、业态、投资与回报测算，可转发、可对接。</p>
            </div>
          </a>
          <a class="panel" href="#/roadshows" style="text-decoration:none">
            <div class="panel-body">
              <div class="flex between center gap-8"><b style="font-size:var(--fs-lg)">路演活动</b><span class="mc-pill green">报名中</span></div>
              <div class="kpi-value" style="margin-top:6px">${num(ck?.kpis?.roadshows ?? 0)}<small>场</small></div>
              <p class="mc-sub" style="margin:6px 0 0">创客分享、金融助力、场景发布、资源推介，线上线下同步。</p>
            </div>
          </a>
          <a class="panel" href="#/assist" style="text-decoration:none">
            <div class="panel-body">
              <div class="flex between center gap-8"><b style="font-size:var(--fs-lg)">服务代办</b><span class="mc-pill">金融</span></div>
              <div class="kpi-value" style="margin-top:6px">${num(ck?.kpis?.tickets ?? 0)}<small>单</small></div>
              <p class="mc-sub" style="margin:6px 0 0">咨询、代办、评估、法律、金融五类服务，派单可查可评价。</p>
            </div>
          </a>
        </div>
      </div>
    </section>

    <section class="section">
      <div class="wrap">
        <div class="home-grid home-balance">
          <div>
            <div class="panel">
              <div class="panel-head">
                <h3>资源地图 · 全域态势</h3>
                <a class="more" href="#/map">进入资源地图 →</a>
              </div>
              <div class="panel-body" style="padding:6px 8px 0">
                <div id="homeMap" class="chart-box" style="height:318px"></div>
                <p class="small muted" style="padding:0 8px 6px">气泡大小＝在库交易项目数，颜色＝主导业态；点击气泡查看该街道资源与产业情况。</p>
              </div>
            </div>

            <div class="panel" style="margin-top:16px">
              <div class="panel-head">
                <h3>最新挂牌</h3>
                <a class="more" href="#/projects">查看全部 →</a>
              </div>
              <div class="panel-body tight">
                <div class="list-rows">
                  ${ov.recentProjects
                    .map(
                      (p) => `<div class="row-wrap">
                        <a class="row-item" href="#/project/${esc(p.zcfxxid)}">
                        <div class="row-main">
                          <span class="row-title">${esc(p.xmname)}</span>
                          <div class="row-meta">
                            <span>${esc(p.street || '—')}</span>
                            ${indBadge(p.industry, state.industries)}
                            <span>${p.area ? `${num(p.area, 1)} ${esc(p.area_unit)}` : '面积未标注'}</span>
                            <span>发布 ${esc(date(p.publish_at))}</span>
                          </div>
                        </div>
                        <div class="row-side">
                          <span class="row-amount">${p.price ? num(p.price) : '面议'} <small>${esc(p.price_unit || '')}</small></span>
                          ${statusBadge(p)}
                        </div>
                        </a>
                        <a class="row-ext" href="${sourceUrl(p)}" target="_blank" rel="noopener noreferrer">进入交易系统</a>
                      </div>`
                    )
                    .join('')}
                </div>
              </div>
            </div>
          </div>

          <div class="home-side">
            <div class="panel">
              <div class="panel-head">
                <h3>业态结构</h3>
                <span class="hint">按项目库业态标签</span>
              </div>
              <div class="panel-body" style="padding:4px 8px 0">
                <div id="homeDonut" class="chart-box small" style="height:236px"></div>
              </div>
            </div>

            <div class="panel home-side-panel">
              <div class="panel-head">
                <h3>最新成交公示</h3>
                <a class="more" href="#/ledger">盘活台账 →</a>
              </div>
              <div class="panel-body tight">
                <div class="list-rows">
                  ${ov.recentDeals
                    .map(
                      (d) => `<a class="row-item" href="${d.project_id ? `#/project/${esc(d.project_id)}` : '#/ledger'}">
                        <div class="row-main">
                          <span class="row-title">${esc(d.xmname)}</span>
                          <div class="row-meta">
                            <span>${esc(d.street || '—')}</span>
                            <span>竞得 ${esc(d.winner || '—')}</span>
                            <span>${esc(date(d.deal_at))}</span>
                          </div>
                        </div>
                        <div class="row-side">
                          <span class="badge badge-ghost">已成交</span>
                        </div>
                      </a>`
                    )
                    .join('')}
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>

    <section class="section" style="padding-bottom:8px">
      <div class="wrap">
        <div class="section-head">
          <div>
            <h2>交易流程</h2>
            <p>按“摸底建档—包装入库—进场交易—履约服务”全链条设置，村集体按清单准备材料，挂牌、竞价、签约、交割由平台全程帮办。</p>
          </div>
          <a class="more" href="#/services">办事指南与帮办流程 →</a>
        </div>
        <div class="steps-grid">
          ${steps
            .map(
              (s) => `<div class="panel"><div class="panel-body">
                <div class="mono" style="color:#f29225;font-weight:600">${s.n}</div>
                <h4 style="margin:6px 0 6px;font-size:var(--fs-base)">${esc(s.t)}</h4>
                <p class="small muted" style="line-height:1.7">${esc(s.d)}</p>
              </div></div>`
            )
            .join('')}
        </div>
        <div class="note" style="margin-top:18px">
          <b>数据说明：</b>本专区交易项目与成交数据来自成都农交所天府新区交易数据（zc.cdaee.com/tianfuxinqu），后台每 ${num(Math.max(1, Math.round((ov.schedule?.intervalSeconds || 1800) / 60)))} 分钟增量同步。
          源站挂牌数据截止 ${esc(date(ov.dataCutoff.publish))}，成交数据截止 ${esc(date(ov.dataCutoff.deal))}；页面展示的是平台库存的真实数据，未做虚构补录。
          资源地图为街道点位示意，行政界线以主管部门公布为准。
        </div>
      </div>
    </section>
  `;

  const charts = [];
  const mk = (el, option) => {
    const inst = window.echarts.init(el, null, { renderer: 'canvas' });
    inst.setOption(option);
    charts.push(inst);
    return inst;
  };

  // 迷你资源地图
  const el = document.getElementById('homeMap');
  if (el) {
    await import('../mapcore.js').then(async (m) => {
      await m.ensureChengdu();
      const inst = mk(el, m.bubbleOption({ streets: mapData.streets, industries: state.industries, metric: 'projects', minimal: true }));
      inst.on('click', (p) => {
        if (p.componentSubType === 'scatter' && p.data?.code) navigate(`#/map?street=${p.data.code}`);
      });
    });
  }

  /* 数据驾驶舱：近 12 个月四类项目走势（堆叠柱，四类互斥） */
  const trendEl = document.getElementById('dashTrend');
  if (trendEl) {
    const months = dash.trend.months || [];
    const label = (m) => String(m || '').slice(2).replace('-', '/');
    const axisText = { color: 'rgba(232,240,255,.55)', fontSize: 11 };
    const colors = { 挂牌: '#35d0a5', 成交: '#f2a73b', 终止: '#8f9bb3', 其它: '#7b5ea7' };
    const note = (t) => `<div style="margin-top:6px;color:rgba(232,240,255,.5);font-size:11px;line-height:1.6">${t}</div>`;
    mk(trendEl, {
      backgroundColor: 'transparent',
      grid: { left: 6, right: 14, top: 38, bottom: 2, containLabel: true },
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'shadow', shadowStyle: { color: 'rgba(255,255,255,.045)' } },
        backgroundColor: 'rgba(6,18,36,.94)',
        borderColor: 'rgba(140,180,255,.28)',
        borderWidth: 1,
        textStyle: { color: '#e8f0ff', fontSize: 12 },
        formatter: (ps) => {
          const i = ps?.[0]?.dataIndex ?? 0;
          const list = dash.trend.series || [];
          const rows = list
            .map((s) => `${s.name} <b style="color:${colors[s.name] || '#fff'}">${num(s.data[i] || 0)}</b> 宗`)
            .join('<br/>');
          const total = list.reduce((a, s) => a + (s.data[i] || 0), 0);
          return `<div style="font-weight:600;margin-bottom:4px">${esc(months[i] || '')}</div>${rows}
            <div style="margin-top:4px">合计 <b>${num(total)}</b> 宗</div>
            ${note('每个项目按判定月份归入一类：成交按成交时间、终止按终止公告时间、挂牌 / 其它按挂牌时间；四项互斥')}`;
        }
      },
      legend: {
        top: 0, right: 0, icon: 'roundRect', itemWidth: 10, itemHeight: 10,
        textStyle: { color: 'rgba(232,240,255,.72)', fontSize: 12 },
        data: (dash.trend.series || []).map((s) => s.name)
      },
      xAxis: {
        type: 'category',
        data: months.map(label),
        axisLine: { lineStyle: { color: 'rgba(255,255,255,.16)' } },
        axisTick: { show: false },
        axisLabel: axisText
      },
      yAxis: {
        type: 'value',
        minInterval: 1,
        splitLine: { lineStyle: { color: 'rgba(255,255,255,.07)' } },
        axisLabel: axisText
      },
      series: (dash.trend.series || []).map((s) => ({
        name: s.name,
        type: 'bar',
        stack: 'cat',
        barMaxWidth: 22,
        data: s.data,
        itemStyle: { color: colors[s.name] || '#42557a' },
        emphasis: { focus: 'series' }
      }))
    });
  }

  /* 数据驾驶舱：项目状态构成环图 */
  const mixEl = document.getElementById('dashMix');
  if (mixEl) {
    const palette = { 挂牌: '#35d0a5', 成交: '#f2a73b', 终止: '#8f9bb3', 其它: '#7b5ea7' };
    const data = (dash.statusMix || []).filter((x) => x.value > 0)
      .map((x) => ({ ...x, itemStyle: { color: palette[x.name] || '#42557a' } }));
    mk(mixEl, {
      backgroundColor: 'transparent',
      tooltip: {
        trigger: 'item',
        backgroundColor: 'rgba(6,18,36,.94)',
        borderColor: 'rgba(140,180,255,.28)',
        borderWidth: 1,
        textStyle: { color: '#e8f0ff', fontSize: 12 },
        formatter: (p) => `${p.name}：<b>${num(p.value)}</b> 宗（${p.percent}%）<div style="margin-top:6px;color:rgba(232,240,255,.5);font-size:11px;line-height:1.6">四类互斥（成交 &gt; 终止 &gt; 挂牌 &gt; 其它），合计 ${num(dash.mixTotal)} 宗</div>`
      },
      legend: {
        bottom: 2, icon: 'circle', itemWidth: 8, itemHeight: 8, itemGap: 10,
        textStyle: { color: 'rgba(232,240,255,.68)', fontSize: 11.5 }
      },
      graphic: [
        { type: 'text', left: 'center', top: '32%', style: { text: String(dash.mixTotal), fill: '#ffffff', fontSize: 26, fontWeight: 600, textAlign: 'center' } },
        { type: 'text', left: 'center', top: '45%', style: { text: '项目总数（宗）', fill: 'rgba(232,240,255,.55)', fontSize: 11, textAlign: 'center' } }
      ],
      series: [{
        type: 'pie',
        radius: ['54%', '76%'],
        center: ['50%', '42%'],
        avoidLabelOverlap: true,
        itemStyle: { borderColor: '#0a2444', borderWidth: 2, borderRadius: 3 },
        label: { show: false },
        labelLine: { show: false },
        emphasis: { scale: true, scaleSize: 4, label: { show: true, color: '#fff', fontSize: 12, fontWeight: 600, formatter: '{b} {d}%' } },
        data
      }]
    });
  }

  const donut = document.getElementById('homeDonut');
  if (donut) {
    const data = ov.byIndustry.filter((x) => x.n > 0).map((x) => ({
      name: industryMeta(x.industry, state.industries).name,
      value: x.n,
      itemStyle: { color: industryMeta(x.industry, state.industries).color }
    }));
    mk(donut, {
      ...chartBase,
      tooltip: { ...chartBase.tooltip, trigger: 'item', formatter: (p) => `${p.name}<br/>${p.value} 宗（${p.percent}%）` },
      legend: { bottom: 0, icon: 'circle', itemWidth: 8, itemHeight: 8, textStyle: { fontSize: 11.5, color: '#66748c' } },
      series: [
        {
          type: 'pie',
          radius: ['46%', '70%'],
          center: ['50%', '44%'],
          avoidLabelOverlap: true,
          itemStyle: { borderColor: '#fff', borderWidth: 2, borderRadius: 4 },
          label: { show: false },
          emphasis: { label: { show: true, fontSize: 13, fontWeight: 600, formatter: '{b}\n{d}%' } },
          data
        }
      ]
    });
  }

  const onResize = () => charts.forEach((c) => c.resize());
  window.addEventListener('resize', onResize);
  const cleanup = () => {
    window.removeEventListener('resize', onResize);
    charts.forEach((c) => c.dispose());
  };
  return {
    cleanup,
    refresh: async () => {
      const y = window.scrollY;
      cleanup();
      await render(view, { state, navigate, query });
      window.scrollTo(0, y);
    }
  };
}
