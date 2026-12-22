/* 第二批 UI 验收（headless Chrome + CDP）：进度查询页、后台系统状态、资产坐标补录
 * 用法：
 *   BASE=http://127.0.0.1:8789 TOKEN=<break-glass> CODE=XQ202612220001 PHONE=7777 \
 *   OUT=/tmp/shots CHROME_BIN=/opt/google/chrome/chrome node tests/ui.mjs
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const BASE = process.env.BASE || 'http://127.0.0.1:8789';
const TOKEN = process.env.TOKEN || '';
const CODE = process.env.CODE || '';
const PHONE = process.env.PHONE || '7777';
const OUT = process.env.OUT || '/tmp/shots';
const CHROME = process.env.CHROME_BIN || '/opt/google/chrome/chrome';
fs.mkdirSync(OUT, { recursive: true });

const results = [];
const ok = (name, cond, detail = '') => {
  results.push({ name, ok: Boolean(cond), detail });
  console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${detail ? ' :: ' + detail : ''}`);
};
const must = (c, m) => { if (!c) throw new Error(m); };

async function launch(port = 9339, dir = '/tmp/b2chrome') {
  fs.rmSync(dir, { recursive: true, force: true });
  const proc = spawn(CHROME, [
    '--headless=new', '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage',
    `--remote-debugging-port=${port}`, `--user-data-dir=${dir}`, '--hide-scrollbars', 'about:blank'
  ], { stdio: 'ignore' });
  for (let i = 0; i < 80; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/json/version`);
      if (r.ok) return { proc, port };
    } catch { /* retry */ }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('chrome 启动失败');
}

async function newPage(port, url = 'about:blank') {
  const res = await fetch(`http://127.0.0.1:${port}/json/new?${encodeURIComponent(url)}`, { method: 'PUT' });
  const target = await res.json();
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  let seq = 0;
  const pending = new Map();
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) {
      const { resolve, reject } = pending.get(m.id);
      pending.delete(m.id);
      m.error ? reject(new Error(m.error.message)) : resolve(m.result);
    }
  };
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++seq;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
  await send('Page.enable');
  await send('Runtime.enable');
  const page = {
    send,
    async js(expr) {
      const r = await send('Runtime.evaluate', { expression: `(()=>{${expr}})()`, returnByValue: true, awaitPromise: true });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.text + ' ' + (r.exceptionDetails.exception?.description || ''));
      return r.result.value;
    },
    async waitFor(expr, timeout = 15000) {
      const end = Date.now() + timeout;
      while (Date.now() < end) {
        if (await page.js(`return Boolean(${expr});`)) return true;
        await new Promise((r) => setTimeout(r, 250));
      }
      throw new Error(`等待超时：${expr}`);
    },
    async go(u) {
      await send('Page.navigate', { url: u });
      await page.waitFor("document.readyState==='complete'", 20000);
    },
    async viewport(width, height) {
      await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 600 });
    },
    async shot(file) {
      const r = await send('Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(file, Buffer.from(r.data, 'base64'));
    },
    close() { try { ws.close(); } catch { /* ignore */ } }
  };
  return page;
}

const { proc, port } = await launch();
let page;
try {
  page = await newPage(port, 'about:blank');

  /* 1. 提交进度查询页：三端无横向溢出 + 查询结果时间线 */
  for (const [w, h, tag] of [[390, 844, '390'], [768, 1024, '768'], [1440, 900, '1440']]) {
    await page.viewport(w, h);
    await page.go(`${BASE}/progress.html`);
    await page.waitFor("document.querySelector('#qForm')");
    const overflow = await page.js('return document.documentElement.scrollWidth - window.innerWidth;');
    ok(`进度查询页 ${tag} 无横向溢出`, overflow <= 1, `overflow=${overflow}`);
    if (CODE) {
      await page.js(`document.getElementById('code').value=${JSON.stringify(CODE)};document.getElementById('phone').value=${JSON.stringify(PHONE)};document.getElementById('qForm').dispatchEvent(new Event('submit',{cancelable:true}));return 1;`);
      await page.waitFor("document.querySelector('#result.show')", 12000);
      const n = await page.js("return document.querySelectorAll('#result .ev').length;");
      const tag2 = await page.js("return (document.querySelector('#result .tag')||{}).textContent||'';");
      ok(`进度查询页 ${tag} 返回时间线`, n >= 1, `events=${n} status=${tag2}`);
      await page.shot(path.join(OUT, `progress-${tag}.png`));
    } else {
      await page.shot(path.join(OUT, `progress-${tag}.png`));
    }
  }

  /* 2. 后台：系统状态卡片 + 顶部红条（三端） */
  await page.viewport(1440, 900);
  if (!TOKEN && process.env.ADMIN_PASS) {
    await page.go(`${BASE}/admin-login.html`);
    await page.waitFor("document.querySelector('#u')");
    await page.js(`document.getElementById('u').value=${JSON.stringify(process.env.ADMIN_USER || 'admin')};document.getElementById('p').value=${JSON.stringify(process.env.ADMIN_PASS)};document.getElementById('form').dispatchEvent(new Event('submit',{cancelable:true}));return 1;`);
    await page.waitFor("location.pathname.endsWith('/admin.html')", 15000);
  } else {
    await page.go(`${BASE}/admin.html`);
    if (TOKEN) {
      await page.js(`sessionStorage.setItem('rj_breakglass', ${JSON.stringify(TOKEN)}); return 1;`);
      await page.go(`${BASE}/admin.html`);
    }
  }
  await page.waitFor("document.querySelector('#who').textContent.includes('·')", 15000);
  const alertState = await page.js("const b=document.getElementById('alertBar');return {exists:Boolean(b),hidden:b?b.hidden:null,text:b?b.textContent.trim():''};");
  if (process.env.EXPECT_ALERT === '1') {
    ok('后台顶部告警红条可见', alertState.exists && !alertState.hidden, `text=${alertState.text.slice(0, 40)}`);
  } else {
    ok('后台顶部告警条已就绪（无告警时自动隐藏）', alertState.exists && (alertState.hidden || alertState.text.includes('系统告警')), `hidden=${alertState.hidden}`);
  }
  await page.js("document.querySelector('[data-tab=system]').click(); return 1;");
  await page.waitFor("document.querySelector('.sys-grid')");
  const sysText = await page.js("return document.querySelector('.sys-grid').textContent;");
  ok('系统状态卡片含运行时长/备份/采集/磁盘', /运行时长/.test(sysText) && /最近备份/.test(sysText) && /最近采集/.test(sysText) && /磁盘占用/.test(sysText));
  for (const [w, h, tag] of [[1440, 900, '1440'], [768, 1024, '768'], [390, 844, '390']]) {
    await page.viewport(w, h);
    await page.waitFor("document.querySelector('.sys-grid')");
    const overflow = await page.js('return document.documentElement.scrollWidth - window.innerWidth;');
    ok(`后台系统状态 ${tag} 无横向溢出`, overflow <= 1, `overflow=${overflow}`);
    await page.shot(path.join(OUT, `admin-system-${tag}.png`));
  }

  /* 3. 资产底册：待补坐标筛选 + 详情坐标补录（地图选点） */
  await page.viewport(1440, 900);
  await page.js("document.querySelector('[data-tab=assets]').click(); return 1;");
  await page.waitFor("document.querySelector('#aGeoImport')");
  const hasChip = await page.js("return Boolean(document.querySelector('.chip[data-missing]'));");
  ok('资产底册有“待补坐标”筛选', hasChip);
  await page.js("document.querySelector('tr[data-code] [data-act=detail]').click(); return 1;");
  await page.waitFor("document.querySelector('#assetGeoMap')", 15000);
  const geoCard = await page.js("return document.querySelector('#assetGeoMap').closest('.card').textContent;");
  ok('资产详情含坐标补录卡片', /坐标补录/.test(geoCard) && /保存坐标/.test(geoCard));
  const hasMap = await page.js("return Boolean(document.querySelector('#assetGeoMap .leaflet-pane'));");
  ok('坐标补录地图已初始化', hasMap);
  await page.shot(path.join(OUT, 'asset-geo-1440.png'));
  await page.viewport(768, 1024);
  await page.shot(path.join(OUT, 'asset-geo-768.png'));
  await page.viewport(390, 844);
  await page.shot(path.join(OUT, 'asset-geo-390.png'));

  /* 4. CSV 导入弹层 */
  await page.js("document.querySelector('[data-close]').click(); return 1;");
  await page.waitFor("!document.querySelector('.modal-mask')");
  await page.js("document.querySelector('#aGeoImport').click(); return 1;");
  await page.waitFor("document.querySelector('#giText')");
  await page.js(`document.querySelector('#giText').value='asset_code,lng,lat\\nBAD,1,2';document.querySelector('#giSubmit').click();return 1;`);
  await page.waitFor("document.querySelector('#giResult .card')", 12000);
  const giText = await page.js("return document.querySelector('#giResult').textContent;");
  ok('CSV 导入逐行报错可展示', /失败/.test(giText) && /行号/.test(giText));
  await page.shot(path.join(OUT, 'asset-geo-import-390.png'));
} catch (e) {
  ok('UI 测试执行', false, e.message);
} finally {
  if (page) page.close();
  try { proc.kill('SIGKILL'); } catch { /* ignore */ }
}

const pass = results.filter((r) => r.ok).length;
console.log(`\n${pass}/${results.length} passed`);
process.exit(pass === results.length ? 0 : 1);
