import { get } from '../api.js';
import { esc, num, money, indBadge, statusBadge, imageSrc, date, dateTime, emptyBox, sourceUrl } from '../ui.js';
import { openInquiry } from '../inquiry.js';
import { openPanoramaRequest } from '../pano-request.js';
import { loadPanoramaData, matchPanorama } from '../panorama-data.js';

export async function render(view, { params, state }) {
  view.innerHTML = '<div class="wrap"><div class="skeleton loading-block" style="height:280px"></div></div>';
  let p;
  let panoData = null;
  try {
    [p, panoData] = await Promise.all([get(`/projects/${params.id}`), loadPanoramaData().catch(() => null)]);
  } catch (e) {
    view.innerHTML = `<div class="wrap section">${emptyBox('项目不存在或已下架', e.message)}</div>`;
    return;
  }
  const pano = matchPanorama(panoData, p);
  const asset = await get(`/assets/by-project/${encodeURIComponent(p.zcfxxid)}`).catch(() => null);
  document.title = `${p.xmname} · 成都农交所天府新区数智招商综合服务平台`;
  const d = p.detail || {};
  const parcels = d.parcels || [];
  const images = (p.images?.length ? p.images : d.images?.length ? d.images : []).slice(0, 8);
  const deal = p.deal;

  const timeline = buildTimeline(p, deal);

  view.innerHTML = `
    <div class="wrap">
      <div class="crumbs"><a href="#/">首页</a> / <a href="#/projects">交易项目</a> / <span class="muted">${esc(p.xmbh || p.zcfxxid)}</span></div>

      <div class="detail-grid">
        <div>
          <div class="gallery">
            <div class="gallery-main" id="galleryMain">
              ${images.length ? `<img src="${imageSrc(images[0])}" alt="${esc(p.xmname)}" onerror="this.parentNode.innerHTML='<span class=ph>暂无实景图片</span>'" />` : '<span class="ph">暂无实景图片</span>'}
            </div>
            ${
              images.length > 1
                ? `<div class="gallery-thumbs" id="galleryThumbs">
                    ${images.map((src, i) => `<button data-src="${esc(src)}" class="${i === 0 ? 'active' : ''}"><img src="${imageSrc(src)}" loading="lazy" alt="实景 ${i + 1}" /></button>`).join('')}
                  </div>`
                : ''
            }
          </div>

          <div class="panel" style="margin-top:16px">
            <div class="panel-body">
              <div class="flex center gap-8" style="flex-wrap:wrap">
                ${indBadge(p.industry, state.industries)}
                ${statusBadge(p)}
                ${p.listingCount > 1 ? `<span class="badge badge-ghost">共 ${num(p.listingCount)} 次挂牌</span>` : ''}
                <span class="badge badge-ghost">${esc(p.zcgltypeName)}</span>
                ${p.is_key ? '<span class="badge badge-key">重点推荐</span>' : ''}
              </div>
              <h1 class="detail-title" style="margin-top:10px">${esc(p.xmname)}</h1>
              <div class="row-meta" style="font-size:var(--fs-xs)">
                <span>${esc(p.street || '—')}${p.village ? ` · ${esc(p.village)}` : ''}</span>
                <span>项目编号 ${esc(p.xmbh || '—')}</span>
                <span>发布 ${esc(date(p.publish_at))}</span>
              </div>
            </div>
          </div>

          <div class="panel" style="margin-top:16px">
            <div class="panel-head"><h3>挂牌信息</h3><span class="hint">数据来源：成都农交所天府新区交易数据</span></div>
            <div class="panel-body" style="padding:0">
              <table class="info-table">
                <tr><th>挂牌价格</th><td><b style="font-size:var(--fs-lg);color:#0b3382">${p.price ? `${num(p.price)} ${esc(p.price_unit)}` : '价格面议'}</b>${d.deposit ? `<span class="muted small">（保证金 ${num(d.deposit)} 元）</span>` : ''}</td></tr>
                <tr><th>流转期限</th><td>${p.term_years ? `${num(p.term_years)} 年` : '—'}${d.payMode ? `<span class="muted small">（${esc(d.payMode)}）</span>` : ''}</td></tr>
                <tr><th>标的面积</th><td>${p.area ? `${num(p.area, 2)} ${esc(p.area_unit)}` : '—'}${p.area_unit === '㎡' && p.area_mu ? `<span class="muted small">（约 ${num(p.area_mu, 2)} 亩）</span>` : ''}</td></tr>
                <tr><th>转出方</th><td>${esc(p.owner_name || '—')}<span class="muted small"> · ${esc(p.owner_type || '')}</span></td></tr>
                <tr><th>坐落</th><td>${esc(p.address || '—')}${p.geo ? `<span class="muted small">（${p.geo.precision === 'manual' ? '坐标已人工校准' : p.geo.precision === 'community' ? '坐标为社区级近似' : '坐标为街道中心，位置待核'}）</span>` : ''}
                  <div class="loc-map-link">
                    <a class="btn btn-ghost btn-sm" href="#/map?project=${encodeURIComponent(p.zcfxxid)}">在地图上查看</a>
                    ${asset?.item ? `<a class="btn btn-ghost btn-sm" href="#/asset/${encodeURIComponent(asset.item.code)}">资产底册 ${esc(asset.item.code)}</a>` : ''}
                    ${pano ? `<a class="btn btn-ghost btn-sm" href="#/panorama/${encodeURIComponent(p.zcfxxid)}">全景看地</a>` : ''}
                    <button type="button" class="btn btn-ghost btn-sm" id="applyPano">申请全景拍摄</button>
                    ${p.geo ? '' : '<span class="muted small">暂无坐标，将定位到街道中心并标注“位置待核”</span>'}
                  </div>
                </td></tr>
                <tr><th>报名时间</th><td>${dateTime(p.apply_start)} 至 ${dateTime(p.apply_end)}</td></tr>
                <tr><th>竞价时间</th><td>${dateTime(p.bid_start)} 至 ${dateTime(p.bid_end)}</td></tr>
                ${d.bidStep ? `<tr><th>加价幅度</th><td>${num(d.bidStep)}</td></tr>` : ''}
                ${deal ? `<tr><th>成交信息</th><td>竞得人 <b>${esc(deal.winner || '—')}</b>　成交价 ${deal.deal_price ? num(deal.deal_price) : '—'} ${esc(deal.price_unit)}</td></tr>` : ''}
              </table>
            </div>
          </div>

          ${
            p.listings && p.listings.length > 1
              ? `<div class="panel" style="margin-top:16px">
                  <div class="panel-head"><h3>同一标的挂牌记录</h3><span class="hint">共 ${num(p.listings.length)} 次挂牌，均保留原始公告</span></div>
                  <div class="panel-body tight">
                    <div class="list-rows">
                      ${p.listings
                        .map(
                          (l) => `<a class="row-item" href="#/project/${esc(l.zcfxxid)}">
                            <div class="row-main">
                              <span class="row-title">项目编号 ${esc(l.xmbh || '—')}</span>
                              <div class="row-meta">
                                <span>发布 ${esc(date(l.publish_at))}</span>
                                <span>${l.has_deal ? '已成交' : esc(l.status || '—')}</span>
                              </div>
                            </div>
                            <div class="row-side"><span class="row-amount">${l.price ? `${num(l.price)} <small>${esc(l.price_unit || '')}</small>` : '面议'}</span></div>
                          </a>`
                        )
                        .join('')}
                    </div>
                  </div>
                </div>`
              : ''
          }

          ${
            p.announcements && p.announcements.length
              ? `<div class="panel" style="margin-top:16px">
                  <div class="panel-head"><h3>公告明细</h3><span class="hint">共 ${num(p.announcements.length)} 条，逐条保留源站链接</span></div>
                  <div class="panel-body tight">
                    <div class="list-rows">
                      ${p.announcements
                        .map(
                          (a) => `<a class="row-item" href="${esc(a.source_url || '#')}" target="_blank" rel="noopener noreferrer">
                            <div class="row-main">
                              <span class="row-title">${esc(a.category_name || '公告')} · ${esc(a.title || '')}</span>
                              <div class="row-meta">
                                <span>发布 ${esc(date(a.publish_at))}</span>
                                <span>分类 ${esc(a.category || '—')}</span>
                              </div>
                            </div>
                            <div class="row-side"><span class="row-amount small">源站公告 →</span></div>
                          </a>`
                        )
                        .join('')}
                    </div>
                  </div>
                </div>`
              : ''
          }

          ${
            parcels.length
              ? `<div class="panel" style="margin-top:16px">
                  <div class="panel-head"><h3>地块与四至</h3><span class="hint">${parcels.length} 个地块</span></div>
                  <div class="panel-body" style="padding:0">
                    ${parcels
                      .map(
                        (t) => `<table class="info-table">
                          <tr><th>地块名称</th><td>${esc(t.name || '—')}</td></tr>
                          <tr><th>坐落</th><td>${esc(t.address || '—')}</td></tr>
                          <tr><th>面积</th><td>${t.area ? `${num(t.area, 2)} 亩` : '—'}</td></tr>
                          <tr><th>四至</th><td class="small">东：${esc(t.east || '—')}<br/>南：${esc(t.south || '—')}<br/>西：${esc(t.west || '—')}<br/>北：${esc(t.north || '—')}</td></tr>
                        </table>`
                      )
                      .join('<div class="hr-dashed"></div>')}
                  </div>
                </div>`
              : ''
          }

          ${
            d.notice
              ? `<div class="panel" style="margin-top:16px">
                  <div class="panel-head"><h3>挂牌公告要点</h3><span class="hint">摘自源站公告，以正式公告为准</span></div>
                  <div class="panel-body">
                    <div class="notice" id="notice">${esc(d.notice)}</div>
                    <button class="btn btn-quiet btn-sm mt-12" id="noticeToggle">展开全文</button>
                  </div>
                </div>`
              : ''
          }

        </div>

        <aside>
          <div class="side-card">
            <div class="side-body">
              <div class="small muted">项目联系人</div>
              <div class="contact-name">${esc(d.contact || '天府新区农交所服务专员')}</div>
              <div class="contact-line">成都农村产权交易所天府新区分公司</div>
              <div class="flex gap-8 mt-12">
                <button class="btn btn-ghost btn-sm" style="flex:1" id="bookVisit">在线对接</button>
                <a class="btn btn-quiet btn-sm pd-ext" style="flex-basis:100%" href="${sourceUrl(p)}" target="_blank" rel="noopener noreferrer">进入交易系统</a>
              </div>
            </div>
          </div>

          <div class="side-card">
            <div class="panel-head"><h3>交易进度</h3></div>
            <div class="side-body">
              <div class="timeline">
                ${timeline
                  .map(
                    (t) => `<div class="timeline-item ${t.done ? 'done' : ''}">
                      <b>${esc(t.title)}</b><span>${esc(t.time || '—')}</span>
                    </div>`
                  )
                  .join('')}
              </div>
            </div>
          </div>

          <div class="side-card">
            <div class="panel-head"><h3>交易与服务提示</h3></div>
            <div class="side-body">
              <ul class="admit-list" style="line-height:1.8">
                <li>集体作为转出方的项目免收交易服务费</li>
                <li>土地经营权服务费按一年期租金计费</li>
                <li>签约使用国家部委示范文本（GF—2021—2606 / 2607）</li>
                <li>通过平台盘活的闲置资产可申请省级补贴（拟出台）</li>
              </ul>
              <a class="btn btn-quiet btn-sm w100 mt-12" href="#/policies">查看政策依据</a>
            </div>
          </div>

          <div class="side-card">
            <div class="panel-head"><h3>数据来源与同步</h3></div>
            <div class="side-body small muted" style="line-height:1.8">
              <div>数据来源：成都农交所天府新区交易数据</div>
              <div>源站编号：${esc(p.zcfxxid)}</div>
              <div>入库时间：${esc(dateTime(p.updated_at))}</div>
              <div>页面数据每日定时同步，公告与成交结果以源站正式发布为准。</div>
            </div>
          </div>

          ${
            p.similar?.length
              ? `<div class="side-card">
                  <div class="panel-head"><h3>同街道同类项目</h3><a class="more" href="#/projects?street=${esc(p.street_code)}&industry=${esc(p.industry)}">更多 →</a></div>
                  <div class="side-body" style="padding:4px 8px 8px">
                    <div class="list-rows">
                      ${p.similar
                        .map(
                          (s) => `<a class="row-item" href="#/project/${esc(s.zcfxxid)}">
                            <div class="row-main"><span class="row-title">${esc(s.xmname)}</span>
                              <div class="row-meta"><span>${esc(s.street)}</span><span>${s.area ? `${num(s.area, 1)} ${esc(s.area_unit)}` : '—'}</span></div>
                            </div>
                            <div class="row-side"><span class="row-amount">${s.price ? num(s.price) : '面议'} <small>${esc(s.price_unit || '')}</small></span></div>
                          </a>`
                        )
                        .join('')}
                    </div>
                  </div>
                </div>`
              : ''
          }
        </aside>
      </div>
    </div>
  `;

  const thumbs = document.getElementById('galleryThumbs');
  if (thumbs) {
    thumbs.addEventListener('click', (e) => {
      const b = e.target.closest('button[data-src]');
      if (!b) return;
      document.querySelectorAll('#galleryThumbs button').forEach((x) => x.classList.remove('active'));
      b.classList.add('active');
      document.getElementById('galleryMain').innerHTML = `<img src="${imageSrc(b.dataset.src)}" alt="实景" />`;
    });
  }

  const nt = document.getElementById('noticeToggle');
  if (nt) {
    nt.addEventListener('click', () => {
      const n = document.getElementById('notice');
      n.classList.toggle('expanded');
      nt.textContent = n.classList.contains('expanded') ? '收起' : '展开全文';
    });
  }

  document.getElementById('bookVisit').addEventListener('click', () => {
    openInquiry({
      source: '项目详情',
      projectId: p.zcfxxid,
      projectName: p.xmname,
      defaultMessage: `我希望了解该项目（编号 ${p.xmbh || p.zcfxxid}）的看地时间、周边配套、租金支付方式与报名条件。`
    });
  });

  document.getElementById('applyPano')?.addEventListener('click', () => {
    openPanoramaRequest({
      projectId: p.zcfxxid,
      projectName: p.xmname,
      xmbh: p.xmbh || '',
      source: '项目详情'
    });
  });
  return {
    cleanup: () => { document.title = '成都农交所天府新区数智招商综合服务平台'; },
    refresh: async () => {
      const y = window.scrollY;
      await render(view, { params, state });
      window.scrollTo(0, y);
    }
  };
}

function buildTimeline(p, deal) {
  const items = [];
  const fmt = (s) => (s ? dateTime(s) : '');
  items.push({ title: '挂牌发布', time: fmt(p.publish_at), done: true });
  if (p.apply_start || p.apply_end) items.push({ title: '报名期', time: `${fmt(p.apply_start)} — ${fmt(p.apply_end)}`, done: true });
  if (p.bid_start || p.bid_end) items.push({ title: '竞价', time: `${fmt(p.bid_start)} — ${fmt(p.bid_end)}`, done: true });
  if (deal) items.push({ title: '成交确认', time: fmt(deal.deal_at), done: true });
  else if (p.status === '已结束') items.push({ title: '挂牌结束（未成交，可继续对接）', time: '', done: false });
  else items.push({ title: '待成交', time: '', done: false });
  items.push({ title: '合同签订与交割', time: '由平台全程帮办', done: !!deal });
  return items;
}
