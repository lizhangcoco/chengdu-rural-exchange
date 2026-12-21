import { launch, newPage, init, go, js, tap, tapSel, drag, shot, sleep, closeBrowser } from './lib.mjs';

const BASE = 'http://127.0.0.1:8899';
const OUT = '/tmp/w12/shots';
const results = [];
const ok = (name, pass, info = '') => {
  results.push({ name, pass, info });
  console.log(`${pass ? 'PASS' : 'FAIL'} ${name}${info ? ` | ${info}` : ''}`);
};

async function overflow(c) {
  return js(c, `(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth, body: document.body.scrollWidth }))()`);
}
async function checkOverflow(c, label) {
  const o = await overflow(c);
  ok(`${label} 无横向溢出`, o.sw <= o.iw + 1 && o.body <= o.iw + 1, `scrollWidth=${o.sw} innerWidth=${o.iw}`);
}

async function runViewport(width, height, name) {
  const page = await newPage('about:blank');
  const c = await init(page, { width, height, mobile: true });
  const base = `${BASE}/`;
  console.log(`\n===== ${name} (${width}x${height}) =====`);

  await go(c, base, 2600);
  await checkOverflow(c, `${name} 首页`);
  const chip = await js(c, `(() => { const el = document.querySelector('#topLoc [data-loc-ask]'); if (!el) return null; const r = el.getBoundingClientRect(); return { t: el.textContent.trim(), x: r.x, y: r.y, w: r.width, h: r.height }; })()`);
  ok(`${name} 顶部当前位置入口可见`, !!chip && chip.x >= 0 && chip.y >= 0 && chip.h >= 18, chip ? JSON.stringify(chip) : 'none');

  /* 触屏：点顶部入口 → 地图选点 → 点选 → 拖动微调 → 确认 */
  await tapSel(c, '#topLoc [data-loc-ask]');
  await sleep(2600);
  const pickOpen = await js(c, `!!document.querySelector('.pick-mask')`);
  ok(`${name} 选点弹层打开`, pickOpen);
  const box = await js(c, `(() => { const r = document.querySelector('.pick-map').getBoundingClientRect(); return { x: r.x + r.width * 0.45, y: r.y + r.height * 0.4 }; })()`);
  await tap(c, box.x, box.y);
  await sleep(900);
  await shot(c, `${OUT}/v12-pick-${name}.png`);
  /* 拖动标记微调 40px */
  await drag(c, box.x, box.y, box.x + 40, box.y + 26);
  const coord = await js(c, `document.querySelector('#pickCoord')?.textContent`);
  ok(`${name} 触屏点选与拖动微调生效`, /选点位置/.test(coord || ''), coord || '');
  const okBtnBox = await js(c, `(() => { const el = document.querySelector('[data-pick-ok]'); const r = el.getBoundingClientRect(); return { h: r.height, disabled: el.disabled }; })()`);
  ok(`${name} 确认按钮触控热区 ≥44px`, okBtnBox.h >= 44 && !okBtnBox.disabled, `h=${okBtnBox.h.toFixed(1)}`);
  await tapSel(c, '[data-pick-ok]');
  await sleep(1800);
  const loc = JSON.parse(await js(c, `sessionStorage.getItem('rj.loc.v1')`) || '{}');
  ok(`${name} 选点写入全局位置`, Number.isFinite(loc.lng) && Number.isFinite(loc.lat), `${loc.lng},${loc.lat}`);

  /* 资源地图：常驻标记 + 附近卡片 + 触屏切换半径 */
  await go(c, `${BASE}/#/map`, 4800);
  await checkOverflow(c, `${name} 资源地图`);
  const myLoc = await js(c, `document.querySelectorAll('.my-loc-icon').length`);
  ok(`${name} 地图我的位置常驻`, myLoc > 0, `markers=${myLoc}`);
  await tapSel(c, '#btnMyLoc');
  await sleep(2400);
  const nearCard = await js(c, `(() => { const el = document.querySelector('.map-near-card'); if (!el) return null; return { rows: el.querySelectorAll('.map-near-list a').length, text: el.textContent.replace(/\\s+/g,' ').trim().slice(0,120) }; })()`);
  ok(`${name} 附近资产/项目可点开`, !!nearCard && nearCard.rows > 0, nearCard ? nearCard.text : 'none');
  await shot(c, `${OUT}/v12-map-near-${name}.png`);
  const radiusTap = await tapSel(c, '.map-near-card [data-near-r="1000"]');
  await sleep(1400);
  const stat = await js(c, `document.querySelector('.map-near-card .map-near-stat')?.textContent.replace(/\\s+/g,' ').trim()`);
  ok(`${name} 触屏切换附近半径`, /1 公里内/.test(stat || ''), stat || '');
  const cardBox = await js(c, `(() => { const el = document.querySelector('.map-near-card'); const r = el.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, ih: window.innerHeight }; })()`);
  ok(`${name} 附近卡片不超出视口`, cardBox.bottom <= cardBox.ih + 1 && cardBox.top >= 0, JSON.stringify(cardBox));

  /* 资产底册：附近筛选 + 距离徽标 */
  await go(c, `${BASE}/#/assets`, 3000);
  await checkOverflow(c, `${name} 资产底册`);
  await tapSel(c, '#aNear [data-r="3000"]');
  await sleep(1800);
  const dists = await js(c, `[...document.querySelectorAll('.pcard-badges .mc-pill.blue')].map((e) => e.textContent.trim())`);
  ok(`${name} 资产卡片显示距离`, dists.length > 0, dists.slice(0, 3).join(' / '));
  await shot(c, `${OUT}/v12-assets-near-${name}.png`);

  /* 资产详情 → 地图定位资产 */
  const detailHref = await js(c, `document.querySelector('.pcard-title')?.getAttribute('href')`);
  await js(c, `location.hash = ${JSON.stringify(detailHref || '#/assets')}`);
  await sleep(2600);
  await checkOverflow(c, `${name} 资产详情`);
  const dist = await js(c, `document.querySelector('#aDist')?.textContent.replace(/\\s+/g,' ').trim()`);
  ok(`${name} 资产详情显示距离`, /距当前位置/.test(dist || ''), dist || '');
  const assetMap = await js(c, `[...document.querySelectorAll('.mc-actions a')].map((a) => a.getAttribute('href')).find((h) => h && h.includes('/map?asset='))`);
  await js(c, `location.hash = ${JSON.stringify(assetMap || '#/map')}`);
  await sleep(4200);
  const assetPin = await js(c, `document.querySelectorAll('.asset-pin').length`);
  ok(`${name} 一键回地图定位资产`, assetPin > 0, `pins=${assetPin}`);
  await checkOverflow(c, `${name} 地图资产落点`);

  /* 现场勘察：上报页定位按钮热区 + 选点兜底。
     本地用 127.0.0.1 属于安全上下文，线上为 HTTP；注入 isSecureContext=false 以复现线上无 GPS 行为 */
  await c.send('Page.addScriptToEvaluateOnNewDocument', { source: "Object.defineProperty(window, 'isSecureContext', { get: () => false });" });
  await go(c, `${BASE}/?http=1#/asset/report`, 3000);
  await checkOverflow(c, `${name} 上报页`);
  const locBtn = await js(c, `(() => { const el = document.querySelector('#locBtn'); const r = el.getBoundingClientRect(); return { h: r.height, w: r.width, t: el.textContent.trim() }; })()`);
  ok(`${name} 现场勘察定位按钮热区 ≥44px`, locBtn.h >= 44 && locBtn.w >= 88, JSON.stringify(locBtn));
  await tapSel(c, '#locBtn');
  await sleep(2600);
  const pickOpen2 = await js(c, `!!document.querySelector('.pick-mask')`);
  ok(`${name} 上报页 HTTP 下自动进入地图选点`, pickOpen2);
  await shot(c, `${OUT}/v12-report-pick-${name}.png`);
  if (pickOpen2) {
    const pb = await js(c, `(() => { const r = document.querySelector('.pick-map').getBoundingClientRect(); return { x: r.x + r.width * 0.5, y: r.y + r.height * 0.5 }; })()`);
    await tap(c, pb.x, pb.y);
    await sleep(1200);
    await tapSel(c, '[data-pick-ok]');
    await sleep(2200);
    const nearText = await js(c, `document.querySelector('#locNear')?.textContent.replace(/\\s+/g,' ').trim().slice(0,120)`);
    ok(`${name} 选点后列出附近资产与距离`, /附近|公里|米/.test(nearText || ''), nearText || '');
    await shot(c, `${OUT}/v12-report-near-${name}.png`);
  }

  /* 场景库 / 路演：无溢出，附近控件可用 */
  await go(c, `${BASE}/#/scenes`, 2800);
  await checkOverflow(c, `${name} 场景库`);
  const sNote = await js(c, `document.querySelector('#sNearText')?.textContent.replace(/\\s+/g,' ').trim()`);
  ok(`${name} 场景库附近状态可见`, /距|未获取/.test(sNote || ''), sNote || '');
  await go(c, `${BASE}/#/roadshows`, 2400);
  await checkOverflow(c, `${name} 路演`);

  const errs = c.errors.filter((e) => !/favicon|404 \(Not Found\)|tianditu|500 \(Internal Server Error\)|503 \(Service Unavailable\)/i.test(e));
  ok(`${name} 控制台错误为 0`, errs.length === 0, errs.slice(0, 3).join(' | '));
  c.close();
}

async function main() {
  await launch();
  await runViewport(390, 844, '390');
  await runViewport(768, 1024, '768');
  await runViewport(1024, 768, '1024');
  console.log('\nRESULT', results.filter((r) => r.pass).length + '/' + results.length);
  closeBrowser();
}
main().catch((e) => { console.error('FATAL', e); closeBrowser(); process.exit(1); });
