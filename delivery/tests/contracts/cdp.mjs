/* 极简 CDP 客户端：Node22 内置 WebSocket，无第三方依赖 */
export async function launch(port, { width = 1440, height = 900 } = {}) {
  const { spawn } = await import('node:child_process');
  const chrome = spawn('/opt/google/chrome/chrome', [
    '--headless=new', '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage',
    '--hide-scrollbars=false', '--force-device-scale-factor=1',
    `--remote-debugging-port=${port}`, `--window-size=${width},${height}`,
    '--user-data-dir=/tmp/chrome-prof-' + port, 'about:blank'
  ], { stdio: 'ignore' });
  for (let i = 0; i < 40; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/json/version`);
      if (r.ok) break;
    } catch { /* wait */ }
    await new Promise((r) => setTimeout(r, 250));
  }
  return chrome;
}

export async function newPage(port, url, { width, height }) {
  const r = await fetch(`http://127.0.0.1:${port}/json/new?${encodeURIComponent(url)}`, { method: 'PUT' });
  const t = await r.json();
  const ws = new WebSocket(t.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let id = 0;
  const pending = new Map();
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
  };
  const send = (method, params = {}) => new Promise((res) => {
    const mid = ++id;
    pending.set(mid, res);
    ws.send(JSON.stringify({ id: mid, method, params }));
  });
  await send('Page.enable');
  await send('Runtime.enable');
  if (width && height) {
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 640 });
  }
  const evaluate = async (expr, awaitPromise = false) => {
    const r2 = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise });
    if (r2.result?.exceptionDetails) throw new Error(JSON.stringify(r2.result.exceptionDetails).slice(0, 400));
    return r2.result?.result?.value;
  };
  const waitFor = async (expr, timeout = 15000) => {
    const t0 = Date.now();
    while (Date.now() - t0 < timeout) {
      try { if (await evaluate(expr)) return true; } catch { /* retry */ }
      await new Promise((r3) => setTimeout(r3, 200));
    }
    throw new Error('waitFor timeout: ' + expr);
  };
  return { ws, send, evaluate, waitFor, close: () => { try { ws.close(); } catch { /* ignore */ } } };
}
