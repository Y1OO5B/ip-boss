"""
IP-BOSS · 소스별 수집 어댑터 (Phase C-2)

단순 태그→컬럼 매핑으로 처리되지 않는 소스(날짜 파싱·파생키·선석코드 FK·1행→N행)를
소스별 함수로 처리한다. 각 어댑터는 (rows, note) 를 반환하고 run.py 가 upsert 한다.

선석코드 매핑 근거: 해양수산부_항만시설제원코드(data.go.kr 15119666) 인천항 MB 코드
  MB{부두}-{NN} → 선석번호 = 부두×10 + NN   (내항 44행 전부 일치, 2026-08 검증)
  예) MB4-01=41선석 · MB7-03=73선석. ※코드표의 '시설명' 컬럼은 행 밀림 오류가 있어 미사용.
"""
from __future__ import annotations
import re
import time
from datetime import datetime, timedelta, timezone

import common

KST = timezone(timedelta(hours=9))


def _now():
    return datetime.now(KST)


def _ymd(d):
    return d.strftime("%Y%m%d")


_berth_cache: set[str] | None = None


def known_berths() -> set[str]:
    """Supabase berths.code 집합. FK 위반(없는 선석) 행을 미리 걸러낸다."""
    global _berth_cache
    if _berth_cache is None:
        try:
            _berth_cache = {str(r["code"]) for r in common.supabase_get("berths?select=code")}
        except Exception as e:
            common.log(f"      ↳ berths 조회 실패({e}) — 선석 필터 생략")
            _berth_cache = set()
    return _berth_cache


def berth_code(fac_code: str | None, fac_sub: str | None = None) -> str | None:
    """'MB4'+'01' 또는 'MB7-03&#xD;(1)' → '41'/'73'. 내항(MB1~MB8)만 인정."""
    s = (fac_code or "").strip().upper()
    m = re.match(r"MB([1-8])(?:-(\d{1,2}))?", s)
    if not m:
        return None
    sub = m.group(2) if m.group(2) is not None else (fac_sub or "").strip()
    if not sub or not sub.isdigit():
        return None
    return str(int(m.group(1)) * 10 + int(sub))


# ── 1) 조석표 → tide_extremes ───────────────────────────────────────────────
def tide_graph(s: dict) -> tuple[list[dict], str]:
    """getLmLgTideGraph: 1행(하루) → 만조 AM/PM 2행. 수위 cm."""
    now = _now()
    rows, seen = [], set()
    # 연도 경계를 넘는 창은 searchYear 별로 나눠 호출
    for year in sorted({(now - timedelta(days=3)).year, (now + timedelta(days=30)).year}):
        raw = common.datago_get(s["endpoint"], {
            "numOfRows": 500, "pageNo": 1, "searchYear": year,
            "searchInspDtFrom": _ymd(now - timedelta(days=3)),
            "searchInspDtTo": _ymd(now + timedelta(days=30)),
        })
        for it in common.parse_items_xml(raw):
            d = it.get("inspDt")
            for tm_key, lv_key in (("ftideWtrLvlAmTm", "ftideWtrLvlAm"), ("ftideWtrLvlPmTm", "ftideWtrLvlPm")):
                t = common.kst_iso(d, it.get(tm_key))
                lv = common.num(it.get(lv_key))
                if not t or lv is None or (t, "H") in seen:
                    continue
                seen.add((t, "H"))
                rows.append({"tph_time": t, "tph_level_cm": round(lv, 1), "hl_code": "H"})
    return rows, f"만조 {len(rows)}건"


# ── 2) 갑문 통과선박 → lock_slots ──────────────────────────────────────────
def lock_transit(s: dict) -> tuple[list[dict], str]:
    """getLmLgShipIoport: 갑문 개폐시각(lgOpenDttm/lgCloseDttm) → 슬롯."""
    now = _now()
    raw = common.datago_get(s["endpoint"], {
        "numOfRows": 500, "pageNo": 1, "searchYear": now.year,
        "searchInspDtFrom": _ymd(now - timedelta(days=3)),
        "searchInspDtTo": _ymd(now + timedelta(days=3)),
    })
    rows, seen = [], set()
    for it in common.parse_items_xml(raw):
        d = it.get("inspDt")
        sid = "-".join(x for x in (d, it.get("ioTm"), it.get("callLetter"), it.get("seq")) if x)
        if not d or not sid or sid in seen:
            continue
        # 갑문 통과 순서: 폐문(lgCloseDttm)에 갑문이 닫히며 통수 시작 → 개문(lgOpenDttm)에 열려 통과 완료.
        # 따라서 슬롯 구간 = 두 시각의 [이른쪽, 늦은쪽]. (원문 그대로 넣으면 close<open 역전)
        ts = sorted(t for t in (common.kst_iso(d, it.get("lgCloseDttm")),
                                common.kst_iso(d, it.get("lgOpenDttm"))) if t)
        if not ts:
            continue
        seen.add(sid)
        # berthNo 원문 예: '5부두 51선석' → 선석코드 '51'(두자리 숫자) 추출, 실패 시 원문 보존
        bn = (it.get("berthNo") or "").strip()
        m = re.search(r"(\d{2})\s*선석", bn)
        rows.append({
            "slot_id": sid, "open_at": ts[0], "close_at": ts[-1] if len(ts) > 1 else None,
            # shipNm 은 선명이 아니라 등록/IMO 번호가 섞여 들어옴(예 '9310771','HP6479') → 저장 안 함.
            # 선명은 Edge Function 에서 vessels.call_sign 조인으로 해결.
            "call_sign": it.get("callLetter"),
            "berth_code": m.group(1) if m else (bn or None),
            "direction": {"1": "입거", "2": "출거"}.get((it.get("ioCd") or "").strip()),
            # ioTm 이 비면 kst_iso 가 '0000'(자정)으로 채워 엉뚱한 시각이 된다 → 없으면 None.
            "io_at": common.kst_iso(d, it["ioTm"]) if (it.get("ioTm") or "").strip() else None,
        })
    return rows, f"갑문 슬롯 {len(rows)}건"


# ── 3) 선석이용 → assignments ──────────────────────────────────────────────
def berth_use(s: dict) -> tuple[list[dict], str]:
    """
    getBerthUse: 전량(50만건+) 오래된순 정렬 → totalCount 읽고 꼬리(최신)만 가져온다.
    facCode+facSubCode → 선석코드. berths 에 없는 선석은 FK 위반이라 제외.
    """
    tail = int(s.get("tail", 500))
    head = common.datago_get(s["endpoint"], {"numOfRows": 1, "endRow": 1, "skipRow": 0})
    total = common.total_count(head)
    if total <= 0:
        return [], "totalCount=0"
    raw = common.datago_get(s["endpoint"], {
        "numOfRows": tail, "endRow": total, "skipRow": max(0, total - tail),
    })
    ok = known_berths()
    rows, dropped = {}, 0
    for it in common.parse_items_xml(raw):
        if it.get("prtAtCode") and it["prtAtCode"] != "030":      # 030 = 인천
            continue
        code = berth_code(it.get("facCode"), it.get("facSubCode"))
        if not code or (ok and code not in ok):
            dropped += 1
            continue
        aid = "-".join(x for x in (it.get("keyCallLetter"), it.get("keyYr"), it.get("keySerNo")) if x)
        bdt = common.kst_iso_compact(it.get("ioDateIn", ""))
        if not aid or not bdt:
            dropped += 1
            continue
        rows[aid] = {                      # 같은 항차 중복 → 마지막 값
            "assign_id": aid, "berth_code": code,
            "vessel_name": it.get("vsslNm"),
            "loa": common.num(it.get("vsslLen")), "beam": common.num(it.get("vsslWidth")),
            "draft": common.num(it.get("vsslDefBrd")), "cargo_qty": common.num(it.get("unldCrgTn")),
            # status 를 명시해야 계획(예정)→실적 전환 시 '예정' 이 잔존하지 않는다.
            "berthing_dt": bdt, "kind": "actual", "status": "접안", "source": "collector",
        }
    return list(rows.values()), f"총{total:,}건 중 최신 {tail} · 채택 {len(rows)} · 제외 {dropped}"


COLLECTORS = {
    "tide_graph": tide_graph,
    "lock_transit": lock_transit,
    "berth_use": berth_use,
}


# ── 4) 선박 입출항 → vessels ───────────────────────────────────────────────
def ship_io(s: dict) -> tuple[list[dict], str]:
    """
    getShipEtryptTkoffSttemnt: 최근 입출항 신고 → vessels 로스터.
    ⚠ vessels.call_sign unique 필요(db/migration_collector.sql). 없으면 MigrationRequiredError.
    """
    now = _now()
    fmt = "%Y-%m-%d 00:00:00.000"
    raw = common.datago_get(s["endpoint"], {
        "numOfRows": 500, "endRow": 500, "skipRow": 0,
        "arvlDtFrom": (now - timedelta(days=2)).strftime(fmt),
        "arvlDtTo": (now + timedelta(days=3)).strftime(fmt),
    })
    rows = {}
    for it in common.parse_items_xml(raw):
        cs = (it.get("callLetter") or "").strip()
        if not cs:
            continue
        row = {"call_sign": cs, "vessel_name": it.get("vsslNm"),
               "gt": common.num(it.get("grsTn")), "flag_code": it.get("flag")}
        eta = common.kst_iso_dt(it.get("arvlDt", ""))
        etd = common.kst_iso_dt(it.get("depDt", ""))
        if eta: row["eta"] = eta
        if etd: row["etd"] = etd
        rows[cs] = {k: v for k, v in row.items() if v is not None}
    return list(rows.values()), f"입출항 {len(rows)}척"


COLLECTORS["ship_io"] = ship_io


# ── 5) 갑문 입출거 예정시간표 → assignments(kind='planned') ────────────────
def _plan_dt(io_date: str, meet_ymd: str) -> str | None:
    """
    ioDate 는 'MM/DD HH:MM' 로 연도가 없다. 선석회의 일자(facilMeetDt)의 연도를 쓰되,
    연말/연초 회의(12/31 회의 → 01/02 입거)를 위해 6개월 이상 과거로 계산되면 +1년.
    """
    m = re.match(r"\s*(\d{1,2})/(\d{1,2})\s+(\d{1,2}):(\d{2})", io_date or "")
    if not m or len(meet_ymd or "") != 8:
        return None
    mm, dd, hh, mi = (int(x) for x in m.groups())
    year = int(meet_ymd[:4])
    try:
        meet = datetime(year, int(meet_ymd[4:6]), int(meet_ymd[6:8]), tzinfo=KST)
        dt = datetime(year, mm, dd, hh, mi, tzinfo=KST)
    except ValueError:
        return None
    if (meet - dt).days > 180:
        dt = dt.replace(year=year + 1)
    return dt.isoformat()


def fldgt_plan(s: dict) -> tuple[list[dict], str]:
    """
    getFldgtEntdcUndockingPrearngeTmtbl: 선석회의에서 확정된 '입거 예정' 배정표.
    회의가 열린 날에만 데이터가 있어 최근 N일을 순회한다. 같은 항차가 수십 행 중복되어
    나오므로 항차키로 dedup 한다(실측: 105행 → 고유 2항차).

    ⚠ assign_id 는 berth_use(실적)와 '같은 항차키'를 쓴다. 별도 키로 넣으면 동일 선박이
      같은 선석에 두 막대로 겹쳐 검증엔진이 선석충돌로 오탐한다. 같은 키로 병합하되
      SOURCES 순서상 이 소스를 berth_use 보다 앞에 두어 '실적이 계획을 덮도록' 한다.
    """
    now = _now()
    days = int(s.get("lookbackDays", 14))
    ok = known_berths()
    rows, seen_raw = {}, 0
    # 하루치가 느리면 재시도까지 겹쳐 전체가 수십 분이 될 수 있다(시간당 cron 부적합).
    # 벽시계 예산을 두고 초과하면 남은 날짜는 다음 회차로 미룬다(upsert 라 누적됨).
    budget_s = float(s.get("budgetSec", 120))
    PAGE = 500
    t0 = time.monotonic()
    failed = skipped = truncated = 0
    for i in range(days):
        if time.monotonic() - t0 > budget_s:
            skipped = days - i
            break
        meet = _ymd(now - timedelta(days=i))
        try:
            raw = common.datago_get(s["endpoint"], {
                "numOfRows": PAGE, "facilMeetDt": meet, "endRow": PAGE, "skipRow": 0,
            })
        except Exception as e:      # 하루치 실패가 전체 수집을 죽이지 않게(다음 회차에 만회)
            failed += 1
            common.log(f"      ↳ {meet} 조회 실패(건너뜀): {e}")
            continue
        total = common.total_count(raw)
        if total > PAGE:      # 잘림을 조용히 넘기지 않는다(중복이 심해 실측 최대 105행이지만 방어)
            truncated += 1
            common.log(f"      ↳ {meet} totalCount={total} > {PAGE} — 일부 누락 가능")
        for it in common.parse_items_xml(raw):
            seen_raw += 1
            if it.get("prtAtCode") and it["prtAtCode"] != "030":
                continue
            # ioTp 1=입거(도착) / 2=출거(출발). berthing_dt 는 '접안 시각'이므로 입거만 취한다.
            # (실측: 최근 회의일은 전부 1이지만, 2가 섞이면 출항시각이 접안으로 들어간다)
            if (it.get("ioTp") or "1").strip() != "1":
                continue
            aid = "-".join(x for x in (it.get("callLetter"), it.get("yr"), it.get("serNo")) if x)
            code = berth_code(it.get("facCode"))
            bdt = _plan_dt(it.get("ioDate", ""), meet)
            if not aid or not code or not bdt or (ok and code not in ok) or aid in rows:
                continue
            # 원문은 '곡  물' 처럼 글자 사이에 자간용 공백이 들어온다 → 한글 사이 공백은 제거.
            cargo = re.sub(r"\s+", " ", (it.get("crgName") or "").strip())
            cargo = re.sub(r"(?<=[가-힣]) (?=[가-힣])", "", cargo) or None
            rows[aid] = {
                "assign_id": aid, "berth_code": code,
                "vessel_name": it.get("vsslName"),
                "loa": common.num(it.get("vsslLen")), "beam": common.num(it.get("vsslWidth")),
                "draft": common.num(it.get("vsslDefBrd")), "gt": common.num(it.get("grsTn")),
                "cargo": cargo, "cargo_qty": common.num(it.get("unldTn")),
                "berthing_dt": bdt, "kind": "planned", "status": "예정", "source": "collector",
            }
    note = f"{days}일 회의 {seen_raw}행 → 고유 항차 {len(rows)}"
    if failed: note += f" · 조회실패 {failed}일"
    if skipped: note += f" · 시간예산 초과로 {skipped}일 보류(다음 회차)"
    if truncated: note += f" · {truncated}일 응답 잘림 가능"
    return list(rows.values()), note


COLLECTORS["fldgt_plan"] = fldgt_plan
