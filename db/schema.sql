-- ============================================================================
-- IP-BOSS · Supabase (Postgres + PostGIS) schema  — Phase B
-- ----------------------------------------------------------------------------
-- 실행: Supabase 대시보드 → SQL Editor → 이 파일 붙여넣기 → Run.
-- 순서: schema.sql → seed_berths.sql → rls.sql
-- 정규화 필드는 docs/DATASET-CATALOG.md §1 및 실제 api.js/mockBackend 출력과 1:1.
-- ============================================================================

create extension if not exists postgis;

-- ── 선석(참조·지오) : 지금 시드, 이후 15004060/15091225로 갱신 ──────────────
create table if not exists berths (
  code          text primary key,               -- 내항 '20'.. / 외항 'HJ-1'..
  name          text,
  wharf         text,
  terminal      text,
  zone          text not null,                  -- inner|new|south|north|coastal|yeongheung
  lat           double precision not null,
  lon           double precision not null,
  heading       double precision,               -- 안벽 방위(deg)
  length_m      numeric,                        -- 공식 안벽길이(선석 LOA 적합성)
  depth_m       numeric,
  max_draft_m   numeric,
  span_m        numeric,                         -- 렌더용 세그먼트 길이(트레이싱 파생)
  operator      text,
  types         jsonb,                           -- ["bulk","carcarrier"]
  cargo         text,
  conf          text,                            -- high|medium|low
  redevelopment boolean default false,
  geom          geometry(Point,4326) generated always as (st_setsrid(st_makepoint(lon, lat), 4326)) stored,
  updated_at    timestamptz default now()
);
create index if not exists berths_zone_idx on berths (zone);
create index if not exists berths_geom_idx on berths using gist (geom);

-- ── 선박(라이브 AIS + 로스터) : 15003915 + AIS ──────────────────────────────
create table if not exists vessels (
  mmsi              text primary key,
  vessel_id         text,
  vessel_name       text,
  call_sign         text,                        -- keyCallLetter = 주 조인키
  flag_code         text,
  type              text,                        -- bulk|container|tanker|lng|ferry|carcarrier|general
  ship_type_category text,
  loa numeric, beam numeric, draft numeric, gt numeric, dwt numeric,
  role              text,                        -- berthed|waiting|inbound|outbound|scheduled
  berth_code        text references berths(code) on delete set null,
  lat double precision, lon double precision,
  sog numeric, cog numeric, heading numeric, nav_status int,
  cargo text, cargo_qty numeric, ops_hours numeric,
  eta timestamptz, etb timestamptz, atb timestamptz, etd timestamptz, ata timestamptz,
  waiting_hours numeric, requested_berth text,
  updated_at        timestamptz default now()
);
create index if not exists vessels_role_idx  on vessels (role);
create index if not exists vessels_berth_idx on vessels (berth_code);

-- ── 배정(선석계획: 실접안 actual + 계획 planned) : iCON/Port-MIS ────────────
create table if not exists assignments (
  assign_id      text primary key,
  berth_code     text references berths(code) on delete cascade,
  vessel_id      text,
  mmsi           text,
  vessel_name    text,
  type           text,
  loa numeric, beam numeric, draft numeric, gt numeric, dwt numeric,
  cargo text, cargo_qty numeric, ops_hours numeric,
  berthing_dt    timestamptz,
  unberthing_dt  timestamptz,
  status         text,
  kind           text,                           -- actual|planned
  berthing_side  text,                           -- PORT|STARBOARD
  source         text default 'system',          -- system|user (프론트 편집)
  updated_at     timestamptz default now()
);
create index if not exists assignments_berth_idx on assignments (berth_code);
create index if not exists assignments_time_idx  on assignments (berthing_dt);
create index if not exists assignments_kind_idx  on assignments (kind);

-- ── 갑문 통과 슬롯(내항 제약) : 15003939 ────────────────────────────────────
create table if not exists lock_slots (
  slot_id       text primary key,
  open_at       timestamptz,
  close_at      timestamptz,
  chamber       text,                            -- large(대≈5만DWT) | small(소≈1만DWT)
  high_tide_at  timestamptz,
  high_tide_cm  numeric
);
create index if not exists lock_slots_time_idx on lock_slots (open_at);

-- ── 조석 극값(심흘수 고조창) : KHOA/15003939 (검증창 ≥ +72h 필요) ───────────
create table if not exists tide_extremes (
  id            bigint generated always as identity primary key,
  tph_time      timestamptz not null,
  tph_level_cm  numeric,
  hl_code       text,                            -- H|L
  unique (tph_time, hl_code)
);
create index if not exists tide_time_idx on tide_extremes (tph_time);

-- ── 물동량·체선 집계(시딩·KPI) : 15003817/15091225 ─────────────────────────
create table if not exists congestion (
  id           bigint generated always as identity primary key,
  period       text,                             -- 'YYYY-MM'
  berth_code   text,
  vessel_type  text,
  teu          numeric,
  tonnage      numeric,
  calls        int,
  updated_at   timestamptz default now()
);
create index if not exists congestion_period_idx on congestion (period);
