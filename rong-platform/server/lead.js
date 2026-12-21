/* 线索池 / 招商工作台：场景、项目、路演、在线对接统一沉淀，后台跟进与转办 */
import db from './db.js';
import {
  DomainError, clean, cleanMultiline, needPhone, nowIso, nextDailyCode, audit
} from './domain.js';

export const LEAD_STAGES = ['新线索', '已联系', '洽谈中', '已签约', '已放弃'];
export const LEAD_SOURCES = ['场景', '项目', '路演', '在线对接', '服务工单'];

function rowView(r) {
  return {
    id: r.id,
    code: r.code,
    name: r.name || '',
    phone: r.phone || '',
    org: r.org || '',
    source: r.source || '',
    sourceRef: r.source_ref || '',
    sourceName: r.source_name || '',
    assetCode: r.asset_code || '',
    projectId: r.project_id || '',
    sceneId: r.scene_id || '',
    roadshowId: r.roadshow_id || '',
    stage: r.stage || '新线索',
    owner: r.owner || '',
    nextAction: r.next_action || '',
    nextAt: r.next_at || '',
    note: r.note || '',
    createdAt: r.created_at,
    updatedAt: r.updated_at
  };
}

/**
 * 公开表单提交 → 生成线索（不对外暴露线索接口）
 * 同手机号 + 同来源 + 同关联对象 7 天内重复提交时复用原线索，避免刷单。
 */
export function createLead({
  name, phone, org = '', source = '在线对接', sourceRef = '', sourceName = '',
  assetCode = '', projectId = '', sceneId = '', roadshowId = '', note = '', stage = '新线索'
}, { actor = '公众提交' } = {}) {
  const nm = clean(name, 40);
  const ph = needPhone(phone);
  if (nm.length < 2) throw new DomainError('请填写联系人姓名（不少于 2 个字）');
  if (!LEAD_SOURCES.includes(source)) throw new DomainError('线索来源不合法');
  const ref = clean(sourceRef || sceneId || projectId || roadshowId || sourceName, 80);
  const since = new Date(Date.now() - 7 * 86400_000).toISOString();
  const dup = db.prepare(`SELECT * FROM leads WHERE phone = ? AND source = ? AND COALESCE(source_ref,'') = ?
    AND created_at >= ? ORDER BY id DESC LIMIT 1`).get(ph, source, ref, since);
  if (dup) return { code: dup.code, id: dup.id, duplicate: true, stage: dup.stage };

  const code = nextDailyCode('XS', 'leads', 'code', 4);
  const now = nowIso();
  db.prepare(`INSERT INTO leads(id,code,name,phone,org,source,source_ref,source_name,asset_code,
      project_id,scene_id,roadshow_id,stage,owner,next_action,next_at,note,created_at,updated_at)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
    code, code, nm, ph, clean(org, 80), source, ref, clean(sourceName, 120),
    clean(assetCode, 20), clean(projectId, 64), clean(sceneId, 40), clean(roadshowId, 40),
    stage, '待分配', '', '', cleanMultiline(note, 800), now, now
  );
  db.prepare('INSERT INTO lead_logs(lead_id, action, actor, detail, created_at) VALUES(?,?,?,?,?)')
    .run(code, '新建线索', actor, `来源：${source}${sourceName ? ` · ${clean(sourceName, 120)}` : ''}`, now);
  return { code, id: code, duplicate: false, stage };
}

export function listLeads(query = {}) {
  const w = [];
  const params = [];
  if (query.stage) { w.push('stage = ?'); params.push(query.stage); }
  if (query.source) { w.push('source = ?'); params.push(query.source); }
  if (query.owner) { w.push('owner = ?'); params.push(query.owner); }
  if (query.q) {
    const like = `%${clean(query.q, 40)}%`;
    w.push('(code LIKE ? OR name LIKE ? OR phone LIKE ? OR org LIKE ? OR source_name LIKE ? OR note LIKE ?)');
    params.push(like, like, like, like, like, like);
  }
  const where = w.length ? ` WHERE ${w.join(' AND ')}` : '';
  const rows = db.prepare(`SELECT * FROM leads${where} ORDER BY CASE stage WHEN '新线索' THEN 0 WHEN '已联系' THEN 1 WHEN '洽谈中' THEN 2 ELSE 3 END,
    COALESCE(updated_at, created_at) DESC LIMIT 500`).all(...params);
  const byStage = db.prepare('SELECT stage, COUNT(*) n FROM leads GROUP BY stage').all();
  const bySource = db.prepare('SELECT source, COUNT(*) n FROM leads GROUP BY source').all();
  const tickets = db.prepare('SELECT lead_id, COUNT(*) n FROM tickets WHERE lead_id IS NOT NULL AND lead_id <> ? GROUP BY lead_id').all('');
  const ticketMap = new Map(tickets.map((t) => [t.lead_id, t.n]));
  return {
    total: rows.length,
    items: rows.map((r) => ({ ...rowView(r), ticketCount: ticketMap.get(r.id) || 0 })),
    stats: {
      byStage: Object.fromEntries(byStage.map((r) => [r.stage, r.n])),
      bySource: Object.fromEntries(bySource.map((r) => [r.source, r.n])),
      all: db.prepare('SELECT COUNT(*) c FROM leads').get().c || 0
    },
    stages: LEAD_STAGES,
    sources: LEAD_SOURCES
  };
}

export function getLead(id) {
  const row = db.prepare('SELECT * FROM leads WHERE id = ? OR code = ?').get(String(id || ''), String(id || ''));
  if (!row) throw new DomainError('线索不存在', 404);
  const logs = db.prepare('SELECT * FROM lead_logs WHERE lead_id = ? ORDER BY id DESC LIMIT 100').all(row.id);
  const tickets = db.prepare('SELECT id, code, type, title, status, created_at FROM tickets WHERE lead_id = ? ORDER BY created_at DESC').all(row.id);
  const asset = row.asset_code ? db.prepare('SELECT code, name, type, status FROM assets WHERE code = ?').get(row.asset_code) : null;
  const project = row.project_id ? db.prepare('SELECT zcfxxid id, xmbh, xmname name, street, status FROM projects WHERE zcfxxid = ?').get(row.project_id) : null;
  const scene = row.scene_id ? db.prepare('SELECT id, code, name, status FROM scenes WHERE id = ?').get(row.scene_id) : null;
  const roadshow = row.roadshow_id ? db.prepare('SELECT id, code, title, status FROM roadshows WHERE id = ?').get(row.roadshow_id) : null;
  return { ...rowView(row), logs, tickets, asset, project, scene, roadshow };
}

export function updateLead(id, body = {}, actor = '平台管理员') {
  const row = db.prepare('SELECT * FROM leads WHERE id = ? OR code = ?').get(String(id || ''), String(id || ''));
  if (!row) throw new DomainError('线索不存在', 404);
  const sets = [];
  const params = [];
  const put = (col, val) => { if (val !== undefined) { sets.push(`${col} = ?`); params.push(val); } };
  if (body.stage !== undefined) {
    const stage = clean(body.stage, 10);
    if (!LEAD_STAGES.includes(stage)) throw new DomainError('阶段不合法');
    put('stage', stage);
  }
  if (body.owner !== undefined) put('owner', clean(body.owner, 40));
  if (body.nextAction !== undefined) put('next_action', clean(body.nextAction, 200));
  if (body.nextAt !== undefined) put('next_at', clean(body.nextAt, 30));
  if (body.note !== undefined) put('note', cleanMultiline(body.note, 800));
  if (!sets.length) throw new DomainError('没有需要保存的内容');
  put('updated_at', nowIso());
  db.prepare(`UPDATE leads SET ${sets.join(', ')} WHERE id = ?`).run(...params, row.id);

  const notes = [];
  if (body.stage !== undefined && body.stage !== row.stage) notes.push(`阶段 ${row.stage} → ${clean(body.stage, 10)}`);
  if (body.owner !== undefined && body.owner !== row.owner) notes.push(`责任人 ${row.owner || '待分配'} → ${clean(body.owner, 40)}`);
  if (body.nextAction !== undefined) notes.push(`下次动作：${clean(body.nextAction, 200)}`);
  audit('lead', row.id, '更新', actor, notes.join('；') || '更新线索信息');
  db.prepare('INSERT INTO lead_logs(lead_id, action, actor, detail, created_at) VALUES(?,?,?,?,?)')
    .run(row.id, body.stage !== undefined && body.stage !== row.stage ? '阶段变更' : '更新', actor, notes.join('；'), nowIso());
  return getLead(row.id);
}

/** 追加跟进记录（可同时推进阶段与下次动作） */
export function addFollow(id, body = {}, actor = '平台管理员') {
  const row = db.prepare('SELECT * FROM leads WHERE id = ? OR code = ?').get(String(id || ''), String(id || ''));
  if (!row) throw new DomainError('线索不存在', 404);
  const detail = cleanMultiline(body.detail, 500);
  if (!detail) throw new DomainError('请填写跟进内容');
  const stage = body.stage !== undefined ? clean(body.stage, 10) : row.stage;
  if (!LEAD_STAGES.includes(stage)) throw new DomainError('阶段不合法');
  const now = nowIso();
  db.prepare(`UPDATE leads SET stage = ?, owner = ?, next_action = ?, next_at = ?, updated_at = ? WHERE id = ?`).run(
    stage,
    body.owner !== undefined ? clean(body.owner, 40) : row.owner,
    body.nextAction !== undefined ? clean(body.nextAction, 200) : row.next_action,
    body.nextAt !== undefined ? clean(body.nextAt, 30) : row.next_at,
    now, row.id
  );
  db.prepare('INSERT INTO lead_logs(lead_id, action, actor, detail, created_at) VALUES(?,?,?,?,?)')
    .run(row.id, '跟进', actor, `${stage !== row.stage ? `[${row.stage} → ${stage}] ` : ''}${detail}`, now);
  audit('lead', row.id, '跟进', actor, detail);
  return getLead(row.id);
}

export function leadStats() {
  const byStage = db.prepare('SELECT stage, COUNT(*) n FROM leads GROUP BY stage').all();
  const bySource = db.prepare('SELECT source, COUNT(*) n FROM leads GROUP BY source').all();
  return {
    total: db.prepare('SELECT COUNT(*) c FROM leads').get().c || 0,
    byStage: Object.fromEntries(byStage.map((r) => [r.stage, r.n])),
    bySource: Object.fromEntries(bySource.map((r) => [r.source, r.n]))
  };
}
