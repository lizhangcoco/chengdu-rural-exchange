import { launch, newPage } from './cdp.mjs';

const PORT = 9444;
const BASE = process.env.BASE || 'http://203.25.223.8:8083';
const chrome = await launch(PORT, { width: 1440, height: 900 });
const page = await newPage(PORT, `${BASE}/#/map`, { width: 1440, height: 900 });
const errs = [];
page.ws.addEventListener('message', (ev) => {
  const m = JSON.parse(ev.data);
  if (m.method === 'Runtime.exceptionThrown') errs.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
});
await page.waitFor('!!window.__tdtMap');
await new Promise((r) => setTimeout(r, 2600));
const data = await page.evaluate(`fetch('/api/map/projects').then(r=>r.json())`, true);
const gsz = {}; data.points.forEach((x) => { const k = `${x.lat},${x.lng}`; gsz[k] = (gsz[k] || 0) + 1; });
const p = data.points.find((x) => x.category === 'dealt' && x.precision === 'community' && x.industry && gsz[`${x.lat},${x.lng}`] === 1);
await page.evaluate(`(() => { window.__tdtMap.setView([${p.lat}, ${p.lng}], 14, { animate: false }); return true; })()`);
await new Promise((r) => setTimeout(r, 900));
const pos = await page.evaluate(`(() => { const pt = window.__tdtMap.latLngToContainerPoint([${p.lat}, ${p.lng}]); const b = window.__tdtMap.getContainer().getBoundingClientRect(); return { x: b.left + pt.x, y: b.top + pt.y }; })()`);
await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: pos.x, y: pos.y, buttons: 0 });
await new Promise((r) => setTimeout(r, 300));
await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: pos.x, y: pos.y, button: 'left', clickCount: 1 });
await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: pos.x, y: pos.y, button: 'left', clickCount: 1 });
await new Promise((r) => setTimeout(r, 1500));
const card = await page.evaluate(`(() => {
  const box = document.querySelector('#pointCard');
  return {
    rows: box ? [...box.querySelectorAll('.pc-rows > div')].map(d => d.innerText.replace(/\\s+/g,' ').trim()).slice(0, 3) : null,
    badges: box ? [...box.querySelectorAll('.pc-badge')].map(b => ({ t: b.innerText.trim(), bg: getComputedStyle(b).backgroundColor })) : null,
    labels: [...document.querySelectorAll('#filterSheet .fld-label')].map(x => x.innerText.trim())
  };
})()`);
/* 点街道列表第一项，读街道面板的类型色块 */
await page.evaluate(`(() => { const f = document.querySelector('#filterSheet'); if (f) f.classList.add('open'); const b = document.querySelector('#streetList button'); if (b) b.click(); return true; })()`);
await new Promise((r) => setTimeout(r, 2000));
const street = await page.evaluate(`(() => ({
  mixDot: [...document.querySelectorAll('.mp-section .mix-row .dot')].map(d => getComputedStyle(d).backgroundColor),
  mixBar: [...document.querySelectorAll('.mp-section .mix-bar i')].map(d => getComputedStyle(d).backgroundColor),
  admit: [...document.querySelectorAll('.admit-list b')].map(b => getComputedStyle(b).color),
  rows: [...document.querySelectorAll('#streetPanel .row-meta')].map(r => r.innerText.replace(/\\s+/g,' ').trim()).slice(0, 3)
}))()`);
/* 项目库列表的类型徽标 */
await page.evaluate(`location.hash = '#/projects'`);
await new Promise((r) => setTimeout(r, 2600));
const list = await page.evaluate(`(() => {
  const b = document.querySelector('.badge-type');
  return b ? { txt: b.innerText.trim(), bg: getComputedStyle(b).backgroundColor, color: getComputedStyle(b).color, inline: b.getAttribute('style') } : null;
})()`);
/* 首页列表同一徽标 */
await page.evaluate(`location.hash = '#/'`);
await new Promise((r) => setTimeout(r, 2600));
const home = await page.evaluate(`(() => {
  const b = document.querySelector('.badge-type');
  const ctx = document.querySelector('canvas');
  return { badge: b ? { txt: b.innerText.trim(), bg: getComputedStyle(b).backgroundColor, inline: b.getAttribute('style') } : null, canvas: !!ctx };
})()`);
console.log(JSON.stringify({ project: { id: p.id, industry: p.industry }, card, street, list, home, errors: errs.slice(0, 3) }, null, 1));
page.close(); chrome.kill();
