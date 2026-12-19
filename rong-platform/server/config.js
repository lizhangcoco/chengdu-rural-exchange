import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(__dirname, '..');

/** 极简 .env 解析（无第三方依赖） */
function loadEnv() {
  const file = path.join(ROOT, '.env');
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const s = line.trim();
    if (!s || s.startsWith('#')) continue;
    const i = s.indexOf('=');
    if (i < 0) continue;
    const k = s.slice(0, i).trim();
    let v = s.slice(i + 1).trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    if (!(k in process.env)) process.env[k] = v;
  }
}
loadEnv();

const num = (v, d) => (Number.isFinite(Number(v)) ? Number(v) : d);
const list = (v, d) => (v ? String(v).split(',').map((s) => s.trim()).filter(Boolean) : d);

export const config = {
  port: num(process.env.PORT, 8787),
  host: process.env.HOST || '0.0.0.0',
  dbFile: process.env.DB_FILE || path.join(ROOT, 'data', 'rong.db'),
  publicDir: path.join(ROOT, 'public'),
  seedDir: path.join(ROOT, 'data', 'seed'),
  adminToken: process.env.ADMIN_TOKEN || 'rong-tfx-2027',
  brand: '蓉交易 · 天府新区招商综合服务平台',
  areaName: '四川天府新区',
  timezone: 'Asia/Shanghai',
  scheduleTimes: list(process.env.SYNC_TIMES, ['06:30', '11:30', '16:30', '21:30']),
  syncOnBoot: (process.env.SYNC_ON_BOOT || 'true') !== 'false',
  bootSyncMinIntervalHours: num(process.env.BOOT_SYNC_MIN_INTERVAL_HOURS, 6),
  source: {
    portal: 'https://zc.cdaee.com/tianfuxinqu',
    apiBase: 'https://cq.cdaee.com:2002',
    listPath: '/api/CqjyCqzcgl/selectZcfxxAndZcxxExtByZcgltypeToPage',
    detailPath: '/api/CqjyCqzcgl/selectProjectInfoForPortal',
    dealPath: '/api/MHJjdt/gsgg/selectCjgsList',
    imageBase: 'https://cq.cdaee.com:2002/upload',
    xzcode: '510190',
    companyId: 6,
    pageSize: num(process.env.SOURCE_PAGE_SIZE, 200),
    detailConcurrency: num(process.env.DETAIL_CONCURRENCY, 4),
    detailCacheDays: num(process.env.DETAIL_CACHE_DAYS, 7),
    timeoutMs: num(process.env.SOURCE_TIMEOUT_MS, 25000),
    retries: num(process.env.SOURCE_RETRIES, 3)
  },
  /* 新平台（四川省农村产权综合交易平台·天府新区子站）：2025-12 起启用的挂牌公告源 */
  portal2: {
    site: 'https://zc.cdaee.com:18080',
    base: '/tianfuxinqunccq',
    search: 'https://zc.cdaee.com:18080/inteligentsearch_new/rest/esinteligentsearch/getFullTextDataNew',
    cnum: '006',
    category: '018003001001',
    dealCategory: '018003001003',
    dealNoticeCategory: '018003001002',
    pageSize: num(process.env.PORTAL2_PAGE_SIZE, 100),
    maxPages: num(process.env.PORTAL2_MAX_PAGES, 60)
  }
};

export default config;
