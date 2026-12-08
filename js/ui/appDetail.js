// ============================================================================
// IP-BOSS · 신청서 상세 · 결재 모달 (신청 화면 / 결재함 / 갑문 현황판 공용)
// ----------------------------------------------------------------------------
// 종이 서식 한 장에 '신청'과 '승낙'이 같이 있다는 점을 그대로 옮긴 화면이다.
// 같은 모달이 역할·상태에 따라 다른 얼굴을 한다:
//
//   신청자            → 읽기 전용 (내 신청서만)
//   중간관리자 · 제출      → 서류 검토 [반려] [승인]
//   중간관리자 · 중간승인   → 갑문 배정: 등급 판정 + 실측 만조 통과창 선택 → 최종관리자에게 요청
//   최종관리자 · 갑문배정요청 → 요청된 통과창 확인 후 [반려] [승낙]
//
// ⚠ 여기 버튼을 감추는 것은 '편의'일 뿐 보안이 아니다. 실제 권한 검사는 서버
//   (workflow.ts requireRole)가 한다. 화면만 고쳐서는 아무것도 승인할 수 없다.
// ============================================================================

import { openModal } from './modal.js';
import * as auth from '../services/auth.js';
import { PURPOSES, EXEMPTS, codeLabel } from './appForm.js';
import { openFile, fmtBytes } from '../services/files.js';

// 결재 '결정'의 색. 변경요청·취소를 승인과 같은 초록으로 칠하면 이력이 전부
// 통과한 것처럼 보인다 — 반려만 빨강이던 것을 갈랐다.
const DECISION_TONE = {
  '승인': 'ok', '제출': 'info', '변경요청': 'warn', '반려': 'danger', '취소': 'neutral',
};

export const STATUS_BADGE = {
  '작성': 'neutral', '제출': 'info', '보완요구': 'warn', '중간승인': 'info',
  '갑문배정요청': 'warn', '최종승인': 'ok', '반려': 'danger', '취소': 'neutral',
};

// ── 표기 헬퍼 (신청 화면·결재함·현황판이 같은 표기를 쓰도록 여기서 내보낸다) ──
export function esc(s) {
  return String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}
export function dt(iso) {
  if (!iso) return '–';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '–';
  const p = (n) => String(n).padStart(2, '0');
  return `${p(d.getMonth() + 1)}/${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}
export const hhmm = (iso) => (iso ? dt(iso).slice(6) : '–');
export function period(a, b) { return !a && !b ? '기간 미지정' : `${dt(a)} ~ ${dt(b)}`; }

/**
 * 신청서 상세/결재 모달.
 * @param {number} id 신청서 번호
 * @param {{onChanged?:()=>void}} opt 상태가 바뀌면 호출(목록 갱신용)
 */
export async function openAppDetail(id, { onChanged } = {}) {
  // ⚠ onClose 를 넘기지 않으면 ESC·배경 클릭으로 닫았을 때 목록이 옛 상태로 남는다
  //   (결재해 놓고 창을 ESC 로 닫으면 결재함이 그대로였다).
  let changed = false;
  const m = openModal({ wide: true, onClose: () => { if (changed) onChanged?.(); } });
  const close = () => m.close();          // modal 의 onClose 가 onChanged 를 부른다

  m.box.innerHTML = `<div class="row" style="justify-content:center;padding:40px"><span class="spinner"></span></div>`;

  let d;
  async function reload() {
    try { d = await auth.call(`/applications/${id}`); }
    catch (e) { m.box.innerHTML = fail(e.message); wireClose(); return false; }
    return true;
  }
  if (!await reload()) return m;
  draw();
  return m;

  // ── 렌더 ──────────────────────────────────────────────────────────────────
  function draw() {
    const a = d.application;
    const role = auth.role();
    m.box.innerHTML = `
      <div class="role-modal__head">
        <h3>신청서 #${a.application_id}</h3>
        <span>${esc(a.category)} · ${esc(a.vessel_name || '')}</span>
        <span class="badge badge--${STATUS_BADGE[a.status] || 'neutral'}" style="margin-left:auto">${esc(a.status)}</span>
      </div>
      <div class="fm-scroll">
        ${formBlocks(a)}
        ${fileBlock(d.files)}
        ${settleBlock(a)}
        ${approvalBlock(d.approvals)}
        ${lockBlock(d.lockAssignments)}
        <div id="ad-action"></div>
      </div>
      <div class="role-pw__err" id="ad-err"></div>
      <div class="row gap-8"><button class="btn btn--sm grow" id="ad-close">닫기</button></div>`;
    wireClose();
    m.box.querySelectorAll('[data-file]').forEach((b) => b.addEventListener('click', async () => {
      err('');
      try { await openFile(a.application_id, Number(b.dataset.file)); }
      catch (e) { err(e.message); }
    }));
    renderAction(a, role);
  }

  function wireClose() { m.box.querySelector('#ad-close')?.addEventListener('click', close); }
  function fail(msg) {
    return `<div class="empty">${esc(msg)}</div>
      <div class="row gap-8"><button class="btn btn--sm grow" id="ad-close">닫기</button></div>`;
  }
  // ⚠ 함수 선언이어야 한다. const 로 두면 위쪽 return 뒤에 놓여 초기화가 실행되지 않아
  //   나중에 붙은 클릭 핸들러가 TDZ 오류로 죽는다(실제로 겪음).
  function err(t) { const e = m.box.querySelector('#ad-err'); if (e) e.textContent = t || ''; }
  function lock(on) {
    m.box.querySelectorAll('#ad-action button, #ad-action input, #ad-action textarea')
      .forEach((x) => { x.disabled = on; });
  }

  // ── 역할·상태별 행동 영역 ─────────────────────────────────────────────────
  // 여러 칸이 동시에 뜰 수 있다(예: 본인이 낸 건을 보는 관리자 = 취소만 가능).
  // 그래서 이른 return 대신 칸을 나눠 각자 채운다.
  function renderAction(a, role) {
    const host = m.box.querySelector('#ad-action');
    if (!host) return;
    const me = auth.currentUser();
    const mine = !!me && a.applicant_user_id === me.user_id;
    const isManager = role === '중간관리자' || role === '최종관리자';

    host.innerHTML = '<div id="ad-owner"></div><div id="ad-approve"></div>'
      + '<div id="ad-mcancel"></div><div id="ad-hint"></div>';
    const owner = host.querySelector('#ad-owner');
    const approve = host.querySelector('#ad-approve');
    const mcancel = host.querySelector('#ad-mcancel');
    const hint = host.querySelector('#ad-hint');

    if (mine && ['작성', '보완요구', '제출'].includes(a.status)) ownerUI(owner, a);

    // ⚠ 본인 신청서는 본인이 결재할 수 없다(서버도 403 으로 막는다) — 버튼도 내지 않는다.
    if (isManager && !mine) {
      if (a.status === '제출') reviewUI(approve);
      else if (a.status === '중간승인') lockRequestUI(approve, a);
      else if (role === '최종관리자' && a.status === '갑문배정요청') decideUI(approve);
    }
    // 결재가 시작된 건은 담당자만 무를 수 있다.
    if (isManager && ['중간승인', '갑문배정요청', '최종승인'].includes(a.status)) managerCancelUI(mcancel, a);

    if (!owner.innerHTML && !approve.innerHTML && !mcancel.innerHTML) {
      const next = { '제출': '중간관리자의 서류 검토', '보완요구': '신청자의 보완·재제출',
        '중간승인': '중간관리자의 갑문 배정 요청', '갑문배정요청': '최종관리자의 승낙' }[a.status];
      hint.innerHTML = next
        ? `<div class="fm-sec"><div class="approve-hint">다음 단계: <b>${next}</b> 대기 중입니다.</div></div>`
        : '';
    }
  }

  // 0) 신청자 본인 — 수정 · 재제출 · 취소
  function ownerUI(host, a) {
    const editable = a.status === '작성' || a.status === '보완요구';
    const why = a.status === '보완요구'
      ? (d.approvals || []).slice().reverse().find((x) => x.decision === '변경요청')?.comment
      : null;
    host.innerHTML = `
      <div class="fm-sec"><div class="fm-sec__t">내 신청서 <span class="fm-sec__n">신청자</span></div>
        ${why ? `<div class="val-line val-line--warn" style="margin-bottom:10px">
          <span class="val-mark">⚠</span>보완 요구: ${esc(why)}</div>` : ''}
        <div class="row gap-8">
          ${editable ? '<button class="btn btn--sm grow" data-own="edit">수정하기</button>' : ''}
          ${editable ? '<button class="btn btn--sm btn--primary grow" data-own="submit">제출</button>' : ''}
          <button class="btn btn--sm btn--danger" data-own="cancel"
            style="flex:${editable ? '0 0 84px' : '1'}">신청 취소</button>
        </div>
        ${a.status === '제출'
          ? '<p class="req-help">검토가 시작되기 전까지는 취소할 수 있습니다. 내용을 고치려면 취소 후 다시 신청하세요.</p>'
          : ''}
      </div>`;

    host.querySelector('[data-own="edit"]')?.addEventListener('click', async () => {
      const { openAppForm } = await import('./appForm.js');
      m.close();
      openAppForm({ app: a, files: d.files || [], onSaved: () => onChanged?.() });
    });
    host.querySelector('[data-own="submit"]')?.addEventListener('click', async () => {
      err(''); lock(true);
      try {
        await auth.call(`/applications/${id}/submit`, { method: 'POST', body: {} });
        changed = true;
        window.IPBOSS?.toast?.('제출 완료', `신청서 #${id} 를 제출했습니다.`, 'ok');
        if (await reload()) draw();
      } catch (e) { lock(false); err(e.message); }
    });
    host.querySelector('[data-own="cancel"]')?.addEventListener('click', async () => {
      const { confirmModal } = await import('./modal.js');
      if (!await confirmModal('신청 취소',
        `신청서 #${id} 를 취소합니다. 되돌릴 수 없고, 다시 내려면 새로 작성해야 합니다.`, '취소하기')) return;
      err(''); lock(true);
      try {
        await auth.call(`/applications/${id}/cancel`, { method: 'POST', body: {} });
        changed = true;
        window.IPBOSS?.toast?.('신청 취소', `신청서 #${id} 가 취소되었습니다.`, 'warn');
        if (await reload()) draw();
      } catch (e) { lock(false); err(e.message); }
    });
  }

  // 4) 관리자 취소 — 결재가 진행된 건을 무른다(사유 필수)
  function managerCancelUI(host, a) {
    host.innerHTML = `
      <div class="fm-sec"><div class="fm-sec__t">배정 취소 <span class="fm-sec__n">담당자</span></div>
        <div class="req-field"><label>취소 사유 <span class="req-req">*</span></label>
          <input id="ad-cancel-why" class="req-input" placeholder="선박 입항 취소 · 기상 악화 등"/></div>
        <button class="btn btn--sm btn--danger" data-mcancel style="width:100%">신청 취소</button>
        <p class="req-help">${a.status === '최종승인'
          ? '이미 승낙된 건입니다. 취소하면 갑문 배정이 해제되고 이해관계자 전원에게 알림이 갑니다.'
          : '취소하면 딸린 갑문 배정 요청도 함께 해제됩니다.'}</p>
      </div>`;
    host.querySelector('[data-mcancel]').addEventListener('click', async () => {
      const why = host.querySelector('#ad-cancel-why').value.trim();
      if (!why) return err('취소 사유를 적어 주세요.');
      const { confirmModal } = await import('./modal.js');
      if (!await confirmModal('신청 취소', `신청서 #${id} 를 취소합니다. 되돌릴 수 없습니다.`, '취소하기')) return;
      err(''); lock(true);
      try {
        await auth.call(`/applications/${id}/cancel`, { method: 'POST', body: { comment: why } });
        changed = true;
        window.IPBOSS?.toast?.('신청 취소', `신청서 #${id} 가 취소되었습니다.`, 'warn');
        if (await reload()) draw();
      } catch (e) { lock(false); err(e.message); }
    });
  }

  // 1) 중간관리자 서류 검토
  function reviewUI(host) {
    host.innerHTML = `
      <div class="fm-sec"><div class="fm-sec__t">서류 검토 <span class="fm-sec__n">중간관리자</span></div>
        <div class="req-field"><label>의견 <span class="dim">(결재 이력에 남습니다)</span></label>
          <textarea id="ad-comment" class="req-input" rows="2" placeholder="국적증서 확인 / 사용조건 동의 확인"></textarea></div>
        <div class="row gap-8">
          <button class="btn btn--sm btn--danger" data-rev="반려" style="flex:0 0 82px">반려</button>
          <button class="btn btn--sm grow" data-rev="변경요청">보완 요구</button>
          <button class="btn btn--sm btn--primary grow" data-rev="승인">승인</button>
        </div>
        <p class="req-help"><b>반려</b>는 여기서 끝납니다. 고쳐서 다시 받을 거면
          <b>보완 요구</b>를 쓰세요 — 신청자가 수정해 재제출할 수 있습니다(사유 필수).</p>
      </div>`;
    host.querySelectorAll('[data-rev]').forEach((b) => b.addEventListener('click', async () => {
      const decision = b.dataset.rev;
      const note = m.box.querySelector('#ad-comment').value.trim();
      if (decision === '변경요청' && !note) {
        return err('보완 요구에는 무엇을 고쳐야 하는지 적어야 합니다.');
      }
      err(''); lock(true);
      try {
        await auth.call(`/applications/${id}/review`, { method: 'POST',
          body: { decision, comment: note || null } });
        changed = true;
        window.IPBOSS?.toast?.(
          decision === '변경요청' ? '보완 요구' : `서류 ${decision}`,
          decision === '변경요청'
            ? `신청서 #${id} · 신청자에게 보완을 요구했습니다.`
            : `신청서 #${id} · ${decision} 처리되었습니다.`,
          decision === '승인' ? 'ok' : 'warn');
        if (await reload()) draw();
      } catch (e) { lock(false); err(e.message); }
    }));
  }

  // 2) 중간관리자 → 최종관리자 갑문 배정 요청
  async function lockRequestUI(host, a) {
    host.innerHTML = `<div class="fm-sec"><div class="fm-sec__t">갑문 배정 <span class="fm-sec__n">중간관리자 → 최종관리자</span></div>
      <div class="row" style="justify-content:center;padding:18px"><span class="spinner"></span></div></div>`;
    let cand;
    try { cand = await auth.call(`/applications/${id}/lock-candidates`); }
    catch (e) { host.innerHTML = `<div class="fm-sec"><div class="approve-hint">갑문 후보를 불러오지 못했습니다 — ${esc(e.message)}</div></div>`; return; }

    const auto = cand.chamber;
    // ⚠ 판정불가(제원 없음)일 때 소갑문을 미리 골라 두면, 아무도 판단하지 않은 등급이
    //   '수동 선택'으로 DB에 남는다. 비워 두고 결재자가 직접 고르게 한다.
    let chamber = auto;
    let pick = 0;

    const paint = () => {
      const w = cand.windows || [];
      host.innerHTML = `
        <div class="fm-sec"><div class="fm-sec__t">갑문 배정 <span class="fm-sec__n">중간관리자 → 최종관리자</span></div>

          <div class="req-field"><label>갑문 등급</label>
            <div class="seg" style="width:100%">
              <button class="grow ${chamber === '대갑문' ? 'is-active' : ''}" data-ch="대갑문">대갑문</button>
              <button class="grow ${chamber === '소갑문' ? 'is-active' : ''}" data-ch="소갑문">소갑문</button>
            </div>
            <p class="req-help">${auto
              ? `자동 판정: <b>${esc(auto)}</b> (근거 ${esc(cand.basis)})${cand.note ? ` · ${esc(cand.note)}` : ''}`
              : '제원이 없어 자동 판정을 못 했습니다 — 직접 선택하세요.'}
              ${chamber !== auto && auto ? ' <b style="color:var(--warn-600)">· 수동 변경됨</b>' : ''}</p>
          </div>

          <div class="req-field"><label>통과창 <span class="dim">실측 만조 ±3시간</span></label>
            ${w.length ? `<div class="lk-picks">${w.map((x, i) => `
              <button class="lk-pick ${i === pick ? 'is-active' : ''}" data-w="${i}">
                <span class="lk-pick__d">${dt(x.highTideAt)}</span>
                <span class="lk-pick__w">${hhmm(x.windowFrom)} ~ ${hhmm(x.windowTo)}</span>
                <span class="lk-pick__c">고조 ${x.highTideCm}cm</span>
                <span class="badge badge--${x.assignedCount ? 'warn' : 'neutral'}">기배정 ${x.assignedCount}</span>
              </button>`).join('')}</div>`
              : `<div class="approve-hint">이 사용기간과 겹치는 <b>실측 만조 자료가 없습니다</b>.<br>
                   조석표는 최근 3일 전 ~ 30일 뒤까지만 수집됩니다. 사용기간을 확인하세요.</div>`}
          </div>

          <div class="req-field"><label>요청 메모</label>
            <input id="ad-lk-memo" class="req-input" placeholder="갑문 사정 · 우선순위 등"/></div>
          <button class="btn btn--primary" id="ad-lk-go" style="width:100%"
            ${w.length && chamber ? '' : 'disabled'}>최종관리자에게 배정 요청</button>
          ${!chamber ? '<p class="req-help" style="color:var(--danger-600)">'
            + '선박 제원이 없어 등급을 판정하지 못했습니다 — 대/소갑문을 직접 고르세요.</p>' : ''}
        </div>`;

      host.querySelectorAll('[data-ch]').forEach((b) => b.addEventListener('click', () => { chamber = b.dataset.ch; paint(); }));
      host.querySelectorAll('[data-w]').forEach((b) => b.addEventListener('click', () => { pick = Number(b.dataset.w); paint(); }));
      host.querySelector('#ad-lk-go')?.addEventListener('click', async () => {
        const x = (cand.windows || [])[pick];
        if (!x) return;
        err(''); lock(true);
        try {
          await auth.call(`/applications/${id}/lock-request`, { method: 'POST', body: {
            chamber,
            chamberBasis: chamber === auto ? cand.basis : '수동',
            windowFrom: x.windowFrom, windowTo: x.windowTo,
            highTideAt: x.highTideAt, highTideCm: x.highTideCm,
            comment: host.querySelector('#ad-lk-memo')?.value.trim() || null,
          } });
          changed = true;
          window.IPBOSS?.toast?.('갑문 배정 요청',
            `${chamber} · ${dt(x.windowFrom)}~${hhmm(x.windowTo)} 통과창으로 최종관리자에게 요청했습니다.`, 'ok');
          if (await reload()) draw();
        } catch (e) { lock(false); err(e.message); }
      });
    };
    paint();
    void a;
  }

  // 3) 최종관리자 승낙
  function decideUI(host) {
    // 요청 중인 배정 = 가장 최근의 '요청' 건 (서버가 requested_at desc 로 준다)
    const la = (d.lockAssignments || []).find((x) => x.status === '요청') || (d.lockAssignments || [])[0];
    if (!la) { host.innerHTML = `<div class="fm-sec"><div class="approve-hint">배정 요청을 찾을 수 없습니다.</div></div>`; return; }
    host.innerHTML = `
      <div class="fm-sec"><div class="fm-sec__t">갑문 승낙 <span class="fm-sec__n">최종관리자</span></div>
        <div class="lk-summary">
          <span class="lk-summary__ch lk-summary__ch--${la.chamber === '대갑문' ? 'big' : 'small'}">${esc(la.chamber)}</span>
          <div class="grow">
            <b>${dt(la.window_from)} ~ ${hhmm(la.window_to)}</b>
            <small>고조 ${la.high_tide_at ? `${dt(la.high_tide_at)} · ${la.high_tide_cm}cm` : '–'} · 판정근거 ${esc(la.chamber_basis)}</small>
          </div>
        </div>
        <div class="req-field" style="margin-top:10px"><label>의견</label>
          <textarea id="ad-comment" class="req-input" rows="2" placeholder="승낙 사유 · 조건(결재 이력에 남습니다)"></textarea></div>

        <details class="fm-fold" style="margin:4px 0 12px">
          <summary class="fm-sec__t" style="margin:0">승낙란 · 사용료
            <span class="fm-sec__n">서식 우측 하단 — 승낙과 같은 도장에 담긴다</span></summary>
          <div style="padding-top:10px">
            <div class="req-grid2">
              <div class="req-field"><label>승낙 문서번호</label>
                <input id="ad-docno" class="req-input" placeholder="항만운영실-0000"/></div>
              <div class="req-field"><label>사용료 (원)</label>
                <input id="ad-fee" class="req-input" inputmode="decimal" placeholder="1,250,000"/></div>
            </div>
            <div class="req-field"><label>산출명세</label>
              <input id="ad-feebasis" class="req-input" placeholder="접안료 10시간 × 요율"/></div>
            <div class="req-grid2">
              <div class="req-field"><label>징수의뢰일</label>
                <input id="ad-bill" type="date" class="req-input"/></div>
              <div class="req-field"><label>납부기일</label>
                <input id="ad-due" type="date" class="req-input"/></div>
            </div>
            <label class="fm-check"><input type="checkbox" id="ad-partial"/> 일부 면제 적용</label>
            <p class="req-help">비워 두면 승낙만 기록되고 사용료는 나중에 채울 수 있습니다.</p>
          </div>
        </details>

        <div class="row gap-8">
          <button class="btn btn--sm btn--danger grow" data-dec="반려">반려</button>
          <button class="btn btn--sm btn--primary grow" data-dec="승인">승낙</button>
        </div>
        <p class="req-help">반려하면 신청서는 <b>중간승인</b> 단계로 되돌아갑니다(다른 통과창으로 다시 요청할 수 있습니다).</p>
      </div>`;
    host.querySelectorAll('[data-dec]').forEach((b) => b.addEventListener('click', async () => {
      const decision = b.dataset.dec;
      err(''); lock(true);
      try {
        const g = (sel) => host.querySelector(sel)?.value?.trim() || null;
        // ⚠ 숫자로 안 읽히는 값을 조용히 null 로 넘기면, 최종승인 뒤에는 사용료를
        //   고칠 경로가 없어 '적었는데 비어 있는' 상태로 굳는다. 되묻는다.
        const rawFee = g('#ad-fee');
        const feeText = String(rawFee ?? '').replace(/[,\s]/g, '');
        if (rawFee && !/^\d+(\.\d+)?$/.test(feeText)) {
          lock(false);
          return err(`사용료는 숫자로 적어 주세요 — 입력값 "${rawFee}"`);
        }
        const feeAmount = rawFee ? Number(feeText) : null;
        await auth.call(`/lock-assignments/${la.lock_assignment_id}/decide`, { method: 'POST',
          body: {
            decision,
            comment: m.box.querySelector('#ad-comment').value.trim() || null,
            settlement: decision === '승인' ? {
              approval_doc_no: g('#ad-docno'),
              fee_amount: feeAmount,
              fee_basis: g('#ad-feebasis'),
              bill_requested_on: g('#ad-bill'),
              due_on: g('#ad-due'),
              partial_exempt: host.querySelector('#ad-partial')?.checked || null,
            } : undefined,
          } });
        changed = true;
        window.IPBOSS?.toast?.(decision === '승인' ? '사용 승낙' : '갑문 배정 반려',
          decision === '승인' ? `신청서 #${id} · ${la.chamber} 통과창으로 승낙되었습니다.`
                              : `신청서 #${id} · 중간승인 단계로 되돌렸습니다.`,
          decision === '승인' ? 'ok' : 'warn');
        if (await reload()) draw();
      } catch (e) { lock(false); err(e.message); }
    }));
  }
}

// ── 서식 요약 블록 ──────────────────────────────────────────────────────────
function kv(k, v) {
  return `<div class="fm-kv"><span>${k}</span><b>${v == null || v === '' ? '–' : esc(v)}</b></div>`;
}
function formBlocks(a) {
  const cargo = (list, cols) => (Array.isArray(list) && list.length)
    ? list.map((c) => cols.map(([k, l]) => (c[k] != null ? `${l} ${c[k]}` : '')).filter(Boolean).join(' · ')).join(' / ')
    : null;
  return `
    <div class="fm-sec"><div class="fm-sec__t">선박</div><div class="fm-kvs">
      ${kv('선박명', a.vessel_name)}
      ${kv(a.call_sign_is_ship_no ? '선박번호' : '호출부호', a.call_sign)}
      ${kv('총톤수', a.gross_tonnage != null ? `${a.gross_tonnage} T` : null)}
      ${kv('DWT', a.dwt != null ? `${a.dwt} t` : null)}
      ${kv('총길이', a.loa_m != null ? `${a.loa_m} m` : null)}
      ${kv('너비', a.beam_m != null ? `${a.beam_m} m` : null)}
      ${kv('예상흘수', a.draft_m != null ? `${a.draft_m} m` : null)}
      ${kv('항차', a.voyage_key)}
    </div></div>
    <div class="fm-sec"><div class="fm-sec__t">항만시설 · 사용기간</div><div class="fm-kvs">
      ${kv('선석', a.berth_code ? `${a.berth_code}선석` : null)}
      ${kv('사용목적', codeLabel(PURPOSES, a.purpose_code))}
      ${kv('사용구분', ['', '최초', '연장', '변경', '취소'][a.use_type] || null)}
      ${kv('작업구분', ['', '입항', '이선'][a.work_type] || null)}
      ${kv('시설코드', a.facility_code)}${kv('허가번호', a.permit_no)}
      ${kv('면적', a.area_sqm != null ? `${a.area_sqm} ㎡` : null)}${kv('위치', a.location)}
    </div>
    <div class="fm-kv" style="margin-top:6px"><span>사용명세</span><b>${esc(a.usage_detail || a.purpose_etc || '–')}</b></div>
    <div class="fm-kv"><span>사용기간</span><b>${period(a.use_from, a.use_to)}</b></div>
    ${cargo(a.unload_cargo, [['type', ''], ['tons', 't']]) ? `<div class="fm-kv"><span>내릴 화물</span><b>${esc(cargo(a.unload_cargo, [['type', ''], ['tons', 't']]))}</b></div>` : ''}
    ${cargo(a.load_cargo, [['type', ''], ['tons', 't']]) ? `<div class="fm-kv"><span>싣는 화물</span><b>${esc(cargo(a.load_cargo, [['type', ''], ['tons', 't']]))}</b></div>` : ''}
    </div>
    <div class="fm-sec"><div class="fm-sec__t">신청인</div><div class="fm-kvs">
      ${kv('업체', a.org_name)}${kv('업체코드', a.org_code)}
      ${kv('성명', a.applicant_name)}${kv('전화', a.phone)}
      ${kv('문서번호', a.doc_no)}${kv('면제사유', codeLabel(EXEMPTS, a.exempt_code))}
    </div>
    ${a.address ? `<div class="fm-kv" style="margin-top:6px"><span>주소</span><b>${esc(a.address)}</b></div>` : ''}
    ${a.remark ? `<div class="fm-kv"><span>비고</span><b>${esc(a.remark)}</b></div>` : ''}
    </div>
    ${a.conditions?.length ? `<div class="fm-sec"><div class="fm-sec__t">사용조건 <span class="fm-sec__n">신청인 동의</span></div>
      ${a.conditions.map((c) => `<div class="val-line val-line--ok"><span class="val-mark">✓</span>${esc(c)}</div>`).join('')}</div>` : ''}`;
}

function fileBlock(list) {
  return `<div class="fm-sec"><div class="fm-sec__t">첨부 서류
      <span class="fm-sec__n">${list?.length ? `${list.length}건` : ''}</span></div>
    ${list?.length ? `<div class="fl-list">${list.map((f) => `
      <div class="fl-row">
        <span class="fl-kind">${esc(f.kind || '기타')}</span>
        <span class="fl-name">${esc(f.file_name)}</span>
        <span class="fl-size">${fmtBytes(f.size_bytes)}</span>
        <button type="button" class="fl-btn" data-file="${f.file_id}">보기</button>
      </div>`).join('')}</div>`
      : `<div class="val-line val-line--warn"><span class="val-mark">⚠</span>
           첨부된 서류가 없습니다 — 공문·선박국적증서 없이 결재하는 셈입니다.</div>`}
  </div>`;
}

/** 승낙란 — 값이 하나라도 채워진 뒤에만 보인다(빈 칸만 나열하지 않는다). */
function settleBlock(a) {
  const has = ['approval_doc_no', 'fee_amount', 'fee_basis', 'bill_requested_on', 'due_on', 'partial_exempt']
    .some((k) => a[k] != null && a[k] !== '');
  if (!has) return '';
  const won = (n) => (n == null ? null : `${Number(n).toLocaleString('ko-KR')} 원`);
  return `<div class="fm-sec"><div class="fm-sec__t">승낙란 · 사용료</div><div class="fm-kvs">
    ${kv('승낙 문서번호', a.approval_doc_no)}${kv('사용료', won(a.fee_amount))}
    ${kv('징수의뢰일', a.bill_requested_on)}${kv('납부기일', a.due_on)}
    ${kv('일부 면제', a.partial_exempt == null ? null : (a.partial_exempt ? '유' : '무'))}
    ${kv('승낙 일시', a.approved_at ? dt(a.approved_at) : null)}
  </div>${a.fee_basis ? `<div class="fm-kv" style="margin-top:6px"><span>산출명세</span><b>${esc(a.fee_basis)}</b></div>` : ''}
  </div>`;
}

function approvalBlock(list) {
  return `<div class="fm-sec"><div class="fm-sec__t">결재 이력</div>
    ${list?.length ? list.map((p) => `<div class="ap-log">
        <span class="ap-log__step">${esc(p.step)}</span>
        <span class="badge badge--${DECISION_TONE[p.decision] || 'ok'}">${esc(p.decision)}</span>
        <span class="ap-log__t">${dt(p.decided_at)}</span>
        ${p.comment ? `<span class="ap-log__c">${esc(p.comment)}</span>` : ''}
      </div>`).join('') : '<div class="dim" style="font-size:12px">이력 없음</div>'}
  </div>`;
}

function lockBlock(list) {
  if (!list?.length) return '';
  return `<div class="fm-sec"><div class="fm-sec__t">갑문 배정</div>
    ${list.map((l) => `<div class="lk-summary">
      <span class="lk-summary__ch lk-summary__ch--${l.chamber === '대갑문' ? 'big' : 'small'}">${esc(l.chamber)}</span>
      <div class="grow"><b>${dt(l.window_from)} ~ ${hhmm(l.window_to)}</b>
        <small>고조 ${l.high_tide_at ? `${dt(l.high_tide_at)} · ${l.high_tide_cm}cm` : '–'} · 근거 ${esc(l.chamber_basis)}</small></div>
      <span class="badge badge--${l.status === '승인' ? 'ok' : l.status === '반려' ? 'danger' : 'warn'}">${esc(l.status)}</span>
    </div>${l.decide_comment ? `<div class="ap-log__c" style="padding:2px 0 8px">${esc(l.decide_comment)}</div>` : ''}`).join('')}
  </div>`;
}
