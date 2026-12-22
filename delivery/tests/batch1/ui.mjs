import { launch, newPage } from './lib.mjs';
import fs from 'node:fs';

const BASE = process.env.BASE || 'http://127.0.0.1:8789';
const OUT = process.env.SHOT_DIR || '/tmp/rjtest/shots';
fs.mkdirSync(OUT, { recursive: true });
let pass = 0, fail = 0;
const ok = (n, c, d = '') => { if (c) { pass++; console.log(`PASS ${n}${d ? ' · ' + d : ''}`); } else { fail++; console.log(`FAIL ${n}${d ? ' · ' + d : ''}`); } };

const { port } = await launch(9333);

async function loginPage(w, h) {
  const p = await newPage(port, 'about:blank');
  await p.viewport(w, h);
  await p.go(`${BASE}/admin-login.html`);
  await p.waitFor("document.querySelector('#form')");
  return p;
}

function solve(text) {
  const m = /(\d+)\s*([+\-×])\s*(\d+)/.exec(String(text || ''));
  if (!m) throw new Error('无法解析验证码 ' + text);
  const a = +m[1], b = +m[3];
  return String(m[2] === '+' ? a + b : m[2] === '-' ? a - b : a * b);
}

/* ---------- 390 手机：登录 + 后台标签 ---------- */
try {
  const p = await loginPage(390, 844);
  await p.shot(`${OUT}/390-login.png`);
  await p.js(`
    document.querySelector('#u').value='admin';
    document.querySelector('#p').value='${process.env.ADMIN_PASS || 'Test-admin-12345'}';
    document.querySelector('#form').requestSubmit();
    return true;
  `);
  await p.waitFor("location.pathname.endsWith('/admin.html')", 15000);
  await p.waitFor("document.querySelector('#who') && document.querySelector('#who').textContent.includes('admin')", 12000);
  await p.waitFor("document.querySelectorAll('.q-card').length >= 1", 12000);
  await p.shot(`${OUT}/390-admin-queue.png`);
  ok('390 登录进入后台', true);

  await p.js(`[...document.querySelectorAll('.tabs button')].find(b=>b.dataset.tab==='recycle').click(); return true;`);
  await p.waitFor("document.querySelectorAll('[data-rc-type]').length >= 5", 12000);
  await p.shot(`${OUT}/390-admin-recycle.png`);
  const rcCount = await p.js(`return document.querySelectorAll('[data-rc-type]').length;`);
  ok('390 回收站分类可见', rcCount >= 9, `分类=${rcCount}`);

  await p.js(`[...document.querySelectorAll('.tabs button')].find(b=>b.dataset.tab==='users').click(); return true;`);
  await p.waitFor("document.querySelector('#uAdd')", 12000);
  await p.shot(`${OUT}/390-admin-users.png`);
  ok('390 账号管理可见（admin）', true);

  /* 768 / 1440 */
  for (const [w, h] of [[768, 1024], [1440, 900]]) {
    await p.viewport(w, h);
    await p.go(`${BASE}/admin.html`);
    await p.waitFor("document.querySelectorAll('.q-card').length >= 1", 15000);
    await p.shot(`${OUT}/${w}-admin-queue.png`);
    ok(`${w} 后台渲染`, true);
  }
  p.close();
} catch (e) {
  fail++; console.log('FAIL 后台手机流程 ·', e.message);
}

/* ---------- 只读账号权限（隐藏账号管理） ---------- */
try {
  const p = await loginPage(390, 844);
  await p.js(`
    document.querySelector('#u').value='viewer1';
    document.querySelector('#p').value='Passw0rd12345';
    document.querySelector('#form').requestSubmit();
    return true;
  `);
  await p.waitFor("location.pathname.endsWith('/admin.html')", 15000);
  await p.waitFor("document.querySelector('#who') && document.querySelector('#who').textContent.includes('只读')", 12000);
  const hidden = await p.js(`const b=[...document.querySelectorAll('.tabs button')].find(x=>x.dataset.tab==='users'); return b ? b.hidden : 'missing';`);
  ok('只读账号隐藏账号管理', hidden === true, `hidden=${hidden}`);
  await p.shot(`${OUT}/390-admin-viewer.png`);
  p.close();
} catch (e) {
  fail++; console.log('FAIL 只读账号流程 ·', e.message);
}

/* ---------- 公开表单：验证码 + 提交 ---------- */
try {
  const p = await newPage(port, 'about:blank');
  await p.viewport(390, 844);
  await p.go(`${BASE}/#/demands`);
  await p.waitFor("document.querySelector('#postDemand')", 15000);
  await p.js(`document.querySelector('#postDemand').click(); return true;`);
  await p.waitFor("document.querySelector('[data-captcha] [data-cap-img] svg')", 15000);
  await p.shot(`${OUT}/390-demand-captcha.png`);
  const txt = await p.js(`return document.querySelector('[data-cap-img] svg').textContent;`);
  const answer = solve(txt);
  await p.js(`
    document.querySelector('#fTitle').value='浏览器验收测试需求标题';
    document.querySelector('#fContact').value='验收员';
    document.querySelector('#fPhone').value='13600009999';
    document.querySelector('#fDetail').value='本地验收用例，验证码与防重复提交链路。';
    document.querySelector('[data-cap-input]').value='${answer}';
    document.querySelector('#fSubmit').click();
    return true;
  `);
  await p.waitFor("Boolean(document.querySelector('#toastRoot')) && document.querySelector('#toastRoot').textContent.includes('已提交')", 12000);
  ok('公开需求表单带验证码提交成功', true, `答案=${answer}`);
  await p.shot(`${OUT}/390-demand-submitted.png`);
  p.close();
} catch (e) {
  fail++; console.log('FAIL 公开表单流程 ·', e.message);
}

console.log(`\n浏览器验收：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
