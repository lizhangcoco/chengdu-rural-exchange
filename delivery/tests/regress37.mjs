const BASE = process.env.BASE || 'http://127.0.0.1:8789';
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

async function get(path, opts = {}) {
  const res = await fetch(BASE + path, { redirect: 'manual', ...opts });
  const type = res.headers.get('content-type') || '';
  const body = type.includes('json') ? await res.json().catch(() => null) : await res.text();
  return { status: res.status, body, type };
}

function must(cond, msg) { if (!cond) throw new Error(msg); }

await check('首页 HTML 200 且含站点标题', async () => {
  const r = await get('/');
  must(r.status === 200, `status=${r.status}`);
  must(String(r.body).includes('蓉交易'), '缺少站点标题');
  return '200';
});

await check('管理后台 200 且可加载', async () => {
  const r = await get('/admin.html');
  must(r.status === 200, `status=${r.status}`);
  must(String(r.body).includes('管理后台'), '缺少标题');
  return '200';
});

await check('主样式表 200 且含容器规则', async () => {
  const r = await get('/assets/css/app.css');
  must(r.status === 200, `status=${r.status}`);
  must(String(r.body).includes('.home-grid'), '缺少 .home-grid');
  must(String(r.body).includes('.wrap'), '缺少 .wrap');
  return '200';
});

let ov;
await check('/api/overview 项目总数 > 0', async () => {
  const r = await get('/api/overview');
  must(r.status === 200, `status=${r.status}`);
  ov = r.body;
  must(ov.kpis.projectTotal > 0, 'projectTotal=0');
  return `projectTotal=${ov.kpis.projectTotal}`;
});

await check('/api/overview 挂牌数 > 0', async () => {
  must(ov.kpis.listed > 0, 'listed=0');
  return `listed=${ov.kpis.listed}`;
});

await check('/api/overview 成交数 > 0', async () => {
  must(ov.kpis.dealt > 0, 'dealt=0');
  return `dealt=${ov.kpis.dealt}`;
});

await check('/api/overview 鉴证数 > 0', async () => {
  must(ov.kpis.certified > 0, 'certified=0');
  return `certified=${ov.kpis.certified}`;
});

await check('/api/overview 指标口径齐全', async () => {
  must(ov.caliber && ov.caliber.projectTotal, '缺少 caliber.projectTotal');
  return 'ok';
});

let dash;
await check('/api/dashboard 近 12 个月', async () => {
  const r = await get('/api/dashboard');
  must(r.status === 200, `status=${r.status}`);
  dash = r.body;
  must(Array.isArray(dash.trend.months) && dash.trend.months.length === 12, `months=${dash.trend?.months?.length}`);
  return '12';
});

await check('/api/dashboard 状态构成合计等于项目总数', async () => {
  const sum = (dash.statusMix || []).reduce((a, b) => a + (b.value || b.n || 0), 0);
  must(sum === dash.mixTotal, `sum=${sum} mixTotal=${dash.mixTotal}`);
  must(dash.mixTotal === ov.kpis.projectTotal, `mixTotal=${dash.mixTotal} != projectTotal=${ov.kpis.projectTotal}`);
  return `${sum}`;
});

await check('/api/map 街道点位非空', async () => {
  const r = await get('/api/map');
  must(r.status === 200, `status=${r.status}`);
  must(Array.isArray(r.body.streets) && r.body.streets.length > 0, 'streets 为空');
  return `${r.body.streets.length}`;
});

await check('/api/streets 列表 200', async () => {
  const r = await get('/api/streets');
  must(r.status === 200 && Array.isArray(r.body.streets), '异常');
  return `${r.body.streets.length}`;
});

await check('/api/streets/:code 详情 200', async () => {
  const code = (await get('/api/streets')).body.streets[0].code;
  const r = await get(`/api/streets/${code}`);
  must(r.status === 200 && r.body.stats, '异常');
  return code;
});

await check('/api/industries 业态列表', async () => {
  const r = await get('/api/industries');
  must(r.status === 200 && r.body.industries.length >= 6, '少于 6 个业态');
  return `${r.body.industries.length}`;
});

let listRes;
await check('/api/projects 分页 12 条', async () => {
  const r = await get('/api/projects');
  must(r.status === 200, `status=${r.status}`);
  listRes = r.body;
  must(r.body.items.length === 12, `items=${r.body.items.length}`);
  return `total=${r.body.total}`;
});

await check('/api/projects 筛选 status=open 生效', async () => {
  const r = await get('/api/projects?status=open&pageSize=50');
  must(r.status === 200, `status=${r.status}`);
  must(r.body.items.every((x) => !x.has_deal), '存在已成交项目');
  return `${r.body.total}`;
});

let firstId;
await check('/api/projects/:id 详情 200', async () => {
  firstId = listRes.items[0].zcfxxid;
  const r = await get(`/api/projects/${firstId}`);
  must(r.status === 200 && r.body.xmname, '异常');
  return firstId;
});

await check('/api/deals 成交列表 200', async () => {
  const r = await get('/api/deals');
  must(r.status === 200 && r.body.total > 0, '异常');
  return `${r.body.total}`;
});

let demRes;
await check('/api/demands 机会清单 200', async () => {
  const r = await get('/api/demands');
  must(r.status === 200, `status=${r.status}`);
  demRes = r.body;
  must(r.body.total >= 8, `total=${r.body.total}`);
  return `${r.body.total}`;
});

await check('/api/demands 口径字段存在', async () => {
  must(demRes.caliber, '缺少 caliber');
  return 'ok';
});

await check('/api/policies 政策列表 200', async () => {
  const r = await get('/api/policies');
  must(r.status === 200 && r.body.total > 0, '异常');
  return `${r.body.total}`;
});

let invRes;
await check('/api/investors 主体列表 200', async () => {
  const r = await get('/api/investors');
  must(r.status === 200, `status=${r.status}`);
  invRes = r.body;
  must(r.body.all > 0, 'all=0');
  return `all=${r.body.all}`;
});

await check('/api/investors 覆盖率字段存在', async () => {
  must(invRes.winnerCoverage, '缺少 winnerCoverage');
  return invRes.winnerCoverage;
});

let led;
await check('/api/ledger 合计与 overview 一致', async () => {
  const r = await get('/api/ledger');
  must(r.status === 200, `status=${r.status}`);
  led = r.body;
  must(led.totals.projects === ov.kpis.projectTotal, `ledger=${led.totals.projects} overview=${ov.kpis.projectTotal}`);
  return `${led.totals.projects}`;
});

await check('/api/ledger 分街道行数不少于街道数', async () => {
  const st = (await get('/api/streets')).body.streets;
  must(led.list.length >= st.length, `list=${led.list.length} streets=${st.length}`);
  return `${led.list.length}`;
});

let stt;
await check('/api/status 项目数与 overview 一致', async () => {
  const r = await get('/api/status');
  must(r.status === 200, `status=${r.status}`);
  stt = r.body;
  must(stt.counts.projects === ov.kpis.projectTotal, `${stt.counts.projects} != ${ov.kpis.projectTotal}`);
  return `${stt.counts.projects}`;
});

await check('/api/status 同步记录可读', async () => {
  must(Array.isArray(stt.runs) && stt.runs.length > 0, 'runs 为空');
  return `${stt.runs.length}`;
});

await check('/api/search 关键词检索', async () => {
  const r = await get('/api/search?q=' + encodeURIComponent('土地'));
  must(r.status === 200 && Array.isArray(r.body.projects), '异常');
  return `${r.body.projects.length}`;
});

await check('/api/admin/inquiries 未授权 401', async () => {
  const r = await get('/api/admin/inquiries');
  must(r.status === 401, `status=${r.status}`);
  return '401';
});

await check('/api/admin/demands 未授权 401', async () => {
  const r = await get('/api/admin/demands');
  must(r.status === 401, `status=${r.status}`);
  return '401';
});


await check('瓦片代理 影像瓦片 200 且为图片', async () => {
  const res = await fetch(BASE + '/api/tianditu/img_w/12/3232/1684');
  must(res.status === 200, `status=${res.status}`);
  const type = res.headers.get('content-type') || '';
  must(type.startsWith('image/'), `type=${type}`);
  const buf = Buffer.from(await res.arrayBuffer());
  must(buf.length > 2000, `size=${buf.length}`);
  return `${buf.length}B ${type}`;
});

await check('瓦片代理 注记瓦片 200', async () => {
  const res = await fetch(BASE + '/api/tianditu/cia_w/12/3232/1684');
  must(res.status === 200, `status=${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  must((res.headers.get('content-type') || '').startsWith('image/'), '非图片');
  return `${buf.length}B`;
});

await check('瓦片代理 白名单外图层 403', async () => {
  const res = await fetch(BASE + '/api/tianditu/ter_w/12/3232/1684');
  must(res.status === 403, `status=${res.status}`);
  return '403';
});

await check('/api/map/projects 点位与精度字段', async () => {
  const r = await get('/api/map/projects');
  must(r.status === 200, `status=${r.status}`);
  must(Array.isArray(r.body.points) && r.body.points.length > 0, 'points 为空');
  must(r.body.points.every((p) => Number.isFinite(p.lng) && Number.isFinite(p.lat)), '坐标异常');
  must(r.body.points.every((p) => ['community', 'street', 'manual'].includes(p.precision)), '精度字段异常');
  must(r.body.points.some((p) => p.precision === 'community' || p.precision === 'street'), '缺少自动地理编码点位');
  must(r.body.coverage > 0, '覆盖率异常');
  return `located=${r.body.located}/${r.body.total} coverage=${r.body.coverage}%`;
});

await check('项目详情包含坐标字段', async () => {
  const r = await get(`/api/projects/${firstId}`);
  must(r.status === 200, `status=${r.status}`);
  must('geo' in r.body, '缺少 geo 字段');
  return r.body.geo ? 'has geo' : 'geo=null';
});

/* ---------- 本次上线新增：顶部导航展开 + 综合受理只读日报 ---------- */
await check('首页导航 9 项 + 增值服务/盘活驾驶舱两个下拉，无「更多」', async () => {
  const r = await get('/');
  must(r.status === 200, `status=${r.status}`);
  const html = String(r.body);
  must(!html.includes('nav-more'), '仍存在 nav-more 下拉结构');
  must(!html.includes('更多 ▾'), '仍存在「更多」按钮');
  const nav = (html.match(/<nav class="nav" id="nav">([\s\S]*?)<\/nav>/) || [])[1] || '';
  const grab = (s) => [...s.matchAll(/data-route="[^"]+"[^>]*>([^<]+)</g)].map((m) => m[1].trim());
  const menus = [...nav.matchAll(/<div class="nav-dd-menu"[\s\S]*?<\/div>/g)].map((m) => m[0]);
  must(menus.length === 2, `下拉数量=${menus.length}`);
  must((nav.match(/class="nav-dd"/g) || []).length === 2, '下拉容器数量不为 2');
  // 首排：去掉两个菜单后应剩 9 项，且三个栏目已收进「增值服务」
  const top = grab(menus.reduce((acc, m) => acc.replace(m, ''), nav));
  const want = ['首页', '交易项目', '资产底册', '机会清单', '资源地图', '全景看地', '政策法规', '办事指南', '投资主体'];
  must(top.length === 9, `首排项数=${top.length}`);
  must(JSON.stringify(top) === JSON.stringify(want), `首排顺序不一致：${top.join(',')}`);
  must(/id="navValue"/.test(nav) && /id="navValueMenu"/.test(nav), '缺少「增值服务」下拉结构');
  must(/id="navCockpit"/.test(nav) && /id="navCockpitMenu"/.test(nav), '缺少「盘活驾驶舱」下拉结构');
  const valueMenu = menus.find((m) => m.includes('navValueMenu')) || '';
  const cockpitMenu = menus.find((m) => m.includes('navCockpitMenu')) || '';
  must(JSON.stringify(grab(valueMenu)) === JSON.stringify(['场景库', '路演活动', '服务代办']), `增值服务菜单=${grab(valueMenu).join(',')}`);
  must(/href="#\/scenes"/.test(valueMenu) && /href="#\/roadshows"/.test(valueMenu) && /href="#\/assist"/.test(valueMenu), '增值服务菜单链接不正确');
  must(JSON.stringify(grab(cockpitMenu)) === JSON.stringify(['盘活驾驶舱', '盘活台账']), `驾驶舱菜单=${grab(cockpitMenu).join(',')}`);
  must(/href="#\/cockpit"/.test(cockpitMenu) && /href="#\/ledger"/.test(cockpitMenu), '驾驶舱菜单链接不正确');
  must(!top.includes('数据服务'), '导航里仍有「数据服务」');
  must(html.includes('id="syncBadge">数据服务</a>'), '顶栏缺少「数据服务」入口');
  must(/footer[\s\S]*href="#\/status">数据服务</.test(html), '页脚缺少「数据服务」链接');
  return `首排${top.length}项 + 下拉2个(3+2)`;
});

await check('/api/digest 无 token 401、带 token 200 且字段完整', async () => {
  const no = await get('/api/digest');
  must(no.status === 401, `无 token status=${no.status}`);
  const token = process.env.DIGEST_TOKEN || '';
  must(token, '缺少 DIGEST_TOKEN 环境变量');
  const ok = await get('/api/digest', { headers: { 'x-digest-token': token } });
  must(ok.status === 200, `带 token status=${ok.status}`);
  const b = ok.body || {};
  must(b.ok === true, 'ok!=true');
  must(typeof b.generatedAt === 'string' && b.generatedAt, '缺少 generatedAt');
  must(b.todayNew && Number.isFinite(b.todayNew.total), '缺少 todayNew.total');
  must(Number.isFinite(b.pendingTotal), '缺少 pendingTotal');
  must(Array.isArray(b.pendingByType) && b.pendingByType.length === 10, `pendingByType 长度=${b.pendingByType?.length}`);
  must(Array.isArray(b.latest) && b.latest.length <= 20, 'latest 异常');
  if (b.latest.length) {
    const f = b.latest[0];
    for (const k of ['type', 'title', 'submitter', 'phone', 'source', 'submittedAt', 'status', 'waitingHours', 'handler', 'note']) {
      must(k in f, `latest 缺字段 ${k}`);
    }
    must(!/^1[3-9]\d{9}$/.test(f.phone || ''), '手机号未脱敏');
  }
  const q = await get('/api/admin/queue', { headers: { 'x-admin-token': process.env.ADMIN_TOKEN || '' } });
  must(q.status === 200, `queue status=${q.status}`);
  must(b.pendingTotal === q.body.pending.total, `待处理总数不一致 ${b.pendingTotal} != ${q.body.pending.total}`);
  const byType = Object.fromEntries(b.pendingByType.map((x) => [x.key, x.count]));
  must(JSON.stringify(byType) === JSON.stringify(q.body.pending.byType), '分项计数与综合受理不一致');
  return `pending=${b.pendingTotal} latest=${b.latest.length}`;
});


const pass = results.filter((r) => r.ok).length;
for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'} ${String(r.seq).padStart(2, '0')} ${r.name}${r.detail ? ' :: ' + r.detail : ''}`);
console.log(`\n${pass}/${results.length} passed`);
process.exit(pass === results.length ? 0 : 1);
