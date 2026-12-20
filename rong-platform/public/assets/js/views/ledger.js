import { get } from '../api.js';
import { esc, num, moneyShort, chartBase, axisStyle, date, toast, kpiCard, caliberBox } from '../ui.js';

export async function render(view) {
  view.innerHTML = '<div class="wrap"><div class="skeleton loading-block" style="height:200px"></div></div>';
  const data = await get('/ledger');
  const k = data.kpis;
  const t = data.totals;
  const cal = data.caliber || {};
  const span = (a, b) => (a && b ? `${a} 至 ${b}` : '暂无数据');

  view.innerHTML = `
    <div class="wrap">
      <div class="section-head" style="padding-top:20px">
        <div>
          <h2>盘活台账</h2>
          <p>按街道统计在库项目、成交宗数与成交金额，金额按计价口径拆分（年化租金 / 作价入股），服务月跟踪、季调度、年评估。</p>
        </div>
        <button class="btn btn-ghost btn-sm" id="exportCsv">导出 CSV</button>
      </div>

      <div class="kpi-grid seven" style="margin-top:0">
        ${[
          { label: '项目总数', value: num(k.projectTotal), unit: '宗', foot: [`挂牌 ${num(k.listed)} 宗`, `成交 ${num(k.dealt)} 宗`], tip: cal.projectTotal },
          { label: '挂牌项目', value: num(k.listed), unit: '宗', foot: [`挂牌公告 ${num(k.annListing)} 条`, '按项目编号去重'], tip: cal.listed },
          { label: '成交项目', value: num(k.dealt), unit: '宗', foot: [`报名中 ${num(k.signing)} 宗`, `可对接 ${num(k.projectOpen)} 宗`], tip: cal.dealt },
          { label: '鉴证项目', value: num(k.certified), unit: '宗', foot: [`鉴证公告 ${num(k.annCert)} 条`, `覆盖 ${num(k.certified)}/${num(k.projectTotal)} 宗`], tip: cal.certified },
          { label: '终止项目', value: num(k.terminated), unit: '宗', foot: [`终止公告 ${num(k.annTerminated)} 条`, `覆盖 ${num(k.terminated)}/${num(k.projectTotal)} 宗`], tip: cal.terminated },
          { label: '投资主体', value: num(k.investors), unit: '家', foot: [`覆盖 ${esc(k.winnerCoverage)} 条成交`, `按受让方去重 ${num(k.investors)} 家`], tip: cal.investors },
          { label: '近 30 天新增', value: num(k.newProjects30), unit: '宗', foot: ['按源站发布时间统计', k.projectTotal ? `占项目总数 ${((k.newProjects30 / k.projectTotal) * 100).toFixed(1)}%` : '暂无数据'], tip: cal.newProjects30 }
        ].map(kpiCard).join('')}
      </div>
      <p class="range-note"><b>统计范围：</b>项目 ${esc(span(data.range.publishFrom, data.range.publishTo))} · 成交 ${esc(span(data.range.dealFrom, data.range.dealTo))}（按 projects.publish_at / deals.deal_at 的 MIN/MAX 实时计算）</p>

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
                  <th class="num">作价入股总额</th><th class="num">可继续对接</th>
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
                  <td class="num">${num(t.open)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      </div>

      <div class="home-grid" style="margin-top:18px;align-items:start">
        <div class="panel">
          <div class="panel-head"><h3>成交走势</h3><span class="hint">按月统计，单位为宗 / 万元（年化租金）</span></div>
          <div class="panel-body" style="padding:6px 8px"><div id="ledgerChart" class="chart-box" style="height:300px"></div></div>
        </div>
        <div class="panel">
          <div class="panel-head"><h3>统计口径说明</h3></div>
          <div class="panel-body small" style="line-height:1.9;color:#465268">
            ${caliberBox([
              { name: '项目总数', text: cal.projectTotal },
              { name: '挂牌项目', text: cal.listed },
              { name: '成交项目', text: cal.dealt },
              { name: '终止项目', text: cal.terminated },
              { name: '投资主体', text: cal.investors },
              { name: '公告明细', text: `${cal.announcements}当前挂牌 ${num(k.annListing)} 条、成交公示 ${num(k.annDealNotice)} 条、成交公告 ${num(k.annDeal)} 条、鉴证 ${num(k.annCert)} 条、终止 ${num(k.annTerminated)} 条、变更 ${num(k.annChanged)} 条。` },
              { name: '数据完整度（不作 KPI）', text: `面积覆盖 ${k.areaCoverage} 宗；成交金额覆盖 ${k.amountCoverage} 宗；受让方覆盖 ${k.winnerCoverage} 条。${cal.areaMu}` }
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
    const head = ['街道', '重点片区', '在库项目', '覆盖村社区', '挂牌面积(亩)', '成交宗数', '年化租金成交额(元)', '作价入股总额(元)', '可继续对接'];
    const rows = data.list.map((x) => [x.name, x.zone, x.projects, x.villages, x.area, x.deals, x.rentAmount, x.equityAmount, x.open]);
    rows.push(['合计', '', t.projects, t.villages, t.area, t.deals, t.rentAmount, t.equityAmount, t.open]);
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
