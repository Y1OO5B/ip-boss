// ============================================================================
// IP-BOSS · 항만시설 사용신청(승낙)서 입력 모달
// ----------------------------------------------------------------------------
// 「항만공사법 시행규칙 [별지 제6호서식]」을 그대로 옮긴 폼이다.
// 필드 구성·코드값 근거: 법정 서식과 실제 작성 사례 5건의 판독 기록(이 저장소에는 없음).
//
// 설계 원칙
//  · 종이 서식의 칸 순서를 지킨다 — 담당자가 종이와 화면을 대조할 수 있어야 한다.
//  · 적합성 검증은 '경고'까지만 한다. 종이 서식도 부적합을 이유로 접수를 막지 않고
//    승낙 단계에서 거른다. 판정은 중간관리자의 몫이다.
//  · ⚠ 선석 적합성은 총길이(LOA)로 본다. 선박국적증서의 '길이'는 등록장이라 더 짧다
//    (실제 사례에서 등록장이 LOA보다 4m쯤 짧았다).
// ============================================================================

import { openModal, confirmModal } from './modal.js';
import * as auth from '../services/auth.js';
import { BERTHS } from '../data/facilities.js';
import { FILE_KINDS, checkFile, fmtBytes, uploadFile, openFile, deleteFile } from '../services/files.js';

// ── 서식 코드값 ─────────────────────────────────────────────────────────────
const CATEGORIES = ['일반', '전용', '계속'];
const USE_TYPES = [[1, '최초'], [2, '연장'], [3, '변경'], [4, '취소']];
const WORK_TYPES = [[1, '입항'], [2, '이선']];
export const PURPOSES = [
  ['01', '화물을 싣고 내림'], ['02', '화물을 내림'], ['03', '화물을 실음'], ['04', '수리'],
  ['05', '해난'], ['06', '급유'], ['07', '접안대기'], ['08', '화물대기'], ['09', '상시대기'],
  ['10', '출항대기'], ['11', '해상하역'], ['12', '계선'], ['13', '수입화물 장치'],
  ['14', '수출화물 장치'], ['99', '기타'],
];
export const EXEMPTS = [
  ['01', '군항'], ['02', '관유선'], ['03', '조선 선박 수리'], ['04', '해난'], ['05', '검역 정박'],
  ['06', '낙도보조항로'], ['07', '수산업협동조합 소유 선박'], ['08', '국고 귀속·압수·폐기 화물'],
  ['09', '갑문사정'], ['99', '기타'],
];
// 실제 작성 사례에 기재된 사용조건 3항
const CONDITIONS = [
  '선박유류사고, 항만시설파손, 민원 발생시 민·형사상 책임을 부담하는 데 동의합니다.',
  '장기계류선박 또는 계선신청을 목적으로 하는 경우 선박 기름제거를 이행하겠습니다.',
  '공사로부터 선박이동 요청을 받을 경우 타 지역으로 즉시 이동하는 데 동의합니다.',
];

const innerBerths = () => BERTHS.filter((b) => b.zone === 'inner');

/** 코드 → '12. 계선' 표기. 조회 화면에서도 같은 표를 쓰도록 내보낸다. */
export function codeLabel(list, code) {
  if (!code) return null;
  const hit = list.find(([v]) => v === String(code));
  return hit ? `${hit[0]}. ${hit[1]}` : String(code);
}

/** datetime-local 값(YYYY-MM-DDTHH:mm)으로. Date 와 ISO 문자열을 모두 받는다. */
function toLocalInput(v) {
  if (!v) return '';
  const d = v instanceof Date ? v : new Date(v);
  if (Number.isNaN(d.getTime())) return '';
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}
/**
 * 숫자 입력 파싱. ⚠ parseFloat('20,000') 은 20 이다 — 총톤수에 쉼표를 찍으면
 * 20,000T 배가 20T 로 저장돼 갑문 등급이 대→소로 뒤집힌다. 쉼표·공백을 먼저 턴다.
 */
function num(v) {
  if (v == null) return null;
  const t = String(v).replace(/[,\s]/g, '');
  if (!/^[+-]?\d*\.?\d+$/.test(t)) return null;   // '12a' 같은 부분 파싱을 막는다
  const n = parseFloat(t);
  return Number.isFinite(n) ? n : null;
}
function newRef() {
  if (globalThis.crypto?.randomUUID) return crypto.randomUUID();
  const a = new Uint8Array(16); (globalThis.crypto || {}).getRandomValues?.(a);
  return [...a].map((x) => x.toString(16).padStart(2, '0')).join('');
}
function esc(s) { return String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }

/**
 * 신청서 작성·수정 모달.
 *
 * @param {{app?:object, files?:object[], onSaved?:(app:object)=>void}} opt
 *   app 이 있으면 **수정 모드**(작성·보완요구 상태에서만 열린다).
 *   없으면 신규 작성 — [임시저장]은 '작성' 상태로만 남기고, [제출]은 결재를 시작한다.
 */
export function openAppForm({ app = null, files = [], onSaved, onSubmitted } = {}) {
  const u = auth.currentUser();
  if (!u) { window.IPBOSS?.toast?.('로그인 필요', '신청서를 작성하려면 먼저 로그인하세요.', 'warn'); return null; }
  const done = onSaved || onSubmitted;
  let editing = !!app;   // POST 성공 후 수정 모드로 승격된다(아래 save 참고)

  const now = new Date();
  const from = new Date(now.getTime() + 60 * 60000);            // 기본: 1시간 뒤부터
  const to = new Date(from.getTime() + 24 * 60 * 60000);        //       24시간
  const BL = innerBerths();

  // 제출 멱등키 — 이 모달(=신청서 1건)당 하나. 네트워크 실패 후 재제출해도
  // 서버가 같은 키를 알아보고 중복 신청을 만들지 않는다.
  const clientRef = newRef();

  // 신규 작성 중 고른 첨부는 신청서가 생긴 뒤에야 올릴 수 있다(대상 id 가 없으니까).
  // 그래서 여기 들고 있다가 저장 직후 순서대로 올린다.
  let pending = [];                 // [{file, kind}]
  let attached = [...(files || [])];  // 서버에 이미 있는 첨부(수정 모드)

  // 입력 중 실수로 닫히지 않게 — 배경 클릭/ESC 로는 닫지 않는다.
  const m = openModal({ wide: true, dismissible: false });
  m.box.innerHTML = shell(u, BL, toLocalInput(from), toLocalInput(to), editing, app);

  const q = (id) => m.box.querySelector(id);
  const val = (id) => q(id)?.value?.trim() ?? '';

  // ── 상호작용 ──
  q('#f-purpose').addEventListener('change', () => {
    q('#f-purpose-etc-wrap').style.display = q('#f-purpose').value === '99' ? '' : 'none';
  });
  q('#f-exempt').addEventListener('change', () => {
    q('#f-exempt-reason-wrap').style.display = q('#f-exempt').value ? '' : 'none';
  });
  ['#f-berth', '#f-loa', '#f-draft'].forEach((id) => q(id).addEventListener('input', fit));
  q('#f-berth').addEventListener('change', fit);
  q('#f-cancel').addEventListener('click', async () => {
    if (editing) { m.close(); return; }   // 수정 모드는 이미 저장된 건이라 잃을 게 없다
    if (await confirmModal('작성 취소', '입력한 내용이 사라집니다. 취소할까요?', '취소하기')) m.close();
  });
  q('#f-submit').addEventListener('click', () => save(true));
  q('#f-draft-save').addEventListener('click', () => save(false));

  // 첨부 — 신규는 저장 후 한꺼번에, 수정은 고르는 즉시 올린다.
  q('#f-file-add').addEventListener('click', () => q('#f-file-input').click());
  q('#f-file-input').addEventListener('change', async (e) => {
    const kind = q('#f-file-kind').value;
    for (const file of [...e.target.files]) {
      const bad = checkFile(file);
      if (bad) { errText(bad); continue; }
      if (editing) {
        try { attached.push(await uploadFile(app.application_id, file, kind)); }
        catch (err) { errText(err.message); }
      } else {
        pending.push({ file, kind });
      }
    }
    e.target.value = '';
    drawFiles();
  });

  if (editing) prefill(app);
  drawFiles();
  fit();

  // ── 첨부 목록 ──
  function drawFiles() {
    const host = q('#f-files');
    const rows = [
      ...attached.map((f) => ({ id: f.file_id, kind: f.kind, name: f.file_name, size: f.size_bytes, saved: true })),
      ...pending.map((p, i) => ({ id: `p${i}`, kind: p.kind, name: p.file.name, size: p.file.size, saved: false })),
    ];
    host.innerHTML = rows.length ? rows.map((r) => `
      <div class="fl-row">
        <span class="fl-kind">${esc(r.kind)}</span>
        <span class="fl-name">${esc(r.name)}</span>
        <span class="fl-size">${fmtBytes(r.size)}</span>
        ${r.saved ? `<button type="button" class="fl-btn" data-open="${r.id}">보기</button>` : '<span class="fl-wait">저장 시 업로드</span>'}
        <button type="button" class="fl-btn fl-btn--x" data-del="${r.id}" title="빼기">✕</button>
      </div>`).join('')
      : '<p class="req-help" style="margin:0">공문·선박국적증서를 붙이면 중간관리자가 검토 화면에서 바로 열어 봅니다.</p>';

    host.querySelectorAll('[data-open]').forEach((b) => b.addEventListener('click', async () => {
      try { await openFile(app.application_id, Number(b.dataset.open)); }
      catch (e) { errText(e.message); }
    }));
    host.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', async () => {
      const id = b.dataset.del;
      if (String(id).startsWith('p')) { pending.splice(Number(String(id).slice(1)), 1); drawFiles(); return; }
      if (!await confirmModal('첨부 삭제', '이 파일을 지웁니다. 되돌릴 수 없습니다.', '삭제')) return;
      try {
        await deleteFile(app.application_id, Number(id));
        attached = attached.filter((f) => f.file_id !== Number(id));
        drawFiles();
      } catch (e) { errText(e.message); }
    }));
  }

  /** 수정 모드 — 저장된 값을 칸에 되돌려 놓는다. */
  function prefill(a) {
    const set = (id, v) => { const el = q(id); if (el && v != null && v !== '') el.value = String(v); };
    set('#f-category', a.category); set('#f-docno', a.doc_no);
    set('#f-org', a.org_name); set('#f-orgcode', a.org_code); set('#f-name', a.applicant_name);
    set('#f-phone', a.phone); set('#f-fax', a.fax); set('#f-addr', a.address);
    set('#f-vessel', a.vessel_name); set('#f-callsign', a.call_sign);
    if (a.call_sign_is_ship_no) q('#f-isshipno').checked = true;
    set('#f-voyage', a.voyage_key); set('#f-gt', a.gross_tonnage); set('#f-dwt', a.dwt);
    set('#f-loa', a.loa_m); set('#f-beam', a.beam_m); set('#f-draft', a.draft_m);
    set('#f-usetype', a.use_type); set('#f-worktype', a.work_type);
    set('#f-berth', a.berth_code); set('#f-purpose', a.purpose_code);
    set('#f-purpose-etc', a.purpose_etc); set('#f-faccode', a.facility_code);
    set('#f-facname', a.facility_name); set('#f-permit', a.permit_no);
    set('#f-area', a.area_sqm); set('#f-location', a.location); set('#f-detail', a.usage_detail);
    set('#f-from', toLocalInput(a.use_from)); set('#f-to', toLocalInput(a.use_to));
    set('#f-exempt', a.exempt_code); set('#f-exempt-reason', a.exempt_reason); set('#f-remark', a.remark);
    (a.conditions || []).forEach((c) => {
      const box = [...m.box.querySelectorAll('[data-cond]')].find((x) => x.value === c);
      if (box) box.checked = true;
    });
    const cargoFill = (prefix, list, keys) => (list || []).forEach((row, i) => {
      keys.forEach((k) => set(`#f-${prefix}-${k}-${i}`, row[k]));
    });
    cargoFill('unload', a.unload_cargo, ['type', 'tons']);
    cargoFill('load', a.load_cargo, ['type', 'tons']);
    cargoFill('stored', a.stored_cargo, ['tons', 'count']);
    q('#f-purpose-etc-wrap').style.display = a.purpose_code === '99' ? '' : 'none';
    q('#f-exempt-reason-wrap').style.display = a.exempt_code ? '' : 'none';
  }
  function errText(t) { const e = q('#f-err'); if (e) e.textContent = t || ''; }

  /** 선석 적합성 — 경고만 표시하고 제출은 막지 않는다. */
  function fit() {
    const b = BL.find((x) => x.code === q('#f-berth').value);
    const loa = num(val('#f-loa')), draft = num(val('#f-draft'));
    const out = [];
    if (b) {
      const lim = b.maxDraftM ?? b.depthM;
      if (loa == null) out.push(['warn', '총길이(LOA) 미입력 — 선석 적합성을 판정할 수 없습니다.']);
      else out.push([loa <= b.lengthM ? 'ok' : 'bad',
        `총길이 ${loa}m ${loa <= b.lengthM ? '≤' : '>'} ${b.code}선석 안벽 ${b.lengthM}m`]);
      if (draft == null) out.push(['warn', '예상흘수 미입력']);
      else out.push([draft <= lim ? 'ok' : 'bad',
        `예상흘수 ${draft}m ${draft <= lim ? '≤' : '>'} 접안한계 ${lim}m`]);
    }
    q('#f-fit').innerHTML = out.map(([lv, t]) =>
      `<div class="val-line val-line--${lv}"><span class="val-mark">${lv === 'ok' ? '✓' : lv === 'warn' ? '⚠' : '✕'}</span>${esc(t)}</div>`).join('')
      || '<div class="dim" style="font-size:12px">선석·제원을 입력하면 적합성을 자동 확인합니다.</div>';
  }

  function cargo(prefix, n, keys) {
    const rows = [];
    for (let i = 0; i < n; i++) {
      const o = {};
      keys.forEach((k) => { const v = val(`#f-${prefix}-${k}-${i}`); if (v) o[k] = k === 'type' ? v : num(v); });
      if (Object.keys(o).length) rows.push(o);
    }
    return rows;
  }

  async function save(andSubmit) {
    const err = q('#f-err');
    err.textContent = '';
    const vesselName = val('#f-vessel');
    const useFrom = val('#f-from'), useTo = val('#f-to');
    // 임시저장은 '나중에 이어서 쓰겠다'는 뜻이라 선박명만 받는다.
    // 제출은 결재를 시작하므로 사용기간까지 갖춰야 한다.
    if (!vesselName) return fail('선박명은 적어야 저장할 수 있습니다.', '#f-vessel');
    if (andSubmit && (!useFrom || !useTo)) return fail('사용기간(시작·종료)은 필수입니다.', '#f-from');
    if (useFrom && useTo && new Date(useFrom) >= new Date(useTo)) {
      return fail('사용기간 종료가 시작보다 빠릅니다.', '#f-to');
    }
    if (q('#f-purpose').value === '99' && !val('#f-purpose-etc')) return fail("사용목적이 '기타'면 내용을 적어 주세요.", '#f-purpose-etc');
    // 숫자칸에 값이 있는데 해석이 안 되면 조용히 버리지 않고 되묻는다.
    // (버리면 총톤수 미상 → 갑문 '판정불가'로 흘러가 원인을 찾기 어렵다)
    const NUMERIC = [['#f-gt', '총톤수'], ['#f-dwt', 'DWT'], ['#f-loa', '총길이'],
      ['#f-beam', '너비'], ['#f-draft', '예상흘수'], ['#f-area', '면적']];
    for (const [sel, label] of NUMERIC) {
      const raw = val(sel);
      if (raw && num(raw) == null) return fail(`${label} 은(는) 숫자로 적어 주세요 — 입력값 "${raw}"`, sel);
    }

    const conditions = [...m.box.querySelectorAll('[data-cond]:checked')].map((c) => c.value);

    const body = {
      doc_no: val('#f-docno') || null,
      category: q('#f-category').value,
      org_code: val('#f-orgcode') || null,
      org_name: val('#f-org') || null,
      applicant_name: val('#f-name') || null,
      phone: val('#f-phone') || null,
      fax: val('#f-fax') || null,
      address: val('#f-addr') || null,

      call_sign: val('#f-callsign') || null,
      call_sign_is_ship_no: q('#f-isshipno').checked,
      voyage_key: val('#f-voyage') || null,
      vessel_name: vesselName,
      gross_tonnage: num(val('#f-gt')),
      dwt: num(val('#f-dwt')),
      loa_m: num(val('#f-loa')),
      beam_m: num(val('#f-beam')),
      draft_m: num(val('#f-draft')),

      use_type: Number(q('#f-usetype').value),
      work_type: Number(q('#f-worktype').value),
      facility_code: val('#f-faccode') || null,
      facility_name: val('#f-facname') || null,
      permit_no: val('#f-permit') || null,
      area_sqm: num(val('#f-area')),
      location: val('#f-location') || null,
      berth_code: q('#f-berth').value || null,
      purpose_code: q('#f-purpose').value || null,
      purpose_etc: val('#f-purpose-etc') || null,
      usage_detail: val('#f-detail') || null,

      unload_cargo: cargo('unload', 3, ['type', 'tons']),
      load_cargo: cargo('load', 3, ['type', 'tons']),
      stored_cargo: cargo('stored', 2, ['tons', 'count']),

      use_from: useFrom ? new Date(useFrom).toISOString() : null,
      use_to: useTo ? new Date(useTo).toISOString() : null,
      conditions,

      exempt_code: q('#f-exempt').value || null,
      exempt_reason: val('#f-exempt-reason') || null,
      remark: val('#f-remark') || null,
    };

    const btns = [...m.box.querySelectorAll('button')];
    const label = q('#f-submit').textContent;
    btns.forEach((b) => { b.disabled = true; });
    q('#f-submit').textContent = andSubmit ? '제출 중…' : '저장 중…';

    try {
      let saved;
      if (editing) {
        saved = await auth.call(`/applications/${app.application_id}`, { method: 'PATCH', body });
      } else {
        // retry:true 는 멱등키가 있어서 안전하다(같은 client_ref → 기존 건 반환).
        saved = await auth.call('/applications', {
          method: 'POST', retry: true,
          body: { ...body, client_ref: clientRef, submit: false },   // 첨부를 올린 뒤에 제출한다
        });
      }
      const id = saved.application_id;
      // ⚠ 신규 POST 가 성공했으면 이제 이 모달은 '수정 중'이다. 승격하지 않으면
      //   다음 재시도가 같은 client_ref 로 다시 POST 하는데, 서버는 멱등키를 보고
      //   **본문을 무시하고 기존 행을 그대로 돌려준다** → 화면에서 고친 값이 영영
      //   저장되지 않고 같은 오류가 반복된다(선석 충돌 409 뒤에 실제로 그렇게 됐다).
      if (!editing) { app = saved; editing = true; }

      // 대기 중인 첨부를 올린다. 하나가 실패해도 신청서는 이미 저장돼 있으므로
      // 무엇이 안 올라갔는지만 알려 주고 나머지는 계속 올린다.
      const failed = [];
      for (const pf of pending) {
        try { await uploadFile(id, pf.file, pf.kind); }
        catch (e) { failed.push(`${pf.file.name} (${e.message})`); }
      }
      pending = [];

      if (andSubmit) await auth.call(`/applications/${id}/submit`, { method: 'POST', body: {} });

      m.close();
      if (failed.length) {
        window.IPBOSS?.toast?.('첨부 일부 실패',
          `${failed.length}건이 올라가지 않았습니다 — ${failed[0]}`, 'warn');
      }
      window.IPBOSS?.toast?.(
        andSubmit ? '신청 접수' : '임시저장',
        andSubmit
          ? `${vesselName} · ${body.berth_code || '선석미지정'} 신청이 접수되었습니다. (접수번호 ${id})`
          : `${vesselName} 신청서를 저장했습니다. 선석신청 화면에서 이어서 작성하세요.`,
        'ok');
      done?.(saved);
    } catch (e) {
      btns.forEach((b) => { b.disabled = false; });
      q('#f-submit').textContent = label;
      err.textContent = e.message || (andSubmit ? '제출에 실패했습니다.' : '저장에 실패했습니다.');
    }

    function fail(msg, focus) { err.textContent = msg; q(focus)?.focus(); }
  }

  return m;
}

// ── 마크업 ─────────────────────────────────────────────────────────────────
function shell(u, BL, from, to, editing, app) {
  const opt = (list, sel) => list.map(([v, l]) =>
    `<option value="${v}" ${String(v) === String(sel) ? 'selected' : ''}>${v}. ${l}</option>`).join('');
  return `
    <div class="role-modal__head">
      <h3>항만시설 사용신청(승낙)서</h3>
      <span>${editing ? `신청서 #${app.application_id} 수정 · ${esc(app.status)}`
        : '항만공사법 시행규칙 [별지 제6호서식] · 처리기간 5일'}</span>
    </div>

    <div class="fm-scroll">
      <div class="fm-sec"><div class="fm-sec__t">구분</div>
        <div class="req-grid2">
          <div class="req-field"><label>사용 구분</label>
            <select id="f-category" class="req-input">
              ${CATEGORIES.map((c) => `<option>${c}</option>`).join('')}</select></div>
          <div class="req-field"><label>문서번호 <span class="dim">(업체 공문번호)</span></label>
            <input id="f-docno" class="req-input" placeholder="문서 제2026-1호"/></div>
        </div>
      </div>

      <div class="fm-sec"><div class="fm-sec__t">신청인</div>
        <div class="req-grid2">
          <div class="req-field"><label>업체명</label>
            <input id="f-org" class="req-input" value="${esc(u.org_name || '')}"/></div>
          <div class="req-field"><label>업체코드</label>
            <input id="f-orgcode" class="req-input" value="${esc(u.org_code || '')}" placeholder="IC-W-0000"/></div>
        </div>
        <div class="req-grid2">
          <div class="req-field"><label>성명</label>
            <input id="f-name" class="req-input" value="${esc(u.display_name || '')}"/></div>
          <div class="req-field"><label>전화번호</label>
            <input id="f-phone" class="req-input" value="${esc(u.phone || '')}"/></div>
        </div>
        <div class="req-grid2">
          <div class="req-field"><label>팩스</label>
            <input id="f-fax" class="req-input" value="${esc(u.fax || '')}"/></div>
          <div class="req-field"><label>주소</label>
            <input id="f-addr" class="req-input" value="${esc(u.address || '')}"/></div>
        </div>
      </div>

      <div class="fm-sec"><div class="fm-sec__t">선박
          <span class="fm-sec__n">호출부호가 없는 선박은 선박번호를 적으십시오</span></div>
        <div class="req-grid2">
          <div class="req-field"><label>선박명 <span class="req-req">*</span></label>
            <input id="f-vessel" class="req-input" placeholder="한바다 3호"/></div>
          <div class="req-field"><label>호출부호 / 선박번호</label>
            <input id="f-callsign" class="req-input" placeholder="ICR-000000"/>
            <label class="fm-check"><input type="checkbox" id="f-isshipno"/> 호출부호가 없어 선박번호를 적었음</label>
          </div>
        </div>
        <div class="req-grid2">
          <div class="req-field"><label>연도-입항횟수-신청횟수</label>
            <input id="f-voyage" class="req-input" placeholder="2026-1-1"/></div>
          <div class="req-field"><label>총톤수 (T)</label>
            <input id="f-gt" class="req-input" inputmode="decimal" placeholder="251.0"/></div>
        </div>
        <div class="req-grid3">
          <div class="req-field"><label>총길이 LOA (m)</label>
            <input id="f-loa" class="req-input" inputmode="decimal" placeholder="33.72"/></div>
          <div class="req-field"><label>너비 (m)</label>
            <input id="f-beam" class="req-input" inputmode="decimal" placeholder="9.50"/></div>
          <div class="req-field"><label>예상흘수 (m)</label>
            <input id="f-draft" class="req-input" inputmode="decimal" placeholder="4.5"/></div>
        </div>
        <div class="req-field"><label>재화중량톤수 DWT (t) <span class="dim">— 대/소갑문 판정용, 알면 입력</span></label>
          <input id="f-dwt" class="req-input" inputmode="decimal" placeholder="12322"/>
          <p class="req-help">비우면 총톤수로 등급을 추정합니다(20,000T 이상 → 대갑문).</p></div>
      </div>

      <div class="fm-sec"><div class="fm-sec__t">항만시설</div>
        <div class="req-grid2">
          <div class="req-field"><label>사용구분</label>
            <select id="f-usetype" class="req-input">${opt(USE_TYPES, 1)}</select></div>
          <div class="req-field"><label>작업구분</label>
            <select id="f-worktype" class="req-input">${opt(WORK_TYPES, 1)}</select></div>
        </div>
        <div class="req-grid2">
          <div class="req-field"><label>사용 선석</label>
            <select id="f-berth" class="req-input">
              <option value="">— 선택 —</option>
              ${BL.map((b) => `<option value="${b.code}">${b.code} · ${esc(b.name)} (안벽 ${b.lengthM}m)</option>`).join('')}
            </select></div>
          <div class="req-field"><label>사용목적</label>
            <select id="f-purpose" class="req-input">
              <option value="">— 선택 —</option>${opt(PURPOSES, '')}</select></div>
        </div>
        <div class="req-field" id="f-purpose-etc-wrap" style="display:none">
          <label>기타 사용목적</label>
          <input id="f-purpose-etc" class="req-input" placeholder="BOLLARD PULL TEST"/></div>
        <div class="req-grid3">
          <div class="req-field"><label>시설코드</label><input id="f-faccode" class="req-input" placeholder="000-00"/></div>
          <div class="req-field"><label>시설명</label><input id="f-facname" class="req-input"/></div>
          <div class="req-field"><label>허가번호</label><input id="f-permit" class="req-input"/></div>
        </div>
        <div class="req-grid2">
          <div class="req-field"><label>면적 (㎡)</label><input id="f-area" class="req-input" inputmode="decimal"/></div>
          <div class="req-field"><label>위치</label><input id="f-location" class="req-input"/></div>
        </div>
        <div class="req-field"><label>사용명세</label>
          <textarea id="f-detail" class="req-input" rows="2" placeholder="65번 선석 / 선박 매각 대기"></textarea></div>
        <div class="val-box" id="f-fit" style="margin-top:4px"></div>
      </div>

      <details class="fm-sec fm-fold"><summary class="fm-sec__t">화물 <span class="fm-sec__n">해당 시 입력</span></summary>
        ${cargoBlock('내릴 화물', 'unload', 3, [['type', '종류'], ['tons', '톤']])}
        ${cargoBlock('싣는 화물', 'load', 3, [['type', '종류'], ['tons', '톤']])}
        ${cargoBlock('장치화물', 'stored', 2, [['tons', '톤'], ['count', '개']])}
      </details>

      <div class="fm-sec"><div class="fm-sec__t">사용기간 <span class="req-req">*</span></div>
        <div class="req-grid2">
          <div class="req-field"><label>부터</label>
            <input id="f-from" type="datetime-local" class="req-input" value="${from}"/></div>
          <div class="req-field"><label>까지</label>
            <input id="f-to" type="datetime-local" class="req-input" value="${to}"/></div>
        </div>
      </div>

      <div class="fm-sec"><div class="fm-sec__t">첨부 서류
          <span class="fm-sec__n">공문 · 선박국적증서 · 최대 8MB</span></div>
        <div class="row gap-8" style="margin-bottom:10px">
          <select id="f-file-kind" class="req-input" style="flex:0 0 128px">
            ${FILE_KINDS.map((k) => `<option>${k}</option>`).join('')}
          </select>
          <button type="button" class="btn btn--sm" id="f-file-add">파일 고르기</button>
          <input type="file" id="f-file-input" multiple hidden
                 accept=".pdf,.png,.jpg,.jpeg,.hwp,.hwpx,.doc,.docx,.txt"/>
        </div>
        <div id="f-files" class="fl-list"></div>
      </div>

      <div class="fm-sec"><div class="fm-sec__t">사용조건</div>
        ${CONDITIONS.map((c) => `<label class="fm-check fm-check--block">
          <input type="checkbox" data-cond value="${esc(c)}"/> <span>${esc(c)}</span></label>`).join('')}
      </div>

      <div class="fm-sec"><div class="fm-sec__t">사용료 면제 <span class="fm-sec__n">해당 시</span></div>
        <div class="req-field"><label>면제 사유</label>
          <select id="f-exempt" class="req-input"><option value="">— 해당 없음 —</option>${opt(EXEMPTS, '')}</select></div>
        <div class="req-field" id="f-exempt-reason-wrap" style="display:none">
          <label>면제 사유 상세</label><input id="f-exempt-reason" class="req-input"/></div>
        <div class="req-field"><label>비고</label>
          <textarea id="f-remark" class="req-input" rows="2"></textarea></div>
      </div>

      <p class="fm-legal">「항만공사법」 제29조, 같은 법 시행령 제12조제2항 및 시행규칙 제9조에 따라
        위와 같이 항만시설의 사용을 신청합니다.</p>
    </div>

    <div class="role-pw__err" id="f-err"></div>
    <div class="row gap-8">
      <button class="btn btn--sm" id="f-cancel" style="flex:0 0 76px">${editing ? '닫기' : '취소'}</button>
      <button class="btn btn--sm" id="f-draft-save" style="flex:0 0 96px"
        title="결재를 시작하지 않고 저장만 합니다">임시저장</button>
      <button class="btn btn--sm btn--primary grow" id="f-submit">
        ${editing ? '수정 후 제출' : '신청서 제출'}</button>
    </div>`;
}

function cargoBlock(title, prefix, n, cols) {
  const rows = Array.from({ length: n }, (_, i) => `
    <div class="req-grid2">
      ${cols.map(([k, l]) => `<input id="f-${prefix}-${k}-${i}" class="req-input req-input--sm"
        placeholder="${l}" ${k === 'type' ? '' : 'inputmode="decimal"'}/>`).join('')}
    </div>`).join('');
  return `<div class="fm-cargo"><div class="fm-cargo__t">${title}</div>${rows}</div>`;
}
