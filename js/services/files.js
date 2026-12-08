// ============================================================================
// IP-BOSS · 신청서 첨부 (공문 · 선박국적증서)
// ----------------------------------------------------------------------------
// 보관함은 private 버킷이라 브라우저가 주소만으로는 못 읽는다. 열람할 때마다
// 서버에서 60초짜리 서명 URL 을 받아 연다 — 링크가 새어도 1분이면 죽는다.
//
// 업로드는 파일 바이트를 그대로 보낸다(base64 는 33% 가 낭비다). 이름과 종류는
// 쿼리스트링에, MIME 은 x-file-type 헤더에 싣는다.
// ============================================================================

import * as auth from './auth.js';
import { API } from './api.js';

export const FILE_KINDS = ['공문', '국적증서', '기타'];
export const MAX_FILE_BYTES = 8 * 1024 * 1024;   // 서버와 같은 값

export function fmtBytes(n) {
  if (n == null) return '–';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

/** 업로드 전에 브라우저에서 걸러 낸다 — 8MB 를 서버까지 보내고 거절당할 이유가 없다. */
export function checkFile(file) {
  if (!file) return '파일을 고르세요.';
  if (!file.size) return `"${file.name}" 은(는) 빈 파일입니다.`;
  if (file.size > MAX_FILE_BYTES) {
    return `"${file.name}" 이(가) 너무 큽니다 (${fmtBytes(file.size)} · 최대 ${fmtBytes(MAX_FILE_BYTES)}).`;
  }
  return null;
}

export async function uploadFile(appId, file, kind = '기타') {
  const bad = checkFile(file);
  if (bad) throw new Error(bad);
  const qs = `name=${encodeURIComponent(file.name)}&kind=${encodeURIComponent(kind)}`;
  const res = await fetch(`${API.BASE}/applications/${appId}/files?${qs}`, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${auth.token()}`,
      'x-file-type': file.type || 'application/octet-stream',
    },
    body: file,
  });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { /* 서버가 JSON 이 아닌 걸 준 경우 */ }
  if (!res.ok) {
    // Cloudflare 보안 필터가 파일명에 섞인 태그 같은 패턴을 게이트웨이 단계에서 막는다.
    // 그때는 우리 서버까지 오지도 않아 JSON 이 아닌 HTML 이 돌아온다 — 사용자에게
    // '실패' 만 알리면 왜인지 알 길이 없으므로 짚어 준다.
    if (res.status === 403 && !data) {
      throw new Error('파일 이름에 특수문자(< > 등)가 있으면 보안 필터에 막힙니다. 이름을 바꿔 다시 올려 주세요.');
    }
    throw new Error(data?.error || `업로드에 실패했습니다 (HTTP ${res.status})`);
  }
  return data;
}

/** 서명 URL 을 받아 새 탭으로 연다. 팝업이 막히면 같은 탭으로 이동한다. */
export async function openFile(appId, fileId) {
  const r = await auth.call(`/applications/${appId}/files/${fileId}`);
  if (!r?.url) throw new Error('첨부 주소를 받지 못했습니다.');
  const w = window.open(r.url, '_blank', 'noopener');
  if (!w) location.href = r.url;
}

export function deleteFile(appId, fileId) {
  return auth.call(`/applications/${appId}/files/${fileId}`, { method: 'DELETE' });
}
