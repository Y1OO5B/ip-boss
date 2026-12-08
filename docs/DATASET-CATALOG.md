# IP-BOSS · 데이터셋 카탈로그 (WS-5 부록 B 확정본)

> **P6 산출물 · 문서 확정 (코드 변경 없음)**
> 근거: 설계서 v2(이 저장소에는 없음) §WS-5 · 부록 B / 실코드 seam = [js/services/api.js](../js/services/api.js)
> 상태: 데이터셋 목록·필드·접근방식·조인키 확정. 실제 수집 구현은 배포 단계(별도)에서.

---

## 0. 이 문서의 역할

실무자가 **이 문서만 보고** data.go.kr에서 어떤 데이터셋을 어떤 순서로 붙일지 결정하고,
어댑터가 XML을 앱 내부 정규화 스키마로 변환하는 매핑을 시작할 수 있게 하는 것.

**핵심 원칙 (설계 유지):**
- 전 소스 **data.go.kr 무료 · XML · serviceKey(≈1만 콜/일)**.
- `serviceKey`는 **절대 프론트 금지** → 수집 cron(GitHub Actions Secret)에만. 상세는 [DEPLOY-ROADMAP.md](DEPLOY-ROADMAP.md) §보안.
- **mock↔live seam 불변**: 어댑터는 [api.js](../js/services/api.js)의 메서드 계약(`facilities/vessels/berthPlan/lockGate/tide/...`)이 반환하는 정규화 객체만 만들면 됨. 프론트는 무변경.

---

## 1. 정규화 스키마 (어댑터 출력 = 백엔드 계약)

모든 소스 어댑터는 원본 XML을 아래 **공용 정규화 객체**로 변환한다.
필드명은 실제 소비처([berthRules.js](../js/services/berthRules.js), [berthPlan.js](../js/views/berthPlan.js), [vesselDetail.js](../js/views/vesselDetail.js))와 1:1 일치.

### 1-1. Vessel / Assignment (선박·배정 로스터)

| 필드 | 타입 | 의미 | 원본 예 |
|---|---|---|---|
| `berthCode` | string | 선석 코드(내항 `2-3` 형식 / 외항 facCode 파생) | 선석이용정보 `facCode` |
| `berthName` | string | 선석 표시명 | 파생 |
| `terminal` | string | 터미널·부두 | 파생 |
| `vesselName` | string | 선박명 | `shipNm` |
| `callSign` | string | 호출부호 = **주 조인키** | `keyCallLetter` |
| `mmsi` | string | MMSI(라이브 AIS 조인·결정적 시드) | AIS |
| `loa` | number | 전장(m) | `loa` |
| `beam` | number | 폭(m) | `beam` |
| `draft` | number | 흘수(m) | `draft` |
| `gt` | number | 총톤수 | `gt` |
| `teu` | number | 컨테이너 물량 | 컨테이너정보 |
| `type` | string | 선종(bulk/container/car/...) | `shipTypeCategory` 매핑 |
| `etb` / `atb` | ISO8601 | 접안 예정/실제 | 입출항 `etaDt`/`ataDt` |
| `etd` | ISO8601 | 출항 예정 | 입출항 |
| `berthingDateTime` / `unberthingDateTime` | ISO8601 | 배정 창(스케줄러 막대) | 파생 |
| `assignId` | string | 배정 식별자(write 계약) | 생성 |

### 1-2. 파생·제약 객체

- **LockGate**(`lockGate`): `{ slots:[{open,close,chamber:'large'|'small'}], tide }` — 내항 갑문 통과 슬롯 + 대/소 챔버(대≈5만·소≈1만 DWT).
- **Tide**(`tide`): `{ extremes:[{t, level, type:'high'|'low'}] }` — 심흘수선 고조창 판정 원천(검증창 ≥+72h 필요, 구현현황 검토 리포트(이 저장소에는 없음) 버그 #4 참조).
- **Congestion/KPI**(`congestion`,`kpis`): 실적·체선 집계.

---

## 2. 데이터셋 카탈로그

### 2-1. 지금 시딩 (현실적 수치 · 정적 실적)

| 용도 | 데이터셋(ID) | 제공 | 입도 | 정규화 대상 | 비고 |
|---|---|---|---|---|---|
| 시딩·총량 | 인천항 물동량 처리실적 (`15003817`) | ICPA | 터미널·월 | Congestion/KPI | 컨/건화물/액화물 TEU·톤 |
| 시딩·부두배분 | 항만운영 통계정보 (`15091225`) | ICPA | **부두·선종별** 월 | Congestion(berthCode·type) | 개별 부두 배분에 최적 |
| **선석·선박 로스터** | **선석이용정보 (`15004060`)** | ICPA | 선박·선석 | Vessel/Assignment | **유일 `facCode`(선석코드)** + LOA/폭/흘수 |
| 컨테이너 스케줄 | 인천항 컨테이너 정보 (`15003936`) | ICPA | 스케줄 | Vessel.teu | TEU 시딩 |

### 2-2. 나중 라이브 배정 (실시간 시각·제약)

| 용도 | 데이터셋(ID) | 제공 | 입도 | 정규화 대상 | 비고 |
|---|---|---|---|---|---|
| 라이브 시각 | **선박 입출항 (`15003915`)** | ICPA | 실시간 | Vessel.etb/atb/etd | ETB/ATB/ETD + 선석 + 항차 |
| 내항 제약 | 갑문 정보 (`15003939`) | ICPA | 실시간/시간표 | LockGate/Tide | 조위·통과 슬롯 |

### 2-3. 교차검증·권위 (참조)

| 용도 | 데이터셋 | 제공 | 비고 |
|---|---|---|---|
| 벤치마크 | KOSIS `DT_MLTM_1298` · NLIC 항만별 물동량 | MOF | 총량 교차검증 |
| **권위 배정계획** | **Port-MIS** (new.portmis.go.kr) | MOF | 로그인·기관계정 — **오픈API 없음**, IPA 자격 공식 협약 필요 |

---

## 3. 조인 전략

**주 조인키: `callSign`(keyCallLetter) + 입항일자/항차.**

```
선석이용정보(15004060)  ──facCode──►  BERTHS[i].code (내항 2-3 / 외항 파생)
        │ keyCallLetter
        ▼
선박 입출항(15003915)  ──keyCallLetter+항차──►  etb/atb/etd 부착
        │ mmsi (라이브만)
        ▼
AIS 실시간 위치  ──mmsi──►  vessels(at) 지도 마커
갑문정보(15003939) ──시간──►  lockGate.slots (내항 배정 제약)
```

- **결정적 파생**: mock에서 `mmsi`를 시드로 cargoQty/opsHours/berthingSide를 1회 산출·고정(구현현황 검토 리포트(이 저장소에는 없음) 버그 #3와 동일 원칙) → live 전환 시 동일 시드 규약 유지.

---

## 4. 어댑터 계획 (구현은 배포 단계)

`api.js` 뒤에 소스별 어댑터 스텁. **네이밍 확정:**

| 어댑터 | 소스 | 출력 seam 메서드 |
|---|---|---|
| `icpaThroughput` | 15003817 | `congestion`, `kpis` |
| `icpaBerthUsage` | 15091225 / 15004060 | `berthPlan`, `facilities`(선석 로스터) |
| `icpaVesselMovements` | 15003915 | `vessels`, `unassignedQueue` |
| `icpaGate` | 15003939 | `lockGate`, `tide` |

각 어댑터: **XML 파싱 → §1 정규화 스키마 매핑 → api.js live 분기가 반환.**
`API.MODE='live'` + `window.IPBOSS_API_BASE` 설정만으로 프론트 무변경 전환([api.js:20](../js/services/api.js)).

---

## 5. 수용 기준 체크 (WS-5)

- [x] 데이터셋 목록 확정 (§2, ID·제공·입도)
- [x] 필드 스키마 확정 (§1, 실코드 소비처와 1:1)
- [x] 접근방식 확정 (§2 data.go.kr 무료 XML + §3 조인키)
- [x] 어댑터 네이밍·seam 매핑 확정 (§4)
- [x] 코드 변경 없음 (문서 단계)

> 배포 스택·비용·비밀키 정책 → [DEPLOY-ROADMAP.md](DEPLOY-ROADMAP.md)
