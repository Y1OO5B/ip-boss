"""
IP-BOSS · Collector 공통 엔진 (Phase C)
- data.go.kr XML/JSON 호출 → 정규화 → Supabase(PostgREST) upsert.
- 비밀키는 환경변수에서만 읽음(코드/레포에 값 없음).
설계 근거: docs/DATASET-CATALOG.md, docs/DATA-NECESSITY.md
"""
from __future__ import annotations
import os, sys, json, time, urllib.parse, urllib.request, urllib.error
import xml.etree.ElementTree as ET

# ── 환경변수 (GitHub Actions Secret / .env) ─────────────────────────────────
SERVICE_KEY   = os.environ.get("DATA_GO_KR_SERVICE_KEY", "")
SUPABASE_URL  = os.environ.get("SUPABASE_URL", "").rstrip("/")
SERVICE_ROLE  = os.environ.get("SUPABASE_SERVICE_ROLE_KEY", "")

def require_env():
    missing = [k for k, v in {
        "DATA_GO_KR_SERVICE_KEY": SERVICE_KEY,
        "SUPABASE_URL": SUPABASE_URL,
        "SUPABASE_SERVICE_ROLE_KEY": SERVICE_ROLE,
    }.items() if not v]
    if missing:
        sys.exit(f"[collector] 환경변수 누락: {', '.join(missing)} — .env / Actions Secret 확인")

def log(*a):
    print("[collector]", *a, flush=True)

class ConfigError(RuntimeError):
    """설정/스키마 미비 — 코드 버그가 아니므로 cron 을 실패시키지 않는다(메일 방지)."""

class SupabaseAuthError(ConfigError):
    """Supabase 401/403 — 키/권한 문제."""

class MigrationRequiredError(ConfigError):
    """upsert 충돌키에 해당하는 unique 제약이 없음 — db/ 마이그레이션 미적용."""

class UpstreamError(RuntimeError):
    """data.go.kr 쪽 장애(타임아웃·5xx). 우리 코드 문제가 아니고 다음 회차에 자동 복구되므로
    cron 을 실패시키지 않는다 — 매시 실패 메일이 오면 진짜 오류를 놓친다."""

def _http(req, timeout=60):
    """urlopen + 오류 시 응답 본문을 메시지에 포함(원인 파악용)."""
    try:
        return urllib.request.urlopen(req, timeout=timeout)
    except urllib.error.HTTPError as e:
        body = ""
        try:
            body = e.read().decode("utf-8", "replace")[:300]
        except Exception:
            pass
        if e.code in (401, 403):
            raise SupabaseAuthError(f"HTTP {e.code} — {body or '(본문 없음)'}") from None
        if e.code == 400 and ("42P10" in body or "ON CONFLICT" in body
                              or "PGRST204" in body or "Could not find the" in body):
            raise MigrationRequiredError(f"HTTP {e.code} — {body}") from None
        raise RuntimeError(f"HTTP {e.code} — {body or '(본문 없음)'}") from None

# ── data.go.kr 호출 ─────────────────────────────────────────────────────────
def datago_get(endpoint: str, params: dict) -> bytes:
    """
    endpoint: 데이터셋 '상세기능'의 요청주소(승인 후 확인). serviceKey는 자동 부착.
    ※ data.go.kr 키는 이미 URL-encode 되어 배포되는 경우가 많음 → 그대로 쿼리에 붙이고
      2차 인코딩을 피하기 위해 serviceKey는 문자열로 직접 이어붙인다.
    """
    q = urllib.parse.urlencode({k: v for k, v in params.items() if v is not None})
    sep = "&" if "?" in endpoint else "?"
    url = f"{endpoint}{sep}serviceKey={SERVICE_KEY}&{q}"
    req = urllib.request.Request(url, headers={"Accept": "application/xml, application/json"})
    # data.go.kr 게이트웨이는 간헐적으로 응답이 지연/끊긴다. 다일자 순회 소스는 호출이 많아
    # 한 번의 일시 오류로 전체가 죽지 않도록 짧게 재시도한다(항구적 오류는 그대로 올림).
    last = None
    for attempt in range(3):
        try:
            with urllib.request.urlopen(req, timeout=20) as r:
                return r.read()
        except urllib.error.HTTPError as e:
            if e.code < 500:
                raise
            last = e
        except (urllib.error.URLError, TimeoutError, OSError) as e:
            last = e
        time.sleep(1.0 * (attempt + 1))
    raise UpstreamError(f"data.go.kr 응답 없음(3회 재시도): {last}")

def parse_rows_xml(raw: bytes, item_path: str, field_map: dict) -> list[dict]:
    """
    raw XML → [{our_col: value}]. item_path 예: './/item'.
    field_map: {소스태그: 우리컬럼} — 태그가 없으면 그 컬럼은 생략(부분 적재 허용).
    data.go.kr 표준 봉투(<resultCode>00</resultCode>)면 실패코드 검사.
    """
    root = ET.fromstring(raw)
    rc = root.findtext(".//resultCode")
    if rc not in (None, "00", "0"):
        raise RuntimeError(f"data.go.kr resultCode={rc} msg={root.findtext('.//resultMsg')}")
    rows = []
    for it in root.findall(item_path):
        row = {}
        for src, col in field_map.items():
            v = it.findtext(src)
            if v is not None and v != "":
                row[col] = v.strip()
        if row:
            rows.append(row)
    return rows

def parse_rows_json(raw: bytes, item_path: list[str], field_map: dict) -> list[dict]:
    """KHOA 등 JSON용. item_path: 중첩 키 리스트(예: ['result','data'])."""
    obj = json.loads(raw.decode("utf-8"))
    for k in item_path:
        obj = obj.get(k, {}) if isinstance(obj, dict) else {}
    items = obj if isinstance(obj, list) else [obj] if obj else []
    out = []
    for it in items:
        row = {col: it.get(src) for src, col in field_map.items() if it.get(src) not in (None, "")}
        if row:
            out.append(row)
    return out

# ── Supabase(PostgREST) upsert ──────────────────────────────────────────────
def supabase_upsert(table: str, rows: list[dict], on_conflict: str) -> int:
    """
    service_role 키로 upsert. on_conflict=충돌 컬럼(예: 'code'). RLS 우회.

    PostgREST 벌크 insert 는 한 요청 안의 모든 객체가 같은 키를 가져야 한다(PGRST102).
    ⚠ 예전에는 키 합집합으로 없는 키를 None 으로 채워 이 제약을 피했는데,
      Prefer: resolution=merge-duplicates 가 그 None 까지 EXCLUDED 로 덮어써
      **기존에 저장돼 있던 실제 값이 지워졌다**(예: 출항신고 전 선박의 etd 가 NULL 로).
      게다가 어댑터가 일부러 None 을 걸러낸 것(adapters.ship_io)을 무력화했다.
    → 키 조합이 같은 행끼리 그룹으로 나눠 여러 번 POST 한다. None 은 전송하지 않는다.
    """
    if not rows:
        return 0
    # None 은 아예 보내지 않는다. 어댑터가 dict 리터럴로 키를 항상 포함하더라도(berth_use 의
    # loa/beam/draft/cargo_qty) 값이 없으면 '모르는 것'이지 'NULL 로 지우라'는 뜻이 아니다.
    keys_needed = [c.strip() for c in on_conflict.split(",") if c.strip()]
    clean = []
    for r in rows:
        c = {k: v for k, v in r.items() if v is not None}
        if all(k in c for k in keys_needed):        # 충돌키가 사라진 행은 upsert 불가 → 제외
            clean.append(c)
    if not clean:
        return 0
    groups: dict[tuple, list[dict]] = {}
    for r in clean:
        groups.setdefault(tuple(sorted(r)), []).append(r)
    return sum(_upsert_batch(table, g, on_conflict) for g in groups.values())


def _upsert_batch(table: str, rows: list[dict], on_conflict: str) -> int:
    """키 구성이 동일한 행 묶음 하나를 전송."""
    if not rows:
        return 0
    url = f"{SUPABASE_URL}/rest/v1/{table}?on_conflict={on_conflict}"
    body = json.dumps(rows).encode("utf-8")
    req = urllib.request.Request(url, data=body, method="POST", headers={
        "apikey": SERVICE_ROLE,
        "Authorization": f"Bearer {SERVICE_ROLE}",
        "Content-Type": "application/json",
        "Prefer": "resolution=merge-duplicates,return=minimal",
    })
    with _http(req) as r:
        if r.status not in (200, 201, 204):
            raise RuntimeError(f"supabase upsert {table} → {r.status}")
    return len(rows)

# ── 어댑터 공용 헬퍼 (Phase C-2) ────────────────────────────────────────────
KST_OFFSET = "+09:00"

def parse_items_xml(raw: bytes) -> list[dict]:
    """data.go.kr 표준 봉투 → [{태그: 텍스트}] (필드매핑 없이 통째로)."""
    root = ET.fromstring(raw)
    rc = root.findtext(".//resultCode")
    if rc not in (None, "00", "0"):
        raise RuntimeError(f"data.go.kr resultCode={rc} msg={root.findtext('.//resultMsg')}")
    out = []
    for it in root.findall(".//item"):
        row = {}
        for ch in it:
            t = (ch.text or "").strip()
            if t:
                row[ch.tag] = t
        if row:
            out.append(row)
    return out

def total_count(raw: bytes) -> int:
    try:
        return int(ET.fromstring(raw).findtext(".//totalCount") or 0)
    except Exception:
        return 0

def kst_iso(yyyymmdd: str, hhmm: str | None = None) -> str | None:
    """'20260825' + '0803' → '2026-08-25T08:03:00+09:00'. 형식 불량이면 None."""
    d = (yyyymmdd or "").strip()
    if len(d) != 8 or not d.isdigit():
        return None
    t = (hhmm or "0000").strip().zfill(4)
    if len(t) != 4 or not t.isdigit() or int(t[:2]) > 23 or int(t[2:]) > 59:
        return None
    return f"{d[:4]}-{d[4:6]}-{d[6:8]}T{t[:2]}:{t[2:]}:00{KST_OFFSET}"

def kst_iso_compact(yyyymmddhhmm: str) -> str | None:
    """'202608240700' → ISO. 길이 12 아니면 None."""
    s = (yyyymmddhhmm or "").strip()
    return kst_iso(s[:8], s[8:12]) if len(s) >= 12 else None

def kst_iso_dt(s: str) -> str | None:
    """'2026-08-25 10:30:00.000'(KST) → '2026-08-25T10:30:00+09:00'. 불량이면 None."""
    v = (s or "").strip()
    if len(v) < 16 or v[4] != "-" or v[7] != "-":
        return None
    return kst_iso(v[:4] + v[5:7] + v[8:10], v[11:13] + v[14:16])


def num(v, cast=float):
    try:
        n = cast(str(v).strip())
        return n if n != 0 else None
    except Exception:
        return None

def supabase_get(path: str) -> list:
    """service_role 로 PostgREST GET (예: 'berths?select=code')."""
    req = urllib.request.Request(f"{SUPABASE_URL}/rest/v1/{path}", headers={
        "apikey": SERVICE_ROLE, "Authorization": f"Bearer {SERVICE_ROLE}",
    })
    with _http(req, timeout=30) as r:
        return json.loads(r.read().decode("utf-8"))
