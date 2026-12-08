// ============================================================================
// IP-BOSS · 화면 A — 선석사용 신청 → 승인 → 타임라인 (발표 시연 핵심)
//   시드 고정. 제원 자동입력 · 적합성 ✓✓⚠ · 결재선 4단계 · 신규막대.
// ============================================================================

import { state, patchGroup } from '../store.js';
import {
  DEMO_VESSELS, DEMO_BERTHS, validateRequest, APPROVAL_STEPS, TIMELINE_ROWS,
  INDIGO, fmtDWT, TIDE_WINDOW_MIN,
} from '../data/demoV2.js';
import { BERTHS } from '../data/facilities.js';
import { api, API_SOURCE } from '../services/api.js';

export const meta = {
  id: 'berthRequest', title: '선석사용 신청', sub: 'Berth Application · 신청→승인→타임라인',
  icon: 'calendar', wide: true, static: true,
};

// ── 지속 상태(패널 재렌더 사이 유지) ────────────────────────────────────────
// 기본은 실데이터. 데모(슬라이드 인쇄값 재현)는 ?demo=1 로만 켠다.
// ⚠ demoV2.js 픽스처는 재발표 가능성 때문에 삭제하지 않고 남겨 둔다(시연 사양).
//   재현이 필요하면 https://<사이트>/?demo=1 로 접속하면 토글이 다시 나타난다.
export const DEMO_ENABLED = new URLSearchParams(location.search).has('demo');
const S = { vesselId: 'skp2', berthCode: null, etb: null, submitted: false, deputy: false, manager: false,
  mode: DEMO_ENABLED ? 'demo' : 'live', liveVessels: null, liveHighs: [], loading: false };

// 실데이터 선석 = 내항 47선석(facilities.js). 데모 선석은 슬라이드 라벨(HJ-3 등) 유지.
const liveBerths = () => BERTHS.filter((b) => b.zone === 'inner');
function vesselList() { return S.mode === 'live' ? (S.liveVessels || []) : DEMO_VESSELS; }
function berthList() { return S.mode === 'live' ? liveBerths() : DEMO_BERTHS; }
function curVessel() { const L = vesselList(); return L.find((v) => v.id === S.vesselId) || L[0]; }
function curBerth() { const L = berthList(); return L.find((b) => b.code === S.berthCode) || L[0]; }

/**
 * datetime-local 입력값(YYYY-MM-DDTHH:mm)은 '로컬 시각' 문자열이다.
 * 실데이터의 ISO(…Z / +00:00)를 그대로 slice 하면 KST 기준 9시간 어긋난다.
 * 데모 값('2026-08-25T14:00')은 이미 오프셋이 없는 로컬 표기라 그대로 통과시킨다.
 */
function toLocalInput(iso) {
  if (!iso) return null;
  if (!/[Zz]|[+-]\d{2}:?\d{2}$/.test(iso)) return String(iso).slice(0, 16);
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** 실데이터 검증 — 제원 결측 허용 + 실측 만조(갑문 통과창) 사용. */
function validateLive(v, b, etbISO, highs) {
  if (!v || !b) return [];
  const out = [];
  if (v.loa == null) out.push({ level: 'warn', text: 'LOA 미상 — 제원 확인 필요' });
  else { const ok = v.loa <= b.lengthM; out.push({ level: ok ? 'ok' : 'bad', text: `LOA ${v.loa}m ${ok ? '≤' : '>'} 선석 ${b.lengthM}m` }); }
  const lim = b.maxDraftM ?? b.depthM;
  if (v.draft == null) out.push({ level: 'warn', text: '흘수 미상 — 제원 확인 필요' });
  else { const ok = v.draft <= lim; out.push({ level: ok ? 'ok' : 'bad', text: `흘수 ${v.draft.toFixed(1)}m ${ok ? '≤' : '>'} 접안한계 ${lim}m` }); }
  const t = new Date(etbISO).getTime();
  if (!highs.length) out.push({ level: 'warn', text: '조석 자료 없음 — 갑문 통과창 확인 불가' });
  else {
    const inWin = highs.some((h) => Math.abs(new Date(h).getTime() - t) <= TIDE_WINDOW_MIN * 60000);
    out.push({ level: inWin ? 'ok' : 'warn',
      text: inWin ? '갑문 통과창 이내 — 양호 (실측 만조)' : '갑문 통과창 이탈 — 경고 (실측 만조)' });
  }
  return out;
}

/** 실데이터 로드: 신청 대상 선박 + 실측 만조. 실패해도 데모 모드는 영향 없음. */
async function loadLive() {
  if (S.liveVessels || S.loading) return;
  S.loading = true; rerender();
  try {
    const [vs, tide] = await Promise.all([api.applicants(), api.tide(new Date())]);
    S.liveVessels = Array.isArray(vs) ? vs : [];
    S.liveHighs = ((tide && tide.extremes) || []).filter((e) => e.hlCode === 'H').map((e) => e.tphTime);
  } catch (e) {
    S.liveVessels = [];
    console.warn('[berthRequest] 실데이터 로드 실패', e);
  }
  S.loading = false;
  syncFromVessel();
  if (stillMine()) rerender();   // 떠난 뷰면 그리지 않는다
}
function syncFromVessel() {
  const v = curVessel(); const bl = berthList();
  if (!v) { S.berthCode = bl[0]?.code ?? null; S.etb = null; }
  else {
    // 실데이터는 직전 배정 선석/입항예정이 없을 수 있다 → 목록 첫 선석·현재시각으로 대체
    S.berthCode = (v.berth && bl.some((b) => b.code === v.berth)) ? v.berth : (bl[0]?.code ?? null);
    S.etb = toLocalInput(v.etb) || toLocalInput(new Date().toISOString());
  }
  S.vesselId = v?.id ?? S.vesselId;
  S.submitted = false; S.deputy = false; S.manager = false;
}
if (S.berthCode === null) syncFromVessel();

export async function load() { return { vessels: DEMO_VESSELS, berths: DEMO_BERTHS }; }

let _el;
export function render(el) {
  _el = el;
  if (S.mode === 'live' && !S.liveVessels && !S.loading) { loadLive(); return; }   // 자체 rerender
  draw();
}

// 비동기 로드 완료 시 이미 다른 뷰로 바뀌었으면 그리지 않는다(같은 #panel-body 를 공유한다).
function stillMine() { return _el && _el.isConnected && state.view === meta.id; }
function rerender() { draw(); }

function draw() {
  const el = _el;
  const live = S.mode === 'live';
  const v = curVessel();
  const b = curBerth();
  const checks = !v || !b ? [] : (live ? validateLive(v, b, S.etb, S.liveHighs) : validateRequest(v, b, S.etb));
  const blocked = checks.some((c) => c.level === 'bad'); // 충돌(적색) → 제출 차단
  const role = state.auth?.role || '신청자';
  const VL = vesselList(), BL = berthList();

  if (!v || !b) {
    el.innerHTML = `<div class="card"><div class="card__head"><h3>선석사용신청서</h3>
      ${DEMO_ENABLED ? `<div class="seg" style="margin-left:auto">
        <button data-src="demo">데모</button>
        <button class="is-active" data-src="live">실데이터</button></div>` : ''}</div>
      <div class="card__body"><p class="dim">${S.loading ? '실데이터 불러오는 중…' : '표시할 선박이 없습니다.'}</p></div></div>`;
    el.querySelectorAll('[data-src]').forEach((btn) => btn.addEventListener('click', () => switchMode(btn.dataset.src)));
    return;
  }

  el.innerHTML = `
    <div class="card">
      <div class="card__head"><h3>선석사용신청서</h3>
        <span class="dim" style="font-size:11px">항만시설 사용신청(승낙)서 · 온라인</span>
        ${live && API_SOURCE['/applicants'] === 'snapshot'
          ? '<span class="badge badge--warn" style="margin-left:auto">실데이터 없음 — 대체 표시 중</span>' : ''}
        ${DEMO_ENABLED ? `<div class="seg" style="margin-left:auto" role="group" aria-label="데이터 소스">
          <button class="${live ? '' : 'is-active'}" data-src="demo" title="발표 시연 시드(슬라이드 인쇄값)">데모</button>
          <button class="${live ? 'is-active' : ''}" data-src="live" title="실제 입출항 신고 + 내항 47선석 + 실측 만조">실데이터</button>
        </div>` : ''}
      </div>
      <div class="card__body">
        <div class="req-field">
          <label>선박 선택 ${live ? '<span class="dim" style="font-size:11px">· 최근 입출항 신고 ' + VL.length + '척</span>' : ''}</label>
          ${S.loading ? '<div class="req-input dim">실데이터 불러오는 중…</div>'
            : VL.length ? `<select id="rq-vessel" class="req-input">
            ${VL.map((x) => `<option value="${x.id}" ${x.id === S.vesselId ? 'selected' : ''}>${x.name}${x.hasSpec === false ? ' (제원 미상)' : ''}</option>`).join('')}
          </select>` : '<div class="req-input dim">실데이터 없음 — 라이브 백엔드 연결을 확인하세요</div>'}
        </div>

        <div class="req-auto">
          <span class="dim" style="font-size:11px">선박 선택 시 자동 입력</span>
          <div class="req-chips">
            ${chip('LOA', v.loa != null ? `${v.loa} m` : '–', true)}
            ${chip('흘수', v.draft != null ? `${v.draft.toFixed(1)} m` : '–', true)}
            ${chip('DWT', v.dwt != null ? fmtDWT(v.dwt) : '–', true)}
            ${chip('호출부호', v.callSign || '–')}
            ${chip('총톤수', v.grossTon != null ? `${fmtDWT(v.grossTon)} T` : '–')}
            ${chip('선사', v.operator || '–')}
            ${chip('화물', v.cargo || '–')}
          </div>
        </div>

        <div class="req-grid2">
          <div class="req-field"><label>희망 선석</label>
            <select id="rq-berth" class="req-input">
              ${BL.map((x) => `<option value="${x.code}" ${x.code === S.berthCode ? 'selected' : ''}>${x.code} · ${x.name}</option>`).join('')}
            </select>
          </div>
          <div class="req-field"><label>희망 접안</label>
            <input id="rq-etb" type="datetime-local" class="req-input" value="${(S.etb || '').slice(0, 16)}"/>
          </div>
        </div>

        <div class="section-title" style="margin-top:14px">적합성 자동 검증</div>
        <div class="val-box">
          ${checks.map((c) => `<div class="val-line val-line--${c.level}">
            <span class="val-mark">${c.level === 'ok' ? '✓' : c.level === 'warn' ? '⚠' : '✕'}</span>${c.text}</div>`).join('')}
        </div>

        ${S.submitted ? '' : `
        <button class="btn btn--primary" id="rq-submit" style="width:100%;margin-top:14px" ${blocked ? 'disabled' : ''}>
          신청서 제출</button>
        ${blocked ? '<p class="dim" style="font-size:11px;margin-top:8px;color:var(--danger-500)">충돌(적색) 항목이 있어 제출할 수 없습니다.</p>' : ''}`}
      </div>
    </div>

    ${S.submitted ? approvalCard(role) : ''}
    ${timelineCard()}
  `;

  // ── wiring ──
  el.querySelectorAll('[data-src]').forEach((btn) => btn.addEventListener('click', () => switchMode(btn.dataset.src)));
  el.querySelector('#rq-vessel')?.addEventListener('change', (e) => { S.vesselId = e.target.value; syncFromVessel(); rerender(); });
  el.querySelector('#rq-berth')?.addEventListener('change', (e) => { S.berthCode = e.target.value; rerender(); });
  el.querySelector('#rq-etb')?.addEventListener('change', (e) => { S.etb = e.target.value; rerender(); });
  el.querySelector('#rq-submit')?.addEventListener('click', () => {
    S.submitted = true; window.IPBOSS?.toast?.('신청 접수', `${curVessel().name} · ${S.berthCode} 신청이 접수되었습니다.`, 'ok'); rerender();
  });
  el.querySelector('#rq-deputy')?.addEventListener('click', () => { S.deputy = true; window.IPBOSS?.toast?.('중간 승인', '중간 담당자 승인이 완료되었습니다.', 'ok'); rerender(); });
  el.querySelector('#rq-manager')?.addEventListener('click', () => {
    S.manager = true; S.deputy = true;
    window.IPBOSS?.toast?.('최종 승인', '최종 관리자 승인 완료 · 타임라인에 반영되었습니다.', 'ok'); rerender();
  });
}

function switchMode(mode) {
  if (!mode || mode === S.mode) return;
  S.mode = mode;
  if (mode === 'live' && !S.liveVessels) { loadLive(); return; }   // 로드 후 자체 rerender
  S.vesselId = (vesselList()[0] || {}).id ?? S.vesselId;
  syncFromVessel();
  rerender();
}

function chip(k, val, hi) {
  return `<div class="req-chip ${hi ? 'req-chip--hi' : ''}"><span class="k">${k}</span><span class="v">${val}</span></div>`;
}

function approvalCard(role) {
  const done = { submit: true, deputy: S.deputy, manager: S.manager, timeline: S.manager };
  const steps = APPROVAL_STEPS.map((s, i) => `
    <div class="step ${done[s.key] ? 'step--done' : ''}">
      <span class="step__dot">${done[s.key] ? '✓' : i + 1}</span>
      <span class="step__label">${s.label}</span>
    </div>${i < APPROVAL_STEPS.length - 1 ? '<span class="step__arm"></span>' : ''}`).join('');

  // 다음 대기 단계 + 현재 역할 권한
  let action = '';
  if (!S.deputy) {
    action = (role === '중간 담당자' || role === '최종 관리자')
      ? `<button class="btn btn--primary" id="rq-deputy">중간 승인</button>`
      : hint('중간 승인은 중간 담당자·최종 관리자 권한이 필요합니다. 헤더에서 역할을 전환하세요.');
  } else if (!S.manager) {
    action = (role === '최종 관리자')
      ? `<button class="btn btn--primary" id="rq-manager">최종 승인</button>`
      : hint('최종 승인은 최종 관리자 권한이 필요합니다. 헤더에서 역할을 전환하세요.');
  } else {
    action = `<div class="approve-done">✓ 결재 완료 · 타임라인 반영됨</div>`;
  }

  return `<div class="card" style="margin-top:12px">
    <div class="card__head"><h3>승인 진행</h3><span class="dim" style="font-size:11px">결재선 4단계</span></div>
    <div class="card__body">
      <div class="steps">${steps}</div>
      <div style="margin-top:12px">${action}</div>
    </div></div>`;
}
function hint(t) { return `<div class="approve-hint">${t}</div>`; }

function timelineCard() {
  const rows = TIMELINE_ROWS.map((r) => {
    const isNew = r.tone === 'new';
    // 신규막대(HJ-3)는 최종 승인(타임라인 반영) 후에만 표출
    const show = !isNew || S.manager;
    const geo = { 'HJ-3': [58, 33], 'SN-1': [37, 25], 'IC-2': [75, 21] }[r.berth] || [40, 20];
    const bar = show
      ? `<span class="tl-bar tl-bar--${r.tone}" style="left:${geo[0]}%;width:${geo[1]}%">${r.label || ''}</span>`
      : `<span class="tl-empty">승인 시 반영</span>`;
    return `<div class="tl-row"><span class="tl-berth">${r.berth}</span>
      <span class="tl-track">${bar}</span></div>`;
  }).join('');
  return `<div class="card" style="margin-top:12px">
    <div class="card__head"><h3>신청 타임라인</h3><span class="dim" style="font-size:11px">08/25 · 승인 직후</span></div>
    <div class="card__body">
      <div class="tl-axis"><span>00</span><span>06</span><span>12</span><span>18</span><span>24</span></div>
      ${rows}
      <p class="dim" style="font-size:11px;margin-top:10px">
        <span style="display:inline-block;width:10px;height:10px;border-radius:2px;background:${INDIGO};vertical-align:middle;margin-right:4px"></span>
        신규 반영 · DCSA 타임스탬프(ETB/ATB) 규격 기록</p>
    </div></div>`;
}
