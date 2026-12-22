import { execFileSync } from 'node:child_process';
import { launch, newPage, init, go, js, tap, tapSel, tapVisible, click, shot, sleep, waitFor, closeBrowser, closePage } from './lib.mjs';

const BASE = 'http://203.25.223.8:8083';
const OUT = '/workspace/chengdu-rural-exchange-dvmixecw/delivery/screenshots';
const res = [];
const ok = (n, p, i = '') => { res.push(p); console.log(`${p ? 'PASS' : 'FAIL'} ${n}${i ? ` | ${i}` : ''}`); };
const clean = (c) => c.errors.filter((e) => !/favicon|404|tianditu|503/i.test(e));

async function locateByPick(c) {
  await tapVisible(c, '#topLoc [data-loc-ask]');
  await waitFor(c, '.pick-mask .pick-map', 9000);
  await sleep(900);
  const b = await js(c, `(() => { const r = document.querySelector('.pick-map').getBoundingClientRect(); return { x: r.x + r.width * 0.52, y: r.y + r.height * 0.48 }; })()`);
  await click(c, b.x, b.y);
  await sleep(2200);
  await tapSel(c, '[data-pick-ok]');
  await sleep(3400);
  return JSON.parse(await js(c, `sessionStorage.getItem('rj.loc.v1')`) || '{}');
}

async function nearToStreet(c, name) {
  await tapVisible(c, '#btnMyLoc');
  await sleep(2800);
  const info = await js(c, `(() => { const el = document.querySelector('.map-near-card'); return el ? { addr: el.querySelector('.map-near-addr')?.textContent.replace(/\\s+/g,' ').trim(), btn: !!el.querySelector('[data-near-street]'), code: el.querySelector('[data-near-street]')?.dataset.nearStreet } : null; })()`);
  ok(`${name} 我的位置显示反查街道+村`, /当前位置：.*街道/.test(info?.addr || ''), info?.addr);
  ok(`${name} 提供查看街道详情按钮`, !!info?.btn);
  await shot(c, `${OUT}/v15-near-${name}.png`);
  await tapVisible(c, '[data-near-street]');
  await sleep(3200);
  const st = await js(c, `(() => {
    const p = document.getElementById('panelSheet');
    return {
      title: document.getElementById('panelTitle')?.textContent.trim(),
      banner: document.querySelector('.mp-loc-banner')?.textContent.replace(/\\s+/g,' ').trim(),
      near: !!document.querySelector('.map-near-card'),
      assets: [...document.querySelectorAll('#streetPanel .asset-dist')].map((e) => e.textContent.trim()),
      open: p.classList.contains('open'),
      sw: document.documentElement.scrollWidth - document.documentElement.clientWidth
    };
  })()`);
  ok(`${name} 点按钮后街道详情切到该街道`, /街道/.test(st.title || '') && st.title !== '未匹配到街道', st.title);
  ok(`${name} 显示“你在这个街道内”+距离`, /你在这个街道内/.test(st.banner) && /距当前位置/.test(st.banner), st.banner);
  ok(`${name} 附近卡片收起（互斥）`, !st.near);
  ok(`${name} 街道资产带距离`, st.assets.length > 0, st.assets.slice(0, 3).join(' / '));
  ok(`${name} 无横向溢出`, st.sw <= 0, String(st.sw));
  await shot(c, `${OUT}/v15-street-${name}.png`);
  return st;
}

async function runViewport(width, height, name, mobile) {
  const page = await newPage('about:blank');
  const c = await init(page, { width, height, mobile });
  await go(c, `${BASE}/`, 2800);
  await waitFor(c, '#topLoc [data-loc-ask]', 9000);
  const loc = await locateByPick(c);
  ok(`${name} 定位/选点写入全局位置`, Number.isFinite(loc.lng), `${loc.lng},${loc.lat} · ${loc.street || ''} ${loc.village || ''}`);
  await go(c, `${BASE}/#/map`, 5600);
  await waitFor(c, '#btnMyLoc', 9000);
  await nearToStreet(c, name);
  if (name === '1440') {
    const box = await js(c, `(() => { const p = document.getElementById('panelSheet').getBoundingClientRect(); const n = document.querySelector('.map-near-card')?.getBoundingClientRect(); const z = document.querySelector('.leaflet-bottom.leaflet-right')?.getBoundingClientRect(); return { near: !!n, panelRight: p.right, zoom: z && { top: z.top, bottom: z.bottom }, vh: innerHeight }; })()`);
    ok('1440 两面板不共存、缩放控件完整', !box.near && box.zoom && box.zoom.bottom <= box.vh, JSON.stringify(box));
  }
  ok(`${name} 控制台错误为 0`, clean(c).length === 0, clean(c).slice(0, 3).join(' | '));
  c.close(); await closePage(page);
  return loc;
}

async function markerAndProject() {
  const page = await newPage('about:blank');
  const c = await init(page, { width: 1440, height: 900 });
  await go(c, `${BASE}/#/map`, 5600);
  await waitFor(c, '#btnMyLoc', 9000);
  await js(c, `import('/assets/js/location.js').then((m) => m.setLoc({ lng: 104.1419, lat: 30.4225, source: 'pick', label: '兴隆街道 · 天明村1组', addr: '四川省成都市双流区兴隆街道天明村1组', street: '兴隆街道', village: '天明村1组' }))`);
  await sleep(600);
  /* 自定义标记：点击后街道详情自动填充并带来源 */
  await js(c, `(() => { const el = [...document.querySelectorAll('.mark-icon')].find((x) => x.textContent.includes('验收示例点位')); if (!el) return false; el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })); return true; })()`).then(async (hit) => {
    ok('1440 自定义标记可见', !!hit);
    await sleep(2800);
    const mi = await js(c, `({ title: document.getElementById('panelTitle')?.textContent.trim(), banner: document.querySelector('.mp-loc-banner')?.textContent.replace(/\\s+/g,' ').trim() })`);
    ok('1440 点自定义标记→街道详情填充并标注来源', /自定义标记「验收示例点位」/.test(mi.banner || ''), JSON.stringify(mi));
    await shot(c, `${OUT}/v15-marker-1440.png`);
  });
  /* 项目点位点击 */
  const gp = await (await fetch(`${BASE}/api/map/projects`)).json();
  const pt = gp.points.find((x) => x.hasCoord && x.precision === 'community') || gp.points.find((x) => x.hasCoord);
  await js(c, `(() => { window.__tdtMap.setView([${pt.lat}, ${pt.lng}], 16, { animate: false }); return true; })()`);
  await sleep(1600);
  const px = await js(c, `(() => { const m = window.__tdtMap; const p = m.latLngToContainerPoint([${pt.lat}, ${pt.lng}]); const r = document.getElementById('tdtMap').getBoundingClientRect(); return { x: r.x + p.x, y: r.y + p.y }; })()`);
  await click(c, px.x, px.y);
  await sleep(2800);
  const pi = await js(c, `({ title: document.getElementById('panelTitle')?.textContent.trim(), banner: document.querySelector('.mp-loc-banner')?.textContent.replace(/\\s+/g,' ').trim(), len: document.getElementById('streetPanel')?.textContent.trim().length })`);
  ok('1440 点项目点→街道详情切到所属街道', pi.title === pt.street && pi.len > 200, JSON.stringify({ title: pi.title, street: pt.street, banner: pi.banner }));
  await shot(c, `${OUT}/v15-project-1440.png`);
  ok('1440 标记/项目流程控制台错误为 0', clean(c).length === 0, clean(c).slice(0, 3).join(' | '));
  c.close(); await closePage(page);
}

await launch();
const loc = await runViewport(390, 844, '390', true);
await runViewport(768, 1024, '768', true);
await runViewport(1440, 900, '1440', false);

/* 生产验收示例标记：截图后删除，不留在线上 */
const mk = JSON.parse(execFileSync('curl', ['-s', '-X', 'POST', `${BASE}/api/markers`, '-H', 'content-type: application/json', '--data', JSON.stringify({ name: '验收示例点位', note: '街道联动验收用，截图后删除', lng: 104.1419, lat: 30.4225, addr: '四川省成都市双流区兴隆街道天明村1组', street: '兴隆街道', village: '天明村1组', operator: '验收' })]).toString());
console.log('marker created', mk.id);
await markerAndProject();
execFileSync('curl', ['-s', '-o', '/dev/null', '-w', '%{http_code}', '-X', 'DELETE', `${BASE}/api/admin/markers/${mk.id}`, '-H', `x-admin-token: ${process.env.ADMIN_TOKEN || ''}`]);
console.log('\nRESULT', res.filter(Boolean).length + '/' + res.length);
closeBrowser();
