/* 由 scripts/stamp-build.mjs 自动生成，请勿手工修改 */
window.__BUILD__ = {
  "env": "测试环境",
  "build": "20261219.2032-2ee7076",
  "at": "2026-12-19 20:32:46 +08:00",
  "channel": "static"
};

(function () {
  var info = window.__BUILD__;
  function mount() {
    var host = document.querySelector('.footer-bottom');
    if (!host || host.querySelector('.env-badge')) return;
    var el = document.createElement('span');
    el.className = 'env-badge';
    el.title = '环境：' + info.env + ' · 构建号：' + info.build + ' · 构建时间：' + info.at;
    var dot = document.createElement('i');
    dot.className = 'env-dot';
    var code = document.createElement('b');
    code.textContent = info.build;
    el.appendChild(dot);
    el.appendChild(document.createTextNode(info.env));
    el.appendChild(code);
    host.appendChild(el);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount);
  else mount();
  window.addEventListener('hashchange', mount);
})();
