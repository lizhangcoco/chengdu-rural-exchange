/* 由 scripts/stamp-build.mjs 自动生成，请勿手工修改 */
window.__BUILD__ = {
  "env": "测试环境",
  "build": "20261220.0016-ceb3867",
  "at": "2026-12-20 00:16:20 +08:00",
  "channel": "server"
};

(function () {
  var info = window.__BUILD__;
  function mount() {
    var host = document.querySelector('.footer-bottom');
    if (!host || host.querySelector('.env-badge')) return;
    var el = document.createElement('span');
    el.className = 'env-badge';
    el.title = '运行环境：' + info.env;
    var dot = document.createElement('i');
    dot.className = 'env-dot';
    var code = document.createElement('b');
    code.textContent = info.channel === 'server' ? '线上' : '预览';
    el.appendChild(dot);
    el.appendChild(document.createTextNode(info.env));
    el.appendChild(code);
    host.appendChild(el);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount);
  else mount();
  window.addEventListener('hashchange', mount);
})();
