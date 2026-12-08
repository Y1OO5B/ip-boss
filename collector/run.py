#!/usr/bin/env python3
"""
IP-BOSS · 수집 오케스트레이터 (Phase C)
소스별 endpoint(코드 기본값, EP_<id> env 로 덮어쓰기)로 fetch→정규화→Supabase upsert.

실행 모드:
  일반(cron):  status='ready' 만 적재. 'needs_tags'/'off' 는 SKIP(로그만).
  PROBE=1:     ready+needs_tags 를 샘플 호출만(적재 없음) 하고 응답 앞부분·item 수를 출력.
               응답 형식 확인용. PROBE 는 항상 exit 0 (실패 메일 방지).

로컬:  DATA_GO_KR_SERVICE_KEY=.. SUPABASE_URL=.. SUPABASE_SERVICE_ROLE_KEY=.. python3 collector/run.py
CI:    .github/workflows/collect.yml (Secrets 주입 · Run workflow 의 probe 체크박스)
"""
import os, sys, traceback
from datetime import datetime, timedelta, timezone
sys.path.insert(0, os.path.dirname(__file__))
import common
import adapters
from sources import SOURCES

PROBE = os.environ.get("PROBE", "").strip() in ("1", "true", "yes")
KST = timezone(timedelta(hours=9))


def endpoint_of(s: dict) -> str:
    return os.environ.get(s["endpoint_env"], "").strip() or s.get("endpoint", "").strip()


def params_of(s: dict) -> dict:
    """dynamic_dates 가 있으면 오늘 기준 상대일자를 채운다."""
    p = dict(s.get("params") or {})
    now = datetime.now(KST)
    for key, delta in (s.get("dynamic_dates") or {}).items():
        p[key] = (now + timedelta(days=delta)).strftime("%Y-%m-%d 00:00:00.000")
    return p


def probe_source(s: dict) -> tuple[str, int, str]:
    """샘플 호출만. 적재 없음."""
    endpoint = endpoint_of(s)
    if s["status"] == "off" or not endpoint:
        return ("skip", 0, "off 또는 endpoint 없음")
    p = params_of(s)
    p.setdefault("numOfRows", 3)
    raw = common.datago_get(endpoint, p)
    text = raw.decode("utf-8", errors="replace")
    n = text.count("<item>")
    common.log(f"      ↳ {endpoint}")
    common.log(f"      ↳ items={n} total={common.total_count(raw)} head: {' '.join(text.split())[:420]}")
    return ("probe", n, "샘플 호출 완료")


def run_source(s: dict) -> tuple[str, int, str]:
    if s["status"] != "ready":
        return ("skip", 0, f"status={s['status']}")
    endpoint = endpoint_of(s)
    if not endpoint:
        return ("skip", 0, f"endpoint 없음 ({s['endpoint_env']})")
    s = {**s, "endpoint": endpoint}

    if s.get("adapter"):                                   # 소스별 어댑터
        rows, note = adapters.COLLECTORS[s["adapter"]](s)
    else:                                                  # 단순 태그→컬럼 매핑
        if not s.get("field_map"):
            return ("skip", 0, "field_map 비어 있음")
        raw = common.datago_get(endpoint, params_of(s))
        rows = (common.parse_rows_json(raw, s["item_path"], s["field_map"]) if s["format"] == "json"
                else common.parse_rows_xml(raw, s["item_path"], s["field_map"]))
        note = f"{len(rows)}행"
    if not rows:
        return ("skip", 0, f"적재할 행 없음 ({note})")
    n = common.supabase_upsert(s["table"], rows, s["on_conflict"])
    return ("ok", n, f"{note} → {s['table']} upsert {n}")


def main():
    if PROBE:
        if not common.SERVICE_KEY:
            sys.exit("[collector] PROBE: DATA_GO_KR_SERVICE_KEY 필요")
        common.log("PROBE 모드 — 샘플 호출만, 적재 없음")
    else:
        common.require_env()
    ok = skip = fail = cfg = up = 0
    for s in SOURCES:
        tag = f"{s['id']} {s['title']}"
        try:
            status, n, msg = (probe_source if PROBE else run_source)(s)
            common.log(f"[{status.upper():5}] {tag}  {msg}")
            ok += status in ("ok", "probe"); skip += status == "skip"
        except common.UpstreamError as e:
            up += 1
            common.log(f"[UPSTR] {tag}  {e}")
        except common.ConfigError as e:
            cfg += 1
            sql = {"vessels": "db/migration_collector.sql",
                   "lock_slots": "db/migration_lock_vessel.sql"}.get(s.get("table"), "db/ 마이그레이션")
            kind = ("Supabase 인증 실패" if isinstance(e, common.SupabaseAuthError)
                    else f"DB 마이그레이션 필요({sql})")
            common.log(f"[CONFIG] {tag}  {kind} — {e}")
        except Exception as e:
            fail += 1
            common.log(f"[FAIL ] {tag}  {e}")
            if not PROBE:
                traceback.print_exc()
    if up:
        common.log(f"⚠ data.go.kr 장애로 {up}개 소스 수집 실패 — 외부 문제라 cron 은 실패 처리하지 않습니다"
                   " (upsert 는 누적이므로 다음 회차에 만회됩니다).")
    if cfg:
        common.log("⚠ 위 [CONFIG] 항목은 설정/스키마 문제입니다 — cron 은 실패 처리하지 않습니다. "
                   "인증 실패면 SUPABASE_SERVICE_ROLE_KEY 재등록, "
                   "마이그레이션 필요면 Supabase SQL Editor 에서 db/migration_collector.sql 1회 실행.")
    common.log(f"완료 — ok={ok} skip={skip} upstream={up} config={cfg} fail={fail}" + ("  (PROBE)" if PROBE else ""))
    sys.exit(0 if PROBE else (1 if fail else 0))


if __name__ == "__main__":
    main()
