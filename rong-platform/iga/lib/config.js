import { STREETS, INDUSTRIES, SCALE_BANDS, ZCGLTYPE_NAME } from './geo.js';

/** IGA Pages 运行时配置（环境变量在 iga pages env add 中维护，缺失时用默认值） */
const num = (v, d) => (Number.isFinite(Number(v)) ? Number(v) : d);
const times = (v) => (v ? String(v).split(',').map((s) => s.trim()).filter(Boolean) : ['06:30', '11:30', '16:30', '21:30']);

export const config = {
  brand: '蓉交易 · 天府新区农村产权交易专区',
  areaName: '四川天府新区',
  timezone: 'Asia/Shanghai',
  adminToken: process.env.ADMIN_TOKEN || 'rong-tfx-2027',
  scheduleTimes: times(process.env.SYNC_TIMES),
  autoSync: (process.env.AUTO_SYNC || 'on') !== 'off',
  syncSlotGraceMinutes: num(process.env.SYNC_SLOT_GRACE_MINUTES, 10),
  detailConcurrency: num(process.env.DETAIL_CONCURRENCY, 4),
  detailBudget: num(process.env.DETAIL_BUDGET, 30),
  detailCacheDays: num(process.env.DETAIL_CACHE_DAYS, 7),
  sourceTimeoutMs: num(process.env.SOURCE_TIMEOUT_MS, 12000),
  source: {
    portal: 'https://zc.cdaee.com/tianfuxinqu',
    apiBase: 'https://cq.cdaee.com:2002',
    listPath: '/api/CqjyCqzcgl/selectZcfxxAndZcxxExtByZcgltypeToPage',
    detailPath: '/api/CqjyCqzcgl/selectProjectInfoForPortal',
    dealPath: '/api/MHJjdt/gsgg/selectCjgsList',
    imageBase: 'https://cq.cdaee.com:2002/upload',
    xzcode: '510190',
    companyId: 6,
    pageSize: 200
  },
  geo: { STREETS, INDUSTRIES, SCALE_BANDS, ZCGLTYPE_NAME }
};

export default config;
