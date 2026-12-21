/* 服务/代办 + 轻量金融：机构入驻、服务目录、工单流转与评价、金融产品货架与融资需求转办 */
import db from './db.js';
import {
  DomainError, clean, cleanMultiline, needPhone, nowIso, nextDailyCode, audit
} from './domain.js';

export const TICKET_TYPES = ['咨询', '代办', '评估', '法律', '金融'];
export const TICKET_STATUS = ['待受理', '已派单', '处理中', '已完成', '已取消'];
export const ORG_TYPES = ['咨询', '代办', '评估', '法律', '金融', '其他'];

const orgById = (id) => db.prepare('SELECT * FROM service_orgs WHERE id = ?').get(String(id || ''));

function progressOf(v) {
  try {
    const arr = JSON.parse(v || '[]');
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

function ticketView(r, { withPhone = false } = {}) {
  return {
    id: r.id,
    code: r.code,
    type: r.type,
    title: r.title,
    detail: r.detail || '',
    applicant: r.applicant || '',
    phone: withPhone ? r.phone || '' : String(r.phone || '').replace(/^(\d{3})\d+(\d{4})$/, '$1****$2'),
    orgId: r.org_id || '',
    orgName: r.org_name || '',
    assignee: r.assignee || '',
    assetCode: r.asset_code || '',
    projectId: r.project_id || '',
    sceneId: r.scene_id || '',
    leadId: r.lead_id || '',
    status: r.status,
    progress: progressOf(r.progress),
    rating: r.rating ?? null,
    comment: r.comment || '',
    createdAt: r.created_at,
    updatedAt: r.updated_at
  };
}

/* ---------------- 公开：服务大厅 ---------------- */
export function publicOverview() {
  const orgs = db.prepare("SELECT id, name, type, intro, contact, area, created_at FROM service_orgs WHERE status = '已入驻' ORDER BY created_at DESC LIMIT 60").all()
    .map((o) => ({ id: o.id, name: o.name, type: o.type || '其他', intro: o.intro || '', contact: o.contact || '', area: o.area || '' }));
  const items = db.prepare(`SELECT i.id, i.org_id, i.name, i.category, i.price, i.duration, i.intro, o.name org_name
    FROM service_items i LEFT JOIN service_orgs o ON o.id = i.org_id
    WHERE i.status = '上架' AND (o.id IS NULL OR o.status = '已入驻') ORDER BY i.created_at DESC LIMIT 100`).all()
    .map((i) => ({ id: i.id, orgId: i.org_id || '', orgName: i.org_name || '', name: i.name, category: i.category || '咨询', price: i.price || '', duration: i.duration || '', intro: i.intro || '' }));
  const finance = db.prepare("SELECT id, name, org, amount_range, rate, term, guarantee, tags FROM finance_products WHERE status = '上架' ORDER BY created_at DESC LIMIT 60").all()
    .map((f) => ({ id: f.id, name: f.name, org: f.org || '', amountRange: f.amount_range || '', rate: f.rate || '', term: f.term || '', guarantee: f.guarantee || '', tags: (f.tags || '').split(/[,，\s]+/).filter(Boolean) }));
  const stats = {
    orgs: orgs.length,
    items: items.length,
    finance: finance.length,
    tickets: db.prepare('SELECT COUNT(*) c FROM tickets').get().c || 0,
    completed: db.prepare("SELECT COUNT(*) c FROM tickets WHERE status = '已完成'").get().c || 0,
    avgRating: (() => {
      const r = db.prepare('SELECT AVG(rating) a FROM tickets WHERE rating IS NOT NULL').get();
      return r && r.a ? Math.round(r.a * 10) / 10 : null;
    })()
  };
  return {
    orgs,
    items,
    finance,
    stats,
    types: TICKET_TYPES,
    caliber: '服务工单为咨询、代办、评估、法律、金融五类，公开端仅展示机构与服务目录；申请后平台派单，进度可凭工单号与手机号后四位查询。金融产品仅作信息展示，不提供资金监管与线上放款。'
  };
}

/** 公开申请工单（也可由后台从线索发起） */
export function createTicket(body = {}, { actor = '公众申请' } = {}) {
  const type = clean(body.type, 10) || '咨询';
  if (!TICKET_TYPES.includes(type)) throw new DomainError('服务类型不合法（咨询/代办/评估/法律/金融）');
  const title = clean(body.title, 100);
  if (!title || title.length < 4) throw new DomainError('请填写需求标题（不少于 4 个字）');
  const applicant = clean(body.applicant, 40);
  if (applicant.length < 2) throw new DomainError('请填写申请人姓名（不少于 2 个字）');
  const phone = needPhone(body.phone);
  const detail = cleanMultiline(body.detail, 1000);
  const orgId = clean(body.orgId, 32);
  if (orgId) {
    const org = orgById(orgId);
    if (!org || org.status !== '已入驻') throw new DomainError('所选服务机构不可用');
  }
  const sceneId = clean(body.sceneId, 40);
  if (sceneId && !db.prepare('SELECT 1 FROM scenes WHERE id = ?').get(sceneId)) throw new DomainError('关联场景不存在');
  const projectId = clean(body.projectId, 64);
  if (projectId && !db.prepare('SELECT 1 FROM projects WHERE zcfxxid = ?').get(projectId)) throw new DomainError('关联项目不存在');
  const assetCode = clean(body.assetCode, 20);
  if (assetCode && !db.prepare('SELECT 1 FROM assets WHERE code = ?').get(assetCode)) throw new DomainError('关联资产不存在');
  const leadId = clean(body.leadId, 40);
  if (leadId && !db.prepare('SELECT 1 FROM leads WHERE id = ?').get(leadId)) throw new DomainError('关联线索不存在');

  const code = nextDailyCode('GD', 'tickets', 'code', 4);
  const now = nowIso();
  const progress = [{ at: now, status: '待受理', note: '已提交申请，等待平台受理', actor }];
  db.prepare(`INSERT INTO tickets(id,code,type,title,detail,applicant,phone,org_id,assignee,
      asset_code,project_id,scene_id,lead_id,status,progress,rating,comment,created_by,updated_by,created_at,updated_at)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
    code, code, type, title, detail, applicant, phone, orgId, '',
    assetCode, projectId, sceneId, leadId, '待受理', JSON.stringify(progress), null, '',
    actor, actor, now, now
  );
  db.prepare('INSERT INTO ticket_logs(ticket_id, action, actor, detail, created_at) VALUES(?,?,?,?,?)')
    .run(code, '提交申请', actor, `${type}：${title}`, now);
  audit('ticket', code, '申请', actor, `${type} · ${title}`);
  if (leadId) {
    db.prepare('INSERT INTO lead_logs(lead_id, action, actor, detail, created_at) VALUES(?,?,?,?,?)')
      .run(leadId, '发起服务工单', actor, `${code} ${type} · ${title}`, now);
  }
  return {
    ok: true,
    code,
    status: '待受理',
    type,
    message: `服务申请已提交，工单号 ${code}。平台将在 1 个工作日内派单并电话联系您。`
  };
}

export function getTicket(code, phone) {
  const row = db.prepare(`SELECT t.*, o.name org_name FROM tickets t LEFT JOIN service_orgs o ON o.id = t.org_id
    WHERE t.code = ?`).get(String(code || ''));
  if (!row) throw new DomainError('工单号不存在，请核对', 404);
  const tail = String(phone || '').replace(/\D/g, '').slice(-4);
  if (!tail || !String(row.phone || '').endsWith(tail)) throw new DomainError('手机号后四位不匹配', 403);
  return ticketView(row, { withPhone: false });
}

export function rateTicket(code, body = {}) {
  const row = db.prepare('SELECT * FROM tickets WHERE code = ?').get(String(code || ''));
  if (!row) throw new DomainError('工单号不存在，请核对', 404);
  const tail = String(body.phone || '').replace(/\D/g, '').slice(-4);
  if (!tail || !String(row.phone || '').endsWith(tail)) throw new DomainError('手机号后四位不匹配', 403);
  if (row.status !== '已完成') throw new DomainError('工单尚未完成，暂不能评价');
  const rating = Math.min(5, Math.max(1, Number(body.rating) || 0));
  if (!rating) throw new DomainError('请选择 1—5 星评分');
  const comment = cleanMultiline(body.comment, 500);
  db.prepare('UPDATE tickets SET rating = ?, comment = ?, updated_at = ? WHERE code = ?').run(rating, comment, nowIso(), row.code);
  audit('ticket', row.code, '评价', '申请人', `${rating} 星 ${comment.slice(0, 60)}`);
  return { ok: true, rating, message: '评价已提交，感谢反馈' };
}

/* ---------------- 后台：工单 ---------------- */
export function adminTickets(query = {}) {
  const w = [];
  const params = [];
  if (query.status) { w.push('t.status = ?'); params.push(query.status); }
  if (query.type) { w.push('t.type = ?'); params.push(query.type); }
  if (query.q) {
    const like = `%${clean(query.q, 40)}%`;
    w.push('(t.code LIKE ? OR t.title LIKE ? OR t.applicant LIKE ? OR t.phone LIKE ? OR o.name LIKE ?)');
    params.push(like, like, like, like, like);
  }
  const where = w.length ? ` WHERE ${w.join(' AND ')}` : '';
  const rows = db.prepare(`SELECT t.*, o.name org_name FROM tickets t LEFT JOIN service_orgs o ON o.id = t.org_id
    ${where} ORDER BY CASE t.status WHEN '待受理' THEN 0 WHEN '已派单' THEN 1 WHEN '处理中' THEN 2 ELSE 3 END,
    COALESCE(t.updated_at, t.created_at) DESC LIMIT 300`).all(...params);
  const stat = Object.fromEntries(db.prepare('SELECT status, COUNT(*) n FROM tickets GROUP BY status').all().map((r) => [r.status, r.n]));
  return {
    total: rows.length,
    stats: { all: Object.values(stat).reduce((a, b) => a + b, 0), ...stat },
    items: rows.map((r) => ticketView(r, { withPhone: true })),
    statuses: TICKET_STATUS,
    types: TICKET_TYPES
  };
}

export function adminTicketDetail(code) {
  const row = db.prepare(`SELECT t.*, o.name org_name FROM tickets t LEFT JOIN service_orgs o ON o.id = t.org_id WHERE t.code = ?`).get(String(code || ''));
  if (!row) throw new DomainError('工单不存在', 404);
  const lead = row.lead_id ? db.prepare('SELECT id, code, name, phone, stage FROM leads WHERE id = ?').get(row.lead_id) : null;
  const logs = db.prepare('SELECT * FROM ticket_logs WHERE ticket_id = ? ORDER BY id DESC LIMIT 100').all(row.code);
  return { ...ticketView(row, { withPhone: true }), lead, logs };
}

/** 派单：指定机构/承办人，状态推进到已派单 */
export function assignTicket(code, body = {}, actor = '平台管理员') {
  const row = db.prepare('SELECT * FROM tickets WHERE code = ?').get(String(code || ''));
  if (!row) throw new DomainError('工单不存在', 404);
  const orgId = clean(body.orgId, 32);
  if (orgId && !orgById(orgId)) throw new DomainError('服务机构不存在');
  const assignee = clean(body.assignee, 40);
  if (!assignee) throw new DomainError('请填写承办人');
  const now = nowIso();
  const progress = progressOf(row.progress);
  progress.push({ at: now, status: '已派单', note: `派单给 ${assignee}${orgId ? `（${orgById(orgId).name}）` : ''}${body.note ? `：${clean(body.note, 200)}` : ''}`, actor });
  db.prepare('UPDATE tickets SET status = ?, org_id = ?, assignee = ?, progress = ?, updated_by = ?, updated_at = ? WHERE code = ?')
    .run('已派单', orgId || row.org_id || '', assignee, JSON.stringify(progress), actor, now, row.code);
  db.prepare('INSERT INTO ticket_logs(ticket_id, action, actor, detail, created_at) VALUES(?,?,?,?,?)')
    .run(row.code, '派单', actor, `承办人 ${assignee}`, now);
  audit('ticket', row.code, '派单', actor, `${row.title} → ${assignee}`);
  return adminTicketDetail(row.code);
}

/** 进度流转 / 完成 / 取消 */
export function progressTicket(code, body = {}, actor = '平台管理员') {
  const row = db.prepare('SELECT * FROM tickets WHERE code = ?').get(String(code || ''));
  if (!row) throw new DomainError('工单不存在', 404);
  const status = body.status !== undefined ? clean(body.status, 10) : row.status;
  if (!TICKET_STATUS.includes(status)) throw new DomainError('工单状态不合法');
  if (status === row.status && !body.note) throw new DomainError('请填写进度说明');
  const note = cleanMultiline(body.note, 300);
  const now = nowIso();
  const progress = progressOf(row.progress);
  progress.push({ at: now, status, note: note || `状态更新为${status}`, actor });
  db.prepare('UPDATE tickets SET status = ?, progress = ?, updated_by = ?, updated_at = ? WHERE code = ?')
    .run(status, JSON.stringify(progress), actor, now, row.code);
  db.prepare('INSERT INTO ticket_logs(ticket_id, action, actor, detail, created_at) VALUES(?,?,?,?,?)')
    .run(row.code, status === '已完成' ? '完成' : status === '已取消' ? '取消' : '进度', actor, note, now);
  audit('ticket', row.code, status, actor, `${row.title}：${row.status} → ${status}${note ? `；${note}` : ''}`);
  return adminTicketDetail(row.code);
}

/* ---------------- 后台：服务机构 / 服务目录 / 金融产品 ---------------- */
export function adminOrgs() {
  const rows = db.prepare(`SELECT o.*, (SELECT COUNT(*) FROM service_items i WHERE i.org_id = o.id) items,
      (SELECT COUNT(*) FROM tickets t WHERE t.org_id = o.id) tickets
    FROM service_orgs o ORDER BY CASE o.status WHEN '已入驻' THEN 0 ELSE 1 END, o.created_at DESC`).all();
  return {
    items: rows.map((o) => ({
      id: o.id, name: o.name, type: o.type || '其他', intro: o.intro || '',
      contact: o.contact || '', phone: o.phone || '', area: o.area || '', status: o.status,
      itemCount: o.items || 0, ticketCount: o.tickets || 0, createdAt: o.created_at
    })),
    types: ORG_TYPES
  };
}

export function saveOrg(id, body = {}, actor = '平台管理员') {
  const cur = id ? orgById(id) : null;
  if (id && !cur) throw new DomainError('服务机构不存在', 404);
  const name = body.name !== undefined ? clean(body.name, 80) : cur?.name;
  if (!name || name.length < 2) throw new DomainError('请填写机构名称');
  const type = body.type !== undefined ? clean(body.type, 10) : (cur?.type || '咨询');
  if (!ORG_TYPES.includes(type)) throw new DomainError('机构类型不合法');
  const status = body.status !== undefined ? clean(body.status, 10) : (cur?.status || '已入驻');
  if (!['已入驻', '已下架'].includes(status)) throw new DomainError('机构状态不合法');
  const phone = body.phone !== undefined ? clean(body.phone, 24) : (cur?.phone || '');
  if (phone && !/^1[3-9]\d{9}$|^0\d{2,3}-?\d{7,8}$/.test(phone)) throw new DomainError('联系电话格式不正确');
  const now = nowIso();
  if (!cur) {
    const newId = nextDailyCode('JG', 'service_orgs', 'id', 3);
    db.prepare(`INSERT INTO service_orgs(id,name,type,intro,contact,phone,area,status,created_by,updated_by,created_at,updated_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      newId, name, type, clean(body.intro, 500), clean(body.contact, 40), phone, clean(body.area, 40), status,
      actor, actor, now, now
    );
    audit('org', newId, '新增', actor, `机构入驻：${name}`);
    return adminOrgs();
  }
  db.prepare(`UPDATE service_orgs SET name = ?, type = ?, intro = ?, contact = ?, phone = ?, area = ?, status = ?,
      updated_by = ?, updated_at = ? WHERE id = ?`).run(
    name, type, body.intro !== undefined ? clean(body.intro, 500) : cur.intro,
    body.contact !== undefined ? clean(body.contact, 40) : cur.contact,
    phone, body.area !== undefined ? clean(body.area, 40) : cur.area,
    status, actor, now, cur.id
  );
  audit('org', cur.id, status !== cur.status ? '状态变更' : '编辑', actor, `${name}：${cur.status} → ${status}`);
  return adminOrgs();
}

export function adminServiceItems() {
  const rows = db.prepare(`SELECT i.*, o.name org_name FROM service_items i LEFT JOIN service_orgs o ON o.id = i.org_id
    ORDER BY i.created_at DESC LIMIT 300`).all();
  return {
    items: rows.map((i) => ({
      id: i.id, orgId: i.org_id || '', orgName: i.org_name || '', name: i.name,
      category: i.category || '咨询', price: i.price || '', duration: i.duration || '',
      intro: i.intro || '', status: i.status, createdAt: i.created_at
    }))
  };
}

export function saveServiceItem(id, body = {}, actor = '平台管理员') {
  const cur = id ? db.prepare('SELECT * FROM service_items WHERE id = ?').get(String(id)) : null;
  if (id && !cur) throw new DomainError('服务条目不存在', 404);
  const name = body.name !== undefined ? clean(body.name, 80) : cur?.name;
  if (!name || name.length < 2) throw new DomainError('请填写服务名称');
  const category = body.category !== undefined ? clean(body.category, 10) : (cur?.category || '咨询');
  if (!TICKET_TYPES.includes(category)) throw new DomainError('服务类别不合法');
  const orgId = body.orgId !== undefined ? clean(body.orgId, 32) : (cur?.org_id || '');
  if (orgId && !orgById(orgId)) throw new DomainError('服务机构不存在');
  const status = body.status !== undefined ? clean(body.status, 10) : (cur?.status || '上架');
  if (!['上架', '下架'].includes(status)) throw new DomainError('服务状态不合法');
  const now = nowIso();
  if (!cur) {
    const newId = nextDailyCode('FW', 'service_items', 'id', 3);
    db.prepare(`INSERT INTO service_items(id,org_id,name,category,price,duration,intro,status,created_by,updated_by,created_at,updated_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      newId, orgId, name, category, clean(body.price, 40), clean(body.duration, 40),
      clean(body.intro, 500), status, actor, actor, now, now
    );
    audit('service', newId, '新增', actor, `${category} · ${name}`);
  } else {
    db.prepare(`UPDATE service_items SET org_id = ?, name = ?, category = ?, price = ?, duration = ?, intro = ?, status = ?,
        updated_by = ?, updated_at = ? WHERE id = ?`).run(
      orgId, name, category,
      body.price !== undefined ? clean(body.price, 40) : cur.price,
      body.duration !== undefined ? clean(body.duration, 40) : cur.duration,
      body.intro !== undefined ? clean(body.intro, 500) : cur.intro,
      status, actor, now, cur.id
    );
    audit('service', cur.id, '编辑', actor, `${category} · ${name}`);
  }
  return adminServiceItems();
}

export function deleteServiceItem(id, actor = '平台管理员') {
  const cur = db.prepare('SELECT * FROM service_items WHERE id = ?').get(String(id || ''));
  if (!cur) throw new DomainError('服务条目不存在', 404);
  db.prepare('DELETE FROM service_items WHERE id = ?').run(cur.id);
  audit('service', cur.id, '删除', actor, cur.name);
  return { ok: true };
}

export function adminFinance() {
  const rows = db.prepare('SELECT * FROM finance_products ORDER BY created_at DESC LIMIT 200').all();
  return {
    items: rows.map((f) => ({
      id: f.id, name: f.name, org: f.org || '', amountRange: f.amount_range || '', rate: f.rate || '',
      term: f.term || '', guarantee: f.guarantee || '', tags: f.tags || '', status: f.status, createdAt: f.created_at
    }))
  };
}

export function saveFinance(id, body = {}, actor = '平台管理员') {
  const cur = id ? db.prepare('SELECT * FROM finance_products WHERE id = ?').get(String(id)) : null;
  if (id && !cur) throw new DomainError('金融产品不存在', 404);
  const name = body.name !== undefined ? clean(body.name, 80) : cur?.name;
  if (!name || name.length < 2) throw new DomainError('请填写产品名称');
  const status = body.status !== undefined ? clean(body.status, 10) : (cur?.status || '上架');
  if (!['上架', '下架'].includes(status)) throw new DomainError('产品状态不合法');
  const now = nowIso();
  const f = {
    name,
    org: body.org !== undefined ? clean(body.org, 80) : (cur?.org || ''),
    amount_range: body.amountRange !== undefined ? clean(body.amountRange, 40) : (cur?.amount_range || ''),
    rate: body.rate !== undefined ? clean(body.rate, 40) : (cur?.rate || ''),
    term: body.term !== undefined ? clean(body.term, 40) : (cur?.term || ''),
    guarantee: body.guarantee !== undefined ? clean(body.guarantee, 120) : (cur?.guarantee || ''),
    tags: body.tags !== undefined ? clean(body.tags, 120) : (cur?.tags || ''),
    status
  };
  if (!cur) {
    const newId = nextDailyCode('JR', 'finance_products', 'id', 3);
    db.prepare(`INSERT INTO finance_products(id,name,org,amount_range,rate,term,guarantee,tags,status,created_by,updated_by,created_at,updated_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      newId, f.name, f.org, f.amount_range, f.rate, f.term, f.guarantee, f.tags, f.status, actor, actor, now, now
    );
    audit('finance', newId, '新增', actor, `${f.org} · ${f.name}`);
  } else {
    db.prepare(`UPDATE finance_products SET name = ?, org = ?, amount_range = ?, rate = ?, term = ?, guarantee = ?, tags = ?,
        status = ?, updated_by = ?, updated_at = ? WHERE id = ?`).run(
      f.name, f.org, f.amount_range, f.rate, f.term, f.guarantee, f.tags, f.status, actor, now, cur.id
    );
    audit('finance', cur.id, '编辑', actor, `${f.org} · ${f.name}`);
  }
  return adminFinance();
}

export function deleteFinance(id, actor = '平台管理员') {
  const cur = db.prepare('SELECT * FROM finance_products WHERE id = ?').get(String(id || ''));
  if (!cur) throw new DomainError('金融产品不存在', 404);
  db.prepare('DELETE FROM finance_products WHERE id = ?').run(cur.id);
  audit('finance', cur.id, '删除', actor, cur.name);
  return { ok: true };
}

export function orgOptions() {
  return db.prepare("SELECT id, name, type FROM service_orgs WHERE status = '已入驻' ORDER BY created_at DESC LIMIT 100").all();
}
