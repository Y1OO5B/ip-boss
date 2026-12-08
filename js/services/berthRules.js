// ============================================================================
// IP-BOSS · Berth-assignment validation rules  (설계서 v2 · WS-2/WS-4)
// ----------------------------------------------------------------------------
// Pure functions — identical client-side now, mirrorable server-side later.
// Each issue: { severity:'hard'|'soft', code, message }.
// ============================================================================

import { berthByCode } from '../data/facilities.js';
import { CONFIG } from '../config.js';

const CLEARANCE_M = 12;      // mooring clearance (bow+stern)
const DRAFT_TIGHT_M = 0.3;   // within this of maxDraftM ⇒ soft warning (maxDraftM already bakes UKC)
const TURNAROUND_MIN = 45;   // pilot/tug + line-handling buffer between vessels
const TIDE_GATE_MARGIN = 1.5;// draft within this of berth maxDraft ⇒ needs high water
const HIGH_WATER_WINDOW_H = 3;
const LOCK_LARGE_DWT = 50000;// 대갑문 접안한계 ~5만 DWT
const LOCK_SMALL_DWT = 10000;// 소갑문 접안한계 ~1만 DWT

const cat = (t) => CONFIG.vesselTypes[t]?.ko || t;
const hard = (code, message) => ({ severity: 'hard', code, message });
const soft = (code, message) => ({ severity: 'soft', code, message });
const ms = (d) => +new Date(d);

/**
 * Validate one assignment against the plan + environment context.
 * @param a    assignment {berthCode, loa, beam, draft, type, gt, berthingDateTime, unberthingDateTime, assignId, vesselName}
 * @param plan array of assignments (for overlap)
 * @param ctx  { tideExtremes:[{tphTime,tphLevelCm,hlCode}], lockSlots:[{openAt,closeAt}] }
 */
export function validateAssignment(a, plan = [], ctx = {}) {
  const issues = [];
  const b = berthByCode[a.berthCode];
  if (!b) return [hard('BERTH', '선석 정보 없음')];

  // --- berth-fit: length (hard) ------------------------------------------
  if (a.loa != null && a.loa + CLEARANCE_M > b.lengthM)
    issues.push(hard('FIT_LEN', `LOA ${a.loa}m + 여유 > 안벽 ${b.lengthM}m`));

  // --- berth-fit: draft/depth (hard over limit, soft near limit) ---------
  if (a.draft != null && a.draft > b.maxDraftM)
    issues.push(hard('FIT_DRAFT', `흘수 ${a.draft}m > 접안한계 ${b.maxDraftM}m`));
  else if (a.draft != null && a.draft > b.maxDraftM - DRAFT_TIGHT_M)
    issues.push(soft('DRAFT_TIGHT', `흘수 ${a.draft}m — 접안한계(${b.maxDraftM}m) 근접`));

  // --- type / cargo compatibility (hard) ---------------------------------
  if (a.type && b.types && !b.types.includes(a.type))
    issues.push(hard('TYPE', `${cat(a.type)} → ${b.types.map(cat).join('·')} 부적합`));

  // --- time overlap / turnaround on the same berth -----------------------
  const s = ms(a.berthingDateTime), e = ms(a.unberthingDateTime);
  const gap = TURNAROUND_MIN * 60000;
  for (const o of plan) {
    if (!o || o.assignId === a.assignId || o.berthCode !== a.berthCode) continue;
    const os = ms(o.berthingDateTime), oe = ms(o.unberthingDateTime);
    if (s < oe && e > os) issues.push(hard('OVERLAP', `${o.vesselName || o.mmsi} 와 접안시간 겹침`));
    else if (s < oe + gap && e > os - gap) issues.push(soft('TIGHT', `회항버퍼 부족 (${o.vesselName || ''})`));
  }

  // --- tidal window for deep-draft (soft) --------------------------------
  if (a.draft != null && (b.maxDraftM - a.draft) < TIDE_GATE_MARGIN && ctx.tideExtremes) {
    if (!inHighWaterWindow(a.berthingDateTime, ctx.tideExtremes))
      issues.push(soft('TIDE', '심흘수 — 고조 접안창(tide window) 밖'));
  }

  // --- lock-gate: chamber capacity + tide slot (내항 갑문) ----------------
  // 대갑문 ~5만DWT / 소갑문 ~1만DWT. 대갑문 한계 초과 = 갑문 통과 불가(hard).
  if (b.zone === 'inner') {
    if (a.dwt != null && a.dwt > LOCK_LARGE_DWT)
      issues.push(hard('LOCK_CAP', `DWT ${Math.round(a.dwt / 1000)}천t — 대갑문 한계(${LOCK_LARGE_DWT / 10000}만DWT) 초과`));
    else if (a.dwt != null && a.dwt > LOCK_SMALL_DWT)
      issues.push(soft('LOCK_BIG', `대형(DWT ${Math.round(a.dwt / 1000)}천t) — 대갑문(≤${LOCK_LARGE_DWT / 10000}만DWT) 통과 필요`));
    if (ctx.lockSlots && ctx.lockSlots.length && !nearLockSlot(a.berthingDateTime, ctx.lockSlots))
      issues.push(soft('LOCK', '내항 — 갑문 통과슬롯과 불일치'));
  }

  return issues;
}

/** Worst severity across issues: 'hard' | 'soft' | 'ok'. */
export function worstSeverity(issues) {
  if (issues.some((i) => i.severity === 'hard')) return 'hard';
  if (issues.length) return 'soft';
  return 'ok';
}

/** Is this berth eligible for this vessel (hard checks only, ignoring time)? */
export function berthEligible(vessel, berth) {
  if (!berth) return false;
  if (vessel.loa != null && vessel.loa + CLEARANCE_M > berth.lengthM) return false;
  if (vessel.draft != null && vessel.draft > berth.maxDraftM) return false;
  if (vessel.type && berth.types && !berth.types.includes(vessel.type)) return false;
  return true;
}

function inHighWaterWindow(t, extremes) {
  const tt = ms(t);
  return extremes.some((ex) => ex.hlCode === 'H' && Math.abs(ms(ex.tphTime) - tt) <= HIGH_WATER_WINDOW_H * 3600000);
}
function nearLockSlot(t, slots) {
  const tt = ms(t);
  return slots.some((sl) => tt >= ms(sl.openAt) - 3600000 && tt <= ms(sl.closeAt) + 3600000);
}
