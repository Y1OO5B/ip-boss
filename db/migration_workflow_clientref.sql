-- ============================================================================
-- IP-BOSS · 신청서 제출 멱등키 (client_ref)
-- ----------------------------------------------------------------------------
-- 왜 필요한가
--   브라우저의 fetch 가 네트워크/게이트웨이 단계에서 실패하면(유휴 후 첫 요청 등)
--   요청이 서버에 닿았는지 알 수 없다. 그 상태에서 사용자가 [제출]을 다시 누르면
--   같은 신청서가 두 건 들어갈 수 있다.
--   → 클라이언트가 신청서 1건당 UUID 하나를 만들어 보내고, 서버는 같은 UUID 면
--     새로 만들지 않고 기존 건을 돌려준다. 재시도가 안전해진다.
--
-- 실행: Supabase SQL Editor 에서 1회. db/migration_workflow.sql 이후.
-- ============================================================================

alter table berth_applications add column if not exists client_ref text;

-- 부분 유니크 인덱스 — 과거 행(client_ref is null)은 제약을 받지 않는다.
create unique index if not exists berth_applications_client_ref_uq
  on berth_applications (client_ref) where client_ref is not null;

-- ----------------------------------------------------------------------------
-- (선택) 개발 중 만들어진 시험 신청서 정리
--   #1 · #2 는 '제출→중간승인→갑문배정→최종승인' 전 구간을 밟은
--   건이라 시연 자료로 쓸 수 있다. 아래는 그 뒤 중복 시험분(#3~)만 지운다.
--   ⚠ 지우기 전에 Table Editor 에서 berth_applications 를 한 번 확인할 것.
-- ----------------------------------------------------------------------------
-- delete from application_approvals where application_id >= 3;
-- delete from lock_assignments     where application_id >= 3;
-- delete from berth_applications   where application_id >= 3;
