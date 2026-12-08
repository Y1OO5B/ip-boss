-- ============================================================================
-- IP-BOSS · Row Level Security  — Phase B
-- ----------------------------------------------------------------------------
-- 원칙(DEPLOY-ROADMAP §4): 프론트(anon 키)는 읽기만. 쓰기는 service_role 전용
-- (수집 cron / Edge Function이 사용 — service_role은 RLS를 우회함).
-- 실행: schema.sql, seed_berths.sql 다음.
-- ============================================================================

alter table berths        enable row level security;
alter table vessels       enable row level security;
alter table assignments   enable row level security;
alter table lock_slots    enable row level security;
alter table tide_extremes enable row level security;
alter table congestion    enable row level security;

-- 공개 읽기 정책 (anon + authenticated). INSERT/UPDATE/DELETE 정책은 만들지 않음
-- → anon 키로는 쓰기 불가. service_role 키(백엔드 전용)는 RLS를 우회해 upsert 가능.
do $$
declare t text;
begin
  foreach t in array array['berths','vessels','assignments','lock_slots','tide_extremes','congestion']
  loop
    execute format('drop policy if exists %I_read on %I', t, t);
    execute format('create policy %I_read on %I for select to anon, authenticated using (true)', t, t);
  end loop;
end $$;

-- 참고: 프론트의 선석계획 편집(berthPlanSave/Delete)은 Phase D에서 Edge Function을
-- 경유해 service_role로 기록한다. anon이 assignments에 직접 쓰지 않으므로 write 정책 불필요.
