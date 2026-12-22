/* 第二批新增用例：进度查询、坐标补录、监控告警、工程化约束
 * 运行（仅对测试实例，不要指向生产）：
 *   BASE=http://127.0.0.1:8789 ADMIN_TOKEN=<break-glass 令牌> node tests/batch2.mjs
 * 说明：脚本会创建 1 条需求、1 条咨询、修改 2 宗资产坐标，仅供临时实例使用。
 */
const BASE = process.env.BASE || 'http://127.0.0.1:8789';
const TOKEN = process.env.ADMIN_TOKEN || '';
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

function must(cond, msg) { if (!cond) throw new Error(msg); }

async function req(path, { method = 'GET', body, cookie = '', headers = {} } = {}) {
  const res = await fetch(BASE + path, {
    method,
    headers: {
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(cookie ? { Cookie: cookie } : {}),
      ...headers
    },
    body: body ? JSON.stringify(body) : undefined
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* 文本响应 */ }
  return { status: res.status, json, text, setCookie: res.headers.get('set-cookie') || '' };
}

const admin = (p, opts = {}) => req(p, { ...opts, headers: { ...(TOKEN ? { 'x-admin-token': TOKEN } : {}), ...(opts.headers || {}) } });
const getAdmin = (p) => admin(p);

function solveSvg(svg) {
  const t = [...String(svg).matchAll(/<text[^>]*>([^<]+)<\/text>/g)].map((m) => m[1]).join('');
  const m = /(\d+)\s*([+\-×])\s*(\d+)/.exec(t);
  must(m, `无法解析验证码：${t}`);
  const a = Number(m[1]); const b = Number(m[3]);
  return String(m[2] === '+' ? a + b : m[2] === '-' ? a - b : a * b);
}

async function captcha() {
  const r = await req('/api/captcha');
  must(r.status === 200, `captcha status=${r.status}`);
  return { id: r.json.id, code: solveSvg(r.json.svg) };
}

async function login(username, password) {
  const r = await req('/api/admin/auth/login', { method: 'POST', body: { username, password } });
  return { ...r, cookie: (r.setCookie.match(/rj_admin_sess=[^;]+/) || [''])[0] };
}

let adminCookie = '';
async function ensureAdmin() {
  if (adminCookie) return adminCookie;
  /* 临时实例使用 break-glass 令牌（x-admin-token）时，后续 admin() 调用同样携带令牌 */
  if (TOKEN) return 'token';
  const pass = process.env.ADMIN_PASS || '';
  if (pass) {
    const r = await login(process.env.ADMIN_USER || 'admin', pass);
    if (r.status === 200 && r.cookie) { adminCookie = r.cookie; return adminCookie; }
  }
  throw new Error('缺少可用的管理员会话：请设置 ADMIN_PASS 或使用带 x-admin-token 的 break-glass');
}

/* ---------------- 1. 统一编号与进度查询 ---------------- */
let demandCode = '';
let demandId = 0;
let inquiryCode = '';

await check('需求提交返回统一编号 XQ+日期+4 位序号', async () => {
  const cap = await captcha();
  const r = await req('/api/demands', {
    method: 'POST',
    body: { title: '进度查询联调用需求标题', contact: '联调', phone: '13800007777', captchaId: cap.id, captchaCode: cap.code }
  });
  must(r.status === 200 && r.json?.ok, `status=${r.status} ${r.json?.error || ''}`);
  must(/^XQ\d{12}$/.test(r.json.code || ''), `编号格式异常：${r.json.code}`);
  demandCode = r.json.code;
  demandId = r.json.id;
  return demandCode;
});

await check('咨询提交返回统一编号 DJ+日期+4 位序号', async () => {
  const cap = await captcha();
  const r = await req('/api/inquiries', {
    method: 'POST',
    body: { name: '联调', phone: '13800007777', message: '进度查询联调', captchaId: cap.id, captchaCode: cap.code }
  });
  must(r.status === 200 && r.json?.ok, `status=${r.status} ${r.json?.error || ''}`);
  must(/^DJ\d{12}$/.test(r.json.code || ''), `编号格式异常：${r.json.code}`);
  inquiryCode = r.json.code;
  return inquiryCode;
});

await check('进度查询：编号 + 手机后四位返回脱敏手机号与时间线', async () => {
  const r = await req(`/api/progress?code=${demandCode}&phone=7777`);
  must(r.status === 200 && r.json?.ok, `status=${r.status} ${r.json?.error || ''}`);
  const d = r.json;
  must(d.module === 'demand' && d.moduleName === '需求发布', `module=${d.module}`);
  must(d.phoneMasked === '138****7777', `手机号未脱敏：${d.phoneMasked}`);
  must(!String(r.text).includes('13800007777'), '响应包含完整手机号');
  must(Array.isArray(d.timeline) && d.timeline.length >= 1, '时间线为空');
  must(d.timeline.every((e) => e.status && e.at), '时间线字段缺失');
  return `status=${d.status} timeline=${d.timeline.length}`;
});

await check('进度查询：手机后四位不匹配 403、缺后四位 400、格式错误 400、线索编号 403', async () => {
  const bad = await req(`/api/progress?code=${inquiryCode}&phone=0000`);
  must(bad.status === 403, `不匹配 status=${bad.status}`);
  const none = await req(`/api/progress?code=${inquiryCode}`);
  must(none.status === 400, `缺后四位 status=${none.status}`);
  const fmt = await req('/api/progress?code=ABC123&phone=1234');
  must(fmt.status === 400, `格式错误 status=${fmt.status}`);
  const lead = await req('/api/progress?code=XS202601010001&phone=1234');
  must(lead.status === 403, `线索编号 status=${lead.status}`);
  return '403/400/400/403';
});

await check('后台状态流转后进度时间线追加新状态', async () => {
  await ensureAdmin();
  const r = await admin(`/api/admin/queue/demand/${demandId}`, { method: 'POST', body: { status: '已发布', note: '联调审核通过' } });
  must(r.status === 200, `queue status=${r.status} ${r.json?.error || ''}`);
  const p = await req(`/api/progress?code=${demandCode}&phone=7777`);
  must(p.status === 200, `progress status=${p.status}`);
  must(p.json.timeline.length >= 2, `时间线未追加：${p.json.timeline.length}`);
  must(p.json.timeline[p.json.timeline.length - 1].status === '已发布', `最后状态=${p.json.timeline[p.json.timeline.length - 1].status}`);
  return `timeline=${p.json.timeline.length}`;
});

/* ---------------- 2. 坐标补录与 CSV 批量导入 ---------------- */
let geoAsset = '';
let otherAsset = '';

await check('资产底册支持“待补坐标”筛选', async () => {
  const r = await getAdmin('/api/admin/assets?missingGeo=1');
  must(r.status === 200, `status=${r.status}`);
  must(Number.isFinite(r.json?.stats?.missingGeo), '缺少 missingGeo 统计');
  must(Array.isArray(r.json.items) && r.json.items.every((a) => a.lng === null || a.lat === null), '筛选结果含已定位资产');
  if (r.json.items[0]) geoAsset = r.json.items[0].code;
  if (!geoAsset) {
    const all = await getAdmin('/api/admin/assets');
    geoAsset = all.json.items[0]?.code || '';
    otherAsset = all.json.items[1]?.code || '';
  } else {
    const all = await getAdmin('/api/admin/assets');
    otherAsset = all.json.items.find((a) => a.code !== geoAsset)?.code || '';
  }
  must(geoAsset && otherAsset, '资产样本不足');
  return `missing=${r.json.stats.missingGeo} sample=${geoAsset}/${otherAsset}`;
});

await check('资产详情地图选点改坐标，记录旧值/新值/操作人', async () => {
  const before = await getAdmin(`/api/admin/assets/${geoAsset}`);
  must(before.status === 200, `detail status=${before.status}`);
  const oldLng = before.json.lng;
  const oldLat = before.json.lat;
  const r = await admin(`/api/admin/assets/${geoAsset}/geo`, { method: 'POST', body: { lng: 104.071234, lat: 30.415678, note: '联调补录' } });
  must(r.status === 200 && r.json?.ok, `geo status=${r.status} ${r.json?.error || ''}`);
  const after = await getAdmin(`/api/admin/assets/${geoAsset}`);
  must(Math.abs(Number(after.json.lng) - 104.071234) < 1e-6, `lng=${after.json.lng}`);
  const log = (after.json.geoLogs || [])[0];
  must(log, '缺少坐标日志');
  must(log.action === '坐标补录', `action=${log.action}`);
  must(log.actor && log.actor !== '未知操作人', `actor=${log.actor}`);
  must(JSON.stringify(log.old_lng) === JSON.stringify(oldLng) && JSON.stringify(log.old_lat) === JSON.stringify(oldLat), '旧值记录不一致');
  must(Math.abs(Number(log.new_lng) - 104.071234) < 1e-6, '新值记录不一致');
  return `${log.old_lng ?? '空'} → ${log.new_lng} by ${log.actor}`;
});

await check('CSV 批量导入：成功行事务提交、失败行逐行报错', async () => {
  const rows = [
    'asset_code,lng,lat',
    `${geoAsset},104.080001,30.420001`,
    `${otherAsset},104.080002,30.420002`,
    'BADCODE,104.1,30.4',
    `${otherAsset},abc,30.4`
  ].join('\n');
  const r = await admin('/api/admin/assets/geo-import', { method: 'POST', body: { csv: rows } });
  must(r.status === 200, `status=${r.status} ${r.json?.error || ''}`);
  must(r.json.ok === true, `ok=${r.json.ok}`);
  must(r.json.updated === 2, `updated=${r.json.updated}`);
  must(r.json.failed === 2, `failed=${r.json.failed}`);
  must(r.json.errors.every((e) => e.line && e.error), '错误行缺少行号或原因');
  const a = await getAdmin(`/api/admin/assets/${geoAsset}`);
  must(Math.abs(Number(a.json.lng) - 104.080001) < 1e-6, `资产坐标未更新：${a.json.lng}`);
  return `updated=${r.json.updated} failed=${r.json.failed}`;
});

await check('CSV 全部非法时不写入任何数据', async () => {
  const before = await getAdmin(`/api/admin/assets/${otherAsset}`);
  const r = await admin('/api/admin/assets/geo-import', { method: 'POST', body: { csv: 'asset_code,lng,lat\nZZZ,999,999' } });
  must(r.status === 200 && r.json.ok === false, `ok=${r.json.ok} status=${r.status}`);
  must(r.json.updated === 0, `updated=${r.json.updated}`);
  const after = await getAdmin(`/api/admin/assets/${otherAsset}`);
  must(String(before.json.lng) === String(after.json.lng), '非法导入修改了资产坐标');
  return `failed=${r.json.failed}`;
});

await check('只读账号不能改坐标，编辑账号可以', async () => {
  await ensureAdmin();
  const suffix = String(Date.now()).slice(-6);
  const vName = `viewer${suffix}`;
  const eName = `editor${suffix}`;
  const cv = await admin('/api/admin/users', { method: 'POST', body: { username: vName, password: 'Passw0rd12345', role: 'viewer', status: '启用' } });
  must(cv.status === 200, `创建 viewer status=${cv.status} ${cv.json?.error || ''}`);
  const ce = await admin('/api/admin/users', { method: 'POST', body: { username: eName, password: 'Passw0rd12345', role: 'editor', status: '启用' } });
  must(ce.status === 200, `创建 editor status=${ce.status}`);
  const viewer = await login(vName, 'Passw0rd12345');
  const editor = await login(eName, 'Passw0rd12345');
  must(viewer.cookie && editor.cookie, '账号登录失败');
  const vw = await req(`/api/admin/assets/${geoAsset}/geo`, { method: 'POST', cookie: viewer.cookie, body: { lng: 104.1, lat: 30.4 } });
  must(vw.status === 403, `viewer 写坐标 status=${vw.status}`);
  const ew = await req(`/api/admin/assets/${geoAsset}/geo`, { method: 'POST', cookie: editor.cookie, body: { lng: 104.080005, lat: 30.420005, note: 'editor 联调' } });
  must(ew.status === 200, `editor 写坐标 status=${ew.status} ${ew.json?.error || ''}`);
  return 'viewer 403 / editor 200';
});

/* ---------------- 3. 监控与告警 ---------------- */
await check('/healthz 纯文本 200，?detail=1 返回数据库/磁盘/备份/采集四项', async () => {
  const plain = await req('/healthz');
  must(plain.status === 200, `status=${plain.status}`);
  must(['ok', 'degraded'].includes(plain.text.trim()), `body=${plain.text.slice(0, 20)}`);
  const detail = await req('/healthz?detail=1');
  must(detail.status === 200, `detail status=${detail.status}`);
  const c = detail.json.checks || {};
  must(c.db && 'ok' in c.db, '缺少数据库检查');
  must(c.disk && 'freePct' in c.disk, '缺少磁盘检查');
  must(c.backup && 'ageHours' in c.backup, '缺少备份时效检查');
  must(c.sync && 'ageHours' in c.sync, '缺少采集时效检查');
  return `status=${detail.json.status}`;
});

await check('后台系统状态：运行时长、备份、采集、磁盘与告警列表', async () => {
  const r = await getAdmin('/api/admin/system');
  must(r.status === 200, `status=${r.status} ${r.json?.error || ''}`);
  const s = r.json;
  must(Number.isFinite(s.uptimeSec), '缺少 uptimeSec');
  must(s.backup && 'sizeBytes' in s.backup && 'sha256' in s.backup, '备份字段不完整');
  must(s.sync && 'at' in s.sync, '缺少最近同步');
  must(s.disk && 'usedPct' in s.disk && 'freeBytes' in s.disk, '磁盘字段不完整');
  must(Array.isArray(s.alerts), '缺少告警列表');
  must(s.thresholds.backupHours === 26 && s.thresholds.syncHours === 2 && s.thresholds.diskFreePct === 10, '阈值不符合要求');
  return `uptime=${s.uptimeSec}s alerts=${s.alerts.length}`;
});

await check('无令牌访问系统状态与坐标导入被拒', async () => {
  const s = await req('/api/admin/system');
  must(s.status === 401, `system status=${s.status}`);
  const g = await req('/api/admin/assets/geo-import', { method: 'POST', body: { csv: 'asset_code,lng,lat' } });
  must(g.status === 401, `geo-import status=${g.status}`);
  return '401/401';
});

await check('备份超过 26 小时写入告警日志（测试实例无备份状态文件即触发）', async () => {
  const r = await getAdmin('/api/admin/system');
  const hit = (r.json.alerts || []).find((a) => a.kind === 'backup-stale');
  must(hit, '未发现备份时效告警');
  return `${hit.message}`;
});

/* ---------------- 4. 工程化约束 ---------------- */
await check('仓库内提供 tests/、docs/API.md、CI 配置与 npm test', async () => {
  const { existsSync } = await import('node:fs');
  const root = new URL('../', import.meta.url).pathname;
  for (const f of ['tests/regress37.mjs', 'tests/batch2.mjs', 'docs/API.md', '.github/workflows/ci.yml', 'package.json']) {
    must(existsSync(root + f), `缺少 ${f}`);
  }
  const pkg = JSON.parse((await import('node:fs')).readFileSync(root + 'package.json', 'utf8'));
  must(pkg.scripts && pkg.scripts.test, 'package.json 缺少 npm test');
  return 'files ok';
});

const pass = results.filter((r) => r.ok).length;
for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'} ${String(r.seq).padStart(2, '0')} ${r.name}${r.detail ? ' :: ' + r.detail : ''}`);
console.log(`\n${pass}/${results.length} passed`);
process.exit(pass === results.length ? 0 : 1);
