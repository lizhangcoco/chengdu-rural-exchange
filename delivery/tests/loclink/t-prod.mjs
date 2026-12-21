import { execFileSync } from 'node:child_process';
import { launch, newPage, init, go, js, tap, tapSel, drag, click, shot, sleep, waitFor, closeBrowser } from './lib.mjs';

const BASE = 'http://203.25.223.8:8083';
const OUT = '/workspace/chengdu-rural-exchange-dvmixecw/delivery/screenshots';
const results = [];
const ok = (n, p, i = '') => {
  results.push(p);
  console.log(`${p ? 'PASS' : 'FAIL'} ${n}${i ? ` | ${i}` : ''}`);
};
const clean = (c) => c.errors.filter((e) => !/favicon|404 \(Not Found\)|tianditu|503 \(Service Unavailable\)/i.test(e));

async function pickOnMap(c, fx = 0.52, fy = 0.46) {
  await sleep(2600);
  const box = await js(c, `(() => { const r = document.querySelector('.pick-map').getBoundingClientRect(); return { x: r.x + r.width * ${fx}, y: r.y + r.height * ${fy} }; })()`);
  await click(c, box.x, box.y);
  await sleep(2200);
  return box;
}

async function main() {
  await launch();

  /* ===== 1440 桌面：完整联动 ===== */
  let page = await newPage('about:blank');
  let c = await init(page, { width: 1440, height: 900 });
  await go(c, `${BASE}/`, 3000);
  await waitFor(c, '#topLoc [data-loc-ask], #topLoc [data-loc-go]');
  const header = await js(c, `(() => { const b = document.querySelector('.brand-text strong'); const h = document.querySelector('.header'); return { brand: b ? b.textContent : '', bh: b ? b.getBoundingClientRect().height : 0, headerH: h.getBoundingClientRect().height, sw: document.documentElement.scrollWidth, iw: innerWidth, chip: document.querySelector('#topLoc')?.textContent.trim() }; })()`);
  ok('1440 页头品牌单行、无横向溢出', header.bh < 40 && header.sw <= header.iw + 1, JSON.stringify(header));
  ok('1440 顶部当前位置入口', /获取当前位置/.test(header.chip || ''), header.chip);
  await shot(c, `${OUT}/v12-header-1440.png`);

  await tapSel(c, '#topLoc [data-loc-ask]');
  await pickOnMap(c);
  await tapSel(c, '[data-pick-ok]');
  await sleep(3200);
  const chip2 = await js(c, `document.querySelector('#topLoc')?.textContent.replace(/\\s+/g,' ').trim()`);
  ok('1440 选点后顶部显示街道/社区', /街道/.test(chip2 || ''), chip2);
  await shot(c, `${OUT}/v12-header-loc-1440.png`);
  const loc = JSON.parse(await js(c, `sessionStorage.getItem('rj.loc.v1')`) || '{}');

  await go(c, `${BASE}/#/map?near=${loc.lng.toFixed(6)},${loc.lat.toFixed(6)}`, 5200);
  const mapInfo = await js(c, `({ markers: document.querySelectorAll('.my-loc-icon').length, card: !!document.querySelector('.map-near-card'), rows: document.querySelectorAll('.map-near-list a').length })`);
  ok('1440 资源地图带坐标进入：我的位置 + 附近列表', mapInfo.markers > 0 && mapInfo.card && mapInfo.rows > 0, JSON.stringify(mapInfo));
  await shot(c, `${OUT}/v12-map-near-1440.png`);

  await js(c, `location.hash = '#/assets?near=${loc.lng.toFixed(6)},${loc.lat.toFixed(6)}&r=3000&sort=distance'`);
  await sleep(3000);
  const assetsInfo = await js(c, `({ pills: [...document.querySelectorAll('.pcard-badges .mc-pill.blue')].map((e) => e.textContent.trim()).slice(0, 4), note: document.querySelector('#aNearText')?.textContent.replace(/\\s+/g,' ').trim(), sw: document.documentElement.scrollWidth, iw: innerWidth })`);
  ok('1440 资产底册附近筛选 + 距离', assetsInfo.pills.length > 0 && /公里/.test(assetsInfo.note || ''), JSON.stringify(assetsInfo));
  await shot(c, `${OUT}/v12-assets-near-1440.png`);

  await js(c, `document.querySelector('.pcard-title').click()`);
  await sleep(4200);
  const detailInfo = await js(c, `({ dist: document.querySelector('#aDist')?.textContent.replace(/\\s+/g,' ').trim(), mapHref: [...document.querySelectorAll('.mc-actions a')].map((a) => a.getAttribute('href')).find((h) => h && h.includes('/map?asset=')) })`);
  ok('1440 资产详情距离 + 地图定位入口', /距当前位置/.test(detailInfo.dist || '') && !!detailInfo.mapHref, JSON.stringify(detailInfo));
  await shot(c, `${OUT}/v12-asset-detail-1440.png`);
  await js(c, `location.hash = ${JSON.stringify(detailInfo.mapHref)}`);
  await sleep(5600);
  const assetPin = await js(c, `({ pins: document.querySelectorAll('.asset-pin').length, popup: document.querySelector('.leaflet-popup-content')?.textContent.replace(/\\s+/g,' ').trim().slice(0,120) })`);
  ok('1440 地图反查资产并回链项目', assetPin.pins > 0 && /关联项目/.test(assetPin.popup || ''), assetPin.popup || '');
  await shot(c, `${OUT}/v12-map-asset-1440.png`);

  const mpRaw = execFileSync('curl', ['-s', '--max-time', '25', '--retry', '2', `${BASE}/api/map/projects`], { maxBuffer: 8 * 1024 * 1024 }).toString();
  const mp = JSON.parse(mpRaw);
  const proj = mp.points.find((x) => x.hasCoord && x.precision === 'community') || mp.points.find((x) => x.hasCoord);
  await js(c, `location.hash = '#/project/${proj.id}'`);
  await sleep(3000);
  const projInfo = await js(c, `({ href: [...document.querySelectorAll('.loc-map-link a')].map((a) => a.getAttribute('href')).find((h) => h && h.includes('/map?project=')), dist: document.querySelector('.loc-in')?.textContent.replace(/\\s+/g,' ').trim() })`);
  ok('1440 项目详情地图入口带坐标 + 距离', /lat=/.test(projInfo.href || '') && /距当前位置/.test(projInfo.dist || ''), JSON.stringify(projInfo));
  await shot(c, `${OUT}/v12-project-detail-1440.png`);
  await js(c, `location.hash = ${JSON.stringify(projInfo.href)}`);
  await sleep(5000);
  const mapProj = await js(c, `({ popup: document.querySelector('.leaflet-popup-content, .point-card:not([hidden])')?.textContent.replace(/\\s+/g,' ').trim().slice(0,100), markers: document.querySelectorAll('.my-loc-icon').length })`);
  ok('1440 地图深链回项目且保留我的位置', /项目详情|项目编号|街道/.test(mapProj.popup || '') && mapProj.markers > 0, mapProj.popup || '');
  await shot(c, `${OUT}/v12-map-project-1440.png`);
  ok('1440 控制台错误为 0', clean(c).length === 0, clean(c).slice(0, 3).join(' | '));
  c.close();

  /* ===== 768 平板触屏 ===== */
  page = await newPage('about:blank');
  c = await init(page, { width: 768, height: 1024, mobile: true });
  await go(c, `${BASE}/`, 2800);
  await waitFor(c, '#topLoc [data-loc-ask], #topLoc [data-loc-go]');
  const h768 = await js(c, `({ sw: document.documentElement.scrollWidth, iw: innerWidth, chip: document.querySelector('#topLoc')?.textContent.trim() })`);
  ok('768 无横向溢出、顶部入口可见', h768.sw <= h768.iw + 1 && /获取当前位置/.test(h768.chip || ''), JSON.stringify(h768));
  await tapSel(c, '#topLoc [data-loc-ask]');
  await pickOnMap(c);
  await tapSel(c, '[data-pick-ok]');
  await sleep(3000);
  const loc768 = JSON.parse(await js(c, `sessionStorage.getItem('rj.loc.v1')`) || '{}');
  ok('768 触屏选点写入位置', Number.isFinite(loc768.lng), `${loc768.lng},${loc768.lat}`);
  await go(c, `${BASE}/#/map`, 5200);
  await tapSel(c, '#btnMyLoc');
  await sleep(2800);
  const near768 = await js(c, `(() => { const el = document.querySelector('.map-near-card'); if (!el) return null; const r = el.getBoundingClientRect(); return { rows: el.querySelectorAll('.map-near-list a').length, top: Math.round(r.top), bottom: Math.round(r.bottom), ih: innerHeight, sw: document.documentElement.scrollWidth, iw: innerWidth }; })()`);
  ok('768 附近卡片可点开且不超出视口', !!near768 && near768.rows > 0 && near768.bottom <= near768.ih + 1, JSON.stringify(near768));
  await shot(c, `${OUT}/v12-map-near-768.png`);
  await go(c, `${BASE}/#/assets`, 3000);
  await waitFor(c, '#aNear [data-r="3000"]');
  await tapSel(c, '#aNear [data-r="3000"]');
  await sleep(1800);
  const a768 = await js(c, `({ pills: document.querySelectorAll('.mc-pill.blue').length, sw: document.documentElement.scrollWidth, iw: innerWidth })`);
  ok('768 资产底册附近筛选可用、无溢出', a768.pills > 0 && a768.sw <= a768.iw + 1, JSON.stringify(a768));
  await shot(c, `${OUT}/v12-assets-near-768.png`);
  ok('768 控制台错误为 0', clean(c).length === 0, clean(c).slice(0, 3).join(' | '));
  c.close();

  /* ===== 390 手机触屏 ===== */
  page = await newPage('about:blank');
  c = await init(page, { width: 390, height: 844, mobile: true });
  await go(c, `${BASE}/`, 2800);
  await waitFor(c, '#topLoc [data-loc-ask], #topLoc [data-loc-go]');
  const h390 = await js(c, `({ sw: document.documentElement.scrollWidth, iw: innerWidth, chip: document.querySelector('#topLoc')?.textContent.trim(), brand: document.querySelector('.brand-text strong')?.getBoundingClientRect().height })`);
  ok('390 无横向溢出、品牌单行', h390.sw <= h390.iw + 1 && h390.brand < 30, JSON.stringify(h390));
  await shot(c, `${OUT}/v12-header-390.png`);
  await tapSel(c, '#topLoc [data-loc-ask]');
  await sleep(2600);
  const pick390 = await js(c, `!!document.querySelector('.pick-mask')`);
  ok('390 地图选点弹层打开', pick390);
  const box = await js(c, `(() => { const r = document.querySelector('.pick-map').getBoundingClientRect(); return { x: r.x + r.width * 0.5, y: r.y + r.height * 0.45 }; })()`);
  await tap(c, box.x, box.y);
  await sleep(1200);
  await shot(c, `${OUT}/v12-pick-390.png`);
  await drag(c, box.x, box.y, box.x - 32, box.y + 24);
  await tapSel(c, '[data-pick-ok]');
  await sleep(3200);
  const chip390 = await js(c, `document.querySelector('#topLoc')?.textContent.replace(/\\s+/g,' ').trim()`);
  ok('390 选点后顶部显示当前位置', /街道|当前位置/.test(chip390 || ''), chip390);
  await go(c, `${BASE}/#/map`, 5200);
  await tapSel(c, '#btnMyLoc');
  await sleep(2800);
  const near390 = await js(c, `(() => { const el = document.querySelector('.map-near-card'); if (!el) return null; const r = el.getBoundingClientRect(); return { rows: el.querySelectorAll('.map-near-list a').length, top: Math.round(r.top), bottom: Math.round(r.bottom), ih: innerHeight, sw: document.documentElement.scrollWidth, iw: innerWidth }; })()`);
  ok('390 附近卡片可点开且不遮挡溢出', !!near390 && near390.rows > 0 && near390.bottom <= near390.ih + 1 && near390.sw <= near390.iw + 1, JSON.stringify(near390));
  await shot(c, `${OUT}/v12-map-near-390.png`);
  await go(c, `${BASE}/#/assets`, 3000);
  await waitFor(c, '#aNear [data-r="3000"]');
  await tapSel(c, '#aNear [data-r="3000"]');
  await sleep(1800);
  const a390 = await js(c, `({ pills: [...document.querySelectorAll('.mc-pill.blue')].map((e) => e.textContent.trim()).slice(0, 3), sw: document.documentElement.scrollWidth, iw: innerWidth })`);
  ok('390 资产卡片显示距离、无溢出', a390.pills.length > 0 && a390.sw <= a390.iw + 1, JSON.stringify(a390));
  await shot(c, `${OUT}/v12-assets-near-390.png`);
  await js(c, `document.querySelector('.pcard-title').click()`);
  await sleep(4200);
  const d390 = await js(c, `({ dist: document.querySelector('#aDist')?.textContent.replace(/\\s+/g,' ').trim(), sw: document.documentElement.scrollWidth, iw: innerWidth })`);
  ok('390 资产详情显示距离、无溢出', /距当前位置/.test(d390.dist || '') && d390.sw <= d390.iw + 1, JSON.stringify(d390));
  await shot(c, `${OUT}/v12-asset-detail-390.png`);
  ok('390 控制台错误为 0', clean(c).length === 0, clean(c).slice(0, 3).join(' | '));
  c.close();

  console.log('\nRESULT', results.filter(Boolean).length + '/' + results.length);
  closeBrowser();
}

main().catch((e) => { console.error('FATAL', e); closeBrowser(); process.exit(1); });
