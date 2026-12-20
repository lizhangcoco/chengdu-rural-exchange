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
  /* 天地图密钥：只允许从服务器 .env 读取，不下发前端、不写日志 */
  tianditu: {
    tk: process.env.TIANDITU_TK || '',
    /* 仅调试环境需要：经出口代理访问天地图，生产留空即直连 */
    proxy: process.env.TIANDITU_PROXY || ''
  },
  brand: '成都农交所天府新区数智招商综合服务平台',
  areaName: '四川天府新区',
  timezone: 'Asia/Shanghai',
  scheduleTimes: list(process.env.SYNC_TIMES, ['06:30', '11:30', '16:30', '21:30']),
  syncOnBoot: (process.env.SYNC_ON_BOOT || 'true') !== 'false',
  bootSyncMinIntervalHours: num(process.env.BOOT_SYNC_MIN_INTERVAL_HOURS, 6),
  source: {
    /* 仅保留展示用信息；同步已全部切到新平台 portal2 */
    portal: 'https://zc.cdaee.com/tianfuxinqu',
    apiBase: 'https://zc.cdaee.com:18080',
    region: '四川天府新区（直管区）'
  },
  /* 新平台（四川省农村产权综合交易平台·天府新区子站）：唯一数据源 */
  portal2: {
    site: 'https://zc.cdaee.com:18080',
    base: '/tianfuxinqunccq',
    /* 专区入口（带结尾斜杠）；检索接口仍需 listing 页作为 Referer */
    entry: 'https://zc.cdaee.com:18080/tianfuxinqu/',
    portal: 'https://zc.cdaee.com:18080/tianfuxinqu/',
    search: 'https://zc.cdaee.com:18080/inteligentsearch_new/rest/esinteligentsearch/getFullTextDataNew',
    cnum: '006',
    category: '018003001001',
    dealCategory: '018003001003',
    dealNoticeCategory: '018003001002',
    /* 资产资源类全部公告分类（全量采集，按项目编号去重） */
    categories: [
      { code: '001', num: '018003001001', name: '挂牌公告' },
      { code: '002', num: '018003001002', name: '成交公示' },
      { code: '003', num: '018003001003', name: '成交公告' },
      { code: '004', num: '018003001004', name: '交易鉴证' },
      { code: '005', num: '018003001005', name: '中止公告' },
      { code: '006', num: '018003001006', name: '终止公告' },
      { code: '007', num: '018003001007', name: '标的信息' },
      { code: '008', num: '018003001008', name: '预公告' },
      { code: '009', num: '018003001009', name: '变更公告' },
      { code: '010', num: '018003001010', name: '标的信息变更' }
    ],
    pageSize: num(process.env.PORTAL2_PAGE_SIZE, 100),
    maxPages: num(process.env.PORTAL2_MAX_PAGES, 60),
    timeoutMs: num(process.env.SOURCE_TIMEOUT_MS, 25000),
    retries: num(process.env.SOURCE_RETRIES, 3),
    pollSeconds: num(process.env.POLL_SECONDS, 120),
    pollJitterSeconds: num(process.env.POLL_JITTER_SECONDS, 20)
  }
};

export default config;
