import { launch, newPage } from './cdp.mjs';
import fs from 'node:fs';

const BASE = process.env.BASE || 'http://203.25.223.8:8083';
const OUT = process.env.OUT;
fs.mkdirSync(OUT, { recursive: true });
const shot = async (page, name) => fs.writeFileSync(`${OUT}/${name}.png`, Buffer.from((await page.send('Page.captureScreenshot', { format: 'png' })).result.data, 'base64'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const out = {};

/* 首页导航（生产） */
{
  const chrome = await launch(9701, { width: 1440, height: 900 });
  const page = await newPage(9701, `${BASE}/#/`, { width: 1440, height: 900 });
  await page.waitFor('!!document.querySelector("#nav")');
  await sleep(1500);
  out.widths = [];
  for (const w of [1440, 1280, 1024]) {
    await page.send('Emulation.setDeviceMetricsOverride', { width: w, height: 900, deviceScaleFactor: 1, mobile: false });
    await sleep(450);
    out.widths.push(await page.evaluate(`(() => {
      const nav = document.querySelector('#nav');
      const kids = [...nav.children].filter((el) => el.getBoundingClientRect().width > 0);
      const cs = kids.map((el) => { const b = el.getBoundingClientRect(); return b.top + b.height / 2; });
      return { w: innerWidth, navH: Math.round(nav.getBoundingClientRect().height), spread: Math.max(...cs) - Math.min(...cs), pageOverflow: document.documentElement.scrollWidth - innerWidth, navOverflow: nav.scrollWidth - nav.clientWidth };
    })()`));
  }
  await page.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await sleep(400);
  out.menu = await page.evaluate(`[...document.querySelectorAll('#navValueMenu a')].map(a => a.textContent.trim() + ' -> ' + a.getAttribute('href'))`);
  const pt = await page.evaluate(`(() => { const b = document.querySelector('#navValueBtn').getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; })()`);
  await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: pt.x, y: pt.y, buttons: 0 });
  await sleep(450);
  out.hover = await page.evaluate(`getComputedStyle(document.querySelector('#navValueMenu')).display`);
  await shot(page, 'nav-dropdown-1440');
  await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 4, y: 520, buttons: 0 });
  await sleep(350);
  out.hoverClose = await page.evaluate(`getComputedStyle(document.querySelector('#navValueMenu')).display`);
  await page.evaluate(`document.querySelector('#navValueBtn').click()`);
  await sleep(300);
  out.clickOpen = await page.evaluate(`getComputedStyle(document.querySelector('#navValueMenu')).display`);
  await page.evaluate(`document.body.click()`);
  await sleep(300);
  out.outsideClose = await page.evaluate(`getComputedStyle(document.querySelector('#navValueMenu')).display`);
  await page.evaluate(`document.querySelector('#navValueBtn').click()`);
  await sleep(250);
  await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await sleep(300);
  out.escClose = await page.evaluate(`getComputedStyle(document.querySelector('#navValueMenu')).display`);
  page.close(); chrome.kill();
}

/* 未登录访问合同台账 */
{
  const chrome = await launch(9702, { width: 1440, height: 900 });
  const page = await newPage(9702, `${BASE}/contracts.html`, { width: 1440, height: 900 });
  await sleep(2800);
  out.anon = await page.evaluate(`({ href: location.href, hasNext: location.search.includes('next='), loginForm: !!document.querySelector('#u') })`);
  page.close(); chrome.kill();
}

/* 手机端首页导航 */
{
  const chrome = await launch(9703, { width: 390, height: 844 });
  const page = await newPage(9703, `${BASE}/#/`, { width: 390, height: 844 });
  await page.waitFor('!!document.querySelector("#menuBtn")');
  await sleep(1500);
  await page.evaluate(`document.querySelector('#menuBtn').click()`);
  await sleep(400);
  await page.evaluate(`document.querySelector('#navValueBtn').click()`);
  await sleep(450);
  out.mobile = await page.evaluate(`(() => ({
    navOpen: document.querySelector('#nav').classList.contains('open'),
    ddOpen: document.querySelector('#navValue').classList.contains('is-open'),
    menuDisplay: getComputedStyle(document.querySelector('#navValueMenu')).display,
    overflow: document.documentElement.scrollWidth - innerWidth,
    menu: [...document.querySelectorAll('#navValueMenu a')].map(a => a.textContent.trim())
  }))()`);
  await shot(page, 'nav-mobile-390');
  page.close(); chrome.kill();
}

console.log(JSON.stringify(out, null, 1));
