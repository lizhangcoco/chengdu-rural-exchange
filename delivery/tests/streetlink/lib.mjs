/* 极简 CDP 驱动（headless Chrome）：导航 / 视口 / 触屏 / 截图 / 控制台错误收集 */
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';

const PORT = 9333;
const CHROME = '/opt/google/chrome/chrome';
let child = null;

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function jget(path, opts) {
  const res = await fetch(`http://127.0.0.1:${PORT}${path}`, opts);
  return { ok: res.ok, text: await res.text() };
}

export async function launch() {
  if (child) return;
  child = spawn(CHROME, [
    '--headless=new',
    `--remote-debugging-port=${PORT}`,
    '--remote-debugging-address=127.0.0.1',
    '--user-data-dir=/tmp/chrome12',
    '--no-sandbox',
    '--disable-gpu',
    '--hide-scrollbars',
    '--lang=zh-CN',
    '--force-device-scale-factor=1',
    '--disable-dev-shm-usage',
    'about:blank'
  ], { stdio: 'ignore', detached: false });
  for (let i = 0; i < 80; i++) {
    await sleep(150);
    try {
      const r = await jget('/json/version');
      if (r.ok) return;
    } catch { /* retry */ }
  }
  throw new Error('Chrome 启动超时');
}

export async function newPage(url = 'about:blank') {
  const r = await jget(`/json/new?${encodeURIComponent(url)}`, { method: 'PUT' });
  return JSON.parse(r.text);
}

/** 关闭标签页：避免上一个视口的地图瓦片长连接占满同源连接数 */
export async function closePage(page) {
  try {
    await fetch(`http://127.0.0.1:${PORT}/json/close/${page.id}`, { method: 'PUT' });
  } catch { /* ignore */ }
}

export function connect(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let seq = 0;
  const pending = new Map();
  const errors = [];
  const logs = [];
  const api = {
    errors,
    logs,
    ready: new Promise((resolve, reject) => {
      ws.onopen = () => resolve(api);
      ws.onerror = (e) => reject(e);
    }),
    send(method, params = {}) {
      const id = ++seq;
      ws.send(JSON.stringify({ id, method, params }));
      return new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
        setTimeout(() => {
          if (pending.has(id)) { pending.delete(id); reject(new Error(`超时 ${method}`)); }
        }, 45000);
      });
    },
    close() { try { ws.close(); } catch { /* ignore */ } }
  };
  ws.onmessage = (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id && pending.has(msg.id)) {
      const p = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) p.reject(new Error(msg.error.message || 'CDP error'));
      else p.resolve(msg.result);
      return;
    }
    if (msg.method === 'Runtime.exceptionThrown') {
      const d = msg.params.exceptionDetails;
      errors.push(`exception: ${d.exception?.description || d.text}`);
    }
    if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
      errors.push(`console.error: ${msg.params.args.map((a) => a.value ?? a.description ?? a.type).join(' ')}`);
    }
    if (msg.method === 'Log.entryAdded' && msg.params.entry.level === 'error') {
      errors.push(`log: ${msg.params.entry.text} ${msg.params.entry.url || ''}`);
    }
  };
  return api.ready;
}

export async function init(page, { width, height, mobile = false }) {
  const c = await connect(page.webSocketDebuggerUrl);
  await c.send('Page.enable');
  await c.send('Runtime.enable');
  await c.send('Log.enable');
  await apiViewport(c, width, height, mobile);
  return c;
}

export async function apiViewport(c, width, height, mobile = false) {
  await c.send('Emulation.setDeviceMetricsOverride', {
    width, height, deviceScaleFactor: 1, mobile,
    screenWidth: width, screenHeight: height
  });
  await c.send('Emulation.setTouchEmulationEnabled', { enabled: mobile, maxTouchPoints: mobile ? 5 : 1 });
}

export async function go(c, url, wait = 2500) {  await c.send('Page.navigate', { url });
  await sleep(wait);
}

export async function js(c, expression) {
  const r = await c.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.text || 'evaluate error');
  return r.result.value;
}

/** 触屏点按（移动端）；坐标为目标元素中心或显式 x,y */
export async function tap(c, x, y) {
  await c.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y, radiusX: 6, radiusY: 6, force: 1 }] });
  await sleep(60);
  await c.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await sleep(220);
}

/** 不滚动页面，直接点当前可见元素（用于吸顶/顶部工具条） */
export async function tapVisible(c, selector) {
  const box = await js(c, `(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2, top: r.top }; })()`);
  if (!box) throw new Error(`未找到元素 ${selector}`);
  await tap(c, box.x, box.y);
  return box;
}

export async function tapSel(c, selector) {
  const box = await js(c, `(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return null; el.scrollIntoView({ block: 'center', inline: 'center' }); const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  if (!box) throw new Error(`未找到元素 ${selector}`);
  await sleep(160);
  const box2 = await js(c, `(() => { const el = document.querySelector(${JSON.stringify(selector)}); const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  await tap(c, Math.max(1, box2.x), Math.max(1, box2.y));
  return box2;
}

export async function drag(c, x1, y1, x2, y2, steps = 6) {
  await c.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x1, y: y1, radiusX: 6, radiusY: 6, force: 1 }] });
  for (let i = 1; i <= steps; i++) {
    const x = x1 + ((x2 - x1) * i) / steps;
    const y = y1 + ((y2 - y1) * i) / steps;
    await c.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y, radiusX: 6, radiusY: 6, force: 1 }] });
    await sleep(45);
  }
  await c.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await sleep(250);
}

export async function click(c, x, y) {
  await c.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
  await sleep(40);
  await c.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
  await sleep(250);
}

export async function waitFor(c, selector, timeout = 12000) {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    const hit = await js(c, `!!document.querySelector(${JSON.stringify(selector)})`).catch(() => false);
    if (hit) return true;
    await sleep(250);
  }
  return false;
}

export async function shot(c, file) {
  const r = await c.send('Page.captureScreenshot', { format: 'png', fromSurface: true });
  writeFileSync(file, Buffer.from(r.data, 'base64'));
}

export function closeBrowser() {
  if (child) { try { child.kill('SIGKILL'); } catch { /* ignore */ } child = null; }
}
