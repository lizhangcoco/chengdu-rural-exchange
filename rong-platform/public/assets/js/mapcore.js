import { chartBase, industryMeta, num, esc } from './ui.js';

let registered = false;

export async function ensureChengdu() {
  if (registered) return;
  const res = await fetch('/assets/geo/chengdu.json');
  const geo = await res.json();
  window.echarts.registerMap('chengdu', geo);
  registered = true;
}

export const METRICS = {
  projects: { key: 'projects', name: '项目总数', unit: '宗', fmt: (v) => `${num(v)} 宗` },
  listed: { key: 'listed', name: '挂牌项目', unit: '宗', fmt: (v) => `${num(v)} 宗` },
  dealt: { key: 'dealt', name: '成交项目', unit: '宗', fmt: (v) => `${num(v)} 宗` },
  terminated: { key: 'terminated', name: '终止项目', unit: '宗', fmt: (v) => `${num(v)} 宗` },
  other: { key: 'other', name: '其它项目', unit: '宗', fmt: (v) => `${num(v)} 宗` }
};

function dominantIndustry(street, industries) {
  let best = null;
  let n = -1;
  for (const [k, v] of Object.entries(street.mix || {})) {
    if (v > n) { n = v; best = k; }
  }
  return industryMeta(best, industries);
}

/** 9 个街道点位的外包示意范围（仅用于视觉聚焦，非行政界线） */
export function areaPolygon(streets) {
  const pts = streets.map((s) => [s.lng, s.lat]);
  if (pts.length < 3) return [];
  const sorted = [...pts].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower = [];
  for (const p of sorted) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper = [];
  for (const p of sorted.reverse()) {
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
    upper.push(p);
  }
  const hull = lower.slice(0, -1).concat(upper.slice(0, -1));
  const cx = hull.reduce((a, p) => a + p[0], 0) / hull.length;
  const cy = hull.reduce((a, p) => a + p[1], 0) / hull.length;
  return hull.map(([x, y]) => [cx + (x - cx) * 1.18, cy + (y - cy) * 1.22]);
}

export function bubbleOption({ streets, industries = [], metric = 'projects', selected = null, minimal = false }) {
  const m = METRICS[metric] || METRICS.projects;
  const key = m.key;
  const max = Math.max(1, ...streets.map((s) => Number(s[key]) || 0));
  const sizeOf = (v) => {
    const base = minimal ? 7 : 7;
    const scale = minimal ? 16 : 17;
    return base + scale * Math.sqrt(Math.max(0, Number(v) || 0) / max);
  };
  const cx = 104.145;
  const cy = 30.398;
  // 相邻点位（如永兴与煎茶）易重叠，按街道固定标签方位，避免文字压盖
  const LABEL_POS = {
    '510190001': 'right', '510190002': 'right', '510190003': 'left', '510190004': 'right',
    '510190005': 'right', '510190006': 'right', '510190007': 'left', '510190008': 'right', '510190009': 'right'
  };
  const labelPos = (s) => {
    if (LABEL_POS[s.code]) return LABEL_POS[s.code];
    const dx = s.lng - cx;
    const dy = s.lat - cy;
    if (Math.abs(dy) > Math.abs(dx) * 1.4) return dy > 0 ? 'top' : 'bottom';
    return dx >= 0 ? 'right' : 'left';
  };

  const data = streets
    .filter((s) => s.lng && s.lat)
    .map((s) => {
      const ind = dominantIndustry(s, industries);
      return {
        name: s.name,
        code: s.code,
        zone: s.zone,
        value: [s.lng, s.lat, Number(s[key]) || 0],
        projects: s.projects,
        listed: s.listed,
        dealt: s.dealt,
        terminated: s.terminated,
        other: s.other,
        area: s.area,
        mix: s.mix,
        z: selected === s.code ? 9 : 5,
        label: { position: labelPos(s) },
        itemStyle: {
          color: ind.color,
          borderColor: selected === s.code ? '#f29225' : 'rgba(255,255,255,.92)',
          borderWidth: selected === s.code ? 3 : 2,
          shadowBlur: selected === s.code ? 18 : 8,
          shadowColor: 'rgba(10,47,38,.28)'
        }
      };
    });

  const ring = areaPolygon(streets);

  return {
    ...chartBase,
    animationDuration: 600,
    geo: {
      map: 'chengdu',
      roam: !minimal,
      zoom: 1,
      // 以 9 个街道外包范围为视野，确保所有点位完整可见（非行政界线）
      boundingCoords: minimal
        ? [[103.96, 30.27], [104.34, 30.56]]
        : [[104.035, 30.302], [104.258, 30.524]],
      center: [104.148, 30.4],
      scaleLimit: { min: 0.9, max: 12 },
      itemStyle: {
        areaColor: '#eaf0f9',
        borderColor: '#ffffff',
        borderWidth: 1.2,
        shadowColor: 'rgba(16,35,29,.12)',
        shadowBlur: 6
      },
      emphasis: { itemStyle: { areaColor: '#e0e8f4' }, label: { show: false } },
      label: { show: !minimal, color: '#8298b8', fontSize: 11, letterSpacing: 2 },
      select: { disabled: true }
    },
    tooltip: {
      ...chartBase.tooltip,
      formatter: (p) => {
        const d = p.data;
        if (!d || !d.code) return '';
        const ind = dominantIndustry(d, industries);
        return `<b>${esc(d.name)}</b><br/><span style="opacity:.7">${esc(d.zone || '')}</span>
          <div style="margin-top:6px;line-height:1.8">
            项目总数：<b>${num(d.projects)}</b> 宗（四类互斥）<br/>
            挂牌 <b>${num(d.listed)}</b> · 成交 <b>${num(d.dealt)}</b> · 终止 <b>${num(d.terminated)}</b> · 其它 <b>${num(d.other)}</b><br/>
            主导业态：<b style="color:${ind.color}">${esc(ind.name)}</b>
          </div>`;
      }
    },
    series: [
      {
        type: 'custom',
        coordinateSystem: 'geo',
        silent: true,
        z: 1,
        data: ring.length ? [1] : [],
        tooltip: { show: false },
        renderItem: (params, api) => {
          const points = ring.map((p) => api.coord(p));
          return {
            type: 'polygon',
            shape: { points },
            style: {
              fill: 'rgba(20,128,106,.06)',
              stroke: 'rgba(242,146,37,.6)',
              lineWidth: 1.5,
              lineDash: [6, 4]
            },
            silent: true
          };
        }
      },
      {
        type: 'effectScatter',
        coordinateSystem: 'geo',
        data,
        symbolSize: (val) => sizeOf(val[2]),
        rippleEffect: { scale: minimal ? 1.7 : 1.9, brushType: 'stroke', period: 4.5 },
        showEffectOn: 'render',
        labelLayout: { hideOverlap: false, moveOverlap: 'shiftY' },
        label: {
          show: !minimal,
          position: 'right',
          formatter: (p) => `{a|${p.name}}\n{b|${num(p.value[2])}${m.unit}}`,
          rich: {
            a: { fontSize: minimal ? 10.5 : 12, fontWeight: 600, color: '#17233d', lineHeight: 15 },
            b: { fontSize: minimal ? 9.5 : 11, color: '#66748c', lineHeight: 13 }
          }
        },
        emphasis: { scale: 1.15 },
        z: 5
      },
      ...(selected && data.some((d) => d.code === selected)
        ? [
            {
              type: 'scatter',
              coordinateSystem: 'geo',
              silent: true,
              tooltip: { show: false },
              z: 4,
              symbol: 'circle',
              data: (() => {
                const d = data.find((x) => x.code === selected);
                return [{ value: [d.value[0], d.value[1]] }];
              })(),
              symbolSize: (() => {
                const d = data.find((x) => x.code === selected);
                return sizeOf(d.value[2]) + 14;
              })(),
              itemStyle: { color: 'rgba(242,146,37,.09)', borderColor: '#f29225', borderWidth: 1.6, borderType: 'dashed' }
            }
          ]
        : [])
    ]
  };
}
