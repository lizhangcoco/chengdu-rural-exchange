/* 招商综合服务平台 · 公开端启动器
   从后端 API 加载数据（管理端修改即时生效）；后端不可用时回退本地演示数据 */
(function () {
  var app = document.getElementById('app');
  function fail() {
    if (app) app.innerHTML = '<div style="max-width:520px;margin:80px auto;padding:28px 32px;background:#fff;border:1px solid #DCD5BF;border-radius:12px;text-align:center;color:#5A625B;font-size:13.5px">' +
      '<b style="display:block;font-size:17px;margin-bottom:8px;color:#0F3A30;font-family:serif">数据加载失败</b>请稍后刷新重试；若持续出现请联系平台管理员。</div>';
  }
  function loadScript(src, onload) {
    var s = document.createElement('script');
    s.src = src;
    if (onload) s.onload = onload;
    s.onerror = function () { fail(); };
    document.head.appendChild(s);
  }
  fetch('/api/bootstrap', { headers: { 'Accept': 'application/json' } }).then(function (r) {
    if (!r.ok) throw new Error('http ' + r.status);
    return r.json();
  }).then(function (payload) {
    if (!payload || !payload.data || !payload.data.projects) throw new Error('bad payload');
    window.DATA = payload.data;
    var t = document.querySelector('.topbar-right');
    if (t && window.DATA.meta && window.DATA.meta.hotline) {
      t.textContent = '服务热线 ' + window.DATA.meta.hotline + ' · 工作日 9:00–17:30';
    }
    loadScript('assets/app.js');
  }).catch(function () {
    /* 后端未启动（本地静态预览）时回退到演示数据 */
    loadScript('assets/data.js', function () {
      if (window.DATA) loadScript('assets/app.js'); else fail();
    });
  });
})();
