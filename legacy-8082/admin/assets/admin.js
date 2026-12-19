/* 招商综合服务平台 · 管理控制台逻辑 */
(function () {
  'use strict';
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var TOKEN = localStorage.getItem('rong_admin_token') || '';
  var USER = null;
  try { USER = JSON.parse(localStorage.getItem('rong_admin_user') || 'null'); } catch (e) { USER = null; }
  var SCHEMAS = null;
  var META = null;
  var LIST_CACHE = {};

  function api(method, path, body) {
    var opt = { method: method, headers: { 'Content-Type': 'application/json' } };
    if (TOKEN) opt.headers['Authorization'] = 'Bearer ' + TOKEN;
    if (body !== undefined) opt.body = JSON.stringify(body);
    return fetch('/api' + path, opt).then(function (r) {
      if (r.status === 401) { TOKEN = ''; localStorage.removeItem('rong_admin_token'); USER = null; localStorage.removeItem('rong_admin_user'); render(); throw new Error('UNAUTHORIZED'); }
      return r.json();
    });
  }
  function toast(msg, isErr) {
    var t = $('#adminToast');
    t.textContent = msg;
    t.className = 'toast show' + (isErr ? ' err' : '');
    clearTimeout(toast._t);
    toast._t = setTimeout(function () { t.className = 'toast'; }, 2800);
  }
  function esc(s) { return String(s === undefined || s === null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }

  /* ---------- 登录 / 初始化 ---------- */
  function renderAuth(mode) {
    var root = $('#adminRoot');
    var isSetup = mode === 'setup';
    root.innerHTML = '<div class="auth-wrap"><div class="auth-card">' +
      '<div class="auth-logo"><img src="../assets/logo.png" alt="logo"><span><b>招商综合服务平台</b>管理控制台</span></div>' +
      '<h1>' + (isSetup ? '初始化管理员账号' : '管理员登录') + '</h1>' +
      '<div class="sub">' + (isSetup ? '首次使用，请创建平台管理员（用户名 3-20 位，密码至少 8 位）' : '成都农交所天府新区分公司 · 内部系统') + '</div>' +
      '<form id="authForm">' +
      '<div class="auth-field"><label>用户名<i>*</i></label><input required name="username" autocomplete="username" placeholder="admin"></div>' +
      '<div class="auth-field"><label>密码<i>*</i></label><input required type="password" name="password" autocomplete="current-password" placeholder="至少 8 位"></div>' +
      (isSetup ? '<div class="auth-field"><label>确认密码<i>*</i></label><input required type="password" name="password2" placeholder="再次输入"></div>' +
        '<div class="auth-field"><label>显示名称</label><input name="display" placeholder="如：平台管理员"></div>' : '') +
      '<div class="auth-err" id="authErr"></div>' +
      '<button class="btn btn-zhu btn-block" type="submit">' + (isSetup ? '创建并进入' : '登录') + '</button></form>' +
      '<div class="auth-note">' + (isSetup ? '创建后请妥善保管密码；密码以加盐哈希存储，数据库不保存明文。' : '连续失败 5 次将临时锁定；会话 12 小时有效。') + '</div>' +
      '</div></div>';
    $('#authForm').addEventListener('submit', function (ev) {
      ev.preventDefault();
      var f = ev.target;
      var err = $('#authErr');
      err.textContent = '';
      var path = isSetup ? '/auth/setup' : '/auth/login';
      var body = { username: f.username.value.trim(), password: f.password.value };
      if (isSetup) {
        if (body.password !== f.password2.value) { err.textContent = '两次输入的密码不一致'; return; }
        body.display = f.display.value.trim();
      }
      api('POST', path, body).then(function (r) {
        if (!r.ok) { err.textContent = r.msg || '操作失败'; return; }
        if (isSetup) return api('POST', '/auth/login', body);
        return r;
      }).then(function (r) {
        if (!r || !r.token) return;
        TOKEN = r.token; USER = r.user;
        localStorage.setItem('rong_admin_token', TOKEN);
        localStorage.setItem('rong_admin_user', JSON.stringify(USER));
        location.hash = '#/';
        boot();
      }).catch(function (e) { if (e.message !== 'UNAUTHORIZED') err.textContent = '网络异常，请重试'; });
    });
  }

  /* ---------- 布局壳 ---------- */
  var NAV = [
    { group: '工作台' },
    { key: 'overview', label: '总览工作台' },
    { group: '招商运营' },
    { key: 'projects', label: '招商项目' },
    { key: 'demands', label: '需求大厅', badge: 'pendingDemands' },
    { key: 'contacts', label: '对接登记', badge: 'newContacts' },
    { group: '交易动态' },
    { key: 'listings', label: '挂牌公告' },
    { key: 'auctions', label: '竞价大厅' },
    { key: 'results', label: '成交公示' },
    { group: '内容配置' },
    { key: 'policies', label: '政策库' },
    { key: 'faqs', label: '标准问答' },
    { key: 'agencies', label: '服务机构' },
    { key: 'roadshows', label: '路演专场' },
    { key: 'news', label: '平台动态' },
    { group: '系统' },
    { key: 'users', label: '用户管理', admin: true },
    { key: 'settings', label: '站点设置', admin: true }
  ];
  var BADGES = {};

  function renderShell() {
    var root = $('#adminRoot');
    var nav = '';
    NAV.forEach(function (n) {
      if (n.group) { nav += '<div class="side-group">' + n.group + '</div>'; return; }
      if (n.admin && (!USER || USER.role !== 'admin')) return;
      nav += '<a href="#/' + n.key + '" data-nav="' + n.key + '">' + n.label +
        (n.badge && BADGES[n.badge] ? '<span class="badge">' + BADGES[n.badge] + '</span>' : '') + '</a>';
    });
    root.innerHTML = '<div class="layout"><aside class="side">' +
      '<div class="side-brand"><span class="mark"><img src="../assets/logo.png" alt="logo"></span><span><b>招商综合服务平台</b>ADMIN CONSOLE</span></div>' +
      nav +
      '<div class="side-foot"><b>' + esc(USER ? (USER.display || USER.username) : '') + '</b>' + (USER && USER.role === 'admin' ? '管理员' : '内容编辑') +
      '<br><a class="out" href="#/" onclick="AdminUI.logout();return false;">退出登录 →</a></div>' +
      '</aside><div class="main"><div class="topbar"><h2 id="pageTitle"></h2><span class="crumb" id="pageCrumb"></span><span class="spacer"></span>' +
      '<button class="btn btn-ghost btn-sm" onclick="AdminUI.refresh()">刷新</button>' +
      '<a class="btn btn-ghost btn-sm" href="/" target="_blank">查看公开站点 ↗</a></div>' +
      '<div class="content" id="pageBody"></div></div></div>';
    route();
  }

  /* ---------- 路由 ---------- */
  function route() {
    if (!USER) { renderAuth('login'); return; }
    var h = (location.hash || '#/').replace(/^#\//, '').split('?')[0];
    var key = h || 'overview';
    document.querySelectorAll('.side a[data-nav]').forEach(function (a) {
      a.classList.toggle('active', a.getAttribute('data-nav') === key);
    });
    if (key === 'overview') return viewOverview();
    if (key === 'contacts') return viewContacts();
    if (key === 'users') return viewUsers();
    if (key === 'settings') return viewSettings();
    if (SCHEMAS && SCHEMAS[key]) return viewColl(key);
    viewOverview();
  }

  function setTitle(title, crumb) {
    $('#pageTitle').textContent = title;
    $('#pageCrumb').textContent = crumb || '';
  }

  /* ---------- 工作台 ---------- */
  function viewOverview() {
    setTitle('总览工作台', '招商综合服务平台 · 管理端');
    api('GET', '/admin/overview').then(function (r) {
      if (!r.ok) return;
      BADGES = { pendingDemands: r.counts.pendingDemands, newContacts: r.counts.newContacts };
      var c = r.counts;
      $('#pageBody').innerHTML =
        '<div class="stat-grid">' +
        stat(c.projects, '入库项目（宗）') + stat(c.listings, '挂牌交易') + stat(c.results, '累计成交') +
        stat(c.pendingDemands, '待审核需求', 'k3') + stat(c.newContacts, '新对接登记', 'k3') + stat(c.users, '系统用户') +
        '</div>' +
        '<div class="grid-2"><div class="panel"><h3>最新对接登记<em>预约看地 / 投资对接</em></h3>' + contactsTable(r.recentContacts, true) + '</div>' +
        '<div class="panel"><h3>待审核需求<em>审核通过后对外展示</em></h3>' +
        (r.pendingDemands.length ? '<table class="tbl"><thead><tr><th>编号</th><th>单位</th><th>业态</th><th>说明</th><th></th></tr></thead><tbody>' +
          r.pendingDemands.map(function (d) {
            return '<tr><td class="mono">' + esc(d.id) + '</td><td>' + esc(d.org) + '</td><td>' + esc(d.type) + '</td><td style="max-width:280px">' + esc(String(d.desc || '').slice(0, 60)) + '</td>' +
              '<td class="actions"><button class="btn btn-pine btn-sm" onclick="AdminUI.setDemandStatus(\'' + esc(d.id) + '\',\'已发布\')">发布</button>' +
              '<button class="btn btn-danger btn-sm" onclick="AdminUI.setDemandStatus(\'' + esc(d.id) + '\',\'已驳回\')">驳回</button></td></tr>';
          }).join('') + '</tbody></table>' : '<div class="empty">暂无待审核需求</div>') +
        '</div></div>' +
        '<div class="panel"><h3>今日提示</h3><ul style="color:var(--ink-soft);font-size:13px;padding-left:2px">' +
        '<li style="padding:2px 0;list-style:none">· 公开端所有数据实时来自本系统，保存后立即生效（浏览器刷新可见）</li>' +
        '<li style="padding:2px 0;list-style:none">· 需求须审核后才公开展示；对接登记请在处理后台跟进状态</li>' +
        '<li style="padding:2px 0;list-style:none">· 数据每日自动备份（server/data/backup-*.db，保留 14 份）</li></ul></div>';
    }).catch(function () {});
  }
  function stat(v, label, cls) { return '<div class="stat ' + (cls || '') + '"><b>' + v + '</b><span>' + label + '</span></div>'; }

  /* ---------- 通用集合视图 ---------- */
  function viewColl(key) {
    var s = SCHEMAS[key];
    setTitle(s.title, '共 ' + (LIST_CACHE[key] ? LIST_CACHE[key].length : '…') + ' 条 · 保存后公开端即时生效');
    api('GET', '/admin/' + key).then(function (r) {
      if (!r.ok) return;
      LIST_CACHE[key] = r.list;
      setTitle(s.title, '共 ' + r.list.length + ' 条 · 保存后公开端即时生效');
      var fields = s.fields;
      var idField = (key === 'listings' || key === 'auctions' || key === 'results') ? 'code' : 'id';
      $('#pageBody').innerHTML =
        '<div class="tbl-bar"><input type="text" id="collSearch" placeholder="搜索当前栏目…" oninput="AdminUI.filterColl(\'' + key + '\',this.value)">' +
        '<span class="cnt" id="collCnt"></span>' +
        (s.canCreate !== false ? '<button class="btn btn-zhu btn-sm" style="margin-left:auto" onclick="AdminUI.editColl(\'' + key + '\',null)">＋ 新增' + s.title.slice(0, 2) + '</button>' : '') +
        '</div><div id="collTable"></div>';
      drawCollTable(key, '');
    }).catch(function () {});
  }
  function drawCollTable(key, kw) {
    var s = SCHEMAS[key];
    var list = (LIST_CACHE[key] || []).slice();
    if (kw) {
      kw = kw.toLowerCase();
      list = list.filter(function (d) { return JSON.stringify(d).toLowerCase().indexOf(kw) >= 0; });
    }
    var el = $('#collTable'); if (!el) return;
    var cnt = $('#collCnt'); if (cnt) cnt.textContent = '显示 ' + list.length + ' / ' + (LIST_CACHE[key] || []).length + ' 条';
    if (!list.length) { el.innerHTML = '<div class="panel"><div class="empty">暂无记录，点击右上角新增</div></div>'; return; }
    var idField = (key === 'listings' || key === 'auctions' || key === 'results') ? 'code' : 'id';
    var cols = s.list;
    var fieldMap = {};
    s.fields.forEach(function (f) { fieldMap[f.key] = f; });
    var html = '<div class="panel" style="padding:0"><table class="tbl"><thead><tr>' +
      cols.map(function (c) { return '<th>' + (fieldMap[c] ? fieldMap[c].label : c) + '</th>'; }).join('') + '<th style="width:130px">操作</th></tr></thead><tbody>';
    list.forEach(function (d) {
      html += '<tr>';
      cols.forEach(function (c) {
        var v = d[c];
        var f = fieldMap[c];
        var label = v;
        if (f && f.type === 'select' && f.options) {
          var opt = f.options.filter(function (o) { return o.v === v; })[0];
          label = opt ? opt.l : (v || '—');
        }
        if (c === 'status' && v) {
          var cls = (v === '待审核' || v === '已结束' || v === 'hold') ? 'pill-r' : (v === 'ready' || v === '已发布' || v === '挂牌中' || v === '进行中' ? 'pill-g' : 'pill-y');
          html += '<td><span class="pill ' + cls + '">' + esc(label) + '</span></td>';
        } else if (f && f.type === 'bool') {
          html += '<td>' + (v ? '<span class="pill pill-g">是</span>' : '<span class="pill pill-gray">—</span>') + '</td>';
        } else {
          html += '<td class="' + (c === 'id' || c === 'code' ? 'mono' : '') + '">' + esc(v === undefined || v === '' || v === null ? '—' : label) + '</td>';
        }
      });
      html += '<td class="actions"><button class="btn btn-ghost btn-sm" onclick="AdminUI.editColl(\'' + key + '\',' + JSON.stringify(String(d[idField])).replace(/"/g, '&quot;') + ')">编辑</button>' +
        '<button class="btn btn-danger btn-sm" onclick="AdminUI.delColl(\'' + key + '\',' + JSON.stringify(String(d[idField])).replace(/"/g, '&quot;') + ')">删除</button></td></tr>';
    });
    el.innerHTML = html + '</tbody></table></div>';
  }

  /* ---------- 新增 / 编辑弹窗 ---------- */
  function editColl(key, id) {
    var s = SCHEMAS[key];
    var rec = null;
    var idField = (key === 'listings' || key === 'auctions' || key === 'results') ? 'code' : 'id';
    if (id) {
      rec = (LIST_CACHE[key] || []).filter(function (d) { return String(d[idField]) === String(id); })[0];
      if (!rec) return toast('记录不存在', true);
    }
    var html = '<form id="collForm"><div class="form-grid">';
    s.fields.forEach(function (f) {
      var v = rec ? rec[f.key] : '';
      var full = (f.type === 'textarea') ? ' full' : '';
      html += '<div class="f' + full + '"><label>' + f.label + (f.required ? '<i>*</i>' : '') + (f.hint ? '<small>' + f.hint + '</small>' : '') + '</label>';
      if (f.type === 'textarea') {
        html += '<textarea name="' + f.key + '" rows="' + (f.key === 'desc' || f.key === 'summary' || f.key === 'a' ? 4 : 3) + '">' + esc(v) + '</textarea>';
      } else if (f.type === 'select') {
        html += '<select name="' + f.key + '">' + (f.required ? '' : '<option value="">— 不填 —</option>') +
          f.options.map(function (o) { return '<option value="' + esc(o.v) + '"' + (String(v) === String(o.v) ? ' selected' : '') + '>' + esc(o.l) + '</option>'; }).join('') + '</select>';
      } else if (f.type === 'bool') {
        html += '<span class="chk"><input type="checkbox" name="' + f.key + '"' + (v ? ' checked' : '') + '> 启用</span>';
      } else if (f.type === 'tags') {
        html += '<input type="text" name="' + f.key + '" value="' + esc(Array.isArray(v) ? v.join(', ') : (v || '')) + '" placeholder="逗号分隔">';
      } else {
        html += '<input type="' + (f.type === 'number' ? 'number' : 'text') + '" step="any" name="' + f.key + '" value="' + esc(v === undefined || v === null ? '' : v) + '">';
      }
      html += '</div>';
    });
    html += '</div><div class="form-err" id="collErr"></div><div class="form-foot">' +
      '<button class="btn btn-zhu" type="submit">保存</button><button class="btn btn-ghost" type="button" onclick="AdminUI.closeModal()">取消</button></div></form>';
    openModal(rec ? ('编辑 · ' + s.title + (rec.name ? '（' + rec.name + '）' : '')) : '新增 · ' + s.title, html);
    $('#collForm').addEventListener('submit', function (ev) {
      ev.preventDefault();
      var f = ev.target;
      var body = {};
      s.fields.forEach(function (fd) {
        if (fd.type === 'bool') { body[fd.key] = !!f[fd.key].checked; return; }
        var val = f[fd.key].value;
        if (fd.type === 'tags') body[fd.key] = val;
        else body[fd.key] = val;
      });
      var path = '/admin/' + key + (rec ? '/' + encodeURIComponent(String(rec[idField])) : '');
      api(rec ? 'PUT' : 'POST', path, body).then(function (r) {
        if (!r.ok) { $('#collErr').textContent = r.msg || '保存失败'; return; }
        closeModal();
        toast(rec ? '已保存，公开端即时生效' : '已新增：' + r.id);
        viewColl(key);
      }).catch(function () { $('#collErr').textContent = '网络异常'; });
    });
  }
  function delColl(key, id) {
    var s = SCHEMAS[key];
    if (!confirm('确认删除该' + s.title + '记录（' + id + '）？删除后公开端立即不可见。')) return;
    api('DELETE', '/admin/' + key + '/' + encodeURIComponent(id)).then(function (r) {
      toast(r.ok ? '已删除' : (r.msg || '删除失败'), !r.ok);
      viewColl(key);
    });
  }

  /* ---------- 对接登记 ---------- */
  function contactsTable(list, compact) {
    if (!list || !list.length) return '<div class="empty">暂无登记</div>';
    return '<table class="tbl"><thead><tr><th>时间</th><th>单位/姓名</th><th>电话</th>' + (compact ? '' : '<th>意向标的</th><th>说明</th>') + '<th>状态</th></tr></thead><tbody>' +
      list.map(function (c) {
        return '<tr><td class="mono">' + esc((c.created_at || '').slice(5)) + '</td><td>' + esc(c.org) + '</td><td class="mono">' + esc(c.tel) + '</td>' +
          (compact ? '' : '<td>' + esc(c.pid || '—') + '</td><td style="max-width:260px">' + esc(c.msg || '') + '</td>') +
          '<td>' + (compact ? '<span class="pill ' + (c.status === '新' ? 'pill-r' : 'pill-g') + '">' + esc(c.status) + '</span>' :
            '<select onchange="AdminUI.setContactStatus(' + c.id + ',this.value)" style="padding:4px 8px;border:1px solid var(--line);border-radius:6px">' +
            ['新', '跟进中', '已对接', '已关闭'].map(function (st) { return '<option' + (c.status === st ? ' selected' : '') + '>' + st + '</option>'; }).join('') + '</select>') + '</td></tr>';
      }).join('') + '</tbody></table>';
  }
  function viewContacts() {
    setTitle('对接登记', '公开端“预约看地 / 投资对接”提交的工单');
    api('GET', '/admin/contacts').then(function (r) {
      if (!r.ok) return;
      $('#pageBody').innerHTML = '<div class="panel"><h3>对接工单<em>' + r.list.length + ' 条 · 按时间倒序</em></h3>' + contactsTable(r.list, false) + '</div>';
    });
  }

  /* ---------- 用户管理 ---------- */
  function viewUsers() {
    if (!USER || USER.role !== 'admin') { toast('需要管理员权限', true); location.hash = '#/overview'; return; }
    setTitle('用户管理', '管理员可管理全部内容与用户；内容编辑仅可管理内容');
    api('GET', '/admin/users').then(function (r) {
      if (!r.ok) return;
      $('#pageBody').innerHTML =
        '<div class="tbl-bar"><span class="cnt">共 ' + r.list.length + ' 个账号</span><button class="btn btn-zhu btn-sm" style="margin-left:auto" onclick="AdminUI.editUser(null)">＋ 新增用户</button></div>' +
        '<div class="panel" style="padding:0"><table class="tbl"><thead><tr><th>ID</th><th>用户名</th><th>显示名称</th><th>角色</th><th>创建时间</th><th style="width:130px">操作</th></tr></thead><tbody>' +
        r.list.map(function (u) {
          return '<tr><td class="mono">' + u.id + '</td><td>' + esc(u.username) + '</td><td>' + esc(u.display || '—') + '</td>' +
            '<td><span class="pill ' + (u.role === 'admin' ? 'pill-r' : 'pill-g') + '">' + (u.role === 'admin' ? '管理员' : '内容编辑') + '</span></td>' +
            '<td class="mono">' + esc(u.created_at) + '</td>' +
            '<td class="actions"><button class="btn btn-ghost btn-sm" onclick="AdminUI.editUser(' + u.id + ')">编辑</button>' +
            (u.username !== USER.username ? '<button class="btn btn-danger btn-sm" onclick="AdminUI.delUser(' + u.id + ')">删除</button>' : '') + '</td></tr>';
        }).join('') + '</tbody></table></div>';
    });
  }
  function editUser(id) {
    var u = null;
    api('GET', '/admin/users').then(function (r) {
      if (id) u = r.list.filter(function (x) { return x.id === id; })[0];
      var html = '<form id="userForm"><div class="form-grid">' +
        '<div class="f"><label>用户名<i>*</i></label><input required name="username" value="' + esc(u ? u.username : '') + '"' + (u ? ' disabled' : '') + '></div>' +
        '<div class="f"><label>显示名称</label><input name="display" value="' + esc(u ? u.display : '') + '"></div>' +
        '<div class="f"><label>角色</label><select name="role"><option value="editor"' + (u && u.role !== 'admin' ? ' selected' : '') + '>内容编辑</option><option value="admin"' + (u && u.role === 'admin' ? ' selected' : '') + '>管理员</option></select></div>' +
        '<div class="f"><label>密码' + (u ? '（留空不修改）' : '<i>*</i>') + '</label><input type="password" name="password" ' + (u ? '' : 'required') + ' placeholder="至少 8 位"></div>' +
        '</div><div class="form-err" id="userErr"></div><div class="form-foot"><button class="btn btn-zhu" type="submit">保存</button>' +
        '<button class="btn btn-ghost" type="button" onclick="AdminUI.closeModal()">取消</button></div></form>';
      openModal(u ? '编辑用户 · ' + u.username : '新增用户', html);
      $('#userForm').addEventListener('submit', function (ev) {
        ev.preventDefault();
        var f = ev.target;
        api(u ? 'PUT' : 'POST', '/admin/users' + (u ? '/' + u.id : ''), {
          username: f.username.value.trim(), display: f.display.value.trim(),
          role: f.role.value, password: f.password.value || undefined
        }).then(function (r) {
          if (!r.ok) { $('#userErr').textContent = r.msg || '保存失败'; return; }
          closeModal();
          toast('用户已保存');
          viewUsers();
        });
      });
    });
  }
  function delUser(id) {
    if (!confirm('确认删除该用户？其所有会话将立即失效。')) return;
    api('DELETE', '/admin/users/' + id).then(function (r) {
      toast(r.ok ? '已删除' : (r.msg || '删除失败'), !r.ok);
      viewUsers();
    });
  }

  /* ---------- 站点设置 ---------- */
  function viewSettings() {
    if (!USER || USER.role !== 'admin') { toast('需要管理员权限', true); location.hash = '#/overview'; return; }
    setTitle('站点设置', '保存后公开端即时生效');
    api('GET', '/admin/meta').then(function (r) {
      if (!r.ok) return;
      META = r.meta || {};
      $('#pageBody').innerHTML = '<div class="panel" style="max-width:640px"><h3>站点信息<em>公开端顶部与服务热线显示</em></h3>' +
        '<form id="metaForm"><div class="form-grid">' +
        '<div class="f full"><label>服务热线</label><input name="hotline" value="' + esc(META.hotline || '') + '" placeholder="如 028-8888 6666（对外公开）"><div class="hint">留空则公开端显示“正式上线后接入”</div></div>' +
        '<div class="f full"><label>版本标识</label><input name="version" value="' + esc(META.version || '') + '" placeholder="如 试点演示版 v1.1"></div>' +
        '<div class="f full"><label>数据口径说明</label><input name="dataAsOf" value="' + esc(META.dataAsOf || '') + '" placeholder="如 演示口径：模拟推进至 2027 年 9 月"></div>' +
        '</div><div class="form-foot"><button class="btn btn-zhu" type="submit">保存设置</button></div></form></div>';
      $('#metaForm').addEventListener('submit', function (ev) {
        ev.preventDefault();
        var f = ev.target;
        api('PUT', '/admin/meta', { hotline: f.hotline.value.trim(), version: f.version.value.trim(), dataAsOf: f.dataAsOf.value.trim() })
          .then(function (r) { toast(r.ok ? '设置已保存，公开端即时生效' : (r.msg || '保存失败'), !r.ok); });
      });
    });
  }

  /* ---------- 弹窗 / 公共 ---------- */
  function openModal(title, bodyHtml) {
    $('#adminModalTitle').textContent = title;
    $('#adminModalBody').innerHTML = bodyHtml;
    $('#adminModalMask').classList.add('show');
  }
  function closeModal() { $('#adminModalMask').classList.remove('show'); }

  /* ---------- 启动 ---------- */
  function boot() {
    if (!TOKEN) {
      api('GET', '/auth/status').then(function (r) {
        renderAuth(r.setup ? 'login' : 'setup');
      }).catch(function () { renderAuth('login'); });
      return;
    }
    api('GET', '/admin/schema').then(function (r) {
      if (!r.ok) return;
      SCHEMAS = r.schemas;
      renderShell();
      api('GET', '/admin/overview').then(function (o) {
        if (o.ok) {
          BADGES = { pendingDemands: o.counts.pendingDemands, newContacts: o.counts.newContacts };
          var side = document.querySelector('.side');
          if (side) renderShell();
        }
      });
    }).catch(function (e) {
      if (e.message === 'UNAUTHORIZED') return;
      toast('无法连接后端服务', true);
    });
  }

  window.addEventListener('hashchange', function () { if (USER) route(); else renderAuth('login'); });
  window.AdminUI = {
    logout: function () {
      api('POST', '/auth/logout').catch(function () {});
      TOKEN = ''; USER = null;
      localStorage.removeItem('rong_admin_token');
      localStorage.removeItem('rong_admin_user');
      location.hash = '#/';
      renderAuth('login');
    },
    refresh: function () { route(); toast('已刷新'); },
    closeModal: closeModal,
    editColl: editColl,
    delColl: delColl,
    filterColl: function (key, kw) { drawCollTable(key, kw); },
    setDemandStatus: function (id, status) {
      var rec = (LIST_CACHE.demands || []).filter(function (d) { return d.id === id; })[0];
      if (!rec) return;
      api('PUT', '/admin/demands/' + encodeURIComponent(id), Object.assign({}, rec, { status: status })).then(function (r) {
        if (!r.ok) return toast(r.msg || '操作失败', true);
        toast(status === '已发布' ? '需求已发布，公开端即时可见' : '已驳回');
        route();
      });
    },
    setContactStatus: function (id, status) {
      api('PUT', '/admin/contacts/' + id, { status: status }).then(function (r) {
        if (!r.ok) toast(r.msg || '更新失败', true);
      });
    },
    editUser: editUser,
    delUser: delUser
  };
  boot();
})();
