// ============================================================================
// IP-BOSS · 공용 모달 셸 (배경·ESC·닫기)
// ----------------------------------------------------------------------------
// 역할 선택 모달에서 쓰던 .role-modal 스타일을 그대로 재사용한다.
// dismissible:false 는 입력 중인 서식이 배경 클릭/ESC 로 날아가지 않게 한다.
// ============================================================================

import { el } from '../util.js';

export function openModal({ wide = false, dismissible = true, onClose } = {}) {
  const box = el('div', { class: `role-modal__box${wide ? ' role-modal__box--wide' : ''}` });
  const back = el('div', { class: 'role-modal' });
  back.append(box);

  let closed = false;
  function close() {
    if (closed) return;
    closed = true;
    document.removeEventListener('keydown', onKey);
    back.remove();
    onClose?.();
  }
  function onKey(e) { if (e.key === 'Escape' && dismissible) close(); }

  if (dismissible) back.addEventListener('click', (e) => { if (e.target === back) close(); });
  document.addEventListener('keydown', onKey);
  document.body.append(back);
  return { box, back, close };
}

/** 확인/취소 다이얼로그. 확인이면 true. */
export function confirmModal(title, message, okLabel = '확인') {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => { if (done) return; done = true; m.close(); resolve(v); };
    const m = openModal({ onClose: () => finish(false) });
    m.box.innerHTML = `
      <div class="role-modal__head"><h3>${title}</h3></div>
      <p class="role-modal__desc">${message}</p>
      <div class="row gap-8">
        <button class="btn btn--sm grow" data-no>취소</button>
        <button class="btn btn--sm btn--primary grow" data-yes>${okLabel}</button>
      </div>`;
    m.box.querySelector('[data-yes]').addEventListener('click', () => finish(true));
    m.box.querySelector('[data-no]').addEventListener('click', () => finish(false));
  });
}
