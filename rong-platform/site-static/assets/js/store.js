/* 浏览器版数据仓库（由 scripts/build-static-site.mjs 生成） */
import SNAPSHOT from '../data/snapshot.js';

const LS_KEY = 'rong-demands-local';
let state = null;

function readLocal() {
  try {
    return JSON.parse(localStorage.getItem(LS_KEY) || '[]');
  } catch {
    return [];
  }
}

export function loadState() {
  if (state) return state;
  state = {
    projects: SNAPSHOT.projects,
    deals: SNAPSHOT.deals,
    demands: [...readLocal(), ...SNAPSHOT.demands],
    policies: SNAPSHOT.policies,
    services: SNAPSHOT.services,
    streets: SNAPSHOT.streets,
    meta: { ...SNAPSHOT.meta },
    runs: SNAPSHOT.runs
  };
  return state;
}

export function getState() {
  return state || loadState();
}

export function applyDemands(list) {
  getState().demands = list;
}

/** 静态包无后端：用户提交的需求存浏览器本地，便于同机演示 */
export function persistDemands(list) {
  try {
    localStorage.setItem(LS_KEY, JSON.stringify(list.filter((d) => d.source === '用户提交')));
  } catch {
    /* 隐私模式下忽略 */
  }
}

export { SNAPSHOT };
