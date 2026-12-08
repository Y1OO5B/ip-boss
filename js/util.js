// ============================================================================
// IP-BOSS · Utilities — formatting, geo, time, DOM helpers
// ============================================================================

/* ---- DOM ----------------------------------------------------------------- */
export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

export function el(tag, attrs = {}, children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') node.className = v;
    else if (k === 'html') node.innerHTML = v;
    else if (k === 'text') node.textContent = v;
    else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'dataset') Object.assign(node.dataset, v);
    else node.setAttribute(k, v);
  }
  if (children != null) {
    (Array.isArray(children) ? children : [children]).forEach((c) => {
      if (c == null) return;
      node.append(c.nodeType ? c : document.createTextNode(String(c)));
    });
  }
  return node;
}

/**
 * innerHTML 에 넣기 전에 통과시킨다. 서버가 준 선명·업체명은 사용자 입력에서 왔고,
 * 세션 토큰이 localStorage 에 있어 XSS 한 방이면 결재 권한이 넘어간다.
 */
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export const html = (strings, ...vals) => strings.reduce((a, s, i) => a + s + (vals[i] ?? ''), '');

/* ---- Numbers / formatting ------------------------------------------------ */
export const pad2 = (n) => String(n).padStart(2, '0');
export const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));

export function fmtNum(n, digits = 0) {
  if (n == null || Number.isNaN(n)) return '–';
  return Number(n).toLocaleString('ko-KR', { minimumFractionDigits: digits, maximumFractionDigits: digits });
}
export function fmtSigned(n, digits = 1, suffix = '') {
  if (n == null) return '–';
  const s = n > 0 ? '+' : '';
  return s + Number(n).toFixed(digits) + suffix;
}
export function fmtPct(n, digits = 1) { return fmtNum(n, digits) + '%'; }

/* ---- Time ---------------------------------------------------------------- */
export function fmtTime(d) { d = toDate(d); return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`; }
export function fmtDateTime(d) {
  d = toDate(d);
  return `${pad2(d.getMonth() + 1)}.${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}
export function fmtDate(d) { d = toDate(d); return `${d.getFullYear()}.${pad2(d.getMonth() + 1)}.${pad2(d.getDate())}`; }
export function toDate(d) { return d instanceof Date ? d : new Date(d); }

/** Duration in hours -> "3일 4시간" / "5시간 20분" */
export function fmtDuration(hours) {
  if (hours == null) return '–';
  const totalMin = Math.round(hours * 60);
  const d = Math.floor(totalMin / 1440);
  const h = Math.floor((totalMin % 1440) / 60);
  const m = totalMin % 60;
  if (d > 0) return `${d}일 ${h}시간`;
  if (h > 0) return `${h}시간${m ? ' ' + m + '분' : ''}`;
  return `${m}분`;
}

export function relFromNow(target, now) {
  const diffMin = Math.round((toDate(target) - now) / 60000);
  const a = Math.abs(diffMin);
  const s = a < 60 ? `${a}분` : a < 1440 ? `${Math.floor(a / 60)}시간 ${a % 60}분` : `${Math.floor(a / 1440)}일`;
  return diffMin >= 0 ? `${s} 후` : `${s} 전`;
}

/* ---- Geo ----------------------------------------------------------------- */
/** Decimal degrees -> DMS string, e.g. 37.4563 lat -> N37°27'22.7" */
export function toDMS(value, isLat) {
  const hemi = isLat ? (value >= 0 ? 'N' : 'S') : (value >= 0 ? 'E' : 'W');
  const abs = Math.abs(value);
  const deg = Math.floor(abs);
  const minFloat = (abs - deg) * 60;
  const min = Math.floor(minFloat);
  const sec = ((minFloat - min) * 60).toFixed(2);
  return `${hemi}${deg}°${pad2(min)}'${String(sec).padStart(5, '0')}"`;
}

/** Haversine distance in nautical miles */
export function distanceNM(a, b) {
  const R = 3440.065; // nautical miles
  const dLat = rad(b[0] - a[0]);
  const dLon = rad(b[1] - a[1]);
  const la1 = rad(a[0]), la2 = rad(b[0]);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(la1) * Math.cos(la2) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
export function bearing(a, b) {
  const y = Math.sin(rad(b[1] - a[1])) * Math.cos(rad(b[0]));
  const x = Math.cos(rad(a[0])) * Math.sin(rad(b[0])) - Math.sin(rad(a[0])) * Math.cos(rad(b[0])) * Math.cos(rad(b[1] - a[1]));
  return (deg(Math.atan2(y, x)) + 360) % 360;
}
/** Move a point `nm` nautical miles along `brg` degrees. */
export function moveAlong([lat, lon], brg, nm) {
  const R = 3440.065;
  const d = nm / R;
  const b = rad(brg);
  const la1 = rad(lat), lo1 = rad(lon);
  const la2 = Math.asin(Math.sin(la1) * Math.cos(d) + Math.cos(la1) * Math.sin(d) * Math.cos(b));
  const lo2 = lo1 + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(la1), Math.cos(d) - Math.sin(la1) * Math.sin(la2));
  return [deg(la2), deg(lo2)];
}
const rad = (d) => (d * Math.PI) / 180;
const deg = (r) => (r * 180) / Math.PI;

/* ---- Deterministic pseudo-random (seedable, no Date/Math.random reliance) */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export function hashStr(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
export const pick = (rng, arr) => arr[Math.floor(rng() * arr.length)];
export const between = (rng, lo, hi) => lo + rng() * (hi - lo);
export const intBetween = (rng, lo, hi) => Math.floor(between(rng, lo, hi + 1));

/* ---- misc ---------------------------------------------------------------- */
export const debounce = (fn, ms = 120) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
export const uid = (() => { let i = 0; return (p = 'id') => `${p}-${++i}`; })();
