// ============================================================================
// IP-BOSS · 선석사용 신청 → 승인 → 갑문배정 워크플로 (실서식 기반)
// ----------------------------------------------------------------------------
// 근거: 법정 서식과 실제 작성 사례의 판독 기록 · docs/DESIGN-APPLICATION-FLOW.md
// DB:   db/migration_workflow.sql (app_users·app_sessions·berth_applications·
//       application_approvals·lock_assignments·application_files)
//
// ⚠ 보안 전제: 이 함수는 service_role 로 DB 에 접근하고 --no-verify-jwt 로 배포된다.
//   즉 **여기서 세션·역할을 검사하지 않으면 누구나 승인할 수 있다.**
//   모든 쓰기 엔드포인트는 requireUser()/requireRole() 를 반드시 통과시킨다.
// ============================================================================

const SB_URL = Deno.env.get("SUPABASE_URL")!;
const SB_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

// 관리자 가입 코드 — 반드시 환경변수로만 온다.
// ⚠ 예전에는 `|| "3333"` / `|| "5555"` 폴백이 있었다. 그런데 같은 값이 프론트 번들
//   (main.js 의 데모 역할 게이트)과 문서에 평문으로 있어서, 그 숫자를 본 사람이면
//   누구나 최종관리자로 가입할 수 있었다. 이 함수는 --no-verify-jwt + service_role 이라
//   최종관리자 = 무엇이든 승낙할 수 있는 권한이다. 폴백을 없앤다.
//   설정: supabase secrets set ROLE_CODE_DEPUTY=... ROLE_CODE_MANAGER=...
const ROLE_CODES: Record<string, string | undefined> = {
  "중간관리자": Deno.env.get("ROLE_CODE_DEPUTY"),
  "최종관리자": Deno.env.get("ROLE_CODE_MANAGER"),
};
/** 아이디에 LIKE 메타문자·구분자가 섞이면 조회가 패턴 검색이 된다. 처음부터 막는다. */
const LOGIN_ID_OK = /^[A-Za-z0-9가-힣_-]{2,32}$/;
const SESSION_HOURS = 12;
const PBKDF2_ITER = 210000;

// ── PostgREST 헬퍼 ──────────────────────────────────────────────────────────
async function pg(path: string, init: RequestInit = {}) {
  const r = await fetch(`${SB_URL}/rest/v1/${path}`, {
    ...init,
    headers: {
      apikey: SB_KEY, authorization: `Bearer ${SB_KEY}`,
      "content-type": "application/json", ...(init.headers || {}),
    },
  });
  if (!r.ok) throw new Error(`pg ${path} → ${r.status} ${await r.text()}`);
  // PostgREST 는 Prefer: return=representation 이 없으면 **빈 본문**을 준다(201/204).
  // 그대로 r.json() 하면 "Unexpected end of JSON input" 으로 터진다.
  const text = await r.text();
  return text ? JSON.parse(text) : null;
}
const one = <T>(rows: T[]): T | null => (Array.isArray(rows) && rows.length ? rows[0] : null);

// ── 비밀번호 (PBKDF2-SHA256) ────────────────────────────────────────────────
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
/**
 * PostgREST 가 '그런 컬럼/테이블이 없다'고 답한 것인지 가린다.
 * ⚠ 예전에는 `/client_ref/.test(String(e))` 로 판별했는데, pg() 가 요청 path 를 오류
 *   메시지에 그대로 넣기 때문에 그 조회의 **모든** 실패(500·503·게이트웨이)가 여기 걸려
 *   멱등키를 조용히 버렸다. 오류 코드까지 같이 본다.
 */
function isMissingSchema(e: unknown, name: string): boolean {
  const m = String(e);
  if (!m.includes(name)) return false;
  return /42703|42P01|PGRST20[45]|does not exist|Could not find the (table|column)/i.test(m);
}

/** 행을 받지 않고 개수만 읽는다(Content-Range). 목록 전체를 끌어오지 않기 위함. */
async function pgCountWorkflow(path: string): Promise<number> {
  const r = await fetch(`${SB_URL}/rest/v1/${path}&limit=1`, {
    headers: { apikey: SB_KEY, authorization: `Bearer ${SB_KEY}`, Prefer: "count=exact" },
  });
  if (!r.ok) throw new Error(`pgCount ${path} → ${r.status} ${await r.text()}`);
  await r.text();
  const m = /\/(\d+)$/.exec(r.headers.get("content-range") || "");
  return m ? Number(m[1]) : 0;
}

function randHex(bytes = 16) {
  return hex(crypto.getRandomValues(new Uint8Array(bytes)).buffer);
}
async function pbkdf2(password: string, salt: string, iter: number): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt: new TextEncoder().encode(salt), iterations: iter, hash: "SHA-256" }, key, 256);
  return hex(bits);
}
/** 타이밍 공격을 피하려면 길이가 같을 때 전 바이트를 비교해야 한다. */
function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// ── 세션 ────────────────────────────────────────────────────────────────────
type User = {
  user_id: number; login_id: string; display_name: string; role: string;
  org_name?: string; org_code?: string; phone?: string; fax?: string; address?: string; email?: string;
};
const PUBLIC_USER = "user_id,login_id,display_name,role,org_type,org_name,org_code,phone,fax,email,address";

function bearer(req: Request): string | null {
  const h = req.headers.get("authorization") || "";
  const m = h.match(/^Bearer\s+(.+)$/i);
  return m ? m[1].trim() : null;
}
async function currentUser(req: Request): Promise<User | null> {
  const token = bearer(req);
  if (!token) return null;
  const rows = await pg(`app_sessions?select=user_id,expires_at&token=eq.${encodeURIComponent(token)}`) as
    { user_id: number; expires_at: string }[];
  const s = one(rows);
  if (!s) return null;
  if (Date.parse(s.expires_at) < Date.now()) {
    await pg(`app_sessions?token=eq.${encodeURIComponent(token)}`, { method: "DELETE" }).catch(() => {});
    return null;
  }
  const us = await pg(`app_users?select=${PUBLIC_USER}&user_id=eq.${s.user_id}&is_active=is.true`) as User[];
  return one(us);
}

class HttpError extends Error {
  constructor(public status: number, msg: string) { super(msg); }
}
async function requireUser(req: Request): Promise<User> {
  const u = await currentUser(req);
  if (!u) throw new HttpError(401, "로그인이 필요합니다.");
  return u;
}
function requireRole(u: User, ...roles: string[]): User {
  if (!roles.includes(u.role)) throw new HttpError(403, `권한이 없습니다(필요: ${roles.join("/")}).`);
  return u;
}

// ── 웹 내 알림 ──────────────────────────────────────────────────────────────
// 종이 절차에서 승낙 공문이 관계자에게 돌던 자리. '이해관계자'는 우리 웹의 계정 중
// 최종관리자를 제외한 전부다(2026-08-26 결정).
//
// ⚠ 알림 본문에는 선명·선석·통과창이 들어간다. 확정된 갑문 배정표에 해당하는 운영
//   정보라 공유가 맞다. 신청서 본문(연락처·주소·화물명세)은 여전히 본인·관리자만
//   볼 수 있고, can_open 이 그 경계다.
async function notify(rows: Record<string, unknown>[]) {
  if (!rows.length) return;
  try {
    await pg("app_notifications", { method: "POST", body: JSON.stringify(rows) });
  } catch (e) {
    // 알림 실패가 결재를 되돌리면 안 된다 — 결재는 이미 커밋됐다. 로그만 남긴다.
    console.error("[notify]", e);
  }
}

/** 이해관계자 = 최종관리자를 뺀 활성 계정 전부. */
async function stakeholders(): Promise<{ user_id: number; role: string }[]> {
  try {
    const rows = await pg(`app_users?select=user_id,role&is_active=eq.true`
      + `&role=neq.${encodeURIComponent("최종관리자")}`) as { user_id: number; role: string }[];
    return Array.isArray(rows) ? rows : [];
  } catch (e) { console.error("[stakeholders]", e); return []; }
}

// ── 결재 대기 정의 — 역할별로 '내 차례'인 상태 ──────────────────────────────
// ⚠ js/views/approvals.js 의 MINE 과 같은 값이어야 한다(배지와 목록이 어긋나면 안 된다).
//   '중간승인' 이 중간관리자 몫인 이유: 갑문 반려로 되돌아온 건의 다음 행동자가
//   중간관리자(다른 통과창으로 재요청)다. 이 상태가 빠져 있어 반려된 건이 어느
//   결재함에도 안 잡히고 워크플로가 조용히 멈췄다.
const INBOX_STATUS: Record<string, string[]> = {
  "중간관리자": ["제출", "중간승인"],
  "최종관리자": ["갑문배정요청"],
};

// 신청자가 스스로 고칠 수 있는 상태. 결재가 시작된 뒤에는 손대지 못한다.
const EDITABLE = ["작성", "보완요구"];
// 신청자가 스스로 물릴 수 있는 상태. 그 뒤부터는 선석을 점유하므로 관리자만 취소한다.
const SELF_CANCELLABLE = ["작성", "보완요구", "제출"];

// ── 갑문 배정 계산 ──────────────────────────────────────────────────────────
const H = 3600000;
const DAY = 24 * H;
const GT_LARGE = 20000, DWT_LARGE = 10000;
const WINDOW_H = 3;   // 통과창 = 고조 ±3h (앱의 /lock-gate 와 동일 기준)

/** 알림 본문용 KST 표기(MM/DD HH:mm). 서버에는 로컬시간대가 없으므로 +9h 를 직접 더한다. */
function fmtKst(iso: string): string {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return "–";
  const d = new Date(t + 9 * 3600000);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(d.getUTCMonth() + 1)}/${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
}

/** 대/소갑문 판정. DWT 가 있으면 우선, 없으면 GT 추정. 근거를 함께 돌려준다. */
export function decideChamber(gt: number | null, dwt: number | null) {
  if (dwt != null && Number.isFinite(dwt)) {
    return { chamber: dwt >= DWT_LARGE ? "대갑문" : "소갑문", basis: "DWT" };
  }
  if (gt != null && Number.isFinite(gt)) {
    return { chamber: gt >= GT_LARGE ? "대갑문" : "소갑문", basis: "GT추정" };
  }
  return { chamber: null as string | null, basis: "판정불가" };
}

/** 신청 기간과 겹치는 고조 통과창 후보. tide_extremes(실측 만조)가 원천. */
async function lockCandidates(useFrom: string, useTo: string) {
  const from = new Date(Date.parse(useFrom) - WINDOW_H * H).toISOString();
  const to = new Date(Date.parse(useTo) + WINDOW_H * H).toISOString();
  const highs = await pg(`tide_extremes?select=tph_time,tph_level_cm&hl_code=eq.H`
    + `&tph_time=gte.${from}&tph_time=lte.${to}&order=tph_time.asc`) as
    { tph_time: string; tph_level_cm: number }[];

  const fromMs = Date.parse(useFrom), toMs = Date.parse(useTo);
  const out = [];
  for (const h of highs) {
    const t = Date.parse(h.tph_time);
    const wf = t - WINDOW_H * H, wt = t + WINDOW_H * H;
    if (wt < fromMs || wf > toMs) continue;              // 신청 기간과 안 겹침
    // 같은 창에 이미 잡힌 배정 수(혼잡도)
    const busy = await pg(`lock_assignments?select=lock_assignment_id&status=neq.반려`
      + `&window_from=lt.${new Date(wt).toISOString()}&window_to=gt.${new Date(wf).toISOString()}`) as unknown[];
    out.push({
      highTideAt: new Date(t).toISOString(), highTideCm: Number(h.tph_level_cm),
      windowFrom: new Date(wf).toISOString(), windowTo: new Date(wt).toISOString(),
      assignedCount: Array.isArray(busy) ? busy.length : 0,
    });
  }
  return out;
}

// ── 첨부 파일 (Supabase Storage) ────────────────────────────────────────────
// 버킷은 private 이라 브라우저가 직접 못 읽는다. 열람은 60초짜리 서명 URL 로만 준다.
// 공문·선박국적증서가 남의 눈에 띄면 안 되니 공개 버킷으로 두지 않는다.
const BUCKET = "application-files";
const MAX_FILE_BYTES = 8 * 1024 * 1024;   // 8MB — 스캔 PDF 한 부 기준

async function sb(path: string, init: RequestInit = {}) {
  // ⚠ Storage API 는 PostgREST 와 마찬가지로 apikey 와 authorization 을 **둘 다** 본다.
  //   authorization 만 보내면 버킷 생성이 조용히 거부된다.
  return await fetch(`${SB_URL}/storage/v1/${path}`, {
    ...init,
    headers: { apikey: SB_KEY, authorization: `Bearer ${SB_KEY}`, ...(init.headers || {}) },
  });
}

/** 버킷이 없으면 만든다. 마이그레이션에서 storage 권한이 없어 건너뛴 경우를 자가 치유한다. */
async function ensureBucket() {
  const probe = await sb(`bucket/${BUCKET}`);
  if (probe.ok) { await probe.text(); return; }
  await probe.text();
  const made = await sb("bucket", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ id: BUCKET, name: BUCKET, public: false }),
  });
  const txt = await made.text();
  // 동시에 두 요청이 만들면 뒤엣것이 409 — 이미 있는 것이므로 정상이다.
  if (!made.ok && made.status !== 409) throw new Error(`bucket create ${made.status} ${txt}`);
}

/**
 * 보관함에 쓸 키. 원본 이름은 DB(file_name)에 그대로 남고 화면에도 그게 보인다.
 *
 * ⚠ Supabase Storage 는 **비ASCII 키를 거부한다**(`Invalid key: .../공문.pdf`, 400).
 *   그래서 한글 이름을 그대로 쓸 수 없다. 예전에는 ASCII 만 남기다 보니 '공문 최종.pdf'
 *   가 '_.pdf' 가 돼서 보관함을 열어 보면 전부 '_.pdf' 였다.
 *   → 종류(공문/국적증서/기타)를 ASCII 슬러그로 키에 박아 넣어 눈으로 구분되게 한다.
 *      예) 14/9367860f2b7e33cb-letter.pdf
 */
const KIND_SLUG: Record<string, string> = { "공문": "letter", "국적증서": "cert", "기타": "misc" };

function storageKey(appId: number, kind: string, name: string): string {
  const base = (name.split(/[\\/]/).pop() || "").normalize("NFC");
  const ext = (base.match(/\.[A-Za-z0-9]{1,8}$/) || [""])[0].toLowerCase();
  const ascii = base.replace(/\.[^.]*$/, "")
    .replace(/[^A-Za-z0-9_-]+/g, "")      // 한글은 여기서 빠진다(Storage 제약)
    .slice(0, 40);
  const slug = KIND_SLUG[kind] || "misc";
  return `${appId}/${randHex(8)}-${slug}${ascii ? `-${ascii}` : ""}${ext}`;
}

/** Storage 오브젝트 경로를 URL 에 넣을 때. 한글·공백이 섞여도 안전하게 인코딩한다. */
function objPath(path: string): string {
  return path.split("/").map(encodeURIComponent).join("/");
}

// ── 상태 전이 ───────────────────────────────────────────────────────────────
/**
 * 전제를 건 상태 갱신. PostgREST 의 조건부 PATCH 로 '지금 이 상태일 때만' 바꾼다.
 *
 * ⚠ 이게 없으면 결재 위계가 무너진다. 예전에는 필터가 application_id 하나뿐이라
 *   중간관리자가 최종승인된 건에 review 를 다시 걸어 '중간승인'으로 되돌릴 수 있었고
 *   (approved_at 과 승인된 갑문 배정은 그대로 남아 모순 상태가 된다), 반려·취소된 건도
 *   되살아났다. 이 함수는 --no-verify-jwt + service_role 이라 여기가 유일한 방어선이다.
 *
 * 0행이 돌아오면 전제가 깨진 것 → 현재 상태를 알려주며 409.
 */
async function transition(appId: number, from: string[], patch: Record<string, unknown>) {
  const cond = from.map((x) => encodeURIComponent(x)).join(",");
  const rows = await pg(`berth_applications?application_id=eq.${appId}&status=in.(${cond})`, {
    method: "PATCH", headers: { Prefer: "return=representation" },
    body: JSON.stringify({ ...patch, updated_at: new Date().toISOString() }),
  }) as Record<string, unknown>[];
  if (Array.isArray(rows) && rows.length) return rows[0];

  const cur = await pg(`berth_applications?select=status&application_id=eq.${appId}`) as { status: string }[];
  const now = one(cur)?.status;
  if (!now) throw new HttpError(404, "신청서를 찾을 수 없습니다.");
  throw new HttpError(409,
    `지금은 '${now}' 상태라 이 결재를 할 수 없습니다. (필요: ${from.join(" 또는 ")})`);
}

// ── 선석 중복 배정 ──────────────────────────────────────────────────────────
/**
 * 같은 선석·같은 시간대에 다른 건이 이미 잡혀 있으면 막는다.
 *
 * ⚠ 이 시스템의 존재 이유가 선석 배정인데 실서식 경로에는 겹침 검사가 없었다.
 *   데모 화면(berthPlan)은 berthRules 의 OVERLAP 규칙으로 충돌을 적색 차단했는데,
 *   신청→결재 경로를 새로 만들면서 그 검증이 딸려오지 않았다. 배가 들어와서야
 *   충돌을 아는 상황이 된다.
 *
 * 비교 대상 = 이미 검토를 통과한 건(중간승인·갑문배정요청·최종승인).
 * 제출·작성·반려·취소는 아직/이미 자리를 차지하지 않는다.
 */
const HOLDING = ["중간승인", "갑문배정요청", "최종승인"];
async function assertNoBerthConflict(app: Record<string, unknown>, selfId: number) {
  const code = app.berth_code, from = app.use_from, to = app.use_to;
  if (!code || !from || !to) return;      // 선석·기간이 없으면 겹칠 것도 없다
  const rows = await pg(`berth_applications?select=application_id,vessel_name,use_from,use_to`
    + `&berth_code=eq.${encodeURIComponent(String(code))}`
    + `&status=in.(${HOLDING.map(encodeURIComponent).join(",")})`
    + `&use_from=lt.${encodeURIComponent(String(to))}`
    + `&use_to=gt.${encodeURIComponent(String(from))}`
    + `&application_id=neq.${selfId}&limit=1`) as Record<string, unknown>[];
  const hit = one(rows);
  if (!hit) return;
  throw new HttpError(409,
    `${code}선석은 ${fmtKst(String(hit.use_from))}~${fmtKst(String(hit.use_to))} 에 `
    + `'${hit.vessel_name ?? `신청서 #${hit.application_id}`}'(#${hit.application_id})로 이미 배정되어 있습니다.`);
}

/**
 * 결재선 분리. 종이 서식은 신청인란·검토란·승낙란이 서로 다른 사람 도장이라는
 * 전제로 만들어져 있는데, 서버에는 그걸 확인하는 코드가 없었다.
 */
function assertNotSelf(app: Record<string, unknown>, u: User) {
  if (app.applicant_user_id === u.user_id) {
    throw new HttpError(403, "본인이 제출한 신청서는 직접 결재할 수 없습니다.");
  }
}

// ── 신청서 입력 정리 (허용 컬럼만 통과 — 임의 컬럼 주입 차단) ───────────────
const APP_FIELDS = [
  "doc_no", "category", "org_code", "org_name", "applicant_name", "phone", "fax", "address",
  "call_sign", "call_sign_is_ship_no", "voyage_key", "vessel_name", "gross_tonnage", "dwt",
  "loa_m", "beam_m", "draft_m", "use_type", "work_type", "facility_code", "facility_name",
  "permit_no", "area_sqm", "location", "berth_code", "purpose_code", "purpose_etc",
  "usage_detail", "unload_cargo", "load_cargo", "stored_cargo", "use_from", "use_to",
  "client_ref",
  "conditions", "exempt_code", "exempt_reason", "remark",
];
/** 승낙란(사용료) — 최종관리자가 승낙하면서 함께 적는 칸. 서식 우측 하단에 해당한다. */
const SETTLE_FIELDS = [
  "fee_amount", "fee_basis", "bill_requested_on", "due_on",
  "partial_exempt", "exempt_from", "exempt_to", "approval_doc_no",
];
function pickSettle(body: unknown) {
  const src = (body && typeof body === "object") ? body as Record<string, unknown> : {};
  const o: Record<string, unknown> = {};
  for (const k of SETTLE_FIELDS) if (src[k] !== undefined && src[k] !== "") o[k] = src[k];
  return o;
}

function pickApp(body: Record<string, unknown>) {
  const o: Record<string, unknown> = {};
  for (const k of APP_FIELDS) if (body[k] !== undefined) o[k] = body[k];
  return o;
}

// ── 라우터 ──────────────────────────────────────────────────────────────────
/** 워크플로 경로면 Response, 아니면 null(기존 라우팅으로 넘김). */
export async function handleWorkflow(req: Request, seg: string[], json: (d: unknown, s?: number) => Response) {
  const [a, b, c] = seg;
  try {
    // ── 인증 ──────────────────────────────────────────────────────────────
    if (a === "auth") {
      if (b === "signup" && req.method === "POST") {
        const body = await req.json();
        const loginId = String(body.loginId ?? "").trim();
        const password = String(body.password ?? "");
        const displayName = String(body.displayName ?? loginId).trim();
        if (!LOGIN_ID_OK.test(loginId)) {
          throw new HttpError(400, "아이디는 2~32자의 한글·영문·숫자·_·- 만 쓸 수 있습니다.");
        }
        if (password.length < 4) throw new HttpError(400, "비밀번호는 4자 이상이어야 합니다.");

        let role = "신청자";
        const wanted = String(body.role ?? "신청자");
        if (wanted !== "신청자") {
          if (!(wanted in ROLE_CODES)) throw new HttpError(400, "알 수 없는 역할입니다.");
          const expected = ROLE_CODES[wanted];
          if (!expected) {
            throw new HttpError(503, `${wanted} 가입코드가 서버에 설정되어 있지 않습니다. 관리자에게 문의하세요.`);
          }
          if (!safeEqual(String(body.roleCode ?? ""), expected)) {
            throw new HttpError(403, `${wanted} 가입코드가 올바르지 않습니다.`);
          }
          role = wanted;
        }
        const dup = await pg(`app_users?select=user_id&login_id=eq.${encodeURIComponent(loginId)}`) as unknown[];
        if (Array.isArray(dup) && dup.length) throw new HttpError(409, "이미 사용 중인 아이디입니다.");

        const salt = randHex(16);
        const hash = await pbkdf2(password, salt, PBKDF2_ITER);
        const rows = await pg(`app_users?select=${PUBLIC_USER}`, {
          method: "POST", headers: { Prefer: "return=representation" },
          body: JSON.stringify({
            login_id: loginId, display_name: displayName, password_hash: hash,
            password_salt: salt, password_iter: PBKDF2_ITER, role,
            org_type: body.orgType ?? null, org_name: body.orgName ?? null, org_code: body.orgCode ?? null,
            phone: body.phone ?? null, fax: body.fax ?? null, email: body.email ?? null, address: body.address ?? null,
          }),
        }) as User[];
        const user = one(rows)!;
        const token = randHex(32);
        await pg("app_sessions", { method: "POST", body: JSON.stringify({
          token, user_id: user.user_id, expires_at: new Date(Date.now() + SESSION_HOURS * H).toISOString() }) });
        return json({ token, user });
      }

      if (b === "login" && req.method === "POST") {
        const body = await req.json();
        const loginId = String(body.loginId ?? "").trim();
        const password = String(body.password ?? "");
        // ⚠ ilike 를 쓰면 아이디의 `*`·`%`·`_` 가 LIKE 메타문자로 넘어가 패턴 검색이 된다
        //   (`*` 하나로 계정 존재 여부를 훑을 수 있었다). eq 로 정확 일치만 본다.
        const rows = await pg(`app_users?select=user_id,password_hash,password_salt,password_iter,is_active`
          + `&login_id=eq.${encodeURIComponent(loginId)}`) as Record<string, unknown>[];
        const row = one(rows);
        const alive = !!row && row.is_active !== false;
        // 계정이 없어도 같은 비용의 해시를 돌린다. 그러지 않으면 응답 시간(210,000회 ≈ 수십ms)이
        // 존재 여부를 그대로 알려준다 — 메시지를 통일해 둔 의미가 없어진다.
        const calc = await pbkdf2(
          password,
          alive ? String(row!.password_salt) : "00000000000000000000000000000000",
          alive ? (Number(row!.password_iter) || PBKDF2_ITER) : PBKDF2_ITER,
        );
        if (!alive || !safeEqual(calc, String(row!.password_hash))) {
          throw new HttpError(401, "아이디 또는 비밀번호가 올바르지 않습니다.");
        }

        const token = randHex(32);
        await pg("app_sessions", { method: "POST", body: JSON.stringify({
          token, user_id: row!.user_id, expires_at: new Date(Date.now() + SESSION_HOURS * H).toISOString() }) });
        await pg(`app_users?user_id=eq.${row!.user_id}`, {
          method: "PATCH", body: JSON.stringify({ last_login_at: new Date().toISOString() }) }).catch(() => {});
        const us = await pg(`app_users?select=${PUBLIC_USER}&user_id=eq.${row!.user_id}`) as User[];
        return json({ token, user: one(us) });
      }

      if (b === "logout" && req.method === "POST") {
        const token = bearer(req);
        if (token) await pg(`app_sessions?token=eq.${encodeURIComponent(token)}`, { method: "DELETE" }).catch(() => {});
        return json({ ok: true });
      }

      if (b === "me") {
        const u = await currentUser(req);
        return json({ user: u });
      }
      throw new HttpError(404, "알 수 없는 auth 경로");
    }

    // ── 신청서 ────────────────────────────────────────────────────────────
    if (a === "applications") {
      // 목록 — 역할에 따라 보이는 범위가 다르다
      if (!b && req.method === "GET") {
        const u = await requireUser(req);
        const url = new URL(req.url);
        const status = url.searchParams.get("status");
        let q = `berth_applications?select=*&order=created_at.desc&limit=200`;
        if (u.role === "신청자") q += `&applicant_user_id=eq.${u.user_id}`;
        // 관리자에게 남의 미제출 초안('작성')까지 보낼 이유가 없다.
        else q += `&status=neq.${encodeURIComponent("작성")}`;
        if (status) q += `&status=eq.${encodeURIComponent(status)}`;
        return json(await pg(q));
      }

      // 생성(제출)
      if (!b && req.method === "POST") {
        const u = await requireUser(req);
        const body = await req.json();
        const row = pickApp(body);

        // 멱등키 — 네트워크 실패 후 재제출이 중복 신청을 만들지 않게 한다.
        // (fetch 가 게이트웨이 단계에서 끊기면 서버에 닿았는지 알 수 없다)
        // db/migration_workflow_clientref.sql 이 아직 안 돌았으면 컬럼이 없다 →
        // 그때는 멱등 보장 없이 그냥 접수한다. 마이그레이션 순서 때문에 제출이
        // 통째로 막히는 쪽이 더 나쁘다.
        if (row.client_ref) {
          try {
            const dup = await pg(`berth_applications?select=*&client_ref=eq.`
              + `${encodeURIComponent(String(row.client_ref))}`) as Record<string, unknown>[];
            const prev = one(dup);
            if (prev) {
              if (prev.applicant_user_id !== u.user_id) throw new HttpError(409, "이미 사용된 제출키입니다.");
              return json(prev, 200);       // 같은 제출의 재시도 — 그대로 돌려준다
            }
          } catch (e) {
            if (e instanceof HttpError) throw e;
            if (!isMissingSchema(e, "client_ref")) throw e;
            console.warn("[workflow] client_ref 컬럼 없음 — 멱등 처리 생략 (마이그레이션 필요)");
            delete row.client_ref;
          }
        }
        row.applicant_user_id = u.user_id;
        // 신청인 정보가 비어 있으면 계정 정보로 채운다(서식의 신청인란)
        row.org_name ??= u.org_name ?? null;
        row.org_code ??= u.org_code ?? null;
        row.applicant_name ??= u.display_name;
        row.phone ??= u.phone ?? null;
        row.fax ??= u.fax ?? null;
        row.address ??= u.address ?? null;
        const submit = body.submit !== false;      // 기본은 바로 제출
        row.status = submit ? "제출" : "작성";
        if (submit) row.submitted_at = new Date().toISOString();

        let rows: Record<string, unknown>[];
        try {
          rows = await pg("berth_applications?select=*", {
            method: "POST", headers: { Prefer: "return=representation" }, body: JSON.stringify(row),
          }) as Record<string, unknown>[];
        } catch (e) {
          // 같은 client_ref 로 두 요청이 거의 동시에 들어오면 유니크 인덱스가 하나를 막는다.
          // 그건 오류가 아니라 '이미 접수됨'이다 — 먼저 들어간 행을 돌려준다.
          if (row.client_ref && /23505|duplicate key/i.test(String(e))) {
            const prev = one(await pg(`berth_applications?select=*&client_ref=eq.`
              + `${encodeURIComponent(String(row.client_ref))}`) as Record<string, unknown>[]);
            if (prev) return json(prev, 200);
          }
          throw e;
        }
        const app = one(rows)!;
        if (submit) {
          await pg("application_approvals", { method: "POST", body: JSON.stringify({
            application_id: app.application_id, step: "제출", actor_user_id: u.user_id,
            decision: "제출", comment: body.comment ?? null }) });
        }
        return json(app, 201);
      }

      // 결재 대기 건수 — 좌측 레일 배지용. 목록 전체를 받지 않고 개수만 센다.
      if (b === "inbox" && req.method === "GET") {
        const u = await requireUser(req);
        const wait = INBOX_STATUS[u.role];
        if (!wait) return json({ pending: 0, role: u.role, waiting: [] });
        // 본인이 낸 신청서는 스스로 결재할 수 없다(assertNotSelf) → 배지에서도 뺀다.
        // 안 그러면 아무리 눌러도 없어지지 않는 숫자가 남는다.
        const n = await pgCountWorkflow(`berth_applications?select=application_id`
          + `&status=in.(${wait.map(encodeURIComponent).join(",")})`
          + `&or=(applicant_user_id.is.null,applicant_user_id.neq.${u.user_id})`);
        return json({ pending: n, role: u.role, waiting: wait });
      }

      const appId = Number(b);
      if (!Number.isFinite(appId)) throw new HttpError(400, "잘못된 신청서 번호");

      // 상세 (신청서 + 결재이력 + 갑문배정 + 첨부)
      if (!c && req.method === "GET") {
        const u = await requireUser(req);
        const rows = await pg(`berth_applications?select=*&application_id=eq.${appId}`) as Record<string, unknown>[];
        const app = one(rows);
        if (!app) throw new HttpError(404, "신청서를 찾을 수 없습니다.");
        if (u.role === "신청자" && app.applicant_user_id !== u.user_id) {
          throw new HttpError(403, "본인 신청서만 볼 수 있습니다.");
        }
        const [approvals, locks, files] = await Promise.all([
          pg(`application_approvals?select=*&application_id=eq.${appId}&order=decided_at.asc`),
          pg(`lock_assignments?select=*&application_id=eq.${appId}&order=requested_at.desc`),
          pg(`application_files?select=*&application_id=eq.${appId}&order=uploaded_at.asc`),
        ]);
        return json({ application: app, approvals, lockAssignments: locks, files });
      }

      // 중간관리자 서류 검토 (승인/반려)
      if (c === "review" && req.method === "POST") {
        // ⚠ 최종관리자를 허용하면 한 사람이 검토란과 승낙란에 모두 날인할 수 있다.
        //   종이 서식은 그 둘이 다른 사람이라는 전제로 만들어져 있다.
        const u = requireRole(await requireUser(req), "중간관리자");
        const { decision, comment } = await req.json();
        if (!["승인", "반려", "변경요청"].includes(decision)) {
          throw new HttpError(400, "decision 은 승인|반려|변경요청");
        }
        // 변경요청은 '뭘 고치라'는 말이 없으면 아무 의미가 없다. 사유를 필수로 받는다.
        if (decision === "변경요청" && !String(comment ?? "").trim()) {
          throw new HttpError(400, "변경요청에는 보완할 내용을 적어야 합니다.");
        }
        const next = decision === "승인" ? "중간승인"
                   : decision === "반려" ? "반려" : "보완요구";
        const cur = one(await pg(`berth_applications?select=application_id,applicant_user_id,status,`
          + `berth_code,use_from,use_to&application_id=eq.${appId}`) as Record<string, unknown>[]);
        if (!cur) throw new HttpError(404, "신청서를 찾을 수 없습니다.");
        // 단계 → 결재선 → 선석 순으로 본다. 순서가 뒤집히면 '이미 끝난 건'에
        // 선석 충돌 메시지가 뜨는 엉뚱한 안내가 나간다.
        if (cur.status !== "제출") {
          throw new HttpError(409, `지금은 '${cur.status}' 상태라 서류 검토를 할 수 없습니다. (필요: 제출)`);
        }
        assertNotSelf(cur, u);
        // 승인하면 이 건이 선석을 점유한다 → 그 전에 겹침을 본다.
        if (decision === "승인") await assertNoBerthConflict(cur, appId);
        // 제출된 건만 검토한다. 이미 승낙됐거나 반려된 건, 아직 제출 안 한 '작성' 건을
        // 덮어쓰면 결재 위계가 아래에서 무너진다.
        try {
          await transition(appId, ["제출"], { status: next });
        } catch (e) {
          // '보완요구' 는 db/migration_workflow_v2.sql 적용 후에 허용되는 값이다.
          if (next === "보완요구" && !(e instanceof HttpError)) {
            console.error("[review:보완요구]", e);
            throw new HttpError(503, "보완요구 상태를 저장하지 못했습니다. "
              + "db/migration_workflow_v2.sql 이 적용되었는지 확인해 주세요.");
          }
          throw e;
        }
        await pg("application_approvals", { method: "POST", body: JSON.stringify({
          application_id: appId, step: "중간승인", actor_user_id: u.user_id, decision, comment: comment ?? null }) });
        if (decision !== "승인" && cur.applicant_user_id) {
          // 반려·변경요청은 알려주지 않으면 신청자가 영영 모른다.
          const nm = one(await pg(`berth_applications?select=vessel_name`
            + `&application_id=eq.${appId}`) as Record<string, unknown>[])?.vessel_name;
          await notify([{
            user_id: cur.applicant_user_id,
            kind: decision === "반려" ? "반려" : "보완요구",
            title: `${decision === "반려" ? "서류 반려" : "보완 요구"} · ${nm || `신청서 #${appId}`}`,
            body: decision === "반려"
              ? (comment || "사유 미기재")
              : `${comment} — 수정 후 다시 제출해 주세요.`,
            application_id: appId, can_open: true,
          }]);
        }
        return json({ ok: true, status: next });
      }

      // 신청서 수정 — 본인이, 아직 결재가 시작되지 않은 동안만
      if (!c && req.method === "PATCH") {
        const u = await requireUser(req);
        const cur = one(await pg(`berth_applications?select=applicant_user_id,status`
          + `&application_id=eq.${appId}`) as Record<string, unknown>[]);
        if (!cur) throw new HttpError(404, "신청서를 찾을 수 없습니다.");
        if (cur.applicant_user_id !== u.user_id) throw new HttpError(403, "본인 신청서만 수정할 수 있습니다.");
        if (!EDITABLE.includes(String(cur.status))) {
          throw new HttpError(409, `지금은 '${cur.status}' 상태라 수정할 수 없습니다. (수정 가능: ${EDITABLE.join(", ")})`);
        }
        const patch = pickApp(await req.json());
        // client_ref 는 제출 1건을 가리키는 키다. 수정으로 바뀌면 멱등성이 깨진다.
        delete patch.client_ref;
        if (!Object.keys(patch).length) throw new HttpError(400, "수정할 내용이 없습니다.");
        const row = await transition(appId, EDITABLE, patch);
        return json(row);
      }

      // 제출 / 재제출 — 작성·보완요구 → 제출
      if (c === "submit" && req.method === "POST") {
        const u = await requireUser(req);
        const body = await req.json().catch(() => ({}));
        const cur = one(await pg(`berth_applications?select=applicant_user_id,status,`
          + `berth_code,use_from,use_to&application_id=eq.${appId}`) as Record<string, unknown>[]);
        if (!cur) throw new HttpError(404, "신청서를 찾을 수 없습니다.");
        if (cur.applicant_user_id !== u.user_id) throw new HttpError(403, "본인 신청서만 제출할 수 있습니다.");
        if (!EDITABLE.includes(String(cur.status))) {
          throw new HttpError(409, `지금은 '${cur.status}' 상태라 제출할 수 없습니다.`);
        }
        // 제출 시점에 이미 다른 건이 그 선석을 잡고 있으면 미리 알려 준다(검토 단계에서 또 본다).
        await assertNoBerthConflict(cur, appId);
        await transition(appId, EDITABLE, { status: "제출", submitted_at: new Date().toISOString() });
        await pg("application_approvals", { method: "POST", body: JSON.stringify({
          application_id: appId, step: "제출", actor_user_id: u.user_id,
          decision: "제출", comment: body?.comment ?? null }) });
        return json({ ok: true, status: "제출" });
      }

      // 취소 — 신청자는 결재 전까지, 관리자는 그 뒤에도(사유 필수)
      if (c === "cancel" && req.method === "POST") {
        const u = await requireUser(req);
        const { comment } = await req.json().catch(() => ({}));
        const cur = one(await pg(`berth_applications?select=applicant_user_id,status,vessel_name`
          + `&application_id=eq.${appId}`) as Record<string, unknown>[]);
        if (!cur) throw new HttpError(404, "신청서를 찾을 수 없습니다.");
        const st = String(cur.status);
        if (st === "취소") throw new HttpError(409, "이미 취소된 신청서입니다.");
        if (st === "반려") throw new HttpError(409, "반려된 신청서는 취소할 수 없습니다.");

        const isOwner = cur.applicant_user_id === u.user_id;
        const isManager = u.role === "중간관리자" || u.role === "최종관리자";
        let from: string[];
        // ⚠ 본인 판정을 먼저 본다. 관리자를 먼저 보면 관리자가 낸 자기 신청서를
        //   취소할 때 사유를 강제당한다(자기 초안을 접는 데 결재 사유가 필요할 이유가 없다).
        if (isOwner && SELF_CANCELLABLE.includes(st)) {
          from = SELF_CANCELLABLE;
        } else if (isManager) {
          // 결재가 진행된 건을 무르는 것이므로 사유를 남겨야 한다.
          if (!String(comment ?? "").trim()) throw new HttpError(400, "취소 사유를 적어 주세요.");
          from = [...SELF_CANCELLABLE, ...HOLDING];
        } else if (isOwner) {
          throw new HttpError(403,
            `'${st}' 단계부터는 선석이 잡혀 있어 담당자만 취소할 수 있습니다. 항만운영실로 연락하세요.`);
        } else {
          throw new HttpError(403, "본인 신청서만 취소할 수 있습니다.");
        }

        await transition(appId, from, { status: "취소" });
        // 이력을 먼저 확정한다. 실패하면 상태를 되돌린다 — '이력 없는 취소'가 남으면
        // 누가 왜 물렀는지 영영 알 수 없다. (step/decision '취소' 는
        // db/migration_workflow_v2.sql 적용 후에 허용된다)
        try {
          await pg("application_approvals", { method: "POST", body: JSON.stringify({
            application_id: appId, step: "취소", actor_user_id: u.user_id,
            decision: "취소", comment: comment ?? null }) });
        } catch (e) {
          await transition(appId, ["취소"], { status: st }).catch(() => {});
          console.error("[cancel:history]", e);
          throw new HttpError(503, "취소 이력을 기록하지 못했습니다. "
            + "db/migration_workflow_v2.sql 이 적용되었는지 확인해 주세요.");
        }
        // 딸린 갑문 배정도 정리한다 — 안 그러면 취소된 건의 통과창이 현황판에 유령으로 남는다.
        // ⚠ 실패를 삼키면 그 유령을 아무도 모른다. 응답에 실어 화면이 알려주게 한다.
        let lockCleared = true;
        try {
          await pg(`lock_assignments?application_id=eq.${appId}`
            + `&status=in.(${["요청", "승인"].map(encodeURIComponent).join(",")})`, {
            method: "PATCH", body: JSON.stringify({
              status: "반려", decided_by: u.user_id, decided_at: new Date().toISOString(),
              decide_comment: "신청 취소로 배정 해제" }) });
        } catch (e) {
          lockCleared = false;
          console.error("[cancel:lock]", e);
        }

        // 이미 승낙까지 갔던 건이면 배정표가 바뀐 것이라 이해관계자에게 알린다.
        // ⚠ st 는 취소 직전에 읽은 값이다. 그 사이 승낙이 끝났을 수 있으므로
        //   실제로 해제한 배정이 있었는지(승인 이력)까지 함께 본다.
        const wasApproved = st === "최종승인" || !!one(await pg(
          `lock_assignments?select=lock_assignment_id&application_id=eq.${appId}`
          + `&decide_comment=eq.${encodeURIComponent("신청 취소로 배정 해제")}&limit=1`) as unknown[]);
        if (wasApproved) {
          const list = await stakeholders();
          await notify(list.map((x) => ({
            user_id: x.user_id, kind: "반려",
            title: `배정 취소 · ${cur.vessel_name || `신청서 #${appId}`}`,
            body: comment || "사유 미기재",
            application_id: appId,
            can_open: x.role === "중간관리자" || x.user_id === cur.applicant_user_id,
          })));
        } else if (!isOwner && cur.applicant_user_id) {
          await notify([{
            user_id: cur.applicant_user_id, kind: "반려",
            title: `신청 취소 · ${cur.vessel_name || `신청서 #${appId}`}`,
            body: comment || "사유 미기재", application_id: appId, can_open: true,
          }]);
        }
        return json({ ok: true, status: "취소", lockCleared });
      }

      // 첨부 업로드 — 본문이 파일 바이트 그대로다(base64 는 33% 가 낭비된다)
      if (c === "files" && req.method === "POST") {
        const u = await requireUser(req);
        const url = new URL(req.url);
        const name = String(url.searchParams.get("name") || "file");
        const kind = String(url.searchParams.get("kind") || "기타");
        if (!["공문", "국적증서", "기타"].includes(kind)) throw new HttpError(400, "kind 는 공문|국적증서|기타");

        const cur = one(await pg(`berth_applications?select=applicant_user_id,status`
          + `&application_id=eq.${appId}`) as Record<string, unknown>[]);
        if (!cur) throw new HttpError(404, "신청서를 찾을 수 없습니다.");
        const isOwner = cur.applicant_user_id === u.user_id;
        const isManager = u.role === "중간관리자" || u.role === "최종관리자";
        if (!isOwner && !isManager) throw new HttpError(403, "본인 신청서에만 첨부할 수 있습니다.");
        // ⚠ '제출' 은 이미 중간관리자 결재함에 올라간 상태다. 그때 서류를 갈아끼우면
        //   검토한 서류와 승인된 서류가 달라진다 → 본문 수정과 같은 기준(EDITABLE)으로 막는다.
        if (isOwner && !isManager && !EDITABLE.includes(String(cur.status))) {
          throw new HttpError(409,
            `지금은 '${cur.status}' 상태라 첨부를 바꿀 수 없습니다. 내용을 고치려면 취소 후 다시 신청하세요.`);
        }

        const bytes = new Uint8Array(await req.arrayBuffer());
        if (!bytes.length) throw new HttpError(400, "빈 파일입니다.");
        if (bytes.length > MAX_FILE_BYTES) {
          throw new HttpError(413, `파일이 너무 큽니다 (최대 ${Math.floor(MAX_FILE_BYTES / 1024 / 1024)}MB).`);
        }

        // 단계마다 무엇이 실패했는지 남긴다 — 500 하나로 뭉뚱그리면 원인을 못 찾는다.
        try {
          await ensureBucket();
        } catch (e) {
          console.error("[files:bucket]", e);
          throw new HttpError(502, "첨부 보관함(application-files)을 준비하지 못했습니다. "
            + "Supabase → Storage 에서 Private 버킷 'application-files' 를 만들어 주세요.");
        }

        const path = storageKey(appId, kind, name);
        let up: Response;
        try {
          up = await sb(`object/${BUCKET}/${objPath(path)}`, {
            method: "POST",
            headers: { "content-type": req.headers.get("x-file-type") || "application/octet-stream" },
            body: bytes,
          });
        } catch (e) {
          console.error("[files:upload:net]", e);
          throw new HttpError(502, "첨부 저장소에 연결하지 못했습니다.");
        }
        const upTxt = await up.text();
        if (!up.ok) {
          console.error("[files:upload]", up.status, upTxt);
          // 저장소가 준 사유를 그대로 전한다(우리 내부 쿼리가 아니라 Storage 의 메시지다).
          let hint = "";
          try { hint = String(JSON.parse(upTxt)?.message || "").slice(0, 120); } catch { /* HTML 응답 */ }
          throw new HttpError(502, `파일 저장에 실패했습니다 (${up.status})${hint ? ` — ${hint}` : ""}.`);
        }

        try {
          const rows = await pg("application_files?select=*", {
            method: "POST", headers: { Prefer: "return=representation" },
            body: JSON.stringify({
              application_id: appId, kind, file_name: name.slice(0, 200),
              storage_path: path, size_bytes: bytes.length, uploaded_by: u.user_id }),
          }) as Record<string, unknown>[];
          return json(one(rows), 201);
        } catch (e) {
          // DB 기록에 실패하면 방금 올린 파일은 아무도 못 찾는 고아가 된다 — 지운다.
          await sb(`object/${BUCKET}/${objPath(path)}`, { method: "DELETE" }).then((r) => r.text()).catch(() => {});
          console.error("[files:record]", e);
          throw new HttpError(502, "첨부 정보를 기록하지 못했습니다.");
        }
      }

      // 첨부 열람 — private 버킷이라 60초짜리 서명 URL 로만 준다
      if (c === "files" && seg[3] && req.method === "GET") {
        const u = await requireUser(req);
        const fileId = Number(seg[3]);
        if (!Number.isFinite(fileId)) throw new HttpError(400, "잘못된 파일 번호");
        const cur = one(await pg(`berth_applications?select=applicant_user_id`
          + `&application_id=eq.${appId}`) as Record<string, unknown>[]);
        if (!cur) throw new HttpError(404, "신청서를 찾을 수 없습니다.");
        if (u.role === "신청자" && cur.applicant_user_id !== u.user_id) {
          throw new HttpError(403, "본인 신청서의 첨부만 볼 수 있습니다.");
        }
        const f = one(await pg(`application_files?select=*&file_id=eq.${fileId}`
          + `&application_id=eq.${appId}`) as Record<string, unknown>[]);
        if (!f) throw new HttpError(404, "첨부를 찾을 수 없습니다.");
        const signed = await sb(`object/sign/${BUCKET}/${objPath(String(f.storage_path))}`, {
          method: "POST", headers: { "content-type": "application/json" },
          body: JSON.stringify({ expiresIn: 60 }),
        });
        const txt = await signed.text();
        if (!signed.ok) { console.error("[files:sign]", signed.status, txt); throw new HttpError(502, "첨부를 여는 데 실패했습니다."); }
        const signedURL = JSON.parse(txt)?.signedURL || JSON.parse(txt)?.signedUrl;
        return json({ url: `${SB_URL}/storage/v1${signedURL}`, fileName: f.file_name, expiresIn: 60 });
      }

      // 첨부 삭제 — 올린 사람 또는 관리자, 결재 시작 전까지
      if (c === "files" && seg[3] && req.method === "DELETE") {
        const u = await requireUser(req);
        const fileId = Number(seg[3]);
        if (!Number.isFinite(fileId)) throw new HttpError(400, "잘못된 파일 번호");
        const cur = one(await pg(`berth_applications?select=applicant_user_id,status`
          + `&application_id=eq.${appId}`) as Record<string, unknown>[]);
        if (!cur) throw new HttpError(404, "신청서를 찾을 수 없습니다.");
        const f = one(await pg(`application_files?select=*&file_id=eq.${fileId}`
          + `&application_id=eq.${appId}`) as Record<string, unknown>[]);
        if (!f) throw new HttpError(404, "첨부를 찾을 수 없습니다.");
        const isManager = u.role === "중간관리자" || u.role === "최종관리자";
        if (!isManager && f.uploaded_by !== u.user_id) throw new HttpError(403, "본인이 올린 첨부만 지울 수 있습니다.");
        if (!isManager && !EDITABLE.includes(String(cur.status))) {
          throw new HttpError(409, `지금은 '${cur.status}' 상태라 첨부를 지울 수 없습니다.`);
        }
        // ⚠ 결재가 끝난 건의 증빙은 관리자라도 지울 수 없다. 승낙의 근거가 사라지면
        //   나중에 왜 승낙했는지 확인할 방법이 없다.
        if (["최종승인", "반려"].includes(String(cur.status))) {
          throw new HttpError(409, `'${cur.status}' 된 신청서의 첨부는 지울 수 없습니다(승낙 근거 보존).`);
        }

        const gone = await sb(`object/${BUCKET}/${objPath(String(f.storage_path))}`, { method: "DELETE" });
        const goneTxt = await gone.text();
        // 파일이 이미 없는 경우(404)는 정리로 본다. 그 밖의 실패는 DB 만 지워
        // '목록엔 없는데 보관함엔 남은' 상태를 만들지 않도록 중단한다.
        if (!gone.ok && gone.status !== 404) {
          console.error("[files:delete]", gone.status, goneTxt);
          throw new HttpError(502, "보관함에서 파일을 지우지 못했습니다. 잠시 후 다시 시도해 주세요.");
        }
        await pg(`application_files?file_id=eq.${fileId}`, { method: "DELETE" });
        // 누가 무엇을 뺐는지 남긴다 — 첨부가 조용히 사라지면 검토 기록이 무의미해진다.
        await pg("application_approvals", { method: "POST", body: JSON.stringify({
          application_id: appId, step: "제출", actor_user_id: u.user_id, decision: "제출",
          comment: `첨부 삭제 — ${f.kind ?? "기타"} / ${String(f.file_name).slice(0, 60)}` }) }).catch(() => {});
        return json({ ok: true });
      }

      // 갑문 후보 (등급 + 통과창)
      if (c === "lock-candidates" && req.method === "GET") {
        const u = await requireUser(req);
        const rows = await pg(`berth_applications?select=gross_tonnage,dwt,loa_m,draft_m,use_from,use_to,`
          + `applicant_user_id&application_id=eq.${appId}`) as Record<string, unknown>[];
        const app = one(rows);
        if (!app) throw new HttpError(404, "신청서를 찾을 수 없습니다.");
        // 상세와 같은 격리 규칙 — 이 경로에만 빠져 있었다.
        if (u.role === "신청자" && app.applicant_user_id !== u.user_id) {
          throw new HttpError(403, "본인 신청서만 볼 수 있습니다.");
        }
        if (!app.use_from || !app.use_to) throw new HttpError(400, "사용기간이 없습니다.");
        const ch = decideChamber(app.gross_tonnage == null ? null : Number(app.gross_tonnage),
                                 app.dwt == null ? null : Number(app.dwt));
        const windows = await lockCandidates(String(app.use_from), String(app.use_to));
        return json({ ...ch, windows, note: ch.basis === "GT추정"
          ? "공개 API 가 DWT 를 제공하지 않아 총톤수로 추정한 등급입니다."
          : undefined });
      }

      // 갑문 배정 요청 (중간관리자 → 최종관리자)
      if (c === "lock-request" && req.method === "POST") {
        const u = requireRole(await requireUser(req), "중간관리자", "최종관리자");
        const body = await req.json();
        const { chamber, windowFrom } = body;
        if (!["대갑문", "소갑문"].includes(chamber)) throw new HttpError(400, "chamber 는 대갑문|소갑문");
        if (!windowFrom) throw new HttpError(400, "통과창을 골라야 합니다.");
        const reqApp = one(await pg(`berth_applications?select=applicant_user_id,gross_tonnage,dwt,`
          + `use_from,use_to&application_id=eq.${appId}`) as Record<string, unknown>[]);
        if (!reqApp) throw new HttpError(404, "신청서를 찾을 수 없습니다.");
        assertNotSelf(reqApp, u);

        // ⚠ 통과창·고조·판정근거를 클라이언트가 보낸 값 그대로 저장하면, 최종관리자는
        //   '요청자가 써 넣은 숫자'를 다시 읽고 승낙하는 셈이 된다. 조위는 배가 갑문을
        //   지날 수 있는지를 정하는 값이라 그러면 안 된다 → 서버가 다시 계산해서
        //   후보 목록 안에 있는 창인지 확인하고, 저장은 **서버가 계산한 값**으로 한다.
        if (!reqApp.use_from || !reqApp.use_to) throw new HttpError(400, "사용기간이 없습니다.");
        const cands = await lockCandidates(String(reqApp.use_from), String(reqApp.use_to));
        const picked = cands.find((w) => w.windowFrom === windowFrom);
        if (!picked) {
          throw new HttpError(409, "고른 통과창이 지금 조석 자료와 맞지 않습니다. 후보를 다시 불러와 주세요.");
        }
        // 등급도 서버 판정을 정본으로 두되, 결재자가 바꾼 경우는 '수동'으로 남긴다.
        const auto = decideChamber(reqApp.gross_tonnage == null ? null : Number(reqApp.gross_tonnage),
                                   reqApp.dwt == null ? null : Number(reqApp.dwt));
        const basis = chamber === auto.chamber ? auto.basis : "수동";
        // 상태를 먼저 옮긴다. 이 전이가 곧 배타 잠금이라, 두 번 눌러도 두 번째는 409 로 막히고
        // 같은 신청서에 '요청' 배정이 여러 개 생기지 않는다.
        await transition(appId, ["중간승인"], { status: "갑문배정요청" });
        let rows: Record<string, unknown>[];
        try {
          rows = await pg("lock_assignments?select=*", {
            method: "POST", headers: { Prefer: "return=representation" },
            body: JSON.stringify({
              application_id: appId, chamber, chamber_basis: basis,
              high_tide_at: picked.highTideAt, high_tide_cm: picked.highTideCm,
              window_from: picked.windowFrom, window_to: picked.windowTo,
              status: "요청", requested_by: u.user_id }),
          }) as Record<string, unknown>[];
        } catch (e) {
          // 배정 행을 못 만들었으면 상태도 되돌린다. 안 그러면 배정 없는 '갑문배정요청'이
          // 최종관리자 결재함에 뜨고 아무도 처리할 수 없다.
          await transition(appId, ["갑문배정요청"], { status: "중간승인" }).catch(() => {});
          throw e;
        }
        // 요청 메모는 결재 이력에 남는다 — 왜 이 통과창을 골랐는지가 승낙 판단의 근거다.
        const memo = typeof body.comment === "string" ? body.comment.trim() : "";
        await pg("application_approvals", { method: "POST", body: JSON.stringify({
          application_id: appId, step: "갑문배정요청", actor_user_id: u.user_id,
          decision: "승인", comment: `${chamber} 배정 요청${memo ? ` — ${memo}` : ""}` }) });
        return json(one(rows), 201);
      }
      throw new HttpError(404, "알 수 없는 applications 경로");
    }

    // ── 알림 ──────────────────────────────────────────────────────────────
    if (a === "notifications") {
      const u = await requireUser(req);

      if (!b && req.method === "GET") {
        try {
          const rows = await pg(`app_notifications?select=*&user_id=eq.${u.user_id}`
            + `&order=created_at.desc&limit=50`) as Record<string, unknown>[];
          const list = Array.isArray(rows) ? rows : [];
          return json({ items: list, unread: list.filter((x) => !x.read_at).length });
        } catch (e) {
          // db/migration_notifications.sql 이 아직 안 돌았으면 테이블이 없다.
          // 종 아이콘 하나 때문에 화면이 깨지면 안 되므로 빈 목록으로 내려간다.
          if (isMissingSchema(e, "app_notifications")) {
            console.warn("[notifications] 테이블 없음 — 마이그레이션 필요");
            return json({ items: [], unread: 0, needsMigration: true });
          }
          throw e;
        }
      }

      // 읽음 처리 — 목록을 열면 전부 읽은 것으로 본다.
      if (b === "read" && req.method === "POST") {
        const body = await req.json().catch(() => ({}));
        const ids = Array.isArray(body?.ids) ? body.ids.map(Number).filter(Number.isFinite) : null;
        let q = `app_notifications?user_id=eq.${u.user_id}&read_at=is.null`;
        if (ids && ids.length) q += `&notification_id=in.(${ids.join(",")})`;
        await pg(q, { method: "PATCH", body: JSON.stringify({ read_at: new Date().toISOString() }) });
        return json({ ok: true });
      }
      throw new HttpError(404, "알 수 없는 notifications 경로");
    }

    // ── 갑문 배정 현황판 (대/소갑문 2단 타임라인) ──────────────────────────
    if (a === "lock-assignments" && !b && req.method === "GET") {
      const u = await requireUser(req);
      const url = new URL(req.url);
      // ⚠ 쿼리스트링을 그대로 이어 붙이면 service_role 질의에 임의 필터를 끼울 수 있다.
      //   ISO 시각으로 파싱해 정규화된 값만 쓴다(파싱 실패 시 기본값).
      const isoParam = (v: string | null, fallback: number) => {
        const t = v ? Date.parse(v) : NaN;
        return new Date(Number.isFinite(t) ? t : fallback).toISOString();
      };
      const from = isoParam(url.searchParams.get("from"), Date.now() - 1 * DAY);
      const to = isoParam(url.searchParams.get("to"), Date.now() + 4 * DAY);

      // 창이 조회구간과 겹치는 배정만. 신청서 제원을 함께 끌어와야 막대에 이름을 쓸 수 있다.
      const embed = "application_id,vessel_name,berth_code,call_sign,gross_tonnage,dwt,"
        + "loa_m,draft_m,org_name,status,applicant_user_id";
      const rows = await pg(`lock_assignments?select=*,berth_applications(${embed})`
        + `&window_to=gte.${from}&window_from=lte.${to}&order=window_from.asc&limit=300`) as
        Record<string, unknown>[];

      // 신청자에게 보이는 범위 — 알림(이해관계자 공유)과 앞뒤가 맞아야 한다.
      //   · 승낙된 배정  = 확정 갑문 배정표. 관계자 공유 정보라 모두 볼 수 있다.
      //     단 남의 건은 선명·호출부호·선석까지만 — 제원·업체명은 신청서 본문에 속한다.
      //   · 요청/반려 건 = 아직 심사 중이다. 본인 것만.
      const SHARED = ["vessel_name", "berth_code", "call_sign"];
      const list = (rows || []).flatMap((r) => {
        if (u.role !== "신청자") return [r];
        const app = (r.berth_applications || {}) as Record<string, unknown>;
        if (app.applicant_user_id === u.user_id) return [r];
        if (r.status !== "승인") return [];
        const lean: Record<string, unknown> = {};
        for (const k of SHARED) lean[k] = app[k] ?? null;
        return [{ ...r, berth_applications: lean }];
      });

      // 실측 만조 — 타임라인 배경의 고조 눈금.
      const highs = await pg(`tide_extremes?select=tph_time,tph_level_cm&hl_code=eq.H`
        + `&tph_time=gte.${from}&tph_time=lte.${to}&order=tph_time.asc`);
      return json({ from, to, assignments: list, highs });
    }

    // ── 갑문 배정 결재 (최종관리자) ────────────────────────────────────────
    if (a === "lock-assignments" && c === "decide" && req.method === "POST") {
      const u = requireRole(await requireUser(req), "최종관리자");
      const laId = Number(b);
      if (!Number.isFinite(laId)) throw new HttpError(400, "잘못된 배정 번호");
      const { decision, comment, settlement } = await req.json();
      if (!["승인", "반려"].includes(decision)) throw new HttpError(400, "decision 은 승인|반려");
      // 승낙 전 확인 — 본인 건인지, 자기가 올린 요청인지, 선석이 겹치는지.
      const pre = one(await pg(`lock_assignments?select=application_id,requested_by,status,`
        + `berth_applications(application_id,applicant_user_id,berth_code,use_from,use_to)`
        + `&lock_assignment_id=eq.${laId}`) as Record<string, unknown>[]);
      if (!pre) throw new HttpError(404, "배정 요청을 찾을 수 없습니다.");
      if (pre.status !== "요청") throw new HttpError(409, `이미 '${pre.status}' 처리된 배정입니다.`);
      const preApp = (pre.berth_applications || {}) as Record<string, unknown>;
      assertNotSelf(preApp, u);
      if (pre.requested_by === u.user_id) {
        throw new HttpError(403, "배정을 요청한 사람이 그 요청을 승낙할 수 없습니다.");
      }
      // 요청과 승낙 사이에 다른 건이 같은 선석을 채갔을 수 있다 — 도장 찍기 직전에 다시 본다.
      if (decision === "승인") await assertNoBerthConflict(preApp, Number(pre.application_id));

      // 배정 행을 '요청'일 때만 집는다 — 이 조건부 PATCH 가 배타 잠금이다.
      // 두 사람이 동시에 눌러도 한 명만 0행이 아닌 결과를 받고, 이미 결재된 배정이나
      // 반려된 배정을 되살리는 재결재도 여기서 막힌다.
      const claimed = await pg(`lock_assignments?lock_assignment_id=eq.${laId}`
        + `&status=eq.${encodeURIComponent("요청")}`, {
        method: "PATCH", headers: { Prefer: "return=representation" },
        body: JSON.stringify({
          status: decision, decided_by: u.user_id, decided_at: new Date().toISOString(),
          decide_comment: comment ?? null }),
      }) as Record<string, unknown>[];
      const la = one(claimed) as (Record<string, unknown> & { application_id: number }) | null;
      if (!la) {
        const cur = await pg(`lock_assignments?select=status&lock_assignment_id=eq.${laId}`) as
          { status: string }[];
        const st = one(cur)?.status;
        throw new HttpError(st ? 409 : 404, st
          ? `이미 '${st}' 처리된 배정입니다.`
          : "배정 요청을 찾을 수 없습니다.");
      }

      const next = decision === "승인" ? "최종승인" : "중간승인";   // 반려면 직전 단계로 되돌린다
      const patch: Record<string, unknown> = { status: next };
      if (decision === "승인") {
        patch.approved_at = new Date().toISOString();
        patch.approved_by = u.user_id;
        // 서식 우측 승낙란 — 사용료·면제·징수 일정을 승낙과 같은 도장에 담는다.
        Object.assign(patch, pickSettle(settlement));
      }
      try {
        await transition(la.application_id, ["갑문배정요청"], patch);
      } catch (e) {
        // 신청서 전이가 깨졌으면 방금 집은 배정을 '요청'으로 되돌린다.
        // 결재 이력만 남고 상태는 그대로인 어긋난 결과를 만들지 않는다.
        // ⚠ 조건 없이 되돌리면, 그 사이 신청 취소로 '반려' 처리된 배정까지 '요청'으로
        //   되살아나 아무도 처리할 수 없는 유령이 된다. 방금 우리가 집은 값일 때만 되돌린다.
        await pg(`lock_assignments?lock_assignment_id=eq.${laId}`
          + `&status=eq.${encodeURIComponent(decision)}&decided_by=eq.${u.user_id}`, {
          method: "PATCH", body: JSON.stringify({
            status: "요청", decided_by: null, decided_at: null, decide_comment: null }) }).catch(() => {});
        throw e;
      }
      await pg("application_approvals", { method: "POST", body: JSON.stringify({
        application_id: la.application_id, step: "최종승인", actor_user_id: u.user_id,
        decision, comment: comment ?? null }) });

      // ── 알림 ──
      const appRows = await pg(`berth_applications?select=vessel_name,berth_code,applicant_user_id`
        + `&application_id=eq.${la.application_id}`) as Record<string, unknown>[];
      const app = one(appRows) || {};
      const who = `${app.vessel_name || `신청서 #${la.application_id}`}`
        + `${app.berth_code ? ` · ${app.berth_code}선석` : ""}`;
      const win = `${fmtKst(String(la.window_from))} ~ ${fmtKst(String(la.window_to)).slice(-5)}`;

      if (decision === "승인") {
        // 승낙 = 배정 확정. 이해관계자 전원에게 알린다.
        const list = await stakeholders();
        await notify(list.map((x) => ({
          user_id: x.user_id, kind: "승낙",
          title: `${la.chamber} 통과 승낙 · ${who}`,
          body: `통과창 ${win}${la.high_tide_cm ? ` · 고조 ${la.high_tide_cm}cm` : ""}`
            + `${comment ? ` — ${comment}` : ""}`,
          application_id: la.application_id, lock_assignment_id: laId,
          // 신청서 본문은 본인·중간관리자만 열 수 있다.
          can_open: x.role === "중간관리자" || x.user_id === app.applicant_user_id,
        })));
      } else if (app.applicant_user_id) {
        // 반려는 당사자만 알면 된다(중간승인 단계로 되돌아가 재요청 대상이 된다).
        await notify([{
          user_id: app.applicant_user_id, kind: "반려",
          title: `갑문 배정 반려 · ${who}`,
          body: `${comment || "사유 미기재"} — 다른 통과창으로 재요청 예정입니다.`,
          application_id: la.application_id, lock_assignment_id: laId, can_open: true,
        }]);
      }
      return json({ ok: true, status: next });
    }

    return null;   // 워크플로 경로 아님
  } catch (e) {
    if (e instanceof HttpError) return json({ error: e.message }, e.status);
    // 내부 쿼리·테이블 구조가 그대로 화면에 뜨면 안 된다. 자세한 건 로그로만 남긴다.
    console.error("[workflow]", e);
    return json({ error: "요청을 처리하지 못했습니다. 잠시 후 다시 시도해 주세요." }, 500);
  }
}
