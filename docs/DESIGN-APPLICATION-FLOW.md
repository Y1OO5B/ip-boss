# 설계안 — 선석사용 신청 → 승인 → 갑문배정 (실서류 반영)

> 근거: 항만공사법 시행규칙 별지 제6호서식과 실제 작성 사례 5건의 판독 기록(이 저장소에는 없음)
> 상태: **검토 대기** — 확정 후 구현·배포·DB 마이그레이션.

## 0. 설계 원칙

1. **실서식 1:1** — 별지 제6호서식의 필드·코드를 그대로 테이블로 옮긴다(임의 축약 금지).
2. **한 장 = 한 레코드** — 서식에 신청란과 승낙란이 함께 있으므로, 별도 테이블이 아니라
   **하나의 신청 레코드가 상태로 전이**한다.
3. **주기 회의 폐지** — 신청 건별로 승인이 흐른다(요청사항 3).
4. **기존 자산 재사용** — 조석(`tide_extremes`)·갑문(`lock_slots`)·선석(`berths`)은 이미 실데이터다.

---

## 1. 상태 모델 (요청사항 1·3)

```
[작성]  신청자가 별지 제6호서식 입력
   │ 제출
   ▼
[제출됨] ──반려──> [반려]
   │ 중간관리자 서류 검토·승인
   ▼
[중간승인]
   │ 시스템이 갑문 등급·통과창 후보 자동 산출
   │ 중간관리자가 갑문+통과창 선택 → 배정 요청
   ▼
[갑문배정 요청]  ──반려/변경요청──> [중간승인]으로 회귀
   │ 최종관리자(+이해관계자) 승인
   ▼
[최종승인 = 승낙]  → 승낙서 발급 + 간트/타임라인 반영
   │
   ▼
[취소]  (사용구분 4.취소 또는 신청자 철회)
```

- 서식의 **사용구분**(1최초/2연장/3변경/4취소)과 별개다. 위는 *결재 상태*, 사용구분은 *신청 종류*.
- 각 전이는 `application_approvals` 에 **누가·언제·왜**를 남긴다(감사 추적).

---

## 2. DB 설계

### 2-1. 계정 `app_users` (기존 초안 확장)
```
user_id, login_id(unique), display_name, password_hash, password_salt,
org_type(선사|하역사|항만당국), org_name, org_code,
role(신청자|중간관리자|최종관리자), phone, email, address,
created_at, last_login_at, is_active
```
> ⚠ 기존 초안에는 **비밀번호 필드가 없고**, RLS 가 `app_users` 를 anon 읽기로 열어 두었다.
> 계정을 담는 순간 **전체 사용자 목록이 공개**되므로 이 정책은 반드시 닫는다(§5).

### 2-2. 신청서 `berth_applications` (별지 제6호서식 1:1)
| 그룹 | 컬럼 |
|---|---|
| 문서 | `application_id`, `doc_no`(문서번호), `category`(일반\|전용\|계속), `status`, `submitted_at` |
| 신청인 | `applicant_user_id`(FK), `org_code`, `org_name`, `applicant_name`, `phone`, `fax`, `address` |
| 선박 | `call_sign`, `call_sign_is_ship_no`(bool — 호출부호 없는 선박), `voyage_key`(연도-입항횟수-신청횟수), `vessel_name`, `gross_tonnage`, `loa_m`, `beam_m`, `draft_m` |
| 시설 | `use_type`(1최초\|2연장\|3변경\|4취소), `work_type`(1입항\|2이선), `facility_code`, `facility_name`, `permit_no`, `area_sqm`, `location`, `berth_code`(FK berths) |
| 목적 | `purpose_code`(01~14,99), `purpose_etc`(99일 때), `usage_detail`(사용명세) |
| 화물 | `unload_cargo` jsonb, `load_cargo` jsonb, `stored_cargo` jsonb |
| 기간 | `use_from` timestamptz, `use_to` timestamptz *(분 단위)* |
| 조건 | `conditions` text[] (책임부담·기름제거·이동요청 수락 …) |
| 사용료 | `exempt_code`(01~09,99), `exempt_reason`, `exempt_from/to`, `partial_exempt`, `fee_amount`, `fee_basis`, `bill_requested_on`, `due_on`, `remark` |
| 승낙 | `approved_at`, `approved_by`, `approval_doc_no` |

> **LOA 주의**: `loa_m` 은 신청서의 *총길이(전장)* 다. 국적증서의 *등록장*과 다르며(실제 사례에서 4m쯤 차이가 났다),
> 선석 적합성 판정은 반드시 `loa_m` 을 쓴다.

### 2-3. 결재 이력 `application_approvals`
```
approval_id, application_id(FK), step(중간승인|갑문배정요청|최종승인),
actor_user_id, decision(승인|반려|변경요청), comment, decided_at
```

### 2-4. 갑문 배정 `lock_assignments` (요청 2·3)
```
lock_assignment_id, application_id(FK),
chamber(대갑문|소갑문), chamber_basis(DWT|GT추정|수동),
high_tide_at, window_from, window_to,        -- 통과창(고조 ±3h)
requested_by, requested_at,
status(요청|승인|반려), decided_by, decided_at, decide_comment
```

### 2-5. 첨부 `application_files`
```
file_id, application_id(FK), kind(공문|국적증서|기타), file_name, storage_path, uploaded_at
```
> Supabase Storage 사용. 실서류가 공문+국적증서 첨부 구조이므로 그대로 반영.

---

## 3. 갑문 배정 로직 (요청사항 2 — "어떻게 배정하나")

**입력**: 신청서의 선박 제원(총톤수·LOA·너비·흘수)과 희망 사용기간

### 3-1. 갑문 등급 판정
| 갑문 | 공식 등급 | 판정 기준 |
|---|---|---|
| 대갑문 | 5만 DWT급 | DWT ≥ 10,000 또는 (DWT 미상 시) **GT ≥ 20,000** |
| 소갑문 | 1만 DWT급 | 그 미만 |

> ⚠ 공개 API 가 DWT 를 주지 않는다 → **GT 추정**이며 화면에 `GT 추정`으로 명시한다.
> 신청서에는 총톤수만 있고 DWT 칸이 없으므로, 신청자가 DWT 를 입력하면 그 값을 우선한다.

### 3-2. 통과창(슬롯) 산출
- 원천: `tide_extremes` 의 **실측 만조**(IPA 갑문 조석표, 이미 라이브)
- 통과창 = **고조 ±3시간** (현재 `/lock-gate` 로직과 동일 기준)
- 신청 기간(`use_from ~ use_to`)과 겹치는 통과창을 후보로 제시

### 3-3. 후보에 함께 표시할 정보
- 해당 창의 **고조 시각·조위(cm)**
- 그 창에 이미 배정된 건수(혼잡도) — `lock_assignments` + `lock_slots`(실적)
- 흘수 여유: `조위 + 선석수심 − 흘수`

### 3-4. 자동 판정하지 않는 것 (사람이 결정)
- 최종 갑문 선택·순서는 **최종관리자 승인 사항**이다. 시스템은 후보와 근거만 제시한다.
- 갑문 실제 제원(길이·폭)에 의한 물리적 제약은 **공신력 있는 수치를 확보한 뒤** 규칙에 추가한다
  (현재 확보한 것은 등급(DWT)뿐 — 임의 수치로 판정하지 않는다).

---

## 4. 화면 반영

| 화면 | 변경 |
|---|---|
| **선석신청**(화면 A) | `신청서 제출` → **별지 제6호서식 입력 모달**. 로그인한 신청자 정보 자동 채움. 제출 시 DB 저장 |
| **선석회의**(화면 B) | 주기 회의 목록 → **결재 대기함**으로 성격 전환. 중간관리자=서류 검토, 최종관리자=갑문 배정 승인 |
| **신규: 갑문 배정 화면** | 대/소갑문 **2단 타임라인**(고조 통과창 + 배정된 선박) — 최종관리자가 여기서 승인 |
| **배정현황**(간트) | 최종승인된 건을 `kind='approved'` 로 간트에 반영 |
| **로그인** | 현재 역할 선택 모달 → **로그인/회원가입**으로 교체 |

---

## 5. 보안 (반드시 함께 처리)

1. **비밀번호는 평문 저장 금지** — 해시+솔트. (방식은 §6 결정사항)
2. **`app_users` anon 읽기 정책 제거** — 현재 초안은 전체 사용자 공개. 계정 도입 시 치명적.
3. **쓰기 엔드포인트 인증** — Edge Function 이 `--no-verify-jwt` + service_role 이라,
   신청/승인 API 를 그대로 열면 **누구나 승인 가능**해진다. 최소한 세션 토큰 검증이 필요하다.
4. 기존 데모용 역할 비밀번호(클라이언트 평문 3333/5555)는 로그인 도입과 함께 제거한다.

---

## 6. 확정된 결정사항 (2026-08-26)

| # | 결정 | 확정 |
|---|---|---|
| **D1** | 인증 방식 | **자체 `app_users` + Edge Function PBKDF2 해시.** 아이디=이름(login_id), 세션 토큰 발급. ※프로토타입 등급 — 실운영 전환 시 Supabase Auth 권장 |
| **D2** | 첨부파일 | **포함.** Supabase Storage 에 공문·국적증서 첨부 |
| **D3** | 이해관계자 승인 | **최종관리자 1인 승인**으로 확정 |
| **D4** | 데모 경로 | **`?demo=1` 재현 경로 유지.** 신청·승인은 실DB |
| **D5** | 갑문 화면 | **전용 화면 신규** — 대/소갑문 2단 타임라인 |

## 7. 구현 순서
1. **DB 마이그레이션** (`db/migration_workflow.sql`) — 사용자가 SQL Editor 에서 1회 실행
2. **Edge Function** — 인증(가입·로그인·세션) + 신청 CRUD + 결재 + 갑문배정
3. **프론트엔드** — 로그인, 별지 제6호서식 모달, 결재함, 갑문 배정 화면
4. **발표용 데이터 흐름 문서** (요청사항 4) — 구조 확정 후 최종본
