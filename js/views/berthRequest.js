// ============================================================================
// IP-BOSS · 화면 A — 선석사용 신청 (실서식 · 실계정 · 실DB)
// ----------------------------------------------------------------------------
// 법정 서식(별지 제6호서식)을 그대로 옮긴 신청 화면이다.
//   로그인 → [신청서 작성] → 별지 제6호서식 모달 → 제출 → 결재 진행 조회
//
// 발표 시연용 데모 화면(슬라이드 인쇄값 고정)은 ?demo=1 로만 뜬다.
//   → js/views/berthRequestDemo.js (슬라이드와 맞춘 값이라 변경 금지)
// ============================================================================

import * as auth from '../services/auth.js';
import { openAuthModal } from '../ui/authModal.js';
import { openAppForm } from '../ui/appForm.js';
import { openAppDetail, STATUS_BADGE, esc, period } from '../ui/appDetail.js';
import * as demo from './berthRequestDemo.js';

export const meta = {
  id: 'berthRequest', title: '선석사용 신청', sub: 'Berth Application · 신청→검토→갑문배정→승낙',
  icon: 'calendar', wide: true, static: true,
};

export const DEMO_ENABLED = new URLSearchParams(location.search).has('demo');

export async function load() {
  if (DEMO_ENABLED) return demo.load();
  if (!auth.AUTH_AVAILABLE || !auth.signedIn()) return { apps: null };
  try {
    return { apps: await auth.call('/applications') };
  } catch (e) {
    return { apps: null, error: e.message };
  }
}

export function render(el, data) {
  if (DEMO_ENABLED) return demo.render(el, data);

  if (!auth.AUTH_AVAILABLE) {
    el.innerHTML = notice('라이브 백엔드 미연결',
      '신청·결재는 실제 데이터베이스에 기록되므로 라이브 백엔드가 필요합니다.<br>배포 주소로 접속하세요.');
    return;
  }
  if (!auth.signedIn()) {
    el.innerHTML = `${notice('로그인이 필요합니다',
      '선석사용 신청서는 계정에 귀속되어 저장됩니다.<br>신청자로 가입하면 바로 신청할 수 있습니다.')}
      <div style="padding:0 13px 13px"><button class="btn btn--primary" id="br-login" style="width:100%">
        로그인 / 회원가입</button></div>`;
    el.querySelector('#br-login').addEventListener('click', () => openAuthModal({ onDone: () => refresh() }));
    return;
  }

  const u = auth.currentUser();
  const apps = data?.apps;
  const mine = u.role === '신청자';

  el.innerHTML = `
    <div class="card">
      <div class="card__head">
        <h3>선석사용신청서</h3>
        <span class="dim" style="font-size:11px">항만공사법 시행규칙 [별지 제6호서식]</span>
        <span class="badge badge--soft" style="margin-left:auto">${esc(u.display_name)} · ${esc(u.role)}</span>
      </div>
      <div class="card__body">
        <p class="dim" style="font-size:12px;margin:0 0 10px;line-height:1.55">
          종이 서식과 같은 항목을 그대로 입력합니다. 제출하면 <b>중간관리자</b>가 서류를 검토하고,
          승인 시 <b>대·소갑문 통과창</b>을 붙여 <b>최종관리자</b>에게 승낙을 요청합니다.</p>
        <button class="btn btn--primary" id="br-new" style="width:100%">신청서 작성</button>
        <p class="req-help" style="text-align:center">공문·선박국적증서를 함께 첨부할 수 있고,
          다 못 쓰면 <b>임시저장</b> 후 이어서 작성할 수 있습니다.</p>
      </div>
    </div>

    <div class="card" style="margin-top:12px">
      <div class="card__head"><h3>${mine ? '내 신청 현황' : '접수된 신청'}</h3>
        <span class="dim" style="font-size:11px">${apps ? `${apps.length}건` : ''}</span>
        <button class="btn btn--sm btn--ghost" id="br-reload" style="margin-left:auto">새로고침</button></div>
      <div class="card__body tight">
        ${data?.error ? `<div class="empty">목록을 불러오지 못했습니다.<br><span class="dim">${esc(data.error)}</span></div>`
          : !apps?.length ? `<div class="empty">${mine ? '아직 제출한 신청서가 없습니다.' : '접수된 신청서가 없습니다.'}</div>`
          : apps.map(row).join('')}
      </div>
    </div>`;

  el.querySelector('#br-new').addEventListener('click', () => openAppForm({ onSubmitted: () => refresh() }));
  el.querySelector('#br-reload').addEventListener('click', refresh);
  el.querySelectorAll('[data-app]').forEach((b) =>
    b.addEventListener('click', () => openAppDetail(Number(b.dataset.app), { onChanged: refresh })));
}

// 내 손이 필요한 상태 — 작성 중이거나 보완 요구를 받은 건.
const MY_TURN = ['작성', '보완요구'];

function row(a) {
  const mine = MY_TURN.includes(a.status);
  return `<button class="ap-row${mine ? ' ap-row--hot' : ''}" data-app="${a.application_id}">
    <span class="ap-row__no">#${a.application_id}</span>
    <span class="ap-row__main">
      <b>${esc(a.vessel_name || '(선박명 없음)')}</b>
      <small>${a.berth_code ? `${esc(a.berth_code)}선석` : '선석 미지정'} · ${period(a.use_from, a.use_to)}
        ${mine ? `· <b style="color:var(--warn-600)">${a.status === '작성' ? '작성 중 — 아직 제출되지 않음' : '보완 후 재제출 필요'}</b>` : ''}</small>
    </span>
    <span class="badge badge--${STATUS_BADGE[a.status] || 'neutral'}">${esc(a.status)}</span>
  </button>`;
}

// ── helpers ─────────────────────────────────────────────────────────────────
/** 목록을 다시 읽어 패널을 통째로 그린다(load()→render() 경로를 그대로 탄다). */
function refresh() { window.IPBOSS?.renderPanel?.(false); }
function notice(t, d) {
  return `<div class="card"><div class="card__head"><h3>${t}</h3></div>
    <div class="card__body"><p class="dim" style="font-size:12.5px;line-height:1.6;margin:0">${d}</p></div></div>`;
}
