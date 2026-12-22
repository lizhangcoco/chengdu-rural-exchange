/* 冒烟测试：不依赖生产数据、不写业务数据，供 CI 对新启动实例执行
 * 用法：BASE=http://127.0.0.1:8790 node tests/smoke.mjs
 */
const BASE = process.env.BASE || 'http://127.0.0.1:8790';
const results = [];
let seq = 0;

async function check(name, fn) {
  seq += 1;
  try {
    const detail = await fn();
    results.push({ seq, name, ok: true, detail: detail ?? '' });
  } catch (e) {
    results.push({ seq, name, ok: false, detail: e.message });
  }
}
const must = (c, m) => { if (!c) throw new Error(m); };

async function req(path, { method = 'GET', body, headers = {} } = {}) {
  const res = await fetch(BASE + path, {
    method,
    headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* text */ }
  return { status: res.status, json, text };
}

await check('/healthz 返回 200', async () => {
  const r = await req('/healthz');
  must(r.status === 200, `status=${r.status}`);
  return r.text.trim();
});

await check('/healthz?detail=1 返回四项检查', async () => {
  const r = await req('/healthz?detail=1');
  must(r.status === 200, `status=${r.status}`);
  for (const k of ['db', 'disk', 'backup', 'sync']) must(r.json.checks?.[k], `缺少 ${k}`);
  return r.json.status;
});

await check('首页与管理后台可加载', async () => {
  const home = await req('/');
  must(home.status === 200 && home.text.includes('蓉交易'), `home=${home.status}`);
  const admin = await req('/admin.html');
  must(admin.status === 200 && admin.text.includes('管理后台'), `admin=${admin.status}`);
  const progress = await req('/progress.html');
  must(progress.status === 200 && progress.text.includes('提交进度查询'), `progress=${progress.status}`);
  return 'ok';
});

await check('公开接口可用', async () => {
  for (const p of ['/api/overview', '/api/metrics', '/api/streets', '/api/industries']) {
    const r = await req(p);
    must(r.status === 200, `${p} status=${r.status}`);
  }
  return 'ok';
});

await check('验证码签发可用', async () => {
  const r = await req('/api/captcha');
  must(r.status === 200 && r.json?.id && String(r.json.svg).includes('<svg'), '验证码异常');
  return 'svg ok';
});

await check('后台接口默认要求登录', async () => {
  for (const p of ['/api/admin/system', '/api/admin/assets', '/api/admin/queue']) {
    const r = await req(p);
    must(r.status === 401, `${p} status=${r.status}`);
  }
  return '401';
});

await check('进度查询参数校验', async () => {
  const bad = await req('/api/progress?code=ABC&phone=1234');
  must(bad.status === 400, `status=${bad.status}`);
  const miss = await req('/api/progress?code=DJ202601010001');
  must(miss.status === 400, `status=${miss.status}`);
  return 'ok';
});

const pass = results.filter((r) => r.ok).length;
for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'} ${String(r.seq).padStart(2, '0')} ${r.name}${r.detail ? ' :: ' + r.detail : ''}`);
console.log(`\n${pass}/${results.length} passed`);
process.exit(pass === results.length ? 0 : 1);
