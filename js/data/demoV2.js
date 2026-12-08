// ============================================================================
// IP-BOSS · v2 발표 시연 픽스처 (자체완결) — 발표 슬라이드와 맞춘 시드값
//   화면 A(선석신청→승인→타임라인) · 화면 B(선석회의 갑문배정) 전용.
//   ⚠ 슬라이드 인쇄값과 일치해야 하므로 값 수정 금지.
//   공개본에서는 실제 서류에서 온 마지막 선박 한 건만 가상의 값으로 바꿨다.
// ============================================================================

export const INDIGO = '#293D8B'; // 신규 반영 강조색 (슬라이드 지정)

// ── 화면 A · 신청 대상 선박 (선택 시 제원 자동입력) ─────────────────────────
//    SUNGKWANG PIONEER 2 = 시연 주인공. 나머지는 드롭다운 사실감 + 회의 카드 정합.
export const DEMO_VESSELS = [
  { id: 'skp2', name: 'SUNGKWANG PIONEER 2', callSign: 'D8PQ2', flag: '대한민국',
    grossTon: 19850, loa: 191, beam: 30.0, draft: 9.0, dwt: 31800,
    operator: '성광해운(주)', cargo: '일반화물(강재)', berth: 'HJ-3', etb: '2026-08-25T14:00' },
  { id: 'dhb7', name: 'DAEHAN BULK 7', callSign: 'D7HN3', flag: '대한민국',
    grossTon: 34210, loa: 223, beam: 32.2, draft: 11.2, dwt: 49200,
    operator: '대한상선(주)', cargo: '벌크(사료부원료)', berth: '62번선석', etb: '2026-08-25T03:40' },
  { id: 'haj', name: 'HEUNG-A JAKARTA', callSign: 'D5JK7', flag: '대한민국',
    grossTon: 7600, loa: 139, beam: 22.0, draft: 7.8, dwt: 8700,
    operator: '흥아라인(주)', cargo: '일반화물', berth: 'SN-1', etb: '2026-08-25T09:10' },
  { id: 'tug', name: 'HANBADA 3', callSign: 'ICR-000000', flag: '대한민국',
    grossTon: 300, loa: 38, beam: 10.0, draft: 3.5, dwt: 480,
    operator: '(주)한바다해운', cargo: '예인선', berth: '65번선석', etb: '2026-08-25T10:00' },
];

// ── 희망 선석 (실서식 정합: 내항 번호선석 + 슬라이드 라벨 HJ-3/SN-1/IC-2) ────
export const DEMO_BERTHS = [
  { code: 'HJ-3', name: '한진 3선석', lengthM: 220, depthM: 12, gate: '대갑문' },
  { code: 'SN-1', name: '선광 1선석', lengthM: 250, depthM: 13, gate: '대갑문' },
  { code: 'IC-2', name: '인천 2선석', lengthM: 200, depthM: 11, gate: '소갑문' },
  { code: '62번선석', name: '제6부두 2선석', lengthM: 240, depthM: 12, gate: '대갑문' },
  { code: '65번선석', name: '제6부두 5선석', lengthM: 150, depthM: 9, gate: '소갑문' },
];

// ── 고조(만조) 접안창 — 검증용 (반일주조, 08/25) ──────────────────────────
export const DEMO_TIDE_HIGHS = ['2026-08-25T03:10', '2026-08-25T15:35'];
export const TIDE_WINDOW_MIN = 75; // 고조 ±75분 = 접안 가능창

/** 적합성 자동 검증 3줄 — [{level:'ok'|'bad'|'warn', text}] (✓✓⚠) */
export function validateRequest(v, b, etbISO) {
  if (!v || !b) return [];
  const loaOk = v.loa <= b.lengthM;
  const drOk = v.draft <= b.depthM;
  const t = new Date(etbISO).getTime();
  const inWindow = DEMO_TIDE_HIGHS.some((h) => Math.abs(new Date(h).getTime() - t) <= TIDE_WINDOW_MIN * 60000);
  return [
    { level: loaOk ? 'ok' : 'bad', text: `LOA ${v.loa}m ${loaOk ? '≤' : '>'} 선석 ${b.lengthM}m` },
    { level: drOk ? 'ok' : 'bad', text: `흘수 ${v.draft.toFixed(1)}m ${drOk ? '≤' : '>'} 수심 ${b.depthM}m` },
    { level: inWindow ? 'ok' : 'warn', text: inWindow ? '고조 접안창 이내 — 양호' : '고조 접안창 이탈 — 경고' },
  ];
}

// ── 승인 결재선 (신청 → 중간 담당자 → 최종 관리자 → 타임라인 반영) ──────────
export const APPROVAL_STEPS = [
  { key: 'submit', label: '신청', by: '신청자' },
  { key: 'deputy', label: '중간 승인', by: '중간 담당자' },
  { key: 'manager', label: '최종 승인', by: '최종 관리자' },
  { key: 'timeline', label: '타임라인 반영', by: null }, // 최종 승인 시 자동
];

// ── 승인 직후 타임라인 (선석 3행) — HJ-3 신규막대는 승인 완료 후 표출 ─────────
export const TIMELINE_ROWS = [
  { berth: 'HJ-3', label: 'SUNGKWANG PIONEER 2 — 신규 반영', tone: 'new' }, // 인디고
  { berth: 'SN-1', label: '', tone: 'ok' },   // 초록
  { berth: 'IC-2', label: '', tone: 'warn' }, // 주황
];

// ── 화면 B · 선석회의(갑문 배정) ────────────────────────────────────────────
export const MEETING_GATES = [
  { key: 'large', label: '대갑문', cap: '5만 DWT급', dwtMax: 50000 },
  { key: 'small', label: '소갑문', cap: '1만 DWT급', dwtMax: 10000 },
];
// 카드: LOA · 흘수 · DWT (갑문 등급 초과 금지)
export const MEETING_VESSELS = [
  { name: 'DAEHAN BULK 7', loa: 223, draft: 11.2, dwt: 49200, entry: '2026-08-25T03:40', gate: 'large' },
  { name: 'HEUNG-A JAKARTA', loa: 139, draft: 7.8, dwt: 8700, entry: '2026-08-25T09:10', gate: 'small' },
  { name: 'PRISM COURAGE', loa: 195, draft: 10.4, dwt: 44600, entry: '2026-08-25T15:20', gate: 'large' },
];
export const MEETING_STATS = { review: 5, decided: 3, hold: 2 }; // 검토/결정/보류
// 하단 선석 바 (화면 B): HJ-3 인디고 · SN-1 초록 · IC-2 회색
export const MEETING_BERTH_BAR = [
  { code: 'HJ-3', tone: 'new' }, { code: 'SN-1', tone: 'ok' }, { code: 'IC-2', tone: 'neutral' },
];

export const fmtDWT = (n) => n.toLocaleString('en-US');
