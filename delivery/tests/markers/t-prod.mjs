import { launch, newPage, init, go, js, tap, tapSel, drag, click, shot, sleep, waitFor, closeBrowser, closePage } from './lib.mjs';

const BASE = 'http://203.25.223.8:8083';
const OUT = '/workspace/chengdu-rural-exchange-dvmixecw/delivery/screenshots';
const results = [];
const ok = (n, p, i = '') => { results.push(p); console.log(`${p ? 'PASS' : 'FAIL'} ${n}${i ? ` | ${i}` : ''}`); };
const clean = (c) => c.errors.filter((e) => !/favicon|404|tianditu|503/i.test(e));

async function typeInto(c, selector, text) {
  await tapSel(c, selector);
  await c.send('Input.insertText', { text });
  await sleep(120);
}

async function pickAt(c, fx = 0.5, fy = 0.44) {
  await waitFor(c, '.pick-mask .pick-map', 8000);
  await sleep(900);
  const box = await js(c, `(() => { const r = document.querySelector('.pick-map').getBoundingClientRect(); return { x: r.x + r.width * ${fx}, y: r.y + r.height * ${fy} }; })()`);
  if (c.touch) { await tap(c, box.x, box.y); } else { await click(c, box.x, box.y); }
  await sleep(1400);
  return box;
}

async function main() {
  await launch();

  /* ===== 1440 桌面：资产上报定位 → 表单 → 保存 → 地图标记 ===== */
  let page = await newPage('about:blank');
  let c = await init(page, { width: 1440, height: 960 });
  await go(c, `${BASE}/#/asset/report`, 3200);
  await waitFor(c, '#locBtn', 9000);
  const lb = await js(c, `(() => { const r = document.querySelector('#locBtn').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  await click(c, lb.x, lb.y);
  await pickAt(c);
  await tapSel(c, '[data-pick-ok]');
  await sleep(3200);
  const formVisible = await waitFor(c, '#locNear [data-mark-form]', 9000);
  ok('1440 上报定位完成后出现项目名称表单', formVisible);
  await js(c, `document.querySelector('#locNear [data-mark-form]').scrollIntoView({ block: 'center' })`);
  await sleep(500);
  await shot(c, `${OUT}/v13-form-report-1440.png`);
  const where = await js(c, `document.querySelector('#locNear .mc-near-head span')?.textContent.trim()`);
  ok('1440 反查地址写入卡片', /街道|社区/.test(where || ''), where);
  await typeInto(c, '#locNear [data-mk="name"]', '天明村3组闲置农房');
  await typeInto(c, '#locNear [data-mk="note"]', '天明村3组12号东侧地块');
  await typeInto(c, '#locNear [data-mk="operator"]', '现场勘察');
  const sb = await js(c, `(() => { const r = document.querySelector('#locNear [data-mk-save]').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  await click(c, sb.x, sb.y);
  await sleep(2200);
  const saved = await js(c, `({ msg: document.querySelector('#locNear .mark-msg')?.textContent.trim(), link: document.querySelector('#locNear .mark-saved a')?.getAttribute('href') })`);
  ok('1440 保存成功并给出去地图入口', /已保存/.test(saved.msg || '') && /marker=/.test(saved.link || ''), JSON.stringify(saved));
  await shot(c, `${OUT}/v13-saved-report-1440.png`);
  const mkLink = saved.link;

  await js(c, `location.hash = ${JSON.stringify(mkLink)}`);
  await sleep(5600);
  const mapMark = await js(c, `({ labels: [...document.querySelectorAll('.mark-pin b')].map((e) => e.textContent.trim()), popup: document.querySelector('.map-pop-mark')?.textContent.replace(/\\s+/g,' ').trim().slice(0, 220) })`);
  ok('1440 地图显示带名称的自定义标记', mapMark.labels.includes('天明村3组闲置农房'), JSON.stringify(mapMark.labels));
  ok('1440 弹窗含名称/地址/坐标/时间/底册入口', /坐标 104\.\d+, 30\.\d+/.test(mapMark.popup || '') && /20\d\d/.test(mapMark.popup || '') && /资产底册/.test(mapMark.popup || '') && /街道/.test(mapMark.popup || ''), mapMark.popup || '');
  await shot(c, `${OUT}/v13-map-marker-1440.png`);

  /* 资产底册入口同样验一遍 */
  await go(c, `${BASE}/#/assets`, 3400);
  const aForm = await js(c, `!!document.querySelector('#aMarkCard [data-mark-form]')`);
  ok('1440 资产底册定位后卡片出现表单', aForm);
  await js(c, `document.querySelector('#aMarkCard [data-mark-form]').scrollIntoView({ block: 'center' })`);
  await sleep(400);
  await shot(c, `${OUT}/v13-form-assets-1440.png`);
  ok('1440 控制台错误为 0', clean(c).length === 0, clean(c).slice(0, 3).join(' | '));
  c.close();
  await closePage(page);

  /* ===== 390 手机：触屏选点 → 填表 → 保存 → 地图标记 ===== */
  page = await newPage('about:blank');
  c = await init(page, { width: 390, height: 844, mobile: true });
  c.touch = true;
  await go(c, `${BASE}/#/assets`, 3400);
  await waitFor(c, '#aNearText', 9000);
  if (!(await js(c, `!!document.querySelector('#aNearText [data-loc-ask]')`))) {
    await js(c, `sessionStorage.clear()`);
    await c.send('Page.reload');
    await sleep(3200);
    await waitFor(c, '#aNearText [data-loc-ask]', 9000);
  }
  await tapSel(c, '#aNearText [data-loc-ask]');
  const pb = await pickAt(c, 0.5, 0.42);
  await shot(c, `${OUT}/v13-pick-390.png`);
  await drag(c, pb.x, pb.y, pb.x - 24, pb.y + 18);
  await tapSel(c, '[data-pick-ok]');
  await sleep(3200);
  ok('390 触屏选点后出现标记表单', await waitFor(c, '#aMarkCard [data-mark-form]', 9000));
  await js(c, `document.querySelector('#aMarkCard [data-mark-form]').scrollIntoView({ block: 'center' })`);
  await sleep(400);
  await shot(c, `${OUT}/v13-form-390.png`);
  await typeInto(c, '#aMarkCard [data-mk="name"]', '刘家坝闲置晒场');
  await typeInto(c, '#aMarkCard [data-mk="note"]', '村口东侧，约1.2亩');
  const b390 = await js(c, `(() => { const r = document.querySelector('#aMarkCard [data-mk-save]').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2, h: r.height }; })()`);
  ok('390 保存按钮触控高度 ≥ 40px', b390.h >= 40, `${Math.round(b390.h)}px`);
  await tap(c, b390.x, b390.y);
  await sleep(2000);
  const s390 = await js(c, `({ msg: document.querySelector('#aMarkCard .mark-msg')?.textContent.trim(), link: document.querySelector('#aMarkCard .mark-saved a')?.getAttribute('href') })`);
  ok('390 保存成功', /已保存/.test(s390.msg || ''), JSON.stringify(s390));
  await js(c, `document.querySelector('#aMarkCard .mark-form').scrollIntoView({ block: 'center' })`);
  await sleep(300);
  await shot(c, `${OUT}/v13-saved-390.png`);
  await js(c, `location.hash = ${JSON.stringify(s390.link)}`);
  await sleep(5600);
  const m390 = await js(c, `({ labels: [...document.querySelectorAll('.mark-pin b')].map((e) => e.textContent.trim()), popup: document.querySelector('.map-pop-mark')?.textContent.replace(/\\s+/g,' ').trim().slice(0, 160), sw: document.documentElement.scrollWidth - document.documentElement.clientWidth })`);
  ok('390 地图显示新标记与名称', m390.labels.includes('刘家坝闲置晒场'), JSON.stringify(m390.labels));
  ok('390 弹窗含坐标与时间', /坐标 /.test(m390.popup || '') && /20\d\d/.test(m390.popup || ''), m390.popup || '');
  ok('390 无横向溢出', m390.sw <= 0, String(m390.sw));
  await shot(c, `${OUT}/v13-map-marker-390.png`);
  ok('390 控制台错误为 0', clean(c).length === 0, clean(c).slice(0, 3).join(' | '));
  c.close();
  await closePage(page);

  /* ===== 768 平板：触屏选点 → 填表 → 保存 → 地图 ===== */
  page = await newPage('about:blank');
  c = await init(page, { width: 768, height: 1024, mobile: true });
  c.touch = true;
  await go(c, `${BASE}/`, 2800);
  await js(c, `location.hash = '#/assets'`);
  await sleep(2000);
  await waitFor(c, '#aNearText', 9000);
  await tapSel(c, '#aNearText [data-loc-ask]');
  const p768 = await pickAt(c, 0.48, 0.44);
  await drag(c, p768.x, p768.y, p768.x + 22, p768.y - 16);
  await tapSel(c, '[data-pick-ok]');
  await sleep(3200);
  ok('768 触屏选点后出现标记表单', await waitFor(c, '#aMarkCard [data-mark-form]', 9000));
  await js(c, `document.querySelector('#aMarkCard [data-mark-form]').scrollIntoView({ block: 'center' })`);
  await sleep(400);
  await typeInto(c, '#aMarkCard [data-mk="name"]', '石庙子集体闲置仓房');
  await shot(c, `${OUT}/v13-form-768.png`);
  const b768 = await js(c, `(() => { const r = document.querySelector('#aMarkCard [data-mk-save]').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2, h: r.height }; })()`);
  await tap(c, b768.x, b768.y);
  await sleep(2000);
  const s768 = await js(c, `({ msg: document.querySelector('#aMarkCard .mark-msg')?.textContent.trim(), link: document.querySelector('#aMarkCard .mark-saved a')?.getAttribute('href') })`);
  ok('768 保存成功', /已保存/.test(s768.msg || ''), JSON.stringify(s768));
  await js(c, `location.hash = ${JSON.stringify(s768.link)}`);
  await sleep(5600);
  const m768 = await js(c, `({ labels: [...document.querySelectorAll('.mark-pin b')].map((e) => e.textContent.trim()), sw: document.documentElement.scrollWidth - document.documentElement.clientWidth })`);
  ok('768 地图显示新标记', m768.labels.includes('石庙子集体闲置仓房'), JSON.stringify(m768.labels));
  ok('768 无横向溢出', m768.sw <= 0, String(m768.sw));
  await shot(c, `${OUT}/v13-map-marker-768.png`);
  ok('768 控制台错误为 0', clean(c).length === 0, clean(c).slice(0, 3).join(' | '));
  c.close();
  await closePage(page);

  console.log('\nRESULT', results.filter(Boolean).length + '/' + results.length);
  closeBrowser();
}

main().catch((e) => { console.error('FATAL', e); closeBrowser(); process.exit(1); });
