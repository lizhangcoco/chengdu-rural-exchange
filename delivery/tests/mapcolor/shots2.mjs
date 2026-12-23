import { launch, newPage } from './cdp.mjs';
import fs from 'node:fs';

const BASE = process.env.BASE || 'http://203.25.223.8:8083';
const OUT = process.env.OUT;
fs.mkdirSync(OUT, { recursive: true });
const shot = async (page, name) => fs.writeFileSync(`${OUT}/${name}.png`, Buffer.from((await page.send('Page.captureScreenshot', { format: 'png' })).result.data, 'base64'));

async function open(w, h, port) {
  const chrome = await launch(port, { width: w, height: h });
  const page = await newPage(port, `${BASE}/#/map`, { width: w, height: h });
  await page.waitFor(`location.href.includes('/#/map')`);
  await page.waitFor('!!window.__tdtMap');
  await new Promise((r) => setTimeout(r, 2600));
  return { chrome, page };
}

/* 1440：图例色块 + 待核图层 */
let { chrome, page } = await open(1440, 900, 9381);
await page.evaluate(`(() => {
  const f = document.querySelector('#filterSheet'); if (f) f.classList.add('open');
  const m = document.querySelector('.foot-more'); if (m && m.getAttribute('aria-expanded') === 'false') m.click();
  return true;
})()`);
await new Promise((r) => setTimeout(r, 800));
await page.evaluate(`(() => {
  const lg = document.querySelector('#catLegend');
  if (lg) lg.scrollIntoView({ block: 'center' });
  return true;
})()`);
await new Promise((r) => setTimeout(r, 500));
await shot(page, 'legend-colors-1440');
await page.evaluate(`(() => {
  const c = [...document.querySelectorAll('#layerChips [data-layer]')].find(x => x.dataset.layer === 'pending');
  if (c) c.click();
  window.__tdtMap.setView([30.42, 104.14], 11, { animate: false });
  return true;
})()`);
await new Promise((r) => setTimeout(r, 1800));
await shot(page, 'pending-layer-1440');
page.close(); chrome.kill();

/* 390：图例色块 */
({ chrome, page } = await open(390, 844, 9382));
await page.evaluate(`(() => {
  const b = document.querySelector('#btnFilters'); if (b) b.click();
  return true;
})()`);
await new Promise((r) => setTimeout(r, 900));
await page.evaluate(`(() => {
  const lg = document.querySelector('#catLegend');
  if (lg) lg.scrollIntoView({ block: 'center' });
  return true;
})()`);
await new Promise((r) => setTimeout(r, 500));
await shot(page, 'legend-colors-390');
page.close(); chrome.kill();
/* 768：图例色块 */
({ chrome, page } = await open(768, 1024, 9383));
await page.evaluate(`(() => {
  const b = document.querySelector('#btnFilters'); if (b) b.click();
  return true;
})()`);
await new Promise((r) => setTimeout(r, 900));
await page.evaluate(`(() => {
  const lg = document.querySelector('#catLegend');
  if (lg) lg.scrollIntoView({ block: 'center' });
  return true;
})()`);
await new Promise((r) => setTimeout(r, 500));
await shot(page, 'legend-colors-768');
page.close(); chrome.kill();
console.log('ok');
