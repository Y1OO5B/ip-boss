// ============================================================================
// IP-BOSS · App configuration & constants
// ============================================================================

export const CONFIG = {
  // Incheon Port overview center (WGS84) & zoom.
  // 첫 로드/홈(⌂)은 내항이지만, 인천항 전 항역(신항·남항·북항·연안·영흥)까지 볼 수 있다.
  center: [37.46674, 126.61157],
  zoom: 14.5,             // 축소 버튼(zoomOut 1단계) 만큼 넓게 — 내항 전체가 한눈에 들어온다
  zoomSnap: 0.5,
  minZoom: 10,            // 전 항역 조망(영흥~북항)이 가능하도록
  maxZoom: 18,
  // 인천항 전 항역 커버(SW/NE): 영흥(37.24,126.43)·신항(37.34)·북항(37.50)·팔미도 포함.
  // maxBoundsViscosity 를 낮춰(부드러운 경계) 경계 밖으로 살짝 나가도 튕기지 않는다.
  bounds: [[37.15, 126.25], [37.65, 126.95]],

  refreshMs: 5000,        // 지도 선박 갱신 — 시연에서 '움직이는' 느낌을 위해 5초 유지
  panelRefreshMs: 60000,  // 패널(간트·KPI) 갱신 — 원천이 시간당 수집이라 12초는 과도했다
  // ⚠ 폴링은 Supabase Edge 호출을 직접 소비한다(무료 50만/월).
  //   탭 1개가 5초+12초일 때 상황판 기준 46,080회/일 → 약 11일이면 월 한도가 끝난다.
  //   그래서 (a) 패널 주기를 60초로 늘리고 (b) 탭이 보이지 않으면 폴링을 멈춘다(main.js).
  vesselAnimMs: 5000,     // marker interpolation step

  // Base layers — all key-free for the prototype; swap to VWorld/Kakao later.
  tiles: {
    nautical: {
      // OpenStreetMap standard as the street/base reference
      url: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
      attribution: '© OpenStreetMap',
      maxZoom: 19,
    },
    satellite: {
      url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
      attribution: 'Esri · Maxar · Earthstar Geographics',
      maxZoom: 19,
    },
    dark: {
      url: 'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png',
      attribution: '© OpenStreetMap · © CARTO',
      maxZoom: 20,
    },
    // Optional labels overlay for satellite mode.
    labels: {
      url: 'https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}',
      attribution: 'Esri',
      maxZoom: 19,
    },
  },

  // Vessel-type registry (color + Korean label + marker scale)
  vesselTypes: {
    container:  { ko: '컨테이너', color: 'var(--v-container)', hex: '#0072bc' },
    bulk:       { ko: '벌크선',   color: 'var(--v-bulk)',      hex: '#b5762a' },
    tanker:     { ko: '탱커',     color: 'var(--v-tanker)',    hex: '#c53b3a' },
    lng:        { ko: 'LNG선',    color: 'var(--v-lng)',       hex: '#12b3a0' },
    ferry:      { ko: '카페리',   color: 'var(--v-ferry)',     hex: '#8b6be0' },
    carcarrier: { ko: '자동차선', color: 'var(--v-carcarrier)',hex: '#5a6b7b' },
    general:    { ko: '일반화물', color: 'var(--v-general)',   hex: '#6b7b8c' },
  },

  // Vessel operational status registry
  vesselStatus: {
    berthed:   { ko: '접안', badge: 'ok' },
    working:   { ko: '하역중', badge: 'ok' },
    waiting:   { ko: '대기', badge: 'warn' },
    anchored:  { ko: '정박', badge: 'warn' },
    inbound:   { ko: '입항중', badge: 'info' },
    outbound:  { ko: '출항중', badge: 'info' },
    shifting:  { ko: '이동중', badge: 'neutral' },
  },

  // Korean national grid EPSG codes (for live Port-MIS/VWorld coordinate ingest)
  crs: {
    wgs84: 'EPSG:4326',          // AIS, GPS, Leaflet
    webMercator: 'EPSG:3857',    // tile rendering
    utmk: 'EPSG:5179',           // Korea 2000 / Unified (VWorld, national basemap)
    korea2000Central: 'EPSG:5186',
    besselCentral: 'EPSG:5174',  // legacy cadastral
  },
};

export const ZONE_COLORS = {
  inner:   '#8b6be0',  // 내항
  south:   '#0072bc',  // 남항
  new:     '#00a8c8',  // 신항
  north:   '#b5762a',  // 북항
  coastal: '#12b3a0',  // 연안항
  yeongheung: '#5a6b7b', // 영흥항 (석탄)
};
