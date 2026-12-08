// Generate db/seed_berths.sql from js/data/facilities.js (source of truth).
// Run: node scripts/gen_seed.mjs   (needs ESM — see scripts/run-gen note)
import { BERTHS } from '../js/data/facilities.js';
import { writeFileSync } from 'node:fs';

const q = (s) => (s == null ? 'NULL' : `'${String(s).replace(/'/g, "''")}'`);
const n = (v) => (v == null || Number.isNaN(v) ? 'NULL' : v);
const rows = BERTHS.map((b) =>
  `  (${q(b.code)}, ${q(b.name)}, ${q(b.wharf)}, ${q(b.terminal)}, ${q(b.zone)}, ${n(b.lat)}, ${n(b.lon)}, ` +
  `${n(b.heading)}, ${n(b.lengthM)}, ${n(b.depthM)}, ${n(b.maxDraftM)}, ${b.spanM != null ? Math.round(b.spanM) : 'NULL'}, ` +
  `${q(b.operator)}, ${q(JSON.stringify(b.types || []))}, ${q(b.cargo)}, ${q(b.conf)}, ${b.redevelopment ? 'true' : 'false'})`);

const sql =
`-- ============================================================================
-- IP-BOSS · Berth seed  — Phase B  (generated from js/data/facilities.js, ${BERTHS.length} berths)
-- 실행: schema.sql 다음. 좌표/제원은 위성 트레이싱 확정본. 이후 collector가 갱신.
-- 재생성: node scripts/gen_seed.mjs
-- ============================================================================

-- 구 외항 선석 정리(내항 전용 전환): 내항 외 선석 삭제.
--   FK: vessels.berth_code = ON DELETE SET NULL, assignments.berth_code = ON DELETE CASCADE → 안전.
delete from berths where zone <> 'inner';

insert into berths
  (code, name, wharf, terminal, zone, lat, lon, heading, length_m, depth_m, max_draft_m, span_m, operator, types, cargo, conf, redevelopment)
values
${rows.join(',\n')}
on conflict (code) do update set
  name=excluded.name, wharf=excluded.wharf, terminal=excluded.terminal, zone=excluded.zone,
  lat=excluded.lat, lon=excluded.lon, heading=excluded.heading, length_m=excluded.length_m,
  depth_m=excluded.depth_m, max_draft_m=excluded.max_draft_m, span_m=excluded.span_m,
  operator=excluded.operator, types=excluded.types, cargo=excluded.cargo, conf=excluded.conf,
  redevelopment=excluded.redevelopment, updated_at=now();
`;
writeFileSync(new URL('../db/seed_berths.sql', import.meta.url), sql);
console.log('wrote db/seed_berths.sql —', BERTHS.length, 'berths');
