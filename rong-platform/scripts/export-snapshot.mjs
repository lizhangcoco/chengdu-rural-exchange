/**
 * 从本地 SQLite 库导出静态数据快照，供 IGA Pages Serverless 版使用。
 * 输出：iga/data/snapshot.js（ESM，随函数一起打包，无需运行时数据库）
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const dbFile = process.env.DB_FILE || path.join(ROOT, 'data', 'rong.db');
const outFile = path.join(ROOT, 'iga', 'data', 'snapshot.js');

const db = new DatabaseSync(dbFile);
const all = (sql) => db.prepare(sql).all();
const metaRow = (k) => db.prepare('SELECT v FROM meta WHERE k = ?').get(k)?.v ?? null;

const parseList = (s) => {
  try {
    return JSON.parse(s || '[]');
  } catch {
    return [];
  }
};

const trimDetail = (d) => ({
  contact: d.contact || '',
  phone: d.phone || '',
  deposit: d.deposit ?? null,
  bidStep: d.bidStep ?? null,
  termYears: d.termYears ?? null,
  payMode: d.payMode || '',
  notice: (d.notice || '').slice(0, 2200),
  parcels: d.parcels || [],
  images: d.images || []
});

const projects = all('SELECT * FROM projects ORDER BY COALESCE(publish_at, created_at) DESC').map((r) => {
  const { detail_json, images, ...rest } = r;
  return { ...rest, images: parseList(images), detail: trimDetail(parseList(detail_json)) };
});
const deals = all('SELECT * FROM deals ORDER BY deal_at DESC');
const demands = all('SELECT * FROM demands ORDER BY created_at DESC');
const policies = all('SELECT * FROM policies ORDER BY hot DESC, publish_date DESC').map((r) => ({
  ...r,
  industries: parseList(r.industries),
  streets: parseList(r.streets),
  points: parseList(r.points)
}));
const services = all('SELECT * FROM services ORDER BY rating DESC').map((r) => ({ ...r, strengths: parseList(r.strengths) }));
const streets = all('SELECT * FROM streets').map((r) => ({
  ...r,
  tags: parseList(r.tags),
  industries: parseList(r.industries)
}));
const runs = all('SELECT * FROM sync_runs ORDER BY id DESC LIMIT 12');

const snapshot = {
  generatedAt: new Date().toISOString(),
  meta: {
    last_sync_at: metaRow('last_sync_at'),
    last_sync_status: metaRow('last_sync_status'),
    last_sync_error: metaRow('last_sync_error'),
    data_cutoff_publish: metaRow('data_cutoff_publish'),
    data_cutoff_deal: metaRow('data_cutoff_deal')
  },
  projects,
  deals,
  demands,
  policies,
  services,
  streets,
  runs
};

const body = `/* 自动生成，请勿手改。来源：scripts/export-snapshot.mjs，生成时间 ${snapshot.generatedAt} */\nexport default ${JSON.stringify(snapshot)};\n`;
fs.mkdirSync(path.dirname(outFile), { recursive: true });
fs.writeFileSync(outFile, body);
console.log(`已导出 ${outFile}`);
console.log(`项目 ${projects.length} 宗 / 成交 ${deals.length} 宗 / 需求 ${demands.length} 条 / 政策 ${policies.length} 条 / 服务 ${services.length} 家 / 街道 ${streets.length} 个`);
console.log(`文件大小 ${(fs.statSync(outFile).size / 1024 / 1024).toFixed(2)} MB`);
