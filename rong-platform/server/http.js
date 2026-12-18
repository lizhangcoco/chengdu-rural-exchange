import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import tls from 'node:tls';
import { URL } from 'node:url';

const PROXY = process.env.HTTPS_PROXY || process.env.https_proxy || process.env.HTTP_PROXY || process.env.http_proxy || '';
const PROXY_URL = PROXY ? new URL(PROXY) : null;

/** 支持 HTTP CONNECT 隧道（部署环境常需经代理访问外网，直连环境自动跳过） */
class TunnelAgent extends https.Agent {
  createConnection(options, cb) {
    const connectReq = http.request({
      host: PROXY_URL.hostname,
      port: PROXY_URL.port || 80,
      method: 'CONNECT',
      path: `${options.host}:${options.port || 443}`,
      headers: { Host: `${options.host}:${options.port || 443}` },
      timeout: 15000
    });
    connectReq.once('connect', (res, socket) => {
      if (res.statusCode !== 200) {
        socket.destroy();
        cb(new Error(`代理 CONNECT 失败: ${res.statusCode}`));
        return;
      }
      const tlsSocket = tls.connect({ socket, servername: options.servername || options.host }, () => cb(null, tlsSocket));
      tlsSocket.once('error', (err) => cb(err));
    });
    connectReq.once('error', (err) => cb(err));
    connectReq.once('timeout', () => {
      connectReq.destroy(new Error('代理连接超时'));
    });
    connectReq.end();
  }
}

/** 直连代理（http 目标） */
function proxyHttpRequest(url, opts) {
  return new Promise((resolve, reject) => {
    const target = new URL(url);
    const req = http.request({
      host: PROXY_URL.hostname,
      port: PROXY_URL.port || 80,
      method: opts.method || 'GET',
      path: target.href,
      headers: { ...(opts.headers || {}), Host: target.host },
      timeout: opts.timeout || 25000
    }, (res) => resolve(res));
    req.on('error', reject);
    req.on('timeout', () => req.destroy(new Error('请求超时')));
    if (opts.body) req.write(opts.body);
    req.end();
  });
}

function httpsRequest(url, opts) {
  return new Promise((resolve, reject) => {
    const req = https.request(url, {
      method: opts.method || 'GET',
      headers: opts.headers || {},
      timeout: opts.timeout || 25000,
      agent: PROXY_URL ? tunnelAgent : undefined
    }, (res) => resolve(res));
    req.on('error', reject);
    req.on('timeout', () => req.destroy(new Error('请求超时')));
    if (opts.body) req.write(opts.body);
    req.end();
  });
}

const tunnelAgent = PROXY_URL ? new TunnelAgent({ keepAlive: true, maxSockets: 8 }) : null;

export function rawRequest(url, opts = {}) {
  const isHttps = url.startsWith('https:');
  if (PROXY_URL && !isHttps) return proxyHttpRequest(url, opts);
  return httpsRequest(url, opts);
}

export async function requestBuffer(url, opts = {}) {
  const res = await rawRequest(url, opts);
  const chunks = [];
  let size = 0;
  for await (const chunk of res) {
    size += chunk.length;
    if (opts.maxBytes && size > opts.maxBytes) {
      res.destroy();
      throw new Error(`响应超限（>${opts.maxBytes} 字节）`);
    }
    chunks.push(chunk);
  }
  return { status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) };
}

export async function requestJson(url, opts = {}) {
  const { status, body } = await requestBuffer(url, opts);
  const text = body.toString('utf8');
  if (status && status >= 400) throw new Error(`HTTP ${status}: ${text.slice(0, 120)}`);
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`返回内容非 JSON（前 120 字）：${text.slice(0, 120)}`);
  }
}

export const hasProxy = Boolean(PROXY_URL);
export { net };
