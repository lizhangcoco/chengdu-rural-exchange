import fs from 'node:fs';
const BASE = process.env.BASE || 'http://127.0.0.1:8789';
const { DatabaseSync } = await import('node:sqlite');
const db = new DatabaseSync(process.env.DB_FILE || '/tmp/rjtest/data/rong.db');
let pass = 0, fail = 0;
const ok = (n, c, d = '') => { c ? (pass++, console.log(`PASS ${n}${d ? ' · ' + d : ''}`)) : (fail++, console.log(`FAIL ${n}${d ? ' · ' + d : ''}`)); };

const code = 'ZC009999';
const PHOTO = process.env.ASSET_PHOTO_DIR || '/tmp/rjtest/data/asset-photos';
const PHOTO_FILE = `${PHOTO}/ZC009999-1.jpg`;
fs.mkdirSync(PHOTO, { recursive: true });
fs.writeFileSync(PHOTO_FILE, Buffer.from('fake-jpeg-for-recycle-test'));
db.prepare(`INSERT OR REPLACE INTO assets(code,name,type,street,status,source,images,created_at,updated_at)
  VALUES(?,?,?,?,?,?,?,?,?)`).run(code, '回收站照片测试资产', '其他', '兴隆街道', '待审核', '后台新增',
  JSON.stringify([`/api/assets/photo/ZC009999-1.jpg`]), new Date().toISOString(), new Date().toISOString());

const login = await fetch(`${BASE}/api/admin/auth/login`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ username: 'admin', password: (process.env.ADMIN_PASS || 'Test-admin-12345') })
});
const cookie = (login.headers.get('set-cookie') || '').match(/rj_admin_sess=[^;]+/)[0];

let r = await fetch(`${BASE}/api/admin/assets/${code}`, { method: 'DELETE', headers: { Cookie: cookie } });
ok('资产软删除', r.status === 200, `status=${r.status}`);
ok('照片文件保留', fs.existsSync(PHOTO_FILE));
r = await fetch(`${BASE}/api/assets/photo/ZC009999-1.jpg`);
ok('未登录访问已删资产照片被拒', r.status === 403, `status=${r.status}`);
r = await fetch(`${BASE}/api/assets/photo/ZC009999-1.jpg`, { headers: { Cookie: cookie } });
ok('后台可看回收站原图', r.status === 200, `status=${r.status}`);
r = await fetch(`${BASE}/api/admin/recycle/assets`, { headers: { Cookie: cookie } });
const data = await r.json();
const item = (data.items || []).find((x) => x.id === code);
ok('回收站列出资产并带原图', Boolean(item) && item.images.length === 1, `images=${item?.images?.length}`);
await fetch(`${BASE}/api/admin/recycle/assets/${code}/restore`, { method: 'POST', headers: { Cookie: cookie } });
r = await fetch(`${BASE}/api/admin/assets/${code}`, { headers: { Cookie: cookie } });
ok('恢复后资产回到后台', r.status === 200, `status=${r.status}`);
r = await fetch(`${BASE}/api/admin/assets/${code}`, { method: 'DELETE', headers: { Cookie: cookie } });
// 本地测试库收尾：保留软删除记录（线上同样只软删），仅删除临时照片文件
try { fs.unlinkSync(PHOTO_FILE); } catch { /* ignore */ }
console.log(`\n资产软删除：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
