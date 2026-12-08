// ============================================================================
// IP-BOSS · 화면 B — 선석회의 지원 (갑문 배정)  ※ 시드 고정
//   대/소갑문 탭 · 선박 카드 3 · 회의현황 5/3/2 · 선석바 → 타임라인 연동.
// ============================================================================

import {
  MEETING_GATES, MEETING_VESSELS, MEETING_STATS, MEETING_BERTH_BAR, INDIGO, fmtDWT,
} from '../data/demoV2.js';
import { api, API_SOURCE } from '../services/api.js';
import { state } from '../store.js';

export const meta = {
  id: 'meeting', title: '선석회의 지원', sub: 'Berth Conference · 갑문 배정',
  icon: 'users', wide: true, static: true,
};

// 활성 갑문은 '모드별'로 보관한다. 실데이터에서 소갑문으로 자동 전환된 상태가 데모로
// 새어 들어가면 시연 사양('대갑문 활성')을 위반한다.
const GATE = { demo: 'large', live: 'large' };

// 기본은 실데이터. 데모(슬라이드 인쇄값 재현)는 ?demo=1 로만 켠다 — 화면 A와 동일 규칙.
// ⚠ demoV2.js 픽스처는 재발표 가능성 때문에 삭제하지 않고 남겨 둔다(시연 사양).
const DEMO_ENABLED = new URLSearchParams(location.search).has('demo');
const M = { mode: DEMO_ENABLED ? 'demo' : 'live', rows: null, loading: false };
const activeGate = () => GATE[M.mode];
// 백엔드가 실데이터 없이 스냅샷으로 폴백했는지 — '실데이터'라고 단정하지 않기 위해.
const fellBack = () => M.mode === 'live' && API_SOURCE['/berth-plan'] === 'snapshot';

// 갑문 배정 추정 기준: 공개 API 는 DWT 를 주지 않는다 → GT 로 대체(앱의 기존 규칙과 동일,
// mockBackend.lockGate 도 gt>20000 을 대갑문으로 본다). 카드에는 실제 보유값 GT 를 표기한다.
const GT_LARGE = 20000;
// GT 가 없으면 어느 갑문인지 알 수 없다 → null(미정). 임의로 소갑문에 넣으면 오판을 만든다.
const gateOf = (gt) => (gt == null ? null : (gt >= GT_LARGE ? 'large' : 'small'));

/** /berth-plan(실배정) → 회의 카드. 제원이 없으면 검토 불가로 분류한다. */
function toCards(plan) {
  return plan.map((a) => ({
    name: a.vesselName || '미상',
    loa: a.loa, draft: a.draft, gt: a.gt, dwt: null,
    entry: a.berthingDateTime,
    berth: a.berthCode,
    kind: a.kind,                       // actual = 접안 확정 / planned = 회의 확정 예정
    gate: gateOf(a.gt),
    unknown: a.gt == null,              // 갑문 판정 근거(GT) 없음
  }));
}

async function loadLive() {
  if (M.rows || M.loading) return;
  M.loading = true; draw();
  try {
    const plan = await api.berthPlan();
    M.rows = toCards(Array.isArray(plan) ? plan : []);
  } catch (e) {
    M.rows = [];
    console.warn('[meeting] 실데이터 로드 실패', e);
  }
  M.loading = false;
  if (stillMine()) draw();      // 떠난 뷰면 그리지 않는다
}

function switchMode(mode) {
  if (!mode || mode === M.mode) return;
  M.mode = mode;
  if (mode === 'live' && !M.rows) { loadLive(); return; }
  draw();
}

export async function load() { return {}; }

let _el;
export function render(el) {
  _el = el;
  if (M.mode === 'live' && !M.rows && !M.loading) { loadLive(); return; }   // 자체 draw
  draw();
}

// 비동기 로드가 끝났을 때 이미 다른 뷰로 바뀌었을 수 있다. main.js 의 renderPanel 은
// 같은 #panel-body 노드의 innerHTML 만 교체하므로, 그대로 draw() 하면 남의 화면을 덮어쓴다.
function stillMine() { return _el && _el.isConnected && state.view === meta.id; }

function draw() {
  const el = _el;
  const live = M.mode === 'live';
  const src = live ? (M.rows || []) : MEETING_VESSELS;
  // 실데이터는 실제 선박 구성에 따라 한쪽 갑문이 비어 있을 수 있다 → 빈 탭을 기본으로 보여주지 않는다.
  if (live && !M.loading && src.length && !src.some((v) => v.gate === activeGate())) {
    const alt = MEETING_GATES.find((g) => src.some((v) => v.gate === g.key));
    if (alt) GATE.live = alt.key;
  }
  // ⚠ gate 는 반드시 자동 전환 '뒤에' 계산할 것 — 앞에서 잡으면 카드에 이전 갑문이 찍힌다.
  const gate = MEETING_GATES.find((g) => g.key === activeGate()) || MEETING_GATES[0];
  const cards = src.filter((v) => v.gate === activeGate());
  const unknownGate = src.filter((v) => v.gate === null);
  const countOf = (k) => src.filter((v) => v.gate === k).length;
  // 회의 현황: 데모는 고정 시드, 실데이터는 배정 실적/예정에서 산출
  const stats = live
    ? { review: src.length, decided: src.filter((v) => v.kind === 'actual').length,
        hold: src.filter((v) => v.unknown).length }
    : MEETING_STATS;
  const holdLabel = live ? '제원 미상' : '보류';
  // 선석 바: 데모는 슬라이드 3선석, 실데이터는 배정된 선석
  const bar = live
    ? [...new Map(src.filter((v) => v.berth).map((v) => [v.berth,
        { code: v.berth, tone: v.kind === 'actual' ? 'ok' : 'new' }])).values()]
    : MEETING_BERTH_BAR;

  el.innerHTML = `
    <div class="card" style="background:var(--bg-surface-2);border:0">
      <div class="card__body" style="font-size:12px;color:var(--text-700);line-height:1.55">
        <div class="row" style="align-items:flex-start;gap:10px">
          <div style="flex:1">
            선석회의에서 가장 시간이 걸리는 <b>갑문 배정(대/소)</b> 검토를 온라인으로 지원합니다.
            ${live
              ? (fellBack()
                  ? '<b class="t-warn">지금은 표시할 실제 배정이 없어 데모 장면으로 대체 중입니다.</b> 실적이 들어오면 자동으로 실데이터가 표시됩니다.'
                  : '실제 선석배정(회의 확정 예정 + 접안 실적) 기준이며, 공개 API 가 DWT 를 제공하지 않아 <b>총톤수(GT)</b>로 갑문을 추정합니다.')
              : '선박 제원(DWT)을 기준으로 통과 갑문을 화면에서 결정합니다.'}
          </div>
          ${DEMO_ENABLED ? `<div class="seg" role="group" aria-label="데이터 소스">
            <button class="${live ? '' : 'is-active'}" data-src="demo" title="발표 시연 시드(슬라이드 인쇄값)">데모</button>
            <button class="${live ? 'is-active' : ''}" data-src="live"
              title="실제 선석배정 기준${fellBack() ? ' — 지금은 실적이 없어 데모 장면으로 대체 중' : ''}">실데이터${fellBack() ? '*' : ''}</button>
          </div>` : (fellBack() ? '<span class="badge badge--warn">실데이터 없음 — 대체 표시 중</span>' : '')}
        </div>
      </div>
    </div>

    <div class="gate-tabs">
      ${MEETING_GATES.map((g) => `<button class="gate-tab ${g.key === activeGate() ? 'is-active' : ''}" data-gate="${g.key}">
        <b>${g.label}${live ? ` <span class="dim">${countOf(g.key)}</span>` : ''}</b><small>${g.cap}</small></button>`).join('')}
    </div>

    <div class="section-title" style="margin-top:12px">${gate.label} 검토 대상 (${cards.length}척)</div>
    <div>${M.loading ? '<div class="empty">실데이터 불러오는 중…</div>'
      : (cards.map((v) => card(v, gate, live)).join('') || '<div class="empty">해당 갑문 검토 대상 없음</div>')}</div>

    ${live && unknownGate.length ? `<div class="section-title" style="margin-top:14px">갑문 미정 (${unknownGate.length}척) <span class="dim">— GT 미상으로 등급 판정 불가</span></div>
    <div>${unknownGate.map((v) => card(v, { label: '미정' }, live)).join('')}</div>` : ''}

    <div class="section-title" style="margin-top:14px">회의 현황</div>
    <div class="kpi-grid kpi-grid--3">
      <div class="kpi"><div class="kpi__label">검토 대상</div><div class="kpi__value">${stats.review}<small>건</small></div></div>
      <div class="kpi"><div class="kpi__label">결정 완료</div><div class="kpi__value" style="color:var(--ok-600,#178a58)">${stats.decided}<small>건</small></div></div>
      <div class="kpi"><div class="kpi__label">${holdLabel}</div><div class="kpi__value" style="color:var(--warn-500)">${stats.hold}<small>건</small></div></div>
    </div>

    <div class="section-title" style="margin-top:14px">선석 선택 → 타임라인 이동</div>
    <div class="berth-bar">
      ${bar.length ? bar.map((b) => `<button class="berth-chip berth-chip--${b.tone}" data-berth="${b.code}">${b.code}</button>`).join('')
        : '<span class="dim" style="font-size:12px">배정된 선석 없음</span>'}
    </div>
  `;

  el.querySelectorAll('[data-src]').forEach((btn) => btn.addEventListener('click', () => switchMode(btn.dataset.src)));
  el.querySelectorAll('.gate-tab').forEach((btn) => btn.addEventListener('click', () => { GATE[M.mode] = btn.dataset.gate; draw(); }));
  el.querySelectorAll('.berth-chip').forEach((btn) => btn.addEventListener('click', () => {
    window.IPBOSS?.toast?.('타임라인 이동', `${btn.dataset.berth} 신청 타임라인으로 이동합니다.`, 'info');
    window.IPBOSS?.openView?.('berthRequest');
  }));
}

function card(v, gate, live) {
  const d = new Date(v.entry);
  const entry = Number.isNaN(d.getTime()) ? '-'
    : `${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  // 데모: DWT 로 갑문 등급 초과 가드레일. 실데이터: DWT 가 없어 초과 판정 불가(추정만 표시).
  const over = !live && v.dwt > gate.dwtMax;
  const dash = (x, u) => (x == null ? '–' : `${x}${u}`);
  const size = live
    ? `${dash(v.loa, 'm')} · ${dash(v.draft, 'm')} · <b>${v.gt != null ? fmtDWT(v.gt) + ' GT' : 'GT 미상'}</b>`
    : `${v.loa}m · ${v.draft}m · <b>${fmtDWT(v.dwt)} DWT</b>`;
  const tag = live
    ? (v.kind === 'actual' ? '<span class="badge badge--soft">접안 확정</span>' : '<span class="badge badge--soft">회의 확정</span>')
    : '';
  return `<div class="mtg-card">
    <div class="mtg-card__main">
      <div class="mtg-card__name">${v.name} ${tag}</div>
      <div class="mtg-card__spec">${size}${live && v.berth ? ` · 선석 ${v.berth}` : ''}</div>
      <div class="mtg-card__entry">입거 ${entry}</div>
    </div>
    <div class="mtg-card__gate ${over ? 'is-over' : ''}">${gate.label}${over ? ' ⚠' : ''}${live ? '<small style="display:block;font-weight:400;opacity:.7">GT 추정</small>' : ''}</div>
  </div>`;
}
