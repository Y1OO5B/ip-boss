// db/seed_snapshot.sql 생성 — mockBackend의 현재 장면을 snapshot_scene 로.
// Edge Function이 captured_at 기준으로 타임스탬프를 시프트하므로, 여기서 쓰는
// captured_at(=생성시각)을 INSERT에 명시적으로 박아 둔다(삽입 시점과 무관하게 정확).
// 실행: node scripts/gen_snapshot.mjs  (ESM — gen_seed.mjs와 동일 방식)
import * as mock from '../js/services/mockBackend.js';
import { now } from '../js/store.js';
import { writeFileSync } from 'node:fs';

const unwrap = (r) => (r && typeof r === 'object' && 'resultCode' in r && 'data' in r) ? r.data : r;
const t = now();
const capturedAt = new Date().toISOString();

const scene = {
  'vessels':       unwrap(mock.vessels(t)),
  'berth-plan':    unwrap(mock.berthPlan()),
  'berth-queue':   unwrap(mock.unassignedQueue(t)),
  'waiting-list':  unwrap(mock.waitingList(t)),
  'tide':          unwrap(mock.tide(t)),
  'lock-gate':     unwrap(mock.lockGate(t)),
  'weather':       unwrap(mock.weather(t)),
  'congestion':    unwrap(mock.congestion('month')),
  'kpis':          unwrap(mock.kpis(t)),
  'berth-meeting': unwrap(mock.berthMeeting()),
  'ferry':         unwrap(mock.ferrySchedule(t)),
  'alerts':        unwrap(mock.alerts(t)),
  'extras':        unwrap(mock.extras()),
  'anchorages':    unwrap(mock.anchorages()),
  'zones':         unwrap(mock.zones()),
};

const esc = (s) => s.replace(/'/g, "''");
const rows = Object.entries(scene).map(([k, v]) =>
  `  ('${k}', '${esc(JSON.stringify(v))}'::jsonb, '${capturedAt}')`);

const sql =
`-- ============================================================================
-- IP-BOSS · 장면 스냅샷 시드  — Phase D  (generated ${capturedAt})
-- mockBackend 현재 장면. Edge Function이 captured_at(${capturedAt}) 기준 시프트.
-- 재생성: node scripts/gen_snapshot.mjs   실행: snapshot_scene.sql 이후.
-- ============================================================================

insert into snapshot_scene (key, payload, captured_at)
values
${rows.join(',\n')}
on conflict (key) do update set payload=excluded.payload, captured_at=excluded.captured_at;
`;

writeFileSync(new URL('../db/seed_snapshot.sql', import.meta.url), sql);
// SQL Editor 에 66KB 를 붙여넣지 않아도 되도록 JSON 도 함께 남긴다.
// collector/reseed_snapshot.py 가 이 파일을 읽어 service_role 로 upsert 한다(Actions).
writeFileSync(new URL('../db/snapshot_scene.json', import.meta.url),
  JSON.stringify({ capturedAt, scene }, null, 0));
console.log('wrote db/seed_snapshot.sql + db/snapshot_scene.json — keys:', Object.keys(scene).length,
  '| vessels:', scene['vessels'].length, 'plan:', scene['berth-plan'].length);
