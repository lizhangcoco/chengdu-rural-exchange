/**
 * 项目坐标补全：用天地图地理编码把项目落到村/社区级近似坐标；
 * 无法定位的回落街道中心并标记 precision=street（前端展示“位置待核”）。
 * 用法：node scripts/geocode-projects.js [--all] [--upgrade] [--limit=200]
 * 说明：
 *   - 默认增量：只处理缺坐标，或街道级且超过 30 天的记录；
 *   - --all：全部重跑（人工校准除外）；
 *   - --upgrade：只重试街道级记录，仅在拿到村/社区级结果时升级，绝不降级、不覆盖人工校准；
 *   - 人工校准（precision=manual）的记录永不覆盖，自动地理编码只补 NULL 或非 manual 记录。
 */
import db, { setMeta } from '../server/db.js';
import { geocode } from '../server/tianditu.js';

const args = process.argv.slice(2);
const refreshAll = args.includes('--all');
const upgrade = args.includes('--upgrade');
const limitArg = args.find((a) => a.startsWith('--limit='));
const LIMIT = Number(limitArg ? limitArg.split('=')[1] : process.env.GEOCODE_LIMIT || 200) || 200;
const RETRY_DAYS = 30;
const GAP_MS = 420;
/* 与后台坐标修正一致的天府新区外包框，防止同名村落到区外 */
const BOUNDS = { minLng: 103.95, maxLng: 104.35, minLat: 30.2, maxLat: 30.6 };

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const streets = db.prepare('SELECT code, name, lng, lat FROM streets').all();
const byName = new Map(streets.map((s) => [s.name, s]));
const byCode = new Map(streets.map((s) => [s.code, s]));

/** 村名清洗：先去“新区/区/市”等前缀，再去街道名，避免拼出“永兴街道永兴街道天福社区” */
function villageShort(streetName, village) {
  if (!village) return '';
  let v = String(village).trim();
  v = v.replace(/^四川省?/, '').replace(/^成都市?/, '').replace(/^成都天府新区/, '').replace(/^天府新区/, '');
  v = v.replace(/^直管区/, '').replace(/^新区/, '').replace(/^区/, '');
  if (streetName) v = v.replace(new RegExp(`^${streetName}`), '');
  v = v.replace(/^新区/, '').replace(/^区/, '');
  return v.trim();
}

/** 查询候选：天地图不加市名时对“街道+村/社区”匹配更准（加了会退回乡镇街道级） */
function buildQueries(p) {
  const street = /^未/.test(p.street || '') ? '' : p.street || '';
  const vs = villageShort(street, p.village);
  const list = [];
  if (street && vs) list.push(`${street}${vs}`);
  if (street) list.push(street);
  if (vs) list.push(`天府新区${vs}`);
  return [...new Set(list.filter(Boolean))];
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

const inBounds = (lng, lat) =>
  lng >= BOUNDS.minLng && lng <= BOUNDS.maxLng && lat >= BOUNDS.minLat && lat <= BOUNDS.maxLat;

const where = upgrade
  ? "g.precision = 'street'"
  : `(g.project_id IS NULL
      OR (? = 1)
      OR (g.precision = 'street' AND (g.updated_at IS NULL OR g.updated_at < datetime('now', ?))))
     AND COALESCE(g.precision, '') != 'manual'`;
const queryArgs = upgrade ? [] : [refreshAll ? 1 : 0, `-${RETRY_DAYS} days`];

const rows = db
  .prepare(
    `SELECT p.zcfxxid AS id, p.xmname AS name, p.street, p.street_code AS code, p.village
       FROM projects p
       LEFT JOIN project_geo g ON g.project_id = p.zcfxxid
      WHERE ${where}
      ORDER BY p.publish_at DESC
      LIMIT ?`
  )
  .all(...queryArgs, LIMIT);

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
let upgraded = 0;
let failed = 0;
let skipped = 0;

console.log(
  `[地理编码] 待处理 ${rows.length} 宗（上限 ${LIMIT}${refreshAll ? '，全量刷新' : ''}${upgrade ? '，仅升级到社区级' : ''}）`
);

for (const p of rows) {
  const center = byCode.get(p.code) || byName.get(p.street) || null;
  const queries = buildQueries(p);
  if (!queries.length) {
    skipped += 1;
    continue;
  }
  const hasVillage = villageShort(p.street || '', p.village).length > 0;
  let best = null;
  for (const q of queries) {
    let hit = null;
    try {
      hit = await geocode(q);
    } catch {
      hit = null;
    }
    if (hit && (!center || distanceKm(center, hit) <= 20) && inBounds(hit.lng, hit.lat)) {
      best = { hit, q };
      break;
    }
    await sleep(150);
  }

  const now = new Date().toISOString();
  if (best) {
    const precise = hasVillage && /社区村落|村庄|社区/.test(best.hit.level || '');
    if (upgrade) {
      if (precise) {
        upsert.run(p.id, best.hit.lng, best.hit.lat, 'community', best.hit.level, best.hit.score, best.q, now);
        upgraded += 1;
        community += 1;
      } else {
        /* 仍是街道级：保持原记录不动，避免把已有坐标改坏 */
        streetOnly += 1;
      }
    } else {
      upsert.run(p.id, best.hit.lng, best.hit.lat, precise ? 'community' : 'street', best.hit.level, best.hit.score, best.q, now);
      if (precise) community += 1;
      else streetOnly += 1;
    }
  } else if (center && !upgrade) {
    /* 定位不到：回落街道中心，明确标记位置待核 */
    upsert.run(p.id, center.lng, center.lat, 'street', '', 0, queries[0] || '', now);
    streetOnly += 1;
    failed += 1;
  } else {
    skipped += 1;
  }
  await sleep(GAP_MS);
}

const total = db.prepare('SELECT COUNT(*) AS c FROM project_geo').get().c;
const cov = db
  .prepare('SELECT precision, COUNT(*) AS c FROM project_geo GROUP BY precision')
  .all()
  .reduce((a, r) => ({ ...a, [r.precision]: r.c }), {});
setMeta('geo_updated_at', new Date().toISOString());
setMeta('geo_coverage', JSON.stringify({ total, ...cov }));

console.log(
  `[地理编码] 完成：社区级 ${community} 宗，街道级 ${streetOnly} 宗（其中回源失败 ${failed}），跳过 ${skipped} 宗${
    upgrade ? `；本轮升级 ${upgraded} 宗` : ''
  }；累计已入库 ${total} 宗`
);
console.log(`[地理编码] 覆盖率：社区级 ${cov.community || 0} / 街道级 ${cov.street || 0} / 人工校准 ${cov.manual || 0}`);
