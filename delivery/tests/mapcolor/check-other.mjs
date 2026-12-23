import { launch, newPage } from './cdp.mjs';

const PORT = 9395;
const BASE = 'http://203.25.223.8:8083';
const chrome = await launch(PORT, { width: 1440, height: 900 });
const page = await newPage(PORT, `${BASE}/#/map`, { width: 1440, height: 900 });
await page.waitFor('!!window.__tdtMap');
await new Promise((r) => setTimeout(r, 2500));
const out = await page.evaluate(`(() => {
  const b = document.querySelector('#stateChips [data-state="other"]'); if (b) b.click();
  return new Promise(res => setTimeout(() => {
    const fills = {};
    [...document.querySelectorAll('#tdtMap path')].forEach(p => { const f = p.getAttribute('fill'); if (f) fills[f] = (fills[f]||0)+1; });
    const statusColors = ['#1f7a45','#c2611a','#8a94a6','#7b5ea7'];
    const colored = Object.entries(fills).filter(([k]) => statusColors.includes(k)).reduce((a,[,v]) => a+v, 0);
    res({ audit: (document.querySelector('.fd-audit')||{}).innerText || '', fills, colored, chips: [...document.querySelectorAll('#stateChips [data-state]')].map(x => x.innerText.replace(/\\s+/g,' ').trim()) });
  }, 900));
})()`, true);
console.log(JSON.stringify(out, null, 1));
page.close(); chrome.kill();
