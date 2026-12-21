/* 综合受理 / 待办中心：跨模块汇总前台填报，统一状态流转、说明与操作日志 */
import db from './db.js';
import { audit, clean, cleanMultiline, DomainError, nowIso } from './domain.js';
import {
  STATUSES as PANO_REQ_STATUS, listRequests as listPanoReq, updateRequest as updatePanoReq
} from './panorama-request.js';
import {
  listSubmissions as listPanoSubs, approveSubmission, rejectSubmission
} from './panorama.js';
import { updateLead, addFollow, LEAD_STAGES } from './lead.js';
import { progressTicket, TICKET_STATUS } from './assist.js';
import { adminSignupStatus, SIGNUP_STATUS } from './roadshow.js';
import { adminStatus as assetStatus } from './asset.js';

const TICKET_OPEN = ['待受理', '已派单'];

/* 状态 → 四段（待处理 / 处理中 / 已完成 / 已关闭） */
const GROUPS = {
  待审核: 'pending', 待处理: 'pending', 待受理: 'pending', 草稿: 'pending', 新线索: 'pending',
  已联系: 'processing', 已排期: 'processing', 已派单: 'processing', 处理中: 'processing', 洽谈中: 'processing',
  已发布: 'done', 已完成: 'done', 已通过: 'done', 已签约: 'done',
  已下架: 'closed', 已关闭: 'closed', 已取消: 'closed', 已拒绝: 'closed', 已放弃: 'closed'
};

export const GROUP_NAMES = { pending: '待处理', processing: '处理中', done: '已完成', closed: '已关闭' };

/** 手机号脱敏：手机 138****1234，座机 028-****1234 */
export function maskPhone(v) {
  const s = String(v || '').trim();
  if (!s) return '';
  const digits = s.replace(/\D/g, '');
  if (digits.length === 11) return `${digits.slice(0, 3)}****${digits.slice(-4)}`;
  if (digits.length >= 8) return `${s.replace(/\d/g, '').slice(0, 4)}****${digits.slice(-4)}`;
  return s;
}

const dayStartIso = (backDays = 0) => {
  const bj = Date.now() + 8 * 3600_000;
  const day = Math.floor(bj / 86400_000) - backDays;
  return new Date(day * 86400_000 - 8 * 3600_000).toISOString();
};

const rangeStart = (range) => (range === 'today' ? dayStartIso(0)
  : range === '7d' ? dayStartIso(6)
    : range === '30d' ? dayStartIso(29) : '');

const recent = (rows, range) => {
  const since = rangeStart(range);
  return since ? rows.filter((r) => String(r.createdAt || '') >= since) : rows;
};

/* ---------------- 各模块：列表、待处理计数、状态流转 ---------------- */

export const MODULES = {
  asset: {
    name: '资产上报',
    tab: 'assets',
    statuses: ['待审核', '已发布', '已下架'],
    pendingStatuses: ['待审核'],
    list() {
      return db.prepare(`SELECT code, name, type, contact, phone, source, status, note, admin_note, reviewer, created_at
        FROM assets WHERE source = '公开上报' ORDER BY created_at DESC LIMIT 120`).all().map((r) => ({
        key: r.code,
        title: `${r.name}（${r.type}）`,
        submitter: r.contact || '公众上报',
        phone: r.phone,
        source: r.source || '资产上报',
        createdAt: r.created_at,
        status: r.status,
        handler: r.reviewer || '',
        note: r.admin_note || r.note || '',
        href: `/#/asset/${r.code}`
      }));
    },
    pendingCount() {
      return db.prepare("SELECT COUNT(*) c FROM assets WHERE status = '待审核'").get().c || 0;
    },
    todayCount() {
      return db.prepare("SELECT COUNT(*) c FROM assets WHERE source = '公开上报' AND created_at >= ?")
        .get(dayStartIso(0)).c || 0;
    },
    update(key, { status, note }, actor) {
      return assetStatus(key, status, actor, note);
    }
  },

  inquiry: {
    name: '咨询对接',
    tab: 'inquiries',
    statuses: ['待处理', '已联系', '已完成', '已关闭'],
    pendingStatuses: ['待处理'],
    list() {
      return db.prepare(`SELECT code, project_name, name, phone, source, status, message, admin_note, handler, created_at
        FROM inquiries ORDER BY created_at DESC LIMIT 120`).all().map((r) => ({
        key: r.code,
        title: r.project_name ? `对接：${r.project_name}` : '在线对接 / 咨询',
        submitter: r.name,
        phone: r.phone,
        source: r.source || '项目详情',
        createdAt: r.created_at,
        status: r.status,
        handler: r.handler || '',
        note: r.admin_note || r.message || ''
      }));
    },
    pendingCount() {
      return db.prepare("SELECT COUNT(*) c FROM inquiries WHERE status = '待处理'").get().c || 0;
    },
    todayCount() {
      return db.prepare('SELECT COUNT(*) c FROM inquiries WHERE created_at >= ?').get(dayStartIso(0)).c || 0;
    },
    update(key, { status, note }, actor) {
      const row = db.prepare('SELECT * FROM inquiries WHERE code = ?').get(String(key || ''));
      if (!row) throw new DomainError('咨询记录不存在', 404);
      const text = cleanMultiline(note, 500);
      db.prepare('UPDATE inquiries SET status = ?, admin_note = ?, handler = ?, updated_at = ? WHERE code = ?')
        .run(status, text, actor, nowIso(), row.code);
      audit('inquiry', row.code, '状态变更', actor, `${row.status} → ${status}${text ? `；${text}` : ''}`);
      return { ok: true, message: `已更新为「${status}」` };
    }
  },

  demand: {
    name: '需求发布',
    tab: 'demands',
    statuses: ['草稿', '已发布', '已下架'],
    pendingStatuses: ['草稿'],
    list() {
      return db.prepare(`SELECT id, title, contact, phone, source, status, detail, updated_by, created_at
        FROM demands WHERE source = '用户提交' ORDER BY created_at DESC LIMIT 120`).all().map((r) => ({
        key: String(r.id),
        title: `需求：${r.title}`,
        submitter: r.contact || '用户提交',
        phone: r.phone,
        source: r.source || '用户提交',
        createdAt: r.created_at,
        status: r.status,
        handler: r.updated_by || '',
        note: r.detail || ''
      }));
    },
    pendingCount() {
      return db.prepare("SELECT COUNT(*) c FROM demands WHERE status = '草稿'").get().c || 0;
    },
    todayCount() {
      return db.prepare("SELECT COUNT(*) c FROM demands WHERE source = '用户提交' AND created_at >= ?")
        .get(dayStartIso(0)).c || 0;
    },
    update(key, { status, note }, actor) {
      const id = Number(key);
      const row = db.prepare('SELECT * FROM demands WHERE id = ?').get(id);
      if (!row) throw new DomainError('需求条目不存在', 404);
      const text = cleanMultiline(note, 500);
      db.prepare('UPDATE demands SET status = ?, handler = ?, updated_by = ?, updated_at = ? WHERE id = ?')
        .run(status, actor, actor, nowIso(), id);
      db.prepare('INSERT INTO demand_logs(demand_id, action, actor, detail, created_at) VALUES(?,?,?,?,?)')
        .run(id, status === '已发布' ? '发布' : status === '已下架' ? '下架' : '退回草稿', actor,
          `状态 ${row.status} → ${status}${text ? `；${text}` : ''}`, nowIso());
      audit('demand', id, '审核', actor, `${row.title}：${row.status} → ${status}${text ? `；${text}` : ''}`);
      return { ok: true, message: `已更新为「${status}」` };
    }
  },

  panoRequest: {
    name: '全景拍摄',
    tab: 'panoReq',
    statuses: PANO_REQ_STATUS,
    pendingStatuses: ['待受理'],
    list() {
      return listPanoReq().items.map((r) => ({
        key: r.code,
        title: `拍摄需求：${r.projectName}`,
        submitter: r.contact,
        phone: r.phone,
        source: r.source || '全景看地',
        createdAt: r.createdAt,
        status: r.status,
        handler: r.reviewer || '',
        note: r.adminNote || r.scene || ''
      }));
    },
    pendingCount() {
      return listPanoReq().items.filter((r) => r.status === '待受理').length;
    },
    todayCount() {
      return listPanoReq().items.filter((r) => String(r.createdAt || '') >= dayStartIso(0)).length;
    },
    update(key, { status, note }, actor) {
      return updatePanoReq(key, { status, note, actor });
    }
  },

  panorama: {
    name: '全景素材',
    tab: 'panorama',
    statuses: ['待审核', '已通过', '已驳回'],
    pendingStatuses: ['待审核'],
    list() {
      return listPanoSubs().filter((r) => r.status !== 'deleted').map((r) => ({
        key: r.code,
        title: `全景素材：${r.projectName}${r.scene ? `（${r.scene}）` : ''}`,
        submitter: r.uploader || '公众上传',
        phone: '',
        source: r.source === 'public' ? '公众上传' : '后台上传',
        createdAt: r.createdAt,
        status: r.status === 'approved' ? '已通过' : r.status === 'rejected' ? '已驳回' : '待审核',
        handler: r.reviewer || '',
        note: r.note || ''
      }));
    },
    pendingCount() {
      return listPanoSubs('pending').length;
    },
    todayCount() {
      return listPanoSubs().filter((r) => r.status !== 'deleted' && String(r.createdAt || '') >= dayStartIso(0)).length;
    },
    update(key, { status, note }, actor) {
      const passed = status === '已通过';
      const r = passed
        ? approveSubmission(key, { note, actor })
        : status === '已驳回'
          ? rejectSubmission(key, { note, actor })
          : null;
      if (!r) throw new DomainError('全景素材仅支持通过或驳回');
      audit('panorama', key, passed ? '通过' : '驳回', actor, `综合受理：审阅素材${note ? `；${clean(note, 120)}` : ''}`);
      return { ok: true, message: passed ? '已通过审核' : '已驳回', ...r };
    }
  },

  signup: {
    name: '路演报名',
    tab: 'roadshows',
    statuses: SIGNUP_STATUS,
    pendingStatuses: ['待审核'],
    list() {
      return db.prepare(`SELECT s.code, s.name, s.org, s.phone, s.status, s.remark, s.admin_note, s.reviewer,
          s.created_at, r.title roadshow, r.id roadshow_id
        FROM roadshow_signups s LEFT JOIN roadshows r ON r.id = s.roadshow_id
        ORDER BY s.created_at DESC LIMIT 120`).all().map((r) => ({
        key: r.code,
        title: `报名：${r.roadshow || '路演活动'}${r.org ? ` · ${r.org}` : ''}`,
        submitter: r.name,
        phone: r.phone,
        source: '路演报名',
        createdAt: r.created_at,
        status: r.status,
        handler: r.reviewer || '',
        note: r.admin_note || r.remark || ''
      }));
    },
    pendingCount() {
      return db.prepare("SELECT COUNT(*) c FROM roadshow_signups WHERE status = '待审核'").get().c || 0;
    },
    todayCount() {
      return db.prepare('SELECT COUNT(*) c FROM roadshow_signups WHERE created_at >= ?').get(dayStartIso(0)).c || 0;
    },
    update(key, { status, note }, actor) {
      const r = adminSignupStatus(key, status, actor, note);
      return r;
    }
  },

  lead: {
    name: '线索',
    tab: 'leads',
    statuses: LEAD_STAGES,
    pendingStatuses: ['新线索'],
    list() {
      return db.prepare(`SELECT id, code, name, phone, source, source_name, stage, owner, note, created_at
        FROM leads ORDER BY created_at DESC LIMIT 120`).all().map((r) => ({
        key: String(r.id),
        title: `线索：${r.name}${r.source_name ? ` · ${r.source_name}` : ''}`,
        submitter: r.name,
        phone: r.phone,
        source: r.source || '在线对接',
        createdAt: r.created_at,
        status: r.stage,
        handler: r.owner || '',
        note: r.note || ''
      }));
    },
    pendingCount() {
      return db.prepare("SELECT COUNT(*) c FROM leads WHERE stage = '新线索'").get().c || 0;
    },
    todayCount() {
      return db.prepare('SELECT COUNT(*) c FROM leads WHERE created_at >= ?').get(dayStartIso(0)).c || 0;
    },
    update(key, { status, note }, actor) {
      const body = { stage: status };
      if (cleanMultiline(note, 500)) {
        const r = addFollow(key, { ...body, detail: cleanMultiline(note, 500) }, actor);
        return { ok: true, message: `已更新为「${status}」`, lead: r.id };
      }
      const r = updateLead(key, body, actor);
      return { ok: true, message: `已更新为「${status}」`, lead: r.id };
    }
  },

  ticket: {
    name: '服务工单',
    tab: 'tickets',
    statuses: TICKET_STATUS,
    pendingStatuses: TICKET_OPEN,
    filter: "t.type <> '金融'",
    list() {
      return db.prepare(`SELECT t.code, t.type, t.title, t.applicant, t.phone, t.status, t.assignee, t.created_at
        FROM tickets t WHERE t.type <> '金融' ORDER BY t.created_at DESC LIMIT 120`).all().map((r) => ({
        key: r.code,
        title: `${r.type}工单：${r.title}`,
        submitter: r.applicant,
        phone: r.phone,
        source: '服务代办',
        createdAt: r.created_at,
        status: r.status,
        handler: r.assignee || '',
        note: ''
      }));
    },
    pendingCount() {
      return db.prepare("SELECT COUNT(*) c FROM tickets WHERE type <> '金融' AND status IN ('待受理','已派单')").get().c || 0;
    },
    todayCount() {
      return db.prepare("SELECT COUNT(*) c FROM tickets WHERE type <> '金融' AND created_at >= ?").get(dayStartIso(0)).c || 0;
    },
    update(key, { status, note }, actor) {
      progressTicket(key, { status, note }, actor);
      return { ok: true, message: `已更新为「${status}」` };
    }
  },

  finance: {
    name: '融资需求',
    tab: 'tickets',
    statuses: TICKET_STATUS,
    pendingStatuses: TICKET_OPEN,
    list() {
      return db.prepare(`SELECT t.code, t.title, t.applicant, t.phone, t.status, t.assignee, t.created_at
        FROM tickets t WHERE t.type = '金融' ORDER BY t.created_at DESC LIMIT 120`).all().map((r) => ({
        key: r.code,
        title: `融资需求：${r.title}`,
        submitter: r.applicant,
        phone: r.phone,
        source: '轻量金融',
        createdAt: r.created_at,
        status: r.status,
        handler: r.assignee || '',
        note: ''
      }));
    },
    pendingCount() {
      return db.prepare("SELECT COUNT(*) c FROM tickets WHERE type = '金融' AND status IN ('待受理','已派单')").get().c || 0;
    },
    todayCount() {
      return db.prepare("SELECT COUNT(*) c FROM tickets WHERE type = '金融' AND created_at >= ?").get(dayStartIso(0)).c || 0;
    },
    update(key, { status, note }, actor) {
      progressTicket(key, { status, note }, actor);
      return { ok: true, message: `已更新为「${status}」` };
    }
  }
};

export const MODULE_KEYS = Object.keys(MODULES);

/* ---------------- 汇总（卡片 + 跨模块列表） ---------------- */

export function queueSummary(query = {}) {
  const typeFilter = String(query.type || '').trim();
  const groupFilter = String(query.group || '').trim();
  const range = ['today', '7d', '30d'].includes(query.range) ? query.range : 'all';
  const kw = clean(query.q, 40);
  const limit = Math.min(60, Math.max(5, Number(query.limit) || 20));

  const modulesForType = typeFilter && MODULES[typeFilter] ? [typeFilter] : MODULE_KEYS;

  /* 卡片：与各标签页同一 SQL 口径 */
  const cards = [
    { key: 'asset', label: '资产待审核', n: MODULES.asset.pendingCount(), tab: 'assets' },
    { key: 'signup', label: '路演报名待审核', n: MODULES.signup.pendingCount(), tab: 'roadshows' },
    { key: 'lead', label: '线索待跟进', n: MODULES.lead.pendingCount(), tab: 'leads' },
    { key: 'ticket', label: '工单待处理', n: MODULES.ticket.pendingCount(), tab: 'tickets' },
    { key: 'finance', label: '融资待处理', n: MODULES.finance.pendingCount(), tab: 'tickets' },
    { key: 'panoRequest', label: '全景拍摄待受理', n: MODULES.panoRequest.pendingCount(), tab: 'panoReq' },
    { key: 'panorama', label: '全景素材待审核', n: MODULES.panorama.pendingCount(), tab: 'panorama' },
    { key: 'demand', label: '需求待审核', n: MODULES.demand.pendingCount(), tab: 'demands' },
    { key: 'inquiry', label: '咨询待处理', n: MODULES.inquiry.pendingCount(), tab: 'inquiries' },
    { key: 'scene', label: '场景待发布', n: db.prepare("SELECT COUNT(*) c FROM scenes WHERE status = '草稿'").get().c || 0, tab: 'scenes' }
  ];
  const pendingTotal = cards.reduce((a, c) => a + c.n, 0);

  /* 今日新增：仅统计前台提交的原始记录（线索由咨询/报名派生，不重复计入） */
  const todayByType = {};
  let todayTotal = 0;
  for (const key of MODULE_KEYS) {
    if (key === 'lead') { todayByType[key] = 0; continue; }
    const n = MODULES[key].todayCount();
    todayByType[key] = n;
    todayTotal += n;
  }

  /* 跨模块列表：合并 → 过滤 → 排序 → 截断 */
  let items = [];
  for (const key of modulesForType) {
    for (const it of MODULES[key].list()) {
      items.push({
        module: key,
        type: MODULES[key].name,
        tab: MODULES[key].tab,
        ...it,
        phone: maskPhone(it.phone),
        group: GROUPS[it.status] || 'pending'
      });
    }
  }
  items = recent(items, range);
  if (groupFilter && GROUP_NAMES[groupFilter]) items = items.filter((i) => i.group === groupFilter);
  if (kw) {
    const text = kw.toLowerCase();
    items = items.filter((i) => `${i.title}${i.submitter}${i.phone}${i.source}${i.note}${i.status}`
      .toLowerCase().includes(text));
  }
  items.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));

  return {
    ok: true,
    generatedAt: nowIso(),
    today: { total: todayTotal, byType: todayByType },
    pending: { total: pendingTotal, byType: Object.fromEntries(cards.map((c) => [c.key, c.n])) },
    cards,
    total: items.length,
    items: items.slice(0, limit),
    types: MODULE_KEYS.map((k) => ({ key: k, name: MODULES[k].name })),
    groups: Object.entries(GROUP_NAMES).map(([key, name]) => ({ key, name })),
    statuses: Object.fromEntries(MODULE_KEYS.map((k) => [k, MODULES[k].statuses]))
  };
}

/** 统一更新：状态 + 处理说明，全部写操作日志 */
export function queueUpdate(moduleKey, key, body = {}, actor = '平台管理员') {
  const mod = MODULES[String(moduleKey || '')];
  if (!mod) throw new DomainError('受理类型不存在', 404);
  const status = clean(body.status, 10) || '';
  if (status && !mod.statuses.includes(status)) {
    throw new DomainError(`状态不合法（${mod.statuses.join('/')}）`);
  }
  const note = cleanMultiline(body.note, 500);
  const item = mod.list().find((x) => String(x.key) === String(key || ''));
  const next = status || item?.status;
  if (!next) throw new DomainError('缺少状态');
  if (!status && !note) throw new DomainError('请选择状态或填写处理说明');
  const r = mod.update(key, { status: next, note }, actor);
  return { ok: true, module: moduleKey, key: String(key), status: next, ...r };
}
