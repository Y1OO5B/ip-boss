// ============================================================================
// IP-BOSS · API abstraction layer
// ----------------------------------------------------------------------------
// This is the SINGLE seam between the UI and the data source.
//
//   • MODE = 'mock'  -> served by ./mockBackend.js (deterministic simulation
//                       seeded from the team's real Incheon cargo analysis)
//   • MODE = 'live'  -> set window.IPBOSS_API_BASE and flip MODE; every method
//                       becomes a fetch() to the real backend (FastAPI/Spring
//                       proxying iCON · Port-MIS · IPA OpenAPI · AIS · KHOA · KMA).
//
// The method list below IS the backend contract. When the server is built,
// implement these endpoints and the frontend needs no other change.
// ============================================================================

import * as mock from './mockBackend.js';

export const API = {
  // window.IPBOSS_API_BASE(=Supabase Edge Function URL)가 설정되면 자동 live.
  // 주입: index.html의 config 스크립트(URL ?api= / localStorage / 하드코딩).
  MODE: (typeof window !== 'undefined' && window.IPBOSS_API_BASE) ? 'live' : 'mock',
  BASE: (typeof window !== 'undefined' && window.IPBOSS_API_BASE) || '/api',
};

/**
 * 엔드포인트별 마지막 응답의 출처(live | snapshot). 백엔드가 실데이터가 없으면 조용히
 * 스냅샷으로 폴백하므로, 화면이 '실데이터'라고 단정하지 않도록 여기에 기록해 둔다.
 * mock 모드에서는 비어 있다.
 */
export const API_SOURCE = {};

async function live(path, params) {
  const url = new URL(API.BASE + path, location.origin);
  if (params) Object.entries(params).forEach(([k, v]) => v != null && url.searchParams.set(k, v));
  const res = await fetch(url, { headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error(`API ${path} → ${res.status}`);
  API_SOURCE[path] = res.headers.get('X-IPBOSS-Source') || null;
  return res.json();
}

/**
 * Every method returns a Promise, exactly as a network call would, so swapping
 * mock↔live changes nothing in the callers.
 */
export const api = {
  // --- Reference / geospatial (source: IPA OpenAPI · Port-MIS 시설 · VWorld) --
  facilities:   () => dispatch('/facilities', null, mock.facilities),
  anchorages:   () => dispatch('/anchorages', null, mock.anchorages),
  zones:        () => dispatch('/zones', null, mock.zones),

  // --- Live traffic (source: 해양수산 빅데이터 AIS, 1-min) --------------------
  vessels:      (at) => dispatch('/vessels', { at: iso(at) }, () => mock.vessels(at)),

  // --- Berth planning (source: iCON 선석배정 · Port-MIS 선석배정) -------------
  berthPlan:    (range) => dispatch('/berth-plan', range, () => mock.berthPlan(range)),
  unassignedQueue: (at) => dispatch('/berth-queue', { at: iso(at) }, () => mock.unassignedQueue(at)),

  // --- Berth-plan WRITE contract (mock = local; live = POST/DELETE to backend) --
  berthPlanSave:   (a) => (API.MODE === 'live'
    ? fetch(API.BASE + '/berth-plan', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(a) }).then((r) => r.json())
    : Promise.resolve({ ok: true, local: true, assignId: a.assignId })),
  berthPlanDelete: (id) => (API.MODE === 'live'
    ? fetch(`${API.BASE}/berth-plan/${encodeURIComponent(id)}`, { method: 'DELETE' }).then((r) => r.json())
    : Promise.resolve({ ok: true, local: true })),

  // --- Anchorage waiting order (source: AIS + Port-MIS 정박지) ---------------
  waitingList:  (at) => dispatch('/waiting-list', { at: iso(at) }, () => mock.waitingList(at)),

  // --- Berth meeting (source: IPA 선석회의 · digitalized) --------------------
  berthMeeting: () => dispatch('/berth-meeting', null, mock.berthMeeting),

  // --- Congestion KPIs (source: Port-MIS 체선통계 · Ulsan-schema OpenAPI) -----
  congestion:   (period) => dispatch('/congestion', { period }, () => mock.congestion(period)),
  kpis:         (at) => dispatch('/kpis', { at: iso(at) }, () => mock.kpis(at)),

  // --- Lock gate (내항 갑문) schedule (source: IPA 갑문 OpenAPI) --------------
  lockGate:     (at) => dispatch('/lock-gate', { at: iso(at) }, () => mock.lockGate(at)),

  // --- Tide / tidal window (source: KHOA 바다누리 조위) ----------------------
  tide:         (at) => dispatch('/tide', { at: iso(at) }, () => mock.tide(at)),

  // --- Weather / marine (source: KMA 기상청 · 해양기상부이) ------------------
  weather:      (at) => dispatch('/weather', { at: iso(at) }, () => mock.weather(at)),

  // --- Ferry schedule (source: 국제여객터미널 · 카페리 정시 스케줄) ----------
  ferrySchedule:(at) => dispatch('/ferry', { at: iso(at) }, () => mock.ferrySchedule(at)),

  // --- Alerts (derived: 체선 스파이크 예방 · 갑문 조율 · 기상) ---------------
  alerts:       (at) => dispatch('/alerts', { at: iso(at) }, () => mock.alerts(at)),

  // --- Additional info: bunker price / freight index (source: 부가정보) ------
  extras:       () => dispatch('/extras', null, mock.extras),

  // --- 선석사용 신청 대상 선박 (live 전용: 입출항 신고 + 배정 제원) -----------
  //     mock 모드에는 원천이 없어 빈 배열 → 화면이 '실데이터 없음'을 안내한다.
  applicants:   () => dispatch('/applicants', null, () => []),
};

// Normalize the data.go.kr-style envelope ({resultCode,resultMsg,data}) to its
// payload, so every caller receives clean data whether mock or live.
function unwrap(r) {
  return r && typeof r === 'object' && 'resultCode' in r && 'data' in r ? r.data : r;
}

function dispatch(path, params, mockFn) {
  if (API.MODE === 'live') return live(path, params).then(unwrap);
  // Simulate async so the UI code path matches production exactly.
  return Promise.resolve().then(mockFn).then(unwrap);
}

function iso(d) { return d instanceof Date ? d.toISOString() : d; }
