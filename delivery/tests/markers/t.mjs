import { launch, newPage, init, go, js, tap, tapSel, drag, click, shot, sleep, waitFor, closeBrowser, closePage } from './lib.mjs';

const BASE = 'http://127.0.0.1:8899';
const OUT = '/tmp/w13/shots';
const results = [];
const ok = (n, p, i = '') => { results.push(p); console.log(`${p ? 'PASS' : 'FAIL'} ${n}${i ? ` | ${i}` : ''}`); };
const clean = (c) => c.errors.filter((e) => !/favicon|404|tianditu|503|\/api\/geo\/reverse/i.test(e));

async function typeInto(c, selector, text) {
  await tapSel(c, selector);
  await c.send('Input.insertText', { text });
  await sleep(120);
}

async function main() {
  await launch();

  /* ===== 1440：资产上报定位 → 表单 → 保存 → 地图标记 ===== */
  let page = await newPage('about:blank');
  let c = await init(page, { width: 1440, height: 960 });
  await c.send('Browser.grantPermissions', { origin: 'http://127.0.0.1:8899', permissions: ['geolocation'] });
  await c.send('Emulation.setGeolocationOverride', { latitude: 30.4225, longitude: 104.1419, accuracy: 20 });
  await go(c, `${BASE}/#/asset/report`, 3200);
  await waitFor(c, '#locBtn');
  await click(c, ...(await (async () => { const b = await js(c, `(() => { const r = document.querySelector('#locBtn').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`); return b; })()));
  await sleep(4200);
  const formVisible = await waitFor(c, '#locNear [data-mark-form]', 8000);
  ok('1440 上报定位完成后出现“项目名称”表单', formVisible);
  await js(c, `document.querySelector('#locNear [data-mark-form]').scrollIntoView({ block: 'center' })`);
  await sleep(400);
  await shot(c, `${OUT}/mark-form-report-1440.png`);
  const maxlen = await js(c, `document.querySelector('#locNear [data-mk="name"]')?.getAttribute('maxlength')`);
  ok('项目名称限 50 字', maxlen === '50', maxlen);
  await typeInto(c, '#locNear [data-mk="name"]', '天明村3组闲置农房');
  await typeInto(c, '#locNear [data-mk="note"]', '天明村3组12号东侧地块');
  await typeInto(c, '#locNear [data-mk="operator"]', '现场勘察');
  const box = await js(c, `(() => { const r = document.querySelector('#locNear [data-mk-save]').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
  await click(c, box[0], box[1]);
  await sleep(2200);
  const saved = await js(c, `({ msg: document.querySelector('#locNear .mark-msg')?.textContent.trim(), link: document.querySelector('#locNear .mark-saved a')?.getAttribute('href') })`);
  ok('1440 保存成功并给出去地图入口', /已保存/.test(saved.msg || '') && /marker=/.test(saved.link || ''), JSON.stringify(saved));
  await shot(c, `${OUT}/mark-saved-report-1440.png`);
  const mkHref = saved.link;

  await js(c, `location.hash = ${JSON.stringify(mkHref)}`);
  await sleep(5200);
  const mapMark = await js(c, `({ labels: [...document.querySelectorAll('.mark-pin b')].map((e) => e.textContent.trim()), popup: document.querySelector('.map-pop-mark')?.textContent.replace(/\\s+/g,' ').trim().slice(0, 160) })`);
  ok('1440 地图显示带名称的自定义标记', mapMark.labels.includes('天明村3组闲置农房'), JSON.stringify(mapMark.labels));
  ok('1440 标记弹窗含名称/地址/坐标/时间/底册入口', /坐标 104\.141900, 30\.422500/.test(mapMark.popup || '') && /20\d\d/.test(mapMark.popup || '') && /资产底册/.test(mapMark.popup || ''), mapMark.popup || '');
  await shot(c, `${OUT}/map-marker-1440.png`);

  /* 资产底册入口 */
  await go(c, `${BASE}/#/assets?near=104.141900,30.422500&r=3000&sort=distance`, 3600);
  await waitFor(c, '#aMarkCard [data-mark-form]', 8000);
  const aForm = await js(c, `!!document.querySelector('#aMarkCard [data-mark-form]')`);
  ok('1440 资产底册定位后卡片出现表单', aForm);
  /* 名称过短必须被拦下，不发请求 */
  await typeInto(c, '#aMarkCard [data-mk="name"]', '房');
  await js(c, `document.querySelector('#aMarkCard [data-mk-save]').click()`);
  await sleep(600);
  const shortMsg = await js(c, `document.querySelector('#aMarkCard .mark-msg')?.textContent.trim()`);
  ok('1440 名称少于 2 字被拦截', /不少于 2 个字/.test(shortMsg || ''), shortMsg);
  await js(c, `document.querySelector('#aMarkCard [data-mk="name"]').value = ''`);
  await shot(c, `${OUT}/mark-form-assets-1440.png`);
  await typeInto(c, '#aMarkCard [data-mk="name"]', '天明村集体闲置库房');
  await typeInto(c, '#aMarkCard [data-mk="note"]', '天明村1组，村道北侧');
  await js(c, `document.querySelector('#aMarkCard [data-mk-save]').click()`);
  await sleep(1800);
  const msg2 = await js(c, `document.querySelector('#aMarkCard .mark-msg')?.textContent.trim()`);
  ok('1440 资产底册保存成功', /已保存 MK/.test(msg2 || ''), msg2);
  ok('1440 控制台错误为 0', clean(c).length === 0, clean(c).slice(0, 3).join(' | '));
  c.close();
  await closePage(page);

  /* ===== 390 手机：触屏选点 → 填表 → 保存 → 地图标记 ===== */
  page = await newPage('about:blank');
  c = await init(page, { width: 390, height: 844, mobile: true });
  await go(c, `${BASE}/#/assets`, 3400);
  await waitFor(c, '#aNearText', 9000);
  if (await js(c, `!!document.querySelector('#aNearText [data-loc-ask]')`) === false) {
    await js(c, `sessionStorage.clear()`);
    await go(c, `${BASE}/#/assets`, 3400);
    await waitFor(c, '#aNearText [data-loc-ask]', 9000);
  }
  await tapSel(c, '#aNearText [data-loc-ask]');
  await sleep(2600);
  const pickBox = await js(c, `(() => { const r = document.querySelector('.pick-map').getBoundingClientRect(); return { x: r.x + r.width * 0.5, y: r.y + r.height * 0.42 }; })()`);
  await tap(c, pickBox.x, pickBox.y);
  await sleep(900);
  await shot(c, `${OUT}/pick-390.png`);
  await drag(c, pickBox.x, pickBox.y, pickBox.x - 26, pickBox.y + 20);
  await tapSel(c, '[data-pick-ok]');
  await sleep(3200);
  await c.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [] }).catch(() => {});
  const form390 = await waitFor(c, '#aMarkCard [data-mark-form]', 9000);
  ok('390 触屏选点后出现标记表单', form390);
  const geo390 = await js(c, `document.querySelector('#aMarkCard .mark-where')?.textContent.trim()`);
  ok('390 表单显示选点位置', /兴隆|街道|104/.test(geo390 || ''), geo390);
  await shot(c, `${OUT}/mark-form-390.png`);
  await typeInto(c, '#aMarkCard [data-mk="name"]', '刘家坝闲置晒场');
  await typeInto(c, '#aMarkCard [data-mk="note"]', '村口东侧，约 1.2 亩');
  const saveBtn = await js(c, `(() => { const r = document.querySelector('#aMarkCard [data-mk-save]').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2, h: r.height }; })()`);
  ok('390 保存按钮触控高度 ≥ 40px', saveBtn.h >= 40, `${Math.round(saveBtn.h)}px`);
  await tap(c, saveBtn.x, saveBtn.y);
  await sleep(2000);
  const saved390 = await js(c, `({ msg: document.querySelector('#aMarkCard .mark-msg')?.textContent.trim(), link: document.querySelector('#aMarkCard .mark-saved a')?.getAttribute('href') })`);
  ok('390 保存成功', /已保存/.test(saved390.msg || ''), JSON.stringify(saved390));
  await shot(c, `${OUT}/mark-saved-390.png`);
  const sw390 = await js(c, `document.documentElement.scrollWidth - document.documentElement.clientWidth`);
  ok('390 无横向溢出', sw390 <= 0, String(sw390));
  await js(c, `location.hash = ${JSON.stringify(saved390.link)}`);
  await sleep(5200);
  const map390 = await js(c, `({ labels: [...document.querySelectorAll('.mark-pin b')].map((e) => e.textContent.trim()), popup: document.querySelector('.map-pop-mark')?.textContent.replace(/\\s+/g,' ').trim().slice(0, 120) })`);
  ok('390 地图显示新标记与名称', map390.labels.includes('刘家坝闲置晒场'), JSON.stringify(map390.labels));
  ok('390 标记弹窗含坐标与时间', /坐标 /.test(map390.popup || '') && /20\d\d/.test(map390.popup || ''), map390.popup || '');
  await shot(c, `${OUT}/map-marker-390.png`);
  ok('390 控制台错误为 0', clean(c).length === 0, clean(c).slice(0, 3).join(' | '));
  c.close();
  await closePage(page);

  /* ===== 768 平板：触屏选点 → 填表 → 保存 → 地图 ===== */
  page = await newPage('about:blank');
  c = await init(page, { width: 768, height: 1024, mobile: true });
  await go(c, `${BASE}/`, 2800);
  await js(c, `location.hash = '#/assets'`);
  await sleep(1800);
  await waitFor(c, '#aNearText', 9000);
  console.log('768 state', await js(c, `({ loc: sessionStorage.getItem('rj.loc.v1'), near: document.querySelector('#aNearText')?.textContent.trim(), bodyLen: document.body.innerHTML.length, view: document.querySelector('#view')?.innerHTML.slice(0,80), url: location.href })`));
  console.log('768 errors', c.errors.slice(0, 4));
  if (await js(c, `!!document.querySelector('#aNearText [data-loc-ask]')`) === false) {
    await shot(c, `${OUT}/dbg-768.png`);
    await c.send('Page.navigate', { url: `${BASE}/#/assets` });
    await sleep(5000);
    await waitFor(c, '#aNearText [data-loc-ask]', 9000);
    console.log('768 retry', await js(c, `({ near: !!document.querySelector('#aNearText'), bodyLen: document.body.innerHTML.length })`), c.errors.slice(0, 4));
  }
  await tapSel(c, '#aNearText [data-loc-ask]');
  await sleep(2600);
  const pb = await js(c, `(() => { const r = document.querySelector('.pick-map').getBoundingClientRect(); return { x: r.x + r.width * 0.46, y: r.y + r.height * 0.44 }; })()`);
  await tap(c, pb.x, pb.y);
  await sleep(800);
  await drag(c, pb.x, pb.y, pb.x + 24, pb.y - 18);
  await tapSel(c, '[data-pick-ok]');
  await sleep(3200);
  ok('768 触屏选点后出现标记表单', await waitFor(c, '#aMarkCard [data-mark-form]', 9000));
  await typeInto(c, '#aMarkCard [data-mk="name"]', '石庙子集体闲置仓房');
  const b768 = await js(c, `(() => { const r = document.querySelector('#aMarkCard [data-mk-save]').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2, h: r.height }; })()`);
  await tap(c, b768.x, b768.y);
  await sleep(1800);
  const saved768 = await js(c, `({ msg: document.querySelector('#aMarkCard .mark-msg')?.textContent.trim(), link: document.querySelector('#aMarkCard .mark-saved a')?.getAttribute('href') })`);
  ok('768 保存成功', /已保存/.test(saved768.msg || ''), JSON.stringify(saved768));
  await shot(c, `${OUT}/mark-form-768.png`);
  await js(c, `location.hash = ${JSON.stringify(saved768.link)}`);
  await sleep(5200);
  const map768 = await js(c, `[...document.querySelectorAll('.mark-pin b')].map((e) => e.textContent.trim())`);
  ok('768 地图显示新标记', map768.includes('石庙子集体闲置仓房'), JSON.stringify(map768));
  const sw768 = await js(c, `document.documentElement.scrollWidth - document.documentElement.clientWidth`);
  ok('768 无横向溢出', sw768 <= 0, String(sw768));
  await shot(c, `${OUT}/map-marker-768.png`);
  ok('768 控制台错误为 0', clean(c).length === 0, clean(c).slice(0, 3).join(' | '));
  c.close();

  console.log('\nRESULT', results.filter(Boolean).length + '/' + results.length);
  closeBrowser();
}

main().catch((e) => { console.error('FATAL', e); closeBrowser(); process.exit(1); });
