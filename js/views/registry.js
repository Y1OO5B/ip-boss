// ============================================================================
// IP-BOSS · View registry — maps a view id to its panel module
// ============================================================================

import * as dashboard from './dashboard.js';
import * as berthRequest from './berthRequest.js';
import * as approvals from './approvals.js';
import * as lockGate from './lockGate.js';
import * as berthPlan from './berthPlan.js';
import * as anchorage from './anchorage.js';
import * as meeting from './meeting.js';
import * as congestion from './congestion.js';
import * as specs from './specs.js';
import * as environment from './environment.js';
import * as vessel from './vesselDetail.js';

export const VIEWS = {
  dashboard, berthRequest, approvals, lockGate, berthPlan, anchorage, meeting, congestion, specs, environment, vessel,
};

// Left-rail order (vessel is contextual, not in the rail)
// v2: 신청 중심 — 선석신청·선석회의를 상단에 배치.
// v3: 신청 → 결재 → 갑문배정 이 실제 업무 순서다. 레일도 그 순서로 읽히게 둔다.
export const RAIL = [
  { id: 'berthRequest', label: '선석신청', icon: 'calendar' },
  { id: 'approvals', label: '결재함', icon: 'check' },
  { id: 'lockGate', label: '갑문배정', icon: 'gate' },
  { id: 'meeting', label: '선석회의', icon: 'users' },
  { id: 'berthPlan', label: '배정현황', icon: 'calendar' },
  { id: 'dashboard', label: '상황판', icon: 'dashboard' },
  { id: 'anchorage', label: '정박대기', icon: 'anchor' },
  { id: 'congestion', label: '체선분석', icon: 'gauge' },
  { id: 'specs', label: '제원', icon: 'ruler' },
  { id: 'environment', label: '조석·기상', icon: 'waves' },
];

// Top-nav order (v2: 신청·회의 우선)
export const TOPNAV = [
  { id: 'berthRequest', label: '선석신청' },
  { id: 'meeting', label: '선석회의' },
  { id: 'berthPlan', label: '배정현황' },
  { id: 'congestion', label: '체선정보' },
  { id: 'specs', label: '시설제원' },
];
