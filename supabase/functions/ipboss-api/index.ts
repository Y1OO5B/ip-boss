// ============================================================================
// IP-BOSS · Edge Function ── api.js 계약을 Supabase 에서 구현 (Phase D-2 라이브 전환)
// ----------------------------------------------------------------------------
// 배포:  supabase functions deploy ipboss-api --no-verify-jwt
// ----------------------------------------------------------------------------
// 데이터 출처 정책 (엔드포인트별)
//   /facilities  → berths 테이블
//   /tide        → tide_extremes(실측 만조) + 만조에 앵커링한 조위곡선 모델
//   /lock-gate   → 실측 만조 기반 통항창 + lock_slots(실제 갑문통과) → passages
//   /berth-plan  → assignments(collector 적재 실적) + berths 조인
//   그 외        → snapshot_scene(모의 장면, captured_at 기준 현재로 시프트)
//
// 폴백 원칙: 실테이블 결과가 비면 자동으로 snapshot 으로 되돌린다(빈 화면 방지).
//   ?source=live     → 폴백 없이 실데이터만(디버깅용, 비면 빈 응답)
//   ?source=snapshot → 무조건 스냅샷(데모 복구용)
//   기본(auto)       → 실데이터 우선, 없으면 스냅샷
// 관측: GET /health 로 테이블별 행수·최신시각·현재 모드를 확인.
// ============================================================================

import { handleWorkflow } from "./workflow.ts";

const SB_URL = Deno.env.get("SUPABASE_URL")!;
const SB_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

const CORS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  // ⚠ 새 메서드·헤더를 쓰기 시작하면 여기도 같이 늘려야 한다. 빠지면 브라우저가
  //   본 요청 자체를 보내지 않아 **서버 로그에도 흔적이 없다** — 서버 코드가 멀쩡한데
  //   기능만 죽는다. 실제로 PATCH(신청서 수정)와 x-file-type(첨부 업로드)이 빠져 있어
  //   두 기능이 배포본에서 한 번도 동작하지 못했다(curl 검증은 프리플라이트를 안 탄다).
  "Access-Control-Allow-Methods": "GET,POST,PATCH,DELETE,OPTIONS",
  "Access-Control-Allow-Headers": "authorization,content-type,accept,apikey,x-file-type",
  // 배열 응답(/berth-plan·/vessels·/applicants)은 본문에 출처를 실을 수 없다 → 헤더로 알린다.
  // 브라우저가 읽으려면 반드시 노출 목록에 있어야 한다.
  "Access-Control-Expose-Headers": "X-IPBOSS-Source",
};
const json = (data: unknown, status = 200, source?: "live" | "snapshot") =>
  new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json", ...CORS,
      ...(source ? { "X-IPBOSS-Source": source } : {}),
    },
  });

async function pg(path: string) {
  const r = await fetch(`${SB_URL}/rest/v1/${path}`, {
    headers: { apikey: SB_KEY, authorization: `Bearer ${SB_KEY}` },
  });
  if (!r.ok) throw new Error(`pg ${path} → ${r.status}`);
  return r.json();
}
async function pgCount(table: string): Promise<number> {
  const r = await fetch(`${SB_URL}/rest/v1/${table}?select=*&limit=1`, {
    headers: { apikey: SB_KEY, authorization: `Bearer ${SB_KEY}`, Prefer: "count=exact" },
  });
  const cr = r.headers.get("content-range") || "";      // 예: '0-0/931'
  const n = Number(cr.split("/")[1]);
  return Number.isFinite(n) ? n : -1;
}

// ── 시간 유틸 (Edge 런타임은 UTC — 화면의 '하루'는 KST 기준이어야 한다) ──────
const H = 3600000, KST = 9 * H, DAY = 24 * H;
const kstDayStart = (ms: number) => Math.floor((ms + KST) / DAY) * DAY - KST;

// snapshot payload 내부 ISO 문자열을 현재로 이동
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;
function shift(v: unknown, delta: number): unknown {
  if (typeof v === "string" && ISO.test(v)) return new Date(Date.parse(v) + delta).toISOString();
  if (Array.isArray(v)) return v.map((x) => shift(x, delta));
  if (v && typeof v === "object") {
    const o: Record<string, unknown> = {};
    for (const k in v as Record<string, unknown>) o[k] = shift((v as Record<string, unknown>)[k], delta);
    return o;
  }
  return v;
}
async function snapshot(ep: string): Promise<unknown | null> {
  const rows = await pg(`snapshot_scene?key=eq.${encodeURIComponent(ep)}&select=payload,captured_at`);
  if (!rows.length) return null;
  const { payload, captured_at } = rows[0] as { payload: unknown; captured_at: string };
  return shift(payload, Date.now() - Date.parse(captured_at));
}

// ── 선석 ────────────────────────────────────────────────────────────────────
const BERTH_MAP: Record<string, string> = {
  length_m: "lengthM", depth_m: "depthM", max_draft_m: "maxDraftM", span_m: "spanM",
};
function berthToApp(b: Record<string, unknown>) {
  const o: Record<string, unknown> = {};
  for (const k in b) {
    if (k === "geom" || k === "updated_at") continue;
    o[BERTH_MAP[k] || k] = b[k];
  }
  return o;
}
let berthCache: Record<string, Record<string, unknown>> | null = null;
async function berthIndex() {
  if (!berthCache) {
    const rows = await pg("berths?select=code,name,terminal,zone,types,cargo,lat,lon,heading,length_m,depth_m,max_draft_m") as Record<string, unknown>[];
    berthCache = Object.fromEntries(rows.map((b) => [String(b.code), b]));
  }
  return berthCache;
}

// ── /tide ───────────────────────────────────────────────────────────────────
const TIDE_STATION = {
  obsPostId: "DT_0001", name: "인천 조위관측소", lat: 37.4517, lon: 126.5924,
  meanRangeM: 6.9, springRangeM: 9.3, datumNote: "약최저저조면(DL) 기준",
};
// 공개 API(IPA 갑문 조석표)는 '만조'만 제공한다. 저조 실측이 없어 곡선의 골은 모델값이다.
const LOW_CM = 60;            // 인천 대조기 저조 근사(DL 기준). 곡선 형상 전용.
const M2_H = 12.42;           // 주태음반일주조 주기

type High = { t: number; cm: number };
/** 실측 만조에 앵커링한 조위 곡선: 두 만조 사이를 1주기 코사인으로 잇는다. */
function levelAt(ts: number, highs: High[]): number {
  if (!highs.length) return LOW_CM;
  let i = -1;
  for (let k = 0; k < highs.length - 1; k++) if (highs[k].t <= ts && ts < highs[k + 1].t) { i = k; break; }
  if (i >= 0) {
    const a = highs[i], b = highs[i + 1];
    const u = (ts - a.t) / (b.t - a.t);                    // 0=만조 → 1=다음 만조
    const peak = a.cm + (b.cm - a.cm) * u;
    return LOW_CM + (peak - LOW_CM) * (1 + Math.cos(2 * Math.PI * u)) / 2;
  }
  const near = ts < highs[0].t ? highs[0] : highs[highs.length - 1];   // 구간 밖 = 주기 외삽
  const u = (ts - near.t) / (M2_H * H);
  return LOW_CM + (near.cm - LOW_CM) * (1 + Math.cos(2 * Math.PI * u)) / 2;
}

async function highsBetween(fromMs: number, toMs: number): Promise<High[]> {
  const q = `tide_extremes?select=tph_time,tph_level_cm,hl_code&hl_code=eq.H`
    + `&tph_time=gte.${new Date(fromMs).toISOString()}&tph_time=lte.${new Date(toMs).toISOString()}`
    + `&order=tph_time.asc`;
  const rows = await pg(q) as Record<string, unknown>[];
  return rows.map((r) => ({ t: Date.parse(String(r.tph_time)), cm: Number(r.tph_level_cm) }))
             .filter((h) => Number.isFinite(h.t) && Number.isFinite(h.cm));
}

async function tideLive(atMs: number) {
  const day0 = kstDayStart(atMs);
  const highs = await highsBetween(day0 - DAY, day0 + 2 * DAY);   // 하루 양옆까지 브래킷 확보
  if (!highs.length) return null;
  const series: { recordTime: string; tideLevelCm: number }[] = [];
  for (let m = 0; m <= 1440; m += 20) {
    const ts = day0 + m * 60000;
    series.push({ recordTime: new Date(ts).toISOString(), tideLevelCm: Math.round(levelAt(ts, highs)) });
  }
  const extremes = highs.filter((h) => h.t >= day0 && h.t < day0 + DAY)
    .map((h) => ({ tphTime: new Date(h.t).toISOString(), tphLevelCm: Math.round(h.cm), hlCode: "H" }));
  return {
    station: TIDE_STATION, series, extremes,
    nowLevelCm: Math.round(levelAt(atMs, highs)), nowTime: new Date(atMs).toISOString(),
    // 출처 표기(프론트는 무시) — 만조는 실측, 곡선의 골은 모델.
    sources: { extremes: "live:IPA 갑문 조석표(만조)", series: "model:만조 앵커 코사인", lowWater: "modeled" },
  };
}

// ── /lock-gate ──────────────────────────────────────────────────────────────
async function lockGateLive(atMs: number) {
  const day0 = kstDayStart(atMs);
  const highs = await highsBetween(day0 - DAY, day0 + 2 * DAY);
  const dayHighs = highs.filter((h) => h.t >= day0 && h.t < day0 + 2 * DAY);   // 오늘+내일(다음 통항창 확보)

  // 실제 갑문 통과 기록(선박 단위) — 마이그레이션 전이면 확장 컬럼이 없으므로 실패해도 무시.
  let transits: Record<string, unknown>[] = [];
  try {
    transits = await pg(`lock_slots?select=*&order=open_at.asc`
      + `&open_at=gte.${new Date(day0 - DAY).toISOString()}`
      + `&open_at=lte.${new Date(day0 + 2 * DAY).toISOString()}`) as Record<string, unknown>[];
  } catch { /* 테이블/컬럼 미비 → passages 비움 */ }

  if (!dayHighs.length && !transits.length) return null;

  const slots = dayHighs.map((h, i) => {
    const openAt = h.t - 3 * H, closeAt = h.t + 3 * H;
    const within = transits.filter((x) => {
      const t = Date.parse(String(x.open_at));
      return Number.isFinite(t) && t >= openAt && t <= closeAt;
    });
    return {
      slotId: `LG-${new Date(h.t).toISOString().slice(0, 13)}`,
      openAt: new Date(openAt).toISOString(), closeAt: new Date(closeAt).toISOString(),
      highTideAt: new Date(h.t).toISOString(), highTideCm: Math.round(h.cm),
      inCount: within.filter((x) => x.direction === "입거").length,
      outCount: within.filter((x) => x.direction === "출거").length,
      status: atMs >= openAt && atMs <= closeAt ? "open" : (atMs < openAt ? "scheduled" : "closed"),
    };
  });

  // 선명은 lock_slots 에 없다(원문이 등록번호) → vessels.call_sign 조인으로 해결.
  const berths = await berthIndex();
  const signs = [...new Set(transits.map((x) => x.call_sign).filter(Boolean))] as string[];
  let nameBySign: Record<string, { name?: string; gt?: number }> = {};
  if (signs.length) {
    const list = signs.map((s) => `"${s}"`).join(",");
    try {
      const vs = await pg(`vessels?select=call_sign,vessel_name,gt&call_sign=in.(${encodeURIComponent(list)})`) as Record<string, unknown>[];
      nameBySign = Object.fromEntries(vs.map((v) => [String(v.call_sign), { name: v.vessel_name as string, gt: Number(v.gt) }]));
    } catch { /* 조인 실패는 치명적이지 않음 */ }
  }
  // ⚠ transits 는 open_at ASC 로 조회되고 조회창 자체가 -1d~+2d 라 48h 필터가 항상 참이었다.
  //   그대로 slice(0,12) 하면 늘 '가장 오래된 12건'이 남아 다가오는 통과가 잘려 나간다.
  //   → 시각 기준으로 다시 정렬해 '지금에 가까운 것'부터 자른다(과거는 최근 12h 만).
  const tOf = (x: Record<string, unknown>) => Date.parse(String(x.io_at ?? x.open_at));
  // 공개 갑문자료는 하루 이상 지연되므로 '앞으로만' 보면 표가 비어 버린다.
  // → 시각창은 넉넉히 두되(-48h~), **지금에 가까운 순으로 12건을 고른 뒤** 시간순으로 표시한다.
  const passages = transits
    // 호출부호가 없는 행은 배를 특정할 수 없다 → 표에 '-' 빈 줄로 늘어서느니 제외한다.
    .filter((x) => x.call_sign && Number.isFinite(tOf(x)))
    .filter((x) => tOf(x) >= atMs - 48 * H)
    .sort((a, b) => Math.abs(tOf(a) - atMs) - Math.abs(tOf(b) - atMs))
    .slice(0, 12)
    .sort((a, b) => tOf(a) - tOf(b))
    .map((x, i) => {
      const cs = String(x.call_sign ?? "");
      const v = nameBySign[cs] || {};
      const bc = String(x.berth_code ?? "");
      return {
        seq: i + 1,
        vesselName: v.name || cs || "-", callSign: cs || null,
        direction: (x.direction as string) || null,
        // GT 를 모르면 갑문 등급도 모른다. Number(null)===0 이라 그대로 두면 전부 '소갑문'이 된다.
        chamber: v.gt == null ? null : (Number(v.gt) > 20000 ? "대갑문" : "소갑문"),
        scheduledAt: (x.io_at as string) || (x.open_at as string),
        berthName: (berths[bc]?.name as string) || (bc ? `${bc}선석` : null),
      };
    });
  return { slots, passages, sources: { slots: "live:실측 만조 ±3h", passages: "live:갑문 통과기록" } };
}

// ── /berth-plan ─────────────────────────────────────────────────────────────
// 선종별 하역률(t/h) — mockBackend 와 동일 상수. 공개 API 가 선종을 주지 않아 선석 용도로 대체 추정.
// 간트 가시창(js/views/berthPlan.js: WINDOW_BACK 12h · WINDOW_FWD 72h)과 동일하게 맞춘다.
// 이 창에 '보이는' 막대가 이보다 적으면 스냅샷 폴백(?source=live 로 진실 확인 가능).
const GANTT_BACK_H = 12, GANTT_FWD_H = 72;
const MIN_LIVE_PLAN = 1;
// 총 정박시간은 하역시간보다 길다(접이안·검수·서류). 실제 출항정보가 없을 때의 최소 체류 가정.
const MIN_STAY_H = 12;
// 출항정보가 없고 접안한 지 이보다 오래된 배는 '지금 접안 중'으로 보지 않는다(유령 마커 방지).
const STALE_STAY_H = 72;

/** assign_id 앞 세그먼트(호출부호)로 vessels 입출항 신고를 끌어온다. */
async function vesselsBySign(rows: Record<string, unknown>[]) {
  const signs = [...new Set(rows.map((a) => String(a.assign_id ?? "").split("-")[0]).filter(Boolean))];
  if (!signs.length) return {} as Record<string, Record<string, unknown>>;
  try {
    const list = signs.map((x) => `"${x}"`).join(",");
    const vs = await pg(`vessels?select=call_sign,vessel_name,gt,flag_code,eta,etd&call_sign=in.(${encodeURIComponent(list)})`) as Record<string, unknown>[];
    return Object.fromEntries(vs.map((v) => [String(v.call_sign), v]));
  } catch { return {} as Record<string, Record<string, unknown>>; }
}
/** 접안 종료시각: 실제 출항 > 입출항신고 ETD > 추정(하역시간, 최소 MIN_STAY_H). */
function endOf(a: Record<string, unknown>, berth: Record<string, unknown>, v: Record<string, unknown>, start: number) {
  if (a.unberthing_dt) return { end: Date.parse(String(a.unberthing_dt)), est: false };
  // vessels 행은 호출부호로만 찾은 것이라 '같은 배의 다른 항차'일 수 있다. 그대로 쓰면
  // 몇 달 뒤 출항시각이 붙어 유령 접안 마커·가짜 선석충돌이 생긴다.
  // → 그 신고의 입항시각(eta)이 이 배정의 접안시각과 ±36h 안일 때만 동일 항차로 보고 채택.
  const declared = v?.etd ? Date.parse(String(v.etd)) : NaN;
  const eta = v?.eta ? Date.parse(String(v.eta)) : NaN;
  const sameVoyage = Number.isFinite(eta) && Math.abs(eta - start) <= 36 * H;
  if (sameVoyage && Number.isFinite(declared) && declared > start && declared - start <= 30 * DAY) {
    return { end: declared, est: false };
  }
  const qty = a.cargo_qty == null ? null : Number(a.cargo_qty);
  const ops = a.ops_hours == null ? estOpsHours(qty, berth?.types) : Number(a.ops_hours);
  return { end: start + Math.max(MIN_STAY_H, ops) * H, est: true };
}
const RATE: Record<string, number> = { bulk: 800, general: 450, carcarrier: 700, container: 600 };
/** 하역시간 추정: 공개 API 는 종료시각을 주지 않는다 → 화물량·선석용도 기반 근사(막대 길이 전용). */
function estOpsHours(cargoQty: number | null, types: unknown): number {
  const t = Array.isArray(types) && types.length ? String(types[0]) : "general";
  const rate = RATE[t] ?? 450;
  if (!cargoQty || !Number.isFinite(cargoQty) || cargoQty <= 0) return 12;
  return Math.min(48, Math.max(3, Math.round(cargoQty / rate) + 3));   // 접이안·준비 3h 가산
}
async function berthPlanLive(atMs: number) {
  const from = new Date(atMs - 2 * DAY).toISOString();     // 가시창(-12h)보다 넉넉히: 진행 중인 막대 포함
  const to = new Date(atMs + 5 * DAY).toISOString();       // 가시창(+72h)보다 넉넉히
  const rows = await pg(`assignments?select=*&berthing_dt=gte.${from}&berthing_dt=lte.${to}`
    + `&order=berthing_dt.asc&limit=500`) as Record<string, unknown>[];
  if (!rows.length) return null;
  const berths = await berthIndex();
  const vmap = await vesselsBySign(rows);
  // 같은 선석의 '다음 항차' 접안시각 — 추정 막대가 다음 배를 침범하지 않도록 상한으로 쓴다.
  const nextAtBerth = new Map<string, number>();
  const byBerth: Record<string, number[]> = {};
  for (const a of rows) {
    const bc = String(a.berth_code ?? ""); const t = Date.parse(String(a.berthing_dt));
    if (bc && Number.isFinite(t)) (byBerth[bc] ||= []).push(t);
  }
  for (const bc in byBerth) {
    const list = byBerth[bc].sort((x, y) => x - y);
    for (let i = 0; i < list.length - 1; i++) nextAtBerth.set(`${bc}@${list[i]}`, list[i + 1]);
  }
  const out = rows.map((a) => {
    const start = Date.parse(String(a.berthing_dt));
    const qty = a.cargo_qty == null ? null : Number(a.cargo_qty);
    const b = berths[String(a.berth_code ?? "")] || {};
    const cs0 = String(a.assign_id ?? "").split("-")[0];
    const r = endOf(a, b, vmap[cs0] || {}, start);
    const ops = Math.max(1, Math.round((r.end - start) / H));
    const nxt = nextAtBerth.get(`${String(a.berth_code ?? "")}@${start}`);
    let end = r.end;
    if (r.est && nxt) end = Math.min(end, nxt);                       // 추정 막대만 다음 항차 침범 방지
    if (end <= start) end = start + H;
    return {
      assignId: a.assign_id, berthCode: a.berth_code,
      berthName: b.name ?? null, terminal: b.terminal ?? null,
      mmsi: a.mmsi ?? null, vesselId: a.vessel_id ?? null, vesselName: a.vessel_name ?? "미상",
      // 공개 API 는 선종을 주지 않는다 → 선석 용도(berths.types)로 대체(표시·색상용).
      type: a.type ?? (Array.isArray(b.types) && b.types.length ? String(b.types[0]) : null),
      shipTypeCategory: null,
      loa: a.loa == null ? null : Number(a.loa), beam: a.beam == null ? null : Number(a.beam),
      draft: a.draft == null ? null : Number(a.draft),
      gt: a.gt == null ? null : Number(a.gt), dwt: a.dwt == null ? null : Number(a.dwt),
      flagCode: null, agentName: null, cargo: a.cargo ?? (b.cargo as string) ?? null, cargoQty: qty, opsHours: ops,
      berthingDateTime: new Date(start).toISOString(),
      unberthingDateTime: new Date(end).toISOString(),
      status: (a.status as string) || "접안", kind: (a.kind as string) || "actual",
      estimatedEnd: r.est,                   // 종료시각이 추정치임을 표기(프론트는 무시)
    };
  });
  // 가시창과 겹치는 막대만 세어 폴백 판정(창 밖 과거 행이 많아도 '라이브'로 오판하지 않게)
  const winA = atMs - GANTT_BACK_H * H, winB = atMs + GANTT_FWD_H * H;
  const visible = out.filter((a) => {
    const s0 = Date.parse(a.berthingDateTime), e0 = Date.parse(a.unberthingDateTime);
    return e0 >= winA && s0 <= winB;
  }).length;
  return visible >= MIN_LIVE_PLAN ? out : null;
}

// ── /vessels ────────────────────────────────────────────────────────────────
// 공개 API 에는 AIS 좌표가 없다. 대신 '지금 접안 중인 배'를 배정된 선석 좌표에 세운다.
// (정박 대기·항행 중 선박은 위치를 알 수 없어 표시하지 않는다 — 지도에는 접안선만.)
const RAD = Math.PI / 180, NM_M = 1852;
function moveAlong(p: [number, number], brg: number, meters: number): [number, number] {
  const R = 6371000, d = meters / R, t = brg * RAD;
  const la1 = p[0] * RAD, lo1 = p[1] * RAD;
  const la2 = Math.asin(Math.sin(la1) * Math.cos(d) + Math.cos(la1) * Math.sin(d) * Math.cos(t));
  const lo2 = lo1 + Math.atan2(Math.sin(t) * Math.sin(d) * Math.cos(la1), Math.cos(d) - Math.sin(la1) * Math.sin(la2));
  return [la2 / RAD, lo2 / RAD];
}
// 접안 표시 오프셋 (선석코드 → [방향, 거리m]) — js/data/facilities.js BERTH_WATER_OFFSET 과 동일.
// ⚠ 분지 중앙 한 점을 물로 보는 방식은 내항 핑거피어에서 47선석 중 18개를 부두 위에 올린다.
//   아래 값은 위성 픽셀 판독으로 선석마다 확정(육상 0건 검증). 0 이면 안벽점 그대로.
const WATER_OFFSET: Record<string, [number, number]> = {
  // [heading 대비 상대방위(도), 거리(m)] — js/data/facilities.js BERTH_WATER_OFFSET 과 동일
  "12": [90, 30], "13": [90, 30], "14": [-90, 30], "15": [90, 30], "16": [64, 40],
  "20": [90, 30], "21": [90, 30], "22": [90, 30], "23": [90, 30], "24": [90, 30],
  "25": [90, 30], "26": [-90, 30], "30": [90, 30], "31": [90, 41], "32": [90, 30],
  "33": [90, 30], "34": [90, 30], "35": [90, 30], "36": [90, 30], "40": [64, 60],
  "41": [93, 60], "42": [90, 41], "43": [90, 41], "44": [-90, 41], "50": [90, 30],
  "51": [33, 60], "52": [90, 30], "53": [-90, 30], "60": [90, 30], "61": [90, 30],
  "62": [90, 30], "63": [66, 60], "64": [-90, 30], "65": [90, 19], "70": [-90, 30],
  "71": [-90, 30], "72": [90, 30], "73": [-90, 30], "80": [90, 30], "81": [90, 30],
  "82": [-90, 30], "84": [-90, 30],
};
// 1부두 재개발 매립 구간 — 인접 수역이 없어 선박을 그리면 매립지 위에 뜬다(표시에서 제외).
const LANDLOCKED = new Set(["10", "11", "17", "18", "19"]);

/** 안벽점을 물 쪽으로 띄운 접안 표시 위치. 표 미등재/0 이면 안벽점 그대로. */
function berthedPosition(b: Record<string, unknown>): [number, number] {
  const p: [number, number] = [Number(b.lat), Number(b.lon)];
  const e = WATER_OFFSET[String(b.code ?? "")];
  if (!e) return p;
  return moveAlong(p, ((Number(b.heading) || 0) + e[0] + 360) % 360, e[1]);
}

async function vesselsLive(atMs: number) {
  const rows = await pg(`assignments?select=*&berthing_dt=gte.${new Date(atMs - 10 * DAY).toISOString()}`
    + `&berthing_dt=lte.${new Date(atMs).toISOString()}&order=berthing_dt.asc&limit=500`) as Record<string, unknown>[];
  if (!rows.length) return null;
  const berths = await berthIndex();
  const vByCs = await vesselsBySign(rows);   // 선명·GT·국적·실제 ETD 보강

  const out: Record<string, unknown>[] = [];
  for (const a of rows) {
    const bc = String(a.berth_code ?? "");
    if (LANDLOCKED.has(bc)) continue;                            // 매립 구간 — 지도 표시 제외
    const b = berths[bc];
    if (!b || !Number.isFinite(Number(b.lat))) continue;         // 좌표 없는 선석은 건너뜀
    const start = Date.parse(String(a.berthing_dt));
    if (!Number.isFinite(start) || start > atMs) continue;         // 아직 도착 전
    const cs = String(a.assign_id ?? "").split("-")[0];
    const v = vByCs[cs] || {};
    const qty = a.cargo_qty == null ? null : Number(a.cargo_qty);
    const { end, est } = endOf(a, b, v, start);
    if (end < atMs) continue;                                      // 출항함
    if (est && atMs - start > STALE_STAY_H * H) continue;           // 출항정보 없이 오래된 건 제외
    const [lat, lon] = berthedPosition(b);
    const h = Number(b.heading) || 0;
    const types = Array.isArray(b.types) ? b.types : [];
    out.push({
      // mmsi 는 마커 식별키로만 쓰인다(공개 API 에 실제 MMSI 없음) → 항차키를 넣고
      // imo 는 비워 둔다. 팝업은 imo 가 없으면 호출부호를 표기한다.
      mmsi: a.assign_id, imo: null, callSign: cs || null,
      vesselId: a.assign_id,
      shipName: (a.vessel_name as string) || (v.vessel_name as string) || cs || "미상",
      type: (a.type as string) || (types.length ? String(types[0]) : "general"),
      lat: +lat.toFixed(6), lon: +lon.toFixed(6),
      heading: (h + 180) % 360, cog: (h + 180) % 360, sog: 0, navStatus: 5,
      status: "berthed", role: "berthed",
      berthCode: a.berth_code, berthName: b.name ?? null,
      loa: a.loa == null ? null : Number(a.loa), beam: a.beam == null ? null : Number(a.beam),
      draught: a.draft == null ? null : Number(a.draft),
      gt: a.gt != null ? Number(a.gt) : (v.gt != null ? Number(v.gt) : null),
      flagCode: (v.flag_code as string) || null, agentName: null,
      cargo: (a.cargo as string) || (b.cargo as string) || null, cargoQty: qty,
      atb: new Date(start).toISOString(),
      etd: new Date(end).toISOString(),
      estimatedEtd: est,
    });
  }
  return out.length ? out : null;
}

// ── /applicants ─────────────────────────────────────────────────────────────
// 선석사용 신청 폼의 '신청 대상 선박' 목록. 최근 입출항 신고(vessels)를 기본으로,
// 같은 호출부호의 최근 배정(assignments)에서 제원(LOA·폭·흘수·화물)을 보강한다.
// 반환 형태는 데모 픽스처(DEMO_VESSELS)와 동일한 키를 써서 화면이 그대로 재사용된다.
async function applicantsLive(atMs: number) {
  const vs = await pg("vessels?select=call_sign,vessel_name,gt,flag_code,eta,etd"
    + "&order=eta.desc.nullslast&limit=60") as Record<string, unknown>[];
  if (!vs.length) return null;
  let spec: Record<string, Record<string, unknown>> = {};
  try {
    const asg = await pg("assignments?select=assign_id,berth_code,vessel_name,loa,beam,draft,cargo,cargo_qty,berthing_dt"
      + "&order=berthing_dt.desc&limit=500") as Record<string, unknown>[];
    for (const a of asg) {                       // 최신 배정이 먼저 오므로 첫 건만 채택
      const cs = String(a.assign_id ?? "").split("-")[0];
      if (cs && !spec[cs]) spec[cs] = a;
    }
  } catch { spec = {}; }

  const out = vs.map((v) => {
    const cs = String(v.call_sign ?? "");
    const a = spec[cs] || {};
    return {
      id: cs || String(v.vessel_name ?? ""),
      name: (v.vessel_name as string) || (a.vessel_name as string) || cs,
      callSign: cs || null,
      flag: (v.flag_code as string) || null,
      grossTon: v.gt == null ? null : Number(v.gt),
      loa: a.loa == null ? null : Number(a.loa),
      beam: a.beam == null ? null : Number(a.beam),
      draft: a.draft == null ? null : Number(a.draft),
      dwt: null,                                  // 공개 API 미제공
      operator: null,                             // 대리점 정보 없음
      cargo: (a.cargo as string) || null,
      berth: (a.berth_code as string) || null,    // 직전 배정 선석 = 희망 선석 기본값
      etb: (v.eta as string) || (a.berthing_dt as string) || null,
      hasSpec: a.loa != null && a.draft != null,  // 적합성 검증 가능 여부
    };
  });
  // 제원이 있는 선박(검증 가능)을 앞으로 — 폼에서 바로 쓸 수 있게
  out.sort((x, y) => Number(y.hasSpec) - Number(x.hasSpec));
  return out;
}

// ── 라우팅 ──────────────────────────────────────────────────────────────────
const OBJ_ENDPOINTS = new Set(["tide", "lock-gate", "weather", "kpis", "extras"]);
/** 라이브 결과가 '내보낼 것이 없는' 상태인가 — null/빈배열/키 없는 객체. */
function isEmptyPayload(v: unknown): boolean {
  if (v === null || v === undefined) return true;
  if (Array.isArray(v)) return v.length === 0;
  if (typeof v === "object") return Object.keys(v as object).length === 0;
  return false;
}
const LIVE: Record<string, (atMs: number) => Promise<unknown | null>> = {
  "tide": tideLive, "lock-gate": lockGateLive, "berth-plan": berthPlanLive, "vessels": vesselsLive, "applicants": applicantsLive,
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  const url = new URL(req.url);
  const seg = url.pathname.replace(/^\/ipboss-api/, "").replace(/^\//, "").split("/").filter(Boolean);
  const ep = seg[0] || "";
  const mode = (url.searchParams.get("source") || "auto").toLowerCase();
  const atMs = Date.parse(url.searchParams.get("at") || "") || Date.now();
  try {
    if (ep === "") return json({ ok: true, service: "ipboss-api" });

    // 신청·승인 워크플로(인증 필요). 해당 경로가 아니면 null 을 돌려 기존 라우팅으로 넘어간다.
    if (["auth", "applications", "lock-assignments", "notifications"].includes(ep)) {
      const res = await handleWorkflow(req, seg, json);
      if (res) return res;
    }

    if (ep === "health") {
      const tables = ["berths", "vessels", "assignments", "tide_extremes", "lock_slots", "snapshot_scene"];
      const counts: Record<string, number> = {};
      for (const t of tables) counts[t] = await pgCount(t);

      // 워크플로 테이블은 마이그레이션 7~10 이 안 돌면 아예 없다. 개수 대신
      // '있다/없다' 를 알려 줘서 배포 누락을 여기서 잡을 수 있게 한다.
      const wf: Record<string, string> = {};
      for (const t of ["app_users", "berth_applications", "application_approvals",
                       "lock_assignments", "application_files", "app_notifications"]) {
        try { wf[t] = `${await pgCount(t)}행`; } catch { wf[t] = "없음 — 마이그레이션 필요"; }
      }
      const latest = async (t: string, col: string) => {
        try {
          const r = await pg(`${t}?select=${col}&order=${col}.desc&limit=1`) as Record<string, unknown>[];
          return r.length ? r[0][col] : null;
        } catch { return null; }
      };
      return json({
        ok: true, now: new Date().toISOString(), counts, workflow: wf,
        latest: {
          assignments_berthing_dt: await latest("assignments", "berthing_dt"),
          tide_extremes_tph_time: await latest("tide_extremes", "tph_time"),
          lock_slots_open_at: await latest("lock_slots", "open_at"),
          vessels_eta: await latest("vessels", "eta"),
        },
        live_endpoints: Object.keys(LIVE),
        serving: await (async () => {
          const out: Record<string, string> = {};
          for (const k of Object.keys(LIVE)) {
            try {
              const v = await LIVE[k](Date.now());
              out[k] = isEmptyPayload(v) ? "snapshot(폴백)" : "live";
            } catch { out[k] = "error→snapshot"; }
          }
          return out;
        })(),
        note: "live 엔드포인트는 데이터가 없으면 snapshot 으로 자동 폴백(?source=live 로 강제 확인)",
      });
    }

    // 쓰기(데모): 계획 편집은 프론트 localStorage 보관 → ack. 실배정 쓰기는 별도 설계 필요.
    // ⚠ 배정현황 간트의 편집은 **브라우저 안에서만** 산다. 실제 배정은 신청→결재를
    //   거친 berth_applications / lock_assignments 가 정본이다. 예전에는 저장하지도
    //   않으면서 {ok:true, local:false} 를 돌려줘 '서버에 저장됐다'고 말하고 있었다.
    if (ep === "berth-plan" && (req.method === "POST" || req.method === "DELETE")) {
      return json({ ok: true, persisted: false,
        note: "가안 보드입니다. 실제 배정은 선석신청 → 결재를 거칩니다." });
    }

    if (ep === "facilities") {
      const rows = await pg("berths?select=*");
      return json((rows as Record<string, unknown>[]).map(berthToApp));
    }

    if (LIVE[ep] && mode !== "snapshot") {
      let live: unknown | null = null;
      try {
        live = await LIVE[ep](atMs);
      } catch (e) {
        // 라이브 경로 버그로 멀쩡한 스냅샷까지 죽이지 않는다(종전에는 500 이었다).
        // 조용히 넘기지 않도록 함수 로그에는 남긴다 — /health 의 'error→snapshot' 과 일치.
        console.error(`[live:${ep}]`, e);
        live = null;
      }
      if (!isEmptyPayload(live)) return json(live, 200, "live");
      if (mode === "live") return json(OBJ_ENDPOINTS.has(ep) ? {} : [], 200, "live");   // 폴백 없이 진실 그대로
    }

    const snap = await snapshot(ep);
    if (snap === null) return json(OBJ_ENDPOINTS.has(ep) ? {} : [], 200, "snapshot");
    return json(snap, 200, "snapshot");
  } catch (e) {
    // ⚠ String(e) 를 그대로 돌려주면 내부 쿼리·테이블 구조가 화면에 뜬다.
    //   workflow.ts 에서만 고쳐져 있고 이쪽에 남아 있었다.
    console.error("[api]", ep, e);
    return json({ error: "요청을 처리하지 못했습니다. 잠시 후 다시 시도해 주세요." }, 500);
  }
});
