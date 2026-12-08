// ============================================================================
// IP-BOSS · 결재함 — 중간관리자 서류 검토 · 최종관리자 갑문 승낙
// ----------------------------------------------------------------------------
// 종이 절차에서 '공문이 도착해 결재판에 올라오는' 자리다. 역할에 따라 '내 차례'가
// 다르므로 목록을 세 덩이로 나눈다: 내 차례 / 진행 중 / 완료.
//
// ⚠ 여기서 버튼을 보여주는 기준과 서버가 실제로 허용하는 기준은 별개다.
//   화면은 편의를 위해 감추고, 진짜 차단은 workflow.ts 의 requireRole 이 한다.
// ============================================================================

import * as auth from '../services/auth.js';
import { openAuthModal } from '../ui/authModal.js';
import { openAppDetail, STATUS_BADGE, esc, dt, period } from '../ui/appDetail.js';

export const meta = {
  id: 'approvals', title: '결재함', sub: 'Approvals · 서류 검토 → 갑문 승낙',
  icon: 'check', wide: true, static: true,
};

/**
 * 역할별 '내 차례' 상태. 서버 workflow.ts 의 INBOX_STATUS 와 **같은 값**이어야 한다.
 * 어긋나면 '배지는 0인데 목록에는 내 차례 1건' 같은 모순이 사용자에게 그대로 보인다.
 *
 * '중간승인' 이 중간관리자 몫인 이유: 갑문 반려로 되돌아온 건의 다음 행동자가
 * 중간관리자(다른 통과창으로 재요청)다. 예전에는 이 상태가 어느 결재함에도 안 잡혀
 * 워크플로가 조용히 멈췄다.
 */
const MINE = {
  '중간관리자': ['제출', '중간승인'],
  '최종관리자': ['갑문배정요청'],
};
const DONE = ['최종승인', '반려', '취소'];
// '보완요구' 는 신청자 차례다 — 관리자 결재함에서는 '진행 중'에 남는다.

export async function load() {
  if (!auth.AUTH_AVAILABLE || !auth.signedIn()) return { apps: null };
  try { return { apps: await auth.call('/applications') }; }
  catch (e) { return { apps: null, error: e.message }; }
}

export function render(el, data) {
  if (!auth.AUTH_AVAILABLE) {
    el.innerHTML = card('라이브 백엔드 미연결', '결재는 실제 데이터베이스에 기록되므로 라이브 백엔드가 필요합니다.');
    return;
  }
  if (!auth.signedIn()) {
    el.innerHTML = `${card('로그인이 필요합니다', '결재함은 관리자 계정으로만 열 수 있습니다.')}
      <div style="padding:0 13px 13px"><button class="btn btn--primary" id="ap-login" style="width:100%">로그인</button></div>`;
    el.querySelector('#ap-login').addEventListener('click', () => openAuthModal({ onDone: refresh }));
    return;
  }

  const u = auth.currentUser();
  const mine = MINE[u.role];
  if (!mine) {
    el.innerHTML = card('결재 권한이 없습니다',
      `현재 계정은 <b>${esc(u.role)}</b>입니다. 서류 검토는 중간관리자, 갑문 승낙은 최종관리자만 할 수 있습니다.<br>
       내가 낸 신청서의 진행 상황은 <b>선석신청</b> 화면에서 볼 수 있습니다.`);
    return;
  }

  if (data?.error) { el.innerHTML = card('목록을 불러오지 못했습니다', esc(data.error)); return; }
  // ⚠ '작성' 은 신청자가 아직 제출하지 않은 초안이다. 결재함에 보이면 관리자가
  //   남의 미완성 서류를 들여다보고 취소까지 할 수 있다 — 결재 대상이 아니다.
  const apps = (data?.apps || []).filter((a) => a.status !== '작성');
  const wait = apps.filter((a) => mine.includes(a.status));
  const prog = apps.filter((a) => !mine.includes(a.status) && !DONE.includes(a.status));
  const done = apps.filter((a) => DONE.includes(a.status));

  el.innerHTML = `
    <div class="card">
      <div class="card__head"><h3>결재함</h3>
        <span class="dim" style="font-size:11px">${esc(u.role)}</span>
        <span class="badge badge--${wait.length ? 'warn' : 'neutral'}" style="margin-left:auto">
          내 차례 ${wait.length}건</span>
        <button class="btn btn--sm btn--ghost" id="ap-reload">새로고침</button></div>
      <div class="card__body">
        <p class="dim" style="font-size:12px;margin:0;line-height:1.55">
          ${u.role === '중간관리자'
            ? '제출된 신청서의 서류를 검토합니다. 승인하면 선박 제원으로 <b>대·소갑문</b>을 판정하고 실측 만조 <b>통과창</b>을 골라 최종관리자에게 배정을 요청합니다.'
            : '중간관리자가 통과창까지 붙여 올린 배정 요청을 승낙합니다. 승낙 = 서식 우측 <b>승낙란</b> 날인에 해당합니다.'}</p>
      </div>
    </div>
    ${group('내 차례', wait, true)}
    ${group('진행 중', prog, false)}
    ${group('완료', done, false)}`;

  el.querySelector('#ap-reload').addEventListener('click', refresh);
  el.querySelectorAll('[data-app]').forEach((b) => b.addEventListener('click', () =>
    openAppDetail(Number(b.dataset.app), { onChanged: refresh })));
}

function group(title, list, highlight) {
  return `<div class="card" style="margin-top:12px">
    <div class="card__head"><h3>${title}</h3><span class="dim" style="font-size:11px">${list.length}건</span></div>
    <div class="card__body tight">
      ${list.length ? list.map((a) => row(a, highlight)).join('')
        : `<div class="empty" style="padding:18px">${highlight ? '처리할 신청서가 없습니다.' : '없음'}</div>`}
    </div></div>`;
}

function row(a, highlight) {
  return `<button class="ap-row${highlight ? ' ap-row--hot' : ''}" data-app="${a.application_id}">
    <span class="ap-row__no">#${a.application_id}</span>
    <span class="ap-row__main">
      <b>${esc(a.vessel_name || '(선박명 없음)')}</b>
      <small>${a.berth_code ? `${esc(a.berth_code)}선석` : '선석 미지정'}
        · ${period(a.use_from, a.use_to)}
        ${a.org_name ? `· ${esc(a.org_name)}` : ''}</small>
    </span>
    <span class="ap-row__when">${dt(a.submitted_at || a.created_at)}</span>
    <span class="badge badge--${STATUS_BADGE[a.status] || 'neutral'}">${esc(a.status)}</span>
  </button>`;
}

function card(t, d) {
  return `<div class="card"><div class="card__head"><h3>${t}</h3></div>
    <div class="card__body"><p class="dim" style="font-size:12.5px;line-height:1.6;margin:0">${d}</p></div></div>`;
}

function refresh() { window.IPBOSS?.renderPanel?.(false); window.IPBOSS?.refreshInbox?.(); }
