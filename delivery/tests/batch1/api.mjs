const BASE = process.env.BASE || 'http://127.0.0.1:8789';
let pass = 0, fail = 0;
const ok = (n, c, d = '') => { if (c) { pass++; console.log(`PASS ${n}${d ? ' · ' + d : ''}`); } else { fail++; console.log(`FAIL ${n}${d ? ' · ' + d : ''}`); } };
const must = (c, m) => { if (!c) throw new Error(m); };

async function req(path, { method = 'GET', body, cookie = '', headers = {} } = {}) {
  const res = await fetch(BASE + path, {
    method,
    headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* text */ }
  return { status: res.status, json, text, setCookie: res.headers.get('set-cookie') || '' };
}

async function login(username, password) {
  const r = await req('/api/admin/auth/login', { method: 'POST', body: { username, password } });
  return { ...r, cookie: (r.setCookie.match(/rj_admin_sess=[^;]+/) || [''])[0] };
}
const get = (p, cookie) => req(p, { cookie });
const post = (p, cookie, body) => req(p, { method: 'POST', cookie, body });

function solveSvg(svg) {
  const t = [...svg.matchAll(/<text[^>]*>([^<]+)<\/text>/g)].map((m) => m[1]).join('');
  const m = /(\d+)\s*([+\-×])\s*(\d+)/.exec(t);
  must(m, `无法解析验证码：${t}`);
  const a = Number(m[1]); const b = Number(m[3]);
  return String(m[2] === '+' ? a + b : m[2] === '-' ? a - b : a * b);
}
let capSeq = 0;
async function captcha() {
  const r = await get('/api/captcha');
  must(r.status === 200, 'captcha status ' + r.status);
  capSeq++;
  return { id: r.json.id, code: solveSvg(r.json.svg) };
}

try {
  /* 1. 账号与角色 */
  const admin = await login('admin', (process.env.ADMIN_PASS || 'Test-admin-12345'));
  ok('管理员登录', admin.status === 200 && admin.cookie, `status=${admin.status}`);
  const s = await get('/api/admin/auth/session', admin.cookie);
  ok('会话返回 admin 角色', s.json?.user?.role === 'admin');

  for (const [u, role] of [['viewer1', 'viewer'], ['editor1', 'editor']]) {
    const c = await post('/api/admin/users', admin.cookie, { username: u, password: 'Passw0rd12345', role, status: '启用' });
    ok(`创建 ${role} 账号`, c.status === 200 && c.json?.role === role, `status=${c.status} ${c.json?.error || ''}`);
  }
  const viewer = await login('viewer1', 'Passw0rd12345');
  ok('viewer 登录', viewer.status === 200);
  const vr = await get('/api/admin/inquiries', viewer.cookie);
  ok('viewer 可读', vr.status === 200, `status=${vr.status}`);
  const vw = await req('/api/admin/markers/NOPE', { method: 'DELETE', cookie: viewer.cookie });
  ok('viewer 写操作被拒', vw.status === 403, `status=${vw.status}`);

  const editor = await login('editor1', 'Passw0rd12345');
  ok('editor 登录', editor.status === 200);
  const eu = await get('/api/admin/users', editor.cookie);
  ok('editor 不能管账号', eu.status === 403, `status=${eu.status}`);
  const ec = await get('/api/admin/recycle', editor.cookie);
  ok('editor 可看回收站', ec.status === 200, `status=${ec.status}`);

  /* 2. 5 次失败锁定 */
  await post('/api/admin/users', admin.cookie, { username: 'lockme', password: 'Passw0rd12345', role: 'viewer', status: '启用' });
  let last;
  for (let i = 0; i < 5; i++) last = await login('lockme', 'Wrong-pass-000');
  ok('第 5 次失败返回锁定', last.status === 423, `status=${last.status} ${last.json?.error || ''}`);
  const lockedRight = await login('lockme', 'Passw0rd12345');
  ok('锁定期间正确密码仍拒绝', lockedRight.status === 423, `status=${lockedRight.status}`);

  /* 3. 公开表单验证码与蜜罐 */
  const noCap = await req('/api/demands', { method: 'POST', body: { title: '测试需求标题六字', contact: '张三', phone: '13800001111' } });
  ok('无验证码被拒', noCap.status === 400 && /验证码/.test(noCap.json?.error || ''), `status=${noCap.status}`);
  const c1 = await captcha();
  const wrong = await req('/api/demands', { method: 'POST', body: { title: '测试需求标题六字', contact: '张三', phone: '13800001111', captchaId: c1.id, captchaCode: '999' } });
  ok('验证码错误被拒', wrong.status === 400 && /验证码/.test(wrong.json?.error || ''), `status=${wrong.status}`);
  const c2 = await captcha();
  const good = await req('/api/demands', { method: 'POST', body: { title: '测试需求标题六字', contact: '张三', phone: '13800001111', captchaId: c2.id, captchaCode: c2.code } });
  ok('验证码正确可提交', good.status === 200 && good.json?.ok, `status=${good.status} ${good.json?.error || ''}`);
  const reuse = await req('/api/demands', { method: 'POST', body: { title: '测试需求标题六字', contact: '张三', phone: '13800001111', captchaId: c2.id, captchaCode: c2.code } });
  ok('验证码一次性', reuse.status === 400, `status=${reuse.status} ${reuse.json?.error || ''}`);
  const c3 = await captcha();
  const hp = await req('/api/demands', { method: 'POST', body: { title: '测试需求标题六字', contact: '张三', phone: '13800001111', website: 'http://spam', captchaId: c3.id, captchaCode: c3.code } });
  ok('蜜罐拦截', hp.status === 400 && /刷新/.test(hp.json?.error || ''), `status=${hp.status}`);

  /* 4. 手机号每日上限（直接写入 5 条台账模拟） */
  const { DatabaseSync } = await import('node:sqlite');
  const db = new DatabaseSync(process.env.DB_FILE || '/tmp/rjtest/data/rong.db');
  const ip = '127.0.0.1';
  const at = new Date().toISOString();
  for (let i = 0; i < 5; i++) db.prepare('INSERT INTO submit_events(route,ip,phone,at) VALUES(?,?,?,?)').run('seed', ip, '13900002222', at);
  const c4 = await captcha();
  const capped = await req('/api/demands', { method: 'POST', body: { title: '测试需求标题六字', contact: '李四', phone: '13900002222', captchaId: c4.id, captchaCode: c4.code } });
  ok('手机号日限 5 次生效', capped.status === 429 && /手机号/.test(capped.json?.error || ''), `status=${capped.status} ${capped.json?.error || ''}`);

  /* 5. IP 每小时上限 */
  for (let i = 0; i < 10; i++) db.prepare('INSERT INTO submit_events(route,ip,phone,at) VALUES(?,?,?,?)').run('seed2', ip, '', at);
  const c5 = await captcha();
  const ipcap = await req('/api/demands', { method: 'POST', body: { title: '测试需求标题六字', contact: '王五', phone: '13700003333', captchaId: c5.id, captchaCode: c5.code } });
  ok('IP 小时限 10 次生效', ipcap.status === 429 && /网络/.test(ipcap.json?.error || ''), `status=${ipcap.status} ${ipcap.json?.error || ''}`);

  /* 6. 回收站：软删 + 恢复（本地点位） */
  db.prepare("DELETE FROM submit_events WHERE route IN ('seed','seed2')").run();
  db.prepare("DELETE FROM submit_events WHERE phone IN ('13800001111','13900002222','13700003333')").run();
  const markerBody = (name) => ({ name, note: '回收站测试', lng: 104.06, lat: 30.5, addr: '测试地址' });
  const c6 = await captcha();
  const mk = await req('/api/markers', { method: 'POST', body: { ...markerBody('回收站测试点位'), captchaId: c6.id, captchaCode: c6.code } });
  ok('地图打点验证码提交', mk.status === 200 && mk.json?.item?.id, `status=${mk.status} ${mk.json?.error || ''}`);
  const mkId = mk.json?.item?.id;
  const del = await req(`/api/admin/markers/${mkId}`, { method: 'DELETE', cookie: admin.cookie });
  ok('标记软删除', del.status === 200, `status=${del.status}`);
  const rc = await get('/api/admin/recycle?type=custom_markers', admin.cookie);
  const rc2 = await get('/api/admin/recycle/custom_markers', admin.cookie);
  ok('回收站列出标记', rc2.status === 200 && rc2.json.items.some((x) => x.id === mkId), `items=${rc2.json?.items?.length}`);
  const restore = await post(`/api/admin/recycle/custom_markers/${encodeURIComponent(mkId)}/restore`, admin.cookie, {});
  ok('回收站恢复标记', restore.status === 200, `status=${restore.status} ${restore.json?.error || ''}`);
  const after = await get(`/api/markers/${mkId}`);
  ok('恢复后标记可见', after.status === 200 && after.json?.item?.id === mkId);
  ok('审计含真实账号', (await get('/api/admin/audit-logs?entity=admin', admin.cookie)).json.items.some((x) => x.actor === 'admin'));

  /* 7. 旧令牌默认停用 */
  const tok = await get('/api/admin/inquiries?x=1', '');
  const tokOnly = await req('/api/admin/inquiries', { headers: { 'x-admin-token': 'test-breakglass-token' } });
  ok('无效管理令牌被拒（break-glass 未开启或令牌错误）', tokOnly.status === 401, `status=${tokOnly.status}`);

  console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
  process.exit(fail ? 1 : 0);
} catch (e) {
  console.error('测试中断：', e.message);
  process.exit(2);
}
