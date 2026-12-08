// ============================================================================
// IP-BOSS · Facility specs (제원) — berths & anchorages
// ============================================================================

import { icon } from '../icons.js';
import { CONFIG } from '../config.js';
import { BERTHS, ANCHORAGES, ZONES, LOCK_GATE } from '../data/facilities.js';
import { set } from '../store.js';
import { fmtNum } from '../util.js';

export const meta = { id: 'specs', title: '시설 제원', sub: 'Berth & Anchorage Specs', icon: 'ruler' };

export async function load() { return {}; }

export function render(el) {
  const zonesHTML = ZONES.filter((z) => BERTHS.some((b) => b.zone === z.id)).map((z) => {
    const berths = BERTHS.filter((b) => b.zone === z.id);
    return `<div class="card">
      <div class="card__head" style="border-left:3px solid ${z.color}">
        ${icon('pin', { size: 14 })}<h3>${z.ko} <span class="n">${berths.length}선석</span></h3>
      </div>
      <div class="card__body no-pad" style="padding:0">
        <table class="tbl">
          <thead><tr><th>선석</th><th class="num">길이</th><th class="num">수심</th><th class="num">흘수</th><th>선종</th></tr></thead>
          <tbody>${berths.map((b) => `<tr data-berth="${b.code}" style="cursor:pointer">
            <td><b>${b.code}</b><div class="dim" style="font-size:10.5px">${b.operator}</div></td>
            <td class="num">${b.lengthM}m</td><td class="num">${b.depthM}m</td>
            <td class="num">${b.maxDraftM}m</td>
            <td>${b.types.map((t) => `<span class="badge badge--soft" style="padding:1px 6px;margin:1px 0">${CONFIG.vesselTypes[t]?.ko || t}</span>`).join(' ')}</td>
          </tr>`).join('')}</tbody>
        </table>
      </div>
    </div>`;
  }).join('');

  el.innerHTML = `
    <div class="card" style="background:linear-gradient(155deg,var(--ipa-navy-700),var(--ipa-navy-800));color:#fff;border:0">
      <div class="card__body row gap-12">
        <div style="width:38px;height:38px;border-radius:10px;background:rgba(139,107,224,.9);display:grid;place-items:center">
          ${icon('gate', { size: 20 })}</div>
        <div style="flex:1">
          <div style="font-weight:700">${LOCK_GATE.name}</div>
          <div style="font-size:12px;color:rgba(255,255,255,.75)">${LOCK_GATE.chambers.map((c) => `${c.id} ${c.class}`).join(' · ')}</div>
        </div>
        <button class="btn btn--sm" data-lock style="background:rgba(255,255,255,.14);border-color:transparent;color:#fff">지도</button>
      </div>
    </div>

    ${zonesHTML}

    <div class="card">
      <div class="card__head">${icon('anchor', { size: 14 })}<h3>정박지 <span class="n">${ANCHORAGES.length}개소</span></h3></div>
      <div class="card__body no-pad" style="padding:0">
        <table class="tbl">
          <thead><tr><th>정박지</th><th>수용</th><th>비고</th></tr></thead>
          <tbody>${ANCHORAGES.map((a) => `<tr data-anch="${a.code}" style="cursor:pointer">
            <td><b>${a.code}</b> ${a.name.replace(/\(.*\)/, '')}</td><td>${a.cap}</td>
            <td class="dim" style="font-size:11px">${a.note}</td></tr>`).join('')}</tbody>
        </table>
      </div>
    </div>

    <p class="dim" style="font-size:11px;margin-top:6px;line-height:1.5">
      좌표·제원은 공개자료 기반(신뢰도 상/중/하 혼재) — ICPA PortMIS/iCON 시설정보·KHOA 해도로 정밀화 예정.
      선석배정 시 선박 LOA·흘수 vs 선석 길이·수심 적합성 검증(ITPCO 제약 표준).</p>
  `;

  el.querySelectorAll('[data-berth]').forEach((n) =>
    n.addEventListener('click', () => set({ selectedBerthId: n.dataset.berth, zoneFocus: null })));
  el.querySelector('[data-lock]')?.addEventListener('click', () =>
    set({ zoneFocus: 'inner' }));
}
