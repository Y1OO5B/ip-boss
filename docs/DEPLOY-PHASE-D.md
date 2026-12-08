# IP-BOSS · Phase D 배포 (라이브 연결)

> 배포 사이트를 Supabase에서 읽게 전환. 지금은 **모의 장면 스냅샷**(Edge Function이 타임스탬프를 현재로 시프트)으로 "완전 라이브 아키텍처"를 완성하고, Phase C 실데이터가 쌓이면 Edge Function만 구조화 테이블로 전환.
> 🟢=코드 준비됨 · 🔧=직접(계정/CLI)
> ✅ 로컬 end-to-end 검증 완료(fake_edge로 MODE flip·CORS·시프트·렌더 확인).

## 아키텍처
```
Cloudflare(정적 프론트, MODE=live)
   └─ fetch → Supabase Edge Function 'ipboss-api'  (api.js 계약 /facilities·/vessels·/berth-plan…)
                 ├─ /facilities → berths 테이블(실좌표 66선석, 스네이크→카멜)
                 └─ 그 외      → snapshot_scene(payload jsonb, captured_at 기준 시프트)
```
> 프론트는 Edge Function URL만 알면 됨(anon 키 불필요). Edge Function이 내부에서 service_role로 DB 읽음.

## 1. 스냅샷 테이블·시드 (Supabase SQL Editor) 🔧
GitHub raw 또는 `cat … | pbcopy`로 복사 → 붙여넣기 → Run, **순서대로**:
1. [`db/snapshot_scene.sql`](../db/snapshot_scene.sql) — 스냅샷 테이블 + RLS
2. [`db/seed_snapshot.sql`](../db/seed_snapshot.sql) — 현재 모의 장면(15키·37선박·22일정) 적재
   - 재생성: `node scripts/gen_snapshot.mjs` (package.json에 `{"type":"module"}` 임시 필요 — [gen_snapshot.mjs](../scripts/gen_snapshot.mjs) 주석 참고)
   - 검증: `select key, jsonb_array_length(case when jsonb_typeof(payload)='array' then payload else '[]' end) n from snapshot_scene;`

## 2. Edge Function 배포 (Supabase CLI) 🔧
```bash
brew install supabase/tap/supabase        # 또는 npm i -g supabase
supabase login                            # 브라우저 토큰
supabase link --project-ref <프로젝트-ref>  # Settings→General의 Reference ID
supabase functions deploy ipboss-api --no-verify-jwt
```
> `--no-verify-jwt`: 공개 read API(코드가 읽기전용+데모쓰기 no-op). `SUPABASE_URL`·`SUPABASE_SERVICE_ROLE_KEY`는 Edge Function에 **자동 주입**되므로 별도 시크릿 불필요.
> 함수 폴더: [`supabase/functions/ipboss-api/`](../supabase/functions/ipboss-api/index.ts) (이미 있음).

배포 후 URL: `https://<ref>.functions.supabase.co/ipboss-api` — 테스트:
```bash
curl "https://<ref>.functions.supabase.co/ipboss-api/vessels" | head -c 300
curl "https://<ref>.functions.supabase.co/ipboss-api/facilities" | head -c 200
```

## 3. 프론트 라이브 전환 🔧
- **테스트(재배포 없이)**: 배포 사이트 URL 뒤에 `?api=` 붙이기
  `https://<사이트>/?api=https://<ref>.functions.supabase.co/ipboss-api`
  (또는 콘솔에서 `localStorage.setItem('ipboss.apiBase','https://<ref>.functions.supabase.co/ipboss-api')` 후 새로고침)
- **영구 전환**: [`index.html`](../index.html)의 config 스크립트에서 마지막 `''` 를 함수 URL로 교체 → commit → push → Cloudflare 자동 재배포
  ```js
  '';   // ← 'https://<ref>.functions.supabase.co/ipboss-api'
  ```

## 4. 검증 ✅
라이브 URL 접속 → 헤더 **LIVE** + 스케줄러/지도가 뜨고, 콘솔 네트워크에 `…functions.supabase.co/ipboss-api/vessels`(200)가 보이면 성공. 스냅샷 타임스탬프가 현재로 시프트돼 간트 막대가 now 라인 근처.

## 참고 / 한계
- **선석은 static import**(map은 코드 내 BERTHS 사용) → 라이브에서도 66선석 즉시. 동적(배·일정·조석)만 Edge Function 경유.
- **계획 편집(드래그)**은 라이브에서 서버 저장 no-op(프론트 localStorage로 브라우저별 보존). 실데이터 단계에서 assignments upsert로 교체.
- **Phase C 실데이터 전환**: 수집기가 vessels/assignments/tide_extremes 구조화 테이블을 채우면, [Edge Function](../supabase/functions/ipboss-api/index.ts)의 동적 분기를 snapshot_scene→구조화 테이블 쿼리로 바꾸면 됨(스냅샷은 폴백).
