import { launch, newPage, init, go, js, tap, tapSel, tapVisible, shot, sleep, waitFor, closeBrowser, closePage } from './lib.mjs';

const BASE = 'http://203.25.223.8:8083';
const OUT = '/workspace/chengdu-rural-exchange-dvmixecw/delivery/screenshots';
const res = [];
const ok = (n, p, i = '') => { res.push(p); console.log(`${p ? 'PASS' : 'FAIL'} ${n}${i ? ` | ${i}` : ''}`); };
const clean = (c) => c.errors.filter((e) => !/favicon|404|tianditu|503/i.test(e));

async function setLoc(c) {
  await js(c, `import('/assets/js/location.js').then((m) => m.setLoc({ lng: 104.1419, lat: 30.4225, source: 'pick', label: '兴隆街道 · 天明村1组', addr: '四川省成都市双流区兴隆街道天明村1组' }))`);
  await sleep(600);
}

const overlap = (a, b) => !(a.right <= b.left + 1 || a.left >= b.right - 1 || a.bottom <= b.top + 1 || a.top >= b.bottom - 1);

async function runDesktop() {
  const page = await newPage('about:blank');
  const c = await init(page, { width: 1440, height: 900 });
  await go(c, `${BASE}/#/map`, 5600);
  await waitFor(c, '.map-sheet-right', 9000);
  await setLoc(c);
  await tapSel(c, '#btnMyLoc');
  await sleep(2600);
  const st = await js(c, `(() => {
    const p = document.getElementById('panelSheet').getBoundingClientRect();
    const n = document.querySelector('.map-near-card')?.getBoundingClientRect();
    const z = document.querySelector('.leaflet-bottom.leaflet-right')?.getBoundingClientRect();
    const disp = getComputedStyle(document.getElementById('panelSheet')).display;
    return { panelDisplay: disp, panel: { left: p.left, top: p.top, right: p.right, bottom: p.bottom }, near: n && { left: n.left, top: n.top, right: n.right, bottom: n.bottom }, zoom: z && { left: z.left, top: z.top, right: z.right, bottom: z.bottom } };
  })()`);
  ok('1440 打开附近卡片后街道详情隐藏', st.panelDisplay === 'none', st.panelDisplay);
  const ov = st.near && overlap(st.near, st.panel);
  ok('1440 两个面板不重叠', !ov, JSON.stringify({ near: st.near, panel: st.panel }));
  const coverZoom = st.near && st.zoom && overlap(st.near, st.zoom);
  ok('1440 附近卡片不挡缩放控件', !coverZoom, JSON.stringify({ near: st.near, zoom: st.zoom }));
  await shot(c, `${OUT}/v14-panel-near-1440.png`);
  /* 点街道列表 → 收起附近，恢复街道详情 */
  await js(c, `document.querySelector('#streetList button')?.click()`);
  await sleep(2200);
  const after = await js(c, `({ near: !!document.querySelector('.map-near-card'), panel: getComputedStyle(document.getElementById('panelSheet')).display })`);
  ok('1440 点街道后附近卡片收起、街道详情恢复', !after.near && after.panel !== 'none', JSON.stringify(after));
  await shot(c, `${OUT}/v14-panel-street-1440.png`);
  ok('1440 控制台错误为 0', clean(c).length === 0, clean(c).slice(0, 3).join(' | '));
  c.close(); await closePage(page);
}

async function runMobile(width, height, name) {
  const page = await newPage('about:blank');
  const c = await init(page, { width, height, mobile: true });
  await go(c, `${BASE}/#/map`, 5600);
  await waitFor(c, '#btnPanel', 9000);
  await setLoc(c);
  /* 先打开街道详情抽屉 */
  await tapVisible(c, '#btnPanel');
  await sleep(1200);
  const opened = await js(c, `document.getElementById('panelSheet').classList.contains('open')`);
  ok(`${name} 街道详情抽屉可打开`, opened);
  await shot(c, `${OUT}/v14-panel-street-${name}.png`);
  /* 再点我的位置：抽屉必须收起，附近卡片出现 */
  await tapVisible(c, '#btnMyLoc');
  await sleep(2600);
  const st = await js(c, `(() => {
    const p = document.getElementById('panelSheet');
    const pb = p.getBoundingClientRect();
    const n = document.querySelector('.map-near-card')?.getBoundingClientRect();
    const pr = getComputedStyle(p);
    const foot = document.querySelector('.map-foot');
    return {
      open: p.classList.contains('open'), display: pr.display,
      panel: { left: pb.left, top: pb.top, right: pb.right, bottom: pb.bottom, h: pb.height },
      near: n && { left: n.left, top: n.top, right: n.right, bottom: n.bottom },
      visPanel: pr.display !== 'none' && pr.transform !== 'none' && pb.height > 0,
      footOpacity: foot ? getComputedStyle(foot).opacity : null,
      cardOnTop: n ? (document.elementFromPoint(n.left + n.width / 2, n.top + 30)?.closest('.map-near-card') !== null) : false,
      sw: document.documentElement.scrollWidth - document.documentElement.clientWidth
    };
  })()`);
  ok(`${name} 打开附近卡片后街道详情收起`, !st.open && st.display === 'none', JSON.stringify({ open: st.open, display: st.display }));
  const ov = st.near && st.visPanel && overlap(st.near, st.panel);
  ok(`${name} 附近卡片与街道详情不重叠`, !ov, JSON.stringify({ near: st.near, panel: st.panel }));
  ok(`${name} 附近卡片在浮层最上层`, st.cardOnTop);
  ok(`${name} 底部统计条让位`, st.footOpacity === '0', st.footOpacity);
  ok(`${name} 无横向溢出`, st.sw <= 0, String(st.sw));
  await shot(c, `${OUT}/v14-panel-near-${name}.png`);
  /* 再点街道详情：附近收起，抽屉恢复 */
  await tapVisible(c, '#btnPanel');
  await sleep(1600);
  const back = await js(c, `({ near: !!document.querySelector('.map-near-card'), open: document.getElementById('panelSheet').classList.contains('open') })`);
  ok(`${name} 点街道详情后附近卡片收起`, !back.near && back.open, JSON.stringify(back));
  await shot(c, `${OUT}/v14-panel-back-${name}.png`);
  ok(`${name} 控制台错误为 0`, clean(c).length === 0, clean(c).slice(0, 3).join(' | '));
  c.close(); await closePage(page);
}

await launch();
await runDesktop();
await runMobile(390, 844, '390');
await runMobile(768, 1024, '768');
console.log('\nRESULT', res.filter(Boolean).length + '/' + res.length);
closeBrowser();
