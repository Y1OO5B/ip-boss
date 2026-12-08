-- ============================================================================
-- IP-BOSS · 워크플로 2차 — 보완요구·취소 상태 추가
-- ----------------------------------------------------------------------------
-- 왜 필요한가
--  · 중간관리자가 '보완 요구'를 할 수 없었다. 승인 아니면 반려뿐이라, 서류 한 줄이
--    빠져도 반려(종료)로 끝내야 했다. 실무에서는 고쳐서 다시 내라고 돌려보낸다.
--  · 신청자가 자기 신청을 취소할 수 없었다. 서식의 사용구분 '4 취소'가 죽은 값이었고,
--    status 의 '취소'도 어떤 경로로도 도달할 수 없었다.
--
-- 상태 전이 (이 파일 적용 후)
--
--   작성 ──제출──▶ 제출 ──검토──┬─승인────▶ 중간승인 ──요청──▶ 갑문배정요청 ──승낙──▶ 최종승인
--    ▲                          ├─반려────▶ 반려(종료)
--    │                          └─변경요청─▶ 보완요구
--    └──────── 수정 후 재제출 ─────────────────┘
--
--   갑문 반려 → 중간승인으로 되돌아가 다른 통과창으로 재요청
--   취소 : 신청자는 작성·보완요구·제출 에서, 관리자는 중간승인 이후에서(사유 필수)
--
-- 실행: Supabase SQL Editor 에서 1회. db/migration_workflow.sql 이후 아무 때나.
--       기존 데이터는 건드리지 않는다(허용값을 넓히기만 한다).
-- ============================================================================

-- 1) 신청서 상태에 '보완요구' 추가
alter table berth_applications drop constraint if exists berth_applications_status_check;
alter table berth_applications add constraint berth_applications_status_check
  check (status in ('작성','제출','보완요구','중간승인','갑문배정요청','최종승인','반려','취소'));

-- 2) 결재 이력의 단계에 '취소' 추가
alter table application_approvals drop constraint if exists application_approvals_step_check;
alter table application_approvals add constraint application_approvals_step_check
  check (step in ('제출','중간승인','갑문배정요청','최종승인','취소'));

-- 3) 결재 이력의 결정에 '취소' 추가 ('변경요청' 은 이미 허용돼 있었다)
alter table application_approvals drop constraint if exists application_approvals_decision_check;
alter table application_approvals add constraint application_approvals_decision_check
  check (decision in ('승인','반려','변경요청','제출','취소'));

-- 4) 첨부 파일 조회를 위한 인덱스는 이미 있다(app_files_app_idx).
--    첨부 버킷 'application-files' 가 없으면 Edge Function 이 첫 업로드 때 만든다.
--    수동으로 만들려면 Supabase → Storage → New bucket → 이름 application-files, Private.

-- 5) 선석 중복 배정 최후 방어선 (선택)
--    서버가 이미 중간승인·승낙 두 시점에 겹침을 막지만, DB 제약이 있으면 어떤 경로로도
--    뚫리지 않는다. ⚠ 이미 겹치는 최종승인 건이 남아 있으면 생성이 실패한다 —
--    그때는 그 건들을 먼저 정리하고 실행할 것.
-- create extension if not exists btree_gist;
-- alter table berth_applications add constraint berth_no_overlap
--   exclude using gist (berth_code with =, tstzrange(use_from, use_to) with &&)
--   where (status = '최종승인' and berth_code is not null
--          and use_from is not null and use_to is not null);
