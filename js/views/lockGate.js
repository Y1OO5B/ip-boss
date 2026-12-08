// ============================================================================
// IP-BOSS · 갑문 배정 현황판 — 대갑문 / 소갑문 2단 타임라인
// ----------------------------------------------------------------------------
// 요청사항 3의 결과물. 예전에는 주기적인 '선석회의'에서 갑문 순번을 정했지만,
// 여기서는 신청 1건이 중간승인되는 순간 통과창이 붙은 배정 요청이 만들어지고
// 이 화면에 곧바로 나타난다. 최종관리자는 두 갑문의 혼잡도를 보면서 승낙한다.
//
// 가로축 = 시간. 막대 = 통과창(실측 만조 ±3시간). 배경 눈금 = 실측 고조.
// 조위가 통과 가능 여부를 정하므로, 조석이 배경이 아니라 '판단 근거'로 보이게 둔다.
// ============================================================================

import * as auth from '../services/auth.js';
import { openAuthModal } from '../ui/authModal.js';
import { openAppDetail, esc, dt, hhmm } from '../ui/appDetail.js';
import { icon } from '../icons.js';
import { pad2 } from '../util.js';

export const meta = {
  id: 'lockGate', title: '갑문 배정', sub: 'Lock Assignment · 대·소갑문 통과창',
  icon: 'gate', wide: true, static: true,
};

const H = 3600000, DAY = 24 * H;
const CHAMBERS = ['대갑문', '소갑문'];
const LANE_H = 26;              // 겹치는 배정을 쌓을 때 한 줄 높이
const FROZEN_W = 74;            // 왼쪽 고정 라벨 폭

// 패널 재렌더 사이에 유지되는 보기 설정
const S = { days: 5, back: 1, pxh: 12 };

const dayStart = (ms) => { const d = new Date(ms); d.setHours(0, 0, 0, 0); return d.getTime(); };
const winStart = () => dayStart(Date.now()) - S.back * DAY;
const winEnd = () => winStart() + S.days * DAY;

export async function load() {
  if (!auth.AUTH_AVAILABLE || !auth.signedIn()) return { board: null };
  try {
    const board = await auth.call('/lock-assignments'
      + `?from=${encodeURIComponent(new Date(winStart()).toISOString())}`
      + `&to=${encodeURIComponent(new Date(winEnd()).toISOString())}`);
    return { board };
  } catch (e) { return { board: null, error: e.message }; }
}

export function render(el, data) {
  if (!auth.AUTH_AVAILABLE) { el.innerHTML = card('라이브 백엔드 미연결', '갑문 배정은 실제 데이터베이스를 읽습니다.'); return; }
  if (!auth.signedIn()) {
    el.innerHTML = `${card('로그인이 필요합니다', '갑문 배정 현황은 로그인 후 볼 수 있습니다.')}
      <div style="padding:0 13px 13px"><button class="btn btn--primary" id="lg-login" style="width:100%">로그인</button></div>`;
    el.querySelector('#lg-login').addEventListener('click', () => openAuthModal({ onDone: refresh }));
    return;
  }
  if (data?.error) { el.innerHTML = card('현황을 불러오지 못했습니다', esc(data.error)); return; }

  const board = data?.board || { assignments: [], highs: [] };
  const all = board.assignments || [];
  const live = all.filter((a) => a.status !== '반려');       // 반려는 타임라인에서 뺀다
  const laneW = S.days * 24 * S.pxh;
  const pending = all.filter((a) => a.status === '요청');
  const role = auth.role();

  el.innerHTML = `
    <div class="card">
      <div class="card__head"><h3>갑문 배정</h3>
        <span class="dim" style="font-size:11px">대·소갑문 통과창</span>
        <span class="badge badge--${pending.length ? 'warn' : 'neutral'}" style="margin-left:auto">승낙 대기 ${pending.length}</span>
      </div>
      <div class="card__body">
        <div class="row gap-8" style="flex-wrap:wrap">
          <div class="seg">
            <button id="lg-prev" title="이전 날">◀</button>
            <button id="lg-today">오늘</button>
            <button id="lg-next" title="다음 날">▶</button>
          </div>
          <div class="seg">
            ${[3, 5, 7].map((n) => `<button data-days="${n}" class="${S.days === n ? 'is-active' : ''}">${n}일</button>`).join('')}
          </div>
          <div class="seg"><button id="lg-zo" title="축소">−</button><button id="lg-zi" title="확대">＋</button></div>
          <div class="grow"></div>
          <button class="btn btn--sm btn--ghost" id="lg-reload">새로고침</button>
        </div>
        <div class="lk-legend">
          <span><i class="lk-sw lk-sw--req"></i>승낙 대기</span>
          <span><i class="lk-sw lk-sw--ok"></i>승낙됨</span>
          <span><i class="lk-sw lk-sw--tide"></i>실측 고조</span>
          <span class="dim">막대 = 고조 ±3시간 통과창</span>
        </div>
      </div>
    </div>

    <div class="card" style="margin-top:12px">
      <div class="card__head"><h3>${fmtRange()}</h3>
        <span class="dim" style="font-size:11px">${live.length}건 배정</span></div>
      <div class="card__body tight">
        <div class="lk-board scroll-y" id="lg-board">
          <div style="min-width:${FROZEN_W + laneW}px">
            <div class="gantt__head" style="grid-template-columns:${FROZEN_W}px ${laneW}px">
              <div class="gantt__corner">갑문</div>
              <div class="gantt__hours" style="width:${laneW}px">${hourTicks()}</div>
            </div>
            <div class="lk-tide" style="grid-template-columns:${FROZEN_W}px ${laneW}px">
              <div class="lk-tide__lab">${icon('waves', { size: 11 })} 고조</div>
              <div class="lk-tide__track" style="width:${laneW}px">
                ${hourGrid()}${highTicks(board.highs)}
              </div>
            </div>
            ${CHAMBERS.map((c) => laneHTML(c, live.filter((a) => a.chamber === c), laneW)).join('')}
          </div>
        </div>
      </div>
    </div>

    ${listCard('승낙 대기', pending, role === '최종관리자'
      ? '막대나 아래 목록을 눌러 승낙·반려하세요.' : '최종관리자가 승낙하면 확정됩니다.')}
    ${listCard('승낙 완료', all.filter((a) => a.status === '승인'), null)}`;

  wire(el, all);
  // 기본 스크롤 위치 = '지금'이 왼쪽에서 조금 들어온 자리
  const b = el.querySelector('#lg-board');
  if (b) b.scrollLeft = Math.max(0, xOf(Date.now()) - 90);
}

// ── 타임라인 조각 ───────────────────────────────────────────────────────────
const xOf = (ms) => ((ms - winStart()) / H) * S.pxh;

function hourTicks() {
  let s = '';
  const t0 = winStart();
  for (let h = 0; h <= S.days * 24; h += 6) {
    const d = new Date(t0 + h * H);
    const day = d.getHours() === 0;
    s += `<div class="gantt__tick ${day ? 'day' : ''}" style="left:${h * S.pxh}px">${
      day ? `${d.getMonth() + 1}/${d.getDate()}` : pad2(d.getHours())}</div>`;
  }
  return s;
}
function hourGrid() {
  let s = '';
  for (let h = 0; h <= S.days * 24; h += 6) {
    s += `<div class="lk-grid${new Date(winStart() + h * H).getHours() === 0 ? ' lk-grid--day' : ''}"
      style="left:${h * S.pxh}px"></div>`;
  }
  return s;
}

/** 실측 고조 눈금 — 조위가 높을수록 진하게. 통과창의 근거를 배경에 그대로 둔다. */
function highTicks(highs) {
  return (highs || []).map((h) => {
    const t = Date.parse(h.tph_time);
    if (!Number.isFinite(t) || t < winStart() || t > winEnd()) return '';
    const cm = Number(h.tph_level_cm) || 0;
    const strong = Math.min(1, Math.max(0.25, (cm - 550) / 400));   // 550~950cm 를 0.25~1 로
    return `<div class="lk-high" style="left:${xOf(t)}px;opacity:${strong.toFixed(2)}"
      title="고조 ${dt(h.tph_time)} · ${cm}cm"><span>${cm}</span></div>`;
  }).join('');
}

function laneHTML(chamber, list, laneW) {
  const { placed, laneCount } = pack(list);
  const rowH = Math.max(40, laneCount * LANE_H + 10);
  return `<div class="gantt__row lk-row" style="grid-template-columns:${FROZEN_W}px ${laneW}px;min-height:${rowH}px">
    <div class="lk-lab lk-lab--${chamber === '대갑문' ? 'big' : 'small'}">
      <b>${chamber}</b><span>${list.length}건</span>
    </div>
    <div class="gantt__lane" style="width:${laneW}px">
      ${hourGrid()}
      <div class="gantt__now" style="left:${xOf(Date.now())}px"></div>
      ${placed.map(barHTML).join('')}
    </div>
  </div>`;
}

/** 겹치는 통과창을 위아래로 쌓는다(같은 창에 여러 척이 잡히는 게 정상이다). */
function pack(list) {
  const items = list.map((a) => ({ a, s: Date.parse(a.window_from), e: Date.parse(a.window_to) }))
    .filter((x) => Number.isFinite(x.s) && Number.isFinite(x.e))
    .sort((x, y) => x.s - y.s);
  const ends = [];
  const placed = items.map((it) => {
    let lane = ends.findIndex((end) => it.s >= end);
    if (lane === -1) { lane = ends.length; ends.push(it.e); } else ends[lane] = it.e;
    return { ...it, lane };
  });
  return { placed, laneCount: Math.max(1, ends.length) };
}

function barHTML(p) {
  const a = p.a;
  const app = a.berth_applications || {};
  const left = xOf(p.s), w = Math.max(18, xOf(p.e) - left);
  const tone = a.status === '승인' ? 'ok' : 'req';
  const label = `${app.vessel_name || `#${a.application_id}`}${app.berth_code ? ` · ${app.berth_code}` : ''}`;
  return `<button class="lk-bar lk-bar--${tone}" data-app="${a.application_id}"
    style="left:${left}px;width:${w}px;top:${6 + p.lane * LANE_H}px"
    title="${esc(label)} · ${esc(a.chamber)} ${dt(a.window_from)}~${hhmm(a.window_to)} · ${esc(a.status)}">
    <span>${esc(label)}</span></button>`;
}

// ── 목록 ────────────────────────────────────────────────────────────────────
function listCard(title, list, hint) {
  return `<div class="card" style="margin-top:12px">
    <div class="card__head"><h3>${title}</h3><span class="dim" style="font-size:11px">${list.length}건</span></div>
    <div class="card__body tight">
      ${hint && list.length ? `<p class="dim" style="font-size:11.5px;padding:6px 8px 2px;margin:0">${hint}</p>` : ''}
      ${list.length ? list.map((a) => {
        const app = a.berth_applications || {};
        return `<button class="ap-row" data-app="${a.application_id}">
          <span class="lk-chip lk-chip--${a.chamber === '대갑문' ? 'big' : 'small'}">${esc(a.chamber)}</span>
          <span class="ap-row__main">
            <b>${esc(app.vessel_name || `신청서 #${a.application_id}`)}</b>
            <small>${app.berth_code ? `${esc(app.berth_code)}선석 · ` : ''}${dt(a.window_from)} ~ ${hhmm(a.window_to)}
              · 고조 ${a.high_tide_cm ?? '–'}cm · 근거 ${esc(a.chamber_basis)}</small>
          </span>
          <span class="badge badge--${a.status === '승인' ? 'ok' : 'warn'}">${esc(a.status)}</span>
        </button>`;
      }).join('') : '<div class="empty" style="padding:18px">없음</div>'}
    </div></div>`;
}

// ── 배선 ────────────────────────────────────────────────────────────────────
function wire(el, all) {
  el.querySelector('#lg-prev').addEventListener('click', () => { S.back += 1; refresh(); });
  el.querySelector('#lg-next').addEventListener('click', () => { S.back = Math.max(0, S.back - 1); refresh(); });
  el.querySelector('#lg-today').addEventListener('click', () => { S.back = 1; refresh(); });
  el.querySelector('#lg-reload').addEventListener('click', refresh);
  el.querySelectorAll('[data-days]').forEach((b) => b.addEventListener('click', () => {
    S.days = Number(b.dataset.days); refresh();
  }));
  el.querySelector('#lg-zi').addEventListener('click', () => { S.pxh = Math.min(30, S.pxh + 4); refresh(); });
  el.querySelector('#lg-zo').addEventListener('click', () => { S.pxh = Math.max(6, S.pxh - 4); refresh(); });
  // ⚠ 신청자에게는 남의 '승낙된 배정' 도 보인다(확정 배정표는 공유 정보). 그런데
  //   신청서 상세는 본인 것만 열 수 있어, 그냥 열면 403 모달이 뜬다.
  //   열 수 있는 건만 클릭 가능하게 하고 나머지는 눌리지 않게 둔다.
  const me = auth.currentUser();
  const canOpen = (a) => {
    if (auth.isManager()) return true;
    const app = a.berth_applications || {};
    return !!me && app.applicant_user_id === me.user_id;
  };
  const openable = new Set(all.filter(canOpen).map((a) => String(a.application_id)));
  el.querySelectorAll('[data-app]').forEach((b) => {
    if (!openable.has(b.dataset.app)) {
      b.classList.add('is-locked');
      b.title = '다른 업체의 배정입니다 — 선명·선석·통과창까지만 공유됩니다.';
      return;
    }
    b.addEventListener('click', () => openAppDetail(Number(b.dataset.app), { onChanged: refresh }));
  });
}

function fmtRange() {
  const a = new Date(winStart()), b = new Date(winEnd() - 1);
  return `${a.getMonth() + 1}/${a.getDate()} ~ ${b.getMonth() + 1}/${b.getDate()}`;
}
function card(t, d) {
  return `<div class="card"><div class="card__head"><h3>${t}</h3></div>
    <div class="card__body"><p class="dim" style="font-size:12.5px;line-height:1.6;margin:0">${d}</p></div></div>`;
}
function refresh() { window.IPBOSS?.renderPanel?.(false); window.IPBOSS?.refreshInbox?.(); }
