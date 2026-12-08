// ============================================================================
// IP-BOSS · Dashboard (종합상황판) — headline KPIs, alerts, zone summary
// ============================================================================

import { api } from '../services/api.js';
import { icon } from '../icons.js';
import { sparkline } from '../charts.js';
import { ZONES } from '../data/facilities.js';
import { CONFIG } from '../config.js';
import { set, now } from '../store.js';
import { fmtNum, fmtDuration, fmtSigned, fmtDateTime } from '../util.js';

export const meta = { id: 'dashboard', title: '종합 상황판', sub: 'IP-BOSS Overview', icon: 'dashboard' };

export async function load() {
  const at = now();
  const [kpis, alerts, vessels, cong] = await Promise.all([
    api.kpis(at), api.alerts(at), api.vessels(at), api.congestion(),
  ]);
  return { kpis, alerts, vessels, cong };
}

export function render(el, { kpis, alerts, vessels, cong }) {
  const trend = cong.months.map((m) => m.demurrageRate);
  const byZone = ZONES.map((z) => {
    const inZone = vessels.filter((v) => (v.berthCode && zoneOf(v.berthCode) === z.id));
    const berthed = inZone.filter((v) => v.status === 'berthed' || v.status === 'working').length;
    const waiting = vessels.filter((v) => v.status === 'waiting' && zoneOf(v.requestedBerth) === z.id).length;
    return { z, berthed, waiting };
  });

  el.innerHTML = `
    <div class="kpi-grid">
      ${kpiTile('체선율', kpis.demurrageRate, '%', kpis.demurrageDelta, trend, true)}
      ${kpiTile('평균 대기', kpis.avgWaitingHours, 'h', null, null)}
      ${kpiTile('접안예측 정확도', kpis.etbAccuracy, '%', kpis.etbAccuracyDelta, null)}
      ${kpiTile('선석 가동률', kpis.occupancy, '%', kpis.occupancyDelta, null)}
    </div>

    <div class="card" style="margin-top:12px">
      <div class="card__body" style="display:flex;justify-content:space-between;text-align:center;padding:14px 6px">
        ${statCell(kpis.berthedCount, '접안·하역', 'var(--ok-600)')}
        ${statCell(kpis.waitingCount, '정박 대기', 'var(--warn-600)')}
        ${statCell(kpis.movingCount, '입·출항중', 'var(--info-500)')}
        ${statCell(`${kpis.arrivalsToday}/${kpis.departuresToday}`, '금일 입/출항', 'var(--text-700)')}
      </div>
    </div>

    <div class="card" style="margin-top:12px">
      <div class="card__head">${icon('container', { size: 15 })}<h3>금일 컨테이너 처리</h3></div>
      <div class="card__body row between">
        <div><div style="font-size:var(--fs-28);font-weight:800">${fmtNum(kpis.teuToday)}<small style="font-size:14px;color:var(--text-500)"> TEU</small></div>
          <div class="muted" style="font-size:var(--fs-12)">신항 중심 · TEU의 66% 처리</div></div>
        <div style="text-align:right">
          <span class="badge badge--warn">공컨 ${kpis.teuEmptyPct}%</span>
          <div class="dim" style="font-size:11px;margin-top:4px">수출 박스 절반이 공컨</div>
        </div>
      </div>
    </div>

    <div class="section-title">실시간 운영 경보</div>
    <div id="dash-alerts">${alerts.map(alertRow).join('') || '<div class="empty">경보 없음</div>'}</div>

    <div class="section-title">항역별 현황</div>
    <div id="dash-zones">${byZone.map(zoneRow).join('')}</div>

    <div class="src-chips" style="margin-top:14px">
      ${srcChip('Port-MIS', true)} ${srcChip('iCON', true)} ${srcChip('AIS 1분', true)}
      ${srcChip('울산 체선 스키마', true)}
    </div>
    <p class="dim" style="font-size:11px;margin-top:8px;line-height:1.5">
      ※ 현재 시뮬레이션 데이터(인천항 물동량 분석 기반). 인증 연동 시 실데이터로 무변경 대체.</p>
  `;

  el.querySelectorAll('[data-zone]').forEach((n) =>
    n.addEventListener('click', () => set({ zoneFocus: n.dataset.zone })));
}

function kpiTile(label, value, unit, delta, trend, accent) {
  const dColor = delta == null ? '' : delta < 0 ? 't-ok' : 't-warn';
  const dArrow = delta == null ? '' : delta < 0 ? icon('arrowDown', { size: 12 }) : icon('arrowUp', { size: 12 });
  // for 체선율 & 대기, lower is better → down = good (ok). For accuracy/occupancy, up = good.
  const goodUp = label.includes('정확도') || label.includes('가동');
  const cls = delta == null ? '' : (goodUp ? (delta > 0 ? 't-ok' : 't-danger') : (delta < 0 ? 't-ok' : 't-danger'));
  return `<div class="kpi ${accent ? '' : ''}">
    <div class="kpi__label">${label}</div>
    <div class="kpi__value">${fmtNum(value, Number.isInteger(value) ? 0 : 1)}<small>${unit}</small></div>
    ${delta != null ? `<div class="kpi__delta ${cls}">${dArrow}${fmtSigned(delta, 1)}${unit} · 전분기</div>` : ''}
    ${trend ? `<div class="kpi__spark">${sparkline(trend, { w: 56, h: 20, color: 'var(--ipa-cyan-500)' })}</div>` : ''}
  </div>`;
}

function statCell(v, label, color) {
  return `<div style="flex:1"><div style="font-size:var(--fs-22);font-weight:800;color:${color}">${v}</div>
    <div class="muted" style="font-size:11px">${label}</div></div>`;
}

function alertRow(a) {
  const cls = a.level === 'danger' ? 'danger' : a.level === 'warn' ? 'warn' : 'info';
  const bg = a.level === 'danger' ? 'rgba(226,80,79,.12)' : a.level === 'warn' ? 'rgba(232,163,61,.14)' : 'rgba(76,141,255,.13)';
  const col = a.level === 'danger' ? 'var(--danger-600)' : a.level === 'warn' ? 'var(--warn-600)' : 'var(--info-500)';
  return `<div class="alert alert--${cls}">
    <div class="alert__ico" style="background:${bg};color:${col}">${icon(a.icon, { size: 16 })}</div>
    <div style="flex:1"><div class="alert__t">${a.title}</div><div class="alert__d">${a.desc}</div></div>
  </div>`;
}

function zoneRow({ z, berthed, waiting }) {
  return `<div class="lrow" data-zone="${z.id}">
    <div class="lrow__tag" style="background:${z.color}"></div>
    <div class="lrow__main">
      <div class="lrow__title"><span class="name">${z.ko}</span> <span class="dim" style="font-weight:400">${z.en}</span></div>
      <div class="lrow__meta">${z.kind}</div>
    </div>
    <div class="lrow__right">
      <div><span class="t-ok" style="font-weight:700">${berthed}</span> <span class="dim">접안</span>
        ${waiting ? ` · <span class="t-warn" style="font-weight:700">${waiting}</span> <span class="dim">대기</span>` : ''}</div>
    </div>
  </div>`;
}

function srcChip(name, live) {
  return `<span class="src-chip ${live ? 'live' : 'mock'}"><span class="dot"></span>${name}</span>`;
}

// zone lookup by berth code prefix
import { berthByCode } from '../data/facilities.js';
function zoneOf(code) { return berthByCode[code]?.zone; }
