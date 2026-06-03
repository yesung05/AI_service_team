# Zapier 에이전트 AI 설정 가이드

> 서버 주소: `https://home.dmuce-stu.kr`  
> 모든 Zap은 **Webhooks by Zapier**, **ChatGPT (OpenAI)**, **Looping by Zapier** 앱을 사용합니다.

---

## 목차

1. [자동 승인 에이전트](#1-자동-승인-에이전트)
2. [연체 1단계 알림 (18:40)](#2-연체-1단계-알림-1840)
3. [연체 2단계 알림 (다음날 09:00)](#3-연체-2단계-알림-다음날-0900)
4. [연체 3단계 알림 (3일+ 09:00)](#4-연체-3단계-알림-3일-0900)
5. [관리자 연체 요약 이메일](#5-관리자-연체-요약-이메일)

---

## 1. 자동 승인 에이전트

Google Forms 제출 → AI 판단 → 자동 승인 또는 수동 검토 모달

### Step 1 — Trigger: Google Forms

| 항목 | 값 |
|------|-----|
| App | Google Forms |
| Event | New Response in Spreadsheet |
| Spreadsheet | 신청 구글 시트 선택 |

---

### Step 2 — pending 저장

| 항목 | 값 |
|------|-----|
| App | Webhooks by Zapier |
| Event | POST |
| URL | `https://home.dmuce-stu.kr/api/webhook/zapier` |
| Payload Type | JSON |

**Data 매핑:**

| Key | Value |
|-----|-------|
| `name` | Step 1 > 이름 필드 |
| `studentId` | Step 1 > 학번 필드 |
| `phone` | Step 1 > 전화번호 필드 |
| `email` | Step 1 > 이메일 필드 |
| `college` | Step 1 > 학부 필드 |
| `department` | Step 1 > 학과 필드 |
| `item1` | Step 1 > 사용물품1 필드 |
| `item2` | Step 1 > 사용물품2 필드 |
| `item3` | Step 1 > 사용물품3 필드 |
| `item4` | Step 1 > 사용물품4 필드 |

> **반환값:** `pending_id`, `student_id` 저장

---

### Step 3 — 대여 이력 조회

| 항목 | 값 |
|------|-----|
| App | Webhooks by Zapier |
| Event | GET |
| URL | `https://home.dmuce-stu.kr/api/rental-history` |
| Query Params | `studentId` = Step 2 > `student_id` |

> **반환값:** `summary` (이력 요약 문장), `recommendation` (APPROVE / REVIEW)

---

### Step 4 — ChatGPT 판단

| 항목 | 값 |
|------|-----|
| App | ChatGPT (OpenAI) |
| Event | Send Message |
| Model | gpt-4o-mini |

**System Prompt:**
```
너는 대학 총학생회 물품 대여 서비스의 자동 승인 판단 AI야.
아래 대여 이력을 보고 자동 승인 여부를 판단해.
반드시 아래 형식 하나로만 답해. 다른 말은 절대 하지 마.

APPROVE | 이유 한 문장
REVIEW | 이유 한 문장
```

**User Message:**
```
대여 이력: {Step 3 > summary 필드}
```

---

### Step 5 — 결정/이유 분리

| 항목 | 값 |
|------|-----|
| App | Formatter by Zapier |
| Event | Text > Split Text |
| Input | Step 4 > ChatGPT 응답 전체 |
| Separator | ` \| ` (공백 포함) |
| Segment Index | All |

> **Output[1]:** `APPROVE` 또는 `REVIEW`  
> **Output[2]:** 이유 문장

---

### Step 6a — 자동 승인 (Paths or Filter)

> APPROVE 경로

| 항목 | 값 |
|------|-----|
| App | Webhooks by Zapier |
| Event | POST |
| URL | `https://home.dmuce-stu.kr/api/pending/{Step 2 > pending_id}/auto-approve` |
| Payload Type | JSON |

**Data:**

| Key | Value |
|-----|-------|
| `reason` | Step 5 > Output[2] |

---

### Step 6b — 수동 검토 알림 (Paths or 별도 Zap)

> REVIEW 경로

| 항목 | 값 |
|------|-----|
| App | Webhooks by Zapier |
| Event | POST |
| URL | `https://home.dmuce-stu.kr/api/pending/{Step 2 > pending_id}/notify` |
| Payload Type | JSON |

**Data:**

| Key | Value |
|-----|-------|
| `reason` | Step 5 > Output[2] |

> 💡 **분기 방법:**  
> - **Paths by Zapier (유료):** Path A = APPROVE, Path B = REVIEW  
> - **별도 Zap 2개 (무료):** Zap A는 Filter `Output[1] = APPROVE`, Zap B는 Filter `Output[1] != APPROVE`

---

---

## 2. 연체 1단계 알림 (18:40)

반납 기한 10분 후, 당일 연체자에게 친절한 첫 번째 알림

> **여러 명이 연체되면?**  
> API가 배열로 반환 → Looping by Zapier가 1명씩 순회  
> → ChatGPT 개인화 메시지 생성 → 이메일 발송 → mark-sent 기록 (모두 루프 안에서 처리)

### Step 1 — Trigger: Schedule

| 항목 | 값 |
|------|-----|
| App | Schedule by Zapier |
| Event | Every Day |
| Time | 18:40 |

---

### Step 2 — 1단계 대상자 조회

| 항목 | 값 |
|------|-----|
| App | Webhooks by Zapier |
| Event | GET |
| URL | `https://home.dmuce-stu.kr/api/escalation/pending?stage=1` |

> 설정에서 1단계가 OFF이면 빈 배열 반환  
> **반환값 예시 (2명):**
> ```json
> [
>   { "rental_id": 6, "name": "홍길동", "email": "...", "items": "보조배터리 (8Pin-3)", "days_overdue": 0.8, "deadline": "06/03 18:30" },
>   { "rental_id": 8, "name": "김철수", "email": "...", "items": "축구공 (D-1)",        "days_overdue": 0.3, "deadline": "06/03 18:30" }
> ]
> ```

---

### Step 3 — Filter (대상자 없으면 중단)

| 항목 | 값 |
|------|-----|
| App | Filter by Zapier |
| 조건 | Step 2 응답이 비어있지 않음 (Exists / Is not empty) |

> 0명이면 이후 Step을 실행하지 않고 Zap 종료

---

### Step 4 — Looping (배열 → 1명씩 처리)

| 항목 | 값 |
|------|-----|
| App | Looping by Zapier |
| Event | Create Loop from Line Items |

**Line Items 매핑 (각 항목을 전체 배열로 선택):**

| Looping 필드 | 매핑값 |
|-------------|--------|
| `rental_id` | Step 2 > `rental_id` (전체 배열) |
| `name` | Step 2 > `name` (전체 배열) |
| `email` | Step 2 > `email` (전체 배열) |
| `items` | Step 2 > `items` (전체 배열) |
| `deadline` | Step 2 > `deadline` (전체 배열) |
| `days_overdue` | Step 2 > `days_overdue` (전체 배열) |

> ⚠️ 개별 항목(0번)이 아닌 **전체 배열**을 선택해야 루프가 동작합니다.

---

### Step 5 — ChatGPT 문구 생성 (루프 안)

| 항목 | 값 |
|------|-----|
| App | ChatGPT (OpenAI) |
| Event | Send Message |
| Model | gpt-4o-mini |

**System Prompt:**
```
너는 대학 총학생회 물품 대여 서비스 안내 AI야.
1단계 연체 알림 이메일을 작성해.
톤: 친절하고 부드럽게. 혹시 깜빡하셨는지 묻는 느낌.
반드시 아래 JSON 형식으로만 답해. 코드블록 없이 순수 JSON만.
{"subject": "이메일 제목", "body": "이메일 본문"}
```

**User Message:**
```
이름: {Loop > name}
물품: {Loop > items}
반납기한: {Loop > deadline}
초과일수: {Loop > days_overdue}일
```

---

### Step 6 — JSON 파싱 (루프 안)

| 항목 | 값 |
|------|-----|
| App | Formatter by Zapier |
| Event | Utilities > Parse JSON |
| Input | Step 5 > ChatGPT 응답 전체 |

> **반환값:**  
> `subject` — 이메일 제목  
> `body` — 이메일 본문

---

### Step 7 — 이메일 발송 (루프 안)

| 항목 | 값 |
|------|-----|
| App | Webhooks by Zapier |
| Event | POST |
| URL | `{ZAPIER_EMAIL_WEBHOOK}` (config.py의 이메일 웹훅) |
| Payload Type | JSON |

**Data:**

| Key | Value |
|-----|-------|
| `to` | Loop > `email` |
| `subject` | Step 6 > `subject` |
| `body` | Step 6 > `body` |
| `name` | Loop > `name` |

---

### Step 8 — 발송 완료 기록 (루프 안)

| 항목 | 값 |
|------|-----|
| App | Webhooks by Zapier |
| Event | POST |
| URL | `https://home.dmuce-stu.kr/api/escalation/mark-sent` |
| Payload Type | JSON |

**Data:**

| Key | Value |
|-----|-------|
| `rental_id` | Loop > `rental_id` |
| `stage` | `1` |

> **루프 흐름 요약 (1명 기준):**  
> Step 4 루프 → Step 5 ChatGPT JSON 생성 → Step 6 파싱(subject/body) → Step 7 이메일 → Step 8 기록  
> 인원 수만큼 Step 5~8 자동 반복

---

---

## 3. 연체 2·3단계 통합 알림 (09:00 — Zap 1개)

2단계(1~3일 초과)와 3단계(3일+ 초과)를 **하나의 Zap**으로 처리.  
루프 안에서 `stage` 값으로 **Paths 분기** → 각 경로에 다른 ChatGPT 프롬프트 적용.

```
Loop (1명씩)
  ├─ Path A: stage = 2 → ChatGPT (2단계 프롬프트) → 이메일 → mark-sent
  └─ Path B: stage = 3 → ChatGPT (3단계 프롬프트) → 이메일 → mark-sent
```

### Step 1 — Trigger: Schedule

| 항목 | 값 |
|------|-----|
| App | Schedule by Zapier |
| Event | Every Day |
| Time | 09:00 |

---

### Step 2 — 2·3단계 대상자 조회

| 항목 | 값 |
|------|-----|
| App | Webhooks by Zapier |
| Event | GET |
| URL | `https://home.dmuce-stu.kr/api/escalation/pending-multi` |

> **반환값 예시:**
> ```json
> [
>   { "rental_id":6, "stage":2, "name":"홍길동", "email":"...", "items":"보조배터리", "days_overdue":1.5 },
>   { "rental_id":9, "stage":3, "name":"이영희", "email":"...", "items":"축구공",    "days_overdue":4.2 }
> ]
> ```

---

### Step 3 — Filter (대상자 없으면 중단)

| 항목 | 값 |
|------|-----|
| App | Filter by Zapier |
| 조건 | Step 2 응답이 비어있지 않음 |

---

### Step 4 — Looping

| 항목 | 값 |
|------|-----|
| App | Looping by Zapier |
| Event | Create Loop from Line Items |

**Line Items 매핑:**

| Looping 필드 | 매핑값 |
|-------------|--------|
| `rental_id`  | Step 2 > `rental_id` (전체 배열) |
| `stage`      | Step 2 > `stage` (전체 배열) |
| `name`       | Step 2 > `name` (전체 배열) |
| `email`      | Step 2 > `email` (전체 배열) |
| `items`      | Step 2 > `items` (전체 배열) |
| `deadline`   | Step 2 > `deadline` (전체 배열) |
| `days_overdue` | Step 2 > `days_overdue` (전체 배열) |

---

### Step 5 — Paths by Zapier (루프 안)

| Path | 조건 |
|------|------|
| **Path A** | Loop > `stage` **Exactly Matches** `2` |
| **Path B** | Loop > `stage` **Exactly Matches** `3` |

---

#### Path A — 2단계 (1~3일 초과)

**Step A1 — ChatGPT**

| 항목 | 값 |
|------|-----|
| App | ChatGPT |
| Model | gpt-4o-mini |

**System Prompt:**
```
너는 대학 총학생회 물품 대여 서비스 안내 AI야.
반드시 아래 JSON 형식으로만 답해. 코드블록 없이 순수 JSON만.
{"subject": "이메일 제목", "body": "이메일 본문"}
톤: 정중하지만 단호하게. 즉각적인 반납을 요청하는 느낌.
```
**User Message:** `이름:{Loop>name} 물품:{Loop>items} 기한:{Loop>deadline} 초과:{Loop>days_overdue}일`

**Step A2 — Formatter > Parse JSON** (Input: Step A1 응답)

**Step A3 — 이메일 발송**

| Key | Value |
|-----|-------|
| `to` | Loop > `email` |
| `subject` | Step A2 > `subject` |
| `body` | Step A2 > `body` |

**Step A4 — mark-sent**

| Key | Value |
|-----|-------|
| `rental_id` | Loop > `rental_id` |
| `stage` | `2` |

---

#### Path B — 3단계 (3일+ 초과)

**Step B1 — ChatGPT**

**System Prompt:**
```
너는 대학 총학생회 물품 대여 서비스 안내 AI야.
반드시 아래 JSON 형식으로만 답해. 코드블록 없이 순수 JSON만.
{"subject": "이메일 제목", "body": "이메일 본문"}
톤: 공식적이고 엄중하게. 미반납 지속 시 서비스 이용 제한 예정임을 명시.
```
**User Message:** `이름:{Loop>name} 물품:{Loop>items} 기한:{Loop>deadline} 초과:{Loop>days_overdue}일`

**Step B2 — Formatter > Parse JSON** (Input: Step B1 응답)

**Step B3 — 이메일 발송**

| Key | Value |
|-----|-------|
| `to` | Loop > `email` |
| `subject` | Step B2 > `subject` |
| `body` | Step B2 > `body` |

**Step B4 — mark-sent**

| Key | Value |
|-----|-------|
| `rental_id` | Loop > `rental_id` |
| `stage` | `3` |

---

---

## 5. 관리자 연체 요약 이메일

설정된 시각에 관리자 이메일로 전체 연체자 현황 발송

### Step 1 — Trigger: Schedule

| 항목 | 값 |
|------|-----|
| App | Schedule by Zapier |
| Event | Every Day |
| Time | 설정 페이지의 `발송 시각` (기본 18:30) |

---

### Step 2 — 연체자 요약 조회

| 항목 | 값 |
|------|-----|
| App | Webhooks by Zapier |
| Event | GET |
| URL | `https://home.dmuce-stu.kr/api/escalation/summary` |

> 설정에서 `관리자 연체 요약 이메일`이 OFF이면 `enabled: false` 반환

> **반환값:**  
> - `summary_email`: 수신자 이메일  
> - `total`: 연체자 수  
> - `body_text`: 이메일 본문용 텍스트  
> - `recipients`: 연체자 상세 목록

---

### Step 3 — Filter (enabled 확인)

| 항목 | 값 |
|------|-----|
| App | Filter by Zapier |
| 조건 | Step 2 > `enabled` = `true` |

---

### Step 4 — 관리자 이메일 발송

| 항목 | 값 |
|------|-----|
| App | Webhooks by Zapier |
| Event | POST |
| URL | `{ZAPIER_EMAIL_WEBHOOK}` |
| Payload Type | JSON |

**Data:**

| Key | Value |
|-----|-------|
| `to` | Step 2 > `summary_email` |
| `subject` | `[한울타리 총학생회] 연체자 현황 (오늘 기준 {Step 2 > total}명)` |
| `body` | Step 2 > `body_text` |

---

---

## 공통 참고사항

### API 응답 필드

`/api/escalation/pending` 반환 각 항목:

| 필드 | 설명 |
|------|------|
| `rental_id` | 대여 번호 (mark-sent에 사용) |
| `stage` | 현재 단계 |
| `days_overdue` | 초과 일수 |
| `name` | 학생 이름 |
| `email` | 수신 이메일 |
| `phone` | 전화번호 |
| `student_id` | 학번 |
| `department` | 학과 |
| `items` | 대여 물품 목록 |
| `deadline` | 반납 기한 |
| `manager` | 담당자 |

### On/Off 제어

각 단계별 On/Off는 대시보드 **설정 페이지**에서 토글로 제어합니다.  
API가 OFF 상태이면 빈 배열을 반환하므로 Zapier Filter에서 자동으로 중단됩니다.

### 중복 발송 방지

`/api/escalation/mark-sent`를 호출하지 않으면 다음 실행 시 동일 대상자에게 재발송됩니다.  
반드시 이메일 발송 후 mark-sent를 호출하세요.

### 유료 플랜 필요 기능

| 기능 | 필요 플랜 |
|------|---------|
| Looping by Zapier | Professional 이상 |
| Paths by Zapier | Professional 이상 |
| ChatGPT 연동 | Starter 이상 |
