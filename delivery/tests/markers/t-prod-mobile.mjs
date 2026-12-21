import { launch, newPage, init, go, js, tap, tapSel, drag, shot, sleep, waitFor, closeBrowser, closePage } from './lib.mjs';

const BASE = 'http://203.25.223.8:8083';
const OUT = '/workspace/chengdu-rural-exchange-dvmixecw/delivery/screenshots';
const results = [];
const ok = (n, p, i = '') => { results.push(p); console.log(`${p ? 'PASS' : 'FAIL'} ${n}${i ? ` | ${i}` : ''}`); };
const clean = (c) => c.errors.filter((e) => !/favicon|404|tianditu|503/i.test(e));

async function typeInto(c, selector, text) {
  await tapSel(c, selector);
  await c.send('Input.insertText', { text });
  await sleep(150);
}

async function run(width, height, name, markerName) {
  const page = await newPage('about:blank');
  const c = await init(page, { width, height, mobile: true });
  await go(c, `${BASE}/`, 3000);
  await js(c, `location.hash = '#/assets'`);
  await sleep(2200);
  await waitFor(c, '#aNearText', 10000);
  if (!(await js(c, `!!document.querySelector('#aNearText [data-loc-ask]')`))) {
    await js(c, `sessionStorage.clear()`);
    await c.send('Page.reload');
    await sleep(3400);
    await waitFor(c, '#aNearText [data-loc-ask]', 10000);
  }
  await tapSel(c, '#aNearText [data-loc-ask]');
  await waitFor(c, '.pick-mask .pick-map', 10000);
  await sleep(1200);
  const box = await js(c, `(() => { const r = document.querySelector('.pick-map').getBoundingClientRect(); return { x: r.x + r.width * 0.5, y: r.y + r.height * 0.42 }; })()`);
  await tap(c, box.x, box.y);
  await sleep(1600);
  await shot(c, `${OUT}/v13-pick-${name}.png`);
  await drag(c, box.x, box.y, box.x - 24, box.y + 18);
  await tapSel(c, '[data-pick-ok]');
  const formOk = await waitFor(c, '#aMarkCard [data-mark-form]', 15000);
  ok(`${name} 触屏选点后出现标记表单`, formOk, await js(c, `document.querySelector('#aMarkCard')?.innerHTML.slice(0,80) || ''`));
  if (!formOk) { await shot(c, `${OUT}/dbg-form-${name}.png`); c.close(); await closePage(page); return; }
  await js(c, `document.querySelector('#aMarkCard [data-mark-form]').scrollIntoView({ block: 'center' })`);
  await sleep(500);
  await shot(c, `${OUT}/v13-form-${name}.png`);
  await typeInto(c, '#aMarkCard [data-mk="name"]', markerName);
  await typeInto(c, '#aMarkCard [data-mk="note"]', '村口东侧地块');
  const b = await js(c, `(() => { const r = document.querySelector('#aMarkCard [data-mk-save]').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2, h: r.height }; })()`);
  ok(`${name} 保存按钮触控高度 ≥ 40px`, b.h >= 40, `${Math.round(b.h)}px`);
  await tap(c, b.x, b.y);
  await sleep(2400);
  const s = await js(c, `({ msg: document.querySelector('#aMarkCard .mark-msg')?.textContent.trim(), link: document.querySelector('#aMarkCard .mark-saved a')?.getAttribute('href') })`);
  ok(`${name} 保存成功`, /已保存/.test(s.msg || ''), JSON.stringify(s));
  if (!s.link) { await shot(c, `${OUT}/dbg-save-${name}.png`); c.close(); await closePage(page); return; }
  await shot(c, `${OUT}/v13-saved-${name}.png`);
  await js(c, `location.hash = ${JSON.stringify(s.link)}`);
  await sleep(6000);
  const m = await js(c, `({ labels: [...document.querySelectorAll('.mark-pin b')].map((e) => e.textContent.trim()), popup: document.querySelector('.map-pop-mark')?.textContent.replace(/\\s+/g,' ').trim().slice(0, 170), sw: document.documentElement.scrollWidth - document.documentElement.clientWidth })`);
  ok(`${name} 地图显示新标记与名称`, m.labels.includes(markerName), JSON.stringify(m.labels));
  ok(`${name} 弹窗含地址/坐标/时间`, /坐标 /.test(m.popup || '') && /20\d\d/.test(m.popup || '') && /街道/.test(m.popup || ''), m.popup || '');
  ok(`${name} 无横向溢出`, m.sw <= 0, String(m.sw));
  await shot(c, `${OUT}/v13-map-marker-${name}.png`);
  ok(`${name} 控制台错误为 0`, clean(c).length === 0, clean(c).slice(0, 3).join(' | '));
  c.close();
  await closePage(page);
}

await launch();
await run(390, 844, '390', '刘家坝闲置晒场');
await sleep(1200);
await run(768, 1024, '768', '石庙子集体闲置仓房');
console.log('\nRESULT', results.filter(Boolean).length + '/' + results.length);
closeBrowser();
