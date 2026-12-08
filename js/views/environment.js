// ============================================================================
// IP-BOSS · Environment & Incheon specifics (조석·갑문·기상·카페리)
// ============================================================================

import { api } from '../services/api.js';
import { icon } from '../icons.js';
import { lineChart } from '../charts.js';
import { LOCK_GATE } from '../data/facilities.js';
import { now } from '../store.js';
import { fmtNum, fmtTime, fmtDuration, fmtDateTime, relFromNow } from '../util.js';

export const meta = { id: 'environment', title: '조석 · 갑문 · 기상', sub: 'Tide · Lock Gate · Marine', icon: 'waves' };

export async function load() {
  const at = now();
  const [tide, lock, weather, ferry, extras] = await Promise.all([
    api.tide(at), api.lockGate(at), api.weather(at), api.ferrySchedule(at), api.extras(),
  ]);
  return { tide, lock, weather, ferry, extras };
}

export function render(el, { tide, lock, weather, ferry, extras }) {
  const t = now();
  const dayStart = new Date(t); dayStart.setHours(0, 0, 0, 0);
  const series = tide.series.map((p) => ({ x: (new Date(p.recordTime) - dayStart) / 86400000, y: p.tideLevelCm }));
  const nowX = (t - dayStart) / 86400000;
  const nextEx = tide.extremes.find((e) => new Date(e.tphTime) > t);
  const maxCm = Math.max(...tide.series.map((p) => p.tideLevelCm));
  const exLabels = tide.extremes.map((e) => ({ x: (new Date(e.tphTime) - dayStart) / 86400000, text: `${e.hlCode === 'H' ? '고조' : '저조'} ${fmtTime(e.tphTime)}` }));

  const openSlot = lock.slots.find((s) => s.status === 'open');
  const nextSlot = lock.slots.find((s) => new Date(s.openAt) > t);
  const lowVis = weather.visibilityKm < 1.5;

  el.innerHTML = `
    <div class="card">
      <div class="card__head">${icon('waves', { size: 15 })}<h3>조석 <span class="n">${tide.station.name}</span></h3></div>
      <div class="card__body">
        <div class="row between" style="align-items:flex-end;margin-bottom:4px">
          <div><span style="font-size:var(--fs-28);font-weight:800">${fmtNum(tide.nowLevelCm)}<small style="font-size:13px;color:var(--text-500)"> cm</small></span>
            <div class="dim" style="font-size:11px">현재 조위 · 조차 최대 ${tide.station.springRangeM}m</div></div>
          ${nextEx ? `<div style="text-align:right"><div class="badge ${nextEx.hlCode === 'H' ? 'badge--info' : 'badge--neutral'}">
            다음 ${nextEx.hlCode === 'H' ? '고조 ▲' : '저조 ▼'} ${fmtTime(nextEx.tphTime)}</div>
            <div class="dim" style="font-size:11px;margin-top:3px">${fmtNum(nextEx.tphLevelCm)}cm · ${relFromNow(nextEx.tphTime, t)}</div></div>` : ''}
        </div>
        ${lineChart(series, { color: 'var(--ipa-cyan-500)', yMin: 0, yMax: maxCm + 60, yTicks: 3, nowX, xLabels: exLabels.slice(0, 4) })}
        <p class="dim" style="font-size:11px;margin-top:2px">접안가능수심 = 선석수심 + 조위 − 흘수. 대형·심흘수선은 고조 접안창 필요.</p>
      </div>
    </div>

    <div class="card">
      <div class="card__head" style="border-left:3px solid #8b6be0">${icon('gate', { size: 15 })}<h3>내항 갑문 <span class="n">고조 연동</span></h3></div>
      <div class="card__body">
        ${openSlot
          ? `<div class="alert alert--info" style="margin-bottom:10px"><div class="alert__ico" style="background:rgba(26,166,107,.14);color:var(--ok-600)">${icon('check', { size: 16 })}</div>
             <div><div class="alert__t">통과창 열림 (OPEN)</div><div class="alert__d">~${fmtTime(openSlot.closeAt)}까지 · 입거 ${openSlot.inCount} / 출거 ${openSlot.outCount}척</div></div></div>`
          : nextSlot ? `<div class="alert alert--warn" style="margin-bottom:10px"><div class="alert__ico" style="background:rgba(232,163,61,.16);color:var(--warn-600)">${icon('clock', { size: 16 })}</div>
             <div><div class="alert__t">다음 통과창 ${fmtTime(nextSlot.openAt)}</div><div class="alert__d">고조 ${fmtTime(nextSlot.highTideAt)} (${fmtNum(nextSlot.highTideCm)}cm) · ${relFromNow(nextSlot.openAt, t)}</div></div></div>` : ''}
        <table class="tbl">
          <thead><tr><th>순서</th><th>선박</th><th>구분</th><th>갑문</th></tr></thead>
          <tbody>${lock.passages.map((p) => `<tr><td>${p.seq}</td><td><b>${shorten(p.vesselName)}</b></td>
            <td><span class="badge ${p.direction === '입거' ? 'badge--info' : 'badge--neutral'}" style="padding:1px 6px">${p.direction}</span></td>
            <td>${p.chamber}</td></tr>`).join('')}</tbody>
        </table>
      </div>
    </div>

    <div class="card ${lowVis ? '' : ''}">
      <div class="card__head">${icon('weather', { size: 15 })}<h3>해양기상 <span class="n">기상청·해양조사원</span></h3></div>
      <div class="card__body">
        <div class="kpi-grid">
          ${envTile('풍향·풍속', `${dirKo(weather.windDirDeg)} ${weather.windSpeedMs}`, 'm/s', 'weather')}
          ${envTile('유의파고', weather.waveHeightM, 'm', 'waves')}
          ${envTile('시정', weather.visibilityKm, 'km', 'fog', lowVis)}
          ${envTile('수온', weather.seaTempC, '°C', 'droplet')}
        </div>
        ${lowVis ? `<div class="alert alert--warn" style="margin-top:10px"><div class="alert__ico" style="background:rgba(232,163,61,.16);color:var(--warn-600)">${icon('fog', { size: 16 })}</div>
          <div><div class="alert__t">저시정(해무) — 도선·접안 지연 주의</div><div class="alert__d">갑문 통과 슬롯 재조정 및 대기순서 재산정 검토</div></div></div>` : ''}
      </div>
    </div>

    <div class="card">
      <div class="card__head" style="border-left:3px solid var(--v-ferry)">${icon('ferry', { size: 15 })}<h3>카페리 스케줄 <span class="n">정시성</span></h3></div>
      <div class="card__body no-pad" style="padding:0">
        <table class="tbl">
          <thead><tr><th>선박</th><th>항로</th><th>입항</th><th>정시</th></tr></thead>
          <tbody>${ferry.intl.map((f) => `<tr><td><b>${shorten(f.vesselName)}</b></td>
            <td>${f.route.replace(/^\w+\s/, '')}</td><td>${fmtTime(f.scheduledArr)}</td>
            <td>${f.onTime ? '<span class="badge badge--ok" style="padding:1px 6px">정시</span>' : `<span class="badge badge--danger" style="padding:1px 6px">+${f.delayMin}분</span>`}</td></tr>`).join('')}</tbody>
        </table>
      </div>
    </div>

    <div class="card">
      <div class="card__head">${icon('fuel', { size: 15 })}<h3>부가정보 <span class="n">유가·운임</span></h3></div>
      <div class="card__body">
        <div class="row" style="flex-wrap:wrap;gap:8px">
          ${extras.bunker.map((b) => chipStat(b.name, `${b.price}`, b.unit, b.delta)).join('')}
          ${extras.freight.map((f) => chipStat(f.name, `${fmtNum(f.value)}`, '', f.delta)).join('')}
        </div>
      </div>
    </div>

    <p class="dim" style="font-size:11px;margin-top:6px;line-height:1.5">
      출처: KHOA 바다누리(조위) · IPA 갑문 오픈API · 기상청 해상예보 · 국제여객터미널.
      인천 특성(갑문·조석·카페리 정시)을 울산 ABS 위에 추가.</p>
  `;
}

function envTile(label, value, unit, ic, warn) {
  return `<div class="kpi" ${warn ? 'style="border-color:var(--warn-500)"' : ''}>
    <div class="kpi__label">${icon(ic, { size: 13 })} ${label}</div>
    <div class="kpi__value" style="font-size:var(--fs-22)">${value}<small>${unit}</small></div>
  </div>`;
}
function chipStat(name, value, unit, delta) {
  const c = delta > 0 ? 't-danger' : delta < 0 ? 't-ok' : 'muted';
  const arrow = delta > 0 ? '▲' : delta < 0 ? '▼' : '·';
  return `<div style="flex:1 1 82px;min-width:82px;border:1px solid var(--line-100);border-radius:8px;padding:7px 9px">
    <div class="dim" style="font-size:10.5px">${name}</div>
    <div style="font-weight:700;font-size:var(--fs-14)">${value}<span class="dim" style="font-size:10px"> ${unit}</span></div>
    <div class="${c}" style="font-size:10.5px">${arrow} ${Math.abs(delta)}</div>
  </div>`;
}
function dirKo(deg) {
  const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  return dirs[Math.round(deg / 45) % 8];
}
function shorten(s) { return s.length > 15 ? s.slice(0, 14) + '…' : s; }
