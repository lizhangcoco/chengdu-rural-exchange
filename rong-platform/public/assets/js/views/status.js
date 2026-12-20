import { get, post } from '../api.js';
import { esc, num, dateTime, toast, SCOPE_NOTE } from '../ui.js';

export async function render(view) {
  view.innerHTML = '<div class="wrap"><div class="skeleton loading-block" style="height:200px"></div></div>';
  const s = await get('/status', {}, { fresh: true });
  const ok = s.lastStatus === 'ok' || s.lastStatus === 'partial';

  view.innerHTML = `
    <div class="wrap">
      <div class="section-head" style="padding-top:20px">
        <div>
          <h2>数据服务与同步</h2>
          <p>专区数据全部来自成都农交所天府新区交易数据，由后台服务定时抓取、增量入库。本页面向运维与管理人员，公开数据截止时间与同步记录。</p>
        </div>
        <span class="badge ${ok ? 'badge-dealt' : 'badge-danger'}">${ok ? '同步正常' : '同步异常'}</span>
      </div>

      <div class="home-grid">
        <div>
          <div class="panel">
            <div class="panel-head"><h3>数据源</h3><span class="hint">只读采集，不做任何改写</span></div>
            <div class="panel-body" style="padding:0">
              <table class="info-table">
                <tr><th>门户入口</th><td><a href="${esc(s.source.portal)}" target="_blank" rel="noopener" style="color:#0b3382">${esc(s.source.portal)}</a></td></tr>
                <tr><th>数据接口</th><td class="mono">${esc(s.source.api)}</td></tr>
                <tr><th>采集方式</th><td>${esc(s.source.mode || '新平台公告检索')}　区域 ${esc(s.source.region)}</td></tr>
                <tr><th>挂牌数据截止</th><td><b>${esc((s.cutoffs.publish || '—').slice(0, 10))}</b>（源站最新一条挂牌发布时间）</td></tr>
                <tr><th>成交数据截止</th><td><b>${esc((s.cutoffs.deal || '—').slice(0, 10))}</b>（源站最新一条成交公示时间）</td></tr>
                <tr><th>最近同步</th><td><b>${esc(dateTime(s.lastSync))}</b>　状态 <b>${esc(s.lastStatus || '—')}</b></td></tr>
                <tr><th>同步频率</th><td>每 <b>${num(Math.max(1, Math.round((s.schedule?.intervalSeconds || 120) / 60)))}</b> 分钟轮询（抖动 ±${num(s.schedule?.jitterSeconds || 0)} 秒），失败指数退避重试　时区 ${esc(s.timezone)}</td></tr>
                ${s.lastError ? `<tr><th>最近错误</th><td class="small" style="color:#b4412c">${esc(s.lastError)}</td></tr>` : ''}
              </table>
            </div>
          </div>

          <div class="panel" style="margin-top:16px">
            <div class="panel-head"><h3>同步记录</h3><span class="hint">最近 12 次</span></div>
            <div class="panel-body" style="padding:0">
              <div class="table-wrap">
                <table class="table">
                  <thead><tr><th>开始时间</th><th>触发</th><th>状态</th><th class="num">项目</th><th class="num">新增</th><th class="num">成交</th><th class="num">详情</th><th class="num">耗时</th><th>说明</th></tr></thead>
                  <tbody>
                    ${s.runs
                      .map(
                        (r) => `<tr>
                          <td class="small">${esc(dateTime(r.started_at))}</td>
                          <td class="small">${{ poll: '轮询', schedule: '定时', boot: '启动', manual: '手动', cli: '命令行' }[r.trigger_by] || esc(r.trigger_by)}</td>
                          <td><span class="badge ${r.status === 'ok' ? 'badge-dealt' : r.status === 'partial' ? 'badge-open' : 'badge-danger'}">${esc(r.status)}</span></td>
                          <td class="num">${num(r.projects_seen)}</td>
                          <td class="num">${num(r.projects_new)}</td>
                          <td class="num">${num(r.deals_seen)}</td>
                          <td class="num">${num(r.details_ok)}/${num(r.details_ok + r.details_fail)}</td>
                          <td class="num">${r.duration_ms ? `${(r.duration_ms / 1000).toFixed(1)}s` : '—'}</td>
                          <td class="small muted" style="max-width:220px;white-space:normal">${esc(r.message || '—')}</td>
                        </tr>`
                      )
                      .join('')}
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          <div class="panel" style="margin-top:16px">
            <div class="panel-head"><h3>数据处理说明</h3></div>
            <div class="panel-body small" style="line-height:1.9;color:#465268">
              <p class="scope-note" style="margin-top:0">${esc(SCOPE_NOTE)}</p>
              <p><b>项目状态：</b>四类互斥（成交 &gt; 终止 &gt; 挂牌 &gt; 其它），每个项目只归一类，四项合计等于项目总数；挂牌仅统计当前在挂（未成交、未终止）。</p>
              <p><b>面积：</b>源站面积字段未标注单位，按品种与名称识别亩 / ㎡ 并统一折算亩当量；单宗超过 10 万亩视为录入异常，不参与汇总。</p>
              <p><b>价格：</b>源站计价单位编码不统一，按编码、品种与名称语义推断“元/亩/年、元/年、一次性、作价入股总额”等口径，详情页展示原始口径。</p>
              <p><b>街道：</b>依据行政区划代码（第 4 段）识别，缺失时按项目名称与坐落匹配；无法识别的计入“未归属街道”，不参与地图展示。</p>
              <p><b>业态：</b>按项目名称关键词 + 交易品种打标，人工可在后台修正。</p>
              <p class="muted">本平台不修改、不推测源站数据；页面所展示的“数据截止时间”即源站最新数据时间，与同步时间分开呈现，避免造成实时性的误解。</p>
            </div>
          </div>
        </div>

        <div>
          <div class="panel">
            <div class="panel-head"><h3>库内数据量</h3><span class="hint">实时统计</span></div>
            <div class="panel-body">
              <div class="mp-stats" style="margin-top:0">
                <div class="mp-stat"><b>${num(s.counts.projects)}</b><span>项目总数（四类合计）</span></div>
                <div class="mp-stat"><b>${num(s.counts.listed)}</b><span>挂牌项目</span></div>
                <div class="mp-stat"><b>${num(s.counts.dealt)}</b><span>成交项目</span></div>
                <div class="mp-stat"><b>${num(s.counts.terminated)}</b><span>终止项目</span></div>
                <div class="mp-stat"><b>${num(s.counts.other)}</b><span>其它项目</span></div>
                <div class="mp-stat"><b>${num(s.counts.deals)}</b><span>成交公告（条）</span></div>
                <div class="mp-stat"><b>${num(s.counts.investors)}</b><span>投资主体（去重）</span></div>
                <div class="mp-stat"><b>${num(s.counts.policies)}</b><span>政策条目（平台整理）</span></div>
                <div class="mp-stat"><b>${num(s.counts.services)}</b><span>服务事项（平台整理）</span></div>
                <div class="mp-stat"><b>${num(s.counts.demands)}</b><span>机会清单（全部状态）</span></div>
                <div class="mp-stat"><b>${num(s.counts.inquiries || 0)}</b><span>对接申请</span></div>
              </div>
              <p class="small muted" style="margin-top:10px;line-height:1.8">项目按源站项目编号去重，并按四类互斥归类（成交 &gt; 终止 &gt; 挂牌 &gt; 其它），四类合计 = 项目总数；挂牌仅统计当前在挂（未成交、未终止）。成交公告、鉴证公告为公告条数，不与项目数混用；机会清单含草稿与已下架（其中已发布 ${num(s.counts.demandsPublished || 0)} 条）；政策与服务为平台整理条目，不随源站同步。</p>
            </div>
          </div>

          <div class="panel" style="margin-top:16px">
            <div class="panel-head"><h3>手动触发同步</h3></div>
            <div class="panel-body">
              <div class="field">
                <label>管理令牌</label>
                <input class="input" id="admToken" type="password" placeholder="部署时在 .env 配置 ADMIN_TOKEN" />
              </div>
              <button class="btn btn-primary w100 mt-12" id="admSync">立即同步</button>
              <p class="small muted mt-12" style="line-height:1.7">同步为增量抓取：项目列表与成交公示每次全量核对，项目详情按 7 天缓存补全，失败自动重试 3 次并保留历史数据。</p>
              <p class="small mt-12"><a href="/admin.html" target="_blank" rel="noopener" style="color:#0b3382">对接申请与需求审核后台 →</a></p>
            </div>
          </div>
        </div>
      </div>
    </div>
  `;

  document.getElementById('admSync').addEventListener('click', async () => {
    const token = document.getElementById('admToken').value.trim();
    if (!token) return toast('请填写管理令牌', 'err');
    try {
      const r = await post('/admin/sync', {}, { 'x-admin-token': token });
      toast(r.message || '已触发');
    } catch (e) {
      toast(e.message, 'err');
    }
  });
}
