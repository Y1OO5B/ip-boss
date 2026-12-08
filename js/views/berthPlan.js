// ============================================================================
// IP-BOSS · Berth-assignment SCHEDULER (선석배정 스케줄러) — 설계서 v2 · WS-4
// ----------------------------------------------------------------------------
// Interactive berth×time Gantt: drag a queued vessel onto a berth lane to
// assign; drag a planned bar to re-time / re-berth; drag its edges to resize;
// live berth-fit/overlap/tide/lock validation; conflict list; KPIs; undo/redo;
// localStorage persistence. Actual (berthed) bars are fixed; planned bars edit.
// Backend seam unchanged — api.berthPlanSave/Delete carry the write contract.
// ============================================================================

import { api } from '../services/api.js';
import { icon } from '../icons.js';
import { CONFIG } from '../config.js';
import { BERTHS, ZONES, berthByCode } from '../data/facilities.js';
import { validateAssignment, worstSeverity, berthEligible } from '../services/berthRules.js';
import { state, now } from '../store.js';
import { fmtNum, fmtTime, pad2, clamp } from '../util.js';

export const meta = { id: 'berthPlan', title: '선석배정 스케줄러', sub: 'Berth Scheduler · iCON/Port-MIS', icon: 'calendar', wide: true };

const OVERLAY_KEY = 'ipboss.plan.v1';
const WINDOW_BACK = 12;      // h before now
const WINDOW_FWD = 72;       // h after now
const SNAP_MIN = 30;
const LANE_H = 30;

let elRoot = null;
let plan = [];               // actual + planned assignments
let queueAll = [];           // unassigned vessels (from backend)
let ctx = {};                // { tideExtremes, lockSlots }
let issuesById = new Map();  // assignId -> issues[]
let sel = null;              // selected assignId
let zoneFilter = 'all';   // v4: 내항 전용 — 부두(wharf) 단위 필터('all'|'1부두'..'8부두')
let pxh = 14;
const history = [];
const future = [];

// tide model (continuous, aligned to the day's high-tide extreme) ------------
const TIDE_PERIOD_H = 12.42, TIDE_MEAN = 470, TIDE_AMP = 430;
let tidePhase = 0;
const tideCm = (tMs) => TIDE_MEAN + TIDE_AMP * Math.cos((tMs / 3600000 / TIDE_PERIOD_H) * 2 * Math.PI - tidePhase);

// Build validation context (high/low extremes + lock slots) from the CONTINUOUS
// tide model across the whole Gantt window (+6h margin), so deep-draft/lock
// checks don't false-positive past D+1 (mock tide/lock data was day-bounded).
function buildTideCtx() {
  const step = 10 * 60000;                                   // 10-min sampling
  const t0 = winStart() - 6 * 3600000, t1 = winStart() + totalH() * 3600000 + 6 * 3600000;
  const extremes = [];
  let prev = tideCm(t0 - step), cur = tideCm(t0);
  for (let t = t0; t <= t1; t += step) {
    const next = tideCm(t + step);
    if (cur >= prev && cur >= next) extremes.push({ tphTime: new Date(t).toISOString(), tphLevelCm: Math.round(cur), hlCode: 'H' });
    else if (cur <= prev && cur <= next) extremes.push({ tphTime: new Date(t).toISOString(), tphLevelCm: Math.round(cur), hlCode: 'L' });
    prev = cur; cur = next;
  }
  const lockSlots = extremes.filter((e) => e.hlCode === 'H').map((e, i) => {
    const ht = new Date(e.tphTime).getTime();
    return { slotId: `LG-${i}`, openAt: new Date(ht - 3 * 3600000).toISOString(), closeAt: new Date(ht + 3 * 3600000).toISOString() };
  });
  return { tideExtremes: extremes, lockSlots };
}

// ---------- data helpers ----------------------------------------------------
const overlay = () => plan.filter((a) => a.kind === 'planned');
const setOverlay = (arr) => { plan = [...plan.filter((a) => a.kind === 'actual'), ...arr]; };
const readOverlay = () => { try { return JSON.parse(localStorage.getItem(OVERLAY_KEY) || '[]'); } catch { return []; } };
const save = () => { try { localStorage.setItem(OVERLAY_KEY, JSON.stringify(overlay())); } catch {} };
function snapshot() { history.push(JSON.stringify(overlay())); if (history.length > 60) history.shift(); future.length = 0; }
function undo() { if (!history.length) return; future.push(JSON.stringify(overlay())); setOverlay(JSON.parse(history.pop())); save(); draw(); }
function redo() { if (!future.length) return; history.push(JSON.stringify(overlay())); setOverlay(JSON.parse(future.pop())); save(); draw(); }

const snapMs = (t) => Math.round(t / (SNAP_MIN * 60000)) * (SNAP_MIN * 60000);
const winStart = () => now().getTime() - WINDOW_BACK * 3600000;
const totalH = () => WINDOW_BACK + WINDOW_FWD;
const xForTime = (t) => ((t - winStart()) / 3600000) * pxh;
const timeForX = (x) => winStart() + (x / pxh) * 3600000;
const visibleQueue = () => queueAll.filter((q) => !overlay().some((a) => a.mmsi === q.mmsi));

// ---------- lifecycle -------------------------------------------------------
export async function load() {
  const [base, queue, tide] = await Promise.all([
    api.berthPlan(), api.unassignedQueue(now()), api.tide(now()),
  ]);
  const firstHigh = (tide.extremes || []).find((e) => e.hlCode === 'H');
  if (firstHigh) tidePhase = ((new Date(firstHigh.tphTime).getTime() / 3600000) / TIDE_PERIOD_H) * 2 * Math.PI;
  ctx = buildTideCtx();   // 조석 극값·갑문 슬롯을 검증창 전체(연속 조석모델)로 생성 → D+1 이후 오탐 방지
  setOverlayFromStorage(base);
  queueAll = queue;
  if (state.scheduleFor) { const b = berthByCode[state.scheduleFor]; if (b) zoneFilter = b.wharf; }
  return {};
}
function setOverlayFromStorage(base) {
  const ov = readOverlay().filter((a) => berthByCode[a.berthCode]); // drop stale
  plan = [...base, ...ov];
}

export function render(el) { elRoot = el; recompute(); draw(); }

// ---------- validation ------------------------------------------------------
function recompute() {
  issuesById = new Map();
  for (const a of plan) issuesById.set(a.assignId, validateAssignment(a, plan, ctx));
}
const sevOf = (id) => worstSeverity(issuesById.get(id) || []);

// ---------- mutations -------------------------------------------------------
function createAssignment(q, berthCode, startMs) {
  snapshot();
  const dur = Math.max(2, q.opsHours || 12);
  const a = {
    assignId: `P-${q.mmsi}-${now().getTime()}`,
    berthCode, berthName: berthByCode[berthCode]?.name, terminal: berthByCode[berthCode]?.terminal,
    mmsi: q.mmsi, vesselId: q.vesselId, vesselName: q.vesselName, type: q.type,
    shipTypeCategory: q.shipTypeCategory, loa: q.loa, beam: q.beam, draft: q.draft, gt: q.gt, dwt: q.dwt,
    flagCode: q.flagCode, agentName: q.agentName, cargo: q.cargo, cargoQty: q.cargoQty, opsHours: q.opsHours,
    berthingDateTime: new Date(startMs).toISOString(),
    unberthingDateTime: new Date(startMs + dur * 3600000).toISOString(),
    status: '예정', kind: 'planned',
  };
  plan.push(a); save(); api.berthPlanSave(a); sel = a.assignId;
  recompute(); draw();
}
function moveAssignment(id, newBerth, newStartMs) {
  const a = plan.find((x) => x.assignId === id); if (!a || a.kind !== 'planned') return;
  if (a.berthCode === newBerth && new Date(a.berthingDateTime).getTime() === newStartMs) return; // no-op (click)
  snapshot();
  const dur = (new Date(a.unberthingDateTime) - new Date(a.berthingDateTime));
  a.berthCode = newBerth; a.berthName = berthByCode[newBerth]?.name; a.terminal = berthByCode[newBerth]?.terminal;
  a.berthingDateTime = new Date(newStartMs).toISOString();
  a.unberthingDateTime = new Date(newStartMs + dur).toISOString();
  save(); api.berthPlanSave(a); recompute(); draw();
}
function resizeAssignment(id, newStartMs, newEndMs) {
  const a = plan.find((x) => x.assignId === id); if (!a || a.kind !== 'planned') return;
  if (new Date(a.berthingDateTime).getTime() === newStartMs && new Date(a.unberthingDateTime).getTime() === newEndMs) return; // no-op
  snapshot();
  a.berthingDateTime = new Date(newStartMs).toISOString();
  a.unberthingDateTime = new Date(newEndMs).toISOString();
  save(); api.berthPlanSave(a); recompute(); draw();
}
function deleteAssignment(id) {
  const a = plan.find((x) => x.assignId === id); if (!a || a.kind !== 'planned') return;
  snapshot();
  plan = plan.filter((x) => x.assignId !== id); save(); api.berthPlanDelete(id);
  if (sel === id) sel = null; recompute(); draw();
}

// ---------- render ----------------------------------------------------------
function draw() {
  if (!elRoot) return;
  const prevScroll = elRoot.querySelector('#sch-gantt');
  const sx = prevScroll?.scrollLeft || WINDOW_BACK * pxh - 40, sy = prevScroll?.scrollTop || 0;

  const berths = BERTHS.filter((b) => zoneFilter === 'all' || b.wharf === zoneFilter);
  const laneW = totalH() * pxh, frozenW = 116;
  const hardCount = plan.filter((a) => sevOf(a.assignId) === 'hard').length;
  const q = visibleQueue();
  const occ = utilization(berths);
  const waiters = q.filter((x) => x.waitingHours > 0);
  const avgWait = waiters.length ? waiters.reduce((s, x) => s + x.waitingHours, 0) / waiters.length : 0;
  const tlCodes = new Set(['TIDE', 'LOCK', 'LOCK_CAP', 'LOCK_BIG']);
  const tlCount = plan.filter((a) => (issuesById.get(a.assignId) || []).some((i) => tlCodes.has(i.code))).length;

  elRoot.innerHTML = `
    <div class="sch">
      <div class="sch__bar">
        <div class="seg" id="sch-zones">
          ${['all', '1부두', '2부두', '3부두', '4부두', '5부두', '6부두', '7부두', '8부두'].map((z) =>
            `<button data-z="${z}" class="${zoneFilter === z ? 'is-active' : ''}">${z === 'all' ? '전체' : z}</button>`).join('')}
        </div>
        <div class="grow"></div>
        <div class="sch__kpi">
          <span title="선석 가동률">${icon('gauge', { size: 13 })} ${occ}%</span>
          <span class="${hardCount ? 't-danger' : 't-ok'}" title="충돌(hard)">${icon('warning', { size: 13 })} ${hardCount}</span>
          <span title="평균 대기시간">${icon('clock', { size: 13 })} ${fmtNum(avgWait, 1)}h</span>
          <span class="${tlCount ? 't-warn' : ''}" title="조석·갑문 제약">${icon('gate', { size: 13 })} ${tlCount}</span>
        </div>
        <button class="btn btn--sm" id="sch-undo" ${history.length ? '' : 'disabled'} title="실행취소">${icon('arrowUp', { size: 14 })}↩</button>
        <button class="btn btn--sm" id="sch-redo" ${future.length ? '' : 'disabled'} title="다시실행">↪</button>
        <div class="seg"><button id="sch-zoomout">−</button><button id="sch-zoomin">＋</button></div>
      </div>

      <div class="sch__queue" id="sch-queue">
        <div class="sch__queue-h">미배정 선박 <b>${q.length}</b> <span class="dim">— 드래그하여 선석에 배정</span></div>
        <div class="sch__chips">${q.map(chipHTML).join('') || '<div class="dim" style="padding:6px 2px">모두 배정됨 ✓</div>'}</div>
      </div>

      <div class="sch__gantt scroll-y" id="sch-gantt">
        <div style="min-width:${frozenW + laneW}px">
          <div class="gantt__head" style="grid-template-columns:${frozenW}px ${laneW}px">
            <div class="gantt__corner">선석</div>
            <div class="gantt__hours" style="width:${laneW}px">${hourTicks(laneW)}</div>
          </div>
          <div class="sch__tide" style="grid-template-columns:${frozenW}px ${laneW}px">
            <div class="sch__tide-lab">${icon('waves', { size: 11 })} 조석·갑문</div>
            <div class="sch__tide-track" style="width:${laneW}px">${tideRibbonSVG(laneW)}${lockBands()}</div>
          </div>
          ${berths.map((b) => rowHTML(b, frozenW, laneW)).join('')}
        </div>
      </div>

      <div class="sch__conf" id="sch-conf">${conflictListHTML()}</div>
    </div>`;

  // restore scroll
  const g = elRoot.querySelector('#sch-gantt'); if (g) { g.scrollLeft = sx; g.scrollTop = sy; }
  wire();
}

function rowHTML(b, frozenW, laneW) {
  const zc = ZONES.find((z) => z.id === b.zone)?.color || '#0072bc';
  const bars = plan.filter((a) => a.berthCode === b.code);
  const { placed, laneCount } = packLanes(bars);
  const rowH = Math.max(38, laneCount * LANE_H + 8);
  const nowLeft = WINDOW_BACK * pxh;
  return `<div class="gantt__row" style="grid-template-columns:${frozenW}px ${laneW}px;min-height:${rowH}px">
    <div class="gantt__berth" style="border-left:3px solid ${zc}">
      <b>${b.code}</b><span>${b.lengthM}m·${b.depthM}m</span>
    </div>
    <div class="gantt__lane" data-berth="${b.code}" style="width:${laneW}px">
      ${hourGrid(laneW)}
      <div class="gantt__now" style="left:${nowLeft}px"></div>
      ${placed.map((p) => barHTML(p)).join('')}
    </div>
  </div>`;
}

function barHTML(p) {
  const a = p.a;
  const s = new Date(a.berthingDateTime).getTime(), e = new Date(a.unberthingDateTime).getTime();
  const left = xForTime(s), width = Math.max(14, xForTime(e) - left);
  const hex = CONFIG.vesselTypes[a.type]?.hex || '#6b7b8c';
  const sev = sevOf(a.assignId);
  const isActual = a.kind === 'actual';
  const bg = sev === 'hard' ? 'var(--danger-500)' : sev === 'soft' ? 'var(--warn-500)' : (isActual ? 'var(--ok-500)' : hex);
  const top = p.lane * LANE_H + 5;
  const nm = a.vesselName.length > 12 ? a.vesselName.slice(0, 11) + '…' : a.vesselName;
  const cls = [isActual ? 'is-actual' : 'is-plan', sel === a.assignId ? 'is-sel' : '', sev === 'hard' ? 'is-bad' : ''].join(' ');
  return `<div class="gbar ${cls}" data-assign="${a.assignId}" data-berth="${a.berthCode}" data-mmsi="${a.mmsi}"
      style="left:${left}px;width:${width}px;top:${top}px;height:${LANE_H - 6}px;background:${bg}"
      title="${a.vesselName} · ${fmtTime(s)}~${fmtTime(e)}${issueText(a.assignId)}">
    ${!isActual ? '<span class="gbar__grip gbar__grip--l"></span>' : ''}
    <span class="gbar__name">${nm}</span>${width > 66 ? `<span class="gbar__loa">${a.loa}m</span>` : ''}
    ${!isActual ? '<span class="gbar__grip gbar__grip--r"></span>' : ''}
  </div>`;
}

function chipHTML(q) {
  const hex = CONFIG.vesselTypes[q.type]?.hex || '#6b7b8c';
  const badges = [];
  if (q.draft > 11) badges.push('🌊');
  if (berthByCode[q.requestedBerth]?.zone === 'inner') badges.push('🔒');
  return `<div class="qchip" data-mmsi="${q.mmsi}" style="border-left:3px solid ${hex}">
    <div class="qchip__t">${q.vesselName} ${badges.join('')}</div>
    <div class="qchip__m">${CONFIG.vesselTypes[q.type]?.ko} · ${q.loa}m/${q.draft}m · ${fmtNum(q.gt)}GT</div>
    <div class="qchip__m dim">→ ${q.requestedBerth || '-'} · ${q.opsHours}h · 대기 ${fmtNum(q.waitingHours, 0)}h</div>
  </div>`;
}

function conflictListHTML() {
  const rows = [];
  for (const a of plan) {
    const iss = issuesById.get(a.assignId) || [];
    for (const i of iss) rows.push({ a, i });
  }
  rows.sort((x, y) => (x.i.severity === 'hard' ? 0 : 1) - (y.i.severity === 'hard' ? 0 : 1));
  if (!rows.length) return `<div class="sch__conf-ok">${icon('check', { size: 14 })} 충돌·경고 없음</div>`;
  return `<div class="sch__conf-h">검증 (${rows.length})</div>` + rows.slice(0, 12).map(({ a, i }) =>
    `<div class="sch__conf-row ${i.severity}" data-jump="${a.assignId}">
      <span class="badge badge--${i.severity === 'hard' ? 'danger' : 'warn'}" style="padding:1px 6px">${i.severity === 'hard' ? '충돌' : '경고'}</span>
      <b>${a.berthCode}</b> ${a.vesselName} — ${i.message}</div>`).join('');
}

function issueText(id) {
  const iss = issuesById.get(id) || []; if (!iss.length) return '';
  return '\n⚠ ' + iss.map((i) => i.message).join('\n⚠ ');
}

// ---------- geometry helpers ------------------------------------------------
function packLanes(bars) {
  const items = bars.map((a) => ({ a, s: new Date(a.berthingDateTime).getTime(), e: new Date(a.unberthingDateTime).getTime() }))
    .sort((x, y) => x.s - y.s);
  const laneEnds = [];
  const placed = items.map((it) => {
    let lane = laneEnds.findIndex((end) => it.s >= end - 1);
    if (lane === -1) { lane = laneEnds.length; laneEnds.push(it.e); } else laneEnds[lane] = it.e;
    return { ...it, lane };
  });
  return { placed, laneCount: Math.max(1, laneEnds.length) };
}
function hourTicks(laneW) {
  let s = ''; const t0 = winStart();
  for (let h = 0; h <= totalH(); h += 4) {
    const d = new Date(t0 + h * 3600000); const day = d.getHours() === 0;
    s += `<div class="gantt__tick ${day ? 'day' : ''}" style="left:${h * pxh}px">${day ? `${d.getMonth() + 1}/${d.getDate()}` : pad2(d.getHours())}</div>`;
  }
  return s;
}
function hourGrid(laneW) {
  let g = ''; const t0 = winStart();
  for (let h = 0; h <= totalH(); h += 4) {
    const day = new Date(t0 + h * 3600000).getHours() === 0;
    g += `<div style="position:absolute;top:0;bottom:0;left:${h * pxh}px;border-left:1px solid ${day ? 'var(--line-200)' : 'var(--line-100)'}"></div>`;
  }
  return g;
}
function utilization(berths) {
  const winH = totalH();
  const w0 = winStart(), w1 = w0 + winH * 3600000;
  let busy = 0;
  for (const b of berths) {
    // union-merge overlapping occupancy so conflicts aren't double-counted (>100%)
    const iv = plan.filter((x) => x.berthCode === b.code)
      .map((a) => [Math.max(new Date(a.berthingDateTime).getTime(), w0), Math.min(new Date(a.unberthingDateTime).getTime(), w1)])
      .filter(([s, e]) => e > s)
      .sort((p, q) => p[0] - q[0]);
    let cs = null, ce = null;
    for (const [s, e] of iv) {
      if (cs === null) { cs = s; ce = e; }
      else if (s <= ce) { ce = Math.max(ce, e); }
      else { busy += ce - cs; cs = s; ce = e; }
    }
    if (cs !== null) busy += ce - cs;
  }
  busy /= 3600000;
  return berths.length ? Math.round((busy / (berths.length * winH)) * 100) : 0;
}

// tide ribbon (curve + high-water shading + now-line), aligned to the time axis
function tideRibbonSVG(laneW) {
  const H = 28, t0 = winStart(), tot = totalH();
  const X = (h) => h * pxh, Y = (cm) => H - (clamp(cm, 0, 960) / 960) * (H - 4) - 2;
  let d = '';
  for (let h = 0; h <= tot; h += 0.5) d += `${h === 0 ? 'M' : 'L'}${X(h).toFixed(1)} ${Y(tideCm(t0 + h * 3600000)).toFixed(1)} `;
  // shaded high-water windows (top ~40%)
  let bands = '', start = null; const thr = TIDE_MEAN + TIDE_AMP * 0.45;
  for (let h = 0; h <= tot + 0.01; h += 0.25) {
    const hi = h <= tot && tideCm(t0 + h * 3600000) > thr;
    if (hi && start === null) start = h;
    if ((!hi) && start !== null) { bands += `<rect x="${X(start).toFixed(1)}" y="0" width="${(X(h) - X(start)).toFixed(1)}" height="${H}" fill="var(--ok-500)" opacity="0.11"/>`; start = null; }
  }
  const nowX = X(WINDOW_BACK);
  return `<svg width="${laneW}" height="${H}" viewBox="0 0 ${laneW} ${H}" preserveAspectRatio="none" style="display:block">
    ${bands}<path d="${d}L${X(tot)} ${H} L0 ${H} Z" fill="var(--ipa-cyan-500)" opacity="0.12"/>
    <path d="${d}" fill="none" stroke="var(--ipa-cyan-500)" stroke-width="1.4"/>
    <line x1="${nowX}" y1="0" x2="${nowX}" y2="${H}" stroke="var(--danger-500)" stroke-width="1.2" stroke-dasharray="3 2"/></svg>`;
}
// 내항 갑문 통과창(고조 연동) — 시간축 위 보라 밴드
function lockBands() {
  const t0 = winStart(), tot = totalH(); let b = '';
  for (const sl of (ctx.lockSlots || [])) {
    const s = (new Date(sl.openAt).getTime() - t0) / 3600000, e = (new Date(sl.closeAt).getTime() - t0) / 3600000;
    if (e < 0 || s > tot) continue;
    const x = Math.max(0, s) * pxh, w = (Math.min(tot, e) - Math.max(0, s)) * pxh;
    b += `<div class="sch__lock" style="left:${x.toFixed(0)}px;width:${w.toFixed(0)}px" title="갑문 통과창(고조±3h)">갑문</div>`;
  }
  return b;
}

// ---------- interaction -----------------------------------------------------
function wire() {
  elRoot.querySelectorAll('#sch-zones button').forEach((n) => n.addEventListener('click', () => { zoneFilter = n.dataset.z; draw(); }));
  elRoot.querySelector('#sch-zoomin')?.addEventListener('click', () => { pxh = Math.min(44, pxh * 1.5); draw(); });
  elRoot.querySelector('#sch-zoomout')?.addEventListener('click', () => { pxh = Math.max(6, pxh / 1.5); draw(); });
  elRoot.querySelector('#sch-undo')?.addEventListener('click', undo);
  elRoot.querySelector('#sch-redo')?.addEventListener('click', redo);
  elRoot.querySelectorAll('.sch__conf-row').forEach((n) => n.addEventListener('click', () => { sel = n.dataset.jump; jumpTo(sel); draw(); }));
  elRoot.querySelectorAll('.qchip').forEach((c) => c.addEventListener('pointerdown', (e) => startChipDrag(e, c)));
  elRoot.querySelector('#sch-gantt')?.addEventListener('pointerdown', onLanePointerDown);
}

function jumpTo(id) {
  const a = plan.find((x) => x.assignId === id); if (!a) return;
  const g = elRoot.querySelector('#sch-gantt'); if (g) g.scrollLeft = Math.max(0, xForTime(new Date(a.berthingDateTime).getTime()) - 120);
}

// --- drag a queue chip onto a lane → create ---------------------------------
function startChipDrag(e, chip) {
  e.preventDefault();
  const q = visibleQueue().find((x) => x.mmsi === chip.dataset.mmsi); if (!q) return;
  const ghost = document.createElement('div');
  ghost.className = 'gbar-ghost'; ghost.textContent = q.vesselName;
  document.body.appendChild(ghost);
  const move = (ev) => {
    ghost.style.left = ev.clientX + 12 + 'px'; ghost.style.top = ev.clientY + 8 + 'px';
    const lane = laneUnder(ev); ghost.classList.toggle('ok', !!(lane && berthEligible(q, berthByCode[lane.dataset.berth])));
  };
  const up = (ev) => {
    document.removeEventListener('pointermove', move); document.removeEventListener('pointerup', up);
    ghost.remove();
    const lane = laneUnder(ev);
    if (lane) {
      const startMs = snapMs(timeForX(ev.clientX - lane.getBoundingClientRect().left));
      createAssignment(q, lane.dataset.berth, startMs);
    }
  };
  document.addEventListener('pointermove', move); document.addEventListener('pointerup', up);
}

// --- drag / resize a planned bar --------------------------------------------
function onLanePointerDown(e) {
  const bar = e.target.closest('.gbar'); if (!bar) return;
  const id = bar.dataset.assign;
  sel = id;
  const a = plan.find((x) => x.assignId === id);
  if (!a || a.kind === 'actual') { draw(); return; }
  e.preventDefault();
  const grip = e.target.closest('.gbar__grip');
  const mode = grip ? (grip.classList.contains('gbar__grip--l') ? 'resizeL' : 'resizeR') : 'move';
  const startX = e.clientX;
  const origS = new Date(a.berthingDateTime).getTime(), origE = new Date(a.unberthingDateTime).getTime();
  let targetBerth = a.berthCode, newS = origS, newE = origE, moved = false;

  const move = (ev) => {
    moved = true;
    const dtMs = ((ev.clientX - startX) / pxh) * 3600000;
    if (mode === 'move') {
      newS = snapMs(origS + dtMs); newE = newS + (origE - origS);
      const lane = laneUnder(ev); if (lane) targetBerth = lane.dataset.berth;
    } else if (mode === 'resizeL') {
      newS = Math.min(snapMs(origS + dtMs), origE - SNAP_MIN * 60000);
    } else {
      newE = Math.max(snapMs(origE + dtMs), origS + SNAP_MIN * 60000);
    }
    // live preview
    const tentative = { ...a, berthCode: targetBerth, berthingDateTime: new Date(newS).toISOString(), unberthingDateTime: new Date(newE).toISOString() };
    const sev = worstSeverity(validateAssignment(tentative, plan.filter((x) => x.assignId !== id), ctx));
    bar.style.left = xForTime(newS) + 'px';
    bar.style.width = Math.max(14, xForTime(newE) - xForTime(newS)) + 'px';
    bar.style.background = sev === 'hard' ? 'var(--danger-500)' : sev === 'soft' ? 'var(--warn-500)' : (CONFIG.vesselTypes[a.type]?.hex || '#6b7b8c');
    bar.style.outline = mode !== 'move' ? '2px solid var(--ipa-cyan-400)' : '';
    highlightLane(targetBerth);
  };
  const up = () => {
    document.removeEventListener('pointermove', move); document.removeEventListener('pointerup', up);
    clearLaneHi();
    if (!moved) { draw(); return; }   // pure click: reflect selection only — no snapshot/save/API
    if (mode === 'move') moveAssignment(id, targetBerth, newS);
    else resizeAssignment(id, newS, newE);
  };
  document.addEventListener('pointermove', move); document.addEventListener('pointerup', up);
}

function laneUnder(ev) {
  const el = document.elementFromPoint(ev.clientX, ev.clientY);
  return el?.closest?.('.gantt__lane') || null;
}
function highlightLane(code) { clearLaneHi(); elRoot.querySelector(`.gantt__lane[data-berth="${code}"]`)?.classList.add('lane-hi'); }
function clearLaneHi() { elRoot.querySelectorAll('.lane-hi').forEach((n) => n.classList.remove('lane-hi')); }

// keyboard: undo/redo/delete
document.addEventListener('keydown', (e) => {
  if (state.view !== 'berthPlan') return;
  if ((e.metaKey || e.ctrlKey) && e.key === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); }
  else if ((e.key === 'Delete' || e.key === 'Backspace') && sel) { e.preventDefault(); deleteAssignment(sel); }
});
