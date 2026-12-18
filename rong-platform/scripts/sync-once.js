import { runSync } from '../server/crawler.js';
import { loadSeed, getMeta } from '../server/db.js';

loadSeed();
const force = process.argv.includes('--force');
const result = await runSync({ triggerBy: 'cli', forceDetails: force, onLog: (m) => console.log(`· ${m}`) });
console.log(JSON.stringify(result, null, 2));
console.log('数据截止：挂牌', getMeta('data_cutoff_publish'), '｜成交', getMeta('data_cutoff_deal'));
process.exit(result.ok ? 0 : 1);
