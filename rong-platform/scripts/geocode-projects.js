/**
 * 项目坐标补全：用天地图地理编码把项目落到村/社区级近似坐标；
 * 无法定位的回落街道中心并标记 precision=street（前端展示“位置待核”）。
 * 用法：node scripts/geocode-projects.js [--all] [--limit=200]
 * 说明：增量执行，只处理缺坐标或街道级且超过 30 天的记录；坐标来源与精度一并入库。
 *      人工校准（precision=manual）的记录永不覆盖，自动地理编码只补 NULL 或非 manual 记录。
 */
import db, { setMeta } from '../server/db.js';
import { geocode } from '../server/tianditu.js';

const args = process.argv.slice(2);
const refreshAll = args.includes('--all');
const limitArg = args.find((a) => a.startsWith('--limit='));
const LIMIT = Number(limitArg ? limitArg.split('=')[1] : process.env.GEOCODE_LIMIT || 200) || 200;
const RETRY_DAYS = 30;
const GAP_MS = 420;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const streets = db.prepare('SELECT code, name, lng, lat FROM streets').all();
const byName = new Map(streets.map((s) => [s.name, s]));
const byCode = new Map(streets.map((s) => [s.code, s]));

function villageShort(streetName, village) {
  if (!village) return '';
  let v = String(village).trim();
  v = v.replace(/^四川省?/, '').replace(/^成都市?/, '').replace(/^天府新区/, '').replace(/^直管区/, '');
  v = v.replace(new RegExp(`^${streetName}`), '');
  v = v.replace(/^新区/, '');
  return v.trim();
}

function buildQuery(p) {
  /* “未归属街道”视为无街道，退回用村名检索 */
  const street = /^未/.test(p.street || '') ? '' : p.street || '';
  const vs = villageShort(street, p.village);
  if (street) return `成都市天府新区${street}${vs}`;
  return vs ? `成都市天府新区${vs}` : '';
}

function distanceKm(a, b) {
  const R = 6371;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const la1 = (a.lat * Math.PI) / 180;
  const la2 = (b.lat * Math.PI) / 180;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(la1) * Math.cos(la2) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

const rows = db
  .prepare(
    `SELECT p.zcfxxid AS id, p.xmname AS name, p.street, p.street_code AS code, p.village
       FROM projects p
       LEFT JOIN project_geo g ON g.project_id = p.zcfxxid
      WHERE (g.project_id IS NULL
             OR (? = 1)
             OR (g.precision = 'street' AND (g.updated_at IS NULL OR g.updated_at < datetime('now', ?))))
        AND COALESCE(g.precision, '') != 'manual'
      ORDER BY p.publish_at DESC
      LIMIT ?`
  )
  .all(refreshAll ? 1 : 0, `-${RETRY_DAYS} days`, LIMIT);

const upsert = db.prepare(
  `INSERT INTO project_geo(project_id, lng, lat, precision, level, score, query_text, source, updated_at)
   VALUES(?,?,?,?,?,?,?, 'tianditu', ?)
   ON CONFLICT(project_id) DO UPDATE SET lng=excluded.lng, lat=excluded.lat, precision=excluded.precision,
     level=excluded.level, score=excluded.score, query_text=excluded.query_text, source='tianditu',
     updated_at=excluded.updated_at
   WHERE project_geo.precision != 'manual'`
);

let community = 0;
let streetOnly = 0;
let failed = 0;
let skipped = 0;

console.log(`[地理编码] 待处理 ${rows.length} 宗（上限 ${LIMIT}${refreshAll ? '，全量刷新' : ''}）`);

for (const p of rows) {
  const center = byCode.get(p.code) || byName.get(p.street) || null;
  const q = buildQuery(p);
  if (!q) {
    skipped += 1;
    continue;
  }
  let hit = null;
  try {
    hit = await geocode(q);
  } catch (e) {
    hit = null;
  }
  const now = new Date().toISOString();
  if (hit && (!center || distanceKm(center, hit) <= 20)) {
    const hasVillage = villageShort(p.street, p.village).length > 0;
    /* 只有天地图明确返回“社区村落”级才视为社区级近似；乡镇街道/区县级一律标位置待核 */
    const precise = !!center && hasVillage && /社区村落|村庄|社区/.test(hit.level || '');
    upsert.run(p.id, hit.lng, hit.lat, precise ? 'community' : 'street', hit.level, hit.score, q, now);
    if (precise) community += 1;
    else streetOnly += 1;
  } else if (center) {
    /* 定位不到：回落街道中心，明确标记位置待核 */
    upsert.run(p.id, center.lng, center.lat, 'street', '', 0, q, now);
    streetOnly += 1;
    if (!hit) failed += 1;
  } else {
    skipped += 1;
  }
  await sleep(GAP_MS);
}

const total = db.prepare('SELECT COUNT(*) AS c FROM project_geo').get().c;
const cov = db
  .prepare("SELECT precision, COUNT(*) AS c FROM project_geo GROUP BY precision")
  .all()
  .reduce((a, r) => ({ ...a, [r.precision]: r.c }), {});
setMeta('geo_updated_at', new Date().toISOString());
setMeta('geo_coverage', JSON.stringify({ total, ...cov }));

console.log(
  `[地理编码] 完成：社区级 ${community} 宗，街道级 ${streetOnly} 宗（其中回源失败 ${failed}），跳过 ${skipped} 宗；累计已入库 ${total} 宗`
);
console.log(`[地理编码] 覆盖率：社区级 ${cov.community || 0} / 街道级 ${cov.street || 0}`);
