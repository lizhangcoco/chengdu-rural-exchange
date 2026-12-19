/**
 * 生成环境角标数据文件（默认 public/assets/build.js）
 * 用法：node scripts/stamp-build.mjs
 * 可用环境变量：APP_ENV（默认「测试环境」）、BUILD_ID、BUILD_CHANNEL（默认 server）
 * 产物由构建/部署流程写入，请勿手工修改。
 */
import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pad = (n) => String(n).padStart(2, '0');

function gitSha() {
  try {
    return execSync('git rev-parse --short HEAD', { cwd: ROOT, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
  } catch {
    return '';
  }
}

/** 生成构建信息：本地时间 + 短 commit，例如 20261219.1818-f9f9945 */
export function makeBuildInfo({ buildId, channel = 'server', env = process.env.APP_ENV } = {}) {
  const now = new Date();
  const sha = gitSha();
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}.${pad(now.getHours())}${pad(now.getMinutes())}`;
  return {
    env: env || '测试环境',
    build: buildId || (sha ? `${stamp}-${sha}` : stamp),
    at: `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())} +08:00`,
    channel
  };
}

/** 渲染为可直接引入的脚本（含页脚角标注入） */
export function renderBuildJs(info) {
  return `/* 由 scripts/stamp-build.mjs 自动生成，请勿手工修改 */
window.__BUILD__ = ${JSON.stringify(info, null, 2)};

(function () {
  var info = window.__BUILD__;
  function mount() {
    var host = document.querySelector('.footer-bottom');
    if (!host || host.querySelector('.env-badge')) return;
    var el = document.createElement('span');
    el.className = 'env-badge';
    el.title = '环境：' + info.env + ' · 构建号：' + info.build + ' · 构建时间：' + info.at;
    var dot = document.createElement('i');
    dot.className = 'env-dot';
    var code = document.createElement('b');
    code.textContent = info.build;
    el.appendChild(dot);
    el.appendChild(document.createTextNode(info.env));
    el.appendChild(code);
    host.appendChild(el);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount);
  else mount();
  window.addEventListener('hashchange', mount);
})();
`;
}

export function writeBuild(file, info) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, renderBuildJs(info));
  return file;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const info = makeBuildInfo({ buildId: process.env.BUILD_ID, channel: process.env.BUILD_CHANNEL || 'server' });
  const out = path.join(ROOT, 'public', 'assets', 'build.js');
  writeBuild(out, info);
  console.log(`已生成 ${path.relative(ROOT, out)}：${info.env} · ${info.build}`);
}
