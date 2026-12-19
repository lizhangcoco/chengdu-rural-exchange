import { get } from '../api.js';
import { esc, num, moneyShort, chartBase, axisStyle, date, toast, kpiCard, caliberBox } from '../ui.js';

export async function render(view) {
  view.innerHTML = '<div class="wrap"><div class="skeleton loading-block" style="height:200px"></div></div>';
  const data = await get('/ledger');
  const k = data.kpis;
  const t = data.totals;
  const cal = data.caliber || {};

  view.innerHTML = `
    <div class="wrap">
      <div class="section-head" style="padding-top:20px">
        <div>
          <h2>盘活台账</h2>
          <p>按街道统计在库项目、成交宗数与成交金额，金额按计价口径拆分（年化租金 / 作价入股），服务月跟踪、季调度、年评估。</p>
        </div>
        <button class="btn btn-ghost btn-sm" id="exportCsv">导出 CSV</button>
      </div>

      <div class="kpi-grid" style="margin-top:0">
        ${[
          { label: '在库交易项目', value: num(k.projectTotal), unit: '宗', foot: `${num(k.subjectTotal)} 个标的 · ${num(k.multiListingGroups)} 个标的多次挂牌`, tip: cal.projectTotal },
          { label: '成交宗数', value: num(k.dealTotal), unit: '宗', foot: `成交率 ${num(k.dealRate, 1)}%`, tip: cal.dealTotal },
          { label: '挂牌面积', value: num(k.areaMu, 0), unit: '亩', foot: `${num(k.areaMissing)} 宗未标注面积，不计入`, tip: cal.areaMu },
          { label: '年化租金成交额', value: moneyShort(k.rentAmount), unit: '元', foot: '元/年、元/亩/年口径合计', tip: cal.rentAmount },
          { label: '作价入股总额', value: moneyShort(k.equityAmount), unit: '元', foot: `${num(k.equityDeals)} 宗 · 与租金不可相加`, tip: cal.equityAmount },
          { label: '可继续对接', value: num(k.projectOpen), unit: '宗', foot: `报名中 ${num(k.signing)} 宗`, tip: cal.projectOpen }
        ].map(kpiCard).join('')}
      </div>
      <p class="range-note"><b>统计范围：</b>挂牌 ${esc(data.range.publishFrom)} 至 ${esc(data.range.publishTo)} · 成交 ${esc(data.range.dealFrom)} 至 ${esc(data.range.dealTo)}（源站发布时间，库内全部历史记录）</p>

      <div class="panel" style="margin-top:18px">
        <div class="panel-head">
          <h3>分街道盘活台账</h3>
          <span class="hint">成交数据截止 ${esc(date(data.cutoff))} · 同步于 ${esc(date(data.updatedAt))}</span>
        </div>
        <div class="panel-body" style="padding:0">
          <div class="table-wrap">
            <table class="table">
              <thead>
                <tr>
                  <th>街道</th><th>重点片区</th><th class="num">在库项目</th><th class="num">覆盖村（社区）</th>
                  <th class="num">挂牌面积（亩）</th><th class="num">成交宗数</th><th class="num">年化租金成交额</th>
                  <th class="num">作价入股总额</th><th class="num">溢价成交（宗）</th><th class="num">可继续对接</th>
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
                      <td class="num">${moneyShort(x.rentAmount)}</td>
                      <td class="num">${moneyShort(x.equityAmount)}</td>
                      <td class="num">${num(x.premiumDeals)}</td>
                      <td class="num">${num(x.open)}</td>
                    </tr>`
                  )
                  .join('')}
              </tbody>
              <tfoot>
                <tr>
                  <td>合计</td><td></td>
                  <td class="num">${num(t.projects)}</td>
                  <td class="num">${num(t.villages)}</td>
                  <td class="num">${num(t.area, 0)}</td>
                  <td class="num">${num(t.deals)}</td>
                  <td class="num">${moneyShort(t.rentAmount)}</td>
                  <td class="num">${moneyShort(t.equityAmount)}</td>
                  <td class="num">${num(t.premiumDeals)}</td>
                  <td class="num">${num(t.open)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      </div>

      <div class="home-grid" style="margin-top:18px">
        <div class="panel">
          <div class="panel-head"><h3>成交走势</h3><span class="hint">按月统计，单位为宗 / 万元（年化租金）</span></div>
          <div class="panel-body" style="padding:6px 8px"><div id="ledgerChart" class="chart-box" style="height:300px"></div></div>
        </div>
        <div class="panel">
          <div class="panel-head"><h3>统计口径说明</h3></div>
          <div class="panel-body small" style="line-height:1.9;color:#465268">
            ${caliberBox([
              { name: '在库交易项目', text: cal.projectTotal },
              { name: '成交宗数', text: cal.dealTotal },
              { name: '挂牌面积', text: cal.areaMu },
              { name: '年化租金成交额', text: cal.rentAmount },
              { name: '作价入股总额', text: cal.equityAmount },
              { name: '溢价成交', text: cal.premiumDeals },
              { name: '其他口径', text: `${k.otherDealCount} 宗投资回报率 / 源站未标注单位的成交公告只计数，不参与金额合计。` }
            ], '展开查看逐项口径')}
            <p class="muted" style="margin-top:10px">后台每 ${num(Math.max(1, Math.round((data.schedule?.intervalSeconds || 1800) / 60)))} 分钟增量同步；源站成交数据截止 ${esc(date(data.cutoff))}。</p>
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
        name: '年化租金成交额',
        type: 'line',
        yAxisIndex: 1,
        smooth: true,
        symbol: 'circle',
        symbolSize: 6,
        lineStyle: { width: 2, color: '#f29225' },
        itemStyle: { color: '#f29225' },
        areaStyle: { color: 'rgba(200,160,74,.12)' },
        data: data.monthly.map((m) => +((m.rent || 0) / 1e4).toFixed(1))
      }
    ]
  });

  document.getElementById('exportCsv').addEventListener('click', () => {
    const head = ['街道', '重点片区', '在库项目', '覆盖村社区', '挂牌面积(亩)', '成交宗数', '年化租金成交额(元)', '作价入股总额(元)', '溢价成交(宗)', '可继续对接'];
    const rows = data.list.map((x) => [x.name, x.zone, x.projects, x.villages, x.area, x.deals, x.rentAmount, x.equityAmount, x.premiumDeals, x.open]);
    rows.push(['合计', '', t.projects, t.villages, t.area, t.deals, t.rentAmount, t.equityAmount, t.premiumDeals, t.open]);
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
