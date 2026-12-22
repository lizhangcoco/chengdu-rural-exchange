/* 回归入口：先跑 37 项基线，再跑第二批新增用例
 * 依赖：BASE 指向测试实例；基线用例需要接近生产的数据；新增用例会写入少量测试数据，禁止指向生产
 * 用法：BASE=http://127.0.0.1:8789 ADMIN_TOKEN=... node tests/run.mjs
 */
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const dir = path.dirname(fileURLToPath(import.meta.url));
const run = (file) => {
  console.log(`\n===== ${file} =====`);
  const r = spawnSync(process.execPath, [path.join(dir, file)], { stdio: 'inherit', env: process.env });
  return r.status === 0;
};

const baseOk = run('regress37.mjs');
const batch2Ok = run('batch2.mjs');
console.log(`\n汇总：基线 ${baseOk ? '通过' : '失败'}；第二批 ${batch2Ok ? '通过' : '失败'}`);
process.exit(baseOk && batch2Ok ? 0 : 1);
