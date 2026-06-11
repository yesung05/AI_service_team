# 방문 예약 당직자 이메일 발송 — 구현 설계서

## 목표

오늘 방문 예약 목록을 오늘 당직 책임자 이메일로 자동 발송한다.  
당직자 이메일이 등록되어 있지 않으면 별도 설정한 fallback 이메일로 발송한다.

---

## 로직 흐름

```
POST /api/reservations/send-daily-notice (또는 스케줄 자동 실행)
  │
  ├── 오늘 날짜 예약 목록 조회 (reservation_service.get_by_date)
  │   └── 예약 0건이면 → 발송 생략 (또는 "예약 없음" 메시지 발송 — 설정 선택)
  │
  ├── 오늘 요일 계산 → schedule_service.load() 에서 당직자 이름 목록 조회
  │   └── 당직자 없으면 → fallback 이메일로 발송
  │
  ├── excel_service.read_manager_emails() 로 {이름: 이메일} 매핑 조회
  │   ├── 당직자 이름에 이메일 있으면 → 해당 이메일로 발송
  │   └── 이메일 없으면 → fallback 이메일로 발송
  │
  └── Zapier 이메일 웹훅(ZAPIER_EMAIL_WEBHOOK)으로 POST
```

---

## 1. Excel "책임자" 시트 구조 변경

### 현재 구조 (A열)

```
A1  이름          ← 헤더
A2  홍길동
A3  이순신
A4  김유신
...
```

### 변경 후 구조 (이름 바로 아래칸에 이메일 입력)

```
A1  이름          ← 헤더 (그대로 유지)
A2  홍길동
A3  hong@dmu.ac.kr
A4  이순신
A5  lee@dmu.ac.kr
A6  김유신
A7  (빈칸 — 이메일 미등록)
...
```

> **규칙**: 이름 행과 이메일 행이 항상 **쌍**으로 존재.  
> 이메일 없는 담당자는 해당 행을 빈칸으로 두면 됨.  
> 새 담당자 추가 시 반드시 이름 행 + 이메일 행 2행을 함께 추가.

---

## 2. `server/excel_service.py` 수정

### 2-1. `read_managers()` — 이름만 추출하도록 수정

현재는 A열 전체를 순차적으로 읽으므로, 이메일 행이 섞이면 이메일도 이름으로 반환됨.  
**짝수 인덱스(0, 2, 4...)만 이름, 홀수는 이메일**이 되므로 stride=2로 슬라이싱.

```python
def read_managers() -> list[str]:
    cached = _cache.get('managers')
    if cached is not None:
        return cached
    with _lock:
        cached = _cache.get('managers')
        if cached is not None:
            return cached
        book = _get_book()
        try:
            ws = book.sheets["책임자"]
            last_row = ws.range("A1048576").end("up").row
            if last_row < 2:
                result = []
            else:
                data = ws.range(f"A2:A{last_row}").value
                if not data:
                    result = []
                elif not isinstance(data, list):
                    # 단일 값 → 이름 1명 (이메일 없음)
                    result = [str(data)] if data else []
                else:
                    # 짝수 인덱스(0, 2, 4...) = 이름 행
                    result = [str(data[i]) for i in range(0, len(data), 2) if data[i]]
        except Exception:
            result = []
        _cache['managers'] = result
        return result
```

### 2-2. `read_manager_emails()` — 신규 함수 추가

```python
def read_manager_emails() -> dict[str, str]:
    """{이름: 이메일} 매핑 반환. 이메일 없는 담당자는 값이 빈 문자열."""
    cached = _cache.get('manager_emails')
    if cached is not None:
        return cached
    with _lock:
        cached = _cache.get('manager_emails')
        if cached is not None:
            return cached
        book = _get_book()
        try:
            ws = book.sheets["책임자"]
            last_row = ws.range("A1048576").end("up").row
            if last_row < 2:
                result = {}
            else:
                data = ws.range(f"A2:A{last_row}").value
                if not data:
                    result = {}
                elif not isinstance(data, list):
                    result = {str(data): ""} if data else {}
                else:
                    result = {}
                    for i in range(0, len(data), 2):
                        name  = str(data[i]).strip() if data[i] else ""
                        email = str(data[i + 1]).strip() if (i + 1 < len(data) and data[i + 1]) else ""
                        if name:
                            result[name] = email
        except Exception:
            result = {}
        _cache['manager_emails'] = result
        return result
```

### 2-3. 캐시 무효화 추가

`_CACHE_KEY_MAP`(또는 write 함수)에서 `"책임자"` 시트 변경 시 `manager_emails` 캐시도 무효화.

```python
# _write_sheet_raw 또는 _CACHE_KEY_MAP 에 추가
"책임자": ["managers", "manager_emails"],   # 기존: "managers" → 리스트로 확장
```

---

## 3. `server/settings_service.py` 수정

`DEFAULTS`에 fallback 이메일 및 발송 설정 추가.

```python
# 방문 예약 — 당직자 이메일 발송
"reservation_notice_enabled":        False,   # 자동 발송 ON/OFF
"reservation_notice_time":           "08:30", # 자동 발송 시각 (당직 시작 전)
"reservation_notice_fallback_email": "",      # 당직자 이메일 없을 때 대체 이메일
"reservation_notice_if_empty":       False,   # 예약 0건일 때도 발송할지
```

---

## 4. `server/main.py` 수정

### 4-1. 즉시 발송 엔드포인트

```
POST /api/reservations/send-daily-notice
Body: { "date": "2026-06-10" }  ← 생략 시 오늘 날짜
```

**처리 순서**:
1. `date` 파라미터 결정 (없으면 오늘)
2. `reservation_service.get_by_date(date)` 로 예약 목록 조회
3. `settings.reservation_notice_if_empty == False` 이고 예약 0건이면 조기 반환
4. 오늘 요일 → `schedule_service.load()[요일]` → 당직자 이름 목록
5. `xl_run(xl.read_manager_emails)` → `{이름: 이메일}` 매핑
6. 당직자 이름으로 이메일 조회
   - 이메일 있으면 → `to = 당직자 이메일`
   - 없으면 → `to = settings.reservation_notice_fallback_email`
7. `to`가 비어 있으면 에러 반환
8. Zapier 웹훅(`ZAPIER_EMAIL_WEBHOOK`)으로 POST

**Zapier 페이로드 구조**:
```json
{
  "type": "reservation_notice",
  "to": "duty@dmu.ac.kr",
  "duty_manager": "홍길동",
  "date": "2026-06-10",
  "total": 3,
  "reservations": [
    {
      "hour": 10,
      "time_label": "10:00~11:00",
      "name": "김철수",
      "student_id": "20210001",
      "department": "컴퓨터공학과",
      "email": "kim@dmu.ac.kr"
    },
    ...
  ]
}
```

### 4-2. APScheduler 스케줄 잡 추가 (자동 발송)

`lifespan`에 잡 등록:
```python
_scheduler.add_job(
    _reservation_notice_job,
    CronTrigger(hour=8, minute=30),
    id="reservation_notice",
    replace_existing=True,
)
```

`_reservation_notice_job()`:
```python
async def _reservation_notice_job():
    s = cfg.load()
    if not s.get("reservation_notice_enabled", False):
        return
    # POST /api/reservations/send-daily-notice 로직 공유 (함수 추출)
    await _do_send_reservation_notice(date=None)  # None = 오늘
```

`_reschedule_jobs()`에도 추가:
```python
h, m = _parse_hm(s.get("reservation_notice_time", "08:30"), 8, 30)
_scheduler.reschedule_job("reservation_notice", trigger=CronTrigger(hour=h, minute=m))
```

---

## 5. `rental-dashboard/src/pages/Settings.jsx` 수정

**방문 예약 섹션**에 추가:

```
┌─────────────────────────────────────────────────────┐
│  당직자 이메일 자동 발송          [Toggle ON/OFF]    │
│  당일 방문 예약 목록을 당직자에게 이메일로 발송      │
│  ─────────────────────────────────────────────────  │
│  발송 시각  [08:30]                                  │
│  대체 이메일  [________________]                     │
│    └ 당직자 이메일 미등록 시 사용                    │
│  예약 0건일 때도 발송  [Toggle]                      │
│  [즉시 발송]  ← 버튼                                │
└─────────────────────────────────────────────────────┘
```

---

## 6. Zapier 웹훅 처리

기존 `ZAPIER_EMAIL_WEBHOOK`을 재사용하거나, 예약 발송 전용 웹훅을 별도 설정.  
Zapier에서 `type == "reservation_notice"` 필드로 분기 처리:

```
Trigger: Webhooks by Zapier — Catch Hook (새 Zap)
  또는 기존 이메일 웹훅에 Filter 추가 (type 값으로 분기)

Action: Email by Zapier
  To: {{to}}
  Subject: "[빌려드립니다] {{date}} 방문 예약 목록"
  Body:
    안녕하세요, {{duty_manager}} 담당자님.
    오늘({{date}}) 방문 예약 현황을 안내드립니다.

    총 {{total}}건

    {{reservations 순회}}
    - {{time_label}} | {{name}} ({{student_id}}, {{department}})
      이메일: {{email}}
    {{/reservations}}
```

---

## 수정 파일 요약

| 파일 | 작업 |
|------|------|
| Excel "책임자" 시트 | 이름 아래행에 이메일 직접 입력 (엑셀 파일 수동 편집) |
| `server/excel_service.py` | `read_managers()` stride=2 수정, `read_manager_emails()` 신규, 캐시 무효화 확장 |
| `server/settings_service.py` | `reservation_notice_*` 키 4개 추가 |
| `server/main.py` | `POST /api/reservations/send-daily-notice` 추가, 스케줄 잡 추가 |
| `rental-dashboard/src/pages/Settings.jsx` | 당직자 발송 설정 UI 추가 |
| Zapier | 예약 목록 이메일 Zap 구성 (신규 또는 기존 분기) |

---

## 구현 순서 (권장)

1. Excel "책임자" 시트에 이메일 수동 입력 (기획 선행)
2. `excel_service.py` — `read_managers()` 수정 + `read_manager_emails()` 추가
3. `settings_service.py` — DEFAULTS 키 추가
4. `main.py` — 엔드포인트 + 스케줄 잡
5. `Settings.jsx` — UI
6. Zapier Zap 구성 및 테스트

> ⚠️ **주의**: `read_managers()` 수정 후 기존 책임자 시트에 이메일 행이 없으면  
> 모든 담당자가 stride=2로 읽혀 절반만 표시됨.  
> **엑셀 파일 수정(이메일 행 추가)과 `read_managers()` 코드 수정을 동시에 배포**해야 함.
