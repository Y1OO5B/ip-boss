-- ============================================================================
-- IP-BOSS · lock_slots 선박정보 확장  — Phase D (Edge Function 라이브 전환)
-- ----------------------------------------------------------------------------
-- 갑문 통과선박 API(getLmLgShipIoport)는 선박·선석·입출거 구분까지 제공하는데
-- 기존 lock_slots 는 시각(open_at/close_at)만 담아 프론트 /lock-gate 의
-- passages[](선명·호출부호·방향·갑문·선석) 를 채울 수 없었다. 컬럼을 넓힌다.
-- 안전: 모두 nullable 컬럼 추가라 기존 행·제약에 영향 없음. 여러 번 실행해도 무해.
-- 실행: Supabase → SQL Editor → 붙여넣고 Run (1회)
-- ============================================================================

alter table lock_slots add column if not exists call_sign   text;
alter table lock_slots add column if not exists vessel_name text;
alter table lock_slots add column if not exists berth_code  text;   -- FK 없음: 원문이 '5부두 51선석' 자유형식
alter table lock_slots add column if not exists direction   text;   -- 입거 | 출거
alter table lock_slots add column if not exists io_at       timestamptz;  -- 통과 예정/실적 시각

create index if not exists lock_slots_io_idx on lock_slots (io_at);
