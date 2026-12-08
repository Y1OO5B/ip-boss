// ============================================================================
// IP-BOSS · Vessel detail (선박 상세 · 제원) — AIS vs Port-MIS, particulars
// ============================================================================

import { api } from '../services/api.js';
import { icon } from '../icons.js';
import { CONFIG } from '../config.js';
import { statusMeta, typeColor, flagEmoji } from './vesselPopup.js';
import { state, set, now } from '../store.js';
import { fmtNum, fmtDuration, fmtDateTime, toDMS, esc } from '../util.js';

export const meta = { id: 'vessel', title: '선박 상세', sub: 'Vessel · AIS + Port-MIS', icon: 'ship' };

export async function load() {
  const vessels = await api.vessels(now());
  const v = vessels.find((x) => x.mmsi === state.selectedVesselId) || null;
  return { v };
}

export function render(el, { v }) {
  if (!v) { el.innerHTML = '<div class="empty">지도에서 선박을 선택하세요.</div>'; return; }
  const hex = typeColor(v.type);
  const sm = statusMeta(v);

  el.innerHTML = `
    <div class="card" style="border:0;color:#fff;background:linear-gradient(135deg,${hex},${shade(hex)})">
      <div class="card__body">
        <div class="row between">
          <div><div style="font-size:var(--fs-18);font-weight:800">${esc(v.shipName)}</div>
            <div style="font-size:12px;color:rgba(255,255,255,.8)">${flagEmoji(v.flagCode)} ${esc(v.flagCode)} · IMO ${v.imo} · ${CONFIG.vesselTypes[v.type]?.ko}</div></div>
          <span class="badge" style="background:rgba(255,255,255,.22);color:#fff"><span class="dot"></span>${sm.ko}</span>
        </div>
        ${silhouette(v, hex)}
      </div>
    </div>

    <div class="card">
      <div class="card__head">${icon('radio', { size: 14 })}<h3>AIS 실시간 <span class="n">vs Port-MIS 신고</span></h3></div>
      <div class="card__body">
        <div class="vpop__grid" style="grid-template-columns:1fr 1fr;gap:7px 12px;font-size:12px">
          <div class="k">위치</div><div class="v mono" style="font-size:11px">${toDMS(v.lat, true)} ${toDMS(v.lon, false)}</div>
          <div class="k">속력 · 침로</div><div class="v">${v.sog} kn · ${v.cog}°</div>
          <div class="k">항해상태(NAVSTAT)</div><div class="v">${navText(v.navStatus)}</div>
          <div class="k">목적지</div><div class="v">${v.destination || '인천'}</div>
        </div>
      </div>
    </div>

    <div class="card">
      <div class="card__head">${icon('ruler', { size: 14 })}<h3>제원</h3></div>
      <div class="card__body">
        <div class="vpop__grid" style="gap:7px 12px;font-size:12px">
          <div class="k">전장(LOA) · 폭</div><div class="v">${v.loa}m · ${v.beam}m</div>
          <div class="k">흘수(Draft)</div><div class="v">${v.draught}m</div>
          <div class="k">총톤수 · DWT</div><div class="v">${fmtNum(v.gt)} · ${fmtNum(v.dwt)}t</div>
          <div class="k">MMSI · 호출부호</div><div class="v">${v.mmsi} · ${esc(v.callSign)}</div>
          <div class="k">대리점</div><div class="v">${esc(v.agentName)}</div>
          <div class="k">화물</div><div class="v">${esc(v.cargo || '-')}</div>
        </div>
      </div>
    </div>

    ${operationalCard(v)}

    <button class="btn btn--primary" style="width:100%;margin-top:12px" id="vd-focus">${icon('target', { size: 15 })} 지도에서 위치 보기</button>
  `;

  el.querySelector('#vd-focus')?.addEventListener('click', () => set({ selectedVesselId: v.mmsi }));
}

function operationalCard(v) {
  if (v.status === 'berthed' || v.status === 'working') {
    return `<div class="card"><div class="card__head">${icon('container', { size: 14 })}<h3>본선 작업 <span class="n">iCON</span></h3></div>
      <div class="card__body">
        <div class="row between" style="margin-bottom:6px"><span class="muted" style="font-size:12px">작업률</span><b>${v.workProgressPct ?? '-'}%</b></div>
        <div class="meter"><div class="meter__fill" style="width:${v.workProgressPct ?? 0}%;background:var(--ok-500)"></div></div>
        <div class="vpop__grid" style="gap:7px 12px;font-size:12px;margin-top:12px">
          <div class="k">선석</div><div class="v">${esc(v.berthCode)}</div>
          ${v.dischargeTeu != null ? `<div class="k">양하 · 적하</div><div class="v">${fmtNum(v.dischargeTeu)} · ${fmtNum(v.loadTeu)} TEU</div>` : ''}
          ${v.craneCount ? `<div class="k">크레인</div><div class="v">${v.craneCount}기</div>` : ''}
          ${v.emptyRatio != null ? `<div class="k">공컨 비율</div><div class="v">${Math.round(v.emptyRatio * 100)}%</div>` : ''}
          ${v.etd ? `<div class="k">출항예정(ETD)</div><div class="v">${fmtDateTime(v.etd)}</div>` : ''}
        </div>
      </div></div>`;
  }
  if (v.status === 'waiting') {
    return `<div class="card"><div class="card__head">${icon('clock', { size: 14 })}<h3>정박 대기</h3></div>
      <div class="card__body"><div class="vpop__grid" style="gap:7px 12px;font-size:12px">
        <div class="k">정박지</div><div class="v">${esc(v.anchorageCode)}</div>
        <div class="k">대기시간</div><div class="v t-warn">${fmtDuration(v.waitingHours)}</div>
        <div class="k">신청선석</div><div class="v">${v.requestedBerth || '-'}</div>
        ${v.etb ? `<div class="k">접안예정(ETB)</div><div class="v">${fmtDateTime(v.etb)}</div>` : ''}
      </div></div></div>`;
  }
  return `<div class="card"><div class="card__body row between">
    <span class="muted" style="font-size:12px">접안 예정(ETB)</span><b>${v.etb ? fmtDateTime(v.etb) : '-'}</b></div></div>`;
}

function silhouette(v, hex) {
  // simple top-view hull scaled by LOA:beam, annotated
  return `<svg viewBox="0 0 300 74" style="width:100%;height:74px;margin-top:10px">
    <path d="M20 37 L60 20 L250 20 Q285 20 292 37 Q285 54 250 54 L60 54 Z" fill="rgba(255,255,255,.28)" stroke="rgba(255,255,255,.6)" stroke-width="1.5"/>
    <line x1="20" y1="64" x2="292" y2="64" stroke="rgba(255,255,255,.5)" stroke-dasharray="3 3"/>
    <text x="156" y="72" text-anchor="middle" font-size="10" fill="#fff">LOA ${v.loa}m</text>
    <line x1="298" y1="20" x2="298" y2="54" stroke="rgba(255,255,255,.5)"/>
    <text x="150" y="40" text-anchor="middle" font-size="11" font-weight="700" fill="#fff">${v.beam}m · 흘수 ${v.draught}m</text>
  </svg>`;
}
function navText(n) { return { 0: '항해중', 1: '정박', 5: '계류(접안)' }[n] || `code ${n}`; }
function shade(hex) {
  const n = parseInt(hex.replace('#', ''), 16);
  const r = Math.max(0, ((n >> 16) & 255) - 42), g = Math.max(0, ((n >> 8) & 255) - 42), b = Math.max(0, (n & 255) - 42);
  return `#${((1 << 24) + (r << 16) + (g << 8) + b).toString(16).slice(1)}`;
}
