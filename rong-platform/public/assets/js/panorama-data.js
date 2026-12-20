import { get } from './api.js';

let cache = null;

/** 全景配置为静态 JSON，便于后续按项目批量追加/替换实景图 */
export async function loadPanoramaData() {
  if (!cache) {
    cache = fetch('/assets/data/panoramas.json', { cache: 'no-cache' })
      .then((r) => {
        if (!r.ok) throw new Error(`全景配置加载失败（${r.status}）`);
        return r.json();
      })
      .catch((e) => {
        cache = null;
        throw e;
      });
  }
  return cache;
}

/** 用实时项目接口补全标题/位置/面积/状态/价格，配置只保留影像与热点 */
export async function loadPanoramaProjects() {
  const data = await loadPanoramaData();
  const items = await Promise.all(
    (data.items || []).map(async (it) => {
      try {
        const p = await get(`/projects/${encodeURIComponent(it.projectId)}`);
        return { ...it, project: p, id: p.zcfxxid, xmbh: p.xmbh };
      } catch {
        return null;
      }
    })
  );
  return { ...data, items: items.filter(Boolean) };
}

export function matchPanorama(data, project) {
  if (!data || !project) return null;
  const keys = [project.zcfxxid, project.xmbh].filter(Boolean);
  return (data.items || []).find((it) => keys.includes(it.projectId) || keys.includes(it.id) || keys.includes(it.xmbh)) || null;
}
