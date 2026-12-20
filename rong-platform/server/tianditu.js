/**
 * 天地图服务端封装：WMTS 瓦片代理 + 地理编码（tk 只从服务器 .env 读取，不下发前端、不写日志）
 * 说明：天地图对非浏览器 UA 返回 301012，因此回源统一带浏览器 UA；
 *      如需经出口代理访问，可在 .env 配置 TIANDITU_PROXY=http://host:port（仅调试环境使用）。
 */
import fs from 'node:fs';
import path from 'node:path';
import https from 'node:https';
import net from 'node:net';
import tls from 'node:tls';
import config from './config.js';

export const ALLOWED_LAYERS = new Set(['img_w', 'cia_w', 'vec_w', 'cva_w']);

const LAYER_TYPE = {
  img_w: 'image/jpeg',
  cia_w: 'image/png',
  vec_w: 'image/png',
  cva_w: 'image/png'
};

const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

const TILE_CACHE = path.join(path.dirname(config.dbFile), 'cache', 'tdt');
const TILE_TTL_MS = 30 * 24 * 3600 * 1000;

function tk() {
  return (config.tianditu?.tk || '').trim();
}

/** 出口代理（仅当配置 TIANDITU_PROXY 时启用，生产默认直连） */
function proxyAgent() {
  const proxy = (config.tianditu?.proxy || '').trim();
  if (!proxy) return undefined;
  const u = new URL(proxy);
  class ProxyAgent extends https.Agent {
    createConnection(options, cb) {
      const socket = net.connect(Number(u.port) || 80, u.hostname);
      socket.once('connect', () => {
        socket.write(`CONNECT ${options.host}:${options.port} HTTP/1.1\r\nHost: ${options.host}:${options.port}\r\n\r\n`);
        let head = '';
        const onData = (d) => {
          head += d.toString('latin1');
          if (!head.includes('\r\n\r\n')) return;
          socket.removeListener('data', onData);
          if (!/^HTTP\/1\.[01] 200/.test(head)) return cb(new Error('代理连接失败'));
          const secure = tls.connect({ socket, servername: options.host }, () => cb(null, secure));
          secure.on('error', cb);
        };
        socket.on('data', onData);
      });
      socket.on('error', cb);
    }
  }
  return new ProxyAgent({ keepAlive: false });
}

const AGENT = proxyAgent();

function request(url, headers, timeoutMs) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers, agent: AGENT, timeout: timeoutMs }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
      res.on('error', reject);
    });
    req.on('timeout', () => req.destroy(new Error('上游超时')));
    req.on('error', reject);
  });
}

function tileCachePath(layer, z, x, y) {
  return path.join(TILE_CACHE, layer, String(z), `${x}_${y}.tile`);
}

/** 读取或回源一张瓦片；返回 { buffer, type, cached } */
export async function getTile(layer, z, x, y) {
  const file = tileCachePath(layer, z, x, y);
  if (fs.existsSync(file)) {
    const st = fs.statSync(file);
    if (Date.now() - st.mtimeMs < TILE_TTL_MS) {
      return { buffer: fs.readFileSync(file), type: LAYER_TYPE[layer], cached: true };
    }
  }
  const key = tk();
  if (!key) {
    const err = new Error('未配置天地图密钥');
    err.code = 'NO_TK';
    throw err;
  }
  const sub = (Number(z) + Number(x) + Number(y)) % 8;
  /* 天地图瓦片服务：DataServer（等价 WMTS 行列号，WMTS 端点对本密钥返回空影像占位图） */
  const url =
    `https://t${sub}.tianditu.gov.cn/DataServer?T=${layer}` +
    `&x=${x}&y=${y}&l=${z}&tk=${encodeURIComponent(key)}`;
  const res = await request(url, { 'User-Agent': BROWSER_UA, Referer: 'https://www.tianditu.gov.cn/' }, 9000);
  if (res.status !== 200 || !res.body.length) {
    const err = new Error(`瓦片回源失败 ${res.status}`);
    err.code = res.status === 403 ? 'DENIED' : 'UPSTREAM';
    throw err;
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, res.body);
  return { buffer: res.body, type: LAYER_TYPE[layer], cached: false };
}

/** 瓦片代理路由：/api/tianditu/:layer/:z/:x/:y */
export async function handleTileRequest(res, segments) {
  const [layer, zs, xs, ys] = segments;
  const send = (status, body, headers = {}) => {
    res.writeHead(status, { 'X-Content-Type-Options': 'nosniff', ...headers });
    res.end(body);
  };
  if (!ALLOWED_LAYERS.has(layer)) return send(403, 'layer not allowed');
  const z = Number(zs);
  const x = Number(xs);
  const y = Number(ys);
  if (!Number.isInteger(z) || !Number.isInteger(x) || !Number.isInteger(y)) return send(400, 'bad tile');
  if (z < 3 || z > 18 || x < 0 || y < 0 || x >= 2 ** z || y >= 2 ** z) return send(400, 'bad tile');
  try {
    const { buffer, type, cached } = await getTile(layer, z, x, y);
    return send(200, buffer, {
      'Content-Type': type,
      'Content-Length': buffer.length,
      'Cache-Control': 'public, max-age=2592000',
      'X-Tile-Cache': cached ? 'HIT' : 'MISS'
    });
  } catch (e) {
    if (e.code === 'NO_TK') return send(503, 'tianditu key missing');
    if (e.code === 'DENIED') {
      console.warn(`[天地图] 瓦片被拒 ${layer}/${z}/${x}/${y}（检查密钥权限与域名白名单）`);
      return send(502, 'tianditu denied');
    }
    console.warn(`[天地图] 瓦片异常 ${layer}/${z}/${x}/${y} ${e.message}`);
    return send(502, 'tianditu upstream error');
  }
}

/** 地理编码：地址 → 坐标（服务端调用，返回 level/score 供精度判定） */
export async function geocode(keyword) {
  const key = tk();
  if (!key || !keyword) return null;
  const url = `https://api.tianditu.gov.cn/geocoder?ds=${encodeURIComponent(JSON.stringify({ keyWord: keyword }))}&tk=${encodeURIComponent(key)}`;
  const res = await request(url, { 'User-Agent': BROWSER_UA, Referer: 'https://www.tianditu.gov.cn/' }, 9000);
  if (res.status !== 200) return null;
  let data = null;
  try {
    data = JSON.parse(res.body.toString('utf8'));
  } catch {
    return null;
  }
  if (!data || data.status !== '0' || !data.location) return null;
  const lng = Number(data.location.lon);
  const lat = Number(data.location.lat);
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) return null;
  return { lng, lat, level: data.location.level || '', score: Number(data.location.score) || 0 };
}
