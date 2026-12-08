// ============================================================================
// IP-BOSS · Incheon Port geospatial facilities  (WGS84 / EPSG:4326)
// ----------------------------------------------------------------------------
// Coordinates grounded in research (2026-07): OpenStreetMap lock-gate ways,
// Korean Wikipedia (International Passenger Terminal DMS), port directories
// (HJIT/SNCT), ICPA/operator sites, Nominatim (Yeongheung, 원창동, Palmido).
// Confidence per facility is annotated; LOW-confidence berth points are
// placed along the correct quay and are marker-grade, not survey-grade.
// Refine later from ICPA PortMIS/iCON terminal-info + KHOA nautical charts.
// ============================================================================

import { bearing, distanceNM, moveAlong } from '../util.js';

// Port zones -----------------------------------------------------------------
export const ZONES = [
  { id: 'inner', ko: '내항(갑문항)', en: 'Inner Harbor', center: [37.46674, 126.61157], zoom: 15.5,
    color: '#8b6be0', kind: '갑문식 도크 (제1~8부두)',
    note: '갑문으로 수위 유지(조차 ~9m). 양곡·철재·자동차·잡화·살물. 대/소 갑문 통과순서 조율이 핵심' },
];

// Berths ---------------------------------------------------------------------
// heading = quay bearing (deg) the berth face runs along; used to draw the quay
// line and to seat a berthed vessel on the water side (heading − 90°).
const B = (o) => o;
export const BERTHS = [];  // 내항 전용(v4): 외항(신항·남항·북항·연안·영흥) 미개발 — 하단 ENC_BERTH/buildInnerBerths에서 내항 47선석만 병합

// 내항 선석 — 국립해양조사원 ENC 공식 좌표 (data.go.kr 15130166 · VI_BERTHS_P) --------
// EPSG:5179 → WGS84 재투영. 선석당 대표점 1개(objnam=선석번호). 안벽선은 부두별 점 연결로 생성.
// 화물·운영사·안벽길이 = ICPA 지역별 부두현황 + IPOC 시설현황(권위 레지스터, 2025).
// ⚠ 선석별 수심(depthM)·흘수(maxDraftM)는 공개 선석단위 자료가 없어 부두 단위 추정값.
// ENC 물리 47점(10~84) = ICPA 운영 43선석 + 6부두 64·65 / 8부두 84(운영집계 초과·재개발).
// [lat, lon] — ENC objnam 기준
const ENC_BERTH = {
  10: [37.470017, 126.616509], 11: [37.469334, 126.618267], 12: [37.468683, 126.619972],
  13: [37.467853, 126.622060], 14: [37.467002, 126.624187], 15: [37.465059, 126.623212],
  16: [37.465721, 126.621516], 17: [37.466445, 126.619613], 18: [37.467133, 126.617829],
  19: [37.467879, 126.615927],
  20: [37.467420, 126.614852], 21: [37.466391, 126.615087], 22: [37.465628, 126.617006],
  23: [37.464971, 126.618665], 24: [37.464176, 126.620697], 25: [37.463329, 126.622821],
  26: [37.462514, 126.624892],
  30: [37.460603, 126.624927], 31: [37.461380, 126.622972], 32: [37.462134, 126.621025],
  33: [37.461928, 126.620021], 34: [37.461110, 126.620344], 35: [37.460336, 126.622298],
  36: [37.459492, 126.624413],
  40: [37.457775, 126.623169], 41: [37.458676, 126.620846], 42: [37.459669, 126.618413],
  43: [37.460696, 126.615769], 44: [37.461593, 126.613442],
  50: [37.461625, 126.609699], 51: [37.461034, 126.607517], 52: [37.460520, 126.605520],
  53: [37.462033, 126.603229],
  60: [37.468736, 126.609354], 61: [37.469930, 126.609385], 62: [37.471168, 126.608805],
  63: [37.472480, 126.608216], 64: [37.473543, 126.607715], 65: [37.467772, 126.608391],
  70: [37.474572, 126.609185], 71: [37.474592, 126.609267], 72: [37.474874, 126.610394],
  73: [37.474905, 126.610515],
  80: [37.476090, 126.613172], 81: [37.474645, 126.613837], 82: [37.472321, 126.614886],
  84: [37.476895, 126.611046],
};

// IPOC 선석별 안벽길이(m) — 있으면 사용, 없으면 부두계/선석수 균등배분
const IPOC_LEN = {
  20: 212, 21: 205, 22: 205, 23: 164, 24: 164, 26: 164,
  30: 183, 31: 183, 32: 184, 33: 150, 34: 195, 35: 178, 36: 178,
  41: 200, 42: 200, 43: 285, 44: 250,
  50: 280, 51: 280, 52: 280, 53: 310,
  60: 270, 61: 240,
};

// 부두별 메타 (ICPA/IPOC). berths=ENC 실측 선석번호 / inactive=운영집계 초과(표기 흐림)
// / lineExclude=안벽선에서 제외(위치 이격점)
const INNER_PIERS = [
  { id: 'IH1', pier: '1부두', cargo: '공영·잡화', types: ['general'], operator: '내항 1·8부두 재개발 대상(공영)',
    berths: [10, 11, 12, 13, 14, 15, 16, 17, 18, 19], lengthM: 1799, depthM: 12, maxDraftM: 10.5, conf: 'high', redevelopment: true },
  { id: 'IH2', pier: '2부두', cargo: '철재', types: ['bulk', 'general'], operator: '인천내항부두운영(주)',
    berths: [20, 21, 22, 23, 24, 25, 26], lengthM: 1278, depthM: 12, maxDraftM: 10.5, conf: 'high' },
  { id: 'IH3', pier: '3부두', cargo: '잡화', types: ['general', 'bulk'], operator: '인천내항부두운영(주)',
    berths: [30, 31, 32, 33, 34, 35, 36], lengthM: 1250, depthM: 11, maxDraftM: 9.5, conf: 'high' },
  { id: 'IH4', pier: '4부두', cargo: '자동차·사료', types: ['carcarrier', 'bulk'], operator: '인천내항부두운영(주) 등',
    berths: [40, 41, 42, 43, 44], lengthM: 1160, depthM: 13, maxDraftM: 11.5, conf: 'high' },
  { id: 'IH5', pier: '5부두', cargo: '자동차', types: ['carcarrier'], operator: '인천내항부두운영(주)/한진관세자유구역',
    berths: [50, 51, 52, 53], lengthM: 1150, depthM: 14, maxDraftM: 12.5, conf: 'high' },
  { id: 'IH6', pier: '6부두', cargo: '철재·자동차', types: ['bulk', 'carcarrier'], operator: '인천내항부두운영(주) 등',
    berths: [60, 61, 62, 63, 64, 65], lengthM: 950, depthM: 13, maxDraftM: 11.5, conf: 'high',
    inactive: [64, 65], lineExclude: [65] }, // 60~63 운영 · 64/65 ENC 물리존재(운영집계 초과), 65는 남단 이격
  { id: 'IH7', pier: '7부두', cargo: '양곡·잡화', types: ['bulk', 'general'], operator: '대한싸이로·한국티비티(양곡)',
    berths: [70, 71, 72, 73], lengthM: 1216, depthM: 14, maxDraftM: 12.5, conf: 'high',
    // ENC 점 4개가 로더 잔교 2기에 2개씩 몰려 있다(70-71=8m, 72-73=11m). 그대로 이으면
    // 71→72 의 104m 가 두 잔교 사이 '개방수역'을 가로지른다(합계 123m, 공식 1,216m 의 10%).
    // → 잔교별로 선을 끊는다. 실제 안벽 전장은 이 선으로 표현되지 않는다(선석 캡슐이 표시 주체).
    lineGroups: [[70, 71], [72, 73]] },
  { id: 'IH8', pier: '8부두', cargo: '공영', types: ['general'], operator: '내항 1·8부두 재개발 대상(공영)',
    berths: [80, 81, 82, 84], lengthM: 602, depthM: 12, maxDraftM: 10.5, conf: 'high', redevelopment: true,
    lineExclude: [84] }, // 84는 북서로 이격(83 결번) → 안벽선 제외·마커만
];

// 안벽 방위 보정(도) — heading은 이웃 ENC 점 방향으로 자동 계산되므로, 부두 모서리·
// 끝단 선석(이웃이 꺾이는 지점)은 실제 안벽과 어긋난다. 위성 대조로 확정한 가산각.
// ⚠ ENC 원좌표는 불변 — 표시각(heading)만 보정.
const HEADING_ADJ = {
  70: 90, 71: 90, 72: 90, 73: 90, // 7부두: 안벽이 점 연결선과 직교
  84: 95, 65: 45,                 // 이격점(안벽선 제외 마커) — 실제 안벽 방향으로
  53: 80,                         // 5부두 서측 굴곡부 (52는 HEADING_COPY로 51과 동일)
  14: 90,                         // 1부두 동단 모서리
  20: 45, 32: 45, 33: 45,         // 모서리 선석 — 시계방향 45°
  60: 30, 64: -10, 82: 5,         // 6부두 남단·북단, 8부두 미세 보정
};
// 이웃 선석과 동일하게 맞추는 복사 규칙 (값 = 기준 선석번호) — 계산 후 후처리
const HEADING_COPY = { 52: 51 };        // 기울기 동일
const SPAN_COPY = { 19: 21, 65: 60 };   // 표시 길이 동일

// 내항 선석 레코드 + 부두별 안벽선(ENC 점 연결) 생성 → BERTHS 병합 / QUAYS_INNER 노출 ----
export const QUAYS_INNER = [];
function buildInnerBerths() {
  const out = [];
  for (const q of INNER_PIERS) {
    const nums = q.berths.filter((n) => ENC_BERTH[n]);
    const usable = nums.filter((n) => !(q.lineExclude || []).includes(n));
    // lineGroups 가 있으면 그룹마다 선을 끊는다(잔교 사이 개방수역을 가로지르지 않게).
    const groups = q.lineGroups || [usable];
    groups.forEach((g, gi) => {
      const pts = g.filter((n) => usable.includes(n) && ENC_BERTH[n]).map((n) => ENC_BERTH[n]);
      if (pts.length < 2) return;
      QUAYS_INNER.push({ id: groups.length > 1 ? `${q.id}-${gi + 1}` : q.id, pier: q.pier,
        pts, conf: q.conf, redevelopment: !!q.redevelopment });
    });
    nums.forEach((no, i) => {
      const here = ENC_BERTH[no];
      const prev = ENC_BERTH[nums[i - 1]];
      const next = ENC_BERTH[nums[i + 1]];
      const ref = next || prev || here;
      const ds = [prev, next].filter(Boolean).map((p) => distanceNM(here, p) * 1852);
      const spanM = Math.round(Math.min(280, Math.max(90, ds.length ? Math.min(...ds) : 180)));
      out.push({
        code: String(no), berthNo: no,
        name: `내항 ${q.pier}`, wharf: q.pier, terminal: `내항 (${q.cargo})`, zone: 'inner',
        lengthM: IPOC_LEN[no] || Math.round(q.lengthM / nums.length),
        depthM: q.depthM, maxDraftM: q.maxDraftM,
        operator: q.operator, types: q.types, cargo: q.cargo, conf: q.conf,
        redevelopment: !!q.redevelopment, inactive: (q.inactive || []).includes(no),
        lat: +here[0].toFixed(6), lon: +here[1].toFixed(6),
        heading: Math.round((bearing(here, ref) + (HEADING_ADJ[no] || 0) + 360) % 360),
        spanM,
      });
    });
  }
  // 후처리: 기준 선석의 heading/spanM 복사
  const byNo = Object.fromEntries(out.map((b) => [b.berthNo, b]));
  for (const [no, src] of Object.entries(HEADING_COPY)) if (byNo[no] && byNo[src]) byNo[no].heading = byNo[src].heading;
  for (const [no, src] of Object.entries(SPAN_COPY)) if (byNo[no] && byNo[src]) byNo[no].spanM = byNo[src].spanM;
  return out;
}
BERTHS.push(...buildInnerBerths());

// 접안 표시 오프셋 (선석코드 → [방향, 거리m]) ------------------------------------
// 안벽에 붙인 배를 '물 쪽'으로 얼마나 띄울지. 방향 -1 = heading−90° / +1 = heading+90° /
// 0 = 오프셋 없음(안벽점 그대로).
// ⚠ 종전에는 '분지 중앙 한 점'을 향하는 쪽을 물로 봤는데, 내항은 핑거피어가 많아
//    마주보는 안벽에서는 그 방향이 육지다 — 47선석 중 18개가 부두 위에 렌더됐다.
//    아래 값은 위성(Esri World Imagery) 픽셀을 선석마다 판독해 확정했다(육상 0건 검증).
//    10·11·16~19·40·41·51·63 은 양쪽 모두 육지로 판독돼(1부두 재개발 구역 등) 오프셋 0.
export const BERTH_WATER_OFFSET = {
  // [heading 대비 상대방위(도), 거리(m)]
  '12': [90, 30], '13': [90, 30], '14': [-90, 30], '15': [90, 30], '16': [64, 40],
  '20': [90, 30], '21': [90, 30], '22': [90, 30], '23': [90, 30], '24': [90, 30],
  '25': [90, 30], '26': [-90, 30], '30': [90, 30], '31': [90, 41], '32': [90, 30],
  '33': [90, 30], '34': [90, 30], '35': [90, 30], '36': [90, 30], '40': [64, 60],
  '41': [93, 60], '42': [90, 41], '43': [90, 41], '44': [-90, 41], '50': [90, 30],
  '51': [33, 60], '52': [90, 30], '53': [-90, 30], '60': [90, 30], '61': [90, 30],
  '62': [90, 30], '63': [66, 60], '64': [-90, 30], '65': [90, 19], '70': [-90, 30],
  '71': [-90, 30], '72': [90, 30], '73': [-90, 30], '80': [90, 30], '81': [90, 30],
  '82': [-90, 30], '84': [-90, 30],
};

// 현 위성영상 기준 '수역이 인접하지 않은' 선석 — 1부두 재개발 매립 구간(120~150m 내 수역 없음).
// 여기에 배를 그리면 매립지 한가운데에 선박이 뜬다 → 표시용 접안 배정에서 제외한다.
// (선석 자체는 ENC 공식 등재분이라 목록·간트에는 그대로 남는다)
export const LANDLOCKED_BERTHS = new Set(['10', '11', '17', '18', '19']);


/** 안벽점을 물 쪽으로 띄운 접안 표시 위치. 표 미등재면 안벽점을 그대로 쓴다. */
export function berthedPoint(berth) {
  const e = BERTH_WATER_OFFSET[berth.code];
  if (!e) return [berth.lat, berth.lon];
  return moveAlong([berth.lat, berth.lon], ((berth.heading || 0) + e[0] + 360) % 360, e[1] / 1852);
}

// 부두 운영 사진 매니페스트 (설계서 v2 · 결정 C) --------------------------
// 실제 사진 확보 시: 파일을 img/berths/{선석코드}.jpg 로 넣고 코드를 아래 Set에 추가.
// (팝업은 이 Set에 있는 선석만 <img>를 렌더 → 없는 파일 404 방지)
export const BERTH_PHOTOS = new Set([
  // '30', '31', ...   ← 사진 있는 선석코드
]);

// Anchorages (정박지) — representative areas; verify polygons on KHOA charts ---
export const ANCHORAGES = [
  { code: 'A-1', name: '제1정박지 (외항 대기)', lat: 37.4050, lon: 126.5150, radiusM: 2600,
    cap: '3만톤급', note: '외항 접근수로 북측 대기 정박지', conf: 'low' },
  { code: 'A-2', name: '팔미도 정박지', lat: 37.3620, lon: 126.5060, radiusM: 2400,
    cap: '5만톤급', note: '팔미도 등대 인근 · 제1항로 기점', conf: 'low' },
  { code: 'Q-1', name: '검역 정박지', lat: 37.4250, lon: 126.5300, radiusM: 1700,
    cap: '1만톤급', note: '검역(quarantine) 대기 구역', conf: 'low' },
  { code: 'N-1', name: '신항 대기정박지', lat: 37.3180, lon: 126.5720, radiusM: 2200,
    cap: '12만톤급', note: '신항 컨테이너선 접안·조석 대기', conf: 'low' },
  // 종전 37.4650,126.5450 은 영종도 갯벌(간출지) — 위성 판독으로 200m 남서 수역으로 보정.
  { code: 'B-1', name: '북항 대기정박지', lat: 37.4636, lon: 126.5465, radiusM: 1800,
    cap: '5만톤급', note: '북항 벌크선 대기 (스파이크 관리 대상)', conf: 'low' },
];

// Lock gate (내항 갑문) — HIGH confidence (OSM lock ways) ----------------------
export const LOCK_GATE = {
  name: '인천항 갑문 (내항)', lat: 37.4656, lon: 126.6026,
  chambers: [
    { id: '대갑문', class: '50,000 DWT', note: '대형 선박용' },
    { id: '소갑문', class: '10,000 DWT', note: '소형 선박용' },
  ],
  note: '조차 ~9m를 극복해 내항 수위를 일정하게 유지. 고조 전후로 통과 슬롯 운영(1974~).',
};

// Main fairway / channel (제1항로) for context + inbound/outbound animation -----
// Palmido lighthouse (37.3587,126.5115) → 남항/내항 접근.
export const CHANNEL = [
  [37.3605, 126.5115], // 팔미도 서측 수역 (등대 자체는 섬이라 200m 서측으로)
  [37.3900, 126.5450],
  [37.4150, 126.5700],
  [37.4350, 126.5800], // 남항 서측 개방수역
  [37.4550, 126.5830],
  [37.4655, 126.5900], // 갑문 정서측
  [37.4655, 126.5990], // 갑문 외측 접근수역 (갑문 37.4656,126.6026 정면)
];
// ⚠ 이 폴리라인은 지도에 그려지지 않고 입출항 선박 애니메이션 경로로만 쓰인다.
//   종전 경로는 팔미도(섬)·연안분기·갑문접근 3개 노드와 여러 구간이 육상이라 배가 시가지·
//   매립지 위에 렌더됐다. 연안부두 잔교 밀집구역을 피해 서측 개방수역으로 우회하고,
//   위성 픽셀 판독으로 '모든 노드 + 구간 20/40/60/80% 지점'이 수역임을 검증했다.
// New Port branch (신항 접근수로)
export const CHANNEL_NEW = [
  [37.3587, 126.5115],
  [37.3450, 126.5600],
  [37.3400, 126.6100],
  [37.3420, 126.6300], // 신항 안벽 앞
];

// KHOA tide station (조위관측소) --------------------------------------------
export const TIDE_STATION = {
  obsPostId: 'DT_0001', name: '인천 조위관측소', lat: 37.4517, lon: 126.5924,
  meanRangeM: 6.9, springRangeM: 9.3, datumNote: '약최저저조면(DL) 기준',
};

// Berth lookup helpers -------------------------------------------------------
export const berthByCode = Object.fromEntries(BERTHS.map((b) => [b.code, b]));
export const zoneById = Object.fromEntries(ZONES.map((z) => [z.id, z]));
export const berthsInZone = (zoneId) => BERTHS.filter((b) => b.zone === zoneId);
