"""
IP-BOSS · 수집 소스 레지스트리 (Phase C)
각 데이터셋의: 요청주소·요청변수·필드매핑/어댑터·대상테이블·충돌키·상태.

요청주소·응답 필드 = data.go.kr Swagger 스펙(collector/datago_specs.json).
요청변수 = 각 데이터셋 '상세기능 → 요청변수' 표(2026-08-21 확인, 실호출 검증 완료).
환경변수 EP_<id> 가 있으면 endpoint 를 덮어씀.

status:
  'ready'      — 매시 cron 에서 fetch→upsert 실행 (실호출로 실데이터 확인된 것만)
  'needs_tags' — 응답은 받았으나 대상 테이블/제약 미비. cron SKIP, PROBE 로만 호출.
  'off'        — 스코프 밖/보류
"""

_IPA = "https://apis.data.go.kr/B551504"   # 인천항만공사 오픈API 공통 prefix

SOURCES = [
    # ── 핵심필수 (ready) ────────────────────────────────────────────────────
    {
        "id": "15157689", "title": "갑문 입출거 예정(ipaFldgt) → 선석계획", "format": "xml",
        "endpoint_env": "EP_15157689", "endpoint": f"{_IPA}/ipaFldgt/getFldgtEntdcUndockingPrearngeTmtbl",
        "table": "assignments", "on_conflict": "assign_id",
        "params": {"numOfRows": 3, "facilMeetDt": 20260823, "endRow": 3, "skipRow": 0},   # PROBE 용
        "adapter": "fldgt_plan", "lookbackDays": 14,
        "status": "ready",
        "note": "선석회의 확정 '입거 예정' 배정표 → assignments(kind='planned'). 회의가 열린 날에만 "
                "데이터가 있어 최근 14일 순회. 같은 항차가 수십 행 중복(105행→2항차)이라 dedup. "
                "⚠ 이 항목은 반드시 15157712(실적)보다 앞에 둘 것 — 같은 항차키를 쓰므로 "
                "나중에 도는 실적이 계획을 덮어써야 한다.",
    },
    {
        "id": "15157712", "title": "선석이용정보(ipaBerthUse)", "format": "xml",
        "endpoint_env": "EP_15157712", "endpoint": f"{_IPA}/ipaBerthUse/getBerthUse",
        "table": "assignments", "on_conflict": "assign_id",
        "params": {"numOfRows": 100, "endRow": 1, "skipRow": 0},   # PROBE 용
        "adapter": "berth_use", "tail": 1000,
        "status": "ready",
        "note": "선박↔선석 실적. 오래된순 52만건+ → totalCount 읽고 꼬리 1000건만(매시 upsert 누적). "
                "facCode+facSubCode→선석코드(MB4-01=41), ioDateIn(YYYYMMDDHHMM)→berthing_dt.",
    },
    {
        "id": "15157668", "title": "갑문 조석표(getLmLgTideGraph)", "format": "xml",
        "endpoint_env": "EP_15157668", "endpoint": f"{_IPA}/ipaLmWaterInfo/getLmLgTideGraph",
        "table": "tide_extremes", "on_conflict": "tph_time,hl_code",
        "params": {"numOfRows": 10, "pageNo": 1, "searchYear": 2026,
                   "searchInspDtFrom": 20260101, "searchInspDtTo": 20261231},   # PROBE 용
        "adapter": "tide_graph",
        "status": "ready",
        "note": "일자별 만조 AM/PM(ftideWtrLvlAm/AmTm/Pm/PmTm, cm) → tide_extremes 2행. "
                "심흘수 선박 고조창 판정의 정본. 조석표는 연초에 연간 발행 → +30일 선반영.",
    },
    {
        "id": "15157668b", "title": "갑문 통과선박(getLmLgShipIoport)", "format": "xml",
        "endpoint_env": "EP_15157668B", "endpoint": f"{_IPA}/ipaLmWaterInfo/getLmLgShipIoport",
        "table": "lock_slots", "on_conflict": "slot_id",
        "params": {"numOfRows": 5, "pageNo": 1, "searchYear": 2026,
                   "searchInspDtFrom": 20260801, "searchInspDtTo": 20260831},   # PROBE 용
        "adapter": "lock_transit",
        "status": "ready",
        "note": "갑문 개폐시각(lgOpenDttm/lgCloseDttm)→슬롯. berthNo('5부두 51선석')·callLetter·"
                "factorLen(LOA)·factorGT·wtrLvlInhb 도 제공 — 선박단위 컬럼은 스키마 확장 후 반영.",
    },
    # ── 라이브(마이그레이션 대기) ────────────────────────────────────────────
    {
        "id": "15157706", "title": "선박 입출항(ipaShipEtryptTkoff)", "format": "xml",
        "endpoint_env": "EP_15157706", "endpoint": f"{_IPA}/ipaShipEtryptTkoff/getShipEtryptTkoffSttemnt",
        "item_path": ".//item",
        "table": "vessels", "on_conflict": "call_sign",
        "params": {"numOfRows": 3, "arvlDtFrom": "", "arvlDtTo": "", "endRow": 3, "skipRow": 0},
        "dynamic_dates": {"arvlDtFrom": -2, "arvlDtTo": 3},   # PROBE 용
        "adapter": "ship_io",
        "status": "ready",
        "note": "최근(-2~+3일) 입출항 신고 → vessels(call_sign·선명·GT·국적·eta/etd). "
                "⚠ db/migration_collector.sql(vessels.call_sign unique) 미적용이면 "
                "[CONFIG] 로 안내만 하고 cron 은 통과 — SQL 실행 즉시 다음 회차부터 자동 적재.",
    },
    {
        "id": "15157676", "title": "갑문운영 선박제원(ipaVsslF)", "format": "xml",
        "endpoint_env": "EP_15157676", "endpoint": f"{_IPA}/ipaVsslF/getVsslF",
        "item_path": ".//item",
        "table": "vessels", "on_conflict": "call_sign",
        "params": {"numOfRows": 100, "pageNo": 1},
        "field_map": {"callLetter": "call_sign", "grsTn": "gt", "deadWeight": "dwt", "flag": "flag_code"},
        "status": "off",
        "note": "전국 선박등록 마스터(인천 무관 선박 다수) — 매시 500건 적재 시 vessels 오염. "
                "특정 call_sign 조회용 enrich 로만 사용 권장(코어 이후).",
    },
    # ── 보조 (KPI 시딩 · 미신청) ────────────────────────────────────────────
    {
        "id": "15157698", "title": "물동량 처리실적(ipaGtqyProcessAcmslt)", "format": "xml",
        "endpoint_env": "EP_15157698", "endpoint": f"{_IPA}/ipaGtqyProcessAcmslt/getGtqyProcessAcmsltMnby",
        "item_path": ".//item", "table": "congestion", "on_conflict": "id",
        "params": {"numOfRows": 100}, "field_map": {}, "status": "off",
        "note": "월별 물동량(ym·inoutgbnm·selYearSelMonth). 코어 이후.",
    },
    {
        "id": "15157724", "title": "컨테이너 정보(ipaTrmnlIntegratInfo)", "format": "xml",
        "endpoint_env": "EP_15157724", "endpoint": f"{_IPA}/ipaTrmnlIntegratInfo/getSinVescallinfo",
        "item_path": ".//item", "table": "vessels", "on_conflict": "call_sign",
        "params": {"numOfRows": 100}, "field_map": {}, "status": "off",
        "note": "신항 선석별 ETB/ATB/ETD·TEU — 내항 스코프 밖.",
    },
    {
        "id": "15142507", "title": "KHOA 조위 실측·예측(DT_0001)", "format": "json",
        "endpoint_env": "EP_15142507", "endpoint": "",
        "item_path": ["result", "data"], "table": "tide_extremes", "on_conflict": "tph_time,hl_code",
        "params": {"ObsCode": "DT_0001", "ResultType": "json"}, "field_map": {}, "status": "off",
        "note": "미신청. 15157668 조석표로 대체 중 — 승인 시 교차검증용.",
    },
    {
        "id": "15142518", "title": "KHOA 조위관측소 풍향/풍속", "format": "xml",
        "endpoint_env": "EP_15142518",
        "endpoint": "https://apis.data.go.kr/1192136/surveyWind/GetSurveyWindApiService",
        "item_path": ".//item", "table": "", "on_conflict": "",
        "params": {}, "field_map": {}, "status": "off",
        "note": "wspd·wndrct·obsrvnDt — 기상 패널용, 대상 테이블 미정.",
    },
]
