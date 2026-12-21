import { launch, newPage, init, go, js, tap, tapSel, click, shot, sleep, closeBrowser } from './lib.mjs';

const BASE = 'http://127.0.0.1:8899';
const OUT = '/tmp/w12/shots';
const results = [];
const ok = (name, pass, info = '') => {
  results.push({ name, pass, info });
  console.log(`${pass ? 'PASS' : 'FAIL'} ${name}${info ? ` | ${info}` : ''}`);
};

async function main() {
  await launch();
  const page = await newPage('about:blank');
  const c = await init(page, { width: 1440, height: 900 });

  /* 1. 首页顶部状态条：未定位 */
  await go(c, `${BASE}/`, 2600);
  const chip0 = await js(c, `document.querySelector('#topLoc')?.textContent.trim()`);
  ok('顶部显示获取当前位置入口', /获取当前位置/.test(chip0 || ''), chip0);

  /* 2. 点击 → HTTP 无安全上下文时打开地图选点 */
  await tapSel(c, '#topLoc [data-loc-ask]');
  await sleep(2600);
  const pickShown = await js(c, `!!document.querySelector('.pick-mask') && !document.querySelector('.pick-map').hidden`);
  ok('地图选点弹层打开', pickShown);
  await shot(c, `${OUT}/v12-pick-open-1440.png`);

  /* 3. 点选地图中部 → 反查 → 确认 */
  const box = await js(c, `(() => { const r = document.querySelector('.pick-map').getBoundingClientRect(); return { x: r.x + r.width * 0.52, y: r.y + r.height * 0.46 }; })()`);
  await click(c, box.x, box.y);
  await sleep(1800);
  const coord = await js(c, `document.querySelector('#pickCoord')?.textContent`);
  const addr = await js(c, `document.querySelector('#pickAddr')?.textContent`);
  ok('选点后显示坐标与反查地址', /选点位置/.test(coord || '') && !!addr, `${coord} | ${addr}`);
  await tapSel(c, '[data-pick-ok]');
  await sleep(2200);
  const stored = await js(c, `sessionStorage.getItem('rj.loc.v1')`);
  const chip1 = await js(c, `document.querySelector('#topLoc')?.textContent.replace(/\\s+/g,' ').trim()`);
  ok('选点结果写入全局当前位置', !!stored && /当前位置/.test(chip1 || ''), chip1);
  const loc = JSON.parse(stored || '{}');
  ok('全局位置含 lng/lat/source', Number.isFinite(loc.lng) && Number.isFinite(loc.lat) && loc.source === 'pick', `${loc.lng},${loc.lat},${loc.source}`);

  /* 4. 资源地图：常驻我的位置 + 附近卡片 */
  await go(c, `${BASE}/#/map`, 5200);
  const myLoc = await js(c, `document.querySelectorAll('.my-loc-icon').length`);
  ok('资源地图常驻我的位置标记', myLoc > 0, `markers=${myLoc}`);
  await tapSel(c, '#btnMyLoc');
  await sleep(2600);
  const near = await js(c, `(() => { const el = document.querySelector('.map-near-card'); if (!el) return null; return { text: el.textContent.replace(/\\s+/g,' ').trim().slice(0, 240), assets: el.querySelectorAll('.map-near-list').length, links: el.querySelectorAll('.map-near-list a').length }; })()`);
  ok('我的位置附近卡片列出资产与项目', !!near && near.links > 0, near ? near.text : 'no card');
  await shot(c, `${OUT}/v12-map-near-1440.png`);

  /* 5. 资产底册：附近筛选 + 距离徽标 */
  await go(c, `${BASE}/#/assets`, 3000);
  const nearChips = await js(c, `[...document.querySelectorAll('#aNear .chip')].map((b) => ({ t: b.textContent.trim(), dis: b.disabled }))`);
  ok('资产底册附近筛选可用（已定位）', nearChips.length >= 4 && nearChips.every((x) => !x.dis), JSON.stringify(nearChips));
  await tapSel(c, '#aNear [data-r="3000"]');
  await sleep(1800);
  const dists = await js(c, `[...document.querySelectorAll('.pcard-badges .mc-pill.blue')].map((e) => e.textContent.trim())`);
  const sorted = await js(c, `(() => { const v = [...document.querySelectorAll('.pcard-meta')].length; return v; })()`);
  ok('卡片显示距当前位置距离', dists.length > 0, dists.slice(0, 5).join(' / '));
  const nums = await js(c, `[...document.querySelectorAll('.pcard-badges .mc-pill.blue')].map((e) => { const m = e.textContent.match(/([\\d.]+)\\s*(米|公里)/); return m ? (m[2] === '米' ? +m[1] : +m[1] * 1000) : null; })`);
  const asc = nums.every((n, i) => i === 0 || n == null || nums[i - 1] == null || n >= nums[i - 1]);
  ok('附近结果按距离由近到远', asc, nums.slice(0, 6).join(','));
  await shot(c, `${OUT}/v12-assets-near-1440.png`);

  /* 6. 资产详情：距离 + 一键回地图定位该资产 */
  await js(c, `document.querySelector('.pcard-title').click()`);
  await sleep(2400);
  const dText = await js(c, `document.querySelector('#aDist')?.textContent.replace(/\\s+/g,' ').trim()`);
  ok('资产详情显示距当前位置', /距当前位置/.test(dText || ''), dText);
  const mapHref = await js(c, `[...document.querySelectorAll('.mc-actions a')].map((a) => a.getAttribute('href')).find((h) => h && h.includes('/map?asset='))`);
  ok('资产详情地图链接带资产坐标', !!mapHref && /lng=/.test(mapHref), mapHref || '');
  await shot(c, `${OUT}/v12-asset-detail-1440.png`);
  await js(c, `location.hash = ${JSON.stringify(mapHref || '#/map')}`);
  await sleep(4200);
  const pin = await js(c, `document.querySelectorAll('.asset-pin').length`);
  const popup = await js(c, `document.querySelector('.leaflet-popup-content')?.textContent.replace(/\\s+/g,' ').trim().slice(0,160)`);
  ok('地图按资产坐标落点并可反查', pin > 0 && /资产/.test(popup || ''), popup || '');
  await shot(c, `${OUT}/v12-map-asset-1440.png`);

  /* 7. 项目详情：地图入口带项目坐标 */
  const mp = await (await fetch(`${BASE}/api/map/projects`)).json();
  const proj = (() => { const p = mp.points.find((x) => x.hasCoord && x.precision === 'community') || mp.points.find((x) => x.hasCoord); return { id: p.id, lat: p.lat, lng: p.lng }; })();
  await js(c, `location.hash = '#/project/${proj.id}'`);
  await sleep(3000);
  const projHref = await js(c, `[...document.querySelectorAll('.loc-map-link a')].map((a) => a.getAttribute('href')).find((h) => h && h.includes('/map?project='))`);
  ok('项目详情地图入口带项目坐标', !!projHref && /lat=/.test(projHref) && /lng=/.test(projHref), projHref || '');
  const projDist = await js(c, `document.querySelector('.loc-in')?.textContent.replace(/\\s+/g,' ').trim()`);
  ok('项目详情显示距当前位置', /距当前位置/.test(projDist || ''), projDist || '');
  await js(c, `location.hash = ${JSON.stringify(projHref || '#/map')}`);
  await sleep(4200);
  const projPopup = await js(c, `document.querySelector('.leaflet-popup-content, .point-card:not([hidden])')?.textContent.replace(/\\s+/g,' ').trim().slice(0,120)`);
  ok('地图深链定位回项目', /项目详情|项目编号|街道/.test(projPopup || ''), projPopup || '');

  /* 8. 场景库（本地样例数据）：附近筛选 + 距离 + 地图入口 */
  await go(c, `${BASE}/#/scenes?near=${loc.lng.toFixed(6)},${loc.lat.toFixed(6)}&sort=distance`, 3000);
  const sceneDists = await js(c, `[...document.querySelectorAll('.pcard-badges .mc-pill.blue')].map((e) => e.textContent.trim())`);
  const sceneNearText = await js(c, `document.querySelector('#sNearText')?.textContent.replace(/\\s+/g,' ').trim()`);
  ok('场景库附近筛选与距离可用', sceneDists.length > 0, `${sceneDists.join(' / ')} | ${sceneNearText}`);
  const nogeo = await js(c, `[...document.querySelectorAll('.pcard')].filter((el) => el.querySelector('.pcard-nogeo')).length`);
  ok('无坐标场景明确标注“暂无坐标”', nogeo > 0, `无坐标卡片 ${nogeo}`);
  await shot(c, `${OUT}/v12-scenes-near-1440.png`);
  const sceneHref = await js(c, `[...document.querySelectorAll('.pcard-actions a')].map((a) => a.getAttribute('href')).find((h) => h && h.includes('/map?scene='))`);
  ok('场景卡片地图入口带坐标', !!sceneHref && /lat=/.test(sceneHref), sceneHref || '');

  /* 9. 场景详情：距离 + 地图定位 */
  const sceneId = await js(c, `document.querySelector('.pcard .pcard-title')?.getAttribute('href')`);
  await js(c, `location.hash = ${JSON.stringify(sceneId || '#/scenes')}`);
  await sleep(2600);
  const coverLoc = await js(c, `document.querySelector('.cover-loc')?.textContent.replace(/\\s+/g,' ').trim()`);
  ok('场景详情显示距当前位置', /距当前位置/.test(coverLoc || ''), coverLoc || '');
  const sp = await js(c, `[...document.querySelectorAll('.mc-actions a')].map((a) => a.getAttribute('href')).find((h) => h && h.includes('/map?scene='))`);
  await js(c, `location.hash = ${JSON.stringify(sp || '#/map')}`);
  await sleep(4200);
  const scenePin = await js(c, `document.querySelectorAll('.scene-pin').length`);
  ok('地图按场景坐标落点并可反查', scenePin > 0, `pins=${scenePin}`);
  await shot(c, `${OUT}/v12-map-scene-1440.png`);

  /* 10. 路演：无坐标明确说明 */
  await go(c, `${BASE}/#/roadshows`, 2400);
  const rsNote = await js(c, `document.querySelector('.near-note')?.textContent.replace(/\\s+/g,' ').trim()`);
  ok('路演明确说明无坐标不提供附近', /无坐标/.test(rsNote || ''), rsNote || '');

  /* 11. 控制台错误 */
  const errs = c.errors.filter((e) => !/favicon|404 \(Not Found\)|tianditu|500 \(Internal Server Error\)|503 \(Service Unavailable\)/i.test(e));
  ok('控制台错误为 0', errs.length === 0, errs.slice(0, 4).join(' | '));

  console.log('\nRESULT', results.filter((r) => r.pass).length + '/' + results.length);
  c.close();
  closeBrowser();
}

main().catch(async (e) => {
  console.error('FATAL', e);
  closeBrowser();
  process.exit(1);
});
