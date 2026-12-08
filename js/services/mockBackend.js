// ============================================================================
// IP-BOSS · Mock backend  (deterministic simulation)
// ----------------------------------------------------------------------------
// Produces data in the SAME SHAPE the real feeds return (Port-MIS 입출항신고 /
// 선석배정, iCON 본선작업, AIS, Ulsan 체선정보 schema, KHOA 조위, KMA 기상),
// so js/services/api.js can swap MODE 'mock'→'live' with no UI change.
//
// Seeded from the team's Incheon cargo analysis (SeDock decks):
//   • container = the growth engine (TEU 66% at 신항), ~30% empty boxes
//   • ship enlargement: fewer calls, more per call
//   • congestion 체선율 baseline ~1%, 2021 spike 2.11% (북항 bulk)
//   • LNG winter seasonality; import ≈ 2/3 of tonnage
// ============================================================================

import { BERTHS, ANCHORAGES, CHANNEL, CHANNEL_NEW, berthByCode, TIDE_STATION, BERTH_WATER_OFFSET, berthedPoint, LANDLOCKED_BERTHS } from '../data/facilities.js';
import { now } from '../store.js';
import { mulberry32, moveAlong, distanceNM, bearing, clamp } from '../util.js';

// A stable reference instant so the berth plan / arrival times don't jitter
// across refreshes, while live positions still animate off the real clock.
let REF = null;
function ref() { return REF || (REF = new Date()); }

const rng = mulberry32(20240717); // fixed seed → same fleet every load

// --- name & attribute pools -------------------------------------------------
const NAMES = {
  container: ['SUNGKWANG PIONEER', 'HANJIN INCHEON', 'SM QINGDAO', 'PANOCEAN HARMONY', 'STAR EXPRESS',
    'HEUNG-A JAKARTA', 'SINOKOR SHANGHAI', 'PEGASUS TERA', 'WAN HAI 287', 'DONGJIN VENUS',
    'KMTC NINGBO', 'NAMSUNG SPICA', 'TS INCHEON', 'CK BLUE', 'PANCON SUCCESS', 'BAL STAR'],
  bulk: ['GREAT HARVEST', 'PACIFIC TRIUMPH', 'ORIENT ACE', 'BULK KOREA', 'YONGHENG 7',
    'STEEL PIONEER', 'GRAIN VOYAGER', 'CAPE VICTORY', 'DAEHAN BULK', 'SAND DRAGON'],
  tanker: ['HYUNDAI CHEMI', 'ULSAN SPIRIT', 'YEOSU GLORY', 'ASIA PACIFIC', 'CHEM ROUTE',
    'GS CALTEX No.3', 'METHANOL STAR'],
  lng: ['SM JEJU LNG', 'KOGAS SPIRIT', 'PRISM COURAGE'],
  ferry: ['NEW GOLDEN BRIDGE VII', 'HARMONY YANTAI', 'ORIENTAL PEARL VIII', 'BIRYONG',
    'HANIL CAR FERRY', 'QUEEN OF INCHEON'],
  carcarrier: ['GLOVIS COMPOSER', 'EUKOR TALENT', 'MORNING CATHERINE', 'AUTO BANNER'],
  general: ['DONGBANG GIANT', 'SEA PIONEER', 'INCHEON TRADER', 'GENERAL STAR', 'HERITAGE'],
};
const FLAGS = ['KR', 'KR', 'KR', 'PA', 'CN', 'CN', 'LR', 'MH', 'HK', 'SG', 'JP'];
const AGENTS = ['범주해운', '동방', '남성해운', '한진', '선광', '고려해운', '천경해운', '흥아라인', 'KMTC'];
const DEST_CN = ['CNTAO 칭다오', 'CNWEI 웨이하이', 'CNDLC 다롄', 'CNTXG 톈진', 'CNLYG 롄윈강', 'CNYIK 옌타이', 'CNSHK 스다오'];
const DEST_SEA = ['VNHPH 하이퐁', 'THLCH 램차방', 'IDJKT 자카르타', 'SGSIN 싱가포르'];
const CARGO = {
  container: ['컨테이너 (양하)', '컨테이너 (적하)', '컨테이너 (양적하)'],
  bulk: ['양곡 (밀)', '철재 코일', '원목', '모래', '유연탄', '고철'],
  tanker: ['화학품 (MEK)', '석유제품', '메탄올', '벙커 C'],
  lng: ['LNG'], ferry: ['여객·차량'], carcarrier: ['완성차', '중고차'],
  general: ['잡화', '제지·펄프', '기계류'],
};

const AIS_TYPE = { container: 71, bulk: 70, tanker: 80, lng: 84, ferry: 61, carcarrier: 79, general: 70 };
const CAT_KO = { container: '컨테이너', bulk: '벌크선', tanker: '탱커', lng: 'LNG선', ferry: '카페리', carcarrier: '자동차선', general: '일반화물' };

const pick = (arr) => arr[Math.floor(rng() * arr.length)];
const rBetween = (lo, hi) => lo + rng() * (hi - lo);
const rInt = (lo, hi) => Math.floor(rBetween(lo, hi + 1));

// Vessel particulars sized by type (LOA/beam/draft/GT realistic ranges) ------
function particulars(type) {
  const t = {
    container: [180, 300, 28, 40, 9, 14, 25000, 120000],
    bulk:      [120, 230, 20, 32, 8, 13, 12000, 90000],
    tanker:    [110, 190, 18, 30, 7, 12, 8000, 60000],
    lng:       [230, 295, 40, 46, 11, 12, 90000, 140000],
    ferry:     [140, 220, 22, 30, 6, 8, 16000, 40000],
    carcarrier:[170, 210, 30, 35, 8, 11, 40000, 70000],
    general:   [90, 160, 15, 24, 6, 10, 4000, 25000],
  }[type];
  const gt = Math.round(rBetween(t[6], t[7]) / 100) * 100;
  // draft correlates with size (gt position in range) so big ships draw deep
  // and are naturally excluded from shallow inner berths (avoids Capesize@내항).
  const frac = clamp((gt - t[6]) / (t[7] - t[6]) + rBetween(-0.12, 0.12), 0, 1);
  const loa = Math.round(t[0] + (t[1] - t[0]) * clamp(frac + rBetween(-0.1, 0.1), 0, 1));
  const beam = Math.round(rBetween(t[2], t[3]));
  const draft = +(t[4] + (t[5] - t[4]) * frac).toFixed(1);
  // DWT/GT ratio by type — car carriers/ferries/LNG are voluminous but light.
  const f = { container: [1.05, 1.3], bulk: [1.45, 1.7], tanker: [1.55, 1.85],
    lng: [0.72, 0.88], ferry: [0.16, 0.3], carcarrier: [0.28, 0.4], general: [1.3, 1.6] }[type];
  return { loa, beam, draft, gt, dwt: Math.round(gt * rBetween(f[0], f[1])) };
}

let CALLNO = 2500;
function makeVessel(type, i) {
  const name = NAMES[type][i % NAMES[type].length] + (i >= NAMES[type].length ? ` ${Math.floor(i / NAMES[type].length) + 1}` : '');
  const p = particulars(type);
  const mmsi = String(440000000 + rInt(100000, 999999));
  return {
    vesselId: `V${1000 + Math.floor(rng() * 9000)}-${i}`,
    vesselName: name,
    callSign: `D${String.fromCharCode(65 + rInt(0, 25))}${String.fromCharCode(65 + rInt(0, 25))}${rInt(2, 9)}${rInt(0, 9)}`,
    imoNo: String(9000000 + rInt(100000, 999999)),
    mmsi,
    flagCode: pick(FLAGS),
    type,
    shipTypeCategory: CAT_KO[type],
    aisType: AIS_TYPE[type],
    ...p,
    agentName: pick(AGENTS),
    cargo: pick(CARGO[type]),
  };
}

// --- build the stable fleet (memoized) --------------------------------------
let FLEET = null;
function fleet() {
  if (FLEET) return FLEET;
  const list = [];
  // v4: 내항(갑문항) 전용 선종 — 철재/잡화(bulk·general)·자동차(carcarrier)·양곡(bulk).
  // 컨테이너·탱커·LNG·카페리 제외(내항 미취급).
  const dist = [
    ['bulk', 15], ['general', 12], ['carcarrier', 8],
  ];
  let i = 0;
  for (const [type, n] of dist) for (let k = 0; k < n; k++) list.push(makeVessel(type, i++));
  FLEET = list;
  assignRoles(list);
  // Freeze per-vessel derived quantities ONCE (fleet is memoized) so cargoQty,
  // opsHours(예정 막대 길이), berthingSide don't jitter across re-fetches — only
  // times were stabilized via REF before. cargoQtyFor/opsHoursFor stay pure.
  for (const v of list) {
    v.cargoQty = cargoQtyFor(v);
    v.opsHours = opsHoursFor(v, v.cargoQty);
    v.berthingSide = rng() < 0.5 ? 'PORT' : 'STARBOARD';
  }
  return list;
}

// Assign each vessel a role: berthed | waiting | inbound | outbound | scheduled
function assignRoles(list) {
  const R = ref();
  const H = 3600000;
  // Berths that can take a given vessel type
  const fitBerths = (type) => BERTHS.filter((b) => b.types.includes(type));
  const usedBerths = new Set();

  // 1) Seat ~60% of berths with a compatible berthed vessel
  const byType = groupBy(list, 'type');
  // 매립 구간 선석(1부두 재개발)은 배를 그리면 육지에 뜬다 → 접안 배정에서 제외.
  const berthedTargets = BERTHS.filter((b) => !LANDLOCKED_BERTHS.has(b.code)).filter(() => rng() < 0.62);
  for (const b of berthedTargets) {
    const pool = (byType[preferredType(b)] || []).filter((v) => !v.role && v.loa <= b.lengthM - 15 && v.draft <= b.maxDraftM
      && (b.zone !== 'inner' || (v.dwt || 0) <= 50000)); // 내항 실접안은 대갑문 한계(5만DWT) 내에서만 (갑문 통과 실적 반영)
    const v = pool[0];
    if (!v) continue;
    usedBerths.add(b.code);
    const berthedHrsAgo = rBetween(1, 26);
    const stayHrs = rBetween(10, 40);
    v.role = 'berthed';
    v.berthCode = b.code;
    v.atb = new Date(R.getTime() - berthedHrsAgo * H);           // actual alongside
    v.etd = new Date(R.getTime() + (stayHrs - berthedHrsAgo) * H); // estimated departure
    v.workProgressPct = clamp(Math.round((berthedHrsAgo / stayHrs) * 100 + rBetween(-8, 8)), 3, 99);
    v.dischargeTeu = v.type === 'container' ? rInt(300, 2400) : null;
    v.loadTeu = v.type === 'container' ? rInt(200, 1800) : null;
    v.craneCount = v.type === 'container' ? rInt(2, 5) : null;
    v.emptyRatio = v.type === 'container' ? +rBetween(0.18, 0.52).toFixed(2) : null; // deck: ~30% empty
  }

  // 2) Put a batch at anchor (waiting) — the congestion story
  const waiters = list.filter((v) => !v.role).slice(0, 9);
  waiters.forEach((v, idx) => {
    const anch = ANCHORAGES[idx % ANCHORAGES.length];
    const waitHrsAgo = rBetween(2, 30);
    v.role = 'waiting';
    v.anchorageCode = anch.code;
    v.navStatus = 1;
    v.ata = new Date(R.getTime() - waitHrsAgo * H);   // arrived at anchorage
    v.requestedBerth = pickRequestedBerth(v, usedBerths);
    v.etb = new Date(R.getTime() + rBetween(1, 20) * H); // estimated berthing
    // seat inside the anchorage circle
    const brg = rBetween(0, 360), rr = rBetween(0.05, anch.radiusM / 1852 * 0.8);
    [v.lat, v.lon] = moveAlong([anch.lat, anch.lon], brg, rr);
  });

  // 3) A few inbound / outbound moving along the channel
  const movers = list.filter((v) => !v.role).slice(0, 6);
  movers.forEach((v, idx) => {
    const inbound = idx % 2 === 0;
    v.role = inbound ? 'inbound' : 'outbound';
    v.navStatus = 0;
    v.path = v.type === 'container' && rng() < 0.5 ? CHANNEL_NEW : CHANNEL;
    v.phase = rng(); // starting progress along path
    v.speed = rBetween(7, 12);
    if (inbound) { v.requestedBerth = pickRequestedBerth(v, usedBerths); v.etb = new Date(R.getTime() + rBetween(1, 6) * H); }
    else { v.destination = pick(rng() < 0.6 ? DEST_CN : DEST_SEA); }
  });

  // 4) Remaining = scheduled (future arrivals, for the timesheet & outlook)
  list.filter((v) => !v.role).forEach((v, idx) => {
    v.role = 'scheduled';
    v.eta = new Date(R.getTime() + rBetween(3, 54) * H);
    v.requestedBerth = pickRequestedBerth(v, usedBerths);
  });
}

function preferredType(berth) {
  // map a berth to the vessel type it most likely hosts
  if (berth.types.includes('container')) return 'container';
  if (berth.types.includes('lng')) return rng() < 0.5 ? 'lng' : 'tanker';
  if (berth.types.includes('tanker')) return 'tanker';
  if (berth.types.includes('ferry')) return 'ferry';
  if (berth.types.includes('carcarrier')) return 'carcarrier';
  if (berth.types.includes('bulk')) return rng() < 0.5 ? 'bulk' : 'general';
  return 'general';
}
function pickRequestedBerth(v) {
  let cands = BERTHS.filter((b) => b.types.includes(v.type) && v.loa <= b.lengthM - 10 && v.draft <= b.maxDraftM);
  if (!cands.length) cands = BERTHS.filter((b) => b.types.includes(v.type)); // relax fit
  if (!cands.length) cands = BERTHS.filter((b) => b.types.includes('bulk') || b.types.includes('general'));
  return (cands[Math.floor(rng() * cands.length)] || BERTHS[0]).code;
}
function groupBy(arr, key) {
  return arr.reduce((m, x) => { (m[x[key]] ||= []).push(x); return m; }, {});
}

// Seat a berthed vessel on the WATER side of its berth face -------------------
// 안벽 법선(heading±90) 중 "물(해안 앵커) 방향"에 가까운 쪽으로 오프셋 → 내륙 침범 방지.
const WATER_ANCHOR = {
  inner: [37.4675, 126.6118],     // 내항 basin 중심
  new: [37.3300, 126.6300],       // 신항 안벽 남측 수역
  south: [37.4280, 126.5750],     // 남항 — 컨안벽 남측 수역(여객안벽은 북서면)
  north: [37.4700, 126.6400],     // 북항 basin 남동측(직선안벽 남면 + 유류부두 사선 남동면)
  coastal: [37.4575, 126.5975],   // 연안여객터미널 북측 basin(여객선 접안 수역)
  yeongheung: [37.2435, 126.4180],// 영흥 석탄 잔교 서면(선박이 접안하는 물쪽)
};
function angDiff(a, b) { return Math.abs(((a - b) % 360 + 540) % 360 - 180); }
function berthedPosition(berth) {
  // 내항 선석은 위성 판독으로 확정한 선석별 물쪽 오프셋을 쓴다(facilities.BERTH_WATER_OFFSET).
  // 분지 중앙 한 점으로 물쪽을 추정하면 마주보는 안벽에서 배가 부두 위에 얹힌다.
  if (BERTH_WATER_OFFSET[berth.code]) return berthedPoint(berth);
  const anchor = WATER_ANCHOR[berth.zone] || [37.40, 126.55];   // 외항 잔재용 폴백
  const toWater = bearing([berth.lat, berth.lon], anchor);
  const o1 = (berth.heading - 90 + 360) % 360, o2 = (berth.heading + 90) % 360;
  const brg = angDiff(o1, toWater) <= angDiff(o2, toWater) ? o1 : o2;
  return moveAlong([berth.lat, berth.lon], brg, 0.016); // ~30 m off quay, 물쪽
}
function pointAlongPath(path, t) {
  // total length by segments (nm), interpolate at fraction t (0..1)
  const segs = [];
  let total = 0;
  for (let i = 0; i < path.length - 1; i++) { const d = distanceNM(path[i], path[i + 1]); segs.push(d); total += d; }
  let target = clamp(t, 0, 1) * total, acc = 0;
  for (let i = 0; i < segs.length; i++) {
    if (acc + segs[i] >= target) {
      const f = segs[i] === 0 ? 0 : (target - acc) / segs[i];
      const a = path[i], b = path[i + 1];
      return { pos: [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f], brg: bearing(a, b) };
    }
    acc += segs[i];
  }
  const a = path[path.length - 2], b = path[path.length - 1];
  return { pos: [...b], brg: bearing(a, b) };
}

// ============================================================================
// PUBLIC (mock) ENDPOINTS — mirror api.js method list
// ============================================================================

export function facilities() { return envelope(BERTHS); }
export function anchorages() { return envelope(ANCHORAGES); }
export function zones() { return envelope([]); }

/** AIS live positions for every vessel, computed at time `at`. */
export function vessels(at) {
  const t = at ? new Date(at) : now();
  const R = ref();
  const elapsedH = (t - R) / 3600000;
  return fleet().map((v) => {
    const base = {
      mmsi: v.mmsi, imo: v.imoNo, vesselId: v.vesselId, shipName: v.vesselName,
      callSign: v.callSign, flagCode: v.flagCode, type: v.type,
      shipTypeCategory: v.shipTypeCategory, aisType: v.aisType,
      loa: v.loa, beam: v.beam, draught: v.draft, gt: v.gt, dwt: v.dwt,
      agentName: v.agentName, cargo: v.cargo, role: v.role,
      berthCode: v.berthCode || v.requestedBerth || null,
      rcvTime: t.toISOString(),
    };
    if (v.role === 'berthed') {
      const b = berthByCode[v.berthCode];
      const [lat, lon] = berthedPosition(b);
      return { ...base, lat, lon, sog: 0, cog: (b.heading + 180) % 360, heading: (b.heading + 180) % 360,
        navStatus: 5, status: v.workProgressPct != null && v.workProgressPct < 100 ? 'working' : 'berthed',
        destination: '인천', eta: null, workProgressPct: v.workProgressPct,
        dischargeTeu: v.dischargeTeu, loadTeu: v.loadTeu, craneCount: v.craneCount, emptyRatio: v.emptyRatio,
        atb: v.atb?.toISOString(), etd: v.etd?.toISOString() };
    }
    if (v.role === 'waiting') {
      const waitH = (t - v.ata) / 3600000;
      return { ...base, lat: v.lat, lon: v.lon, sog: +rBetween(0, 0.3).toFixed(1),
        cog: 0, heading: Math.round(rBetween(0, 359)), navStatus: 1, status: 'waiting',
        destination: '인천', anchorageCode: v.anchorageCode, ata: v.ata.toISOString(),
        waitingHours: +waitH.toFixed(1), requestedBerth: v.requestedBerth, etb: v.etb?.toISOString() };
    }
    if (v.role === 'inbound' || v.role === 'outbound') {
      const speed = v.speed;
      const traveled = (elapsedH * speed) / (pathLenNM(v.path)); // fraction/hr
      const p = (((v.phase + traveled) % 1) + 1) % 1;   // progress 0→1 over time
      // inbound follows the path start→end (바다→항내); outbound reverses it (항내→바다)
      const { pos, brg } = pointAlongPath(v.path, v.role === 'inbound' ? p : 1 - p);
      return { ...base, lat: pos[0], lon: pos[1], sog: +speed.toFixed(1),
        cog: Math.round(v.role === 'inbound' ? brg : (brg + 180) % 360),
        heading: Math.round(v.role === 'inbound' ? brg : (brg + 180) % 360),
        navStatus: 0, status: v.role, destination: v.destination || '인천',
        requestedBerth: v.requestedBerth, etb: v.etb?.toISOString() };
    }
    return null; // scheduled vessels are not yet on the water
  }).filter(Boolean);
}

function pathLenNM(path) { let s = 0; for (let i = 0; i < path.length - 1; i++) s += distanceNM(path[i], path[i + 1]); return s; }

/** Confirmed berth occupancy — CURRENT OCCUPANTS only (actual). The rest are
 *  scheduled by the planner from the unassigned queue (see unassignedQueue). */
export function berthPlan() {
  const items = fleet().filter((x) => x.role === 'berthed')
    .map((v) => assignmentFrom(v, v.berthCode, v.atb, v.etd, '접안', 'actual'));
  return envelope(items);
}

/** Vessels needing a berth assignment (drag source for the scheduler). */
export function unassignedQueue(at) {
  const t = at ? new Date(at) : now();
  const rows = fleet().filter((v) => v.role === 'waiting' || v.role === 'inbound' || v.role === 'scheduled')
    .map((v) => {
      const qty = v.cargoQty;
      const etaSrc = v.role === 'waiting' ? v.ata : (v.eta || v.etb || t);
      return {
        mmsi: v.mmsi, vesselId: v.vesselId, vesselName: v.vesselName, callSign: v.callSign,
        type: v.type, shipTypeCategory: v.shipTypeCategory, flagCode: v.flagCode,
        loa: v.loa, beam: v.beam, draft: v.draft, gt: v.gt, dwt: v.dwt, agentName: v.agentName,
        cargo: v.cargo, cargoQty: qty, opsHours: v.opsHours,
        role: v.role, requestedBerth: v.requestedBerth,
        eta: etaSrc.toISOString ? etaSrc.toISOString() : new Date(etaSrc).toISOString(),
        etb: v.etb ? v.etb.toISOString() : null,
        waitingHours: v.role === 'waiting' ? +((t - v.ata) / 3600000).toFixed(1) : 0,
        priority: v.role === 'waiting' ? 1 : v.role === 'inbound' ? 2 : 3,
      };
    });
  rows.sort((a, b) => a.priority - b.priority || (b.waitingHours - a.waitingHours) || (new Date(a.eta) - new Date(b.eta)));
  return envelope(rows);
}

function durationFor(type) { return { container: 16, bulk: 30, tanker: 22, lng: 20, ferry: 8, carcarrier: 12, general: 24 }[type] || 20; }
function cargoQtyFor(v) {
  if (v.type === 'container') return (v.dischargeTeu || 0) + (v.loadTeu || 0) || rInt(300, 2200);
  return Math.round((v.dwt || v.gt * 1.3) * rBetween(0.4, 0.85)); // tonnes
}
function opsHoursFor(v, qty) {
  if (v.type === 'ferry') return 4;
  if (v.type === 'container') { const cranes = v.craneCount || 2; return Math.max(4, Math.round(qty / (cranes * 25) + 3)); }
  const rate = { bulk: 800, tanker: 1100, lng: 3000, general: 450, carcarrier: 700 }[v.type] || 600;
  return Math.max(3, Math.round(qty / rate + 3));
}
function assignmentFrom(v, berthCode, start, end, status, kind) {
  const qty = v.cargoQty;
  return {
    assignId: `A-${v.vesselId}-${berthCode}`,
    berthCode, berthName: berthByCode[berthCode]?.name || berthCode,
    wharfCode: berthByCode[berthCode]?.wharf, terminal: berthByCode[berthCode]?.terminal,
    vesselId: v.vesselId, mmsi: v.mmsi, vesselName: v.vesselName, shipTypeCategory: v.shipTypeCategory, type: v.type,
    loa: v.loa, beam: v.beam, draft: v.draft, gt: v.gt, dwt: v.dwt, flagCode: v.flagCode, agentName: v.agentName,
    cargo: v.cargo, cargoQty: qty, opsHours: opsHoursFor(v, qty),
    berthingDateTime: start.toISOString(), unberthingDateTime: end.toISOString(),
    berthingSide: v.berthingSide, status, kind,
    workProgressPct: v.workProgressPct ?? null,
    dischargeTeu: v.dischargeTeu ?? null, loadTeu: v.loadTeu ?? null,
  };
}

/** Anchorage waiting list (Ulsan 대기순서 pattern), ranked by arrival. */
export function waitingList(at) {
  const t = at ? new Date(at) : now();
  const rows = fleet().filter((v) => v.role === 'waiting').map((v) => ({
    vesselId: v.vesselId, mmsi: v.mmsi, vesselName: v.vesselName, callSign: v.callSign,
    shipTypeCategory: v.shipTypeCategory, type: v.type, gt: v.gt, loa: v.loa, draft: v.draft,
    anchorageCode: v.anchorageCode, lat: v.lat, lon: v.lon, navStatus: 1,
    arrivalDateTime: v.ata.toISOString(), waitingHours: +((t - v.ata) / 3600000).toFixed(1),
    requestedBerthCode: v.requestedBerth, requestedBerthName: berthByCode[v.requestedBerth]?.name,
    etb: v.etb?.toISOString(),
    tideGated: v.draft > 11 && (berthByCode[v.requestedBerth]?.maxDraftM || 20) - v.draft < 1.5,
  }));
  rows.sort((a, b) => new Date(a.arrivalDateTime) - new Date(b.arrivalDateTime));
  rows.forEach((r, i) => { r.rank = i + 1; });
  // group by anchorage for column display
  const byAnch = groupBy(rows, 'anchorageCode');
  return envelope({ rows, byAnchorage: byAnch });
}

/** Berth-conference (선석회의) applications list — digitalized. */
export function berthMeeting() {
  const R = ref(); const H = 3600000;
  const f = fleet().filter((v) => v.role === 'waiting' || v.role === 'inbound' || v.role === 'scheduled').slice(0, 12);
  const rows = f.map((v, i) => ({
    seq: i + 1, applicant: v.agentName, vesselName: v.vesselName, callSign: v.callSign,
    wharf: berthByCode[v.requestedBerth]?.wharf, berthCode: v.requestedBerth,
    berthName: berthByCode[v.requestedBerth]?.name, shipTypeCategory: v.shipTypeCategory,
    purpose: v.type === 'container' ? '양적하' : v.type === 'tanker' ? '양하' : '적하',
    berthingPlan: new Date((v.etb || v.eta || R).getTime()).toISOString(),
    unberthingPlan: new Date((v.etb || v.eta || R).getTime() + durationFor(v.type) * H).toISOString(),
    assigned: rng() < 0.6, appliedAt: new Date(R.getTime() - rBetween(2, 40) * H).toISOString(),
    lockGate: berthByCode[v.requestedBerth]?.zone === 'inner',
  }));
  return envelope(rows);
}

/** KPI headline set for the dashboard. */
export function kpis(at) {
  const vs = vessels(at);
  const berthed = vs.filter((v) => v.status === 'berthed' || v.status === 'working').length;
  const waiting = vs.filter((v) => v.status === 'waiting').length;
  const moving = vs.filter((v) => v.status === 'inbound' || v.status === 'outbound').length;
  const totalBerths = BERTHS.length;
  const occupancy = Math.round((berthed / totalBerths) * 100);
  const avgWait = +(fleet().filter((v) => v.role === 'waiting')
    .reduce((s, v) => s + (now() - v.ata) / 3600000, 0) / Math.max(waiting, 1)).toFixed(1);
  return {
    demurrageRate: 1.3,          // 체선율 % (baseline ~1%대)
    demurrageDelta: -0.2,
    avgWaitingHours: avgWait,     // 평균 정박지 대기시간
    etbAccuracy: 88,             // 접안 예측 정확도 %
    etbAccuracyDelta: +3,
    berthedCount: berthed, waitingCount: waiting, movingCount: moving,
    occupancy, occupancyDelta: +2,
    arrivalsToday: 14, departuresToday: 12,
    teuToday: 9840, teuEmptyPct: 29.4,   // deck: 30% empty boxes
    baseDateTime: (at ? new Date(at) : now()).toISOString(),
  };
}

/** Congestion (체선) — Ulsan 체선정보 schema + monthly trend. */
export function congestion(period) {
  // monthly demurrage-rate trend (seeded, ~1% with a 2021-style spike)
  const months = [];
  const base = [1.1, 0.9, 1.0, 1.2, 2.11, 1.4, 1.0, 0.8, 1.1, 1.3, 1.2, 1.5, 1.3, 1.1, 0.9, 1.0, 1.2, 1.3];
  const startYm = 202502;
  for (let i = 0; i < 12; i++) {
    const ym = 202508 + i; const y = 2025 + Math.floor((7 + i) / 12); const m = ((7 + i) % 12) + 1;
    months.push({ periodYm: `${y}${String(m).padStart(2, '0')}`, demurrageRate: base[(i + 6) % base.length], avgWaitingHours: +(6 + rng() * 6).toFixed(1) });
  }
  // by ship-type category (current)
  const byType = ['컨테이너', '벌크선', '탱커', '일반화물', 'LNG선'].map((c) => ({
    shipTypeCategory: c,
    waitingVesselCount: fleet().filter((v) => v.role === 'waiting' && v.shipTypeCategory === c).length,
    avgWaitingHours: +(4 + rng() * 8).toFixed(1),
    demurrageRate: +(0.5 + rng() * 1.6).toFixed(2),
  }));
  // Ulsan-schema live congestion items (per berth with a waiter)
  const items = fleet().filter((v) => v.role === 'waiting').map((v) => ({
    berthCode: v.requestedBerth, berthName: berthByCode[v.requestedBerth]?.name,
    shipTypeCategory: v.shipTypeCategory,
    waitingVesselCount: 1, waitingHours: +((now() - v.ata) / 3600000).toFixed(1),
    berthingHours: durationFor(v.type), baseDateTime: now().toISOString(),
  }));
  return envelope({ months, byType, items });
}

/** 내항 갑문 (lock gate) passage slots tied to high tide. */
export function lockGate(at) {
  const t = at ? new Date(at) : now();
  const tide = tideSeries(t);
  const highs = tide.extremes.filter((e) => e.hlCode === 'H');
  // passage slots: window ±3h around each high tide
  const slots = highs.map((h, i) => {
    const ht = new Date(h.tphTime);
    return {
      slotId: `LG-${i}`, openAt: new Date(ht.getTime() - 3 * 3600000).toISOString(),
      closeAt: new Date(ht.getTime() + 3 * 3600000).toISOString(),
      highTideAt: h.tphTime, highTideCm: h.tphLevelCm,
      inCount: rInt(3, 8), outCount: rInt(2, 7),
      status: t >= new Date(ht.getTime() - 3 * 3600000) && t <= new Date(ht.getTime() + 3 * 3600000) ? 'open' : 'scheduled',
    };
  });
  const passages = fleet().filter((v) => berthByCode[v.berthCode || v.requestedBerth]?.zone === 'inner').slice(0, 6).map((v, i) => ({
    seq: i + 1, vesselName: v.vesselName, callSign: v.callSign, direction: rng() < 0.5 ? '입거' : '출거',
    chamber: v.gt > 20000 ? '대갑문' : '소갑문',
    scheduledAt: new Date(t.getTime() + rBetween(-2, 6) * 3600000).toISOString(),
    berthName: berthByCode[v.berthCode || v.requestedBerth]?.name,
  }));
  return envelope({ slots, passages });
}

/** KHOA-style tide series + high/low extremes for the day. */
export function tide(at) { return envelope(tideSeries(at ? new Date(at) : now())); }
function tideSeries(t) {
  // semi-diurnal, principal lunar M2 period ≈ 12.42 h, Incheon range up to ~9m.
  const dayStart = new Date(t); dayStart.setHours(0, 0, 0, 0);
  const meanCm = 470, ampCm = 430;                 // datum DL; ~0–940 cm
  const periodH = 12.42, phase = 2.3;
  const level = (hoursFromStart) => meanCm + ampCm * Math.cos(((hoursFromStart - phase) / periodH) * 2 * Math.PI);
  const series = [];
  for (let m = 0; m <= 24 * 60; m += 20) {
    const h = m / 60;
    series.push({ recordTime: new Date(dayStart.getTime() + m * 60000).toISOString(), tideLevelCm: Math.round(level(h)) });
  }
  // extremes: sample derivative sign changes
  const extremes = [];
  for (let h = 0.2; h < 24; h += 0.1) {
    const a = level(h - 0.1), b = level(h), c = level(h + 0.1);
    if (b >= a && b >= c && (extremes.length === 0 || h - lastH(extremes) > 3)) extremes.push({ tphTime: iso(dayStart, h), tphLevelCm: Math.round(b), hlCode: 'H' });
    if (b <= a && b <= c && (extremes.length === 0 || h - lastH(extremes) > 3)) extremes.push({ tphTime: iso(dayStart, h), tphLevelCm: Math.round(b), hlCode: 'L' });
  }
  const nowLevel = Math.round(level((t - dayStart) / 3600000));
  return { station: TIDE_STATION, series, extremes, nowLevelCm: nowLevel, nowTime: t.toISOString() };
}
function lastH(ex) { const d = new Date(ex[ex.length - 1].tphTime); return d.getHours() + d.getMinutes() / 60; }
function iso(dayStart, h) { return new Date(dayStart.getTime() + h * 3600000).toISOString(); }

/** KMA-style marine weather. */
export function weather(at) {
  const t = at ? new Date(at) : now();
  const hr = t.getHours();
  return envelope({
    baseDateTime: t.toISOString(),
    windDirDeg: 270 + Math.round(30 * Math.sin(hr / 4)),
    windSpeedMs: +(4 + 3 * Math.abs(Math.sin(hr / 5))).toFixed(1),
    gustMs: +(8 + 3 * Math.abs(Math.sin(hr / 5))).toFixed(1),
    waveHeightM: +(0.6 + 0.5 * Math.abs(Math.sin(hr / 6))).toFixed(1),
    wavePeriodS: 5 + rInt(0, 3),
    visibilityKm: hr >= 3 && hr <= 8 ? +rBetween(0.8, 3).toFixed(1) : +rBetween(6, 12).toFixed(1), // 새벽 안개
    seaTempC: 21.4, airTempC: 24.8, humidityPct: 68,
    skyCode: 3, ptyCode: 0,
    tempC: 24.8,
  });
}

/** International car-ferry + coastal ferry schedule. */
export function ferrySchedule(at) {
  const R = ref(); const H = 3600000;
  const intl = [
    ['NEW GOLDEN BRIDGE VII', 'CNWEI 웨이하이', 'IPT-1'],
    ['HARMONY YANTAI', 'CNYIK 옌타이', 'IPT-2'],
    ['ORIENTAL PEARL VIII', 'CNTAO 칭다오', 'IPT-1'],
    ['NEW GOLDEN BRIDGE V', 'CNWEI 웨이하이', 'IPT-2'],
  ].map((r, i) => ({
    vesselName: r[0], route: r[1], berthCode: r[2], berthName: berthByCode[r[2]]?.name,
    kind: '국제카페리',
    scheduledArr: new Date(R.getTime() + (i * 6 - 3) * H).toISOString(),
    scheduledDep: new Date(R.getTime() + (i * 6 + 5) * H).toISOString(),
    onTime: rng() < 0.8, delayMin: rng() < 0.8 ? 0 : rInt(20, 90),
  }));
  const coastal = [
    ['코리아나호', '백령도', 'YA-1'], ['하모니플라워', '연평도', 'YA-1'], ['웨스트그린', '덕적도', 'YA-1'],
  ].map((r, i) => ({
    vesselName: r[0], route: r[1], berthCode: r[2], kind: '연안여객',
    scheduledDep: new Date(R.getTime() + (i * 3 + 1) * H).toISOString(), onTime: true, delayMin: 0,
  }));
  return envelope({ intl, coastal });
}

/** Derived operational alerts (스파이크 예방 · 갑문 · 기상 · 충돌). */
export function alerts(at) {
  const t = at ? new Date(at) : now();
  const w = weather(at).data;
  const wl = waitingList(at).data.rows;
  const list = [];
  // 대기 스파이크(체선율) — v4 내항 전용 전환 전에는 zone==='north' 를 봤는데, 외항 선석이
  // 사라져 영원히 발화하지 않았다. 체선 선제 조율은 이 앱의 핵심 가치라 내항 기준으로 복구.
  const waiters = wl.filter((r) => berthByCode[r.requestedBerthCode]?.zone === 'inner').length;
  if (waiters >= 3) list.push({ id: 'spike', level: 'danger', icon: 'warning',
    title: '내항 대기 스파이크 주의', desc: `내항 접안대기 ${waiters}척 · 2021년 체선율 2.11% 재현 방지 — 갑문 통과순서·접안순서 선제 조율 권고`, time: t.toISOString() });
  // 저시정
  if (w.visibilityKm < 1.5) list.push({ id: 'vis', level: 'warn', icon: 'fog',
    title: '저시정(해무) 경보', desc: `시정 ${w.visibilityKm}km — 도선·접안 지연 가능. 갑문 통과 슬롯 재조정 검토`, time: t.toISOString() });
  // 조석 게이트
  const tideGated = wl.filter((r) => r.tideGated).length;
  if (tideGated) list.push({ id: 'tide', level: 'info', icon: 'waves',
    title: '조석 대기 선박', desc: `흘수 초과 ${tideGated}척 — 고조 접안창(tide window) 배정 필요`, time: t.toISOString() });
  // 갑문 조율
  list.push({ id: 'lock', level: 'info', icon: 'gate',
    title: '내항 갑문 통과순서 조율', desc: '다음 고조창 입거 대기 — 선석회의 순서 확정 요망', time: t.toISOString() });
  return envelope(list);
}

/** Additional info: bunker prices + freight indices (부가정보). */
export function extras() {
  return envelope({
    bunker: [
      { name: 'VLSFO', port: '인천', price: 612, unit: 'USD/t', delta: +4 },
      { name: 'MGO', port: '인천', price: 795, unit: 'USD/t', delta: -3 },
      { name: 'WTI', price: 78.4, unit: 'USD/bbl', delta: +0.6 },
      { name: 'Brent', price: 82.1, unit: 'USD/bbl', delta: +0.4 },
      { name: 'Dubai', price: 80.9, unit: 'USD/bbl', delta: +0.5 },
    ],
    freight: [
      { name: 'SCFI', value: 1998, delta: -22, note: '상하이 컨테이너 운임' },
      { name: 'CCFI', value: 1354, delta: -11, note: '중국 컨테이너 운임' },
      { name: 'BDI', value: 1720, delta: +35, note: '발틱 건화물 운임' },
    ],
  });
}

// standard data.go.kr-style envelope so the fetch layer is already shaped ------
function envelope(data) {
  return { resultCode: '00', resultMsg: 'NORMAL SERVICE', totalCount: Array.isArray(data) ? data.length : undefined, data };
}
