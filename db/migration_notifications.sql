-- ============================================================================
-- IP-BOSS · 웹 내 알림 (app_notifications)
-- ----------------------------------------------------------------------------
-- 왜 필요한가
--   종이 절차에서는 승낙이 나면 공문이 관계자에게 돌았다. 웹에서는 그 자리를
--   이 테이블이 대신한다. 최종관리자가 승낙하면 이해관계자 계정 전부에게 한 건씩 꽂힌다.
--
--   '이해관계자' = 우리 웹의 계정 중 최종관리자를 제외한 전부 (2026-08-26 결정).
--   신청자·중간관리자가 모두 여기 포함된다.
--
-- ⚠ 알림에는 선명·선석·통과창이 들어간다. 이건 '확정된 갑문 배정표'에 해당하는
--   운영 정보라 관계자 공유가 맞다. 반면 신청서 본문(연락처·주소·화물명세)은
--   여전히 본인과 관리자만 볼 수 있다 → can_open 으로 구분한다.
--
-- 실행: Supabase SQL Editor 에서 1회. db/migration_workflow.sql 이후.
-- ============================================================================

create table if not exists app_notifications (
  notification_id     bigint generated always as identity primary key,
  user_id             bigint not null references app_users(user_id) on delete cascade,
  kind                text not null,          -- 승낙 | 반려 | 배정요청 | 검토요청
  title               text not null,
  body                text,
  application_id      bigint references berth_applications(application_id) on delete cascade,
  lock_assignment_id  bigint references lock_assignments(lock_assignment_id) on delete set null,
  -- 신청서 상세를 열 권한이 있는 수신자인가(본인 신청서 또는 관리자). false 면
  -- 알림을 눌렀을 때 갑문 배정 화면으로만 보낸다.
  can_open            boolean not null default false,
  created_at          timestamptz not null default now(),
  read_at             timestamptz
);

-- 안 읽은 것부터 최근 순으로 뽑는 게 유일한 조회 패턴이다.
create index if not exists app_notifications_user_idx
  on app_notifications (user_id, created_at desc);

-- 다른 워크플로 테이블과 같은 원칙: RLS 켜고 정책 없음 → Edge Function(service_role)만 접근.
alter table app_notifications enable row level security;
