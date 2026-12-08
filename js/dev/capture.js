// ============================================================================
// IP-BOSS · Dev-only quay capture tool (설계서 v2 · WS-1, step 1)
// ----------------------------------------------------------------------------
// Trace a real quay EDGE over satellite imagery to produce a WGS84 polyline
// you paste into QUAYS_INNER in js/data/facilities.js.
//
// Usage (browser console, dev only):
//   import('./js/dev/capture.js').then(m => m.startCapture())
//   → map switches to satellite; click along the built quay edge (NOT the
//     tidal waterline — Incheon's ~9 m range moves it tens of metres).
//   → window.dumpQuay()  copies the [[lat,lon],...] array to the clipboard
//   → window.undoQuay()  removes the last point
//   → m.stopCapture()    ends the session
//
// Trace each quay so the FIRST click is the berth-1 end (schematic order).
// This file ships no UI and is never imported by main.js — it's a tool.
// ============================================================================

import { getMap } from '../map/mapView.js';
import { set } from '../store.js';

let line = null;
let markers = [];
let buf = [];
let handler = null;
let active = false;

export function startCapture() {
  const map = getMap();
  if (!map) { console.warn('[capture] map not ready'); return; }
  set({ mapMode: 'satellite' });
  active = true;
  buf = [];
  markers = [];
  line = L.polyline([], { color: '#ff3b3b', weight: 2.5, dashArray: '4 4', pane: 'quays' }).addTo(map);

  handler = (e) => {
    const pt = [+e.latlng.lat.toFixed(6), +e.latlng.lng.toFixed(6)];
    buf.push(pt);
    line.setLatLngs(buf);
    const m = L.circleMarker(pt, { radius: 4, color: '#fff', weight: 1.5, fillColor: '#ff3b3b', fillOpacity: 1, pane: 'quays' })
      .bindTooltip(String(buf.length), { permanent: true, direction: 'top', className: 'berth-label' })
      .addTo(map);
    markers.push(m);
    console.log(`[capture] #${buf.length} ${pt[0]}, ${pt[1]}`);
  };
  map.on('click', handler);

  window.dumpQuay = () => {
    const s = JSON.stringify(buf);
    try { navigator.clipboard?.writeText(s); } catch (_) {}
    console.log('[capture] copied to clipboard:\n' + s);
    return buf;
  };
  window.undoQuay = () => {
    buf.pop();
    const m = markers.pop(); if (m) getMap().removeLayer(m);
    line.setLatLngs(buf);
    return buf;
  };
  window.clearQuay = () => {
    buf = [];
    markers.forEach((m) => getMap().removeLayer(m)); markers = [];
    line.setLatLngs(buf);
  };

  console.log('%c[capture] started — click along the quay edge; dumpQuay()/undoQuay()/clearQuay()', 'color:#00a8c8;font-weight:700');
}

export function stopCapture() {
  const map = getMap();
  if (handler && map) map.off('click', handler);
  if (line && map) map.removeLayer(line);
  markers.forEach((m) => map && map.removeLayer(m));
  line = null; markers = []; handler = null; active = false;
  console.log('[capture] stopped');
}

export function isCapturing() { return active; }
