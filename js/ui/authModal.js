// ============================================================================
// IP-BOSS · 로그인 / 회원가입 모달
// ----------------------------------------------------------------------------
// 첫 화면에서 뜬다. 로그인하지 않아도 지도·현황은 볼 수 있고(둘러보기),
// 신청·결재만 로그인을 요구한다.
//
// 역할은 화면에서 고르는 값이 아니라 **계정에 붙는 값**이다. 관리자 가입은
// 가입코드를 요구하고, 그 검증은 서버(workflow.ts)가 한다 — 여기 UI 는 안내만 한다.
// ============================================================================

import { openModal } from './modal.js';
import * as auth from '../services/auth.js';

const ROLES = [
  { r: '신청자', d: '선석 사용 신청서 작성·제출' },
  { r: '중간관리자', d: '신청서 검토·승인 · 갑문 배정 요청', code: true },
  { r: '최종관리자', d: '갑문 배정 최종 승낙', code: true },
];

export function openAuthModal({ tab = 'login', dismissible = true, onDone } = {}) {
  const m = openModal({ dismissible });
  let mode = tab;

  const err = (t) => { const e = m.box.querySelector('#au-err'); if (e) e.textContent = t || ''; };
  const busy = (on) => m.box.querySelectorAll('button, input, select').forEach((x) => { x.disabled = on; });

  function done(user) {
    m.close();
    onDone?.(user);
    window.IPBOSS?.toast?.('로그인', `${user.display_name} · ${user.role} 권한으로 접속했습니다.`, 'ok');
  }

  function draw() {
    if (!auth.AUTH_AVAILABLE) {
      m.box.innerHTML = `
        <div class="role-modal__head"><h3>로그인</h3><span>Sign in</span></div>
        <p class="role-modal__desc">라이브 백엔드에 연결되어 있지 않아 로그인할 수 없습니다.<br>
          배포 주소로 접속하거나 <code>?api=</code> 로 백엔드를 지정하세요.</p>
        <div class="role-modal__foot"><button data-skip>닫기</button></div>`;
      m.box.querySelector('[data-skip]').addEventListener('click', () => { m.close(); onDone?.(null); });
      return;
    }

    m.box.innerHTML = `
      <div class="role-modal__head"><h3>IP-BOSS 접속</h3><span>인천 내항 선석운영지원</span></div>
      <div class="seg" style="width:100%;margin-bottom:12px">
        <button class="grow ${mode === 'login' ? 'is-active' : ''}" data-tab="login">로그인</button>
        <button class="grow ${mode === 'signup' ? 'is-active' : ''}" data-tab="signup">회원가입</button>
      </div>
      ${mode === 'login' ? loginForm() : signupForm()}
      <div class="role-pw__err" id="au-err"></div>
      <div class="role-modal__foot"><button data-skip>로그인 없이 둘러보기</button></div>`;

    m.box.querySelectorAll('[data-tab]').forEach((b) => b.addEventListener('click', () => {
      mode = b.dataset.tab; draw();
    }));
    m.box.querySelector('[data-skip]').addEventListener('click', () => { m.close(); onDone?.(null); });
    m.box.querySelector('#au-role')?.addEventListener('change', syncRoleCode);
    syncRoleCode();

    m.box.querySelectorAll('input').forEach((i) => i.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') submit();
    }));
    m.box.querySelector('#au-submit').addEventListener('click', submit);
    m.box.querySelector('#au-id')?.focus();
  }

  function syncRoleCode() {
    const sel = m.box.querySelector('#au-role');
    const wrap = m.box.querySelector('#au-code-wrap');
    if (!sel || !wrap) return;
    const need = ROLES.find((x) => x.r === sel.value)?.code;
    wrap.style.display = need ? '' : 'none';
  }

  async function submit() {
    err('');
    const v = (id) => m.box.querySelector(id)?.value?.trim() ?? '';
    try {
      busy(true);
      if (mode === 'login') {
        const u = await auth.login(v('#au-id'), m.box.querySelector('#au-pw').value);
        return done(u);
      }
      const pw = m.box.querySelector('#au-pw').value;
      if (pw !== m.box.querySelector('#au-pw2').value) { busy(false); return err('비밀번호가 서로 다릅니다.'); }
      const u = await auth.signup({
        loginId: v('#au-id'), password: pw, displayName: v('#au-name') || v('#au-id'),
        role: v('#au-role'), roleCode: v('#au-code'),
        orgName: v('#au-org') || null, orgCode: v('#au-orgcode') || null,
        phone: v('#au-phone') || null, address: v('#au-addr') || null,
      });
      return done(u);
    } catch (e) {
      busy(false);
      err(e.message || '처리에 실패했습니다.');
      m.box.querySelector('#au-pw')?.focus();
    }
  }

  draw();
  return m;
}

function loginForm() {
  return `
    <div class="req-field"><label>아이디</label>
      <input id="au-id" class="req-input" autocomplete="username" placeholder="가입한 아이디"/></div>
    <div class="req-field"><label>비밀번호</label>
      <input id="au-pw" type="password" class="req-input" autocomplete="current-password" placeholder="비밀번호"/></div>
    <button class="btn btn--primary" id="au-submit" style="width:100%;margin-top:4px">로그인</button>`;
}

function signupForm() {
  return `
    <div class="req-grid2">
      <div class="req-field"><label>아이디 <span class="req-req">*</span></label>
        <input id="au-id" class="req-input" autocomplete="username" placeholder="2자 이상"/></div>
      <div class="req-field"><label>성명 <span class="req-req">*</span></label>
        <input id="au-name" class="req-input" placeholder="신청서 '성명'란"/></div>
    </div>
    <div class="req-grid2">
      <div class="req-field"><label>비밀번호 <span class="req-req">*</span></label>
        <input id="au-pw" type="password" class="req-input" autocomplete="new-password" placeholder="4자 이상"/></div>
      <div class="req-field"><label>비밀번호 확인 <span class="req-req">*</span></label>
        <input id="au-pw2" type="password" class="req-input" autocomplete="new-password"/></div>
    </div>
    <div class="req-grid2">
      <div class="req-field"><label>업체명</label>
        <input id="au-org" class="req-input" placeholder="(주)○○해운"/></div>
      <div class="req-field"><label>업체코드</label>
        <input id="au-orgcode" class="req-input" placeholder="IC-W-0000"/></div>
    </div>
    <div class="req-grid2">
      <div class="req-field"><label>전화번호</label>
        <input id="au-phone" class="req-input" placeholder="032-000-0000"/></div>
      <div class="req-field"><label>역할</label>
        <select id="au-role" class="req-input">
          ${ROLES.map((x) => `<option value="${x.r}">${x.r} · ${x.d}</option>`).join('')}
        </select></div>
    </div>
    <div class="req-field"><label>주소</label>
      <input id="au-addr" class="req-input" placeholder="인천 중구 ○○로 00"/></div>
    <div class="req-field" id="au-code-wrap" style="display:none">
      <label>관리자 가입코드 <span class="req-req">*</span></label>
      <input id="au-code" type="password" inputmode="numeric" class="req-input" placeholder="담당 부서에서 발급"/>
      <p class="req-help">관리자 계정은 가입코드가 있어야 만들 수 있습니다.</p>
    </div>
    <button class="btn btn--primary" id="au-submit" style="width:100%;margin-top:4px">가입하고 시작</button>`;
}
