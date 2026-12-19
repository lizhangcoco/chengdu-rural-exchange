/* ============================================================
   招商综合服务平台 · 前端应用逻辑
   纯静态单页应用：hash 路由 + 原生 JS，无外部依赖
   ============================================================ */
(function () {
  'use strict';
  var D = window.DATA;
  var $ = function (sel, root) { return (root || document).querySelector(sel); };

  /* ---------- 常量与工具 ---------- */
  var INVESTORS = 128; /* 投资人库（演示口径） */
  var PATHS = {
    '闲置校舍': '确权核实 → 民主决议 → 整体包装（实景采集）→ 进场挂牌 / 合作运营 → 签约鉴证',
    '养殖场房': '用途核实 → 改造方案评估 → 加工/仓储类招商 → 进场网络竞价 → 鉴证 + 融资对接',
    '土地经营权': '集中整合连片 → 统一挂牌 → 网络竞价 → 示范文本签约 → 鉴证 + 续租台账管理',
    '林权': '勘界确权 → 生态约束核实 → 规范流转程序 → 进场交易 → 林下经济招商',
    '水域滩涂': '养殖权核定 → 公开竞价（防低价发包、人情发包）→ 生态养殖准入 → 鉴证',
    '集体建设用地': '入市条件核实 → 入市交易 / 作价入股（双通道）→ 股权可流转、可退出',
    '片区开发': '多村联合 → 整体策划包装 → 片区招商推介 → 合作签约 → 收益分成机制',
    '临街商铺': '集中登记 → 分间评估 → 集中招租 / 分间竞价 → 统一签约 → 租金归集监管',
    '股权合作': '方案编制 → 价值认定（评估/竞价）→ 作价入股 → 股权登记与流转',
    '闲置用房': '权属核实 → 民主决议 → 进场招租 → 统一签约 → 履约跟踪',
    '闲置粮库': '移交确权 → 改造评估 → 功能业态招商 → 进场竞价 → 鉴证',
    '集体物业': '权属核实 → 业态策划 → 进场招租/竞价 → 统一运营 → 收益归集'
  };

  function bizOf(id) { for (var i = 0; i < D.biz.length; i++) { if (D.biz[i].id === id) return D.biz[i]; } return D.biz[0]; }
  function streetOf(id) { for (var i = 0; i < D.streets.length; i++) { if (D.streets[i].id === id) return D.streets[i]; } return null; }
  function statusOf(s) { for (var i = 0; i < D.statuses.length; i++) { if (D.statuses[i].id === s) return D.statuses[i]; } return D.statuses[0]; }
  function projOf(id) { for (var i = 0; i < D.projects.length; i++) { if (D.projects[i].id === id) return D.projects[i]; } return null; }
  function policyOf(id) { for (var i = 0; i < D.policies.length; i++) { if (D.policies[i].id === id) return D.policies[i]; } return null; }
  function sum(arr, fn) { var t = 0; for (var i = 0; i < arr.length; i++) t += fn(arr[i]); return t; }

  var KPI = (function () {
    var je = sum(D.streets, function (s) { return s.stats.je; });
    var zs = sum(D.streets, function (s) { return s.stats.zs; });
    var prem = D.results.filter(function (r) { return r.premium !== '—'; });
    var yj = sum(prem, function (r) { return parseFloat(r.premium); }) / prem.length;
    return {
      rk: D.projects.length,
      ready: D.projects.filter(function (p) { return p.status === 'ready'; }).length,
      open: D.projects.filter(function (p) { return p.status === 'open'; }).length,
      hold: D.projects.filter(function (p) { return p.status === 'hold'; }).length,
      listed: D.listings.length,
      cj: D.results.length,
      je: Math.round(je * 10) / 10,
      zs: Math.round(zs * 10) / 10,
      yj: Math.round(yj * 10) / 10,
      investors: INVESTORS,
      agencies: D.agencies.length
    };
  })();

  function bizTag(b) { var z = bizOf(b); return '<span class="tag tag-biz" style="background:' + z.color + '">' + z.name + '</span>'; }
  function statusTag(s) { var z = statusOf(s); return '<span class="proj-status ' + z.id + '">' + z.name + '</span>'; }
  function locOf(p) { var s = streetOf(p.street); return (s ? s.name : '') + ' · ' + p.village; }
  function contactLine(p) {
    var s = streetOf(p.street);
    return '属地联络员：' + (s ? s.name : '') + '（试点联络员）<br>项目对接：天府新区分公司 服务专员<br>服务热线：' + (D.meta.hotline || '正式上线后接入');
  }

  /* ---------- 弹窗 / 提示 ---------- */
  function ensureChrome() {
    if ($('#modalMask')) return;
    var mask = document.createElement('div');
    mask.className = 'modal-mask'; mask.id = 'modalMask';
    mask.innerHTML = '<div class="modal"><div class="modal-head"><h3 id="modalTitle"></h3><button class="modal-close" onclick="App.closeModal()">×</button></div><div class="modal-body" id="modalBody"></div></div>';
    document.body.appendChild(mask);
    var toast = document.createElement('div');
    toast.className = 'toast'; toast.id = 'toast';
    document.body.appendChild(toast);
    mask.addEventListener('click', function (e) { if (e.target === mask) App.closeModal(); });
  }
  function openModal(title, bodyHtml) {
    ensureChrome();
    $('#modalTitle').textContent = title;
    $('#modalBody').innerHTML = bodyHtml;
    $('#modalMask').classList.add('show');
  }
  function showToast(msg) {
    ensureChrome();
    var t = $('#toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(showToast._t);
    showToast._t = setTimeout(function () { t.classList.remove('show'); }, 3200);
  }

  /* ---------- 地图状态 ---------- */
  var M = {
    mode: 'overview',       /* overview | region | industry | site | chain */
    street: null,
    project: null,
    biz: 'all',
    layers: { carriers: true, heat: false, water: true, poi: true },
    heatDim: 'rk',          /* rk | je | zs | yj | biz */
    chain: 'fa',
    chainNode: null,
    zoom: { s: 1, cx: 500, cy: 340 },
    site: { biz: 'all', scale: 'all', budget: 'all', asset: 'all', matches: null }
  };

  /* ---------- 地图 SVG 构建 ---------- */
  function decorSvg() {
    var m = D.mapDecor;
    var s = '';
    if (M.layers.water) {
      s += '<path d="' + m.mountain + '" fill="url(#mtnHatch)" stroke="none"/>';
      s += '<text class="mtn-label" x="862" y="330">龙泉山城市森林公园</text>';
      s += '<path d="' + m.roadMain + '" fill="none" stroke="#E0D9C2" stroke-width="11" stroke-linecap="round"/>';
      s += '<path d="' + m.roadMain + '" fill="none" stroke="#CFC7AC" stroke-width="1.4" stroke-dasharray="9 8"/>';
      s += '<path d="' + m.roadSecond + '" fill="none" stroke="#E6E0CC" stroke-width="8" stroke-linecap="round"/>';
      s += '<path d="' + m.river + '" fill="none" stroke="#A9C9CD" stroke-width="7" stroke-linecap="round" opacity=".75"/>';
      s += '<ellipse cx="' + m.lake.cx + '" cy="' + m.lake.cy + '" rx="' + m.lake.rx + '" ry="' + m.lake.ry + '" fill="#A9C9CD" opacity=".8" stroke="#8FB6BB" stroke-width="2"/>';
      s += '<text class="water-label" x="418" y="252">鹿溪河</text>';
    }
    if (M.layers.poi) {
      m.pois.forEach(function (p) {
        if (p.vertical) return;
        s += '<text class="poi-text" x="' + p.x + '" y="' + p.y + '">' + p.name + '</text>';
      });
    }
    return s;
  }

  function zonesSvg() {
    var s = '';
    D.streets.forEach(function (st) {
      var cls = 'zone' + (M.street === st.id ? ' selected' : '') + (st.pilot ? ' pilot-zone' : '');
      var fill = '#EBE6D5';
      if (M.layers.heat) {
        if (M.heatDim === 'biz') {
          var db = dominantBiz(st.id);
          fill = db ? hexRgba(bizOf(db).color, 0.4) : '#EBE6D5';
        } else {
          var meta = heatStats()[M.heatDim];
          var val = M.heatDim === 'yj' ? (st.stats.yj || 0) : st.stats[M.heatDim];
          var rgb = M.heatDim === 'yj' ? '178,66,46' : '23,80,65';
          fill = 'rgba(' + rgb + ',' + (0.1 + Math.min(1, val / meta.max) * 0.55).toFixed(2) + ')';
        }
      }
      s += '<path class="' + cls + '" data-zone="' + st.id + '" d="' + st.path + '" style="fill:' + fill + '"/>';
      s += '<text class="zone-label" x="' + st.label.x + '" y="' + (st.label.y - 10) + '">' + st.name.replace('街道', '') + '</text>';
      s += '<text class="zone-count" x="' + st.label.x + '" y="' + (st.label.y + 8) + '">入库 ' + st.stats.rk + ' · 成交 ' + st.stats.cj + '</text>';
      if (st.pilot) {
        s += '<rect x="' + (st.label.x - 34) + '" y="' + (st.label.y + 15) + '" width="68" height="17" rx="3" fill="#B2422E" pointer-events="none"/>';
        s += '<text class="pilot-badge-text" x="' + st.label.x + '" y="' + (st.label.y + 27) + '">试点街道</text>';
      }
    });
    return s;
  }

  function markerShape(p, sel) {
    var c = bizOf(p.biz).color;
    var inner = '';
    if (p.status === 'open') {
      inner = '<rect x="-7" y="-7" width="14" height="14" rx="2" transform="rotate(45)" fill="#fff" stroke="' + c + '" stroke-width="3" pointer-events="none"/>';
    } else if (p.status === 'hold') {
      inner = '<rect x="-6" y="-6" width="12" height="12" rx="2" fill="#8A857A" stroke="#fff" stroke-width="1.6" opacity=".8" pointer-events="none"/>';
    } else {
      inner = '<circle class="core" r="7" fill="' + c + '" pointer-events="none"/>' + (p.traded ? '<path d="M-3.4,0.2 L-1,2.8 L3.6,-2.4" stroke="#fff" stroke-width="2.2" fill="none" stroke-linecap="round" pointer-events="none"/>' : '<circle r="2.6" fill="#fff" pointer-events="none"/>');
    }
    return inner + '<circle class="ring" r="13"/>';
  }

  function markersSvg() {
    if (!M.layers.carriers) return '';
    var s = '';
    D.projects.forEach(function (p) {
      var dim = false;
      if (M.mode === 'industry' && M.biz !== 'all' && p.biz !== M.biz) dim = true;
      if (M.mode !== 'site' && M.street && p.street !== M.street) dim = true;
      if (M.mode === 'site' && M.site.matches && M.site.matches.indexOf(p) < 0) dim = true;
      var sel = M.project === p.id ? ' sel' : '';
      s += '<g class="marker' + (dim ? ' dim' : '') + sel + '" data-marker="' + p.id + '" transform="translate(' + p.x + ',' + p.y + ')">' + markerShape(p, sel) + '<circle r="15" fill="rgba(0,0,0,0)" pointer-events="all"/></g>';
    });
    return s;
  }

  function buildMapSVG() {
    var vb = viewBoxStr();
    return '<svg id="mapSvg" viewBox="' + vb + '" preserveAspectRatio="xMidYMid meet">' +
      '<defs><pattern id="mtnHatch" patternUnits="userSpaceOnUse" width="9" height="9" patternTransform="rotate(45)">' +
      '<rect width="9" height="9" fill="#EDE9DA"/><line x1="0" y1="0" x2="0" y2="9" stroke="#C4CBA4" stroke-width="2.4"/></pattern></defs>' +
      decorSvg() + zonesSvg() + markersSvg() + '</svg>';
  }
  function viewBoxStr() {
    var w = 1000 / M.zoom.s, h = 680 / M.zoom.s;
    return (M.zoom.cx - w / 2) + ' ' + (M.zoom.cy - h / 2) + ' ' + w + ' ' + h;
  }

  /* ---------- 分析图层工具 ---------- */
  function heatStats() {
    return {
      rk: { label: '入库项目数', max: 23, unit: '宗' },
      je: { label: '累计成交金额', max: 88, unit: '万元' },
      zs: { label: '集体增收', max: 44.2, unit: '万元' },
      yj: { label: '平均溢价率', max: 11.2, unit: '%' }
    };
  }
  function hexRgba(hex, a) {
    var r = parseInt(hex.slice(1, 3), 16), g = parseInt(hex.slice(3, 5), 16), b = parseInt(hex.slice(5, 7), 16);
    return 'rgba(' + r + ',' + g + ',' + b + ',' + a + ')';
  }
  function dominantBiz(streetId) {
    var counts = {}, best = null, n = 0;
    D.projects.forEach(function (p) { if (p.street === streetId) { counts[p.biz] = (counts[p.biz] || 0) + 1; } });
    Object.keys(counts).forEach(function (b) { if (counts[b] > n) { n = counts[b]; best = b; } });
    return best;
  }
  function heatLegendHtml() {
    if (!M.layers.heat) return '<p style="font-size:11px;color:var(--ink-faint);margin-left:20px">勾选后按所选指标对街道分区块着色</p>';
    if (M.heatDim === 'biz') {
      var s = '<div style="margin-left:20px">';
      D.biz.forEach(function (b) { s += '<span style="display:inline-flex;align-items:center;gap:4px;font-size:11px;color:var(--ink-soft);margin:2px 8px 2px 0"><span style="width:9px;height:9px;border-radius:2px;background:' + b.color + ';opacity:.5;display:inline-block"></span>' + b.name + '</span>'; });
      return s + '</div>';
    }
    var meta = heatStats()[M.heatDim];
    return '<p style="font-size:11px;color:var(--ink-faint);margin-left:20px">色越深数值越高 · 参考上限 ' + meta.max + ' ' + meta.unit + '</p>';
  }
  function bizStructureHtml(streetId, ps) {
    if (!ps.length) return '<p class="mp-desc">本街道暂无入库标的。</p>';
    var counts = {};
    ps.forEach(function (p) { counts[p.biz] = (counts[p.biz] || 0) + 1; });
    var total = ps.length, segs = '', legend = '';
    D.biz.forEach(function (b) {
      var c = counts[b.id] || 0;
      if (!c) return;
      segs += '<span class="biz-seg" style="width:' + (c / total * 100).toFixed(1) + '%;background:' + b.color + '" title="' + b.name + ' ' + c + ' 宗"></span>';
      legend += '<span class="bl-item"><span class="bl-dot" style="background:' + b.color + '"></span>' + b.name + ' ' + c + '</span>';
    });
    var dom = dominantBiz(streetId);
    var missing = D.biz.filter(function (b) { return !counts[b.id]; }).map(function (b) { return b.name; });
    return '<div class="biz-bar">' + segs + '</div><div class="biz-bar-legend">' + legend + '</div>' +
      '<p class="mp-desc">主导业态：<b style="color:var(--pine-deep)">' + bizOf(dom).name + '</b>（' + counts[dom] + ' 宗）' + (missing.length ? '；结构短板：' + missing.join('、') + ' 暂无标的。' : '。') + '</p>';
  }

  /* ---------- 产业链图谱 ---------- */
  function chainOf(id) { for (var i = 0; i < D.chains.length; i++) { if (D.chains[i].id === id) return D.chains[i]; } return D.chains[0]; }
  function buildChainSVG() {
    var ch = chainOf(M.chain);
    var n = ch.nodes.length;
    var s = '<svg viewBox="0 0 1000 330">';
    s += '<defs><marker id="cnArrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0,0 L10,5 L0,10 z" fill="#B9B29A"/></marker></defs>';
    var zones = [['上 游', 20, 335], ['中 游', 335, 655], ['下 游', 655, 975]];
    zones.forEach(function (z, i) {
      s += '<rect x="' + z[1] + '" y="44" width="' + (z[2] - z[1]) + '" height="256" rx="12" fill="' + (i % 2 ? '#EDE7D6' : '#F1ECDC') + '"/>';
      s += '<text class="chain-zone-label" x="' + ((z[1] + z[2]) / 2) + '" y="28">' + z[0] + '</text>';
    });
    var step = n > 1 ? 830 / (n - 1) : 0;
    ch.nodes.forEach(function (nd, i) {
      var cx = 85 + i * step, cy = 172;
      var sel = M.chainNode === i;
      s += '<g data-cnode="' + i + '" style="cursor:pointer">';
      s += '<rect class="cn-rect ' + nd.status + (sel ? ' sel' : '') + '" x="' + (cx - 66) + '" y="' + (cy - 38) + '" width="132" height="76" rx="10"/>';
      s += '<text class="cn-name' + (nd.status === 'missing' ? ' m' : '') + '" x="' + cx + '" y="' + (cy - 6) + '">' + nd.name + '</text>';
      var sub = nd.status === 'built' ? '已布局 · ' + (nd.projects || []).length + ' 宗标的' : (nd.status === 'weak' ? '薄弱环节 · 待补强' : '缺失环节 · 招商机会');
      s += '<text class="cn-sub' + (nd.status === 'missing' ? ' m' : '') + '" x="' + cx + '" y="' + (cy + 16) + '">' + sub + '</text>';
      s += '</g>';
      if (i < n - 1) {
        s += '<line class="cn-arrow" x1="' + (cx + 68) + '" y1="' + cy + '" x2="' + (cx + step - 70) + '" y2="' + cy + '" marker-end="url(#cnArrow)"/>';
      }
    });
    s += '<text x="500" y="320" text-anchor="middle" font-size="11" fill="#8A8F87">' + ch.name + ' · 点击环节节点查看承载标的与补链招商提示</text>';
    return s + '</svg>';
  }
  function chainPosHtml(p) {
    var hits = [];
    D.chains.forEach(function (ch) {
      ch.nodes.forEach(function (nd, i) {
        if ((nd.projects || []).indexOf(p.id) >= 0) hits.push({ ch: ch, nd: nd, i: i });
      });
    });
    if (!hits.length) return '';
    var s = '<h4>产业链定位</h4><div style="line-height:2.2">';
    hits.forEach(function (h) {
      s += '<span class="policy-chip" onclick="App.gotoChainNode(\'' + h.ch.id + '\',' + h.i + ')">▸ ' + h.ch.name + ' · ' + h.nd.name + '</span>';
    });
    return s + '</div>';
  }

  /* ---------- 地图：侧栏 / 面板 ---------- */
  function legendHtml() {
    var s = '<div class="legend-block"><h5>业态（颜色）</h5>';
    D.biz.forEach(function (b) {
      var n = D.projects.filter(function (p) { return p.biz === b.id; }).length;
      s += '<div class="legend-row"><span class="legend-dot" style="background:' + b.color + '"></span>' + b.name + '<span style="margin-left:auto;color:var(--ink-faint)">' + n + ' 宗</span></div>';
    });
    s += '</div><div class="legend-block"><h5>入库状态（形状）</h5>';
    D.statuses.forEach(function (st) { s += '<div class="legend-row">' + shapeIcon(st.id) + st.name + '<span style="margin-left:auto;color:var(--ink-faint)">' + st.hint + '</span></div>'; });
    s += '</div>';
    return s;
  }
  function shapeIcon(id) {
    if (id === 'open') return '<span style="width:11px;height:11px;flex-shrink:0;display:inline-block;border:3px solid #B2422E;background:#fff;transform:rotate(45deg);margin:0 3px"></span>';
    if (id === 'hold') return '<span style="width:11px;height:11px;flex-shrink:0;display:inline-block;background:#8A857A;border-radius:2px;margin:0 3px"></span>';
    return '<span style="width:11px;height:11px;flex-shrink:0;display:inline-block;background:#3F7D4E;border-radius:50%;margin:0 3px"></span>';
  }

  function renderMapAside() {
    var el = $('#mapAside'); if (!el) return;
    var s = '';
    if (M.mode === 'chain') {
      s += '<h4>产业链图谱（选链）</h4>';
      D.chains.forEach(function (ch) {
        var cnt = ch.nodes.filter(function (n) { return n.status === 'built'; }).length;
        s += '<div class="street-item' + (M.chain === ch.id ? ' active' : '') + '" onclick="App.chainSelect(\'' + ch.id + '\')"><b>' + ch.name + '</b><span class="cnt">已布局 ' + cnt + ' 环</span></div>';
      });
      s += '<div class="legend-block"><h5>环节状态</h5>' +
        '<div class="legend-row"><span style="width:11px;height:11px;border-radius:2px;background:#175041;display:inline-block;flex-shrink:0"></span>已布局（标的齐备）</div>' +
        '<div class="legend-row"><span style="width:11px;height:11px;border-radius:2px;background:#96762A;display:inline-block;flex-shrink:0"></span>薄弱环节（待补强）</div>' +
        '<div class="legend-row"><span style="width:11px;height:11px;border-radius:2px;background:#fff;border:2px dashed #B2422E;display:inline-block;flex-shrink:0"></span>缺失环节（招商机会）</div></div>';
      s += '<div class="legend-block"><h5>图谱用法</h5><p style="font-size:12px;color:var(--ink-soft);line-height:1.8">点击图中环节节点，右侧显示环节定位、承载标的与补链招商提示；虚线节点为优先招商切入点。图谱与项目库双向联动，项目详情页可跳转到所属环节。</p></div>';
      el.innerHTML = s;
      return;
    }
    if (M.mode === 'site') {
      s += '<h4>智慧选址（按条件匹配）</h4><div class="site-form">' +
        '<div class="sf-field"><label>意向业态</label><select id="sfBiz"><option value="all">全部业态</option>' +
        D.biz.map(function (b) { return '<option value="' + b.id + '">' + b.name + '</option>'; }).join('') + '</select></div>' +
        '<div class="sf-field"><label>载体规模</label><select id="sfScale"><option value="all">不限</option><option value="s">小型（≤1,000 ㎡ / ≤100 亩）</option><option value="m">中型（1,000–5,000 ㎡ / 100–500 亩）</option><option value="l">大型/连片（＞5,000 ㎡ / ＞500 亩）</option></select></div>' +
        '<div class="sf-field"><label>投资预算</label><select id="sfBudget"><option value="all">不限</option><option value="a">100 万元以下</option><option value="b">100–500 万元</option><option value="c">500 万元以上</option></select></div>' +
        '<div class="sf-field"><label>标的类型</label><select id="sfAsset"><option value="all">全部品种</option><option>土地经营权</option><option>养殖场房</option><option>闲置校舍</option><option>临街商铺</option><option>林权</option><option>水域滩涂</option><option>集体建设用地</option><option>片区开发</option><option>股权合作</option><option>集体物业</option></select></div>' +
        '<button class="btn btn-zhu btn-block btn-sm" onclick="App.runSiteFilter()">开始匹配</button>' +
        '<div class="sf-result" id="sfResults"></div></div>';
    } else {
      s += '<h4>街道导航（选区域）</h4><div class="street-list">';
      var all = '<div class="street-item' + (M.street ? '' : ' active') + '" onclick="App.selectStreet(null)"><b>全部街道</b><span class="cnt">' + D.projects.length + ' 宗</span></div>';
      D.streets.forEach(function (st) {
        s += '<div class="street-item' + (M.street === st.id ? ' active' : '') + '" onclick="App.selectStreet(\'' + st.id + '\')"><b>' + st.name.replace('街道', '') + '</b>' + (st.pilot ? '<span class="pilot-mark">试点</span>' : '') + '<span class="cnt">' + st.stats.rk + ' 宗</span></div>';
      });
      s = all + s + '</div>';
      if (M.mode === 'industry') {
        s += '<h4 style="margin-top:10px">业态图层（看产业）</h4><div class="legend-block" style="padding:10px 16px">' +
          '<div class="legend-row" style="cursor:pointer" onclick="App.setBiz(\'all\')"><span class="legend-dot" style="background:linear-gradient(90deg,#3F7D4E,#B2422E)"></span><b style="' + (M.biz === 'all' ? 'color:var(--pine-deep)' : '') + '">全部业态</b></div>' +
          D.biz.map(function (b) {
            return '<div class="legend-row" style="cursor:pointer" onclick="App.setBiz(\'' + b.id + '\')"><span class="legend-dot" style="background:' + b.color + '"></span><span style="' + (M.biz === b.id ? 'color:var(--pine-deep);font-weight:700' : '') + '">' + b.name + '</span></div>';
          }).join('') + '</div>';
      }
      s += legendHtml();
    }
    s += '<h4 style="margin-top:0;border-top:1px solid var(--line-soft)">分析图层</h4><div class="layer-toggles">' +
      '<label class="layer-tg"><input type="checkbox" ' + (M.layers.heat ? 'checked' : '') + ' onchange="App.toggleLayer(\'heat\',this)">启用热力 / 业态集聚分析</label>' +
      '<select onchange="App.heatDim(this.value)" style="width:calc(100% - 20px);margin:4px 0 6px 20px;padding:6px 8px;border:1px solid var(--line);border-radius:6px;background:var(--paper);font-size:12px;color:var(--ink-soft)">' +
      '<option value="rk"' + (M.heatDim === 'rk' ? ' selected' : '') + '>指标：入库项目数</option>' +
      '<option value="je"' + (M.heatDim === 'je' ? ' selected' : '') + '>指标：累计成交金额</option>' +
      '<option value="zs"' + (M.heatDim === 'zs' ? ' selected' : '') + '>指标：集体增收</option>' +
      '<option value="yj"' + (M.heatDim === 'yj' ? ' selected' : '') + '>指标：平均溢价率</option>' +
      '<option value="biz"' + (M.heatDim === 'biz' ? ' selected' : '') + '>模式：主导业态集聚</option></select>' +
      heatLegendHtml() + '</div>';
    s += '<h4 style="margin-top:0;border-top:1px solid var(--line-soft)">图层开关</h4><div class="layer-toggles">' +
      '<label class="layer-tg"><input type="checkbox" ' + (M.layers.carriers ? 'checked' : '') + ' onchange="App.toggleLayer(\'carriers\',this)">项目点位</label>' +
      '<label class="layer-tg"><input type="checkbox" ' + (M.layers.water ? 'checked' : '') + ' onchange="App.toggleLayer(\'water\',this)">水系 · 道路 · 山体</label>' +
      '<label class="layer-tg"><input type="checkbox" ' + (M.layers.poi ? 'checked' : '') + ' onchange="App.toggleLayer(\'poi\',this)">功能区标注</label></div>';
    el.innerHTML = s;
    if (M.mode === 'site') {
      if ($('#sfBiz')) { $('#sfBiz').value = M.site.biz; $('#sfScale').value = M.site.scale; $('#sfBudget').value = M.site.budget; $('#sfAsset').value = M.site.asset; }
      if (M.site.matches) renderSiteResults();
    }
  }

  function renderSiteResults() {
    var box = $('#sfResults'); if (!box) return;
    var list = M.site.matches || [];
    var s = '<h6>共匹配 <b>' + list.length + '</b> 宗标的（点击查看）</h6>';
    list.slice(0, 8).forEach(function (p) {
      s += '<div class="match-item" onclick="App.mapSelect(\'' + p.id + '\')"><b>' + p.name + '</b><span>' + locOf(p) + ' · ' + p.area + (p.priceVal ? ' · ' + p.price : '') + '</span></div>';
    });
    if (list.length > 8) s += '<p style="font-size:11.5px;color:var(--ink-faint)">其余 ' + (list.length - 8) + ' 宗请进入招商项目库查看</p>';
    if (list.length) s += '<button class="btn btn-pine btn-sm btn-block" style="margin-top:8px" onclick="App.openContact(null,\'智慧选址批量对接\')">一键对接（批量意向登记）</button>';
    box.innerHTML = s;
  }

  function runSiteFilter() {
    M.site.biz = $('#sfBiz').value; M.site.scale = $('#sfScale').value;
    M.site.budget = $('#sfBudget').value; M.site.asset = $('#sfAsset').value;
    var list = D.projects.filter(function (p) {
      if (p.status === 'hold') return false;
      if (M.site.biz !== 'all' && p.biz !== M.site.biz) return false;
      if (M.site.asset !== 'all' && p.asset !== M.site.asset) return false;
      var v = p.areaVal, u = p.unit;
      if (M.site.scale !== 'all') {
        if (u === '亩') {
          if (M.site.scale === 's' && v > 100) return false;
          if (M.site.scale === 'm' && (v <= 100 || v > 500)) return false;
          if (M.site.scale === 'l' && v <= 500) return false;
        } else {
          if (M.site.scale === 's' && v > 1000) return false;
          if (M.site.scale === 'm' && (v <= 1000 || v > 5000)) return false;
          if (M.site.scale === 'l' && v <= 5000) return false;
        }
      }
      if (M.site.budget !== 'all') {
        var inv = p.invest ? parseFloat(String(p.invest).replace(/[^\d.]/g, '')) : 0;
        if (!inv) inv = (p.priceVal ? p.priceVal * 5 : 100);
        if (M.site.budget === 'a' && inv >= 100) return false;
        if (M.site.budget === 'b' && (inv < 100 || inv > 500)) return false;
        if (M.site.budget === 'c' && inv < 500) return false;
      }
      return true;
    });
    list.sort(function (a, b) { return b.watch - a.watch; });
    M.site.matches = list;
    renderSiteResults();
    renderMapStage();
    renderMapPanel();
  }

  function renderMapStage() {
    var wrap = $('#mapStageWrap'); if (!wrap) return;
    if (M.mode === 'chain') {
      wrap.innerHTML = buildChainSVG();
    } else {
      wrap.innerHTML = buildMapSVG() + '<div class="map-toolbar">' +
        '<button class="map-tool" onclick="App.zoom(1.3)" title="放大">＋</button>' +
        '<button class="map-tool" onclick="App.zoom(0.77)" title="缩小">－</button>' +
        '<button class="map-tool" onclick="App.zoomReset()" title="复位">⟲</button></div>' +
        '<div class="map-tooltip" id="mapTooltip"></div>';
    }
    if (wrap._wired) return;
    wrap._wired = true;
    wrap.addEventListener('click', function (e) {
      if (M.mode === 'chain') {
        var nd = e.target.closest('[data-cnode]');
        if (nd) App.chainNode(parseInt(nd.getAttribute('data-cnode'), 10));
        return;
      }
      var m = e.target.closest('.marker');
      if (m) { App.mapSelect(m.getAttribute('data-marker')); return; }
      var z = e.target.closest('[data-zone]');
      if (z) { App.selectStreet(z.getAttribute('data-zone')); return; }
    });
    wrap.addEventListener('mouseover', function (e) {
      if (M.mode === 'chain') return;
      var m = e.target.closest('.marker'); if (!m) return;
      var p = projOf(m.getAttribute('data-marker')); if (!p) return;
      var tooltip = $('#mapTooltip'); if (!tooltip) return;
      tooltip.innerHTML = '<b>' + p.name + '</b>' + locOf(p) + ' · ' + p.area + '<br>' + p.price + ' · ' + statusOf(p.status).name;
      tooltip.style.display = 'block';
    });
    wrap.addEventListener('mousemove', function (e) {
      var tooltip = $('#mapTooltip');
      if (!tooltip || tooltip.style.display !== 'block') return;
      var r = wrap.getBoundingClientRect();
      var x = e.clientX - r.left + 14, y = e.clientY - r.top + 14;
      if (x + 250 > r.width) x = r.width - 250;
      if (y + 90 > r.height) y = y - 100;
      tooltip.style.left = x + 'px'; tooltip.style.top = y + 'px';
    });
    wrap.addEventListener('mouseout', function (e) {
      if (e.target.closest && e.target.closest('.marker')) { var t = $('#mapTooltip'); if (t) t.style.display = 'none'; }
    });
    wrap.addEventListener('wheel', function (e) {
      if (M.mode === 'chain') return;
      e.preventDefault();
      App.zoom(e.deltaY < 0 ? 1.18 : 0.85);
    }, { passive: false });
  }

  function streetPanel(st) {
    var ps = D.projects.filter(function (p) { return p.street === st.id; });
    var s = '<div class="mp-head"><div class="mp-code">区域布局 · ' + st.name + (st.pilot ? '（试点）' : '') + '</div><div class="mp-name">' + st.name + ' · ' + st.type + '</div>' +
      '<div class="mp-tags">' + (st.pilot ? '<span class="tag" style="color:var(--zhu);border-color:rgba(178,66,46,.4)">试点街道</span>' : '') + '<span class="tag">' + st.focus + '</span></div></div>' +
      '<div class="mp-section"><h5>区域概览</h5><div class="mp-kv">' +
      '<dt>主导方向</dt><dd>' + st.direction + '</dd>' +
      '<dt>入库项目</dt><dd><b>' + st.stats.rk + '</b> 宗（可交易 ' + ps.filter(function (p) { return p.status === 'ready'; }).length + ' / 可招商 ' + ps.filter(function (p) { return p.status === 'open'; }).length + '）</dd>' +
      '<dt>累计成交</dt><dd><b>' + st.stats.cj + '</b> 宗 · ' + st.stats.je + ' 万元</dd>' +
      '<dt>集体增收</dt><dd><b>' + st.stats.zs + '</b> 万元（演示口径）</dd>' +
      '</div></div>' +
      '<div class="mp-section"><h5>业态结构分析</h5>' + bizStructureHtml(st.id, ps) + '</div>' +
      '<div class="mp-section"><h5>本区域标的（' + ps.length + '）</h5>';
    ps.forEach(function (p) {
      s += '<div class="match-item" onclick="App.mapSelect(\'' + p.id + '\')"><b>' + p.name + '</b><span>' + p.village + ' · ' + p.area + ' · ' + statusOf(p.status).name + '</span></div>';
    });
    s += '</div><div class="mp-actions"><button class="btn btn-pine btn-sm btn-block" onclick="location.hash=\'#/projects\'">进入项目库筛选本街道</button></div>';
    return s;
  }

  function projectPanel(p) {
    var s = '<div class="mp-head"><div class="mp-code">' + p.id + ' · ' + locOf(p) + '</div><div class="mp-name">' + p.name + '</div>' +
      '<div class="mp-tags">' + bizTag(p.biz) + '<span class="tag">' + p.asset + '</span>' + statusTag(p.status) + (p.traded ? '<span class="tag" style="color:var(--pine-2)">已有成交</span>' : '') + '</div></div>';
    s += '<div class="mp-section"><h5>地块信息</h5><div class="mp-kv">' +
      '<dt>权属单位</dt><dd>' + p.owner + '</dd>' +
      '<dt>面积规模</dt><dd><b>' + p.area + '</b></dd>' +
      '<dt>价格</dt><dd><b>' + p.price + '</b></dd>' +
      '<dt>期限</dt><dd>' + p.term + '</dd>' +
      '<dt>现状与规划</dt><dd>' + p.landuse + '</dd></div></div>';
    s += '<div class="mp-section"><h5>产业准入</h5><p class="mp-desc">' + p.access + '</p></div>';
    s += '<div class="mp-section"><h5>扶持政策（点击查看）</h5>';
    (p.policies || []).forEach(function (pid) {
      var po = policyOf(pid);
      if (po) s += '<span class="policy-chip" onclick="App.openPolicy(\'' + pid + '\')">▸ ' + po.title.replace(/（[^）]*）/, '').slice(0, 22) + '…</span>';
    });
    s += '<p style="font-size:11.5px;color:var(--ink-faint);margin-top:6px">同一页面聚合地块、准入、政策与联系人 —— “查政策”一步到位</p></div>';
    s += '<div class="mp-section"><h5>联系人</h5><div class="mp-contact"><div>' + contactLine(p) + '</div></div></div>';
    s += '<div class="mp-actions"><button class="btn btn-zhu btn-sm" style="flex:1" onclick="App.openContact(\'' + p.id + '\')">预约看地 / 对接</button>' +
      '<button class="btn btn-ghost btn-sm" onclick="location.hash=\'#/project/' + p.id + '\'">完整档案</button></div>';
    return s;
  }

  function renderMapPanel() {
    var el = $('#mapPanel'); if (!el) return;
    if (M.mode === 'chain') {
      var ch = chainOf(M.chain);
      var stMap = { built: ['已布局', 'var(--pine-2)'], weak: ['薄弱环节', 'var(--gold)'], missing: ['缺失 · 招商机会', 'var(--zhu)'] };
      if (M.chainNode !== null && ch.nodes[M.chainNode]) {
        var nd = ch.nodes[M.chainNode];
        var sm = stMap[nd.status];
        var pr = (nd.projects || []).map(function (id) { return projOf(id); }).filter(Boolean);
        var h = '<div class="mp-head"><div class="mp-code">产业链 · ' + ch.name + '</div><div class="mp-name">' + nd.name + '</div>' +
          '<div class="mp-tags"><span class="tag">' + ch.tag + '</span><span class="tag" style="color:' + sm[1] + ';border-color:currentColor">' + sm[0] + '</span></div></div>';
        h += '<div class="mp-section"><h5>环节定位</h5><p class="mp-desc">' + (nd.desc || '—') + '</p></div>';
        h += '<div class="mp-section"><h5>承载标的（' + pr.length + '）</h5>' +
          (pr.length ? pr.map(function (p) { return '<div class="match-item" onclick="App.mapSelect(\'' + p.id + '\')"><b>' + p.name + '</b><span>' + locOf(p) + ' · ' + p.area + '</span></div>'; }).join('') : '<p class="mp-desc">暂无直接承载标的，可从项目库或产业地图进入查看同类标的。</p>') + '</div>';
        if (nd.hint) h += '<div class="mp-section"><h5>招商提示</h5><div class="pd-note">' + nd.hint + '</div></div>';
        h += '<div class="mp-actions"><button class="btn btn-zhu btn-sm" style="flex:1" onclick="App.openContact(null,\'产业链补链对接 · ' + nd.name + '\')">补链对接登记</button>' +
          '<button class="btn btn-ghost btn-sm" onclick="App.chainNode(null)">链条总览</button></div>';
        el.innerHTML = h;
        return;
      }
      var cnt = { built: 0, weak: 0, missing: 0 };
      ch.nodes.forEach(function (x) { cnt[x.status]++; });
      var h2 = '<div class="mp-head"><div class="mp-code">产业链图谱</div><div class="mp-name">' + ch.name + '</div>' +
        '<div class="mp-tags"><span class="tag">' + ch.tag + '</span><span class="tag">' + ch.nodes.length + ' 个环节</span></div></div>';
      h2 += '<div class="mp-section"><h5>链条概览</h5><p class="mp-desc">' + ch.summary + '</p></div>';
      h2 += '<div class="mp-section"><h5>环节结构</h5><div class="biz-bar">' +
        '<span class="biz-seg" style="width:' + (cnt.built / ch.nodes.length * 100).toFixed(1) + '%;background:#175041"></span>' +
        '<span class="biz-seg" style="width:' + (cnt.weak / ch.nodes.length * 100).toFixed(1) + '%;background:#96762A"></span>' +
        '<span class="biz-seg" style="width:' + (cnt.missing / ch.nodes.length * 100).toFixed(1) + '%;background:#B2422E;opacity:.75"></span></div>' +
        '<div class="biz-bar-legend"><span class="bl-item"><span class="bl-dot" style="background:#175041"></span>已布局 ' + cnt.built + '</span>' +
        '<span class="bl-item"><span class="bl-dot" style="background:#96762A"></span>薄弱 ' + cnt.weak + '</span>' +
        '<span class="bl-item"><span class="bl-dot" style="background:#B2422E"></span>缺失 ' + cnt.missing + '</span></div></div>';
      h2 += '<div class="mp-section"><h5>环节清单（点击查看）</h5>' +
        ch.nodes.map(function (x, i) { return '<div class="match-item" onclick="App.chainNode(' + i + ')"><b>' + x.name + '</b><span>' + stMap[x.status][0] + ' · ' + ((x.projects || []).length) + ' 宗承载标的</span></div>'; }).join('') + '</div>';
      h2 += '<div class="mp-section"><h5>招商切入点</h5><ul style="font-size:12.8px;color:var(--ink-soft);line-height:1.9">' +
        (ch.gaps || []).map(function (g) { return '<li style="list-style:none">◆ ' + g + '</li>'; }).join('') + '</ul></div>';
      el.innerHTML = h2;
      return;
    }
    if (M.project) { var p = projOf(M.project); if (p) { el.innerHTML = projectPanel(p); return; } }
    if (M.mode === 'site' && M.site.matches) {
      var list = M.site.matches;
      el.innerHTML = '<div class="mp-head"><div class="mp-code">智慧选址</div><div class="mp-name">匹配结果 · ' + list.length + ' 宗</div></div>' +
        '<div class="mp-section"><h5>匹配标的</h5>' +
        list.slice(0, 10).map(function (p) { return '<div class="match-item" onclick="App.mapSelect(\'' + p.id + '\')"><b>' + p.name + '</b><span>' + locOf(p) + ' · ' + p.area + '</span></div>'; }).join('') +
        '</div><div class="mp-actions"><button class="btn btn-zhu btn-block btn-sm" onclick="App.openContact(null,\'智慧选址批量对接\')">一键对接</button></div>';
      return;
    }
    if (M.street) { var st = streetOf(M.street); if (st) { el.innerHTML = streetPanel(st); return; } }
    var top = D.projects.slice().sort(function (a, b) { return b.watch - a.watch; }).slice(0, 3);
    el.innerHTML = '<div class="mp-head"><div class="mp-code">使用指引</div><div class="mp-name">选区域 → 看产业 → 查政策</div></div>' +
      '<div class="mp-steps">' +
      '<div class="mp-step"><i>1</i><div><b>选区域</b><span>点击地图分区或左侧街道，聚焦 9 个街道资源底数</span></div></div>' +
      '<div class="mp-step"><i>2</i><div><b>看产业</b><span>切换“看产业”模式，按五大业态图层筛选标的</span></div></div>' +
      '<div class="mp-step"><i>3</i><div><b>查政策</b><span>点击任一标的，地块、准入、政策、联系人一页呈现</span></div></div>' +
      '<div class="mp-step"><i>4</i><div><b>智慧选址</b><span>按业态、规模、预算、品种条件匹配，一键对接</span></div></div></div>' +
      '<div class="mp-section"><h5>本周关注 TOP3</h5>' +
      top.map(function (p) { return '<div class="match-item" onclick="App.mapSelect(\'' + p.id + '\')"><b>' + p.name + '</b><span>' + locOf(p) + ' · ' + p.watch + ' 人关注</span></div>'; }).join('') + '</div>';
  }

  /* ---------- 页面视图 ---------- */
  function miniMapSvg() {
    var s = '<svg viewBox="0 0 1000 680">';
    s += '<path d="' + D.mapDecor.mountain + '" fill="#EDE9DA"/>';
    s += '<path d="' + D.mapDecor.roadMain + '" fill="none" stroke="#E0D9C2" stroke-width="11"/>';
    s += '<path d="' + D.mapDecor.river + '" fill="none" stroke="#A9C9CD" stroke-width="7" opacity=".7"/>';
    s += '<ellipse cx="395" cy="250" rx="46" ry="28" fill="#A9C9CD" opacity=".8"/>';
    D.streets.forEach(function (st) {
      s += '<path d="' + st.path + '" fill="' + (st.pilot ? '#D8E4D5' : '#EBE6D5') + '" stroke="' + (st.pilot ? '#B2422E' : '#C6BFA6') + '" stroke-width="' + (st.pilot ? '2.5' : '1.5') + '"' + (st.pilot ? ' stroke-dasharray="7 4"' : '') + '/>';
    });
    ['YX-005', 'YX-009', 'YX-012', 'WA-001', 'ZX-002'].forEach(function (id) {
      var p = projOf(id); if (!p) return;
      s += '<circle cx="' + p.x + '" cy="' + p.y + '" r="9" fill="' + bizOf(p.biz).color + '" stroke="#fff" stroke-width="2"/>';
    });
    s += '</svg>';
    return s;
  }

  function viewHome() {
    var featured = D.projects.slice().sort(function (a, b) { return b.watch - a.watch; }).slice(0, 6);
    var s = '';
    s += '<section class="hero"><div class="hero-inner"><div class="hero-copy">' +
      '<div class="eyebrow">成都农村产权交易所 · 农业农村智慧招商试点</div>' +
      '<h1>让天府新区的<i>乡村资源</i><br>被看见、被评估、被投资</h1>' +
      '<p class="hero-desc">对标天津<b>“生产力地图”智慧招商平台</b>与北京<b>“京农招商”平台</b>，以产业地图为核心，集招商项目库、需求大厅、路演推介、政策服务与金融配套于一体，服务集体经济发展与活村兴村。</p>' +
      '<div class="hero-steps">' +
      '<span class="hero-step"><i>1</i><strong>选区域</strong>· 九街道分层聚焦</span>' +
      '<span class="hero-step"><i>2</i><strong>看产业</strong>· 五大业态图层</span>' +
      '<span class="hero-step"><i>3</i><strong>查政策</strong>· 一页式要素齐全</span></div>' +
      '<div class="hero-cta"><button class="btn btn-zhu" onclick="location.hash=\'#/map\'">进入产业地图</button>' +
      '<button class="btn btn-ghost" onclick="location.hash=\'#/projects\'">浏览招商项目</button></div>' +
      '<div class="hero-meta"><span>覆盖 9 个街道</span><span>试点：' + D.meta.pilot + '</span><span>' + D.meta.version + '</span></div>' +
      '</div><a class="hero-map" href="#/map">' + miniMapSvg() +
      '<div class="hero-map-cap"><b>天府新区 · 乡村生产力一张图</b><span>总体布局 / 区域布局 / 行业地图 / 智慧选址</span></div></a></div></section>';
    s += '<div class="kpi-band"><div class="kpi-band-inner">' +
      kpi(KPI.rk, '宗', '入库招商项目') + kpi(KPI.listed, '宗', '挂牌交易中') + kpi(KPI.cj, '宗', '累计成交') +
      kpi(KPI.je, '万元', '成交金额') + kpi(KPI.yj + '%', '', '平均溢价率') + kpi(KPI.zs, '万元', '集体增收（演示）') +
      '</div><div class="kpi-note">' + D.meta.dataAsOf + ' · 投资人库 ' + KPI.investors + ' 家 · 专业服务机构 ' + KPI.agencies + ' 家</div></div>';
    s += '<div class="container page">';
    s += '<div class="map-entry"><div><h3>产业地图<em>RONG MAP</em></h3>' +
      '<p>以“盘活存量、优化布局、精准对接”为核心理念，把地块信息、产业准入、扶持政策和联系人放在同一页面，投资发展“一键”抵达。</p>' +
      '<div class="map-entry-layers"><span>总体布局</span><span>区域布局</span><span>行业地图</span><span>智慧选址</span><span>产业链图谱</span><span>分析图层</span><span>一页式详情</span></div></div>' +
      '<div class="map-entry-cta"><button class="btn btn-zhu" onclick="location.hash=\'#/map\'">打开地图</button>' +
      '<button class="btn btn-line" style="color:#fff;border-color:rgba(255,255,255,.5)" onclick="App.setMode(\'site\');location.hash=\'#/map\'">试试智慧选址</button></div></div>';

    s += '<div class="section"><div class="sec-head"><div class="sec-title">精选推介项目<em>FEATURED</em></div><a class="sec-more" href="#/projects">查看全部 ' + D.projects.length + ' 宗 →</a></div><div class="grid grid-3">' +
      featured.map(projCard).join('') + '</div></div>';

    s += '<div class="section"><div class="sec-head"><div class="sec-title">交易动态<em>MARKET</em></div><a class="sec-more" href="#/trade">进入交易动态 →</a></div>' +
      '<div class="tabs"><button class="tab active" onclick="App.homeTab(this,\'l\')">挂牌公告</button><button class="tab" onclick="App.homeTab(this,\'a\')">竞价大厅</button><button class="tab" onclick="App.homeTab(this,\'r\')">成交公示</button></div>' +
      '<div id="homeTrade"></div></div>';

    var rs = D.roadshows[0];
    s += '<div class="section"><div class="sec-head"><div class="sec-title">蓉路演<em>ROADSHOW</em></div><a class="sec-more" href="#/roadshow">路演专区 →</a></div>' +
      '<div class="rs-next"><div class="q">' + rs.q + ' · ' + rs.status + '</div><h2>' + rs.theme + '</h2><div class="when">' + rs.date + ' · ' + rs.channel + '</div>' +
      '<p>' + rs.desc + '</p><div class="rs-next-meta"><div><b>' + rs.projects + '</b><span>推介标的</span></div><div><b>3</b><span>直播平台同步</span></div><div><b>19+</b><span>意向登记组（上期）</span></div></div>' +
      '<div style="margin-top:18px"><button class="btn btn-zhu btn-sm" onclick="App.openRsvp()">预约观看 / 报名推介</button></div></div></div>';

    s += '<div class="section"><div class="sec-head"><div class="sec-title">政策速递与标准问答<em>POLICY</em></div><a class="sec-more" href="#/policy">政策服务 →</a></div>' +
      '<div class="grid grid-2"><div>' +
      D.policies.filter(function (p) { return p.tags.indexOf('重点') >= 0 || p.tags.indexOf('补贴') >= 0; }).slice(0, 4).map(function (p) {
        return '<div class="policy-card' + (p.tags.indexOf('重点') >= 0 ? ' hot' : '') + '" style="margin-bottom:10px"><span class="policy-level' + lvCls(p.level) + '">' + p.level + '</span><div class="policy-body"><h4 onclick="App.openPolicy(\'' + p.id + '\')" style="cursor:pointer">' + p.title + '</h4><div class="policy-meta">' + p.org + ' · ' + (p.no !== '—' ? p.no + ' · ' : '') + p.date + '</div><p class="policy-sum">' + p.summary.slice(0, 64) + '…</p></div></div>';
      }).join('') + '</div><div>' +
      D.faqs.slice(0, 4).map(function (f) { return '<details class="faq-item"><summary>' + f.q + '</summary><div class="faq-a">' + f.a + '</div></details>'; }).join('') +
      '</div></div></div>';

    s += '<div class="section"><div class="sec-head"><div class="sec-title">平台动态<em>NEWS</em></div></div><div class="panel" style="padding:8px 22px">' +
      D.news.map(function (n) { return '<div style="display:flex;gap:16px;padding:10px 0;border-bottom:1px dashed var(--line-soft);font-size:13px"><span style="color:var(--ink-faint);font-family:Georgia,serif;flex-shrink:0">' + n.date + '</span><span style="color:var(--ink)">' + n.title + '</span></div>'; }).join('') + '</div></div>';
    s += '</div>';
    return s;
  }
  function kpi(num, unit, label) { return '<div class="kpi"><div class="kpi-num">' + num + (unit ? '<em>' + unit + '</em>' : '') + '</div><div class="kpi-label">' + label + '</div></div>'; }
  function lvCls(level) { return level === '四川省' ? ' lv-prov' : (level === '成都市' ? ' lv-city' : (level === '天府新区' ? ' lv-dist' : '')); }
  function projCard(p) {
    return '<div class="proj-card" onclick="location.hash=\'#/project/' + p.id + '\'">' +
      '<div class="proj-card-top"><span class="proj-code">' + p.id + '</span>' + statusTag(p.status) + '</div>' +
      '<div class="proj-name">' + p.name + '</div>' +
      '<div class="proj-loc"><i>◈</i>' + locOf(p) + '</div>' +
      '<div class="proj-tags">' + bizTag(p.biz) + '<span class="tag">' + p.asset + '</span></div>' +
      (p.highlight ? '<div class="proj-highlight">' + p.highlight + '</div>' : '') +
      '<div class="proj-facts"><div class="fact"><b>' + (p.areaVal ? p.area.split(' ')[0] : '片区 / 整体') + '<em>' + (p.areaVal ? (p.area.split(' ')[1] || '') : '') + '</em></b><span>面积规模</span></div>' +
      '<div class="fact"><b>' + (p.priceVal ? p.priceVal : '面议') + '<em>' + (p.priceVal ? (p.unit === '亩' ? '万/年' : '万元') : '') + '</em></b><span>' + (p.priceVal ? '参考价格' : '价格') + '</span></div>' +
      '<div class="fact"><b>' + p.watch + '<em>人</em></b><span>关注</span></div></div></div>';
  }

  /* ---------- 招商项目库 ---------- */
  var PF = { street: 'all', biz: 'all', status: 'all', kw: '' };
  function viewProjects() {
    return '<div class="container page"><div class="page-head"><div><div class="page-title">招商项目库</div>' +
      '<p class="page-sub">“一宗一档”全覆盖：按 <b>设施农业、冷链加工、民宿文旅、商贸服务、劳务合作</b> 五大业态打标签，与投资人库双向推送、定期更新。</p></div></div>' +
      '<div class="filter-bar"><div class="filter-field"><label>街道</label><select onchange="App.pf(\'street\',this.value)">' +
      '<option value="all">全部街道</option>' + D.streets.map(function (s) { return '<option value="' + s.id + '">' + s.name + '</option>'; }).join('') + '</select></div>' +
      '<div class="filter-field"><label>业态</label><select onchange="App.pf(\'biz\',this.value)"><option value="all">全部业态</option>' + D.biz.map(function (b) { return '<option value="' + b.id + '">' + b.name + '</option>'; }).join('') + '</select></div>' +
      '<div class="filter-field"><label>状态</label><select onchange="App.pf(\'status\',this.value)"><option value="all">全部状态</option>' + D.statuses.map(function (t) { return '<option value="' + t.id + '">' + t.name + '</option>'; }).join('') + '</select></div>' +
      '<div class="filter-field kw"><label>关键词</label><input type="text" placeholder="搜索标的名称 / 村（社区）" oninput="App.pf(\'kw\',this.value)"></div>' +
      '<span class="filter-count">共 <b id="pfCount">0</b> 宗</span></div>' +
      '<div class="grid grid-3" id="pfGrid"></div></div>';
  }
  function renderProjects() {
    var list = D.projects.filter(function (p) {
      if (PF.street !== 'all' && p.street !== PF.street) return false;
      if (PF.biz !== 'all' && p.biz !== PF.biz) return false;
      if (PF.status !== 'all' && p.status !== PF.status) return false;
      if (PF.kw && p.name.indexOf(PF.kw) < 0 && p.village.indexOf(PF.kw) < 0 && p.id.indexOf(PF.kw.toUpperCase()) < 0) return false;
      return true;
    });
    var g = $('#pfGrid'); if (g) g.innerHTML = list.length ? list.map(projCard).join('') : '<div class="panel" style="grid-column:1/-1;text-align:center;color:var(--ink-faint)">没有符合条件的标的，请调整筛选条件</div>';
    var c = $('#pfCount'); if (c) c.textContent = list.length;
  }

  function viewProjectDetail(p) {
    var listing = D.listings.filter(function (l) { return l.code === p.id; })[0];
    var auction = D.auctions.filter(function (a) { return a.code === p.id; })[0];
    var result = D.results.filter(function (r) { return r.code === p.id; })[0];
    var s = '<div class="container page"><div class="page-head"><div><div class="page-title">项目档案</div><p class="page-sub"><a href="#/projects" style="color:var(--pine-2)">← 返回项目库</a> · 项目编码 ' + p.id + '（演示数据）</p></div></div>' +
      '<div class="proj-detail"><div class="pd-hero"><div class="proj-code">' + p.id + ' · ' + locOf(p) + '</div><h2>' + p.name + '</h2>' +
      '<div class="pd-hero-tags">' + bizTag(p.biz) + '<span class="tag">' + p.asset + '</span><span class="tag">' + statusOf(p.status).name + '</span>' + (p.traded ? '<span class="tag">已有成交记录</span>' : '') + '</div></div>' +
      '<div class="pd-facts"><div class="fact"><b>' + p.area + '</b><span>面积规模</span></div>' +
      '<div class="fact"><b>' + p.price + '</b><span>价格</span></div>' +
      '<div class="fact"><b>' + p.term + '</b><span>合作期限</span></div>' +
      '<div class="fact"><b>' + p.invest + '</b><span>投资参考</span></div></div>' +
      '<div class="pd-body"><div class="pd-main">' +
      '<h4>项目概况</h4><p>' + p.desc + '</p>' +
      '<h4>地块信息（一宗一档）</h4><p style="line-height:2">' +
      '<b>权属单位：</b>' + p.owner + '；<b>坐落：</b>' + locOf(p) + '；<b>面积：</b>' + p.area + '；<b>现状与规划管控：</b>' + p.landuse + '。实景图片与短视频将在正式运行后随“一宗一档”采集补充。</p>' +
      '<h4>产业准入</h4><p>' + p.access + '</p>' +
      chainPosHtml(p) +
      '<h4>盘活路径建议</h4><p>' + (PATHS[p.asset] || '权属核实 → 民主决议 → 包装推介 → 进场交易 → 鉴证与后续服务') + '</p>' +
      (listing ? '<h4>挂牌信息</h4><p>挂牌时间 ' + listing.start + ' · 截止 ' + listing.end + ' · 挂牌价 ' + listing.price + ' · 状态：' + listing.status + '（浏览 ' + listing.views + ' 次）</p>' : '') +
      (auction ? '<h4>竞价安排</h4><p>' + (auction.status === '进行中' ? '竞价进行中：当前第 ' + auction.rounds + ' 轮，报价 ' + auction.current + '（起始 ' + auction.base + '），' + auction.bidders + ' 家意向方参与，截止 ' + auction.end : '网络竞价 ' + auction.end + ' 开始，起始价 ' + auction.base + '，已登记意向方 ' + auction.bidders + ' 家') + '</p>' : '') +
      (result ? '<h4>成交记录</h4><p>成交价 ' + result.final + '（底价 ' + result.base + '，溢价 ' + result.premium + '），成交日期 ' + result.date + '。交易鉴证书已出具，可作为履约与融资凭证。</p>' : '') +
      '</div><aside class="pd-aside">' +
      '<h5>适用政策</h5>' + (p.policies || []).map(function (pid) {
        var po = policyOf(pid); return po ? '<span class="policy-chip" onclick="App.openPolicy(\'' + pid + '\')">▸ ' + po.title.slice(0, 18) + '…</span>' : '';
      }).join('') +
      '<h5 style="margin-top:16px">联系人</h5><div class="mp-kv"><dt>属地</dt><dd>' + contactLine(p) + '</dd></div>' +
      '<div class="pd-note">投资提示：进场交易须完成主体核验与意向登记；集体资产处置均经民主决策程序，交易全程留痕、结果公开。</div>' +
      '<div style="display:flex;flex-direction:column;gap:10px;margin-top:16px">' +
      '<button class="btn btn-zhu btn-block" onclick="App.openContact(\'' + p.id + '\')">预约看地 / 投资对接</button>' +
      '<button class="btn btn-ghost btn-block" onclick="location.hash=\'#/map\'">在产业地图中查看</button></div>' +
      '</aside></div></div></div>';
    return s;
  }

  /* ---------- 需求大厅 ---------- */
  function viewDemand() {
    return '<div class="container page"><div class="page-head"><div><div class="page-title">需求大厅 · 投资人库</div>' +
      '<p class="page-sub">投资人需求公开发布，与项目库<b>双向推送、定期更新</b>；注册主体与历次竞价主体自动归集入库（现有 ' + KPI.investors + ' 家，演示口径）。</p></div></div>' +
      '<div class="grid grid-2" style="align-items:start"><div id="demandList">' + demandListHtml() + '</div>' +
      '<div class="form-card"><h3>发布投资需求</h3><p>提交后进入投资人库，由农交所专人对接匹配标的（演示环境本地提交）。</p>' +
      '<form onsubmit="return App.submitDemand(event)"><div class="form-grid">' +
      '<div class="field"><label>投资单位 <i>*</i></label><input required name="org" placeholder="企业 / 品牌 / 合作社名称"></div>' +
      '<div class="field"><label>联系人 <i>*</i></label><input required name="person" placeholder="姓名"></div>' +
      '<div class="field"><label>意向业态</label><select name="biz">' + D.biz.map(function (b) { return '<option value="' + b.id + '">' + b.name + '</option>'; }).join('') + '</select></div>' +
      '<div class="field"><label>意向区域</label><select name="area"><option>不限</option>' + D.streets.map(function (s) { return '<option>' + s.name + '</option>'; }).join('') + '</select></div>' +
      '<div class="field"><label>投资规模</label><select name="budget"><option>100 万元以下</option><option selected>100–500 万元</option><option>500–2,000 万元</option><option>2,000 万元以上</option></select></div>' +
      '<div class="field"><label>联系方式 <i>*</i></label><input required name="tel" placeholder="手机 / 座机"></div>' +
      '<div class="field field-full"><label>需求说明</label><textarea name="desc" rows="4" placeholder="载体要求、业态方向、合作方式等"></textarea></div>' +
      '</div><button class="btn btn-zhu btn-block" style="margin-top:14px">提交需求</button></form></div></div></div>';
  }
  function demandListHtml() {
    return D.demands.filter(function (d) { return d.status !== '待审核' && d.status !== '已驳回'; }).map(function (d) {
      return '<div class="demand-card" style="margin-bottom:12px"><div class="demand-card-top"><div class="demand-org">' + d.org + '</div>' +
        '<span class="pill ' + (d.status === '已成交' ? 'pill-g' : 'pill-y') + '" style="margin-left:auto">' + d.status + '</span></div>' +
        '<div class="demand-meta"><span>业态：<b>' + bizOf(d.type).name + '</b></span><span>区域：<b>' + d.area + '</b></span><span>规模：<b>' + d.scale + '</b></span><span>预算：<b>' + d.budget + '</b></span></div>' +
        '<div class="demand-desc">' + d.desc + '</div>' +
        '<div class="demand-foot"><span>' + d.id + ' · ' + d.date + '</span><span style="margin-left:auto">已匹配标的 <b style="color:var(--zhu)">' + d.matched + '</b> 宗</span></div></div>';
    }).join('');
  }

  /* ---------- 路演推介 ---------- */
  function viewRoadshow() {
    var rs = D.roadshows;
    return '<div class="container page"><div class="page-head"><div><div class="page-title">蓉路演 · 季度主题推介</div>' +
      '<p class="page-sub">学习天津“天农路演”线上直播机制与北京“京农招商”<b>“季有主题”</b>专场模式：线上直播 + 载体连线 + 合作签约，常态化唤醒“沉睡资产”。</p></div></div>' +
      '<div class="rs-next"><div class="q">' + rs[0].q + ' · ' + rs[0].status + '</div><h2>' + rs[0].theme + '</h2><div class="when">' + rs[0].date + ' · ' + rs[0].channel + '</div><p>' + rs[0].desc + '</p>' +
      '<div class="rs-next-meta"><div><b>' + rs[0].projects + '</b><span>本场推介标的</span></div><div><b>3</b><span>平台同步直播</span></div><div><b>≈1000</b><span>在线投资人（参考）</span></div></div>' +
      '<div style="margin-top:18px;display:flex;gap:12px"><button class="btn btn-zhu" onclick="App.openRsvp()">预约观看</button><button class="btn btn-line" style="color:#fff;border-color:rgba(255,255,255,.5)" onclick="location.hash=\'#/projects\'">提前看标的</button></div></div>' +
      '<div class="section"><div class="sec-head"><div class="sec-title">往期回顾<em>ARCHIVE</em></div></div><div class="rs-past">' +
      rs.slice(1).map(function (r) {
        return '<div class="rs-item"><h4>' + r.theme + '</h4><div class="rs-meta">' + r.q + ' · ' + r.date + ' · ' + r.channel + ' · 推介 ' + r.projects + ' 宗</div><p>' + r.desc + '</p></div>';
      }).join('') + '</div></div>' +
      '<div class="section"><div class="case-quote"><b>行业镜鉴（公开报道）：</b>天津宁河区北淮淀村村中心市场经营权，经 42 轮、36 分钟网络竞价，年租金从 5 万元增至 14.76 万元，溢价率 195.2% —— “路演引流 + 网络竞价定价”是集体资产价值发现的有效组合。<span class="src">来源：天津农交所相关公开报道</span></div></div></div>';
  }

  /* ---------- 政策服务 ---------- */
  var POL = { level: 'all' };
  function viewPolicy() {
    return '<div class="container page"><div class="page-head"><div><div class="page-title">政策服务 · 标准问答</div>' +
      '<p class="page-sub">把基层问得最多的“<b>能不能改用途、要不要审批、补贴怎么领、租金怎么定</b>”做成标准问答；政策与平台交易联动，形成“政策引导进场、平台规范交易”闭环。</p></div></div>' +
      '<div class="agency-cats" id="polCats"><button class="agency-cat' + (POL.level === 'all' ? ' active' : '') + '" onclick="App.polLevel(\'all\',this)">全部层级</button>' +
      ['国家', '四川省', '成都市', '天府新区'].map(function (l) { return '<button class="agency-cat' + (POL.level === l ? ' active' : '') + '" onclick="App.polLevel(\'' + l + '\',this)">' + l + '</button>'; }).join('') + '</div>' +
      '<div class="grid grid-2" id="polGrid"></div>' +
      '<div class="section"><div class="sec-head"><div class="sec-title">标准问答<em>FAQ</em></div></div>' +
      D.faqs.map(function (f) { return '<details class="faq-item"><summary>' + f.q + '</summary><div class="faq-a">' + f.a + '</div></details>'; }).join('') + '</div>' +
      '<div class="section"><div class="sec-head"><div class="sec-title">专业服务机构库<em>AGENCIES</em></div><span class="sec-more" style="font-size:12px">村集体有需要时由农交所从库中推荐</span></div>' +
      agencyHtml() + '</div></div>';
  }
  function renderPolicies() {
    var list = D.policies.filter(function (p) { return POL.level === 'all' || p.level === POL.level; });
    var g = $('#polGrid'); if (g) g.innerHTML = list.map(function (p) {
      return '<div class="policy-card' + (p.tags.indexOf('重点') >= 0 ? ' hot' : '') + '"><span class="policy-level' + lvCls(p.level) + '">' + p.level + '</span>' +
        '<div class="policy-body"><h4 style="cursor:pointer" onclick="App.openPolicy(\'' + p.id + '\')">' + p.title + '</h4>' +
        '<div class="policy-meta">' + p.org + ' · ' + (p.no !== '—' ? p.no + ' · ' : '') + p.date + '</div>' +
        '<p class="policy-sum">' + p.summary + '</p>' +
        '<div style="margin-top:8px">' + p.tags.map(function (t) { return '<span class="pill ' + (t === '重点' ? 'pill-r' : 'pill-g') + '">' + t + '</span> '; }).join('') + '</div></div></div>';
    }).join('');
  }
  var AG = { cat: '评估' };
  function agencyHtml() {
    var cats = ['评估', '测绘', '设计', '法律', '财税', '运营'];
    var list = D.agencies.filter(function (a) { return AG.cat === '全部' || a.cat === AG.cat; });
    return '<div class="agency-cats"><button class="agency-cat' + (AG.cat === '全部' ? ' active' : '') + '" onclick="App.agCat(\'全部\',this)">全部（' + D.agencies.length + '）</button>' +
      cats.map(function (c) { return '<button class="agency-cat' + (AG.cat === c ? ' active' : '') + '" onclick="App.agCat(\'' + c + '\',this)">' + c + '</button>'; }).join('') + '</div>' +
      '<table class="data-table"><thead><tr><th style="width:190px">机构名称</th><th style="width:90px">类别</th><th>资质</th><th>服务范围</th><th style="width:80px">入驻</th><th style="width:70px">信用评价</th></tr></thead><tbody>' +
      (list.length ? list.map(function (a) { return '<tr><td>' + a.name + '</td><td>' + a.cat + '</td><td>' + a.qual + '</td><td>' + a.scope + '</td><td>' + a.since + '</td><td>' + (a.credit !== '—' ? '<span class="pill pill-y">' + a.credit + '</span>' : '—') + '</td></tr>'; }).join('') : '<tr><td colspan="6" style="text-align:center;color:var(--ink-faint)">该类别暂无入驻机构（演示数据）</td></tr>') +
      '</tbody></table>';
  }

  /* ---------- 交易动态 ---------- */
  var TT = 'l';
  function viewTrade() {
    return '<div class="container page"><div class="page-head"><div><div class="page-title">交易动态</div>' +
      '<p class="page-sub">招商项目达成意向后<b>进场交易</b>：公开竞价、全程留痕、结果公开。交易功能由成都农交所交易系统承载，此处展示动态与服务指引（演示数据）。</p></div></div>' +
      '<div class="tabs">' +
      '<button class="tab active" onclick="App.tradeTab(\'l\',this)">挂牌公告</button>' +
      '<button class="tab" onclick="App.tradeTab(\'a\',this)">竞价大厅</button>' +
      '<button class="tab" onclick="App.tradeTab(\'r\',this)">成交公示</button>' +
      '<button class="tab" onclick="App.tradeTab(\'f\',this)">规则与流程</button>' +
      '<button class="tab" onclick="App.tradeTab(\'c\',this)">合同范本</button></div>' +
      '<div id="tradeBody"></div>' +
      '<div class="section"><div class="case-quote"><b>行业镜鉴（公开报道）：</b>天津滨海新区 8,578.35 亩林地经营权流转成交 2.35 亿元后，受让方凭农交所<b>交易鉴证书</b>获银行贷款 1.8 亿元 —— 鉴证即信用，交易数据即融资凭证。<span class="src">来源：天津农交所相关公开报道</span></div></div></div>';
  }
  function renderTrade() {
    var el = $('#tradeBody'); if (!el) return;
    var s = '';
    if (TT === 'l') {
      s = '<table class="data-table"><thead><tr><th>项目编码</th><th>标的名称</th><th>挂牌时间</th><th>截止时间</th><th>价格</th><th>状态</th><th>浏览</th></tr></thead><tbody>' +
        D.listings.map(function (l) { return '<tr><td class="num">' + l.code + '</td><td style="cursor:pointer;color:var(--pine-2)" onclick="App.goProject(\'' + l.code + '\')">' + l.name + '</td><td class="num">' + l.start + '</td><td class="num">' + l.end + '</td><td class="num">' + l.price + '</td><td>' + (l.status === '竞价中' ? '<span class="pill pill-r">竞价中</span>' : '<span class="pill pill-g">挂牌中</span>') + '</td><td class="num">' + l.views + '</td></tr>'; }).join('') + '</tbody></table>';
    } else if (TT === 'a') {
      s = '<div class="grid grid-2">' + D.auctions.map(function (a) {
        var st = a.status === '进行中' ? 'pill-r' : (a.status === '未开始' ? 'pill-y' : 'pill-g');
        return '<div class="panel"><h4>' + a.name + '<em>' + a.kind + '</em></h4>' +
          '<div class="mp-kv" style="grid-template-columns:90px 1fr">' +
          '<dt>状态</dt><dd><span class="pill ' + st + '">' + a.status + '</span></dd>' +
          '<dt>起始价</dt><dd>' + a.base + '</dd>' +
          (a.rounds ? '<dt>当前报价</dt><dd><b style="color:var(--zhu)">' + a.current + '</b>（第 ' + a.rounds + ' 轮）</dd>' : '') +
          '<dt>意向方</dt><dd>' + a.bidders + ' 家</dd>' +
          '<dt>' + (a.status === '进行中' ? '截止' : '开始') + '</dt><dd class="num">' + a.end + '</dd></div>' +
          '<button class="btn btn-pine btn-sm" style="margin-top:12px" onclick="App.openContact(\'' + a.code + '\')">意向登记</button></div>';
      }).join('') + '</div>';
    } else if (TT === 'r') {
      s = '<table class="data-table"><thead><tr><th>标的名称</th><th>品种</th><th>底价</th><th>成交价</th><th>溢价率</th><th>成交日期</th></tr></thead><tbody>' +
        D.results.map(function (r) { return '<tr><td style="cursor:pointer;color:var(--pine-2)" onclick="App.goProject(\'' + r.code + '\')">' + r.name + '</td><td>' + r.kind + '</td><td class="num">' + r.base + '</td><td class="num"><b style="color:var(--zhu)">' + r.final + '</b></td><td>' + (r.premium === '—' ? '—' : '<span class="pill pill-r">' + r.premium + '</span>') + '</td><td class="num">' + r.date + '</td></tr>'; }).join('') + '</tbody></table>';
    } else if (TT === 'f') {
      s = '<div class="panel"><h4>常规交易程序<em>七步</em></h4><div class="flow-steps">' +
        ['委托受理|提交权属材料', '信息披露|平台挂牌公告', '意向登记|主体核验+保证金', '资格审查|资格条件核验', '公开竞价|网络竞价/协商', '成交签约|示范文本合同', '鉴证结算|交易鉴证书'].map(function (x, i) {
          var p = x.split('|'); return '<div class="flow-step"><i>' + (i + 1) + '</i><b>' + p[0] + '</b><span>' + p[1] + '</span></div>';
        }).join('') + '</div></div>' +
        '<div class="panel" style="margin-top:14px"><h4>简易程序 · 绿色通道<em>降本提速</em></h4><div class="flow-steps flow-5">' +
        ['简易挂牌|小额简单标的', '集中登记|免重复提交', '快速成交|协议/有限竞价', '绿色通道|集体免服务费', '即时鉴证|当天出证'].map(function (x, i) {
          var p = x.split('|'); return '<div class="flow-step"><i>' + (i + 1) + '</i><b>' + p[0] + '</b><span>' + p[1] + '</span></div>';
        }).join('') + '</div>' +
        '<p style="font-size:12.5px;color:var(--ink-soft);margin-top:12px">费用规则：交易服务费按<b style="color:var(--zhu)">一年期租金</b>计费（不按合同总金额）；集体转出方项目<b style="color:var(--zhu)">免收服务费</b>；同一地块续租不重复提交材料。</p></div>';
    } else {
      s = '<div class="grid grid-2">' + [
        ['农村土地经营权出租合同（示范文本）', 'GF—2021—2606', '农业农村部 · 市场监管总局', '租金支付、调整、违约金、解除条件、附着物处置、复垦责任逐项明确'],
        ['农村土地经营权入股合同（示范文本）', 'GF—2021—2607', '农业农村部 · 市场监管总局', '作价入股、股权登记、分红与退出机制'],
        ['《永兴街道闲置资源资产盘活路径指引》', '编制中 · 2027-04 前印发', '成都农交所', '按养殖场房、闲置校舍、安置房底商、集体建设用地、土地经营权五类明确路径'],
        ['交易文书汇编（按交易品种）', '持续更新', '成都农交所', '进场交易必备附件，统一交易文书']
      ].map(function (c) {
        return '<div class="panel"><h4>' + c[0] + '</h4><div class="policy-meta" style="margin-bottom:8px">' + c[1] + ' · ' + c[2] + '</div><p style="font-size:13px;color:var(--ink-soft)">' + c[3] + '</p><button class="btn btn-ghost btn-sm" style="margin-top:12px" onclick="App.downNote()">下载范本（演示）</button></div>';
      }).join('') + '</div>';
    }
    el.innerHTML = s;
  }

  /* ---------- 金融服务 ---------- */
  function viewFinance() {
    return '<div class="container page"><div class="page-head"><div><div class="page-title">金融服务 · 鉴证即信用</div>' +
      '<p class="page-sub">交易鉴证书是产权流转的合法凭证，也是承租方履约和融资的证明。平台探索<b>“鉴证贷”“租金贷”</b>等产品，帮助承租方缓解前期投入压力、间接稳定租金支付。</p></div></div>' +
      '<div class="fin-grid">' +
      '<div class="fin-card"><h3>鉴证贷</h3><div class="fin-tag">凭交易鉴证书授信</div>' +
      '<p>受让方（承租方/投资方）在平台成交并取得交易鉴证书后，凭鉴证信息向合作金融机构申请经营性贷款，交易数据即授信依据。</p>' +
      '<div class="fin-kv"><div><b>≤ 500 万</b><span>单户参考额度</span></div><div><b>≤ 3 年</b><span>参考期限</span></div></div>' +
      '<p style="font-size:12.5px;color:var(--ink-faint)">首批合作金融机构 3 家已签署备忘录（名录落地后公布）。</p>' +
      '<button class="btn btn-pine" onclick="App.openContact(null,\'鉴证贷咨询\')">咨询申请</button></div>' +
      '<div class="fin-card zhu-line"><h3>租金贷</h3><div class="fin-tag">缓解前期投入 · 稳定租金支付</div>' +
      '<p>针对流转期限较长、前期改造投入大的项目，金融机构按租金支付计划给予过渡性授信，从源头减少欠租风险。</p>' +
      '<div class="fin-kv"><div><b>按项目</b><span>额度测算</span></div><div><b>随租金</b><span>还款节奏</span></div></div>' +
      '<p style="font-size:12.5px;color:var(--ink-faint)">与履约保险、租金归集账户组合使用效果更佳。</p>' +
      '<button class="btn btn-zhu" onclick="App.openContact(null,\'租金贷咨询\')">咨询申请</button></div></div>' +
      '<div class="section"><div class="panel"><h4>服务流程<em>四步</em></h4><div class="flow-steps flow-4" style="grid-template-columns:repeat(4,1fr)">' +
      ['进场成交|平台网络竞价', '鉴证出证|交易鉴证书', '融资对接|金融机构受理', '贷后联动|履约跟踪'].map(function (x, i) {
        var p = x.split('|'); return '<div class="flow-step"><i>' + (i + 1) + '</i><b>' + p[0] + '</b><span>' + p[1] + '</span></div>';
      }).join('') + '</div></div></div>' +
      '<div class="section"><div class="case-quote"><b>行业镜鉴（公开报道）：</b>天津滨海新区林地经营权流转成交 2.35 亿元后，受让方凭交易鉴证书获 1.8 亿元银行贷款。蓉平台将推动鉴证信息与合作金融机构共享，2027 年底前扩大到全市。<span class="src">来源：天津农交所相关公开报道</span></div></div></div>';
  }

  /* ---------- 数据驾驶舱 ---------- */
  function viewDashboard() {
    var ms = D.streets.slice().sort(function (a, b) { return b.stats.rk - a.stats.rk; });
    var maxRk = ms[0].stats.rk;
    var line = lineChart();
    return '<div class="container page"><div class="page-head"><div><div class="page-title">数据驾驶舱 · 增收台账</div>' +
      '<p class="page-sub">月跟踪、季调度、年评估：按季度统计<b>入库项目数、成交宗数、成交金额、溢价率和集体增收额</b>。' + D.meta.dataAsOf + '。</p></div></div>' +
      '<div class="dash-kpis">' +
      '<div class="dash-kpi"><div class="k-num">' + KPI.rk + '<em> 宗</em></div><div class="k-label">入库项目</div></div>' +
      '<div class="dash-kpi k2"><div class="k-num">' + KPI.listed + '<em> 宗</em></div><div class="k-label">挂牌交易中</div></div>' +
      '<div class="dash-kpi k3"><div class="k-num">' + KPI.je + '<em> 万元</em></div><div class="k-label">累计成交金额</div></div>' +
      '<div class="dash-kpi k4"><div class="k-num">' + KPI.yj + '<em> %</em></div><div class="k-label">平均溢价率</div></div>' +
      '<div class="dash-kpi k5"><div class="k-num">' + KPI.zs + '<em> 万元</em></div><div class="k-label">集体增收（台账）</div></div></div>' +
      '<div class="dash-grid"><div class="panel"><h4>街道推进一览<em>入库 / 成交</em></h4>' +
      ms.map(function (st) {
        return '<div class="hbar-row"><span class="name">' + st.name.replace('街道', '') + (st.pilot ? ' <span style="color:var(--zhu)">◆</span>' : '') + '</span>' +
          '<span class="bar"><i style="width:' + Math.round(st.stats.rk / maxRk * 100) + '%"></i></span>' +
          '<span class="val">入库 ' + st.stats.rk + ' · 成交 ' + st.stats.cj + ' 宗 · ' + st.stats.je + ' 万元</span></div>';
      }).join('') +
      '<div class="chart-note">◆ 试点街道：永兴街道 10 个村（涉农社区）“一宗一档”全覆盖，7 处闲置养殖场房约 5.33 万㎡全部入库。</div></div>' +
      '<div class="panel"><h4>增收台账 · 四渠道<em>万元</em></h4>' +
      D.channels.map(function (c) {
        return '<div class="channel-row"><b>' + c.val + '<em> 万元</em></b><div><div class="cname">' + c.name + '</div><div class="cnote">' + c.note + '</div></div></div>';
      }).join('') +
      '<div style="display:flex;align-items:baseline;gap:8px;padding-top:12px;border-top:1px solid var(--line-soft)"><b style="font-family:var(--serif);font-size:24px;color:var(--pine-deep)">' + KPI.zs + '</b><span style="color:var(--ink-soft);font-size:12.5px">万元 · 集体增收合计（演示口径）</span></div></div></div>' +
      '<div class="dash-grid" style="margin-top:16px"><div class="panel"><h4>月度跟踪<em>2026-12 → 2027-09</em></h4>' + line +
      '<div class="chart-note">入库曲线对应“摸底建档 → 分类入库”进度；成交曲线对应“首批进场交易 → 新区全覆盖”节点。深线为入库、朱线为成交。</div></div>' +
      '<div class="panel"><h4>试点里程碑<em>源自工作方案</em></h4><div class="milestones">' +
      D.milestones.map(function (m, i) {
        var cls = m.done ? ' done' : (i === 1 ? ' now' : '');
        return '<div class="ms-item' + cls + '"><span class="ms-date">' + m.date + '</span><span class="ms-dot"></span><div class="ms-body"><b>' + m.title + '</b><span>' + m.desc + '</span></div></div>';
      }).join('') + '</div></div></div>' +
      '<div class="section"><table class="data-table"><thead><tr><th>街道</th><th>入库项目</th><th>挂牌交易</th><th>累计成交</th><th>成交金额（万元）</th><th>平均溢价率</th><th>集体增收（万元）</th></tr></thead><tbody>' +
      D.streets.map(function (st) {
        return '<tr><td>' + st.name + (st.pilot ? ' <span class="pill pill-r">试点</span>' : '') + '</td><td class="num">' + st.stats.rk + '</td><td class="num">' + st.stats.gp + '</td><td class="num">' + st.stats.cj + '</td><td class="num">' + st.stats.je + '</td><td class="num">' + (st.stats.yj === null ? '—' : st.stats.yj + '%') + '</td><td class="num">' + st.stats.zs + '</td></tr>';
      }).join('') +
      '<tr style="background:var(--paper-2);font-weight:600"><td>合计</td><td class="num">' + KPI.rk + '</td><td class="num">' + KPI.listed + '</td><td class="num">' + KPI.cj + '</td><td class="num">' + KPI.je + '</td><td class="num">' + KPI.yj + '%</td><td class="num">' + KPI.zs + '</td></tr></tbody></table></div></div>';
  }
  function lineChart() {
    var w = 640, h = 210, padL = 34, padB = 26, padT = 14;
    var n = D.monthly.length, maxY = 40;
    var px = function (i) { return padL + i * (w - padL - 16) / (n - 1); };
    var py = function (v) { return h - padB - v / maxY * (h - padB - padT); };
    var line1 = D.monthly.map(function (m, i) { return (i ? 'L' : 'M') + px(i).toFixed(1) + ',' + py(m.rk).toFixed(1); }).join(' ');
    var line2 = D.monthly.map(function (m, i) { return (i ? 'L' : 'M') + px(i).toFixed(1) + ',' + py(m.cj).toFixed(1); }).join(' ');
    var s = '<svg viewBox="0 0 ' + w + ' ' + h + '" style="width:100%;height:auto">';
    for (var g = 0; g <= 4; g++) {
      var gy = padT + g * (h - padB - padT) / 4;
      s += '<line x1="' + padL + '" y1="' + gy + '" x2="' + (w - 16) + '" y2="' + gy + '" stroke="#E8E2CE" stroke-width="1"/>';
      s += '<text x="' + (padL - 6) + '" y="' + (gy + 4) + '" font-size="10" fill="#8A8F87" text-anchor="end">' + Math.round(maxY - g * maxY / 4) + '</text>';
    }
    D.monthly.forEach(function (m, i) {
      if (i % 2 === 0) s += '<text x="' + px(i) + '" y="' + (h - 8) + '" font-size="9.5" fill="#8A8F87" text-anchor="middle">' + m.m.slice(2) + '</text>';
    });
    s += '<path d="' + line1 + '" fill="none" stroke="#175041" stroke-width="2.6"/>';
    s += '<path d="' + line2 + '" fill="none" stroke="#B2422E" stroke-width="2.2" stroke-dasharray="6 4"/>';
    D.monthly.forEach(function (m, i) { s += '<circle cx="' + px(i) + '" cy="' + py(m.rk) + '" r="3.4" fill="#175041"/>'; });
    D.monthly.forEach(function (m, i) { s += '<circle cx="' + px(i) + '" cy="' + py(m.cj) + '" r="3" fill="#B2422E"/>'; });
    s += '<text x="' + (w - 16) + '" y="' + (py(D.monthly[n - 1].rk) - 10) + '" font-size="11" fill="#175041" text-anchor="end" font-weight="700">入库 ' + D.monthly[n - 1].rk + ' 宗</text>';
    s += '<text x="' + (w - 16) + '" y="' + (py(0) - 6) + '" font-size="11" fill="#B2422E" text-anchor="end">成交 ' + D.monthly[n - 1].cj + ' 宗</text>';
    return s + '</svg>';
  }

  /* ---------- 平台概况 ---------- */
  function viewAbout() {
    return '<div class="container page"><div class="page-head"><div><div class="page-title">平台概况</div>' +
      '<p class="page-sub">成都农村产权交易所按照《助力发展集体经济推动活村兴村工作方案》建设，隶属“蓉交易”品牌序列，为面向四川天府新区的<b>招商综合服务平台创新试点</b>。</p></div></div>' +
      '<div class="about-grid"><div class="about-block"><h3>平台定位</h3>' +
      '<p>以盘活农村闲置资源资产为切入点，把分散、闲置的资源变成<b>可交易、可定价、可监管</b>的招商产品：前端资源摸底与项目策划，中端产业地图精准对接与规范交易，后端履约管理与鉴证融资。</p>' +
      '<p>服务链条遵循“四化”路径：</p><div class="path-four" style="margin-top:10px">' +
      '<div class="path-cell"><b>资源清单化</b><span>散落资产变成可核查台账</span></div>' +
      '<div class="path-cell"><b>项目产品化</b><span>地块变成有图有价有政策的招商产品</span></div>' +
      '<div class="path-cell"><b>交易规范化</b><span>统一规则与合同守住集体权益</span></div>' +
      '<div class="path-cell"><b>服务链条化</b><span>交易前后的服务全接起来</span></div></div>' +
      '<h3 style="margin-top:22px">建设依据</h3>' +
      '<p>《成都农交所助力发展集体经济推动活村兴村工作方案》（2026 年 12 月）明确：借鉴天津“天农路演”、北京“京农招商”等平台建设内容，开设乡村资源对接专区，设置精选项目、需求大厅、产业地图、政策查询、服务机构等栏目；<b>产业地图按“选区域、看产业、查政策”三层组织，把地块信息、产业准入、扶持政策和联系人放在同一页面</b>。本平台即该专区的升级实现。</p>' +
      '<h3 style="margin-top:22px">组织与推进</h3>' +
      '<p>市农业农村局统筹指导，四川天府新区管委会组织推动，永兴街道和村（社区）具体实施，成都农交所天府新区分公司承办；建立联席会议机制，每季度调度一次。分公司负责属地对接，依托 9 个街道、村（社区）服务站点和基层信息联络员队伍落地。</p>' +
      '</div><div class="about-block"><h3>平台名称与运营主体</h3>' +
      '<div class="name-card rec"><b>' + D.meta.nameInfo.platform + '</b><span>运营主体：' + D.meta.nameInfo.operator + '</span></div>' +
      '<p style="font-size:12px;color:var(--ink-faint);margin-top:6px">' + D.meta.nameInfo.note + '</p>' +
      '<h3 style="margin-top:20px">对标借鉴</h3><table class="bench-table">' +
      D.meta.benchmarks.map(function (b) {
        return '<tr><td style="width:180px"><b>' + b.name + '</b></td><td><ul style="padding-left:2px">' + b.points.map(function (p) { return '<li style="padding:2px 0;list-style:none">· ' + p + '</li>'; }).join('') + '</ul></td></tr>';
      }).join('') + '</table></div></div>' +
      '<div class="section"><div class="panel"><h4>试点推进时间表<em>2026-12 → 2028-02</em></h4><div class="milestones">' +
      D.milestones.map(function (m, i) {
        var cls = m.done ? ' done' : (i === 1 ? ' now' : '');
        return '<div class="ms-item' + cls + '"><span class="ms-date">' + m.date + '</span><span class="ms-dot"></span><div class="ms-body"><b>' + m.title + '</b><span>' + m.desc + '</span></div></div>';
      }).join('') + '</div></div></div></div>';
  }

  /* ---------- 地图页 ---------- */
  function viewMap() {
    return '<div class="container page"><div class="page-head"><div><div class="page-title">产业地图 · 天府新区乡村生产力一张图</div>' +
      '<p class="page-sub">“选区域、看产业、查政策”三层组织 + <b>智慧选址</b>一键匹配：地块信息、产业准入、扶持政策与联系人同页呈现，投资发展“一键”抵达。</p></div></div>' +
      '<div class="map-mode-tabs">' +
      '<button class="mode-tab' + (M.mode === 'overview' ? ' active' : '') + '" onclick="App.setMode(\'overview\')"><i>壹</i>总体布局</button>' +
      '<button class="mode-tab' + (M.mode === 'region' ? ' active' : '') + '" onclick="App.setMode(\'region\')"><i>贰</i>选区域</button>' +
      '<button class="mode-tab' + (M.mode === 'industry' ? ' active' : '') + '" onclick="App.setMode(\'industry\')"><i>叁</i>看产业</button>' +
      '<button class="mode-tab' + (M.mode === 'site' ? ' active' : '') + '" onclick="App.setMode(\'site\')"><i>肆</i>智慧选址</button>' +
      '<button class="mode-tab' + (M.mode === 'chain' ? ' active' : '') + '" onclick="App.setMode(\'chain\')"><i>伍</i>产业链图谱</button>' +
      '<span class="mode-hint">提示：点击分区选街道，圆点看标的；“产业链图谱”看补链机会</span></div>' +
      '<div class="map-page"><aside class="map-aside" id="mapAside"></aside>' +
      '<div class="map-stage"><div class="map-svg-wrap" id="mapStageWrap"></div>' +
      '<div class="map-foot" id="mapFoot"></div></div>' +
      '<aside class="map-panel" id="mapPanel"></aside></div></div>';
  }
  function renderMapFoot() {
    var el = $('#mapFoot'); if (!el) return;
    var shown = D.projects.length;
    var viewLabel = '总体布局';
    if (M.mode === 'region') viewLabel = '区域布局 · ' + (streetOf(M.street || '') ? streetOf(M.street).name : '全部');
    if (M.mode === 'industry') viewLabel = '行业地图 · ' + (M.biz === 'all' ? '全部业态' : bizOf(M.biz).name);
    if (M.mode === 'site') viewLabel = '智慧选址';
    if (M.mode === 'chain') { viewLabel = '产业链图谱 · ' + chainOf(M.chain).name; shown = chainOf(M.chain).nodes.length; }
    else {
      if (M.mode === 'industry' && M.biz !== 'all') shown = D.projects.filter(function (p) { return p.biz === M.biz; }).length;
      if (M.mode === 'site' && M.site.matches) shown = M.site.matches.length;
      if (M.street && M.mode !== 'site') shown = D.projects.filter(function (p) { return p.street === M.street; }).length;
    }
    el.innerHTML = '<span>当前视图：<b>' + viewLabel + '</b></span>' +
      '<span>' + (M.mode === 'chain' ? '共 <b>' + shown + '</b> 个环节' : '显示标的 <b>' + shown + '</b> 宗') + '</span>' +
      (M.layers.heat && M.mode !== 'chain' ? '<span>分析指标：<b>' + (M.heatDim === 'biz' ? '主导业态集聚' : heatStats()[M.heatDim].label) + '</b></span>' : '') +
      '<span>' + (M.mode === 'chain' ? '点击环节节点联动' : '滚轮缩放 · 点击交互') + '</span>' +
      '<span style="margin-left:auto;color:var(--ink-faint)">' + D.meta.version + '</span>';
  }
  function renderMapAll() {
    renderMapAside(); renderMapStage(); renderMapPanel(); renderMapFoot();
    document.querySelectorAll('.mode-tab').forEach(function (b, i) {
      var modes = ['overview', 'region', 'industry', 'site', 'chain'];
      b.classList.toggle('active', modes[i] === M.mode);
    });
  }

  /* ---------- 路由 ---------- */
  var routes = {
    '/': { title: '首页', render: viewHome, after: function () { renderHomeTab('l'); } },
    '/map': { title: '产业地图', render: viewMap, after: renderMapAll },
    '/projects': { title: '招商项目库', render: viewProjects, after: renderProjects },
    '/project': { title: '项目档案', render: null, after: null },
    '/demand': { title: '需求大厅', render: viewDemand, after: null },
    '/roadshow': { title: '路演推介', render: viewRoadshow, after: null },
    '/policy': { title: '政策服务', render: viewPolicy, after: renderPolicies },
    '/trade': { title: '交易动态', render: viewTrade, after: renderTrade },
    '/finance': { title: '金融服务', render: viewFinance, after: null },
    '/dashboard': { title: '数据驾驶舱', render: viewDashboard, after: null },
    '/about': { title: '平台概况', render: viewAbout, after: null }
  };

  function router() {
    var hash = location.hash || '#/';
    var path = hash.replace(/^#/, '');
    var parts = path.split('/').filter(Boolean);
    var app = $('#app');
    window.scrollTo(0, 0);
    ensureChrome();
    if (parts[0] === 'project' && parts[1]) {
      var p = projOf(parts[1]);
      if (p) { app.innerHTML = viewProjectDetail(p); setActive('/projects'); enhance(); return; }
    }
    var key = '/' + (parts[0] || '');
    var r = routes[key] || routes['/'];
    app.innerHTML = r.render();
    setActive(key);
    if (r.after) r.after();
    enhance();
  }
  function setActive(key) {
    document.querySelectorAll('.main-nav a').forEach(function (a) {
      a.classList.toggle('active', a.getAttribute('data-route') === key);
    });
  }

  /* ---------- 首页交易 Tab ---------- */
  function renderHomeTab(t) {
    var el = $('#homeTrade'); if (!el) return;
    var s = '';
    if (t === 'l') {
      s = '<table class="data-table"><thead><tr><th>标的名称</th><th>挂牌</th><th>截止</th><th>价格</th><th>状态</th></tr></thead><tbody>' +
        D.listings.slice(0, 5).map(function (l) { return '<tr><td style="cursor:pointer;color:var(--pine-2)" onclick="App.goProject(\'' + l.code + '\')">' + l.name + '</td><td class="num">' + l.start + '</td><td class="num">' + l.end + '</td><td class="num">' + l.price + '</td><td>' + (l.status === '竞价中' ? '<span class="pill pill-r">竞价中</span>' : '<span class="pill pill-g">挂牌中</span>') + '</td></tr>'; }).join('') + '</tbody></table>';
    } else if (t === 'a') {
      s = '<table class="data-table"><thead><tr><th>竞价标的</th><th>状态</th><th>当前报价</th><th>轮次</th><th>时间节点</th></tr></thead><tbody>' +
        D.auctions.map(function (a) { return '<tr><td style="cursor:pointer;color:var(--pine-2)" onclick="App.goProject(\'' + a.code + '\')">' + a.name + '</td><td><span class="pill ' + (a.status === '进行中' ? 'pill-r' : 'pill-y') + '">' + a.status + '</span></td><td class="num">' + (a.current === '—' ? a.base + '（起）' : a.current) + '</td><td class="num">' + (a.rounds || '—') + '</td><td class="num">' + a.end + '</td></tr>'; }).join('') + '</tbody></table>';
    } else {
      s = '<table class="data-table"><thead><tr><th>成交标的</th><th>成交价</th><th>溢价率</th><th>日期</th></tr></thead><tbody>' +
        D.results.slice(0, 5).map(function (r) { return '<tr><td style="cursor:pointer;color:var(--pine-2)" onclick="App.goProject(\'' + r.code + '\')">' + r.name + '</td><td class="num"><b style="color:var(--zhu)">' + r.final + '</b></td><td>' + (r.premium === '—' ? '—' : '<span class="pill pill-r">' + r.premium + '</span>') + '</td><td class="num">' + r.date + '</td></tr>'; }).join('') + '</tbody></table>';
    }
    el.innerHTML = s;
    enhance();
  }

  /* ---------- 公开 API ---------- */
  window.App = {
    setMode: function (m) {
      M.mode = m;
      if (m === 'overview') { M.street = null; M.project = null; M.zoom = { s: 1, cx: 500, cy: 340 }; }
      if (m === 'site') { M.project = null; M.street = null; }
      if (m === 'industry') { M.project = null; }
      if (m === 'chain') { M.street = null; M.project = null; }
      if (m === 'region' && !M.street) { M.street = 'yx'; }
      if (location.hash !== '#/map') { location.hash = '#/map'; return; }
      renderMapAll();
    },
    selectStreet: function (id) {
      M.street = id; M.project = null;
      if (!id) { M.mode = 'overview'; M.zoom = { s: 1, cx: 500, cy: 340 }; }
      else {
        M.mode = 'region';
        var st = streetOf(id);
        if (st) M.zoom = { s: 1.9, cx: st.label.x, cy: st.label.y };
      }
      if (location.hash !== '#/map') location.hash = '#/map'; else renderMapAll();
    },
    mapSelect: function (id) {
      if (M.mode === 'chain') M.mode = 'region';
      M.project = id;
      var p = projOf(id);
      if (p) { M.street = p.street; if (M.mode === 'overview') M.mode = 'region'; }
      renderMapStage(); renderMapPanel(); renderMapAside(); renderMapFoot();
    },
    setBiz: function (b) { M.biz = b; M.project = null; if (M.mode !== 'industry') M.mode = 'industry'; renderMapAll(); },
    toggleLayer: function (name, el) { M.layers[name] = el.checked; renderMapStage(); },
    zoom: function (f) {
      M.zoom.s = Math.min(5, Math.max(0.8, M.zoom.s * f));
      var svg = $('#mapSvg'); if (svg) svg.setAttribute('viewBox', viewBoxStr());
      renderMapFoot();
    },
    zoomReset: function () { M.zoom = { s: 1, cx: 500, cy: 340 }; var svg = $('#mapSvg'); if (svg) svg.setAttribute('viewBox', viewBoxStr()); renderMapFoot(); },
    runSiteFilter: runSiteFilter,
    heatDim: function (v) { M.heatDim = v; renderMapStage(); renderMapAside(); renderMapFoot(); },
    chainSelect: function (id) { M.chain = id; M.chainNode = null; renderMapAll(); },
    chainNode: function (idx) { M.chainNode = (idx === null || idx === undefined) ? null : idx; renderMapStage(); renderMapPanel(); renderMapFoot(); },
    gotoChainNode: function (cid, idx) { M.mode = 'chain'; M.chain = cid; M.chainNode = idx; M.street = null; M.project = null; if (location.hash !== '#/map') { location.hash = '#/map'; return; } renderMapAll(); },
    pf: function (k, v) { PF[k] = v; renderProjects(); },
    polLevel: function (l, el) { POL.level = l; document.querySelectorAll('#polCats .agency-cat').forEach(function (b) { b.classList.remove('active'); }); el.classList.add('active'); renderPolicies(); },
    agCat: function (c) { AG.cat = c; var box = $('#agencyBox'); if (box) box.innerHTML = agencyHtml(); },
    tradeTab: function (t, el) { TT = t; el.parentElement.querySelectorAll('.tab').forEach(function (b) { b.classList.remove('active'); }); el.classList.add('active'); renderTrade(); },
    homeTab: function (el, t) { el.parentElement.querySelectorAll('.tab').forEach(function (b) { b.classList.remove('active'); }); el.classList.add('active'); renderHomeTab(t); },
    goProject: function (code) { var p = projOf(code); if (p) location.hash = '#/project/' + p.id; },
    openPolicy: function (pid) {
      var p = policyOf(pid); if (!p) return;
      openModal('政策详情', '<div class="policy-meta" style="margin-bottom:8px">' + p.level + ' · ' + p.org + ' · ' + (p.no !== '—' ? p.no + ' · ' : '') + p.date + '</div>' +
        '<h4 style="font-family:var(--serif);font-size:16px;color:var(--pine-deep);line-height:1.6;margin-bottom:10px">' + p.title + '</h4>' +
        '<p style="font-size:13px;color:var(--ink-soft);line-height:1.9">' + p.summary + '</p>' +
        (p.tags.indexOf('补贴') >= 0 ? '<div class="pd-note" style="margin-top:12px">申报提示：进场成交并取得交易鉴证书后，向农交所提交申报材料；单宗补贴不超过 5,000 元，以省政策正式印发文件为准。</div>' : '') +
        '<button class="btn btn-pine btn-block" style="margin-top:16px" onclick="App.closeModal();App.openContact(null,\'政策申报辅导\')">申报辅导 / 咨询</button>');
    },
    openContact: function (id, subject) {
      var p = id ? projOf(id) : null;
      openModal(p ? '预约看地 / 投资对接' : (subject || '对接登记'), (p ? '<div class="pd-note" style="margin-bottom:14px">意向标的：<b>' + p.name + '</b>（' + p.id + '）</div>' : (subject ? '<div class="pd-note" style="margin-bottom:14px">事项：' + subject + '</div>' : '')) +
        '<form onsubmit="return App.submitContact(event)"><div class="form-grid">' +
        '<div class="field"><label>单位 / 姓名 <i>*</i></label><input required name="org"></div>' +
        '<div class="field"><label>联系电话 <i>*</i></label><input required name="tel"></div>' +
        '<div class="field field-full"><label>意向说明</label><textarea name="msg" rows="3" placeholder="看地时间偏好、合作意向、需协调事项等"></textarea></div></div>' +
        '<input type="hidden" name="pid" value="' + (p ? p.id : (subject || '')) + '">' +
        '<button class="btn btn-zhu btn-block" style="margin-top:14px">提交登记</button></form>' +
        '<p style="font-size:11.5px;color:var(--ink-faint);margin-top:10px">演示环境：提交后生成工单编号并提示对接流程，不发生真实数据传输。</p>');
    },
    openRsvp: function () {
      openModal('路演报名', '<div class="pd-note" style="margin-bottom:14px">' + D.roadshows[0].theme + '<br>' + D.roadshows[0].date + ' · ' + D.roadshows[0].channel + '</div>' +
        '<form onsubmit="return App.submitContact(event)"><div class="form-grid">' +
        '<div class="field"><label>单位 / 姓名 <i>*</i></label><input required name="org"></div>' +
        '<div class="field"><label>联系电话 <i>*</i></label><input required name="tel"></div>' +
        '<div class="field field-full"><label>关注方向</label><textarea name="msg" rows="2" placeholder="意向业态 / 标的编号"></textarea></div></div>' +
        '<button class="btn btn-zhu btn-block" style="margin-top:14px">提交报名</button></form>');
    },
    submitContact: function (ev) {
      ev.preventDefault();
      var f = ev.target;
      var payload = { org: f.org.value, tel: f.tel.value, msg: f.msg ? f.msg.value : '', pid: f.pid ? f.pid.value : '' };
      fetch('/api/contacts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) })
        .then(function (r) { return r.ok ? r.json() : null; })
        .then(function (res) {
          if (res && res.ok) { App.closeModal(); f.reset(); showToast('登记成功：工单号 R' + res.id + '，天府新区分公司服务专员将在 1 个工作日内与您联系'); }
          else showToast('提交失败，请稍后重试');
        })
        .catch(function () { showToast('网络异常，请稍后重试'); });
      return false;
    },
    submitDemand: function (ev) {
      ev.preventDefault();
      var f = ev.target;
      var payload = { org: f.org.value, person: f.person.value, type: f.biz.value, area: f.area.value, budget: f.budget.value, desc: f.desc.value, tel: f.tel.value };
      fetch('/api/demands', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) })
        .then(function (r) { return r.ok ? r.json() : null; })
        .then(function (res) {
          if (res && res.ok) { showToast('需求已提交（编号 ' + res.id + '），审核发布后将进入投资人库'); f.reset(); }
          else showToast('提交失败，请稍后重试');
        })
        .catch(function () { showToast('网络异常，请稍后重试'); });
      return false;
    },
    downNote: function () { showToast('演示环境：范本文件将在正式环境提供下载'); },
    closeModal: function () { var m = $('#modalMask'); if (m) m.classList.remove('show'); }
  };

  window.addEventListener('hashchange', router);
  bindNav();

  /* ---------- 移动端导航抽屉 ---------- */
  function bindNav() {
    var btn = $('#navToggle'), nav = $('#main-nav');
    if (!btn || !nav) return;
    btn.addEventListener('click', function () {
      var open = nav.classList.toggle('open');
      if (open) {
        var mh = document.querySelector('.masthead');
        nav.style.top = Math.round((mh ? mh.getBoundingClientRect().bottom : 0)) + 'px';
      }
      btn.setAttribute('aria-expanded', open ? 'true' : 'false');
      btn.setAttribute('aria-label', open ? '收起导航' : '展开导航');
      document.body.classList.toggle('nav-open', open);
    });
    nav.addEventListener('click', function (e) {
      if (e.target.tagName === 'A') closeNav();
    });
  }
  function closeNav() {
    var btn = $('#navToggle'), nav = $('#main-nav');
    if (!btn || !nav) return;
    nav.classList.remove('open');
    btn.setAttribute('aria-expanded', 'false');
    document.body.classList.remove('nav-open');
  }

  /* ---------- 宽表横向滚动容器（移动端） ---------- */
  function enhance() {
    closeNav();
    var tables = document.querySelectorAll('.data-table, .bench-table');
    for (var i = 0; i < tables.length; i++) {
      var t = tables[i], p = t.parentNode;
      if (!p || (p.className || '').indexOf('table-scroll') >= 0) continue;
      var w = document.createElement('div');
      w.className = 'table-scroll';
      p.insertBefore(w, t);
      w.appendChild(t);
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', router);
  else router();
})();
