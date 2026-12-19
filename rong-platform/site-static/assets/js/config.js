/* 静态发布包配置（由 scripts/build-static-site.mjs 生成） */
import { STREETS, INDUSTRIES, SCALE_BANDS, ZCGLTYPE_NAME } from './geo.js';

export const config = {
  brand: '蓉交易 · 天府新区农村产权交易专区',
  areaName: '四川天府新区',
  timezone: 'Asia/Shanghai',
  adminToken: '',
  scheduleTimes: ['06:30', '11:30', '16:30', '21:30'],
  autoSync: false,
  source: {
    portal: 'https://zc.cdaee.com/tianfuxinqu',
    apiBase: 'https://cq.cdaee.com:2002',
    imageBase: 'https://cq.cdaee.com:2002/upload',
    xzcode: '510190',
    companyId: 6
  },
  geo: { STREETS, INDUSTRIES, SCALE_BANDS, ZCGLTYPE_NAME }
};

export default config;
