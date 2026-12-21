/* 路演活动：场次/类型/时间地点/议程/关联场景/报名审核/资料回放；报名生成线索 */
import db from './db.js';
import {
  DomainError, clean, cleanMultiline, needPhone, nowIso, nextDailyCode, audit, imageList
} from './domain.js';
import { createLead } from './lead.js';

export const ROADSHOW_TYPES = ['创客分享', '金融助力', '场景发布', '资源推介'];
export const ROADSHOW_STATUS = ['草稿', '报名中', '已结束', '已下架'];
export const SIGNUP_STATUS = ['待审核', '已通过', '已拒绝'];

const sceneIdsOf = (v) => {
  let arr = v;
  if (typeof v === 'string') {
    try { arr = JSON.parse(v); } catch { arr = v.split(/[,，\s]+/); }
  }
  if (!Array.isArray(arr)) return [];
  return [...new Set(arr.map((s) => clean(s, 40)).filter(Boolean))].slice(0, 20);
};

const sceneNames = (ids) => {
  if (!ids.length) return [];
  const rows = db.prepare(`SELECT id, name FROM scenes WHERE id IN (${ids.map(() => '?').join(',')})`).all(...ids);
  const map = new Map(rows.map((r) => [r.id, r.name]));
  return ids.map((id) => ({ id, name: map.get(id) || '' }));
};

function rowPublic(r) {
  const ids = sceneIdsOf(r.scene_ids);
  return {
    id: r.id,
    code: r.code || r.id,
    title: r.title,
    type: r.type || '资源推介',
    startAt: r.start_at || '',
    endAt: r.end_at || '',
    place: r.place || '',
    onlineUrl: r.online_url || '',
    agenda: r.agenda || '',
    sceneIds: ids,
    scenes: sceneNames(ids),
    cover: r.cover || '',
    materialUrl: r.material_url || '',
    replayUrl: r.replay_url || '',
    status: r.status,
    signupCount: r.signups || 0,
    createdAt: r.created_at,
    updatedAt: r.updated_at
  };
}

const signupCountSql = '(SELECT COUNT(*) FROM roadshow_signups rs WHERE rs.roadshow_id = r.id AND rs.status <> ?)';

export function publicList(query = {}) {
  const w = ["r.status IN ('报名中','已结束')"];
  const params = ['已拒绝'];
  if (query.type) { w.push('r.type = ?'); params.push(query.type); }
  if (query.status) { w.push('r.status = ?'); params.push(query.status); }
  if (query.q) {
    const like = `%${clean(query.q, 40)}%`;
    w.push('(r.title LIKE ? OR r.place LIKE ? OR r.agenda LIKE ?)');
    params.push(like, like, like);
  }
  const where = ` WHERE ${w.join(' AND ')}`;
  const rows = db.prepare(`SELECT r.*, ${signupCountSql} signups FROM roadshows r${where}
    ORDER BY CASE r.status WHEN '报名中' THEN 0 ELSE 1 END, r.start_at DESC LIMIT 100`).all(...params);
  const stats = Object.fromEntries(db.prepare("SELECT type, COUNT(*) n FROM roadshows WHERE status IN ('报名中','已结束') GROUP BY type").all().map((r) => [r.type, r.n]));
  return {
    total: rows.length,
    items: rows.map(rowPublic),
    stats,
    types: ROADSHOW_TYPES
  };
}

export function publicDetail(id) {
  const row = db.prepare('SELECT * FROM roadshows WHERE id = ? OR code = ?').get(String(id || ''), String(id || ''));
  if (!row || !['报名中', '已结束'].includes(row.status)) return null;
  const signups = db.prepare('SELECT COUNT(*) c FROM roadshow_signups WHERE roadshow_id = ? AND status <> ?').get(row.id, '已拒绝').c;
  const scenes = sceneNames(sceneIdsOf(row.scene_ids)).map((s) => {
    const sc = db.prepare("SELECT id, code, name, type, status, area, area_unit, industry FROM scenes WHERE id = ? AND status = '已发布'").get(s.id);
    return sc ? { id: sc.id, code: sc.code, name: sc.name, type: sc.type, area: sc.area, areaUnit: sc.area_unit, industry: sc.industry } : { id: s.id, name: s.name, unpublished: true };
  });
  return {
    ...rowPublic(row),
    signupCount: signups,
    scenes,
    canSignup: row.status === '报名中',
    caliber: '报名仅收集必要联系信息用于会务通知，不公开展示；报名成功后生成线索由招商专员跟进。'
  };
}

/** 公开报名：同手机号同场次 7 天内复用，避免重复提交 */
export function signup(id, body = {}, { ip = '' } = {}) {
  const row = db.prepare('SELECT * FROM roadshows WHERE id = ? OR code = ?').get(String(id || ''), String(id || ''));
  if (!row || !['报名中', '已结束'].includes(row.status)) throw new DomainError('活动不存在或未开放', 404);
  if (row.status !== '报名中') throw new DomainError('该活动报名已结束');
  const name = clean(body.name, 40);
  const phone = needPhone(body.phone);
  if (name.length < 2) throw new DomainError('请填写报名人姓名（不少于 2 个字）');
  const people = Math.min(20, Math.max(1, Number(body.people) || 1));
  const org = clean(body.org, 80);
  const remark = cleanMultiline(body.remark, 300);

  const dup = db.prepare(`SELECT * FROM roadshow_signups WHERE roadshow_id = ? AND phone = ?
    AND created_at >= ? ORDER BY id DESC LIMIT 1`).get(row.id, phone, new Date(Date.now() - 7 * 86400_000).toISOString());
  if (dup) {
    return {
      ok: true, code: dup.code, duplicate: true, status: dup.status,
      message: `您已报名该活动，报名编号 ${dup.code}，请留意会务通知。`
    };
  }

  const code = nextDailyCode('BM', 'roadshow_signups', 'code', 4);
  const lead = createLead({
    name, phone, org,
    source: '路演', sourceRef: row.id, sourceName: row.title, roadshowId: row.id,
    note: remark
  }, { actor: '公众报名' });
  const now = nowIso();
  db.prepare(`INSERT INTO roadshow_signups(code,roadshow_id,name,org,phone,people,remark,status,lead_id,ip_hash,created_at,updated_at)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`).run(
    code, row.id, name, org, phone, people, remark, '待审核', lead.code,
    String(ip || '').slice(0, 40), now, now
  );
  audit('roadshow', row.id, '报名', name, `报名编号 ${code}，人数 ${people}，线索 ${lead.code}`);
  return {
    ok: true, code, status: '待审核',
    message: `报名已提交，报名编号 ${code}。审核通过后将通过电话或短信通知参会方式。`
  };
}

/* ---------------- 后台 ---------------- */
export function adminList(query = {}) {
  const w = [];
  const params = ['已拒绝'];
  if (query.status) { w.push('r.status = ?'); params.push(query.status); }
  if (query.type) { w.push('r.type = ?'); params.push(query.type); }
  if (query.q) {
    const like = `%${clean(query.q, 40)}%`;
    w.push('(r.title LIKE ? OR r.place LIKE ? OR r.code LIKE ?)');
    params.push(like, like, like);
  }
  const where = w.length ? ` WHERE ${w.join(' AND ')}` : '';
  const rows = db.prepare(`SELECT r.*, ${signupCountSql} signups,
      (SELECT COUNT(*) FROM roadshow_signups x WHERE x.roadshow_id = r.id AND x.status = '待审核') pending
    FROM roadshows r${where} ORDER BY CASE r.status WHEN '报名中' THEN 0 WHEN '草稿' THEN 1 ELSE 2 END,
      r.start_at DESC LIMIT 300`).all(...params);
  const stat = Object.fromEntries(db.prepare('SELECT status, COUNT(*) n FROM roadshows GROUP BY status').all().map((r) => [r.status, r.n]));
  return {
    total: rows.length,
    stats: { all: Object.values(stat).reduce((a, b) => a + b, 0), ...stat },
    items: rows.map((r) => ({
      ...rowPublic(r),
      pendingSignups: r.pending || 0,
      createdBy: r.created_by || '',
      updatedBy: r.updated_by || ''
    })),
    types: ROADSHOW_TYPES,
    statuses: ROADSHOW_STATUS
  };
}

export function adminDetail(id) {
  const row = db.prepare('SELECT * FROM roadshows WHERE id = ? OR code = ?').get(String(id || ''), String(id || ''));
  if (!row) throw new DomainError('活动不存在', 404);
  const signups = db.prepare('SELECT * FROM roadshow_signups WHERE roadshow_id = ? ORDER BY id DESC').all(row.id)
    .map((s) => ({
      code: s.code, name: s.name, org: s.org || '', phone: s.phone, people: s.people,
      remark: s.remark || '', status: s.status, leadId: s.lead_id || '', createdAt: s.created_at, updatedAt: s.updated_at
    }));
  const leads = db.prepare('SELECT id, code, name, stage, created_at FROM leads WHERE roadshow_id = ? ORDER BY created_at DESC').all(row.id);
  const logs = db.prepare("SELECT * FROM audit_logs WHERE entity = 'roadshow' AND entity_id = ? ORDER BY id DESC LIMIT 50").all(row.id);
  return { ...rowPublic(row), signups, leads, logs };
}

export function adminSave(id, body = {}, actor = '平台管理员') {
  const cur = id ? db.prepare('SELECT * FROM roadshows WHERE id = ? OR code = ?').get(String(id), String(id)) : null;
  if (id && !cur) throw new DomainError('活动不存在', 404);
  const str = (k, max) => (body[k] !== undefined ? clean(body[k], max) : undefined);
  const title = body.title !== undefined ? clean(body.title, 100) : cur?.title;
  if (!title || title.length < 4) throw new DomainError('请填写活动标题（不少于 4 个字）');
  const type = body.type !== undefined ? clean(body.type, 20) : (cur?.type || '资源推介');
  if (!ROADSHOW_TYPES.includes(type)) throw new DomainError('活动类型不合法');
  const status = body.status !== undefined ? clean(body.status, 10) : (cur?.status || '草稿');
  if (!ROADSHOW_STATUS.includes(status)) throw new DomainError('状态不合法（草稿/报名中/已结束/已下架）');
  const startAt = body.startAt !== undefined ? clean(body.startAt, 20) : (cur?.start_at || '');
  if (!startAt) throw new DomainError('请填写活动开始时间');
  if (!/^\d{4}-\d{2}-\d{2}( \d{2}:\d{2})?$/.test(startAt)) throw new DomainError('活动开始时间格式应为 2026-12-25 14:30');
  const endAt = body.endAt !== undefined ? clean(body.endAt, 20) : (cur?.end_at || '');
  if (endAt && !/^\d{4}-\d{2}-\d{2}( \d{2}:\d{2})?$/.test(endAt)) throw new DomainError('活动结束时间格式应为 2026-12-25 16:30');
  const ids = body.sceneIds !== undefined ? sceneIdsOf(body.sceneIds) : sceneIdsOf(cur?.scene_ids || []);
  if (ids.length) {
    const exist = new Set(db.prepare(`SELECT id FROM scenes WHERE id IN (${ids.map(() => '?').join(',')})`).all(...ids).map((r) => r.id));
    const missing = ids.filter((x) => !exist.has(x));
    if (missing.length) throw new DomainError('关联场景不存在，请重新选择');
  }
  for (const [k, label] of [['onlineUrl', '线上入口'], ['materialUrl', '路演资料'], ['replayUrl', '回放链接']]) {
    const v = body[k] !== undefined ? clean(body[k], 500) : '';
    if (v && !/^https?:\/\//i.test(v)) throw new DomainError(`${label}需以 http:// 或 https:// 开头`);
  }

  const now = nowIso();
  const fields = {
    title, type,
    start_at: startAt,
    end_at: endAt,
    place: str('place', 120) ?? cur?.place ?? '',
    online_url: str('onlineUrl', 500) ?? cur?.online_url ?? '',
    agenda: body.agenda !== undefined ? cleanMultiline(body.agenda, 3000) : (cur?.agenda || ''),
    scene_ids: JSON.stringify(ids),
    cover: body.cover !== undefined ? (imageList([body.cover])[0] || '') : (cur?.cover || ''),
    material_url: str('materialUrl', 500) ?? cur?.material_url ?? '',
    replay_url: str('replayUrl', 500) ?? cur?.replay_url ?? '',
    status
  };
  if (!cur) {
    const code = nextDailyCode('LY', 'roadshows', 'code', 4);
    const keys = ['id', 'code', ...Object.keys(fields), 'created_by', 'updated_by', 'created_at', 'updated_at'];
    db.prepare(`INSERT INTO roadshows(${keys.join(',')}) VALUES(${keys.map(() => '?').join(',')})`).run(
      code, code, ...Object.values(fields), actor, actor, now, now
    );
    audit('roadshow', code, '新增', actor, `新建路演：${title}（${type}）`);
    return adminDetail(code);
  }
  const keys = Object.keys(fields);
  db.prepare(`UPDATE roadshows SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_by = ?, updated_at = ? WHERE id = ?`)
    .run(...keys.map((k) => fields[k]), actor, now, cur.id);
  audit('roadshow', cur.id, status !== cur.status ? '状态变更' : '编辑', actor,
    `${cur.title}${status !== cur.status ? `：${cur.status} → ${status}` : ''}`);
  return adminDetail(cur.id);
}

export function adminStatus(id, status, actor = '平台管理员') {
  const s = clean(status, 10);
  if (!ROADSHOW_STATUS.includes(s)) throw new DomainError('状态不合法');
  const row = db.prepare('SELECT * FROM roadshows WHERE id = ? OR code = ?').get(String(id || ''), String(id || ''));
  if (!row) throw new DomainError('活动不存在', 404);
  db.prepare('UPDATE roadshows SET status = ?, updated_by = ?, updated_at = ? WHERE id = ?').run(s, actor, nowIso(), row.id);
  audit('roadshow', row.id, s === '报名中' ? '开放报名' : s === '已结束' ? '结束' : s === '已下架' ? '下架' : '转草稿', actor,
    `${row.title}：${row.status} → ${s}`);
  return { ok: true, id: row.id, status: s, message: `已更新为${s}` };
}

export function adminDelete(id, actor = '平台管理员') {
  const row = db.prepare('SELECT * FROM roadshows WHERE id = ? OR code = ?').get(String(id || ''), String(id || ''));
  if (!row) throw new DomainError('活动不存在', 404);
  const n = db.prepare('SELECT COUNT(*) c FROM roadshow_signups WHERE roadshow_id = ?').get(row.id).c;
  if (n) throw new DomainError(`该活动已有 ${n} 条报名记录，请下架而不是删除`);
  db.prepare('DELETE FROM roadshows WHERE id = ?').run(row.id);
  audit('roadshow', row.id, '删除', actor, `删除路演：${row.title}`);
  return { ok: true };
}

export function adminSignupStatus(code, status, actor = '平台管理员', note = '') {
  const s = clean(status, 10);
  if (!SIGNUP_STATUS.includes(s)) throw new DomainError('报名状态不合法（待审核/已通过/已拒绝）');
  const row = db.prepare('SELECT * FROM roadshow_signups WHERE code = ?').get(String(code || ''));
  if (!row) throw new DomainError('报名记录不存在', 404);
  const text = clean(note, 300);
  db.prepare('UPDATE roadshow_signups SET status = ?, admin_note = ?, reviewer = ?, updated_at = ? WHERE code = ?')
    .run(s, text, actor, nowIso(), row.code);
  audit('roadshow', row.roadshow_id, `报名${s}`, actor, `${row.name} · ${row.phone}（${row.code}）${text ? `；${text}` : ''}`);
  if (row.lead_id) {
    db.prepare('INSERT INTO lead_logs(lead_id, action, actor, detail, created_at) VALUES(?,?,?,?,?)')
      .run(row.lead_id, `报名${s}`, actor, `路演报名 ${row.code}`, nowIso());
  }
  return { ok: true, code: row.code, status: s, message: `报名已${s === '已通过' ? '通过' : s === '已拒绝' ? '拒绝' : '重置为待审核'}` };
}
