<div align="center">

# ⚓ IP-BOSS — 인천항 선석운영지원시스템

**선석 사용 신청부터 갑문 통과 승낙까지 종이와 이메일로 진행하던 절차를 지도 기반 결재 workflow로 옮긴 제안용 prototype**

![JavaScript](https://img.shields.io/badge/JavaScript-ES_Modules-F7DF1E?logo=javascript&logoColor=black)
![Leaflet](https://img.shields.io/badge/Leaflet-199900?logo=leaflet&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-Deno-3178C6?logo=typescript&logoColor=white)
![Supabase](https://img.shields.io/badge/Supabase-PostgreSQL-3FCF8E?logo=supabase&logoColor=white)
![Python](https://img.shields.io/badge/Python-3776AB?logo=python&logoColor=white)
![GitHub Actions](https://img.shields.io/badge/GitHub_Actions-2088FF?logo=githubactions&logoColor=white)
![Cloudflare](https://img.shields.io/badge/Cloudflare-F38020?logo=cloudflare&logoColor=white)

<a href="https://1st-side2026-project.inused2022.workers.dev/"><img src="assets/demo-screen.jpg" alt="IP-BOSS 배포 화면" width="720"></a>

<sub>▲ 사진을 누르면 배포 사이트로 이동합니다.</sub>

</div>

<!-- TODO: 화면 캡처(신청서 작성, 결재함, 갑문 배정 timeline) -->

## 요약

- **기능**
    - 선사와 하역사가 「항만공사법 시행규칙」 별지 제6호서식의 선석 사용 신청서를 웹으로 작성하고 공문과 선박국적증서를 첨부해 제출합니다.
    - 항만공사 중간관리자가 서류를 검토하고, 갑문 통과창 후보 중 하나를 선택해 배정을 요청합니다.
    - 최종관리자가 승낙하면 최종관리자를 제외한 모든 계정에 웹 알림이 전송됩니다.
    - 갑문 통과창은 공공 API로 매시 수집한 실측 만조 시각의 앞뒤 3시간으로 산정합니다.
    - 결재 결과와 선박, 선석, 갑문 정보를 지도와 timeline으로 함께 표시합니다.
    - 제안과 시연을 위해 만든 prototype입니다.
- **담당 업무**
    - 인천항만공사 프로젝트형 인턴 과제로 진행한 4인 팀 프로젝트이며, 팀원은 제안과 기획을 담당했습니다.
    - 시스템은 제가 설계를 주도했고, 구현은 Artificial Intelligence(AI) 페어 개발(Claude Code)로 진행했습니다.
        - 문제 정의, 요구사항과 결재 흐름 설계, 실제 신청 서류와 공공 API 확보, 인프라 구축과 운영, 검증 지시와 판단을 담당했습니다.
        - 코드 commit에는 AI 공동 작성자(Co-Authored-By)를 표시했습니다.
    - 프로젝트 기간은 2026.03 – 2026.08이고, 구현은 2026.07.29 – 08.28에 집중했습니다.
    - 이 저장소는 비공개 원본 저장소를 공개용으로 정리한 사본입니다.
        - 개발 이력과 실제 신청 서류의 판독 기록은 원본 저장소에만 있습니다.
- **주요 판단**
    - 2025년 인천항 컨테이너 물동량이 −3.2%로 5대 항만 중 유일하게 감소한 상황에서, 항만이 통제할 수 있는 서비스 예측 가능성에 집중했습니다.
    - 문제를 정보 통합에서 절차 디지털화로 재정의해, v1 지도 dashboard를 결재가 진행되는 업무 시스템으로 확장했습니다.
    - 서류 한 줄이 누락되었다는 이유로 신청이 종료되지 않도록 결재를 승인, 보완 요구, 반려의 세 가지로 설계했습니다.
    - server 함수 안의 검사가 유일한 방어선이라고 판단해 상태 전이, 결재선 분리, 선석 중복을 server에서 검사했습니다.
    - 갑문 등급을 총톤수로 추정한 경우 그 사실을 「GT추정」으로 화면과 database(DB)에 기록했습니다.
    - 화면의 값을 실데이터, 대체 표시, 미연동으로 구분해 문서화했습니다.
- **주요 수치**
    - 대상: 인천 내항 47선석 (제1 ~ 8부두)
    - 공공 API 5종 매시 수집
    - 실제 신청 서류 5건 판독, 사용목적 15종과 면제사유 10종 반영
    - 결재 상태 8개, DB migration 10종
    - 7개 관점, 15개 검증 agent의 지적 29건 채택 또는 기각, 보안 결함 9건 수정

<details>
<summary>항만 용어</summary>

| 용어 | 뜻 |
|---|---|
| 선석(berth) | 배 한 척이 접안해 화물을 싣고 내리는 부두의 구획 |
| 갑문(lock gate) | 인천 내항의 수위를 일정하게 유지하는 수문<br>인천항은 조차가 최대 9m라 큰 배는 갑문을 거쳐 입출항함 |
| 조위, 고조 | 바닷물의 높이(cm)와 만조 때의 높은 물 |
| 통과창(lock window) | 배가 갑문을 통과할 수 있는 시간대<br>IP-BOSS는 실측 만조 ±3시간으로 설정 |
| 대갑문과 소갑문 | 인천 내항 갑문의 두 갑실<br>큰 배는 대갑문을 통과 |
| 별지 제6호서식 | 「항만공사법 시행규칙」의 항만시설 사용신청(승낙)서<br>한 장에 신청란과 승낙란이 함께 있음 |
| 보완 요구 | 서류가 부족할 때 반려하지 않고 고친 서류를 다시 받는 결재 |
| 체선 | 부두가 비지 않아 배가 정박지에서 대기하는 상태 |

</details>

## 동작 구조

```mermaid
flowchart TB
subgraph IN["수집, 저장"]
direction LR
SRC["공공 API 5종<br/>data.go.kr"] --> COL["수집기<br/>GitHub Actions<br/>매시 15분"]
COL -.-> DB[("Supabase<br/>PostgreSQL")]
ENC["전자해도 좌표<br/>내항 47선석"] -.-> DB
end
subgraph SRV["server 검사, 결재"]
direction LR
Q["조회 API<br/>live와 snapshot<br/>자동 전환"]
W["결재 workflow<br/>상태 전이<br/>결재선 분리"] --> T["갑문 통과창<br/>실측 고조<br/>±3시간"]
end
subgraph OUT["화면"]
direction LR
U["신청서, 결재함<br/>첨부, 알림"]
L["조석 곡선<br/>갑문 통과표<br/>선석 제원"]
S["지도 선박<br/>배정 Gantt chart"]
N["기상, KPI<br/>체선, 정박대기"]
end
IN --> SRV
SRV --> OUT
classDef default fill:transparent,stroke:#6b7b8c,stroke-width:1px
classDef live fill:transparent,stroke:#0072bc,stroke-width:3px,font-weight:bold
class SRC,COL,DB,ENC,Q,W,T,U,L live
style IN fill:transparent,stroke:#6b7b8c,stroke-dasharray:4 4
style SRV fill:transparent,stroke:#6b7b8c,stroke-dasharray:4 4
style OUT fill:transparent,stroke:#6b7b8c,stroke-dasharray:4 4
```

- 굵은 파란색 테두리 node: 실데이터(공공 API 수집값, 전자해도 좌표, 사용자 입력)로 동작하는 단계
- 회색 테두리 node: 해당 시각의 원천 행이 없으면 발표용 장면을 표시하는 화면과 원천을 아직 연결하지 않은 화면
- 점선: Supabase PostgreSQL 저장
- 모든 단계는 제가 설계했고, 코드는 AI 페어 개발로 작성했습니다.

| 영역 | 기술 | 용도 |
|---|---|---|
| 화면 | JavaScript(ES Modules), Leaflet, proj4 | build 과정 없는 정적 화면, 지도, EPSG:5179 좌표를 World Geodetic System 1984(WGS84)로 변환 |
| server | Supabase Edge Function(TypeScript, Deno) | 조회, 로그인, 결재, 첨부, 알림 |
| DB | Supabase PostgreSQL | 수집 데이터, 신청서, 결재 이력, 갑문 배정 |
| 수집 | Python, GitHub Actions | 공공 API 5종 매시 수집 |
| 배포 | Cloudflare, Supabase | 정적 파일 배포, 서울 region의 DB와 함수 |

### 데이터 구성

| 데이터 | 원자료 단위 | 시스템 내 역할 | 수집 방식 |
|---|---|---|---|
| 갑문 조석표(15157668) | 일자별 만조 시각과 조위(cm) | 갑문 통과창 산정 기준 | 매시, 연간 조석표에서 +30일 선반영 |
| 갑문 통과선박(15157668b) | 갑문 개폐 시각과 선박 | 갑문 통과 예정표 | 매시 |
| 선박 입출항 신고(15157706) | 입출항 신고 건 | 신청 대상 선박 목록, 선명과 총톤수와 국적 보강 | 매시(−2 ~ +3일) |
| 선석이용정보(15157712) | 선박과 선석의 접안 실적 | 지도 선박, 배정 Gantt chart | 매시, 52만 건 중 최신 1,000건 |
| 갑문 입출거 예정(15157689) | 선석회의 확정 배정표 | 배정 Gantt chart의 계획 막대 | 매시, 회의일 14일 순회 |
| 전자해도 VI_BERTHS_P | 선석 점 좌표(EPSG:5179) | 내항 47선석 좌표와 제원 | 1회, WGS84 변환 후 적재 |
| 별지 제6호서식 실제 서류 5건 | 스캔 PDF | 서식 칸과 code 값의 설계 근거 | 1회 판독, 개인정보 비식별 |

- 실제 서류의 원본과 판독 기록은 저장소에 포함하지 않습니다.

### 저장소 구성

| 경로 | 내용 |
|---|---|
| [`js/services/api.js`](js/services/api.js) | 조회 계약<br>local 환경은 `mock`, 배포본은 `live`로 전환 |
| [`js/services/auth.js`](js/services/auth.js) | 로그인 session과 인증 요청 |
| [`js/ui/appForm.js`](js/ui/appForm.js) | 별지 제6호서식 입력, 첨부, 임시저장 |
| [`js/ui/appDetail.js`](js/ui/appDetail.js) | 신청서 상세와 결재 화면 |
| [`supabase/functions/ipboss-api/workflow.ts`](supabase/functions/ipboss-api/workflow.ts) | 인증, 신청, 결재, 갑문 배정, 첨부, 알림 |
| [`supabase/functions/ipboss-api/index.ts`](supabase/functions/ipboss-api/index.ts) | 조회 endpoint, 발표용 장면 대체 표시, Cross-Origin Resource Sharing(CORS) 설정 |
| [`collector/`](collector/) | 공공 API 매시 수집기 |
| [`db/`](db/) | schema, seed, migration |
| [`docs/`](docs/) | 배포 절차, 결재 흐름 설계, 화면별 데이터 출처표 |

## 설계 판단과 구현

### 1. 별지 제6호서식을 8개 상태의 결재 workflow로 설계 — [`workflow.ts`](supabase/functions/ipboss-api/workflow.ts), [`DESIGN-APPLICATION-FLOW.md`](docs/DESIGN-APPLICATION-FLOW.md)

- **문제**
    - 선석 사용 신청서와 승낙서가 이메일과 팩스로 전달되어, 신청자는 진행 단계를 전화로 확인해야 했습니다.
    - 갑문 통과 순번은 별도 회의에서 결정되어 신청 시점과 배정 시점 사이에 공백이 발생했습니다.
- **선택한 방법**
    - 인천항만물류에서 받은 실제 신청 서류 5건을 판독해 서식의 칸 구성과 code 값(사용목적 15종, 면제사유 10종, 사용조건 3항)을 화면에 그대로 반영했습니다.
    - 서식 한 장에 신청란과 승낙란이 함께 있는 구조를 따라, 신청서 한 건을 record 하나로 저장하고 상태를 전이하게 했습니다.
    - 결재 결과를 승인, 보완 요구, 반려의 세 가지로 설계하고, 보완 요구에는 사유를 필수로 받았습니다.
    - 중간승인 직후 갑문 통과창 후보를 산정해 최종관리자에게 배정을 요청하게 했습니다.

```mermaid
flowchart LR
W["작성"] -->|"제출"| S["제출"]
S -->|"승인"| M["중간승인"]
S -->|"반려"| R["반려(종료)"]
S -->|"변경요청"| F["보완요구"]
F -->|"수정 후 재제출"| S
M -->|"갑문 배정 요청"| L["갑문배정요청"]
L -->|"승낙"| A["최종승인"]
L -->|"반려"| M
classDef default fill:transparent,stroke:#6b7b8c,stroke-width:1px
```

- 취소: 신청자는 작성, 보완요구, 제출 단계에서 가능하고, 관리자는 그 이후에도 사유를 기재해 가능

- **검증 결과**
    - 실배포 환경에서 제출, 중간승인, 갑문배정요청, 반려, 중간승인 복귀, 재요청, 최종승인의 왕복을 확인했습니다.
    - 결재 이력 6단계가 반려 사유와 재요청 사유를 포함해 모두 기록되었습니다.

### 2. 실측 조석 기준 갑문 통과창 산정과 갑문 등급 판정 — [`workflow.ts`](supabase/functions/ipboss-api/workflow.ts), [`collector/`](collector/)

- **문제**
    - 인천 내항은 조차가 최대 9m라 배가 갑문을 거쳐 입출항하며, 통과 가능 여부는 조위가 결정합니다.
    - 기존에는 통과창을 경험과 수기 조석표로 판단해 판단 근거가 기록에 남지 않았습니다.
- **선택한 방법**
    - 인천항만공사 갑문 조석표 API의 만조 시각과 조위(cm)를 매시 수집해 `tide_extremes` table에 적재했습니다.
    - 신청 사용기간과 겹치는 만조를 검색해 고조 ±3시간을 통과창 후보로 제시하고, 후보마다 이미 배정된 건수를 표시했습니다.
    - Deadweight Tonnage(DWT)가 10,000 이상이면 대갑문으로 판정했습니다.
    - 공개 API가 대부분의 선박에 DWT를 제공하지 않아, DWT가 없으면 총톤수 20,000 이상을 대갑문으로 추정하고 근거를 「GT추정」으로 기록했습니다.
    - 결재자가 선택한 통과창은 server가 다시 계산해 후보 목록에 있는지 확인하고, 저장은 server 계산값으로 했습니다.
- **검증 결과**
    - 실측 만조 기준 통과창 후보가 산출되었고(예: 고조 825cm 창), 후보별 혼잡도 집계가 정상 동작했습니다.

### 3. server 검사를 유일한 방어선으로 둔 권한과 상태 검사 — [`workflow.ts`](supabase/functions/ipboss-api/workflow.ts)

- **문제**
    - Edge Function `ipboss-api`는 Supabase platform의 JSON Web Token(JWT) 검증을 해제하고 `service_role` 권한으로 동작합니다.
    - 따라서 함수 안의 권한과 상태 검사가 유일한 방어 수단입니다.
- **선택한 방법**
    - 상태 전이는 PostgreSQL 조건부 UPDATE(현재 상태가 전제 상태와 같은 행만 갱신)로 처리해, 두 사람이 동시에 결재해도 한 사람만 통과하게 했습니다.
    - 단계를 건너뛰거나 종료된 건을 되돌리는 호출은 409로 거부하고 현재 상태를 응답에 포함했습니다.
    - 본인이 제출한 신청서의 결재와 배정 요청자의 승낙은 403으로 거부해 결재선을 분리했습니다.
    - 같은 선석에 기간이 겹치는 배정은 중간승인과 승낙 두 시점에 409로 거부하고 상대 신청번호를 응답에 포함했습니다.
    - 비밀번호는 PBKDF2-SHA256(21만 회 반복, 계정별 salt)으로 저장하고, 관리자 가입코드는 환경변수로만 설정했습니다.
- **검증 결과**
    - 7개 관점, 15개 검증 agent의 검토와 실배포 server 직접 호출로 확인했습니다.
    - 검증 agent의 지적 29건을 채택 또는 기각했고, 그중 보안 결함 9건을 수정했습니다(아래 「문제 해결」 2번).

### 4. 화면 값의 출처 구분 — [`api.js`](js/services/api.js), [`DATA-LINEAGE.html`](docs/DATA-LINEAGE.html)

- **문제**
    - 일부 화면은 원천 데이터가 연결되지 않았거나 원천에 시차가 있어, 시연에서 실제 데이터로 오해될 수 있었습니다.
- **선택한 방법**
    - 조회를 `js/services/api.js` 한 곳으로 모으고, local 환경에서는 `mock`, 배포본에서는 `live`로 자동 전환되게 했습니다.
    - 신청과 결재처럼 DB에 기록하는 요청에는 `mock`을 두지 않았습니다.
    - 응답 header `X-IPBOSS-Source`에 `live`와 `snapshot` 중 어느 값인지 표시하고, 주소에 `?source=live`를 붙이면 대체 표시 없이 실데이터만 확인할 수 있게 했습니다.
    - 화면의 값을 아래 세 가지로 구분해 화면별 데이터 출처표를 작성했습니다.

| 구분 | 정의 | 해당 화면 |
|---|---|---|
| 실데이터 | 공공 API 수집값 또는 사용자 입력이 DB에 기록된 값 | 조석 곡선, 갑문 통과표, 신청 대상 선박, 47선석 제원, 신청과 결재와 갑문 배정 전부 |
| 대체 표시 | 원천은 연결되었으나 해당 시각에 행이 없어 발표용 장면으로 대체한 값 | 지도 선박, 배정 Gantt chart |
| 미연동 | 연결할 원천이 아직 없음 | 기상, Key Performance Indicator(KPI), 체선분석, 정박대기 |

## 문제 해결

**1. 배포본에서 신청서 수정과 첨부가 동작하지 않음** — [`index.ts`](supabase/functions/ipboss-api/index.ts)

- **증상**
    - local 환경과 curl 검증은 통과했지만, 배포본에서 신청서 수정과 첨부 기능이 한 번도 동작하지 않았습니다.
- **원인**
    - server의 CORS 허용 목록에 PATCH method와 custom header가 누락되어 있었습니다.
    - browser는 이러한 요청 전에 사전 요청(preflight)을 보내지만, curl은 사전 요청을 거치지 않아 검증에서 드러나지 않았습니다.
- **해결**
    - 허용 목록을 확장하고, 실제 browser 경로로 수정, 첨부 업로드, 60초 동안 유효한 서명 주소 열람, 삭제까지 왕복을 다시 확인했습니다.
- **판단**
    - 검증 방법 자체가 이 결함을 확인할 수 없는 구조였습니다.
    - 이후에는 테스트 통과를 확인할 때 어떤 경로로 테스트했는지부터 확인합니다.

**2. 보안과 무결성 검증에서 찾은 결함 9건** — [`workflow.ts`](supabase/functions/ipboss-api/workflow.ts)

- 7개 관점, 15개 검증 agent의 검토와 실배포 server 직접 호출로 찾아 수정한 항목입니다.

| 발견 | 조치 |
|---|---|
| 결재 요청 3종이 현재 상태를 확인하지 않고 갱신해 최종승인 건을 되돌릴 수 있었음 | 조건부 UPDATE로 원자화하고 409 반환 |
| 시스템의 목적인 선석 중복 검사가 없었음 | 중간승인과 승낙 두 시점에 겹침을 차단하고 상대 신청번호 표시 |
| 결재선이 분리되지 않아 한 사람이 검토란과 승낙란에 모두 날인할 수 있었음 | 본인 신청서 결재 403, 요청자의 승낙 403, 서류 검토는 중간관리자 전용 |
| 관리자 가입코드가 화면 code bundle에 평문으로 노출됨 | 환경변수 전용으로 전환하고 32자 무작위 code 등록 |
| 로그인 조회가 `ilike`라 `*` 하나로 계정을 열거할 수 있었음 | 정확 일치(`eq`) 비교로 전환하고, 계정이 없어도 항상 hash 연산을 수행해 응답 시간 차이 제거 |
| CORS 허용 목록에 PATCH와 custom header가 누락되어 배포본에서 수정과 첨부가 동작하지 않았음 | 허용 목록 확장(위 1번) |
| 재제출 때 멱등 key가 수정 내용을 반영하지 않아 빠져나올 수 없는 반복이 발생함 | POST 성공 후 수정 mode로 전환 |
| 지도 화면이 server 문자열을 escape 없이 표시함<br>session token이 localStorage에 있어 결재 권한 탈취로 이어질 수 있었음 | 공용 `esc()` 함수 도입 |
| Leaflet을 불러오지 못하면 앱 전체가 중단됨 | 지도 실패를 격리해 신청과 결재는 계속 동작 |

## 평가 결과

구현 기간의 실배포 환경에서 확인한 결과입니다.

| 항목 | 결과 |
|---|---|
| 신청부터 승낙까지 전 구간 | 제출 → 중간승인 → 갑문배정요청 → 반려 → 중간승인 복귀 → 재요청 → 최종승인 왕복 확인 |
| 결재 이력 | 6단계 전부 기록(반려 사유와 재요청 사유 포함) |
| 갑문 통과창 | 실측 만조 기준 후보 산출(예: 고조 825cm 창), 혼잡도 집계 정상 |
| 첨부 | 업로드 → 60초 서명 주소 열람 → 삭제 왕복, 권한 4종 차단 확인 |
| 수집 pipeline | 매시 cron 5종 모두 성공<br>직전 회차: 조석 66행, 갑문 slot 19, 입출항 23, 선석 계획 10, 선석 이용 931 |
| 알림 | 승낙 시 이해관계자 전원 수신<br>클릭하면 권한에 따라 신청서 상세 또는 현황판으로 이동 |

## 한계와 향후 과제

| 한계 | 영향 | 향후 과제 |
|---|---|---|
| 지도 선박이 실시간 위치가 아님 | 선석이용정보가 과거 실적이라 약 하루의 시차가 있어 현재 위치로 오해될 수 있음 | 해양수산 빅데이터 Automatic Identification System(AIS) 연동 |
| 자체 구현 인증 | 로그인 시도 횟수 제한이 없고 session 관리가 prototype 수준임 | Supabase Auth로 이관 |
| 사용구분 「2 연장」과 「3 변경」 미구현 | 원 신청서를 가리키는 참조가 없어 연장과 변경 대상을 연결할 수 없음(「4 취소」만 구현) | 원 신청 참조 column 추가와 파생 신청 흐름 설계 |
| 사용료 연계 없음 | 승낙란에 기재만 하고 실제 고지, 수납과 연결되지 않음 | 항만시설 사용료 산정 규칙과 고지 시스템 연계 |
| KPI, 체선, 기상 미연동 | 화면은 있으나 원천이 없어 대체 표시 상태임 | 물동량 API 승인, 기상청 해상예보 연계 |
| 조석 자료 범위 −3일 ~ +30일 | 범위 밖 기간을 신청하면 통과창 후보가 없어 배정할 수 없음 | 조석표 장기 적재 또는 국립해양조사원 조위 API 병행 |
| 갑문 등급을 총톤수로 추정 | 임계값 20,000이 실제 갑문 제원으로 검증되지 않음 | 실제 갑문 제원 확인 후 재보정, DWT 원천 확보 |
| 공개 범위 | 인천항은 국가보안구역이라 비회원 지도 열람 등 공개 범위의 협의가 필요함 | 실서비스 전환 시 항만공사와 협의 |
| 실도입 검증 없음 | 실제 담당자의 사용 데이터가 없어 절차 적합성이 검증되지 않음 | 항만공사 협의 후 pilot 운영 |

<!-- TODO: 회고 (나중에 채움) -->

## 담당 작업 목록

<details>
<summary>영역별 담당 작업</summary>

| 영역 | 작업 |
|---|---|
| 문제 정의 | 문제를 정보 통합에서 절차 디지털화로 재정의하고 v1 dashboard를 결재 시스템으로 확장 |
| 현장 자료 | 인천항만물류에서 실제 신청 서류 5건 확보, 담당자 조언 수렴<br>별지 제6호서식 판독과 칸, code 값 구조화(사용목적 15종, 면제사유 10종, 사용조건 3항) |
| 결재 설계 | 신청란과 승낙란이 한 장에 있는 서식 구조를 상태 전이 model로 설계<br>3단계 역할 체계(신청자, 중간관리자, 최종관리자)와 결재 경로 정의<br>중간관리자가 통과창을 선택해 요청하고 최종관리자가 승낙하는 결재 흐름 결정<br>알림 대상을 최종관리자를 제외한 모든 계정으로 확정 |
| 갑문 | 갑문 통과창 산정 기준(고조 ±3시간)과 대갑문, 소갑문 등급 판정 규칙 설계 |
| 데이터 | 공공데이터포털 open API 승인 신청과 service key 발급, dataset 5종 선별<br>전자해도 기반 내항 47선석 좌표 확보와 검증(위성영상 대조로 오배치 보정) |
| 인프라 | Supabase(서울 region), Cloudflare, GitHub Actions 구축과 운영<br>DB migration 10종 실행과 schema 변경 검증<br>매시 수집 cron 운영과 장애 대응(Secrets 등록, 요청 변수 확보, 실패 회차 분석) |
| 화면 | 화면 설계 결정(rail 구성, panel 폭, 역할 선택 창, 알림 위치) |
| 검증 | 다각도 검토 발주, 지적 사항 채택과 기각 결정 |
| 공개 범위 | 개인정보 비식별 처리, 저장소 공개 여부 판단 |
| 발표 | 데이터 출처표(화면별 실데이터와 대체 표시 구분표, API 표, 흐름도) 제작 |

</details>

## 실행 방법

- 준비물: Python 3 (정적 파일 제공용)
- local 환경에서는 조회가 `mock` 데이터로 동작합니다.
- 로그인과 신청, 결재까지 확인하려면 주소에 `?api=`로 배포 server 주소를 지정해야 합니다.

```bash
git clone https://github.com/Y1OO5B/ip-boss.git
cd ip-boss
python3 serve.py    # http://localhost:8123
```

- 배포 사이트는 로그인 없이 지도와 현황을 확인할 수 있고, 신청과 결재에는 시연 계정이 필요합니다.
    - 시연 순서는 [`docs/DEMO-ACCOUNTS.md`](docs/DEMO-ACCOUNTS.md)에 있으며, 비밀번호는 저장소에 포함하지 않습니다.
- 수집기 실행은 [`collector/README.md`](collector/README.md), 배포 순서와 migration 10종 실행 순서는 [`docs/DEPLOY-PLAYBOOK.md`](docs/DEPLOY-PLAYBOOK.md)에 있습니다.

## 팀 구성

- 인천항만공사 프로젝트형 인턴(고용노동부 청년 일경험 지원사업) 과제를 수행한 4인 팀(SeDock)입니다.

| 역할 | 담당 |
|---|---|
| **본인** | 문제 정의, 요구사항과 결재 흐름 설계, 데이터와 인프라 확보, 검증 지시와 판단, 발표 자료 |
| 팀원 3명 | 제안과 기획 |

- 이 저장소는 학습과 검토 목적의 열람과 인용을 허용하며, 상업적 이용과 재배포는 사전 협의가 필요합니다.
    - 전문은 [`LICENSE`](LICENSE)에 있습니다.
- 지도 tile: © OpenStreetMap contributors, Open Database License(ODbL), Esri와 Maxar(World Imagery)
- 선석 좌표: 국립해양조사원 전자해도 공개 데이터
- 운영 데이터: 인천항만공사 공공데이터포털(data.go.kr) open API
- 화면 예시의 선박, 업체, 문서번호는 가상의 값입니다.
- IP-BOSS는 인천항만공사의 공식 시스템이 아닙니다.
