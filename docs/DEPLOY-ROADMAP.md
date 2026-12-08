# IP-BOSS · 배포 · DB 로드맵 (WS-5 부록 A 확정본, 2026 기준)

> **P6 산출물 · 문서 확정 (코드 변경 없음 · 실제 배포는 별도 실행)**
> 근거: 설계서 v2(이 저장소에는 없음) §WS-5(d) · 부록 A
> 상태: 배포 스택·비용 경로·비밀키 정책 확정. 데이터셋 상세는 [DATASET-CATALOG.md](DATASET-CATALOG.md).

---

## 0. 이 문서의 역할

비공개 GitHub 레포에서 시작해 **공개 정적 사이트 + 서울 리전 DB + 무료 수집 cron**까지,
$0에서 시작해 필요 시 유료로 하드닝하는 경로를 확정한다. 실무자가 이 문서만 보고 계정 생성·배포를 착수할 수 있게.

⚠️ **이 세션 범위 밖(실무자 직접 수행):** 계정 생성, `serviceKey`·anon 키 등 비밀키 발급/입력, OAuth 승인, 결제 등록. 본 문서는 그 **절차와 정책만** 확정한다.

---

## 1. 아키텍처

```
(비공개 GitHub 레포)
  ├─ push 시 배포 → Cloudflare Pages / Netlify (공개 정적 사이트, Leaflet SPA)
  └─ 스케줄 워크플로 → GitHub Actions cron (파이썬 수집; data.go.kr 키 = Actions Secret)
                          └─ upsert → Supabase (Postgres + PostGIS, 서울 리전)
                                        └─ 자동 REST API (anon 키 + RLS) ← 프론트 api.js(live) 호출
```

**흐름:** 프론트는 정적 호스팅 → `API.MODE='live'`면 Supabase 자동 REST API로 fetch. 수집 cron이 data.go.kr XML을 주기적으로 upsert. **프론트는 비밀키를 절대 보지 않음.**

---

## 2. 스택 선정 (확정)

| 계층 | 확정 | 대안(차선) | 회피 |
|---|---|---|---|
| **프론트 호스팅** | **Cloudflare Pages**(한국 엣지 최상) / **Netlify**(가장 쉬움) — 비공개레포→공개사이트 **무료** | — | **GitHub Pages**(비공개레포 Pro 필요) |
| **DB/백엔드** | **Supabase** (서울 리전 · PostGIS · 자동 REST API · pg_cron · RLS) | Neon(싱가포르·DB만) · Render(FastAPI 친화) | — |
| **수집 cron** | **GitHub Actions** (무료 · 파이썬 · Secret) 최소 5분·지연 허용 | Supabase pg_cron | — |
| **커스텀 API(선택)** | 필요 시 FastAPI on Render | — | **Vercel Hobby**(비상업 ToS 위반) |

> 시간/일 단위 항만 데이터에는 5분 지연 cron으로 충분 → 프론트·DB 모두 무료 티어에서 출발 가능.

---

## 3. 비용 경로

| 단계 | 구성 | 월비용 | 트리거 |
|---|---|---|---|
| **시작** | Cloudflare/Netlify 무료 + Supabase 무료 + Actions 무료 | **$0** | MVP·데모 |
| **첫 하드닝** | + Supabase **Pro** | **+$25** | 7일 유휴 일시정지 제거 · 자동 백업 |
| **커스텀 API 필요 시** | + Render(FastAPI $7) + cron($1) | **+$8** | 오픈API로 안 되는 가공·프록시 |

⚠️ **Supabase 무료의 7일 유휴 일시정지** → 데모 중단 리스크. 대응: 수집 cron이 DB를 주기적으로 접촉해 유휴 방지, 안정화 시 Pro로 승급(설계서 v2(이 저장소에는 없음) §7 리스크표).

---

## 4. 비밀키·보안 정책 (확정)

| 키 | 저장 위치 | 노출 범위 | 금지 |
|---|---|---|---|
| **data.go.kr `serviceKey`** | **GitHub Actions Secret 전용** | 수집 cron 프로세스만 | ❌ 프론트·레포 코드·클라이언트 절대 금지 |
| **Supabase anon 키** | 프론트 빌드 환경변수 | 공개 가능(설계상) | 반드시 **RLS**와 짝 |
| **Supabase service_role 키** | 서버/cron 전용 | 백엔드만 | ❌ 프론트 금지 |

**원칙:**
1. 프론트가 DB에 접근할 때는 **anon 키 + Row Level Security(RLS)** 조합만. RLS 없이 anon 키 배포 금지.
2. data.go.kr 원본 호출은 **cron(백엔드)만** 수행 → 프론트는 정제된 Supabase 데이터만 읽음.
3. 키 로테이션 시 Actions Secret / Supabase 대시보드에서만 교체(레포 커밋 없음).

---

## 5. 실행 체크리스트 (실무자용 · 순서)

배포 착수 시 위→아래로. **각 항목은 계정/비밀키가 필요해 이 세션 밖에서 수행.**

1. [ ] 비공개 GitHub 레포에 현 정적 사이트 push (이미 git 관리 중)
2. [ ] Cloudflare Pages(또는 Netlify) 연결 → 공개 URL 확보 (프론트 무변경, `MODE='mock'` 그대로 먼저 배포 검증)
3. [ ] Supabase 프로젝트 생성(**서울 리전**) → PostGIS 활성화 → 테이블 스키마 = [DATASET-CATALOG.md](DATASET-CATALOG.md) §1
4. [ ] data.go.kr `serviceKey` 발급 → **GitHub Actions Secret 등록**
5. [ ] 수집 워크플로(파이썬) 작성: §카탈로그 어댑터(`icpaThroughput/BerthUsage/VesselMovements/Gate`) → Supabase upsert
6. [ ] RLS 정책 작성 후 anon 키를 프론트 빌드에 주입
7. [ ] 프론트 `window.IPBOSS_API_BASE` = Supabase REST URL + `API.MODE='live'` 전환 → 라이브 검증
8. [ ] (안정화 후) Supabase Pro 승급 · 백업 확인

> **P6 수용 기준:** 위 스택·비용·비밀키 정책 문서 확정으로 충족(코드 변경 없음). 실제 실행 1~8은 배포 단계.

---

## 6. 미결·후속 (P6 범위 밖)

- **Port-MIS 협약**: 진짜 forward 선석배정계획·체선은 오픈API에 없음 → IPA 자격 공식 데이터 협약 별도·조기 추진(설계서 v2(이 저장소에는 없음) §7).
- **어댑터 스텁·CI 구현**: 문서 확정(P6) 이후 실제 코드 단계에서.
- **README/screen-guide v2 반영**: 구현현황 검토 리포트(이 저장소에는 없음) §3 지적 사항(선석 66·레일 7·결정 A) — 원하면 별도 요청.
