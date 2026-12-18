const jsonCache = new Map();
const TTL = 60_000;

function qs(params = {}) {
  const s = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null || v === '') continue;
    s.set(k, v);
  }
  const str = s.toString();
  return str ? `?${str}` : '';
}

export async function get(path, params = {}, { fresh = false } = {}) {
  const url = `/api${path}${qs(params)}`;
  const hit = jsonCache.get(url);
  if (!fresh && hit && Date.now() - hit.at < TTL) return hit.data;
  const res = await fetch(url, { headers: { Accept: 'application/json' } });
  if (!res.ok) {
    let msg = `请求失败（${res.status}）`;
    try {
      const j = await res.json();
      if (j.error) msg = j.error;
    } catch { /* ignore */ }
    throw new Error(msg);
  }
  const data = await res.json();
  jsonCache.set(url, { at: Date.now(), data });
  return data;
}

export async function post(path, body, headers = {}) {
  const res = await fetch(`/api${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body || {})
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `提交失败（${res.status}）`);
  return data;
}

export function clearCache() {
  jsonCache.clear();
}
