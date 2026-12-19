import { get } from '../api.js';
import { esc, num, money, moneyShort, chartBase, axisStyle, date, toast } from '../ui.js';

export async function render(view) {
  view.innerHTML = '<div class="wrap"><div class="skeleton loading-block" style="height:200px"></div></div>';
  const data = await get('/ledger');
  const totals = data.list.reduce(
    (a, x) => ({
      projects: a.projects + x.projects,
      deals: a.deals + x.deals,
      dealAmount: a.dealAmount + x.dealAmount,
      gain: a.gain + x.gain,
      area: a.area + x.area,
      villages: a.villages + x.villages
    }),
    { projects: 0, deals: 0, dealAmount: 0, gain: 0, area: 0, villages: 0 }
  );
  const avgPremium = data.avgPremium || 0;
  const maxProjects = Math.max(1, ...data.list.map((x) => x.projects));

  view.innerHTML = `
    <div class="wrap">
      <div class="section-head" style="padding-top:20px">
        <div>
          <h2>盘活台账</h2>
          <p>以盘活台账为基础，按季度统计在库项目数、成交宗数、成交规模、溢价率与集体增收额，服务月跟踪、季调度、年评估。</p>
        </div>
        <button class="btn btn-ghost btn-sm" id="exportCsv">导出 CSV</button>
      </div>

      <div class="kpi-grid" style="margin-top:0">
        <div class="kpi"><div class="kpi-label">在库项目</div><div class="kpi-value">${num(totals.projects)}<small>宗</small></div><div class="kpi-foot">覆盖 ${num(totals.villages)} 个村（社区）</div></div>
        <div class="kpi"><div class="kpi-label">成交宗数</div><div class="kpi-value">${num(totals.deals)}<small>宗</small></div><div class="kpi-foot">成交率 ${totals.projects ? num((totals.deals / totals.projects) * 100, 1) : 0}%</div></div>
        <div class="kpi"><div class="kpi-label">挂牌面积</div><div class="kpi-value">${num(totals.area, 0)}<small>亩</small></div><div class="kpi-foot">含农用地、林地、水域与资产折算</div></div>
        <div class="kpi"><div class="kpi-label">成交规模</div><div class="kpi-value">${moneyShort(totals.dealAmount)}</div><div class="kpi-foot">源站口径合计</div></div>
        <div class="kpi"><div class="kpi-label">平均溢价幅度</div><div class="kpi-value">${num(avgPremium, 1)}<small>%</small></div><div class="kpi-foot">有溢价成交项目口径</div></div>
        <div class="kpi"><div class="kpi-label">溢价增收测算</div><div class="kpi-value">${moneyShort(totals.gain)}</div><div class="kpi-foot">成交价高于挂牌价部分</div></div>
      </div>

      <div class="panel" style="margin-top:18px">
        <div class="panel-head">
          <h3>分街道盘活台账</h3>
          <span class="hint">数据截止 ${esc(date(data.cutoff))} · 同步于 ${esc(date(data.updatedAt))}</span>
        </div>
        <div class="panel-body" style="padding:0">
          <div class="table-wrap">
            <table class="table">
              <thead>
                <tr>
                  <th>街道</th><th>重点片区</th><th class="num">在库项目</th><th class="num">覆盖村（社区）</th>
                  <th class="num">挂牌面积（亩）</th><th class="num">成交宗数</th><th class="num">成交规模</th>
                  <th class="num">平均溢价</th><th class="num">溢价增收测算</th><th>项目量</th>
                </tr>
              </thead>
              <tbody>
                ${data.list
                  .map(
                    (x) => `<tr>
                      <td><a href="#/projects?street=${esc(x.code)}" style="font-weight:500">${esc(x.name)}</a></td>
                      <td class="muted small">${esc((x.zone || '').split(' / ')[0])}</td>
                      <td class="num">${num(x.projects)}</td>
                      <td class="num">${num(x.villages)}</td>
                      <td class="num">${num(x.area, 0)}</td>
                      <td class="num">${num(x.deals)}</td>
                      <td class="num">${moneyShort(x.dealAmount)}</td>
                      <td class="num">${x.avgPremium ? `${num(x.avgPremium, 1)}%` : '—'}</td>
                      <td class="num">${moneyShort(x.gain)}</td>
                      <td><div class="bar-cell"><span class="bar"><i style="width:${(x.projects / maxProjects) * 100}%"></i></span></div></td>
                    </tr>`
                  )
                  .join('')}
              </tbody>
              <tfoot>
                <tr>
                  <td>合计</td><td></td>
                  <td class="num">${num(totals.projects)}</td>
                  <td class="num">${num(totals.villages)}</td>
                  <td class="num">${num(totals.area, 0)}</td>
                  <td class="num">${num(totals.deals)}</td>
                  <td class="num">${moneyShort(totals.dealAmount)}</td>
                  <td class="num">${num(avgPremium, 1)}%</td>
                  <td class="num">${moneyShort(totals.gain)}</td>
                  <td></td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      </div>

      <div class="home-grid" style="margin-top:18px">
        <div class="panel">
          <div class="panel-head"><h3>成交走势</h3><span class="hint">按月统计，单位为宗 / 万元</span></div>
          <div class="panel-body" style="padding:6px 8px"><div id="ledgerChart" class="chart-box" style="height:300px"></div></div>
        </div>
        <div class="panel">
          <div class="panel-head"><h3>统计口径说明</h3></div>
          <div class="panel-body small" style="line-height:1.9;color:#465268">
            <p><b>在库项目数：</b>指已进入平台交易项目库的挂牌项目宗数，按源站项目编号去重。</p>
            <p><b>成交宗数：</b>取源站成交公示记录，与项目库按项目 ID 关联。</p>
            <p><b>成交规模：</b>按源站成交价原值合计。源站对农用地多为“元/亩/年”、对资产多为“元/年”、作价入股为“总额”，口径不一，合计值仅反映规模量级，不能直接作为财政或审计口径的成交金额。</p>
            <p><b>溢价率：</b>（成交价－挂牌价）÷ 挂牌价，仅对同一计价口径的挂牌与成交价计算；平均溢价幅度取有溢价成交项目的算术平均。</p>
            <p><b>溢价增收测算：</b>成交价高于挂牌价部分的金额合计（元/亩/年项目按面积折算年化），用于衡量平台价格发现带来的集体增收，属测算值，最终以合同与结算为准。</p>
            <p class="muted">数据每日 06:30 / 11:30 / 16:30 / 21:30 自动同步；源站挂牌数据截止 ${esc(date(data.cutoff))}。</p>
          </div>
        </div>
      </div>
    </div>
  `;

  const el = document.getElementById('ledgerChart');
  const chart = window.echarts.init(el);
  const months = data.monthly.map((m) => m.m);
  chart.setOption({
    ...chartBase,
    grid: { left: 46, right: 48, top: 34, bottom: 34 },
    tooltip: { ...chartBase.tooltip, trigger: 'axis' },
    legend: { top: 0, right: 0, icon: 'circle', itemWidth: 8, itemHeight: 8, textStyle: { fontSize: 11.5, color: '#66748c' } },
    xAxis: { type: 'category', data: months, ...axisStyle({ splitLine: { show: false } }) },
    yAxis: [
      { type: 'value', name: '宗', nameTextStyle: { fontSize: 11, color: '#8494ad' }, ...axisStyle() },
      { type: 'value', name: '万元', nameTextStyle: { fontSize: 11, color: '#8494ad' }, ...axisStyle(), splitLine: { show: false } }
    ],
    series: [
      {
        name: '成交宗数',
        type: 'bar',
        barWidth: 14,
        itemStyle: { borderRadius: [4, 4, 0, 0], color: '#0b3382' },
        data: data.monthly.map((m) => m.n)
      },
      {
        name: '成交规模',
        type: 'line',
        yAxisIndex: 1,
        smooth: true,
        symbol: 'circle',
        symbolSize: 6,
        lineStyle: { width: 2, color: '#f29225' },
        itemStyle: { color: '#f29225' },
        areaStyle: { color: 'rgba(200,160,74,.12)' },
        data: data.monthly.map((m) => +((m.amount || 0) / 1e4).toFixed(1))
      }
    ]
  });

  document.getElementById('exportCsv').addEventListener('click', () => {
    const head = ['街道', '重点片区', '在库项目', '覆盖村社区', '挂牌面积(亩)', '成交宗数', '成交规模(元)', '平均溢价(%)', '溢价增收测算(元)'];
    const rows = data.list.map((x) => [x.name, x.zone, x.projects, x.villages, x.area, x.deals, x.dealAmount, x.avgPremium || '', x.gain]);
    rows.push(['合计', '', totals.projects, totals.villages, totals.area, totals.deals, totals.dealAmount, avgPremium.toFixed(2), totals.gain]);
    const csv = `\uFEFF${[head, ...rows].map((r) => r.map((c) => `"${String(c ?? '').replace(/"/g, '""')}"`).join(',')).join('\n')}`;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    a.download = `天府新区盘活台账-${date(new Date().toISOString())}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
    toast('台账已导出');
  });

  const onResize = () => chart.resize();
  window.addEventListener('resize', onResize);
  return () => {
    window.removeEventListener('resize', onResize);
    chart.dispose();
  };
}
