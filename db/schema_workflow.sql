-- ⚠⚠ 실행하지 말 것 (2026-08-26) ⚠⚠
-- 이 파일은 승인 워크플로 '초안'이다. 실제로 쓰는 것은 db/migration_workflow.sql 이다.
-- 여기서 만드는 app_users 는 컬럼 구성이 다르고(비밀번호·역할 없음), 아래 DO 블록이
-- 6개 테이블에 `for select to anon` 정책을 붙여 migration_workflow.sql 이 걸어 둔
-- 'RLS 켜고 정책 없음' 잠금을 되돌린다 → 계정·신청서가 anon 에게 열린다.
-- 참고용으로만 남긴다.

-- ============================================================================
-- IP-BOSS · 온라인 워크플로 테이블 (계층 C)  — 팀 DB설계 반영 · Phase C/D
-- ----------------------------------------------------------------------------
-- 무료 API엔 '사전 선석배정' 원천이 없음 → 신청·배정·회의·통지를 IP-BOSS가 자체
-- 축적하는 유일한 forward 자산. 배포된 db/schema.sql(berths·vessels·assignments…)
-- 위에 얹는다(삭제 없음). 실행: schema.sql·seed·rls 다음.
-- 키 정합: 선박은 call_sign(무료API 조인키)로 소프트 링크, 선석은 berths.code FK.
-- 타임스탬프: DCSA JIT(eta/ata/etb/atb/etd/atd/rtb) timestamptz.
-- ============================================================================

-- 3.18 사용자 (Supabase auth.users와 구분 위해 app_users)
create table if not exists app_users (
  user_id     bigint generated always as identity primary key,
  org_type    text,                       -- 선사|하역사|항만당국
  org_name    text,
  login_id    text unique,
  role        text,
  created_at  timestamptz default now()
);

-- 3.13 선석 신청
create table if not exists berth_requests (
  request_id       bigint generated always as identity primary key,
  call_sign        text,                                  -- 선박(소프트 링크)
  vessel_name      text,
  requester_user_id bigint references app_users(user_id),
  meeting_date     date,                                  -- 희망 선석회의일자
  desired_berth_code text references berths(code),
  eta              timestamptz,
  etd              timestamptz,
  cargo_type       text,
  status           text default '신청',                   -- 신청|검토|승인|반려
  created_at       timestamptz default now()
);
create index if not exists berth_requests_status_idx on berth_requests (status);

-- 3.14 선석 배정 (DCSA 7 타임스탬프) — 온라인 워크플로의 확정 산출
create table if not exists berth_assignments (
  assignment_id  bigint generated always as identity primary key,
  request_id     bigint references berth_requests(request_id),
  berth_code     text not null references berths(code),
  call_sign      text,
  vessel_name    text,
  eta timestamptz, ata timestamptz,        -- 입항 예정/실적
  etb timestamptz, atb timestamptz,        -- 접안 예정/실적
  etd timestamptz, atd timestamptz,        -- 출항 예정/실적
  rtb timestamptz,                         -- 접안요청시각
  status         text default '배정',
  assigned_by    bigint references app_users(user_id),
  created_at     timestamptz default now(),
  updated_at     timestamptz default now()
);
create index if not exists berth_assignments_berth_idx on berth_assignments (berth_code);
create index if not exists berth_assignments_etb_idx   on berth_assignments (etb);

-- 3.15 선석회의 결과
create table if not exists berth_meetings (
  meeting_id   bigint generated always as identity primary key,
  meeting_date date not null,
  berth_code   text references berths(code),
  call_sign    text,
  result_note  text,
  created_at   timestamptz default now()
);
create index if not exists berth_meetings_date_idx on berth_meetings (meeting_date);

-- 3.16 정박지 대기열
create table if not exists waiting_queue (
  queue_id     bigint generated always as identity primary key,
  call_sign    text,
  vessel_name  text,
  target_berth_code text references berths(code),
  anchor_geom  geometry(Point,4326),
  enqueued_at  timestamptz not null default now(),
  dequeued_at  timestamptz,
  wait_reason  text                        -- 갑문|조석|기상
);
create index if not exists waiting_queue_open_idx on waiting_queue (dequeued_at) where dequeued_at is null;

-- 3.19 알림
create table if not exists notifications (
  notification_id bigint generated always as identity primary key,
  user_id        bigint references app_users(user_id),
  assignment_id  bigint references berth_assignments(assignment_id),
  channel        text,                     -- SMS|email|앱
  message        text,
  sent_at        timestamptz,
  read_at        timestamptz
);

-- ── RLS: 공개 읽기(표시용). 쓰기는 서비스롤/Edge Function 경유(anon 직접쓰기 없음) ──
--    실운영 시 Supabase Auth + org 기반 정책으로 세분화(추후 결정).
do $$
declare t text;
begin
  foreach t in array array['app_users','berth_requests','berth_assignments','berth_meetings','waiting_queue','notifications']
  loop
    execute format('alter table %I enable row level security', t);
    execute format('drop policy if exists %I_read on %I', t, t);
    execute format('create policy %I_read on %I for select to anon, authenticated using (true)', t, t);
  end loop;
end $$;

-- ※ 내항 정밀 갑문 제약 테이블(lock_passages · lock_levels)은 갑문 2종(15003939/
--   15157668) 응답 XML 태그명 샘플호출 확정 후 별도 추가(현재 '명세서 확정' 상태).
