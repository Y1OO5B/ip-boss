// ============================================================================
// IP-BOSS · Congestion analysis (체선 분석) — trend + by-type + open-API preview
// ============================================================================

import { api } from '../services/api.js';
import { icon } from '../icons.js';
import { CONFIG } from '../config.js';
import { lineChart, barsH } from '../charts.js';
import { fmtNum } from '../util.js';

export const meta = { id: 'congestion', title: '체선 분석', sub: 'Demurrage · Port-MIS 체선통계', icon: 'gauge' };

export async function load() {
  const cong = await api.congestion();
  return { cong };
}

export function render(el, { cong }) {
  const series = cong.months.map((m, i) => ({ x: i / (cong.months.length - 1), y: m.demurrageRate }));
  const spike = cong.months.reduce((mx, m) => Math.max(mx, m.demurrageRate), 0);
  const cur = cong.months[cong.months.length - 1].demurrageRate;
  const xLabels = cong.months.filter((_, i) => i % 3 === 0).map((m, i) => ({
    x: (i * 3) / (cong.months.length - 1), text: `${m.periodYm.slice(2, 4)}.${m.periodYm.slice(4)}`,
  }));

  const typeBars = cong.byType.map((t) => ({
    label: t.shipTypeCategory, value: t.avgWaitingHours,
    display: `${fmtNum(t.avgWaitingHours, 1)}h`,
    color: CONFIG.vesselTypes[typeKey(t.shipTypeCategory)]?.hex || '#6b7b8c',
  }));

  el.innerHTML = `
    <div class="card">
      <div class="card__head">${icon('gauge', { size: 15 })}<h3>체선율 추이 <span class="n">최근 12개월</span></h3></div>
      <div class="card__body">
        <div class="row between" style="align-items:flex-end;margin-bottom:6px">
          <div><span style="font-size:var(--fs-28);font-weight:800">${fmtNum(cur, 2)}<small style="font-size:14px;color:var(--text-500)">%</small></span>
            <span class="badge badge--ok" style="margin-left:6px"><span class="dot"></span>평시 1%대 안정</span></div>
          <div class="dim" style="font-size:11px;text-align:right">기준선 2%<br>초과 시 상습 체선</div>
        </div>
        ${lineChart(series, { color: 'var(--danger-500)', yMin: 0, yMax: Math.max(2.5, spike + 0.3), yTicks: 3, xLabels, band: [0, 1.0] })}
        <p class="dim" style="font-size:11px;margin-top:4px">녹색 밴드 = 1% 이하 정상. 2021년형 스파이크(2.11%)는 북항 벌크 급증 사례.</p>
      </div>
    </div>

    <div class="card">
      <div class="card__head">${icon('clock', { size: 15 })}<h3>선종별 평균 대기시간</h3></div>
      <div class="card__body">${barsH(typeBars, { barH: 20, gap: 9 })}</div>
    </div>

    <div class="card">
      <div class="card__head">${icon('api', { size: 15 })}<h3>체선정보 오픈 API <span class="n">울산 스키마 준용</span></h3></div>
      <div class="card__body no-pad" style="padding:0">
        <table class="tbl">
          <thead><tr><th>선석</th><th>선종</th><th class="num">대기척수</th><th class="num">대기시간</th></tr></thead>
          <tbody>${cong.items.slice(0, 8).map((it) => `<tr>
            <td><b>${it.berthCode}</b></td><td>${it.shipTypeCategory}</td>
            <td class="num">${it.waitingVesselCount}</td>
            <td class="num">${fmtNum(it.waitingHours, 1)}h</td></tr>`).join('') || '<tr><td colspan="4" class="empty">대기 없음</td></tr>'}
          </tbody>
        </table>
      </div>
    </div>

    <div class="card" style="background:var(--bg-surface-2)">
      <div class="card__body" style="font-family:var(--font-mono);font-size:11px;color:var(--text-500);line-height:1.6">
        <div style="color:var(--ipa-blue-600);font-weight:700;margin-bottom:4px">GET /api/congestion → data.go.kr 스키마</div>
        { "resultCode":"00", "totalCount":${cong.items.length},<br>
        &nbsp;&nbsp;"data":{ "items":[{ "berthCode", "shipTypeCategory",<br>
        &nbsp;&nbsp;&nbsp;&nbsp;"waitingVesselCount", "waitingHours", "berthingHours" }] } }
      </div>
    </div>

    <p class="dim" style="font-size:11px;margin-top:6px;line-height:1.5">
      원칙: baseline은 도입 前 AIS·Port-MIS 12개월로 산출 · 항만 간 절대비교 금지(선종·부두 세그먼트별 추이).
      울산 체선정보 스키마를 그대로 채택해 울산항과 즉시 비교 가능.</p>
  `;
}

function typeKey(ko) {
  const m = { 컨테이너: 'container', 벌크선: 'bulk', 탱커: 'tanker', LNG선: 'lng', 카페리: 'ferry', 자동차선: 'carcarrier', 일반화물: 'general' };
  return m[ko] || 'general';
}
