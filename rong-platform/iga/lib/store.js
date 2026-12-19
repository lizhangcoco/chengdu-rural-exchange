import SNAPSHOT from '../data/snapshot.js';

const VERSION_KEY = 'state/version.json';
const SNAPSHOT_KEY = 'state/snapshot.json';
const DEMANDS_KEY = 'state/demands.json';

let blobApi;
let blobResolved = false;

/** 延迟加载 Blob SDK：本地未 link 时自动降级为进程内存 + /tmp 落盘 */
async function getBlob() {
  if (blobResolved) return blobApi;
  blobResolved = true;
  try {
    const mod = await import('@iga-pages/blob');
    blobApi = mod.blob || null;
  } catch (err) {
    console.warn('[store] Blob SDK 不可用，使用本地降级存储:', err.message);
    blobApi = null;
  }
  return blobApi;
}

async function localFile() {
  try {
    const fs = await import('node:fs/promises');
    const dir = process.env.IGA_LOCAL_STATE_DIR || '/tmp/rong-iga-state';
    await fs.mkdir(dir, { recursive: true });
    return { fs, file: `${dir}/state.json` };
  } catch {
    return null;
  }
}

let state = null;
let loadedAt = 0;

const baseState = () => ({
  projects: SNAPSHOT.projects,
  deals: SNAPSHOT.deals,
  demands: SNAPSHOT.demands,
  policies: SNAPSHOT.policies,
  services: SNAPSHOT.services,
  streets: SNAPSHOT.streets,
  meta: { ...SNAPSHOT.meta },
  runs: SNAPSHOT.runs
});

/** 冷启动加载：内置快照 → 云端覆盖（同步结果 / 用户提交需求） */
export async function loadState({ force = false } = {}) {
  if (state && !force && Date.now() - loadedAt < 5 * 60_000) return state;
  const next = baseState();
  const bakedAt = Date.parse(SNAPSHOT.generatedAt || 0) || 0;

  try {
    const blob = await getBlob();
    if (blob) {
      const ver = await blob.get(VERSION_KEY, { format: 'json', abortSignal: AbortSignal.timeout(4000) });
      if (ver && Date.parse(ver.at || 0) > bakedAt) {
        const full = await blob.get(SNAPSHOT_KEY, { format: 'json', abortSignal: AbortSignal.timeout(10_000) });
        if (full?.projects?.length) Object.assign(next, full);
      }
      const demands = await blob.get(DEMANDS_KEY, { format: 'json', abortSignal: AbortSignal.timeout(4000) });
      if (Array.isArray(demands)) next.demands = demands;
    } else {
      const lf = await localFile();
      if (lf) {
        const raw = await lf.fs.readFile(lf.file, 'utf8').catch(() => null);
        if (raw) {
          const saved = JSON.parse(raw);
          if (saved.projects?.length) Object.assign(next, saved);
        }
      }
    }
  } catch (err) {
    if (/IGA Pages server runtime/i.test(err?.message || '')) blobApi = null;
    console.warn('[store] 读取云端状态失败，使用内置快照:', err?.message);
  }

  state = next;
  loadedAt = Date.now();
  return state;
}

export function getState() {
  return state || baseState();
}

export function resetCache() {
  loadedAt = 0;
}

/** 同步结果整体落盘：先写快照，最后写版本号，保证读方看到一致数据 */
export async function persistSnapshot(s) {
  const payload = {
    projects: s.projects,
    deals: s.deals,
    meta: s.meta,
    runs: s.runs,
    policies: s.policies,
    services: s.services,
    streets: s.streets
  };
  const blob = await getBlob();
  if (blob) {
    try {
      await blob.setJSON(SNAPSHOT_KEY, payload, { abortSignal: AbortSignal.timeout(20_000) });
      await blob.setJSON(VERSION_KEY, { at: new Date().toISOString() }, { abortSignal: AbortSignal.timeout(6000) });
      return 'blob';
    } catch (err) {
      console.warn('[store] 快照写入 Blob 失败，降级本地存储:', err.message);
      if (/IGA Pages server runtime/i.test(err.message || '')) blobApi = null;
    }
  }
  const lf = await localFile();
  if (lf) {
    await lf.fs.writeFile(lf.file, JSON.stringify({ ...payload, at: new Date().toISOString() }));
    return 'local';
  }
  return 'memory';
}

export async function persistDemands(list) {
  const blob = await getBlob();
  if (blob) {
    try {
      await blob.setJSON(DEMANDS_KEY, list, { abortSignal: AbortSignal.timeout(10_000) });
      return 'blob';
    } catch (err) {
      console.warn('[store] 需求写入 Blob 失败，降级本地存储:', err.message);
      if (/IGA Pages server runtime/i.test(err.message || '')) blobApi = null;
    }
  }
  const lf = await localFile();
  if (lf) {
    const s = getState();
    await lf.fs.writeFile(lf.file, JSON.stringify({
      projects: s.projects, deals: s.deals, meta: s.meta, runs: s.runs,
      policies: s.policies, services: s.services, streets: s.streets,
      demands: list, at: new Date().toISOString()
    }));
    return 'local';
  }
  return 'memory';
}

export function applyDemands(list) {
  if (state) state.demands = list;
}

export { SNAPSHOT };
