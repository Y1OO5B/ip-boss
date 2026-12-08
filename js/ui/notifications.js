// ============================================================================
// IP-BOSS · 웹 내 알림 (헤더 종 아이콘)
// ----------------------------------------------------------------------------
// 종이 절차에서 승낙 공문이 관계자에게 돌던 자리다.
// 최종관리자가 승낙하면 이해관계자 계정 전부에게 알림이 꽂힌다
// (이해관계자 = 우리 웹의 계정 중 최종관리자를 제외한 전부).
//
// 알림에는 선명·선석·통과창이 들어간다 — 확정된 갑문 배정표에 해당하는 운영 정보다.
// 신청서 본문(연락처·주소·화물명세)은 서버가 can_open 으로 가른다: false 면 알림을
// 눌러도 상세가 아니라 갑문 배정 화면으로 보낸다.
// ============================================================================

import { $, el } from '../util.js';
import { icon } from '../icons.js';
import * as auth from '../services/auth.js';
import { esc, dt } from './appDetail.js';

let panel = null;
let cache = { items: [], unread: 0 };

/** 헤더 배지 갱신. 로그인하지 않았으면 종 자체를 숨긴다. */
export async function refreshNotifications() {
  const btn = $('#hdr-bell');
  const badge = $('#bell-badge');
  if (!btn || !badge) return;
  if (!auth.signedIn()) { btn.hidden = true; badge.hidden = true; return; }
  btn.hidden = false;
  try {
    cache = await auth.call('/notifications') || { items: [], unread: 0 };
  } catch { return; }              // 일시적 실패는 조용히 넘긴다(배지는 이전 값 유지)
  badge.textContent = cache.unread > 99 ? '99+' : String(cache.unread);
  badge.hidden = cache.unread === 0;
  if (panel) draw();
}

export function closeNotifications() {
  panel?.remove();
  panel = null;
  document.removeEventListener('click', outside, true);
}
function outside(e) {
  if (panel && !panel.contains(e.target) && !e.target.closest('#hdr-bell')) closeNotifications();
}

export function toggleNotifications(btn) {
  if (panel) { closeNotifications(); return; }
  panel = el('div', { class: 'noti' });
  document.body.append(panel);
  const rect = btn.getBoundingClientRect();
  Object.assign(panel.style, {
    position: 'fixed', top: `${rect.bottom + 6}px`,
    right: `${Math.max(8, window.innerWidth - rect.right)}px`, zIndex: 1200,
  });
  draw();
  setTimeout(() => document.addEventListener('click', outside, true), 0);

  // 목록을 열면 읽은 것으로 본다.
  if (cache.unread) {
    auth.call('/notifications/read', { method: 'POST', body: {} })
      .then(() => {
        cache = { ...cache, unread: 0, items: cache.items.map((x) => ({ ...x, read_at: x.read_at || new Date().toISOString() })) };
        const badge = $('#bell-badge'); if (badge) badge.hidden = true;
        if (panel) draw();
      })
      .catch(() => {});
  }
}

function draw() {
  if (!panel) return;
  const items = cache.items || [];
  panel.innerHTML = `
    <div class="noti__head">알림 <span>${items.length ? `최근 ${items.length}건` : ''}</span></div>
    <div class="noti__list">
      ${items.length ? items.map(rowHTML).join('')
        : `<div class="noti__empty">받은 알림이 없습니다.<br>
             <span class="dim">최종관리자가 갑문 통과를 승낙하면 여기에 표시됩니다.</span></div>`}
    </div>`;
  panel.querySelectorAll('[data-noti]').forEach((b) => b.addEventListener('click', () => open(b)));
}

function rowHTML(n) {
  const tone = n.kind === '반려' ? 'danger' : 'ok';
  return `<button class="noti__row ${n.read_at ? '' : 'is-new'}"
      data-noti="${n.notification_id}" data-app="${n.application_id ?? ''}" data-open="${n.can_open ? 1 : 0}">
    <span class="badge badge--${tone}">${esc(n.kind)}</span>
    <span class="noti__main">
      <b>${esc(n.title)}</b>
      ${n.body ? `<small>${esc(n.body)}</small>` : ''}
      <time>${dt(n.created_at)}</time>
    </span>
  </button>`;
}

async function open(btn) {
  const appId = Number(btn.dataset.app);
  const canOpen = btn.dataset.open === '1';
  closeNotifications();
  if (canOpen && Number.isFinite(appId) && appId) {
    const { openAppDetail } = await import('./appDetail.js');
    openAppDetail(appId, { onChanged: () => window.IPBOSS?.renderPanel?.(false) });
    return;
  }
  // 신청서 본문을 볼 권한이 없는 이해관계자 → 확정 배정표로 보낸다.
  window.IPBOSS?.openView?.('lockGate');
}

/** 헤더에 종 버튼 마크업(문자열). main.js 의 buildHeader 가 끼워 넣는다. */
export function bellHTML() {
  return `<div class="hdr__nav hdr__bell">
    <button id="hdr-bell" title="알림" hidden>${icon('bell', { size: 15 })}<i class="hdr__badge" id="bell-badge" hidden></i></button>
  </div>`;
}
