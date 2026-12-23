import { launch, newPage } from './cdp.mjs';
import fs from 'node:fs';

const BASE = process.env.BASE || 'http://127.0.0.1:8789';
const OUT = process.env.OUT;
fs.mkdirSync(OUT, { recursive: true });
const shot = async (page, name) => fs.writeFileSync(`${OUT}/${name}.png`, Buffer.from((await page.send('Page.captureScreenshot', { format: 'png' })).result.data, 'base64'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const chrome = await launch(9711, { width: 1440, height: 900 });
const page = await newPage(9711, `${BASE}/contracts.html`, { width: 1440, height: 900 });
const errs = [];
page.ws.addEventListener('message', (ev) => {
  const m = JSON.parse(ev.data);
  if (m.method === 'Runtime.exceptionThrown') errs.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
});
await sleep(2500);
const redirect = await page.evaluate('location.href');
await page.waitFor('!!document.querySelector("#u")');
await page.evaluate(`(() => { document.querySelector('#u').value='qa_nav'; document.querySelector('#p').value='QaNav#2026'; document.querySelector('#go').click(); return true; })()`);
await sleep(3200);
const after = await page.evaluate('location.href');
await page.waitFor('!!document.querySelector("#navValue")');
const state = await page.evaluate(`(() => {
  const nav = document.querySelector('#nav');
  const kids = [...nav.children].filter((el) => el.getBoundingClientRect().width > 0);
  const cs = kids.map((el) => { const b = el.getBoundingClientRect(); return b.top + b.height / 2; });
  return {
    ddActive: document.querySelector('#navValue').classList.contains('is-active'),
    itemActive: document.querySelector('#navValueMenu a[href="/contracts.html"]').classList.contains('active'),
    ariaCurrent: document.querySelector('#navValueMenu a[href="/contracts.html"]').getAttribute('aria-current'),
    navH: Math.round(nav.getBoundingClientRect().height),
    spread: Math.max(...cs) - Math.min(...cs),
    tabs: [...document.querySelectorAll('.tabs button')].map(b => b.textContent.trim()),
    pageOverflow: document.documentElement.scrollWidth - innerWidth
  };
})()`);
await page.evaluate(`document.querySelector('#navValueBtn').click()`);
await sleep(450);
const openState = await page.evaluate(`getComputedStyle(document.querySelector('#navValueMenu')).display`);
await shot(page, 'contracts-nav-1440');
await page.evaluate(`document.body.click()`);
await sleep(300);
/* 1024 / 768 / 390 */
const widths = {};
for (const w of [1024, 768, 390]) {
  await page.send('Emulation.setDeviceMetricsOverride', { width: w, height: 900, deviceScaleFactor: 1, mobile: w < 640 });
  await sleep(500);
  widths[w] = await page.evaluate(`(() => {
    const nav = document.querySelector('#nav');
    const kids = [...nav.children].filter((el) => el.getBoundingClientRect().width > 0);
    const cs = kids.map((el) => { const b = el.getBoundingClientRect(); return b.top + b.height / 2; });
    return { navVisible: getComputedStyle(nav).display !== 'none', rows: new Set(kids.map(el => el.getBoundingClientRect().top.toFixed(1))).size, spread: cs.length ? Math.max(...cs) - Math.min(...cs) : 0, overflow: document.documentElement.scrollWidth - innerWidth, menuBtn: getComputedStyle(document.querySelector('#menuBtn')).display };
  })()`);
  if (w <= 768) {
    await page.evaluate(`document.querySelector('#menuBtn').click()`);
    await sleep(400);
    await page.evaluate(`document.querySelector('#navValueBtn').click()`);
    await sleep(400);
    widths[w].mobile = await page.evaluate(`({ navOpen: document.querySelector('#nav').classList.contains('open'), ddOpen: document.querySelector('#navValue').classList.contains('is-open'), display: getComputedStyle(document.querySelector('#navValueMenu')).display, overflow: document.documentElement.scrollWidth - innerWidth })`);
    if (w === 390) await shot(page, 'contracts-nav-390');
    await page.evaluate(`document.querySelector('#menuBtn').click()`);
    await sleep(250);
  }
}
console.log(JSON.stringify({ redirect, after, state, openState, widths, errors: errs.slice(0, 5) }, null, 1));
page.close(); chrome.kill();
