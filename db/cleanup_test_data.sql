-- ============================================================================
-- IP-BOSS · 개발 중 만들어진 시험 데이터 정리 (선택 · 발표 전 1회)
-- ----------------------------------------------------------------------------
-- 기능을 확인하느라 만든 신청서·계정이 결재함에 섞여 있다. 발표 화면을 깨끗하게
-- 하려면 아래를 실행한다. 실무 데이터가 아니므로 지워도 무방하다.
--
-- ⚠ 실행 전에 Table Editor 에서 berth_applications 를 한 번 눈으로 확인할 것.
--    남길 건을 바꾸려면 아래 KEEP 목록만 고치면 된다.
--
-- ⚠ 이 SQL 은 DB 행만 지운다. Storage 의 파일 실체는 남는다(고아 객체).
--    지우려면 먼저 앱에서 첨부를 하나씩 삭제하거나, Supabase → Storage →
--    application-files 에서 해당 폴더를 지울 것. 프로토타입 규모라 방치해도 무해하다.
-- ============================================================================

begin;

-- 남길 신청서: #9 한바다 1호(시연 계정 건) 하나만 남긴다.
--
-- ⚠ #2(시험 건)는 '65선석'을 최종승인으로 점유하고 있는데, DEMO-ACCOUNTS 의 시연 1단계가
--    같은 65선석·같은 기간으로 새 신청서를 만들라고 안내한다. 그대로 두면 시연 2단계에서
--    선석 중복 차단(409)에 걸려 발표가 막힌다. 남기고 싶으면 사용기간을 과거로 옮길 것.
--    확인: select application_id, status, berth_code, use_from, use_to
--            from berth_applications where application_id in (2, 9);
create temp table keep_app (id bigint);
insert into keep_app values (9);

delete from application_files      where application_id not in (select id from keep_app);
delete from lock_assignments       where application_id not in (select id from keep_app);
delete from application_approvals  where application_id not in (select id from keep_app);
delete from app_notifications      where application_id not in (select id from keep_app);
delete from berth_applications     where application_id not in (select id from keep_app);

-- 개발용 계정은 지우지 않고 비활성화한다(결재 이력의 '누가' 를 보존해야 하므로).
-- 비활성 계정은 로그인도 안 되고 승낙 알림 대상에서도 빠진다.
-- 개발 중 만든 계정 아이디는 환경마다 다르다. 아래 select 로 확인 후 목록을 채울 것.
--   select user_id, login_id, display_name, role, created_at from app_users order by user_id;
-- 시연 계정(applicant / deputy / manager)은 남기고 나머지만 비활성화한다.
update app_users set is_active = false
 where login_id not in ('applicant', 'deputy', 'manager');

commit;

-- 확인
-- select application_id, status, vessel_name, berth_code from berth_applications order by 1;
-- select login_id, display_name, role, is_active from app_users order by user_id;
