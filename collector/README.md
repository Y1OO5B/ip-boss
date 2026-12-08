# IP-BOSS collector — data.go.kr → Supabase 수집기

매시간 GitHub Actions(`.github/workflows/collect.yml`)에서 실행되어 인천항만공사·국립해양조사원
오픈API를 읽고 Supabase에 upsert 한다. **현재 5개 소스가 프로덕션 DB에 실적재 중이다.**

## 구성

| 파일 | 역할 |
|---|---|
| `run.py` | 오케스트레이터. 소스별 fetch→정규화→upsert, 상태 분류·종료코드 결정 |
| `sources.py` | 소스 레지스트리(요청주소·요청변수·대상테이블·충돌키·상태) |
| `adapters.py` | 소스별 어댑터(날짜 파싱·파생키·선석코드 매핑·1행→N행) |
| `common.py` | HTTP·재시도·XML/JSON 파싱·Supabase upsert·예외 분류 |
| `reseed_snapshot.py` | 폴백용 데모 장면(`snapshot_scene`) 재적재 |
| `datago_specs.json` | data.go.kr Swagger 스펙 추출본(엔드포인트·응답 필드) |

## 적재 중인 소스 (status='ready')

| ID | 소스 | → 테이블 | 비고 |
|---|---|---|---|
| 15157689 | 갑문 입출거 예정(선석회의 확정) | `assignments` (kind=`planned`) | 회의 열린 날만 존재 → 최근 14일 순회 |
| 15157712 | 선석이용 실적 | `assignments` (kind=`actual`) | 52만건 오래된순 → 꼬리 1000건만 |
| 15157668 | 갑문 조석표(만조) | `tide_extremes` | 일 1행 → AM/PM 2행 |
| 15157668b | 갑문 통과선박 | `lock_slots` | 선석·방향·개폐시각 |
| 15157706 | 선박 입출항 신고 | `vessels` | 선명·GT·국적·ETA/ETD |

> ⚠ **실행 순서 의존**: 15157689(계획)가 15157712(실적)보다 **앞**이어야 한다.
> 둘은 같은 항차키(`callLetter-yr-serNo`)를 쓰므로, 나중에 도는 실적이 계획을 덮어써야 한다.

`status='off'` 인 소스(선박제원 마스터·물동량·컨테이너·풍향풍속)는 스코프 밖이거나 미신청이다.

## 필요한 Secrets (3개)

`DATA_GO_KR_SERVICE_KEY` · `SUPABASE_URL` · `SUPABASE_SERVICE_ROLE_KEY`

요청주소는 `sources.py`에 내장돼 있어 `EP_*` 시크릿은 **필요 없다**(운영 중 주소가 바뀌면
`EP_<데이터셋ID>` 로 덮어쓸 수 있게만 남겨 뒀다).

## 선행 조건 (DB)

`db/migration_collector.sql`(vessels.call_sign unique)과 `db/migration_lock_vessel.sql`
(lock_slots 선박 컬럼)이 적용돼 있어야 한다. 미적용이면 해당 소스가 `[CONFIG]` 로 안내만
남기고 넘어간다(cron 은 실패하지 않는다). → `docs/DEPLOY-PLAYBOOK.md` B-2 표 참조.

## 상태 분류와 종료코드

| 로그 | 의미 | cron |
|---|---|---|
| `[OK]` | 적재 완료 | 성공 |
| `[SKIP]` | status≠ready / 적재할 행 없음 | 성공 |
| `[UPSTR]` | data.go.kr 장애(타임아웃·5xx, 3회 재시도 소진) | **성공** — 외부 문제, 다음 회차에 만회 |
| `[CONFIG]` | 인증 실패·마이그레이션 미적용 | **성공** — SQL/Secret 한 번 고치면 자동 복구 |
| `[FAIL]` | 그 외(파싱·스키마 오류) | **실패** → 알림 |

실패 메일이 진짜 오류일 때만 오도록 이렇게 나눴다.

## 수동 실행

GitHub → Actions → **collect** → Run workflow:
- 기본: 적재
- `probe` 체크: 샘플 호출만(적재 없음) — 응답 형식 확인용, 항상 성공 처리
- `reseed` 체크: `db/snapshot_scene.json` 을 `snapshot_scene` 에 재적재
  (수집이 실패해도 이 스텝은 실행된다)

로컬:
```bash
DATA_GO_KR_SERVICE_KEY=… SUPABASE_URL=… SUPABASE_SERVICE_ROLE_KEY=… python3 collector/run.py
PROBE=1 DATA_GO_KR_SERVICE_KEY=… python3 collector/run.py
```

## 알아둘 함정

- **선석코드**: API 의 `facCode`+`facSubCode` → 선석번호 = 부두×10+NN (`MB4-01`=41선석).
  근거는 항만시설제원코드(data.go.kr 15119666), 내항 44행 전부 일치.
- **중복**: 선석회의 응답은 같은 항차가 수십 행 반복된다(105행 → 고유 2항차). 항차키로 dedup.
- **연도 없는 날짜**: `ioDate` 는 `MM/DD HH:MM` 이라 `facilMeetDt` 의 연도를 쓰고 연말 롤오버를 보정한다.
- **None 을 보내지 말 것**: `Prefer: resolution=merge-duplicates` 는 payload 에 있는 컬럼을 전부
  덮는다. 값이 없으면 키를 아예 빼야 기존 값이 지워지지 않는다(`common.supabase_upsert` 가 처리).
