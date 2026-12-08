-- ============================================================================
-- IP-BOSS · 선석사용 신청 → 승인 → 갑문배정 워크플로  (실서류 반영)
-- ----------------------------------------------------------------------------
-- 근거: 항만공사법 시행규칙 별지 제6호서식 판독 기록
--       docs/DESIGN-APPLICATION-FLOW.md (설계·결정사항 D1~D5)
-- 실행: db/schema.sql · seed_berths.sql · rls.sql 다음. 1회 실행(재실행 무해).
--
-- ⚠ 보안 원칙: 이 테이블들은 **anon 읽기를 열지 않는다**.
--    계정·신청서에는 개인정보와 결재 이력이 들어간다. 모든 접근은 Edge Function
--    (service_role, RLS 우회)을 거치고, 거기서 세션 토큰으로 권한을 검사한다.
--    (기존 db/schema_workflow.sql 초안은 app_users 를 anon 공개로 열어 뒀다 — 쓰지 않는다)
-- ============================================================================

-- ── 1. 계정 ────────────────────────────────────────────────────────────────
create table if not exists app_users (
  user_id        bigint generated always as identity primary key,
  login_id       text not null unique,          -- 아이디(이름). 대소문자 구분 없이 쓰려면 아래 인덱스 사용
  display_name   text not null,
  password_hash  text not null,                 -- PBKDF2-SHA256 (Edge Function 에서 계산)
  password_salt  text not null,
  password_iter  int  not null default 210000,
  role           text not null default '신청자'
                 check (role in ('신청자','중간관리자','최종관리자')),
  org_type       text check (org_type in ('선사','하역사','항만당국') or org_type is null),
  org_name       text,
  org_code       text,
  phone          text,
  fax            text,
  email          text,
  address        text,
  is_active      boolean not null default true,
  created_at     timestamptz not null default now(),
  last_login_at  timestamptz
);
create unique index if not exists app_users_login_lower_idx on app_users (lower(login_id));

-- 세션 (Edge Function 이 발급/검증)
create table if not exists app_sessions (
  token       text primary key,                 -- 난수 토큰(해시 아님 — 서버만 접근)
  user_id     bigint not null references app_users(user_id) on delete cascade,
  created_at  timestamptz not null default now(),
  expires_at  timestamptz not null
);
create index if not exists app_sessions_user_idx on app_sessions (user_id);
create index if not exists app_sessions_exp_idx  on app_sessions (expires_at);

-- ── 2. 신청서 (별지 제6호서식 1:1) ──────────────────────────────────────────
create table if not exists berth_applications (
  application_id  bigint generated always as identity primary key,
  doc_no          text,                                   -- 문서번호(업체 공문번호)
  category        text not null default '일반'
                  check (category in ('일반','전용','계속')),
  status          text not null default '작성'
                  check (status in ('작성','제출','중간승인','갑문배정요청','최종승인','반려','취소')),

  -- 신청인
  applicant_user_id bigint references app_users(user_id),
  org_code        text,
  org_name        text,
  applicant_name  text,
  phone           text,
  fax             text,
  address         text,

  -- 선박  (호출부호가 없는 선박은 선박번호를 적는다 — 서식 상단 주의문)
  call_sign            text,
  call_sign_is_ship_no boolean not null default false,
  voyage_key           text,                              -- 연도-입항횟수-신청횟수
  vessel_name          text,
  gross_tonnage        numeric,                           -- 총톤수
  dwt                  numeric,                           -- 서식에는 없으나 갑문 등급 판정에 쓰임(선택)
  loa_m                numeric,                           -- 총길이(전장) ★선석 적합성은 이 값
  beam_m               numeric,                           -- 너비
  draft_m              numeric,                           -- 예상흘수

  -- 항만시설
  use_type        int check (use_type between 1 and 4),   -- 1최초 2연장 3변경 4취소
  work_type       int check (work_type between 1 and 2),  -- 1입항 2이선
  facility_code   text,
  facility_name   text,
  permit_no       text,
  area_sqm        numeric,
  location        text,
  berth_code      text references berths(code),           -- 사용 선석(우리 코드 10~84)
  purpose_code    text,                                   -- 01~14, 99
  purpose_etc     text,                                   -- purpose_code='99' 일 때 서술
  usage_detail    text,                                   -- 사용명세

  -- 화물 (서식은 각 3행/2행 → 배열로)
  unload_cargo    jsonb not null default '[]'::jsonb,      -- [{type, tons}]
  load_cargo      jsonb not null default '[]'::jsonb,
  stored_cargo    jsonb not null default '[]'::jsonb,      -- [{tons, count}]

  -- 사용기간 (분 단위)
  use_from        timestamptz,
  use_to          timestamptz,
  conditions      text[] not null default '{}',            -- 사용조건 동의 항목

  -- 사용료
  exempt_code     text,                                   -- 01~09, 99
  exempt_reason   text,
  exempt_from     timestamptz,
  exempt_to       timestamptz,
  fee_basis       text,                                   -- 산출명세
  partial_exempt  boolean,
  fee_amount      numeric,
  bill_requested_on date,
  due_on          date,
  remark          text,

  -- 승낙
  approved_at     timestamptz,
  approved_by     bigint references app_users(user_id),
  approval_doc_no text,

  submitted_at    timestamptz,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),

  constraint use_period_order check (use_to is null or use_from is null or use_to > use_from)
);
create index if not exists berth_app_status_idx on berth_applications (status);
create index if not exists berth_app_user_idx   on berth_applications (applicant_user_id);
create index if not exists berth_app_from_idx   on berth_applications (use_from);
create index if not exists berth_app_berth_idx  on berth_applications (berth_code);

-- ── 3. 결재 이력 ───────────────────────────────────────────────────────────
create table if not exists application_approvals (
  approval_id     bigint generated always as identity primary key,
  application_id  bigint not null references berth_applications(application_id) on delete cascade,
  step            text not null check (step in ('제출','중간승인','갑문배정요청','최종승인')),
  actor_user_id   bigint references app_users(user_id),
  decision        text not null check (decision in ('승인','반려','변경요청','제출')),
  comment         text,
  decided_at      timestamptz not null default now()
);
create index if not exists app_approvals_app_idx on application_approvals (application_id, decided_at);

-- ── 4. 갑문 배정 ───────────────────────────────────────────────────────────
create table if not exists lock_assignments (
  lock_assignment_id bigint generated always as identity primary key,
  application_id  bigint not null references berth_applications(application_id) on delete cascade,
  chamber         text not null check (chamber in ('대갑문','소갑문')),
  chamber_basis   text,                                   -- 'DWT' | 'GT추정' | '수동'
  high_tide_at    timestamptz,                            -- 근거 고조 시각
  high_tide_cm    numeric,
  window_from     timestamptz not null,                   -- 통과창 (고조 ±3h)
  window_to       timestamptz not null,
  status          text not null default '요청'
                  check (status in ('요청','승인','반려')),
  requested_by    bigint references app_users(user_id),
  requested_at    timestamptz not null default now(),
  decided_by      bigint references app_users(user_id),
  decided_at      timestamptz,
  decide_comment  text,
  constraint lock_window_order check (window_to > window_from)
);
create index if not exists lock_assign_app_idx    on lock_assignments (application_id);
create index if not exists lock_assign_window_idx on lock_assignments (window_from);
create index if not exists lock_assign_status_idx on lock_assignments (status);

-- ── 5. 첨부파일 (Supabase Storage 참조) ────────────────────────────────────
create table if not exists application_files (
  file_id         bigint generated always as identity primary key,
  application_id  bigint not null references berth_applications(application_id) on delete cascade,
  kind            text check (kind in ('공문','국적증서','기타')),
  file_name       text not null,
  storage_path    text not null,
  size_bytes      bigint,
  uploaded_by     bigint references app_users(user_id),
  uploaded_at     timestamptz not null default now()
);
create index if not exists app_files_app_idx on application_files (application_id);

-- ── 6. RLS: 전부 잠근다 (정책 없음 = anon/authenticated 접근 불가) ──────────
--    service_role 은 RLS 를 우회하므로 Edge Function 만 읽고 쓴다.
do $$
declare t text;
begin
  foreach t in array array['app_users','app_sessions','berth_applications',
                           'application_approvals','lock_assignments','application_files']
  loop
    execute format('alter table %I enable row level security', t);
    execute format('drop policy if exists %I_read on %I', t, t);   -- 혹시 열려 있으면 제거
  end loop;
end $$;

-- ⚠ 기존 db/schema_workflow.sql 이 이미 실행돼 anon 공개로 열려 있다면 닫는다.
--    그 초안을 실행한 적이 없으면 테이블 자체가 없으므로 존재할 때만 시도한다
--    (drop policy if exists 는 '정책'만 건너뛸 뿐, 테이블이 없으면 42P01 로 실패한다).
do $$
declare t text;
begin
  foreach t in array array['app_users','notifications','berth_requests','berth_assignments',
                           'berth_meetings','waiting_queue']
  loop
    if to_regclass('public.' || t) is not null then
      execute format('drop policy if exists %I_read on %I', t, t);
      execute format('alter table %I enable row level security', t);
    end if;
  end loop;
end $$;

-- ── 7. 첨부 저장소 버킷 (비공개) ───────────────────────────────────────────
--    storage 스키마가 없거나 권한이 없어도 위 테이블 생성이 롤백되지 않도록 감싼다.
--    실패하면 Supabase 대시보드 → Storage → New bucket 에서 'application-files'(Private)로 만들면 된다.
do $$
begin
  if to_regclass('storage.buckets') is not null then
    insert into storage.buckets (id, name, public)
    values ('application-files', 'application-files', false)
    on conflict (id) do nothing;
  else
    raise notice 'storage.buckets 없음 — 첨부 버킷은 대시보드에서 수동 생성하세요';
  end if;
exception when others then
  raise notice '첨부 버킷 생성 건너뜀(%): 대시보드 → Storage 에서 application-files(Private) 생성', sqlerrm;
end $$;
