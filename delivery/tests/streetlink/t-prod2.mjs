import { execFileSync } from 'node:child_process';
import { launch, newPage, init, go, js, tapVisible, click, shot, sleep, waitFor, closeBrowser, closePage } from './lib.mjs';

const BASE = 'http://203.25.223.8:8083';
const OUT = '/workspace/chengdu-rural-exchange-dvmixecw/delivery/screenshots';
const res = [];
const ok = (n, p, i = '') => { res.push(p); console.log(`${p ? 'PASS' : 'FAIL'} ${n}${i ? ` | ${i}` : ''}`); };
const clean = (c) => c.errors.filter((e) => !/favicon|404|tianditu|503/i.test(e));
const setLoc = (c) => js(c, `import('/assets/js/location.js').then((m) => m.setLoc({ lng: 104.1419, lat: 30.4225, source: 'pick', label: '兴隆街道 · 天明村1组', addr: '四川省成都市双流区兴隆街道天明村1组', street: '兴隆街道', village: '天明村1组' }))`);

await launch();

/* 1440：自定义标记 + 项目点 */
let page = await newPage('about:blank');
let c = await init(page, { width: 1440, height: 900 });
await go(c, `${BASE}/#/map`, 5600);
await waitFor(c, '#btnMyLoc', 9000);
await setLoc(c);
await sleep(700);
await js(c, `(() => { const el = [...document.querySelectorAll('.mark-icon')].find((x) => x.textContent.includes('验收示例点位')); if (!el) return false; el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })); return true; })()`).then(async (hit) => {
  ok('1440 自定义标记可见', !!hit);
  await sleep(3000);
  const mi = await js(c, `({ title: document.getElementById('panelTitle')?.textContent.trim(), banner: document.querySelector('.mp-loc-banner')?.textContent.replace(/\\s+/g,' ').trim(), assets: [...document.querySelectorAll('.asset-dist')].length })`);
  ok('1440 点标记后街道详情填充并标注来源', mi.title === '兴隆街道' && /自定义标记「验收示例点位」/.test(mi.banner || ''), JSON.stringify({ title: mi.title, banner: mi.banner }));
  await shot(c, `${OUT}/v15-marker-1440.png`);
});
const gp = JSON.parse(execFileSync('curl', ['-s', '--max-time', '25', '--retry', '2', `${BASE}/api/map/projects`], { maxBuffer: 8 * 1024 * 1024 }).toString());
const pt = gp.points.find((x) => x.hasCoord && x.precision === 'community') || gp.points.find((x) => x.hasCoord);
await js(c, `(() => { window.__tdtMap.setView([${pt.lat}, ${pt.lng}], 16, { animate: false }); return true; })()`);
await sleep(1800);
const px = await js(c, `(() => { const m = window.__tdtMap; const p = m.latLngToContainerPoint([${pt.lat}, ${pt.lng}]); const r = document.getElementById('tdtMap').getBoundingClientRect(); return { x: r.x + p.x, y: r.y + p.y }; })()`);
await click(c, px.x, px.y);
await sleep(3000);
const pi = await js(c, `({ title: document.getElementById('panelTitle')?.textContent.trim(), banner: document.querySelector('.mp-loc-banner')?.textContent.replace(/\\s+/g,' ').trim(), len: document.getElementById('streetPanel')?.textContent.trim().length })`);
ok('1440 点项目点→街道详情切到所属街道', pi.title === pt.street && pi.len > 200, JSON.stringify({ title: pi.title, street: pt.street, banner: pi.banner }));
await shot(c, `${OUT}/v15-project-1440.png`);
ok('1440 控制台错误为 0', clean(c).length === 0, clean(c).slice(0, 3).join(' | '));
c.close(); await closePage(page);

/* 390：附近卡片 → 街道详情（重新截图） */
page = await newPage('about:blank');
c = await init(page, { width: 390, height: 844, mobile: true });
await go(c, `${BASE}/#/map`, 5600);
await waitFor(c, '#btnMyLoc', 9000);
await setLoc(c);
await sleep(700);
await tapVisible(c, '#btnMyLoc');
await sleep(2800);
const n390 = await js(c, `(() => { const el = document.querySelector('.map-near-card'); return el ? { addr: el.querySelector('.map-near-addr')?.textContent.replace(/\\s+/g,' ').trim(), btn: !!el.querySelector('[data-near-street]') } : null; })()`);
ok('390 我的位置显示街道+村', /当前位置：兴隆街道 天明村1组/.test(n390?.addr || ''), n390?.addr);
await shot(c, `${OUT}/v15-near-390.png`);
await tapVisible(c, '[data-near-street]');
await sleep(3200);
const s390 = await js(c, `(() => ({ title: document.getElementById('panelTitle')?.textContent.trim(), banner: document.querySelector('.mp-loc-banner')?.textContent.replace(/\\s+/g,' ').trim(), near: !!document.querySelector('.map-near-card'), assets: [...document.querySelectorAll('.asset-dist')].map((e) => e.textContent.trim()), open: document.getElementById('panelSheet').classList.contains('open'), sw: document.documentElement.scrollWidth - document.documentElement.clientWidth }))()`);
ok('390 街道详情切到兴隆街道并显示“你在这个街道内”', s390.title === '兴隆街道' && /你在这个街道内/.test(s390.banner || ''), JSON.stringify({ title: s390.title, banner: s390.banner }));
ok('390 附近卡片收起、抽屉打开、无溢出', !s390.near && s390.open && s390.sw <= 0, JSON.stringify({ near: s390.near, open: s390.open, sw: s390.sw }));
ok('390 街道资产带距离', s390.assets.length > 0, s390.assets.slice(0, 3).join(' / '));
await shot(c, `${OUT}/v15-street-390.png`);
ok('390 控制台错误为 0', clean(c).length === 0, clean(c).slice(0, 3).join(' | '));
c.close(); await closePage(page);

/* 删除生产验收示例标记 */
const del = execFileSync('curl', ['-s', '-w', ' %{http_code}', '-X', 'DELETE', `${BASE}/api/admin/markers/MK000002`, '-H', `x-admin-token: ${process.env.ADMIN_TOKEN || ''}`]).toString();
console.log('delete marker:', del);
console.log('RESULT', res.filter(Boolean).length + '/' + res.length);
closeBrowser();
