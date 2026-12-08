// ============================================================================
// IP-BOSS · Bootstrap & integration hub
// ============================================================================

import { CONFIG } from './config.js';
import { state, set, patchGroup, on, now } from './store.js';
import { $, $$, el, pad2 } from './util.js';
import { icon } from './icons.js';
import { api } from './services/api.js';
import * as auth from './services/auth.js';
import { openAuthModal } from './ui/authModal.js';
import { bellHTML, toggleNotifications, closeNotifications, refreshNotifications } from './ui/notifications.js';
import { initMap, wireZoomButtons, getMap } from './map/mapView.js';
import { initLayers, renderVessels } from './map/layers.js';
import { VIEWS, RAIL } from './views/registry.js';

// 발표 시연 모드(?demo=1)에서는 v2 데모 화면과 '역할 전환' 게이트를 그대로 쓴다.
// 일반 접속은 실계정 로그인(Edge Function /auth/*)을 사용한다.
const DEMO = new URLSearchParams(location.search).has('demo');
// 시연 중 선택한 역할. auth 세션이 만료돼도 이 값으로 되돌린다.
let demoRole = '신청자';

// --- proj4: define Korean national grids for future live-data ingestion -----
function setupProj4() {
  if (typeof proj4 === 'undefined') return;
  proj4.defs('EPSG:5179', '+proj=tmerc +lat_0=38 +lon_0=127.5 +k=0.9996 +x_0=1000000 +y_0=2000000 +ellps=GRS80 +towgs84=0,0,0,0,0,0,0 +units=m +no_defs');
  proj4.defs('EPSG:5186', '+proj=tmerc +lat_0=38 +lon_0=127 +k=1 +x_0=200000 +y_0=600000 +ellps=GRS80 +towgs84=0,0,0,0,0,0,0 +units=m +no_defs');
  proj4.defs('EPSG:5174', '+proj=tmerc +lat_0=38 +lon_0=127.002890277778 +k=1 +x_0=200000 +y_0=500000 +ellps=bessel +towgs84=-145.907,505.034,685.756,-1.162,2.347,1.592,6.342 +units=m +no_defs');
  // gridToLatLng(x, y, epsg) → [lat, lng] for Leaflet (proj4 returns [lng, lat])
  window.gridToLatLng = (x, y, epsg = 'EPSG:5179') => { const [lng, lat] = proj4(epsg, 'EPSG:4326', [x, y]); return [lat, lng]; };
}

// ============================ HEADER =======================================
function buildHeader() {
  // 상단 메뉴는 좌측 레일과 완전히 중복이라 제거했다(레일이 아이콘+라벨로 전 항목을 담는다).
  $('#hdr').innerHTML = `
    <div class="hdr__brand">
      <div class="hdr__logo">
        <svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <circle cx="12" cy="5" r="2.2"/><path d="M12 7.2V21M5 13a7 7 0 0 0 14 0M4 13h2M18 13h2"/></svg>
      </div>
      <div class="hdr__title"><b>IP-BOSS</b><span>인천 내항(갑문항) 선석운영지원시스템</span></div>
    </div>
    <div class="hdr__spacer"></div>
    <div class="hdr__clock hdr__live"><span id="hdr-clock" style="padding-left:14px">--:--:--</span>
      <span style="color:var(--ipa-cyan-400);font-weight:600;font-size:11px">LIVE</span></div>
    ${DEMO ? '' : bellHTML()}
    <div class="hdr__nav hdr__role" style="margin-left:8px">
      <button data-role="login">${icon('users', { size: 15 })} <span class="label" id="role-label">${escHtml(headerLabel())}</span> <span style="opacity:.7">▾</span></button>
    </div>
  `;
  $('[data-role="login"]')?.addEventListener('click', (e) => {
    e.stopPropagation();
    closeNotifications();
    const btn = $('[data-role="login"]');
    DEMO ? openRoleMenu(btn) : openAccountMenu(btn);
  });
  $('#hdr-bell')?.addEventListener('click', (e) => {
    e.stopPropagation();
    closeRoleMenu();
    toggleNotifications($('#hdr-bell'));
  });
}

/** 헤더에 보이는 이름 — 데모는 역할, 실사용은 계정(미로그인이면 '로그인'). */
function headerLabel() {
  if (DEMO) return state.auth.role;
  const u = auth.currentUser();
  return u ? `${u.display_name} · ${u.role}` : '로그인';
}

// ---- 계정 메뉴 (실사용) ----------------------------------------------------
//   로그인 전이면 바로 로그인 모달, 로그인 후에는 계정 요약 + 로그아웃.
function openAccountMenu(btn) {
  if (roleMenu) { closeRoleMenu(); return; }
  const u = auth.currentUser();
  if (!u) { openAuthModal({ onDone: () => renderPanel(false) }); return; }
  roleMenu = el('div', { class: 'role-menu', html: `
    <div class="acct">
      <b>${escHtml(u.display_name)}</b>
      <small>${escHtml(u.role)}${u.org_name ? ` · ${escHtml(u.org_name)}` : ''}</small>
      ${u.login_id ? `<small class="dim">@${escHtml(u.login_id)}</small>` : ''}
    </div>
    <button data-logout><b>로그아웃</b><small>세션을 종료합니다</small></button>` });
  document.body.append(roleMenu);
  placeMenu(btn);
  roleMenu.querySelector('[data-logout]').addEventListener('click', async () => {
    closeRoleMenu();
    closeNotifications();
    await auth.logout();
    buildHeader();
    refreshNotifications();
    renderPanel(false);
    toast('로그아웃', '세션이 종료되었습니다.', 'info');
  });
  setTimeout(() => document.addEventListener('click', outsideRole, true), 0);
}

function placeMenu(btn) {
  const rect = btn.getBoundingClientRect();
  Object.assign(roleMenu.style, { position: 'fixed', top: `${rect.bottom + 6}px`,
    right: `${window.innerWidth - rect.right}px`, zIndex: 1200 });
}

// ---- role switcher (데모: 신청자/중간 담당자/최종 관리자) -------------------
//   보호 역할은 비밀번호 입력 후 전환 (데모용 게이트 — 실서비스는 백엔드 인증)
const ROLE_DEFS = [
  { r: '신청자', d: '선석 사용 신청', pw: null },
  { r: '중간 담당자', d: '신청 승인', pw: '3333' },
  { r: '최종 관리자', d: '변경·승인', pw: '5555' },
];
let roleMenu = null;
function closeRoleMenu() { roleMenu?.remove(); roleMenu = null; document.removeEventListener('click', outsideRole, true); }
function outsideRole(e) { if (roleMenu && !roleMenu.contains(e.target) && !e.target.closest('[data-role="login"]')) closeRoleMenu(); }
function openRoleMenu(btn) {
  if (roleMenu) { closeRoleMenu(); return; }
  roleMenu = el('div', { class: 'role-menu', html: ROLE_DEFS.map(({ r, d, pw }) =>
    `<button data-r="${r}" class="${state.auth.role === r ? 'is-active' : ''}"><b>${r}${pw ? ' 🔒' : ''}</b><small>${d}</small></button>`).join('') });
  document.body.append(roleMenu);
  placeMenu(btn);
  roleMenu.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => {
    const def = ROLE_DEFS.find((x) => x.r === b.dataset.r);
    if (!def.pw || state.auth.role === def.r) { switchRole(def.r); return; }
    askRolePassword(def);
  }));
  setTimeout(() => document.addEventListener('click', outsideRole, true), 0);
}
function switchRole(r) {
  demoRole = r;
  patchGroup('auth', { role: r });
  closeRoleMenu();
  toast('권한 전환', `${r} 권한으로 전환되었습니다.`, 'ok');
}
function askRolePassword(def) {
  roleMenu.innerHTML = `
    <div class="role-pw">
      <div class="role-pw__title"><b>${def.r}</b> 비밀번호</div>
      <input type="password" inputmode="numeric" autocomplete="off" class="req-input" id="role-pw-input" placeholder="비밀번호 입력"/>
      <div class="role-pw__err" id="role-pw-err"></div>
      <div class="row gap-8">
        <button class="btn btn--sm grow" id="role-pw-cancel">취소</button>
        <button class="btn btn--sm btn--primary grow" id="role-pw-ok">확인</button>
      </div>
    </div>`;
  const input = roleMenu.querySelector('#role-pw-input');
  const err = roleMenu.querySelector('#role-pw-err');
  const submit = () => {
    if (input.value === def.pw) { switchRole(def.r); return; }
    err.textContent = '비밀번호가 올바르지 않습니다.';
    input.value = ''; input.focus();
  };
  input.focus();
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') submit(); });
  roleMenu.querySelector('#role-pw-ok').addEventListener('click', submit);
  roleMenu.querySelector('#role-pw-cancel').addEventListener('click', closeRoleMenu);
}

// ---- 시작 시 역할 선택 모달 ------------------------------------------------
//   헤더의 역할 전환 메뉴와 '같은 권한 규칙'을 쓴다 — 보호 역할(중간/최종)은 여기서도
//   비밀번호를 요구한다. 모달이 게이트를 우회하는 뒷문이 되면 안 된다.
function openRoleModal() {
  const box = el('div', { class: 'role-modal__box' });
  const back = el('div', { class: 'role-modal' });
  back.append(box);

  const list = () => {
    box.innerHTML = `
      <div class="role-modal__head"><h3>역할 선택</h3><span>Role</span></div>
      <p class="role-modal__desc">권한에 따라 신청·승인 가능한 작업이 달라집니다.<br>나중에 우측 상단에서 언제든 바꿀 수 있습니다.</p>
      <div class="role-modal__list">
        ${ROLE_DEFS.map(({ r, d, pw }) => `<button data-r="${r}" class="${state.auth.role === r ? 'is-active' : ''}">
          <b>${r}${pw ? ' 🔒' : ''}</b><small>${d}</small></button>`).join('')}
      </div>
      <div class="role-modal__foot"><button data-skip>건너뛰기 (신청자로 계속)</button></div>`;
    box.querySelectorAll('[data-r]').forEach((b) => b.addEventListener('click', () => {
      const def = ROLE_DEFS.find((x) => x.r === b.dataset.r);
      if (!def.pw) { demoRole = def.r; patchGroup('auth', { role: def.r }); close(); return; }
      pwStep(def);
    }));
    box.querySelector('[data-skip]').addEventListener('click', close);
  };

  const pwStep = (def) => {
    box.innerHTML = `
      <div class="role-modal__head"><h3>${def.r}</h3><span>비밀번호 확인</span></div>
      <div class="role-pw" style="min-width:0;padding:0">
        <input type="password" inputmode="numeric" autocomplete="off" class="req-input" id="rm-pw" placeholder="비밀번호 입력"/>
        <div class="role-pw__err" id="rm-err"></div>
        <div class="row gap-8">
          <button class="btn btn--sm grow" id="rm-back">뒤로</button>
          <button class="btn btn--sm btn--primary grow" id="rm-ok">확인</button>
        </div>
      </div>`;
    const input = box.querySelector('#rm-pw');
    const err = box.querySelector('#rm-err');
    const ok = () => {
      if (input.value === def.pw) { demoRole = def.r; patchGroup('auth', { role: def.r }); close(); return; }
      err.textContent = '비밀번호가 올바르지 않습니다.';
      input.value = ''; input.focus();
    };
    input.focus();
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') ok(); });
    box.querySelector('#rm-ok').addEventListener('click', ok);
    box.querySelector('#rm-back').addEventListener('click', list);
  };

  const onKey = (e) => { if (e.key === 'Escape') close(); };
  function close() {
    document.removeEventListener('keydown', onKey);
    back.remove();
    // 라벨 갱신은 boot 의 on('auth') 구독이 이미 처리한다(중복 갱신 불필요).
  }
  // 배경 클릭으로 닫기(선택 안 하면 기본값 신청자 유지)
  back.addEventListener('click', (e) => { if (e.target === back) close(); });
  document.addEventListener('keydown', onKey);
  list();
  document.body.append(back);
}

// ============================ LEFT RAIL ====================================
function buildRail() {
  // 결재함에는 '내 차례' 건수를 배지로 띄운다 — 요청이 도착한 걸 화면을 열지 않고도 알아야 한다.
  $('#rail').innerHTML = RAIL.map((r) =>
    `<button data-view="${r.id}" title="${r.label}">${icon(r.icon, { size: 19 })}<span>${r.label}</span>${
      r.id === 'approvals' ? '<i class="rail__badge" id="rail-inbox" hidden></i>' : ''}</button>`).join('');
  // 같은 항목을 다시 누르면 패널을 닫는다(토글). openView 자체는 그대로 둬서
  // 다른 화면에서 프로그램적으로 이동할 때(meeting → 타임라인) 닫히지 않게 한다.
  $$('#rail button').forEach((b) => b.addEventListener('click', () => {
    const id = b.dataset.view;
    if (state.view === id && state.panelOpen) set({ panelOpen: false });
    else openView(id);
  }));
}

/**
 * 결재 대기 건수 배지. 목록 전체가 아니라 개수만 받아온다(/applications/inbox).
 * 관리자만 대상 — 신청자에겐 '내 차례'가 없다.
 */
async function refreshInbox() {
  const b = $('#rail-inbox');
  if (!b) return;
  if (!auth.signedIn() || !auth.isManager()) { b.hidden = true; return; }
  try {
    const r = await auth.call('/applications/inbox');
    const n = Number(r?.pending) || 0;
    b.textContent = n > 99 ? '99+' : String(n);
    b.hidden = n === 0;
  } catch { b.hidden = true; }
}

function syncActiveNav() {
  $$('#rail button').forEach((b) => b.classList.toggle('is-active', b.dataset.view === state.view));
}

// ============================ MAP MODES ====================================
function buildMapModes() {
  const modes = [['nautical', '지도'], ['satellite', '위성'], ['dark', '다크']];
  $('#map-modes').innerHTML = modes.map(([m, l]) =>
    `<button data-mode="${m}" class="${state.mapMode === m ? 'is-active' : ''}">${l}</button>`).join('');
  $$('#map-modes button').forEach((b) => b.addEventListener('click', () => {
    set({ mapMode: b.dataset.mode });
    $$('#map-modes button').forEach((x) => x.classList.toggle('is-active', x.dataset.mode === b.dataset.mode));
  }));
}

// ============================ BOTTOM TOOLBAR ===============================
function buildToolbar() {
  const btns = [
    ['filter', '선박필터', 'filter'],
    ['layers', '레이어', 'layers'],
    // '기상·조석'은 좌측 레일에 있어 중복 → 하단 툴바에서 제거(2026-08-26)
    ['live', '라이브맵', 'radio'],
  ];
  $('#map-toolbar').innerHTML = btns.map(([id, label, ic]) =>
    `<button data-tool="${id}" class="${id === 'live' ? 'is-on' : ''}">${icon(ic, { size: 20 })}<span>${label}</span></button>`).join('');
  $$('#map-toolbar button').forEach((b) => b.addEventListener('click', (e) => onTool(b.dataset.tool, b, e)));
}

let liveOn = true;
let popoverTool = null;
function onTool(tool, btn) {
  const wasOpen = popoverTool === tool && popover;
  closePopover();
  if (wasOpen && (tool === 'filter' || tool === 'layers')) { popoverTool = null; return; }
  if (tool === 'filter') { popoverTool = 'filter'; return openFilterPopover(btn); }
  if (tool === 'layers') { popoverTool = 'layers'; return openLayerPopover(btn); }
  if (tool === 'live') {
    liveOn = !liveOn; btn.classList.toggle('is-on', liveOn);
    toast('라이브맵', liveOn ? 'AIS 실시간 갱신 켜짐 (1분 주기 상당)' : '실시간 갱신 일시정지', liveOn ? 'ok' : 'warn');
  }
}

// ---- popovers -------------------------------------------------------------
let popover = null;
function closePopover() { popover?.remove(); popover = null; popoverTool = null; document.removeEventListener('click', outsidePopover, true); }
function outsidePopover(e) { if (popover && !popover.contains(e.target) && !e.target.closest('#map-toolbar')) closePopover(); }

function openPopover(anchorBtn, html) {
  closePopover();
  popover = el('div', { class: 'card', html });
  Object.assign(popover.style, {
    position: 'absolute', bottom: '84px', left: '50%', transform: 'translateX(-50%)',
    zIndex: 700, width: '300px', boxShadow: 'var(--shadow-panel)', maxHeight: '58vh', overflow: 'auto',
  });
  $('#stage').append(popover);
  setTimeout(() => document.addEventListener('click', outsidePopover, true), 0);
  return popover;
}

function openFilterPopover(btn) {
  const rows = Object.entries(CONFIG.vesselTypes).map(([k, t]) =>
    `<label class="lrow" style="cursor:pointer;padding:8px 10px">
      <input type="checkbox" data-type="${k}" ${state.filters[k] ? 'checked' : ''} style="accent-color:${t.hex};width:16px;height:16px"/>
      <span class="lrow__tag" style="background:${t.hex};width:10px;height:10px;border-radius:3px;align-self:center"></span>
      <span class="grow" style="font-size:13px;font-weight:600">${t.ko}</span>
    </label>`).join('');
  const p = openPopover(btn, `
    <div class="card__head"><h3>${icon('filter', { size: 14 })} 선박 필터</h3></div>
    <div class="card__body" style="padding:6px">${rows}
      <div class="row gap-8" style="margin-top:8px;padding:0 4px">
        <button class="btn btn--sm grow" data-all="1">전체</button>
        <button class="btn btn--sm grow" data-all="0">해제</button>
      </div></div>`);
  p.querySelectorAll('input[data-type]').forEach((c) => c.addEventListener('change', () => {
    patchGroup('filters', { [c.dataset.type]: c.checked }); refreshVessels();
  }));
  p.querySelectorAll('[data-all]').forEach((b) => b.addEventListener('click', () => {
    const val = b.dataset.all === '1';
    const patch = {}; Object.keys(CONFIG.vesselTypes).forEach((k) => patch[k] = val);
    patchGroup('filters', patch); refreshVessels();
    p.querySelectorAll('input[data-type]').forEach((c) => c.checked = val);
  }));
}

function openLayerPopover(btn) {
  const items = [
    ['vessels', '선박 (AIS)'], ['berths', '선석 안벽'],
  ];
  const rows = items.map(([k, label]) =>
    `<label class="lrow" style="cursor:pointer;padding:9px 10px">
      <input type="checkbox" data-layer="${k}" ${state.layers[k] ? 'checked' : ''} style="accent-color:var(--ipa-blue-500);width:16px;height:16px"/>
      <span class="grow" style="font-size:13px;font-weight:600">${label}</span>
    </label>`).join('');
  const p = openPopover(btn, `<div class="card__head"><h3>${icon('layers', { size: 14 })} 지도 레이어</h3></div>
    <div class="card__body" style="padding:6px">${rows}</div>`);
  p.querySelectorAll('input[data-layer]').forEach((c) => c.addEventListener('change', () => {
    patchGroup('layers', { [c.dataset.layer]: c.checked });
  }));
}

// ============================ LEGEND =======================================
function buildLegend() {
  const types = Object.entries(CONFIG.vesselTypes);
  const lg = $('#map-legend');
  lg.innerHTML = `
    <h4>선종 · 상태 <button class="map-legend__toggle" id="legend-toggle" title="범례 접기">${icon('chevronDown', { size: 13 })}</button></h4>
    <div class="map-legend__body">
      <div class="lg-grid">
        ${types.map(([k, t]) => `<div class="lg"><span class="sw tri" style="background:${t.hex}"></span>${t.ko}</div>`).join('')}
      </div>
      <div class="lg-grid" style="margin-top:6px;border-top:1px solid var(--chrome-line);padding-top:6px">
        <div class="lg"><span class="sw" style="background:var(--ok-500)"></span>접안·하역</div>
        <div class="lg"><span class="sw" style="background:var(--warn-500)"></span>정박 대기</div>
        <div class="lg"><span class="sw" style="background:var(--info-500);border-radius:50%"></span>입·출항</div>
        <div class="lg"><span class="sw" style="background:#8b6be0;border-radius:50%"></span>갑문</div>
      </div>
    </div>`;
  $('#legend-toggle').addEventListener('click', () => lg.classList.toggle('collapsed'));
}

// ============================ PANEL ========================================
let renderToken = 0;
async function renderPanel(isRefresh = false) {
  const id = state.view;
  const mod = VIEWS[id];
  if (!mod) return;
  const meta = mod.meta;
  syncActiveNav();

  // panel width per view
  // wide 패널이 화면 절반을 넘어 지도를 가렸다 → 기본 폭(384px)과의 차이를 절반으로 줄인다.
  //   기존 wide = min(780px, 66vw) → 새 wide = (기존 + 384px) / 2 = min(582px, 33vw + 192px)
  $('#app').style.setProperty('--panel-cur-w',
    meta.wide ? 'min(582px, calc(33vw + 192px))' : '384px');

  $('#panel-head').innerHTML = `
    <div class="ico">${icon(meta.icon, { size: 18 })}</div>
    <div class="grow"><h2>${meta.title}</h2><div class="sub">${meta.sub}</div></div>
    <button class="panel__close" id="panel-close" title="닫기">${icon('chevronL', { size: 16 })}</button>`;
  $('#panel-close').addEventListener('click', () => set({ panelOpen: false }));

  const body = $('#panel-body');
  const prevTop = isRefresh ? body.scrollTop : 0;
  const prevGantt = isRefresh ? body.querySelector('.gantt')?.scrollLeft : 0;
  if (!isRefresh) body.innerHTML = `<div class="row" style="justify-content:center;padding:40px"><span class="spinner"></span></div>`;

  const token = ++renderToken;
  try {
    const data = await mod.load();
    if (token !== renderToken) return; // superseded
    mod.render(body, data);
    if (isRefresh) {
      body.scrollTop = prevTop;
      const g = body.querySelector('.gantt'); if (g && prevGantt) g.scrollLeft = prevGantt;
    }
  } catch (e) {
    console.error('[panel]', id, e);
    // 성공 경로와 같은 토큰 가드가 필요하다 — 늦게 도착한 실패 응답이 이미 바뀐
    // 다른 뷰의 본문을 덮어써서 제목과 내용이 어긋나던 문제.
    if (token !== renderToken) return;
    body.innerHTML = `<div class="empty">데이터를 불러오지 못했습니다.<br>
      <span class="dim">${escHtml(e.message || e)}</span></div>`;
  }
}

function openView(id) {
  set({ view: id, panelOpen: true });
}

function applyPanelOpen() {
  const open = state.panelOpen;
  $('#app').classList.toggle('panel-open', open);
  $('#panel').classList.toggle('is-hidden', !open);
  $('#panel-handle').classList.toggle('hidden', open);
  setTimeout(() => getMap()?.invalidateSize(), 300);
}

// ============================ REFRESH LOOP =================================
async function refreshVessels() {
  if (!liveOn || !getMap()) return;   // 지도 초기화가 실패했으면 그릴 곳이 없다
  try {
    const list = await api.vessels(now());
    renderVessels(list);
    updateLiveCounts(list);
  } catch (e) { console.error('[vessels]', e); }
}

function updateLiveCounts() { /* reserved: header live badges */ }

// ============================ CLOCK ========================================
function updateClock() {
  const d = now();
  const c = $('#hdr-clock');
  if (c) c.textContent = `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}  ${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
}

// ============================ TOASTS =======================================
/** 사용자·서버가 준 문자열을 innerHTML 에 넣기 전에 통과시킨다. */
function escHtml(s) {
  return String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

function toast(title, desc, level = 'info') {
  const colors = { ok: 'var(--ok-500)', warn: 'var(--warn-500)', danger: 'var(--danger-500)', info: 'var(--ipa-cyan-500)' };
  const t = el('div', { class: 'toast', html: `
    <div class="toast__bar" style="background:${colors[level] || colors.info}"></div>
    <div class="grow"><div class="toast__t">${escHtml(title)}</div>${
      desc ? `<div class="toast__d">${escHtml(desc)}</div>` : ''}</div>` });
  $('#toasts').append(t);
  setTimeout(() => { t.style.transition = 'opacity .3s, transform .3s'; t.style.opacity = '0'; t.style.transform = 'translateX(20px)'; setTimeout(() => t.remove(), 300); }, 4200);
}

// ============================ BOOT =========================================
function boot() {
  auth.initAuth();          // 저장된 세션을 store 에 반영(첫 렌더가 로그인 상태를 알도록)
  // 시연(?demo=1)은 계정 역할이 아니라 '데모 역할'로 돈다. 실계정으로 로그인해 둔 상태에서
  // 시연 URL 을 열면 헤더·승인 버튼이 계정 역할('최종관리자')을 읽어 데모 게이트
  // ('최종 관리자' — 띄어쓰기가 다르다)와 어긋난다. 여기서 데모 기본값으로 되돌린다.
  if (DEMO) { demoRole = '신청자'; patchGroup('auth', { role: demoRole }); }
  auth.warm();              // Edge Function 콜드 스타트를 첫 실제 요청 전에 흡수
  setupProj4();
  buildHeader();
  buildRail();
  buildMapModes();
  buildToolbar();
  buildLegend();

  // ⚠ 지도는 Leaflet CDN 에 의존한다. 발표장 회선에서 CDN 이 한 번 막히면
  //   L 이 없어 initMap() 이 던지고, 그 아래 배선이 전부 끊겨 신청·결재 화면까지
  //   먹통이 된다. 지도 실패가 나머지를 죽이지 않게 여기서 끊는다.
  let mapOk = true;
  try {
    initMap();
    wireZoomButtons();
    initLayers();
  } catch (e) {
    mapOk = false;
    console.error('[map] 초기화 실패 — 지도 없이 계속합니다', e);
    const el = $('#map');
    if (el) {
      el.innerHTML = '<div class="map-down">지도를 불러오지 못했습니다<span>'
        + '네트워크가 지도 서버(unpkg·OpenStreetMap)에 닿지 못했습니다. '
        + '신청·결재 화면은 그대로 쓸 수 있습니다.</span></div>';
    }
    set({ panelOpen: true });   // 지도가 없으면 패널이라도 열어 준다
  }

  // store subscriptions
  on('view', () => renderPanel(false));
  on('panelOpen', applyPanelOpen);
  on('auth', () => {
    // 시연 모드는 계정 역할과 무관하게 데모 역할을 유지한다. 세션이 만료돼 auth 가
    // role 을 '신청자'로 되돌리면 발표 도중 승인 버튼이 사라진다.
    if (DEMO && state.auth.role !== demoRole) { patchGroup('auth', { role: demoRole }); return; }
    const l = $('#role-label'); if (l) l.textContent = headerLabel();
    refreshInbox(); refreshNotifications(); renderPanel(false);
  });
  on('selectedVesselId', (idv) => { if (idv) openView('vessel'); });
  // selectedBerthId → highlight + popup CTA handled in js/map/layers.js

  // initial paint
  applyPanelOpen();
  renderPanel(false);
  if (mapOk) refreshVessels();
  updateClock();

  // loops — 폴링은 Supabase Edge 호출을 직접 소비하므로 '보이는 탭'에서만 돈다.
  // (백그라운드 탭을 켜둔 채로 두면 아무도 안 보는 화면이 무료 한도를 태운다)
  const visible = () => !document.hidden;
  const panelLive = () => !VIEWS[state.view]?.meta?.static;
  if (mapOk) setInterval(() => { if (visible()) refreshVessels(); }, CONFIG.refreshMs);
  setInterval(() => { if (visible() && panelLive()) renderPanel(true); }, CONFIG.panelRefreshMs);
  // 결재 대기 배지 · 알림 — 폴링 비용을 아끼려 패널과 같은 주기(60초)에 묶는다.
  setInterval(() => { if (visible()) { refreshInbox(); refreshNotifications(); } }, CONFIG.panelRefreshMs);
  setInterval(updateClock, 1000);              // 로컬 계산 — API 호출 없음
  // 탭으로 돌아오면 주기를 기다리지 않고 즉시 한 번 갱신(멈춰 있던 화면을 최신화)
  document.addEventListener('visibilitychange', () => {
    if (!visible()) return;
    refreshVessels();
    refreshInbox(); refreshNotifications();
    if (panelLive()) renderPanel(true);
  });

  window.IPBOSS = { toast, openView, renderPanel, refreshInbox };
  if (DEMO) { openRoleModal(); return; }            // 시연: 역할 선택
  // 저장된 토큰이 아직 살아 있으면 그대로 쓰고, 아니면 로그인 모달을 띄운다.
  auth.refresh().then((u) => {
    refreshInbox(); refreshNotifications();
    if (!u) openAuthModal({ onDone: () => renderPanel(false) });
  });
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
else boot();
