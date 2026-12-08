# IP-BOSS · 배포 실행 플레이북 (Phase A · B)

> 실무자가 이 문서만 보고 **공개 배포 + 서울 리전 DB**까지 착수.
> 설계 근거: [DEPLOY-ROADMAP.md](DEPLOY-ROADMAP.md) · [DATASET-CATALOG.md](DATASET-CATALOG.md)
> 목표 조건: **동적(실데이터) · 유료 허용 · 약 1개월 상시 게시**
> 🟢 = 이미 코드/파일로 준비됨 · 🔧 = 직접 수행(계정·비밀키·클릭, 자동화 불가)

---

## 스택 (이번 목표에 맞춰 확정)

| 계층 | 선택 | 이번 목표 반영 |
|---|---|---|
| 프론트 | **Cloudflare Pages**(무료) | 정적 호스트지만 **실데이터는 백엔드에서** → 앱은 동적 |
| DB/백엔드 | **Supabase (서울) · Pro $25/월** | **1개월 상시 게시** = 무료의 7일 유휴 일시정지 회피 → Pro 권장 |
| 수집 | GitHub Actions cron(무료) | Phase C |
| 라이브 연결 | Supabase **Edge Functions** | Phase D (api.js 계약 구현) |

> 💡 “동적”은 호스트가 아니라 **Supabase(DB+EdgeFn+cron)** 에서 나옵니다. 정적 호스트는 화면만 서빙.

---

## Phase A · 정적 프론트 공개 배포

### A-1. IP-BOSS를 독립 레포로 만들어 push 🔧
⚠️ **현 상태**: 이 폴더는 상위 `python/` 저장소 안의 **untracked 하위폴더**입니다(자체 `.git` 없음).
Cloudflare Pages는 **레포 루트를 그대로 서빙**하므로, IP-BOSS 폴더가 곧 레포 루트여야 합니다. 이 폴더에서 독립 레포로 초기화:
```bash
# (이 폴더 안에서 실행)
git init
git add -A
git commit -m "IP-BOSS v2: deploy scaffold (A+B)"
git branch -M main
git remote add origin <배포용 GitHub 레포 URL>   # 아래 '레포 선택' 참고
git push -u origin main
```
**레포 선택** — 팀 레포에 다른 내용이 이미 있으면 충돌하므로 셋 중 하나로 조율:
- (권장) **IP-BOSS 전용 새 레포**를 만들어 push → Pages가 루트=IP-BOSS로 깔끔
- 또는 팀 레포의 **별도 브랜치**(예: `ipboss-deploy`)로 push 후 Pages에서 그 브랜치 지정
- 또는 팀 레포 **하위폴더**로 넣고 Pages 빌드의 *Root directory* 를 그 폴더로 지정

> 준비됨 🟢: `_headers`(캐시·보안헤더), `netlify.toml`, `.gitignore`(비밀키·루트 package.json·scratchpad 제외).
> ※ 상위 `python/` 레포로는 push하지 마세요(무관한 파일까지 올라감).

### A-2. Cloudflare Pages 연결 🔧
1. Cloudflare 대시보드 → **Workers & Pages → Create → Pages → Connect to Git** → 레포 선택
2. 빌드 설정: **Framework preset = None**, **Build command = (비움)**, **Build output directory = `/`**
3. Deploy → 공개 URL 발급 (예: `https://ip-boss.pages.dev`)

> 프론트는 아직 `API.MODE='mock'` 이라 **DB 없이도 바로 동작**합니다(데모 가능). 라이브 전환은 Phase D.

### A-3. 검증 ✅
- 공개 URL 접속 → 스케줄러/지도/선석 정상 렌더
- 브라우저 콘솔 에러 0 (외부 CDN·타일 로드 확인)
- 문제 없으면 `_headers`의 CSP 주석 해제 후 재검증(선택)

---

## Phase B · Supabase DB 구축 (서울 리전)

### B-1. 프로젝트 생성 🔧
1. supabase.com → **New project** → **Region = Northeast Asia (Seoul)** 선택 (지연 최소화)
2. DB 비밀번호 설정(안전 보관) → 생성 대기

### B-2. 스키마·시드·RLS·마이그레이션 실행 🔧 (파일은 준비됨 🟢)
Supabase 대시보드 → **SQL Editor** → **아래 순서대로** 각 파일 내용 붙여넣고 Run.
⚠ 순서를 지킬 것 — 뒤 파일이 앞 파일의 테이블/제약에 의존한다.

| # | 파일 | 내용 | 빠뜨리면 |
|---|---|---|---|
| 1 | [`db/schema.sql`](../db/schema.sql) | PostGIS + 6개 테이블(berths·vessels·assignments·lock_slots·tide_extremes·congestion) | 전부 실패 |
| 2 | [`db/seed_berths.sql`](../db/seed_berths.sql) | **내항 47선석**(ENC 공식좌표) 좌표·제원 시드 | assignments FK 위반 → 수집 0건 |
| 3 | [`db/rls.sql`](../db/rls.sql) | 공개 읽기 / 쓰기는 service_role 만 | anon 이 쓰기 가능 |
| 4 | [`db/snapshot_scene.sql`](../db/snapshot_scene.sql) + [`db/seed_snapshot.sql`](../db/seed_snapshot.sql) | 폴백용 데모 장면 15키 | 실데이터 없을 때 화면이 빈다 |
| 5 | [`db/migration_collector.sql`](../db/migration_collector.sql) | `vessels.call_sign` unique(수집 충돌키) | 입출항 수집이 `[CONFIG]` 로 영구 SKIP |
| 6 | [`db/migration_lock_vessel.sql`](../db/migration_lock_vessel.sql) | `lock_slots` 에 선박·선석·방향 컬럼 | **갑문 통과표가 조용히 빈다** |
| 7 | [`db/migration_workflow.sql`](../db/migration_workflow.sql) | 계정·세션·신청서(별지 제6호서식)·결재·갑문배정·첨부 + **RLS 잠금** | 로그인·신청·승인 전부 불가 |
| 8 | [`db/migration_workflow_clientref.sql`](../db/migration_workflow_clientref.sql) | 신청서 제출 멱등키(`client_ref` + 부분 유니크) | 네트워크 오류 후 재제출이 **중복 신청**을 만든다 |
| 9 | [`db/migration_notifications.sql`](../db/migration_notifications.sql) | 웹 내 알림(`app_notifications`) + RLS 잠금 | 승낙해도 이해관계자에게 알림이 안 간다 |
| 10 | [`db/migration_workflow_v2.sql`](../db/migration_workflow_v2.sql) | 상태에 `보완요구`, 결재이력에 `취소` 추가 | **보완 요구·신청 취소가 거부된다**(다른 기능은 정상) |

> 5·6·8·9·10 은 nullable 추가/제약 추가라 재실행해도 무해하다. 미적용 상태에서도 화면은 깨지지
> 않고 조용히 기능만 빠지므로 **누락을 알아채기 어렵다** — 그래서 이 표에 못박아 둔다.
>
> ⚠ **`db/schema_workflow.sql` 은 실행하지 말 것.** 승인 워크플로 초안이고, 현재 앱 경로에서는
> 쓰지 않는다. 이 파일은 `app_users` 를 **다른 스키마로** 다시 만들고 6개 테이블에
> `for select to anon` 정책을 붙여, 7번이 걸어 둔 'RLS 켜고 정책 없음' 잠금을 되돌린다.
> (옛 작업지시서가 이 파일을 지목하는 대목은 옛 설계다.)

> 발표 전에 시험 데이터를 정리하려면 [`db/cleanup_test_data.sql`](../db/cleanup_test_data.sql) 를 쓴다(선택).
>
> 첨부 보관함은 Private 버킷 `application-files` 다. 없으면 Edge Function 이 첫 업로드 때
> 자동으로 만든다 — 실패하면 Supabase → Storage 에서 직접 만들라는 안내가 화면에 뜬다.

### B-2-1. Edge Function 환경변수 🔧
관리자 가입코드는 **환경변수로만** 온다(코드에 기본값이 없다 — 있으면 프론트 번들에 실려
누구나 최종관리자로 가입할 수 있다).

```bash
supabase secrets set --project-ref <ref> \
  ROLE_CODE_DEPUTY=<32자 랜덤> ROLE_CODE_MANAGER=<32자 랜덤>
```

미설정이면 관리자 가입이 **503** 으로 거부된다(신청자 가입·로그인은 정상).

### B-3. 검증 ✅
SQL Editor에서:
```sql
select zone, count(*) from berths group by zone order by 1;
-- inner 47  (v4: 내항 전용 — 외항 선석은 스코프에서 제외)
select code, st_astext(geom) from berths where code='60';  -- PostGIS geom 생성 확인
select count(*) from snapshot_scene;                        -- 15
```
배포 후에는 Edge Function 의 `/health` 로 한 번에 확인할 수 있다:
```bash
curl -s "https://<ref>.functions.supabase.co/ipboss-api/health" | python3 -m json.tool
```
`counts.berths=47` · `counts.snapshot_scene=15` · `serving` 이 각 엔드포인트의 live/폴백을 보여준다.

### B-4. 키 확보 🔧
Project Settings → **API**:
- **Project URL** → `SUPABASE_URL`
- **anon public** 키 → `SUPABASE_ANON_KEY` (프론트용, RLS와 짝)
- **service_role** 키 → `SUPABASE_SERVICE_ROLE_KEY` (백엔드/cron 전용, **절대 프론트 금지**)

→ 값은 [`.env.example`](../.env.example) 형식으로 `.env`(로컬)·GitHub Secrets에만 보관.

### B-5. 1개월 게시 대비 (Pro) 🔧
Organization → Billing → **Pro ($25/월)** 승급 → 7일 유휴 일시정지 해제 + 자동 백업.
> 무료로 시작해도 되지만, 한 달 상시 데모 중 유휴로 끊길 수 있음. 유료 허용하셨으니 Pro 권장.

---

## 다음 (Phase C · D) — 준비되면 요청 주세요

- **C 수집**: ✅ 완료. `collector/`(어댑터 5종: 선석회의 15157689·선석이용 15157712·조석 15157668·갑문통과 15157668b·입출항 15157706) + `.github/workflows/collect.yml`(매시 cron). Secrets 3개(DATA_GO_KR_SERVICE_KEY·SUPABASE_URL·SUPABASE_SERVICE_ROLE_KEY)면 충분 — 요청주소는 코드에 내장.
- **D 라이브 전환**: ✅ 완료. `/tide·/lock-gate·/berth-plan·/vessels·/applicants` 가 실테이블을 읽고, 데이터가 없으면 snapshot_scene 으로 자동 폴백(`X-IPBOSS-Source` 헤더로 출처 표기). `?source=live|snapshot` 로 강제 가능. 배포: `supabase functions deploy ipboss-api --no-verify-jwt`.

> C·D의 🟢 코드(어댑터·워크플로·Edge Function)는 다음 세션에서 제가 스캐폴딩합니다. 계정/키(🔧)만 실무자 몫.

---

## 체크리스트 요약

- [ ] A-1 git remote 연결·push 🔧
- [ ] A-2 Cloudflare Pages 연결·배포 🔧 → 공개 URL
- [ ] A-3 mock 앱 동작 검증 ✅
- [ ] B-1 Supabase 프로젝트(서울) 🔧
- [ ] B-2 schema→seed→rls 실행 🔧
- [ ] B-3 berths 47행 + 마이그레이션 2종 검증 ✅
- [ ] B-4 키 확보(anon/service_role) 🔧
- [ ] B-5 Pro 승급(1개월 대비) 🔧
