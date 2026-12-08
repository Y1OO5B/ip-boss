// ============================================================================
// IP-BOSS · Map layers — berths, lock gate, vessels  (v2: 정박지·항로 제거)
// ============================================================================

import { getMap, flyTo } from './mapView.js';
import { CONFIG, ZONE_COLORS } from '../config.js';
import { ZONES, BERTHS, QUAYS_INNER, LOCK_GATE, BERTH_PHOTOS } from '../data/facilities.js';
import { state, set, on } from '../store.js';
import { moveAlong, bearing, distanceNM, fmtNum, esc } from '../util.js';
import { vesselPopupHTML } from '../views/vesselPopup.js';

let map;
let paneReady = false;
const groups = {};                 // layerGroup registry
const vesselMarkers = new Map();   // mmsi -> marker

export function initLayers() {
  map = getMap();
  ensurePanes();
  groups.zones = L.layerGroup().addTo(map);
  groups.berths = L.layerGroup().addTo(map);
  groups.lock = L.layerGroup().addTo(map);
  groups.vessels = L.layerGroup().addTo(map);

  drawZones();
  drawInnerQuays();
  drawBerths();
  drawPierLabels();
  drawLockGate();
  map.on('zoomend', applyZoomStyle);
  applyZoomStyle();
  // v2(WS-3): 정박지·항로/항적 레이어 제거(선석배정 집중). draw 함수는 재사용 위해 보존.

  // Layer toggles
  on('layers', (layers) => {
    toggleGroup('berths', layers.berths);
    toggleGroup('vessels', layers.vessels);
  });
  on('selectedVesselId', (id) => highlightVessel(id));
  on('selectedBerthId', (code) => highlightBerth(code));
  on('zoneFocus', (zid) => { const z = ZONES.find((x) => x.id === zid); if (z) flyTo(z.center, z.zoom); });

  // Berth popup CTA routing (delegated) — '이 선석에 배정' / '타임시트'
  document.addEventListener('click', (e) => {
    const s = e.target.closest?.('[data-schedule]')?.dataset.schedule;
    const p = e.target.closest?.('[data-plan]')?.dataset.plan;
    if (s) { set({ selectedBerthId: s, view: 'berthPlan', scheduleFor: s, panelOpen: true }); map.closePopup(); }
    else if (p) { set({ selectedBerthId: p, view: 'berthPlan', panelOpen: true }); map.closePopup(); }
  });
}

// ---- Berth capsule palette (v3 visual) -------------------------------------
// 부두별 배색: 공영·일반(1·6·8부두)=초록 / 전용(철재·자동차·사료, 2~5부두)=주황 /
// 7부두(양곡 사일로)=적색. 선석 단위 예외는 BERTH_COLORS(72·73·84=남색). 외곽선은 채움색의 어두운 톤.
const PIER_COLORS = {
  '1부두': '#2e9e4f', '6부두': '#2e9e4f', '8부두': '#2e9e4f',
  '2부두': '#ef8f1c', '3부두': '#ef8f1c', '4부두': '#ef8f1c', '5부두': '#ef8f1c',
  '7부두': '#d64541',
};
const BERTH_COLORS = { 72: '#2b3a8c', 73: '#2b3a8c', 84: '#2b3a8c' };
const shade = (hex, f = 0.72) => '#' + hex.slice(1).match(/../g).map((h) => Math.round(parseInt(h, 16) * f).toString(16).padStart(2, '0')).join('');
function pierColor(b) {
  return BERTH_COLORS[b.berthNo] || PIER_COLORS[b.wharf] || ZONE_COLORS[b.zone] || '#0072bc';
}
// 표시 전용 측방 오프셋(m, heading%180+90 방향): 7부두 ENC 점 쌍(70/71·72/73)이 8~12m 간격이라 분리.
const CAPSULE_SHIFT_M = { 70: 16, 71: -16, 72: 16, 73: -16 };
// 화면 회전각(CSS deg): 방위각 → 텍스트가 거꾸로 서지 않게 (-80, 100]로 정규화.
// 세로에 가까운 라벨(±80° 밖)은 항상 위→아래로 읽히게 +90 쪽으로 통일(60번 '09' 뒤집힘 방지).
function screenAngle(bearing) { let a = ((bearing - 90) % 180 + 180) % 180; if (a > 100) a -= 180; return a; }
// 줌별 캡슐 두께
function capsuleWeight(z) { return z >= 17 ? 18 : z >= 16 ? 15 : z >= 15 ? 12 : 8; }

// Berth capsule style by state (selected > inactive > redevelopment > normal).
function berthStyle(b, selected, z = map?.getZoom() ?? 15) {
  const w = capsuleWeight(z);
  if (selected) return { weight: w + 4, opacity: 1, fillOpacity: 1 };
  if (b.inactive) return { weight: w, opacity: 0.55 };
  if (b.redevelopment) return { weight: w, opacity: 0.8 };
  return { weight: w, opacity: 0.96 };
}

// Highlight the selected berth capsule.
function highlightBerth(code) {
  BERTHS.forEach((b) => {
    if (!b._quay) return;
    const st = berthStyle(b, b.code === code);
    b._quay.setStyle({ weight: st.weight, opacity: st.opacity });
    b._outline?.setStyle({ weight: st.weight + 3, opacity: b.code === code ? 1 : st.opacity });
    if (b.code === code) { b._outline?.bringToFront(); b._quay.bringToFront(); b._label?.setZIndexOffset(1000); }
  });
}

// 줌에 따라 캡슐 두께·라벨 표시 갱신
function applyZoomStyle() {
  const z = map.getZoom();
  const sel = state.selectedBerthId;
  BERTHS.forEach((b) => {
    if (!b._quay) return;
    const st = berthStyle(b, b.code === sel, z);
    b._quay.setStyle({ weight: st.weight, opacity: st.opacity });
    b._outline?.setStyle({ weight: st.weight + 3 });
  });
  map.getPane('quayLabels').classList.toggle('zoomed-out', z < 15);
}

function ensurePanes() {
  if (paneReady) return;
  map.createPane('quays'); map.getPane('quays').style.zIndex = 360;
  // 번호·부두 라벨 전용 pane — 캔버스(quays)와 분리. Leaflet 마커 z-index는 화면 y값이라
  // 북쪽으로 팬하면 음수가 되어 같은 pane의 캔버스 뒤로 숨는 문제를 피한다.
  map.createPane('quayLabels'); map.getPane('quayLabels').style.zIndex = 365;
  map.getPane('quayLabels').style.pointerEvents = 'none';
  map.createPane('vesselPane'); map.getPane('vesselPane').style.zIndex = 620;
  paneReady = true;
}

function toggleGroup(name, on) {
  const g = groups[name]; if (!g) return;
  if (on && !map.hasLayer(g)) g.addTo(map);
  else if (!on && map.hasLayer(g)) map.removeLayer(g);
}

// ---- Zones (subtle centroid labels) ---------------------------------------
function drawZones() {
  ZONES.forEach((z) => {
    L.marker(z.center, {
      interactive: false,
      icon: L.divIcon({ className: 'zone-label', html: `${z.ko}`, iconSize: [0, 0] }),
    }).addTo(groups.zones);
  });
}

// ---- Inner-harbor quay walls (per-pier, ENC points connected) --------------
function drawInnerQuays() {
  const color = ZONE_COLORS.inner || '#8b6be0';
  QUAYS_INNER.forEach((q) => {
    if (!q.pts || q.pts.length < 2) return;
    L.polyline(q.pts, {
      pane: 'quays', color, weight: 3, opacity: q.redevelopment ? 0.32 : 0.5,
      lineCap: 'round', lineJoin: 'round', dashArray: q.redevelopment ? '2 6' : null,
      interactive: false,
    }).addTo(groups.berths);
  });
}

// ---- Berth capsules (v3 visual: 둥근 두꺼운 캡슐 + 안쪽 번호 + 부두색) --------
function drawBerths() {
  const z = map.getZoom();
  BERTHS.forEach((b) => {
    const half = ((b.spanM || b.lengthM) / 1852) / 2; // nm — spanM ≈ berth spacing on the quay
    const shift = CAPSULE_SHIFT_M[b.berthNo] || 0;
    const c = shift ? moveAlong([b.lat, b.lon], (b.heading % 180) + 90, shift / 1852) : [b.lat, b.lon];
    const p1 = moveAlong(c, b.heading, half);
    const p2 = moveAlong(c, (b.heading + 180) % 360, half);
    const color = pierColor(b);
    const st = berthStyle(b, false, z);
    const dash = b.inactive ? '2 6' : null;
    const outline = L.polyline([p1, p2], {
      pane: 'quays', color: shade(color), weight: st.weight + 3, opacity: st.opacity,
      lineCap: 'round', dashArray: dash, interactive: false,
    }).addTo(groups.berths);
    const quay = L.polyline([p1, p2], {
      pane: 'quays', color, weight: st.weight, opacity: st.opacity, lineCap: 'round', dashArray: dash,
    }).addTo(groups.berths);
    quay.on('click', () => set({ selectedBerthId: b.code }));
    quay.bindPopup(() => berthPopupHTML(b), { className: 'berth-popup', offset: [0, -4], maxWidth: 260 });
    quay.bindTooltip(`${b.code} · ${esc(b.name)}`, { permanent: false, direction: 'top', className: 'berth-label' });
    // 캡슐 안쪽 번호 — 캡슐 방향으로 회전
    const label = L.marker(c, {
      pane: 'quayLabels', interactive: false,
      icon: L.divIcon({ className: 'berth-cap-label', iconSize: [0, 0],
        html: `<span style="transform:translate(-50%,-50%) rotate(${screenAngle(b.heading)}deg)">${b.code}</span>` }),
    }).addTo(groups.berths);
    b._quay = quay; b._outline = outline; b._label = label;
  });
}

// ---- Pier labels (안벽을 따라 누운 부두명·화물) -------------------------------
// 위치 = 부두 선석 중심, 방향 = 가장 먼 두 선석을 잇는 방위(부두 장축),
// 단면 부두는 수면 중심 반대쪽(육지)으로 밀어내 캡슐과 겹치지 않게.
const PIER_LABEL_OFFSET_M = { '4부두': 45, '5부두': 45, '6부두': 50, '7부두': 55, '8부두': 45 };
function drawPierLabels() {
  const basin = CONFIG.center;
  const byPier = {};
  BERTHS.forEach((b) => { (byPier[b.wharf] ||= []).push(b); });
  Object.entries(byPier).forEach(([pier, list]) => {
    const lat = list.reduce((s, b) => s + b.lat, 0) / list.length;
    const lon = list.reduce((s, b) => s + b.lon, 0) / list.length;
    let far = [list[0], list[0], -1];
    list.forEach((a) => list.forEach((b) => { const d = distanceNM([a.lat, a.lon], [b.lat, b.lon]); if (d > far[2]) far = [a, b, d]; }));
    const axis = bearing([far[0].lat, far[0].lon], [far[1].lat, far[1].lon]);
    const off = PIER_LABEL_OFFSET_M[pier] || 0;
    const pos = off ? moveAlong([lat, lon], bearing(basin, [lat, lon]), off / 1852) : [lat, lon];
    const text = `${pier} ${list[0].cargo || ''}`.trim();
    L.marker(pos, {
      pane: 'quayLabels', interactive: false,
      icon: L.divIcon({ className: 'pier-label', iconSize: [0, 0],
        html: `<span style="transform:translate(-50%,-50%) rotate(${screenAngle(axis)}deg)">${text}</span>` }),
    }).addTo(groups.berths);
  });
}

function berthPopupHTML(b) {
  const cargo = b.cargo || (b.types || []).map((t) => CONFIG.vesselTypes[t]?.ko || t).join('·');
  const hex = pierColor(b);
  return `<div class="vpop">
    <div class="vpop__head" style="background:${hex}">
      <div style="flex:1"><h4>${b.code} · ${b.name || ''}
        ${b.redevelopment ? '<span class="badge badge--warn" style="background:rgba(255,255,255,.25);color:#fff">재개발</span>' : ''}
        ${b.inactive ? '<span class="badge" style="background:rgba(255,255,255,.2);color:#fff">비운영</span>' : ''}</h4>
        <div class="imo">${b.wharf || ''}${cargo ? ' · ' + cargo : ''}</div></div>
    </div>
    ${BERTH_PHOTOS.has(b.code) ? `<img src="img/berths/${b.code}.jpg" loading="lazy" alt="${b.code} 부두 운영"
         onerror="this.style.display='none'" style="width:100%;display:block;max-height:130px;object-fit:cover">` : ''}
    <div class="vpop__body">
      <div class="vpop__grid">
        <div class="k">안벽 길이</div><div class="v">${fmtNum(b.lengthM)} m</div>
        <div class="k">수심 · 흘수${b.zone === 'inner' ? ' (추정)' : ''}</div><div class="v">${b.depthM} m · ${b.maxDraftM} m</div>
        <div class="k">운영</div><div class="v">${b.operator || '-'}</div>
      </div>
    </div>
    <div class="vpop__foot">
      <button class="btn btn--primary btn--sm" data-schedule="${b.code}" style="flex:1">배정 가안 보기</button>
      <button class="btn btn--sm" data-plan="${b.code}">타임시트</button>
    </div>
  </div>`;
}

// ---- Lock gate -------------------------------------------------------------
function drawLockGate() {
  const g = LOCK_GATE;
  L.marker([g.lat, g.lon], {
    icon: L.divIcon({
      className: '', iconSize: [26, 26], iconAnchor: [13, 13],
      html: `<div style="width:26px;height:26px;border-radius:7px;background:#8b6be0;border:2px solid #fff;
        box-shadow:0 2px 6px rgba(0,0,0,.35);display:grid;place-items:center;color:#fff">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"
        stroke-linecap="round" stroke-linejoin="round"><path d="M3 21V6l9-3 9 3v15M3 21h18M8 21v-6a4 4 0 0 1 8 0v6"/></svg></div>`,
    }),
  }).addTo(groups.lock).bindTooltip(g.name, { direction: 'top', className: 'zone-label' });
}

// ---- Vessels (live) --------------------------------------------------------
const ARROW = `<svg class="vessel__arrow" width="14" height="18" viewBox="0 0 14 18"><path d="M7 0.5 L12.5 17 L7 13.2 L1.5 17 Z" fill="currentColor" stroke="#fff" stroke-width="1"/></svg>`;

export function renderVessels(list) {
  const filters = state.filters;
  const showLabels = map.getZoom() >= 14;
  const seen = new Set();

  list.forEach((v) => {
    if (!filters[v.type]) return; // type filter
    seen.add(v.mmsi);
    const hex = CONFIG.vesselTypes[v.type]?.hex || '#6b7b8c';
    const statusCls = v.status === 'inbound' || v.status === 'outbound' ? 'moving'
      : v.status === 'berthed' || v.status === 'working' ? 'berthed' : 'anchored';
    const selected = state.selectedVesselId === v.mmsi;
    const labelHTML = (showLabels || selected) ? `<span class="vessel__label">${esc(v.shipName)}</span>` : '';
    const scale = Math.max(0.68, Math.min(1.7, (v.loa || 150) / 200)); // 규격 차등: LOA 비례 마커 크기
    const html = `<div class="vessel ${statusCls} ${selected ? 'is-selected' : ''}" style="color:${hex}">
      ${selected ? '<div class="vessel__ring"></div>' : ''}
      ${statusCls === 'moving' ? '<div class="vessel__pulse"></div>' : ''}
      <div style="transform:rotate(${v.heading || 0}deg) scale(${scale.toFixed(2)});width:0;height:0">${ARROW}</div>
      ${labelHTML}</div>`;

    let m = vesselMarkers.get(v.mmsi);
    const icon = L.divIcon({ className: '', html, iconSize: [0, 0], iconAnchor: [0, 0] });
    if (!m) {
      m = L.marker([v.lat, v.lon], { pane: 'vesselPane', icon, riseOnHover: true });
      m.on('click', () => selectVessel(v.mmsi));
      m.bindPopup(() => vesselPopupHTML(v), { className: 'vessel-popup', offset: [0, -6], maxWidth: 280 });
      m.addTo(groups.vessels);
      vesselMarkers.set(v.mmsi, m);
    } else {
      m.setLatLng([v.lat, v.lon]);
      m.setIcon(icon);
    }
    m._vessel = v;
  });

  // remove markers no longer present / filtered out
  for (const [mmsi, m] of vesselMarkers) {
    if (!seen.has(mmsi)) { groups.vessels.removeLayer(m); vesselMarkers.delete(mmsi); }
  }
}

function selectVessel(mmsi) {
  set({ selectedVesselId: mmsi, view: 'vessel', panelOpen: true });
}

function highlightVessel(mmsi) {
  // re-render so the selection ring updates even if the vessel is off-water (scheduled)
  renderVessels([...vesselMarkers.values()].map((mm) => mm._vessel).filter(Boolean));
  const m = vesselMarkers.get(mmsi);
  if (m && m._vessel && Number.isFinite(m._vessel.lat) && Number.isFinite(m._vessel.lon)) {
    flyTo([m._vessel.lat, m._vessel.lon], Math.max(map.getZoom(), 14));
    setTimeout(() => m.openPopup(), 350);
  }
}

export function focusVesselOnMap(mmsi) { highlightVessel(mmsi); }
export function getVesselMarker(mmsi) { return vesselMarkers.get(mmsi); }
