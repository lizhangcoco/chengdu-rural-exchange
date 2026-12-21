import { launch, newPage, init, go, js, tap, tapSel, shot, sleep, closeBrowser } from './lib.mjs';
const BASE = 'http://127.0.0.1:8899';
const out = [];
const ok = (n, p, i = '') => { out.push(p); console.log(`${p ? 'PASS' : 'FAIL'} ${n}${i ? ' | ' + i : ''}`); };
async function main() {
  await launch();
  const page = await newPage('about:blank');
  const c = await init(page, { width: 1440, height: 900 });
  await go(c, `${BASE}/#/map`, 4200);
  await js(c, `import('/assets/js/location.js').then((m) => m.setLoc({ lng: 104.1419, lat: 30.4225, source: 'pick', label: '兴隆街道 · 天明村1组' }))`);
  await sleep(1200);
  await js(c, `location.hash = '#/map?near=104.141900,30.422500'`);
  await sleep(2500);
  await js(c, `location.reload()`);
  await sleep(5000);
  const reloaded = await js(c, `({ markers: document.querySelectorAll('.my-loc-icon').length, card: !!document.querySelector('.map-near-card'), url: location.hash })`);
  ok('地图刷新后保留我的位置与附近卡片', reloaded.markers > 0 && reloaded.card, JSON.stringify(reloaded));
  ok('地图 URL 携带坐标参数', /near=/.test(reloaded.url), reloaded.url);
  await shot(c, '/tmp/w12/shots/v12-map-reload-1440.png');

  await js(c, `location.hash = '#/assets?near=104.141900,30.422500&r=3000&sort=distance'`);
  await sleep(3000);
  await js(c, `location.reload()`);
  await sleep(3200);
  const ast = await js(c, `({ active: [...document.querySelectorAll('#aNear [data-r]')].filter((b) => b.classList.contains('active')).map((b) => b.textContent.trim()), pills: document.querySelectorAll('.mc-pill.blue').length, url: location.hash })`);
  ok('资产底册刷新后保留附近半径与排序', ast.active.includes('3 公里内') && ast.pills > 0, JSON.stringify(ast));
  await shot(c, '/tmp/w12/shots/v12-assets-reload-1440.png');

  await js(c, `location.hash = '#/scenes?near=104.141900,30.422500&r=5000&sort=distance'`);
  await sleep(2600);
  await js(c, `location.reload()`);
  await sleep(3000);
  const sst = await js(c, `({ active: [...document.querySelectorAll('#sNear [data-r]')].filter((b) => b.classList.contains('active')).map((b) => b.textContent.trim()), pills: [...document.querySelectorAll('.pcard-badges .mc-pill.blue')].map((e) => e.textContent.trim()), url: location.hash })`);
  ok('场景库刷新后保留附近半径与排序', sst.active.includes('5 公里内') && sst.pills.length > 0, JSON.stringify(sst));

  /* 清除入口：顶部 × → 距离徽标与 URL 坐标同步消失 */
  await tapSel(c, '#topLoc [data-loc-clear]');
  await sleep(1800);
  const cleared = await js(c, `({ pills: document.querySelectorAll('.mc-pill.blue').length, url: location.hash, chip: document.querySelector('#topLoc')?.textContent.trim(), dis: [...document.querySelectorAll('#sNear .chip')].every((b) => b.disabled || b.getAttribute('data-sort')) })`);
  ok('清除当前位置后不再显示距离', cleared.pills === 0, JSON.stringify(cleared));
  ok('清除后 URL 不再带坐标', !/near=/.test(cleared.url), cleared.url);
  ok('清除后顶部回到获取入口', /获取当前位置/.test(cleared.chip || ''), cleared.chip);
  await shot(c, '/tmp/w12/shots/v12-cleared-1440.png');

  await js(c, `location.hash = '#/map'`);
  await sleep(4200);
  const noMark = await js(c, `({ markers: document.querySelectorAll('.my-loc-icon').length, card: !!document.querySelector('.map-near-card') })`);
  ok('清除后地图不再显示我的位置', noMark.markers === 0 && !noMark.card, JSON.stringify(noMark));

  const errs = c.errors.filter((e) => !/favicon|404 \(Not Found\)|tianditu|500 \(Internal Server Error\)|503 \(Service Unavailable\)/i.test(e));
  ok('控制台错误为 0', errs.length === 0, errs.slice(0, 3).join(' | '));
  console.log('RESULT', out.filter(Boolean).length + '/' + out.length);
  closeBrowser();
}
main().catch((e) => { console.error(e); closeBrowser(); process.exit(1); });
