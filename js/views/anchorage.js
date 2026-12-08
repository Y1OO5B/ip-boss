// ============================================================================
// IP-BOSS · Anchorage waiting order (정박지 대기순서) — Ulsan 대기순서 pattern
// ============================================================================

import { api } from '../services/api.js';
import { icon } from '../icons.js';
import { CONFIG } from '../config.js';
import { ANCHORAGES } from '../data/facilities.js';
import { set, now } from '../store.js';
import { fmtNum } from '../util.js';

export const meta = { id: 'anchorage', title: '정박지 대기순서', sub: 'Anchorage Waiting List · AIS', icon: 'anchor' };

export async function load() {
  const [wl, cong] = await Promise.all([api.waitingList(now()), api.congestion()]);
  return { wl, cong };
}

export function render(el, { wl, cong }) {
  const rows = wl.rows;
  const avg = rows.length ? (rows.reduce((s, r) => s + r.waitingHours, 0) / rows.length) : 0;
  const longest = rows.reduce((m, r) => Math.max(m, r.waitingHours), 0);

  el.innerHTML = `
    <div class="kpi-grid">
      <div class="kpi kpi--accent"><div class="kpi__label">대기 선박</div>
        <div class="kpi__value">${rows.length}<small>척</small></div>
        <div class="kpi__delta" style="color:rgba(255,255,255,.8)">정박지 ${new Set(rows.map((r) => r.anchorageCode)).size}개소</div></div>
      <div class="kpi"><div class="kpi__label">평균 대기</div>
        <div class="kpi__value">${fmtNum(avg, 1)}<small>h</small></div>
        <div class="kpi__delta muted">최장 ${fmtNum(longest, 0)}h</div></div>
    </div>

    <div class="section-title">대기 순서 <span class="dim" style="text-transform:none;letter-spacing:0">보고선·양묘시각 기준</span></div>
    <div>${rows.map(row).join('') || '<div class="empty">현재 정박 대기 선박 없음</div>'}</div>

    <div class="section-title">정박지 현황</div>
    <div>${ANCHORAGES.map((a) => anchRow(a, rows)).join('')}</div>

    <p class="dim" style="font-size:11px;margin-top:12px;line-height:1.5">
      대기순서는 AIS 항해상태(정박=1)와 정박지 진입시각으로 산정. 노란 표시 = 조석 접안창 대기(흘수 초과).
      출처: 해양수산 빅데이터 AIS · Port-MIS 정박지. 스키마: 울산 체선정보 오픈API 준용.</p>
  `;

  el.querySelectorAll('[data-mmsi]').forEach((n) =>
    n.addEventListener('click', () => set({ selectedVesselId: n.dataset.mmsi })));
}

function row(r) {
  const hex = CONFIG.vesselTypes[r.type]?.hex || '#6b7b8c';
  const top = r.rank <= 3;
  return `<div class="lrow" data-mmsi="${r.mmsi || ''}">
    <div class="lrow__rank ${top ? 'top' : ''}">${r.rank}</div>
    <div class="lrow__tag" style="background:${hex}"></div>
    <div class="lrow__main">
      <div class="lrow__title"><span class="name">${r.vesselName}</span>
        ${r.tideGated ? '<span class="badge badge--warn" style="padding:0 6px">조석대기</span>' : ''}</div>
      <div class="lrow__meta">
        <span>${CONFIG.vesselTypes[r.type]?.ko}</span>
        <span>${fmtNum(r.gt)} GT</span>
        <span>${r.anchorageCode}</span>
        <span>→ <b>${r.requestedBerthCode}</b></span>
      </div>
    </div>
    <div class="lrow__right">
      <div class="lrow__wait t-warn">${fmtNum(r.waitingHours, 0)}<span style="font-size:11px">h</span></div>
      <div class="dim" style="font-size:10.5px">대기</div>
    </div>
  </div>`;
}

function anchRow(a, rows) {
  const n = rows.filter((r) => r.anchorageCode === a.code).length;
  return `<div class="lrow" style="cursor:default">
    <div class="lrow__rank" style="background:rgba(169,132,63,.16);color:#8a6a2f">${icon('anchor', { size: 15 })}</div>
    <div class="lrow__main">
      <div class="lrow__title"><span class="name">${a.name}</span></div>
      <div class="lrow__meta"><span>${a.cap}</span><span>${a.note}</span></div>
    </div>
    <div class="lrow__right"><div style="font-weight:700;font-size:var(--fs-16)">${n}<span class="dim" style="font-size:11px;font-weight:400"> 척</span></div></div>
  </div>`;
}
