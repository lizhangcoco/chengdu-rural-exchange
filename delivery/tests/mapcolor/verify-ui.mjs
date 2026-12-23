import { launch, newPage } from './cdp.mjs';
import fs from 'node:fs';

const BASE = process.env.BASE || 'http://127.0.0.1:8789';
const OUT = process.env.OUT || '/tmp/rjapp/shots';
fs.mkdirSync(OUT, { recursive: true });

const cases = [
  { w: 1440, h: 900, port: 9341 },
  { w: 768, h: 1024, port: 9342 },
  { w: 390, h: 844, port: 9343 }
];
const report = [];
for (const c of cases) {
  const chrome = await launch(c.port, { width: c.w, height: c.h });
  const page = await newPage(c.port, `${BASE}/#/map`, { width: c.w, height: c.h });
  const errs = [];
  page.ws.addEventListener('message', (ev) => {
    const m = JSON.parse(ev.data);
    if (m.method === 'Runtime.exceptionThrown') errs.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errs.push('console.error ' + m.params.args.map((a) => a.value).join(' '));
  });
  try {
    await page.waitFor('!!window.__tdtMap');
    await new Promise((r) => setTimeout(r, 2200));
    const mobile = c.w <= 1180;
    await page.evaluate(`(() => {
      const f = document.querySelector('#filterSheet');
      if (${mobile}) { const b = document.querySelector('#btnFilters'); if (b) b.click(); }
      else if (f && !f.classList.contains('open')) f.classList.add('open');
      const m = document.querySelector('.foot-more');
      if (m && m.getAttribute('aria-expanded') === 'false') m.click();
      return true;
    })()`);
    await new Promise((r) => setTimeout(r, 900));
    const info = await page.evaluate(`(() => {
      const sw = [...document.querySelectorAll('#catLegend i')].map(i => [i.className, getComputedStyle(i).backgroundColor, i.parentElement.textContent.trim()]);
      const chips = [...document.querySelectorAll('#stateChips [data-state]')].map(b => b.innerText.replace(/\\s+/g,' ').trim());
      const audit = (document.querySelector('.fd-audit')||{}).innerText || '';
      const legendTypes = [...document.querySelectorAll('.map-legend')].slice(-1)[0].innerText.replace(/\\s+/g,' ').trim();
      const sheet = document.querySelector('#filterSheet');
      return {
        sw, chips, audit, legendTypes,
        footKpi: (document.querySelector('.foot-kpis')||{}).innerText.replace(/\\s+/g,' ').trim(),
        overflowX: document.documentElement.scrollWidth - innerWidth,
        overflowY: document.documentElement.scrollHeight - innerHeight,
        sheetOpen: sheet ? sheet.classList.contains('open') : null,
        sheetScrollW: sheet ? sheet.scrollWidth - sheet.clientWidth : null
      };
    })()`);
    const filtered = await page.evaluate(`(() => {
      const b = document.querySelector('#stateChips [data-state="listed"]'); if (b) b.click();
      return new Promise(res => setTimeout(() => {
        const fills = {};
        [...document.querySelectorAll('#tdtMap path')].forEach(p => { const f = p.getAttribute('fill'); if (f) fills[f] = (fills[f]||0)+1; });
        res({
          audit: (document.querySelector('.fd-audit')||{}).innerText || '',
          footKpi: (document.querySelector('.foot-kpis')||{}).innerText.replace(/\\s+/g,' ').trim(),
          fills,
          active: [...document.querySelectorAll('#stateChips .active')].map(x => x.innerText.replace(/\\s+/g,' ').trim())
        });
      }, 800));
    })()`, true);
    const shot1 = await page.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(`${OUT}/legend-list-${c.w}.png`, Buffer.from(shot1.result.data, 'base64'));
    await page.evaluate(`(() => { const b = document.querySelector('#stateChips [data-state="all"]'); if (b) b.click(); return true; })()`);
    await new Promise((r) => setTimeout(r, 700));
    const shot2 = await page.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(`${OUT}/legend-all-${c.w}.png`, Buffer.from(shot2.result.data, 'base64'));
    report.push({ viewport: `${c.w}x${c.h}`, ...info, filtered, errors: errs });
  } finally {
    page.close();
    chrome.kill();
  }
}
console.log(JSON.stringify(report, null, 1));
