// ============================================================================
// IP-BOSS · Vessel map popup + shared vessel helpers
// ============================================================================

import { CONFIG } from '../config.js';
import { fmtNum, fmtDuration, fmtDateTime, fmtTime, esc } from '../util.js';

const FLAG = { KR: '🇰🇷', CN: '🇨🇳', PA: '🇵🇦', LR: '🇱🇷', MH: '🇲🇭', HK: '🇭🇰', SG: '🇸🇬', JP: '🇯🇵' };

export function statusMeta(v) {
  const s = v.status;
  const map = {
    berthed: { ko: '접안', badge: 'ok' }, working: { ko: '하역중', badge: 'ok' },
    waiting: { ko: '정박 대기', badge: 'warn' }, inbound: { ko: '입항중', badge: 'info' },
    outbound: { ko: '출항중', badge: 'info' },
  };
  return map[s] || { ko: s, badge: 'neutral' };
}

export function typeColor(type) { return CONFIG.vesselTypes[type]?.hex || '#6b7b8c'; }
export function flagEmoji(code) { return FLAG[code] || '🏳️'; }

export function vesselPopupHTML(v) {
  const hex = typeColor(v.type);
  const sm = statusMeta(v);
  const rows = [];
  rows.push(['선종', `${CONFIG.vesselTypes[v.type]?.ko || v.type}`]);
  // 공개 API 유래 선박은 제원이 비어 있을 수 있다 → 'nullm' 대신 '–'.
  const dim = (x, u = 'm') => (x == null ? '–' : `${fmtNum(x)}${u}`);
  rows.push(['제원', `${dim(v.loa)} · ${dim(v.beam)} · 흘수 ${dim(v.draught)}`]);
  rows.push(['총톤수', v.gt == null ? '–' : `${fmtNum(v.gt)} GT`]);
  // 공개 API 유래 선박은 국적·대리점이 없을 수 있다 → 있는 것만 표시(undefined 노출 방지).
  if (v.flagCode || v.agentName) {
    rows.push([v.agentName ? '국적 · 대리점' : '국적',
      [v.flagCode ? `${flagEmoji(v.flagCode)} ${esc(v.flagCode)}` : null, v.agentName].filter(Boolean).join(' · ')]);
  }
  if (v.status === 'berthed' || v.status === 'working') {
    rows.push(['선석', `${esc(v.berthCode || '-')}`]);
    if (v.workProgressPct != null) rows.push(['작업률', `${v.workProgressPct}%`]);
    if (v.etd) rows.push(['출항예정(ETD)', fmtDateTime(v.etd)]);
    if (v.emptyRatio != null) rows.push(['공컨 비율', `${Math.round(v.emptyRatio * 100)}%`]);
  } else if (v.status === 'waiting') {
    rows.push(['정박지', v.anchorageCode]);
    rows.push(['대기시간', fmtDuration(v.waitingHours)]);
    rows.push(['신청선석', v.requestedBerth || '-']);
    if (v.etb) rows.push(['접안예정(ETB)', fmtDateTime(v.etb)]);
  } else {
    rows.push(['속력 · 침로', `${v.sog} kn · ${v.cog}°`]);
    rows.push(['목적지', v.destination || '인천']);
    if (v.etb) rows.push(['접안예정(ETB)', fmtDateTime(v.etb)]);
  }
  const grid = rows.map(([k, val]) => `<div class="k">${k}</div><div class="v">${val}</div>`).join('');
  return `<div class="vpop">
    <div class="vpop__head" style="background:linear-gradient(135deg, ${hex}, ${shade(hex)})">
      <div style="flex:1">
        <h4>${esc(v.shipName)}</h4>
        <div class="imo">${v.imo ? `IMO ${v.imo} · MMSI ${v.mmsi}` : `호출부호 ${esc(v.callSign || '-')}`}${v.cargo ? ` · ${esc(v.cargo)}` : ''}</div>
      </div>
      <span class="badge badge--${sm.badge}" style="background:rgba(255,255,255,.22);color:#fff"><span class="dot"></span>${sm.ko}</span>
    </div>
    <div class="vpop__body"><div class="vpop__grid">${grid}</div></div>
  </div>`;
}

function shade(hex) {
  // darken ~18% for the gradient tail
  const n = parseInt(hex.replace('#', ''), 16);
  const r = Math.max(0, ((n >> 16) & 255) - 42), g = Math.max(0, ((n >> 8) & 255) - 42), b = Math.max(0, (n & 255) - 42);
  return `#${((1 << 24) + (r << 16) + (g << 8) + b).toString(16).slice(1)}`;
}
