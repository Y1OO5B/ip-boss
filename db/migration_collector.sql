-- ============================================================================
-- IP-BOSS · collector 대비 vessels 식별키 전환  — Phase C
-- ----------------------------------------------------------------------------
-- 무료 data.go.kr API엔 개별 mmsi가 없고 call_sign(keyCallLetter)이 조인키다.
-- collector가 call_sign으로 upsert하도록 vessels 식별키를 전환한다.
-- ⚠️ vessels가 비어 있을 때(현재 seed는 berths만) 안전. 선박 수집기 켜기 전에 1회 실행.
-- ============================================================================

alter table vessels drop constraint if exists vessels_pkey;   -- mmsi PK 해제
alter table vessels alter column mmsi drop not null;           -- mmsi는 상용AIS 연동 시에만 채움

-- call_sign을 upsert 충돌키로(collector on_conflict='call_sign')
create unique index if not exists vessels_call_sign_key on vessels (call_sign);

-- 참고: 상용 AIS/기관협약으로 실시간 개별위치를 붙이면 mmsi를 채우고
--       vessels(at) 라이브 마커 계약(api.js:41)을 그 소스로 재표기한다.
