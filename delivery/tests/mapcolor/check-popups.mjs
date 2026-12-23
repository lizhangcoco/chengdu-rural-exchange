import { launch, newPage } from './cdp.mjs';

const PORT = Number(process.env.PORT || 9336);
const BASE = process.env.BASE || 'http://127.0.0.1:8789';
const W = Number(process.env.W || 1440);
const H = Number(process.env.H || 900);
const NAME = { listed: '挂牌', dealt: '成交', terminated: '终止', other: '其它' };
const RGB = { listed: 'rgb(31, 122, 69)', dealt: 'rgb(194, 97, 26)', terminated: 'rgb(138, 148, 166)', other: 'rgb(123, 94, 167)' };

const chrome = await launch(PORT, { width: W, height: H });
const page = await newPage(PORT, `${BASE}/#/map`, { width: W, height: H });
await page.waitFor(`location.href.includes('/#/map')`);
await new Promise((r) => setTimeout(r, 800));
const data = await page.evaluate(`fetch('/api/map/projects').then(r => r.json())`, true);
const groupSize = {};
data.points.forEach((p) => { const k = `${p.lat},${p.lng}`; groupSize[k] = (groupSize[k] || 0) + 1; });
const picks = {};
for (const cat of ['listed', 'dealt', 'terminated']) {
  picks[cat] = data.points
    .filter((p) => p.category === cat && (p.precision === 'community' || p.precision === 'manual'))
    .sort((a, b) => groupSize[`${a.lat},${a.lng}`] - groupSize[`${b.lat},${b.lng}`])
    .filter((p, i, arr) => arr.findIndex((q) => `${q.lat},${q.lng}` === `${p.lat},${p.lng}`) === i)
    .slice(0, 3)
    .map((p) => ({ id: p.id, name: p.name, xmbh: p.xmbh, lat: p.lat, lng: p.lng, status: p.status, n: groupSize[`${p.lat},${p.lng}`] }));
}
const results = [];
try {
  await page.waitFor('!!window.__tdtMap');
  await new Promise((r) => setTimeout(r, 2000));
  const mobile = W <= 1180;
  for (const cat of Object.keys(picks)) {
    for (const p of picks[cat]) {
      await page.evaluate(`(() => {
        const c = document.querySelector('#psClose'); if (c) c.click();
        const pc = document.querySelector('#pointCard'); if (pc) pc.hidden = true;
        window.__tdtMap.setView([${p.lat}, ${p.lng}], 14, { animate: false });
        return true;
      })()`);
      await new Promise((r) => setTimeout(r, 800));
      const pt = await page.evaluate(`(() => {
        const m = window.__tdtMap; const pt = m.latLngToContainerPoint([${p.lat}, ${p.lng}]);
        const box = m.getContainer().getBoundingClientRect();
        return { x: box.left + pt.x, y: box.top + pt.y };
      })()`);
      await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: pt.x, y: pt.y, buttons: 0 });
      await new Promise((r) => setTimeout(r, 300));
      await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: pt.x, y: pt.y, button: 'left', clickCount: 1 });
      await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: pt.x, y: pt.y, button: 'left', clickCount: 1 });
      await new Promise((r) => setTimeout(r, 700));
      const got = await page.evaluate(`(() => {
        const box = ${mobile} ? document.querySelector('#pointSheet') : document.querySelector('#pointCard');
        if (!box || box.hidden) return { open: false };
        const badge = box.querySelector('.pc-badge');
        const title = (box.querySelector('.pc-title')||{}).innerText || '';
        const row = box.querySelector('a[href="#/project/${p.id}"]');
        let rowInfo = null;
        if (row) {
          const wrap = row.closest('.tdt-pending-row, .ps-row') || row.parentElement;
          const dot = wrap.querySelector('.pdot');
          rowInfo = { text: wrap.innerText.replace(/\\s+/g, ' ').trim().slice(0, 90), dot: dot ? getComputedStyle(dot).backgroundColor : '', cat: (wrap.querySelector('b')||{}).innerText || '' };
        }
        return {
          open: true, title,
          badge: badge ? badge.innerText.trim() : '',
          badgeBg: badge ? getComputedStyle(badge).backgroundColor : '',
          rows: [...box.querySelectorAll('.pc-rows > div')].map(d => d.innerText.replace(/\\s+/g, ' ').trim()),
          note: [...box.querySelectorAll('.pc-pending-note')].map(n => n.innerText.trim()),
          rowInfo
        };
      })()`);
      let ok = false;
      let mode = '';
      if (got.open && got.badge) {
        ok = got.badge === NAME[cat] && got.badgeBg === RGB[cat] && got.title.includes(p.name.slice(0, 8));
        mode = '单宗卡状态徽标';
      } else if (got.open && got.rowInfo) {
        ok = got.rowInfo.cat === NAME[cat] && got.rowInfo.dot === RGB[cat] && got.rowInfo.text.includes(p.name.slice(0, 8));
        mode = '聚合卡逐宗标注';
      }
      results.push({ viewport: `${W}`, cat, mode, expect: NAME[cat], expectBg: RGB[cat], project: { id: p.id, xmbh: p.xmbh, name: p.name, status: p.status }, got, ok });
    }
  }
  const pass = results.filter((r) => r.ok).length;
  console.log(JSON.stringify({ pass, total: results.length, results }, null, 1));
} finally {
  page.close();
  chrome.kill();
}
