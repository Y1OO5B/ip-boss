// ============================================================================
// IP-BOSS · Tiny reactive store (pub/sub) — single source of UI state
// ============================================================================

const listeners = new Map(); // key -> Set<fn>

export const state = {
  view: 'berthRequest',       // active side-panel view (v2: 선석신청이 기본/주 화면)
  panelOpen: false,          // 첫 로드는 지도부터 — 패널은 좌측 레일에서 열어 쓴다
  // 실사용: services/auth.js 가 로그인 결과를 여기 반영한다(role 은 계정에 붙은 값).
  //   신청자 | 중간관리자 | 최종관리자.  미로그인은 signedIn=false + '신청자'(읽기 전용).
  // ?demo=1 시연 모드에서만 헤더에서 role 을 직접 바꾼다('중간 담당자'/'최종 관리자').
  auth: { role: '신청자', user: null, signedIn: false },
  mapMode: 'nautical',        // nautical | satellite | dark — 기본은 일반 지도(팀 결정 2026-08-26)
  clockOffsetMin: 0,          // sim-time scrubbing (0 = live "now")
  filters: {                  // vessel type visibility
    container: true, bulk: true, tanker: true, lng: true,
    ferry: true, carcarrier: true, general: true,
  },
  layers: {                   // map overlay toggles (v2: 정박지·항로/항적 제거)
    vessels: true, berths: true, weather: false, congestion: true,
  },
  selectedVesselId: null,
  selectedBerthId: null,
  scheduleFor: null,          // berth code pre-selected for scheduling (P4)
  hoverCoord: null,           // [lat, lon] under cursor
  zoneFocus: null,            // zone id to fly to
};

export function get(path) {
  return path.split('.').reduce((o, k) => (o == null ? o : o[k]), state);
}

export function set(patch) {
  const changed = [];
  for (const [k, v] of Object.entries(patch)) {
    if (state[k] !== v) { state[k] = v; changed.push(k); }
  }
  changed.forEach((k) => emit(k, state[k]));
  if (changed.length) emit('*', state);
  return state;
}

/** Update a nested object slice (filters/layers) and notify. */
export function patchGroup(group, patch) {
  Object.assign(state[group], patch);
  emit(group, state[group]);
  emit('*', state);
}

export function on(key, fn) {
  if (!listeners.has(key)) listeners.set(key, new Set());
  listeners.get(key).add(fn);
  return () => listeners.get(key)?.delete(fn);
}

function emit(key, val) {
  listeners.get(key)?.forEach((fn) => {
    try { fn(val, state); } catch (e) { console.error('[store] listener error for', key, e); }
  });
}

/** The app's notion of "now" (supports time scrubbing for demos). */
export function now() {
  return new Date(Date.now() + state.clockOffsetMin * 60000);
}
