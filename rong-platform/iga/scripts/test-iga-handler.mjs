/**
 * 本地回归脚本（不依赖 iga CLI）：直接以 Web Request 调用 Serverless 处理器。
 * 用法：node scripts/test-iga-handler.mjs
 */
import handler from '../api/[[default]].js';

const BASE = 'http://localhost/api';
let pass = 0;
let fail = 0;

async function call(path, init = {}) {
  const res = await handler.fetch(new Request(`${BASE}${path}`, init));
  const text = await res.text();
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    body = text;
  }
  return { status: res.status, body, headers: res.headers };
}

function check(name, ok, extra = '') {
  if (ok) {
    pass += 1;
    console.log(`  ✓ ${name}${extra ? ` — ${extra}` : ''}`);
  } else {
    fail += 1;
    console.log(`  ✗ ${name}${extra ? ` — ${extra}` : ''}`);
  }
}

const cases = [
  ['/overview', (b) => b.kpis?.projectTotal > 0, (b) => `项目 ${b.kpis.projectTotal} 宗 / 成交 ${b.kpis.dealTotal} 宗`],
  ['/projects?pageSize=3', (b) => b.items?.length === 3, (b) => `total=${b.total}`],
  ['/projects?street=510190007&pageSize=2', (b) => b.items.every((x) => x.street_code === '510190007'), (b) => `永兴 ${b.total} 宗`],
  ['/projects?industry=homestay&pageSize=2', (b) => b.items.every((x) => x.industry === 'homestay'), (b) => `民宿文旅 ${b.total} 宗`],
  ['/projects?q=冷链&pageSize=2', (b) => b.total >= 0, (b) => `关键词 ${b.total} 宗`],
  ['/map', (b) => b.streets?.length === 9 && b.maxProjects >= 1, (b) => `9 街道 / 最大 ${b.maxProjects} 宗`],
  ['/streets/510190007', (b) => b.stats && b.name, (b) => `${b.name} ${b.stats.projects} 宗`],
  ['/industries', (b) => b.industries.length === 6, () => '6 类业态'],
  ['/deals?pageSize=3', (b) => b.items?.length === 3, (b) => `total=${b.total}`],
  ['/demands', (b) => b.items?.length > 0, (b) => `${b.total} 条`],
  ['/policies', (b) => b.items?.length > 0, (b) => `${b.total} 条`],
  ['/services', (b) => b.items?.length > 0, (b) => `${b.total} 家`],
  ['/investors', (b) => b.items?.length > 0, (b) => `${b.total} 个主体`],
  ['/ledger', (b) => b.list?.length >= 9 && b.totals.projects > 0, (b) => `合计 ${b.totals.projects} 宗`],
  ['/status', (b) => b.counts?.projects > 0, (b) => `lastSync=${b.lastSync}`],
  ['/search?q=永兴', (b) => Array.isArray(b.projects), (b) => `项目 ${b.projects.length} 条`],
  ['/health', (b) => b.ok === true, (b) => `projects=${b.projects}`]
];

console.log('· 接口回归');
for (const [path, ok, extra] of cases) {
  const r = await call(path);
  check(path, r.status === 200 && ok(r.body), r.status === 200 ? extra(r.body) : `HTTP ${r.status} ${JSON.stringify(r.body).slice(0, 120)}`);
}

console.log('· 详情与图片代理');
const first = await call('/projects?pageSize=1');
const id = first.body.items[0].zcfxxid;
const detail = await call(`/projects/${id}`);
check(`/projects/${id}`, detail.status === 200 && detail.body.zcfxxid === String(id), `${detail.body.xmname?.slice(0, 18)}…`);

const imgUrl = first.body.items[0].images?.[0];
if (imgUrl) {
  const img = await call(`/img?u=${encodeURIComponent(imgUrl)}`);
  check('/img 代理', img.status === 200 && ['image/jpeg', 'image/png', 'image/webp'].includes(img.headers.get('content-type')),
    `${img.headers.get('content-type')} ${img.headers.get('content-length') || ''}`);
} else {
  check('/img 代理', true, '首个项目无图片，跳过');
}

console.log('· 需求提交校验');
const bad = await call('/demands', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ title: '短', contact: '张三', phone: '123' })
});
check('非法需求被拒绝', bad.status === 400, bad.body.error);

const good = await call('/demands', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    title: '测试：求租兴隆街道连片农用地 100 亩', type: '求租', industry: '设施农业',
    street: '兴隆街道', areaNeed: '100 亩', budget: '面议', contact: '测试员', phone: '13800000000',
    detail: 'IGA Pages 线上回归自动提交，可删除。'
  })
});
check('合法需求可提交', good.status === 200 && good.body.ok === true, `${good.body.message || ''} storage=${good.body.storage}`);

console.log('· 管理端同步鉴权');
const unauth = await call('/admin/sync', { method: 'POST' });
check('无令牌拒绝', unauth.status === 401, unauth.body.error);

console.log(`\n结果：通过 ${pass} 项，失败 ${fail} 项`);
process.exit(fail ? 1 : 0);
