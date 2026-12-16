const http = require('http');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const port = 8300 + Math.floor(Math.random() * 200);
const mime = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
};

let failures = 0;
function check(name, condition, detail) {
  if (condition) console.log(`PASS  ${name}`);
  else {
    failures += 1;
    console.error(`FAIL  ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

const server = http.createServer((req, res) => {
  const urlPath = decodeURIComponent(req.url.split('?')[0]);
  const relative = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
  const filePath = path.join(root, relative);
  if (!filePath.startsWith(root)) {
    res.writeHead(403);
    return res.end('forbidden');
  }
  fs.readFile(filePath, (error, buffer) => {
    if (error) {
      res.writeHead(404);
      return res.end('not found');
    }
    res.writeHead(200, { 'Content-Type': mime[path.extname(filePath)] || 'application/octet-stream' });
    res.end(buffer);
  });
});

async function get(urlPath) {
  const res = await fetch(`http://127.0.0.1:${port}${urlPath}`);
  return { status: res.status, text: await res.text() };
}

async function main() {
  await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));

  const html = (await get('/')).text;
  check('首页可访问且包含应用标题', html.includes('成都农交所'));
  const configTag = html.match(/<script src="config\.js\?v=([^"]+)"><\/script>/);
  const bundleTag = html.match(/<script src="cloudbase\.bundle\.js\?v=([^"]+)"><\/script>/);
  check('config.js 通过 ?v= 版本号加载', Boolean(configTag));
  check('cloudbase.bundle.js 通过 ?v= 版本号加载', Boolean(bundleTag));
  check('config 与 bundle 版本号一致', Boolean(configTag && bundleTag) && configTag[1] === bundleTag[1]);
  check('config 在 bundle 之前加载', html.indexOf('config.js?') < html.indexOf('cloudbase.bundle.js?'));

  const config = await get(`/config.js?v=${configTag ? configTag[1] : '5.5.0'}`);
  check('config.js 可访问', config.status === 200 && config.text.includes('window.APP_CONFIG'));
  check('config.js 包含 API 地址', /apiUrl:\s*'https:\/\/[^']+'/.test(config.text));
  check('config.js 包含 CloudBase 环境与区域',
    /env:\s*'[^']+'/.test(config.text) && /region:\s*'[^']+'/.test(config.text));
  check('config.js 包含 publishableKey', /publishableKey:\s*'[^']+'/.test(config.text));

  const bundle = await get(`/cloudbase.bundle.js?v=${bundleTag ? bundleTag[1] : '5.5.0'}`);
  check('CloudBase SDK bundle 可访问', bundle.status === 200 && bundle.text.length > 100000);

  check('首页不再内联环境 ID / API_URL',
    !html.includes('lizhang-cheshi') && !html.includes('tcloudbase.com'));

  const localRefs = [...html.matchAll(/(?:src|href)="([^"]+)"/g)]
    .map((match) => match[1])
    .filter((ref) => !/^(https?:)?\/\//.test(ref) && !ref.startsWith('data:') && !ref.startsWith('#'));
  let missing = 0;
  for (const ref of localRefs) {
    const res = await get('/' + ref.replace(/^\.?\//, '').split('?')[0]);
    if (res.status !== 200) {
      missing += 1;
      console.error(`  missing: ${ref.split('?')[0]}`);
    }
  }
  check('首页本地资源引用全部可访问', missing === 0, `缺失 ${missing} 个`);

  console.log(failures === 0 ? '\nSTATIC SMOKE PASS' : `\nSTATIC SMOKE FAIL (${failures})`);
}

main()
  .catch((error) => {
    failures += 1;
    console.error('STATIC SMOKE ERROR:', error.message);
  })
  .finally(() => {
    server.close();
    process.exitCode = failures === 0 ? 0 : 1;
  });
