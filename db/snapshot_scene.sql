-- ============================================================================
-- IP-BOSS · 라이브 데모용 장면 스냅샷 테이블  — Phase D
-- ----------------------------------------------------------------------------
-- Phase C 실데이터가 채워지기 전, 배포 사이트가 DB에서 읽을 (모의) 장면을 담는다.
-- Edge Function(ipboss-api)이 이 payload를 반환하되, captured_at 기준으로 내부
-- 타임스탬프를 '현재'로 시프트해 스냅샷이 과거로 밀리지 않게 한다.
-- 실데이터(vessels/assignments 구조화 테이블)가 채워지면 Edge Function이 그쪽으로 전환.
-- 실행: schema.sql 이후. 시드: db/seed_snapshot.sql (node scripts/gen_snapshot.mjs 로 생성).
-- ============================================================================

create table if not exists snapshot_scene (
  key         text primary key,          -- 'vessels' | 'berth-plan' | 'tide' | ...
  payload     jsonb not null,            -- api.js가 반환하는 그 형태(배열/객체) 그대로
  captured_at timestamptz not null default now()  -- 이 시각 기준으로 Edge Function이 시프트
);

alter table snapshot_scene enable row level security;
drop policy if exists snapshot_scene_read on snapshot_scene;
create policy snapshot_scene_read on snapshot_scene for select to anon, authenticated using (true);
