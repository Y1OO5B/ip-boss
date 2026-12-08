// ============================================================================
// IP-BOSS · Map view — Leaflet init, base layers, coordinate readout, controls
// ============================================================================

import { CONFIG } from '../config.js';
import { state, set, on } from '../store.js';
import { toDMS, $ } from '../util.js';

let map;
let baseLayers = {};
let labelLayer = null;

export function initMap() {
  map = L.map('map', {
    center: CONFIG.center,
    zoom: CONFIG.zoom,
    minZoom: CONFIG.minZoom,
    maxZoom: CONFIG.maxZoom,
    zoomControl: false,
    attributionControl: true,
    preferCanvas: true,
    maxBounds: CONFIG.bounds,
    maxBoundsViscosity: 0.2,   // 부드러운 경계(전 항역 이동 허용, 아주 멀리만 완만히 제동)
    zoomSnap: 0.5,
    wheelPxPerZoomLevel: 90,
  });

  // Base layers
  baseLayers.nautical = L.tileLayer(CONFIG.tiles.nautical.url, {
    attribution: CONFIG.tiles.nautical.attribution, maxZoom: CONFIG.tiles.nautical.maxZoom,
  });
  baseLayers.satellite = L.tileLayer(CONFIG.tiles.satellite.url, {
    attribution: CONFIG.tiles.satellite.attribution, maxZoom: CONFIG.tiles.satellite.maxZoom,
  });
  baseLayers.dark = L.tileLayer(CONFIG.tiles.dark.url, {
    attribution: CONFIG.tiles.dark.attribution, maxZoom: CONFIG.tiles.dark.maxZoom,
  });
  labelLayer = L.tileLayer(CONFIG.tiles.labels.url, { maxZoom: CONFIG.tiles.labels.maxZoom, pane: 'shadowPane' });

  applyMode(state.mapMode);

  L.control.scale({ imperial: false, metric: true, position: 'bottomright', maxWidth: 140 }).addTo(map);

  // Live cursor coordinate readout
  const readoutDec = $('#coord-dec');
  const readoutDms = $('#coord-dms');
  map.on('mousemove', (e) => {
    const { lat, lng } = e.latlng;
    set({ hoverCoord: [lat, lng] });
    if (readoutDec) readoutDec.textContent = `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
    if (readoutDms) readoutDms.textContent = `${toDMS(lat, true)}  ${toDMS(lng, false)}`;
  });

  // Zoom readout
  const zLabel = $('#zoom-level');
  const updZoom = () => { if (zLabel) zLabel.textContent = `z${map.getZoom()}`; };
  map.on('zoomend', updZoom); updZoom();

  // React to store changes
  on('mapMode', (m) => applyMode(m));

  // Re-flow map when panel opens/closes (size change)
  on('panelOpen', () => setTimeout(() => map.invalidateSize(), 300));

  return map;
}

function applyMode(mode) {
  Object.values(baseLayers).forEach((l) => map.removeLayer(l));
  map.removeLayer(labelLayer);
  const layer = baseLayers[mode] || baseLayers.nautical;
  layer.addTo(map);
  if (mode === 'satellite') labelLayer.addTo(map);
  document.body.dataset.mapMode = mode;
}

export function getMap() { return map; }

export function flyToZone(zone) {
  if (!zone || !map) return;
  map.flyTo([zone.center_lat, zone.center_lon], zone.zoom || 14, { duration: 0.8 });
}

export function flyTo(latlng, zoom) {
  if (!map || !latlng || !Number.isFinite(latlng[0]) || !Number.isFinite(latlng[1])) return;
  map.flyTo(latlng, zoom ?? Math.max(map.getZoom(), 15), { duration: 0.7 });
}

// Wire the custom zoom buttons (called from main after DOM is ready)
export function wireZoomButtons() {
  $('#zoom-in')?.addEventListener('click', () => map.zoomIn(1));
  $('#zoom-out')?.addEventListener('click', () => map.zoomOut(1));
  $('#zoom-home')?.addEventListener('click', () => map.flyTo(CONFIG.center, CONFIG.zoom, { duration: 0.7 }));
}
