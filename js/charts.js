// ============================================================================
// IP-BOSS · Tiny dependency-free SVG charts (sparkline, line, bars, donut)
// Returns SVG strings; theme via CSS variables.
// ============================================================================

import { clamp } from './util.js';

export function sparkline(values, { w = 62, h = 22, color = 'var(--ipa-blue-500)', fill = true } = {}) {
  if (!values || values.length < 2) return '';
  const min = Math.min(...values), max = Math.max(...values);
  const rng = max - min || 1;
  const step = w / (values.length - 1);
  const pts = values.map((v, i) => [i * step, h - ((v - min) / rng) * (h - 3) - 1.5]);
  const d = pts.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join(' ');
  const area = fill ? `<path d="${d} L${w} ${h} L0 ${h} Z" fill="${color}" opacity="0.12"/>` : '';
  return `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none">
    ${area}<path d="${d}" fill="none" stroke="${color}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
}

/**
 * Line/area chart with optional threshold band and "now" marker.
 * points: [{x:0..1, y:number, label?}]  (x is fractional across width)
 */
export function lineChart(series, {
  w = 340, h = 118, pad = { t: 10, r: 8, b: 18, l: 30 },
  color = 'var(--ipa-blue-500)', yMin, yMax, yTicks = 3, area = true,
  nowX = null, xLabels = [], band = null,
} = {}) {
  const iw = w - pad.l - pad.r, ih = h - pad.t - pad.b;
  const ys = series.map((p) => p.y);
  const lo = yMin != null ? yMin : Math.min(...ys);
  const hi = yMax != null ? yMax : Math.max(...ys);
  const rng = hi - lo || 1;
  const X = (x) => pad.l + x * iw;
  const Y = (y) => pad.t + ih - ((y - lo) / rng) * ih;
  const path = series.map((p, i) => `${i ? 'L' : 'M'}${X(p.x).toFixed(1)} ${Y(p.y).toFixed(1)}`).join(' ');
  const areaPath = area ? `<path d="${path} L${X(series[series.length - 1].x)} ${pad.t + ih} L${X(series[0].x)} ${pad.t + ih} Z" fill="${color}" opacity="0.10"/>` : '';

  let grid = '';
  for (let i = 0; i <= yTicks; i++) {
    const val = lo + (rng * i) / yTicks;
    const y = Y(val);
    grid += `<line x1="${pad.l}" y1="${y.toFixed(1)}" x2="${w - pad.r}" y2="${y.toFixed(1)}" stroke="var(--line-100)" stroke-width="1"/>
      <text x="${pad.l - 5}" y="${(y + 3).toFixed(1)}" text-anchor="end" font-size="9" fill="var(--text-400)">${val.toFixed(rng < 5 ? 1 : 0)}</text>`;
  }
  let bandRect = '';
  if (band) {
    const y1 = Y(band[1]), y0 = Y(band[0]);
    bandRect = `<rect x="${pad.l}" y="${y1}" width="${iw}" height="${(y0 - y1).toFixed(1)}" fill="var(--ok-500)" opacity="0.08"/>`;
  }
  let xlab = '';
  xLabels.forEach((l) => { xlab += `<text x="${X(l.x).toFixed(1)}" y="${h - 4}" text-anchor="middle" font-size="9" fill="var(--text-400)">${l.text}</text>`; });
  let nowLine = '';
  if (nowX != null) nowLine = `<line x1="${X(nowX).toFixed(1)}" y1="${pad.t}" x2="${X(nowX).toFixed(1)}" y2="${pad.t + ih}" stroke="var(--danger-500)" stroke-width="1.5" stroke-dasharray="3 2"/>`;

  return `<svg class="mini-chart" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" style="width:100%;height:${h}px">
    ${bandRect}${grid}${areaPath}<path d="${path}" fill="none" stroke="${color}" stroke-width="1.8" stroke-linejoin="round"/>${nowLine}${xlab}</svg>`;
}

/** Horizontal bars for category comparison. */
export function barsH(items, { w = 340, barH = 22, gap = 8, color = 'var(--ipa-blue-500)', max } = {}) {
  const mx = max || Math.max(...items.map((i) => i.value), 1);
  const labelW = 74, valW = 44, trackW = w - labelW - valW;
  const h = items.length * (barH + gap);
  let rows = '';
  items.forEach((it, i) => {
    const y = i * (barH + gap);
    const bw = clamp((it.value / mx) * trackW, 2, trackW);
    const c = it.color || color;
    rows += `<text x="0" y="${y + barH / 2 + 4}" font-size="11" font-weight="600" fill="var(--text-700)">${it.label}</text>
      <rect x="${labelW}" y="${y}" width="${trackW}" height="${barH}" rx="5" fill="var(--bg-sunken)"/>
      <rect x="${labelW}" y="${y}" width="${bw.toFixed(1)}" height="${barH}" rx="5" fill="${c}"/>
      <text x="${w}" y="${y + barH / 2 + 4}" text-anchor="end" font-size="11" font-weight="700" fill="var(--text-900)">${it.display ?? it.value}</text>`;
  });
  return `<svg viewBox="0 0 ${w} ${h}" style="width:100%;height:${h}px">${rows}</svg>`;
}

/** Donut gauge for a single 0..100 value. */
export function donut(value, { size = 96, stroke = 11, color = 'var(--ipa-blue-500)', label = '' } = {}) {
  const r = (size - stroke) / 2, c = 2 * Math.PI * r;
  const off = c * (1 - clamp(value, 0, 100) / 100);
  return `<svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
    <circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="var(--bg-sunken)" stroke-width="${stroke}"/>
    <circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="${color}" stroke-width="${stroke}"
      stroke-linecap="round" stroke-dasharray="${c.toFixed(1)}" stroke-dashoffset="${off.toFixed(1)}"
      transform="rotate(-90 ${size / 2} ${size / 2})"/>
    <text x="50%" y="49%" text-anchor="middle" font-size="${size * 0.26}" font-weight="800" fill="var(--text-900)">${Math.round(value)}</text>
    <text x="50%" y="66%" text-anchor="middle" font-size="10" fill="var(--text-400)">${label}</text></svg>`;
}
