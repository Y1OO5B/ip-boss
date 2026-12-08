// ============================================================================
// IP-BOSS · 인증 세션 (Edge Function /auth/*)
// ----------------------------------------------------------------------------
// 토큰은 localStorage 에 둔다. 서버 세션(app_sessions)이 12시간 만료라 만료된
// 토큰으로 호출하면 401 이 오는데, 그때 로컬 세션도 같이 지워서 "로그인된 척"
// 하는 화면이 남지 않게 한다.
//
// ⚠ 이 프로토타입의 인증은 자체 구현이다(Supabase Auth 아님). 운영 전환 시
//    Supabase Auth 로 옮기고 여기 call() 만 교체하면 화면은 그대로 쓸 수 있다.
// ============================================================================

import { API } from './api.js';
import { patchGroup } from '../store.js';

const KEY = 'ipboss.session';

/**
 * ?demo=1 은 발표용 고정 화면이다. 실계정 세션이 살아 있는 채로 시연 URL 을 열면
 * 헤더는 데모 역할('신청자')을 말하는데 결재함은 진짜 최종관리자 권한으로 열린다 —
 * 화면과 권한이 어긋난 상태로 발표가 돈다.
 * → 시연 모드에서는 저장된 세션을 지우지 않고 **없는 것처럼** 다룬다.
 *   (localStorage 는 그대로라 ?demo=1 을 떼면 원래 로그인 상태로 돌아온다)
 */
const DEMO = typeof location !== 'undefined' && new URLSearchParams(location.search).has('demo');

/** 라이브 백엔드가 없으면(로컬 mock) 인증 기능 자체를 못 쓴다 — 화면에서 안내한다. */
export const AUTH_AVAILABLE = API.MODE === 'live';

let session = restore();

function restore() {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (s && typeof s.token === 'string' && s.user) return s;
  } catch { /* 손상된 값은 무시 */ }
  return null;
}

/** 세션 교체 + store 반영. s=null 이면 로그아웃. */
function apply(s) {
  session = s;
  try { s ? localStorage.setItem(KEY, JSON.stringify(s)) : localStorage.removeItem(KEY); } catch { /* 사파리 프라이빗 */ }
  if (DEMO) return;   // 시연 화면의 역할은 main.js 의 demoRole 이 정한다
  patchGroup('auth', {
    role: s?.user?.role || '신청자',
    user: s?.user || null,
    signedIn: !!s,
  });
}

export function currentUser() { return DEMO ? null : (session?.user || null); }
/** 세션 토큰. call() 로 감쌀 수 없는 요청(파일 원본 업로드)에서만 쓴다. */
export function token() { return DEMO ? null : (session?.token || null); }
export function signedIn() { return !DEMO && !!session; }
export function role() { return DEMO ? '신청자' : (session?.user?.role || '신청자'); }
export function isManager() { return role() === '중간관리자' || role() === '최종관리자'; }

/**
 * 백엔드 호출. 로그인 상태면 Bearer 토큰을 붙인다.
 * 서버는 실패를 {error:"..."} 로 주므로 그 문구를 그대로 사용자에게 보여준다.
 *
 * ⚠ Edge Function 이 한동안 놀다 깨어날 때, 게이트웨이가 CORS 헤더 없는 오류를
 *   돌려주며 fetch 자체가 TypeError 로 끊기는 일이 있다(실측). 이때는 요청이
 *   서버에 닿았는지 알 수 없으므로
 *     · GET  → 한 번 자동 재시도(부작용 없음)
 *     · 그 외 → retry:true 를 준 호출만 재시도. 멱등키(client_ref)가 있어야 안전하다.
 *
 * @param {{method?:string, body?:any, auth?:boolean, retry?:boolean}} opt
 */
export async function call(path, { method = 'GET', body, auth = true, retry } = {}) {
  if (!AUTH_AVAILABLE) throw new Error('라이브 백엔드에 연결되어 있지 않습니다.');
  const headers = { Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (auth && !DEMO && session?.token) headers.Authorization = `Bearer ${session.token}`;
  const canRetry = retry ?? (method === 'GET');

  let res;
  for (let attempt = 0; ; attempt++) {
    try {
      res = await fetch(API.BASE + path, {
        method, headers, body: body === undefined ? undefined : JSON.stringify(body),
      });
      break;
    } catch (e) {
      if (canRetry && attempt === 0) { await sleep(900); continue; }
      throw new Error('네트워크 오류로 요청이 전달되지 않았습니다. 잠시 후 다시 시도해 주세요.');
    }
  }

  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = null; }

  if (!res.ok) {
    // 세션 만료/무효 → 로컬 세션도 정리해서 화면과 서버 상태를 일치시킨다.
    if (res.status === 401 && auth && session) apply(null);
    throw new Error(data?.error || `요청이 실패했습니다 (HTTP ${res.status})`);
  }
  return data;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** 첫 실제 요청이 콜드 스타트를 뒤집어쓰지 않도록 미리 한 번 깨워 둔다. */
export function warm() {
  if (!AUTH_AVAILABLE) return;
  fetch(`${API.BASE}/health`, { headers: { Accept: 'application/json' } }).catch(() => {});
}

// ── 인증 동작 ───────────────────────────────────────────────────────────────
export async function signup(payload) {
  const r = await call('/auth/signup', { method: 'POST', body: payload, auth: false });
  apply({ token: r.token, user: r.user });
  return r.user;
}

export async function login(loginId, password) {
  const r = await call('/auth/login', { method: 'POST', body: { loginId, password }, auth: false });
  apply({ token: r.token, user: r.user });
  return r.user;
}

export async function logout() {
  try { await call('/auth/logout', { method: 'POST', body: {} }); } catch { /* 서버가 죽어도 로컬은 정리 */ }
  apply(null);
}

/**
 * 저장된 토큰이 아직 유효한지 확인하고 사용자 정보를 최신화한다.
 * (다른 기기에서 로그아웃했거나 12시간이 지난 경우를 첫 화면에서 걸러낸다)
 */
export async function refresh() {
  if (DEMO || !session || !AUTH_AVAILABLE) { apply(session); return null; }
  try {
    const r = await call('/auth/me');
    if (!r?.user) { apply(null); return null; }
    apply({ token: session.token, user: r.user });
    return r.user;
  } catch {
    return null;   // call() 이 401 이면 이미 세션을 지웠다
  }
}

/** 앱 부팅 시 store 를 저장된 세션과 맞춘다. */
export function initAuth() { apply(session); }
