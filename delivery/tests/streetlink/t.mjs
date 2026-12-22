import { launch, newPage, init, go, js, tap, tapSel, tapVisible, click, shot, sleep, waitFor, closeBrowser, closePage } from './lib.mjs';

const BASE = 'http://127.0.0.1:8899';
const OUT = '/tmp/w15/shots';
const res = [];
const ok = (n, p, i = '') => { res.push(p); console.log(`${p ? 'PASS' : 'FAIL'} ${n}${i ? ` | ${i}` : ''}`); };
const clean = (c) => c.errors.filter((e) => !/favicon|404|tianditu|503|\/api\/geo\/reverse/i.test(e));

async function setLoc(c) {
  await js(c, `import('/assets/js/location.js').then((m) => m.setLoc({ lng: 104.1419, lat: 30.4225, source: 'pick', label: '兴隆街道 · 天明村1组', addr: '四川省成都市双流区兴隆街道天明村1组', street: '兴隆街道', village: '天明村1组' }))`);
  await sleep(500);
}

async function nearStreetFlow(c, name) {
  await tapVisible(c, '#btnMyLoc');
  await sleep(2600);
  const info = await js(c, `(() => { const el = document.querySelector('.map-near-card'); return el ? { addr: el.querySelector('.map-near-addr')?.textContent.replace(/\\s+/g,' ').trim(), btn: !!el.querySelector('[data-near-street]'), warn: !!el.querySelector('.map-near-warn') } : null; })()`);
  ok(`${name} 我的位置卡片显示“当前位置：街道+村”`, /当前位置：兴隆街道 天明村1组/.test(info?.addr || ''), info?.addr);
  ok(`${name} 提供“查看街道详情”按钮`, !!info?.btn);
  await shot(c, `${OUT}/${name}-near-streetbtn.png`);
  await tapVisible(c, '[data-near-street]');
  await sleep(3000);
  const st = await js(c, `(() => {
    const p = document.getElementById('panelSheet');
    const pr = getComputedStyle(p);
    const banner = document.querySelector('.mp-loc-banner')?.textContent.replace(/\\s+/g,' ').trim();
    const near = document.querySelector('.map-near-card');
    const assets = [...document.querySelectorAll('#streetPanel .asset-dist')].map((e) => e.textContent.trim());
    const title = document.getElementById('panelTitle')?.textContent.trim();
    const open = p.classList.contains('open');
    return { title, banner, near: !!near, assets, open, display: pr.display, sw: document.documentElement.scrollWidth - document.documentElement.clientWidth };
  })()`);
  ok(`${name} 点按钮后街道详情切到兴隆街道`, st.title === '兴隆街道', st.title);
  ok(`${name} 显示“你在这个街道内”与距离`, /你在这个街道内/.test(st.banner) && /距当前位置/.test(st.banner), st.banner);
  ok(`${name} 附近卡片已收起（互斥）`, !st.near, String(st.near));
  ok(`${name} 街道资产按距离展示`, st.assets.length > 0, st.assets.slice(0, 4).join(' / '));
  ok(`${name} 无横向溢出`, st.sw <= 0, String(st.sw));
  await shot(c, `${OUT}/${name}-street-linked.png`);
  return st;
}

async function run390() {
  const page = await newPage('about:blank');
  const c = await init(page, { width: 390, height: 844, mobile: true });
  await go(c, `${BASE}/#/map`, 5600);
  await waitFor(c, '#btnMyLoc', 9000);
  await setLoc(c);
  await nearStreetFlow(c, '390');

  /* 自定义标记：点“黎章测试”→ 街道详情填兴隆街道，带来源 */
  await js(c, `(() => { window.__tdtMap.setView([30.4225, 104.1419], 14, { animate: false }); return true; })()`);
  await sleep(1200);
  const mk = await js(c, `(() => { const el = [...document.querySelectorAll('.mark-icon')].find((x) => x.textContent.includes('黎章测试')); if (!el) return false; el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })); return true; })()`);
  ok('390 自定义标记可见', !!mk, String(mk));
  if (mk) {
    await sleep(2600);
    const mi = await js(c, `({ title: document.getElementById('panelTitle')?.textContent.trim(), banner: document.querySelector('.mp-loc-banner')?.textContent.replace(/\\s+/g,' ').trim(), open: document.getElementById('panelSheet').classList.contains('open') })`);
    ok('390 点自定义标记后街道详情切到兴隆街道', mi.title === '兴隆街道', mi.title);
    ok('390 街道详情标注来源“自定义标记「黎章测试」”', /自定义标记「黎章测试」/.test(mi.banner || ''), mi.banner);
    await shot(c, `${OUT}/390-marker-street.png`);
  }

  /* 未匹配街道：点“未匹配街道测试点” */
  await js(c, `(() => { window.__tdtMap.setView([30.46, 104.05], 14, { animate: false }); return true; })()`);
  await sleep(1200);
  const mk2 = await js(c, `(() => { const el = [...document.querySelectorAll('.mark-icon')].find((x) => x.textContent.includes('未匹配街道测试点')); if (!el) return false; el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })); return true; })()`);
  if (mk2) {
    await sleep(2200);
    const um = await js(c, `({ title: document.getElementById('panelTitle')?.textContent.trim(), body: document.getElementById('streetPanel')?.textContent.replace(/\\s+/g,' ').trim().slice(0, 120) })`);
    ok('390 街道名对不上时显示“未匹配到街道”', um.title === '未匹配到街道' && /未匹配到库内/.test(um.body || ''), JSON.stringify(um));
    await shot(c, `${OUT}/390-unmatched.png`);
  } else {
    ok('390 未匹配标记可见', false);
  }
  ok('390 控制台错误为 0', clean(c).length === 0, clean(c).slice(0, 3).join(' | '));
  c.close(); await closePage(page);
}

async function run768() {
  const page = await newPage('about:blank');
  const c = await init(page, { width: 768, height: 1024, mobile: true });
  await go(c, `${BASE}/#/map`, 5600);
  await waitFor(c, '#btnMyLoc', 9000);
  await setLoc(c);
  await nearStreetFlow(c, '768');
  ok('768 控制台错误为 0', clean(c).length === 0, clean(c).slice(0, 3).join(' | '));
  c.close(); await closePage(page);
}

async function run1440() {
  const page = await newPage('about:blank');
  const c = await init(page, { width: 1440, height: 900 });
  await go(c, `${BASE}/#/map`, 5600);
  await waitFor(c, '#btnMyLoc', 9000);
  await setLoc(c);
  const st = await nearStreetFlow(c, '1440');
  const box = await js(c, `(() => { const p = document.getElementById('panelSheet').getBoundingClientRect(); const n = document.querySelector('.map-near-card')?.getBoundingClientRect(); const z = document.querySelector('.leaflet-bottom.leaflet-right')?.getBoundingClientRect(); return { panel: { l: p.left, r: p.right, t: p.top, b: p.bottom }, near: n && { l: n.left, r: n.right, t: n.top, b: n.bottom }, zoom: z && { l: z.left, r: z.right, t: z.top, b: z.bottom } }; })()`);
  ok('1440 街道详情与附近卡片不共存', !box.near && box.panel.r > 0, JSON.stringify(box));

  /* 自定义标记点击 */
  await js(c, `(() => { window.__tdtMap.setView([30.4225, 104.1419], 14, { animate: false }); return true; })()`);
  await sleep(1200);
  const mk = await js(c, `(() => { const el = [...document.querySelectorAll('.mark-icon')].find((x) => x.textContent.includes('黎章测试')); if (!el) return false; el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })); return true; })()`);
  if (mk) {
    await sleep(2600);
    const mi = await js(c, `({ title: document.getElementById('panelTitle')?.textContent.trim(), banner: document.querySelector('.mp-loc-banner')?.textContent.replace(/\\s+/g,' ').trim() })`);
    ok('1440 点自定义标记后街道详情填兴隆街道', mi.title === '兴隆街道' && /自定义标记「黎章测试」/.test(mi.banner || ''), JSON.stringify(mi));
    await shot(c, `${OUT}/1440-marker-street.png`);
  } else {
    ok('1440 自定义标记可见', false);
  }

  /* 项目点位点击（canvas/svg 点）：根据坐标换算像素点击 */
  const gp = await (await fetch(`${BASE}/api/map/projects`)).json();
  const point = (() => {
    const p = gp.points.find((x) => x.hasCoord && x.precision === 'community') || gp.points.find((x) => x.hasCoord);
    return p ? { lat: p.lat, lng: p.lng, street: p.street } : null;
  })();
  if (!point) ok('1440 项目点位信息可用', false, '缺少 geo 点（仅提示）');
  else {
    await js(c, `(() => { window.__tdtMap.setView([${point.lat}, ${point.lng}], 16, { animate: false }); return true; })()`);
    await sleep(1600);
    const px = await js(c, `(() => { const m = window.__tdtMap; const p = m.latLngToContainerPoint([${point.lat}, ${point.lng}]); const r = document.getElementById('tdtMap').getBoundingClientRect(); return { x: r.x + p.x, y: r.y + p.y }; })()`);
    await click(c, px.x, px.y);
    await sleep(2600);
    const pi = await js(c, `({ title: document.getElementById('panelTitle')?.textContent.trim(), banner: document.querySelector('.mp-loc-banner')?.textContent.replace(/\\s+/g,' ').trim(), body: document.getElementById('streetPanel')?.textContent.replace(/\\s+/g,' ').trim().length })`);
    ok('1440 点项目点后街道详情切到所属街道', pi.title === point.street && pi.body > 200, JSON.stringify({ title: pi.title, street: point.street, banner: pi.banner }));
    await shot(c, `${OUT}/1440-project-street.png`);
  }
  ok('1440 控制台错误为 0', clean(c).length === 0, clean(c).slice(0, 3).join(' | '));
  c.close(); await closePage(page);
}

await launch();
await run390();
await run768();
await run1440();
console.log('\nRESULT', res.filter(Boolean).length + '/' + res.length);
closeBrowser();
