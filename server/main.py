from fastapi import FastAPI, HTTPException, Request, Header
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from pydantic import BaseModel
from typing import Optional
from collections import deque
from concurrent.futures import ThreadPoolExecutor
import asyncio
import json
from datetime import datetime

import httpx
import re as _re
from datetime import timedelta
from contextlib import asynccontextmanager
from apscheduler.schedulers.asyncio import AsyncIOScheduler
from apscheduler.triggers.cron import CronTrigger
import excel_service as xl
import pending_service as ps
import rejected_service as rs
import email_template as et
import schedule_service as sched
import settings_service as cfg
import escalation_service as esc
from config import CORS_ORIGINS, WEBHOOK_SECRET, ZAPIER_EMAIL_WEBHOOK

# xlwings COM 객체는 스레드 고정(thread-affine).
# 단일 스레드 executor를 사용해 모든 Excel 작업을 같은 스레드에서 실행.
_xl_executor = ThreadPoolExecutor(max_workers=1, thread_name_prefix="xl_worker")

async def xl_run(func, *args):
    """Excel 함수를 전용 단일 스레드에서 실행 (COM 스레드 안전성 보장)."""
    loop = asyncio.get_event_loop()
    return await loop.run_in_executor(_xl_executor, func, *args)

_webhook_log: deque = deque(maxlen=20)
_sse_clients: set[asyncio.Queue] = set()


async def _broadcast(event: str, data: dict):
    """Push an SSE event to all connected browser clients."""
    msg = f"event: {event}\ndata: {json.dumps(data, ensure_ascii=False)}\n\n"
    dead = set()
    for q in _sse_clients:
        try:
            q.put_nowait(msg)
        except asyncio.QueueFull:
            dead.add(q)
    _sse_clients.difference_update(dead)

_scheduler = AsyncIOScheduler(timezone="Asia/Seoul")


async def _scheduled_email_job():
    """매일 18:00 자동 실행 — 설정이 ON일 때만 이메일 발송."""
    if not cfg.load().get("auto_email_enabled", False):
        return
    try:
        rentals = await xl_run(xl.read_all_rentals)
        active  = [r for r in rentals if not r.get("status")]
        recipients = [p for p in (_build_email_payload(r) for r in active) if p]
        if not recipients:
            return
        async with httpx.AsyncClient(timeout=15) as client:
            await client.post(ZAPIER_EMAIL_WEBHOOK, json={"recipients": recipients})
    except Exception as e:
        print(f"[auto email] 오류: {e}")


async def _auto_mark_overdue_job():
    """매일 18:40 — 당일 마감인데 아직 반납 안 한 항목을 X(미반납) 처리."""
    try:
        updated = await xl_run(xl.sync_overdue)
        if updated:
            print(f"[18:40 auto X] {updated}건 미반납 처리됨")
    except Exception as e:
        print(f"[18:40 auto X] 오류: {e}")


@asynccontextmanager
async def lifespan(app):
    _scheduler.add_job(
        _scheduled_email_job,
        CronTrigger(hour=18, minute=0),
        id="daily_return_email",
        replace_existing=True,
    )
    _scheduler.add_job(
        _auto_mark_overdue_job,
        CronTrigger(hour=18, minute=40),
        id="auto_mark_overdue",
        replace_existing=True,
    )
    _scheduler.start()
    yield
    _scheduler.shutdown(wait=False)


app = FastAPI(title="한울타리 빌려드립니다 API", version="1.0.0", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=CORS_ORIGINS,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# ---------- Google Form 필드 매핑 (고정) ----------
# 구글 폼 순서: 학부 → 학과 → 학번 → 이름 → 전화번호 → 이메일
#              → 사용물품1 → 사용물품2 → 사용물품3 → 사용물품4 → 동의

PERSONAL_FIELDS = {
    "5b4f0ae6": "college",      # 학부
    "2ced0d39": "department",   # 학과
    "6081e5d8": "studentId",    # 학번
    "07a8f2c7": "name",         # 이름
    "5a65d399": "phone",        # 전화번호
    "30eee1a8": "email",        # 이메일
    "686a05e8": "consent",      # 개인정보 수집 동의
}

# 사용 물품 1~4 — 선택하지 않은 슬롯은 body에 키 자체가 없음
ITEM_KEYS = [
    "49b7e11e",  # 사용 물품 1
    "4da36ab8",  # 사용 물품 2
    "12690681",  # 사용 물품 3
    "7dd62d63",  # 사용 물품 4
]

METADATA_KEYS = {"responseId", "createTime", "lastSubmittedTime", "id"}


def parse_webhook_body(body: dict) -> dict:
    """구글 폼 웹훅 body를 파싱하여 개인정보와 물품 목록을 반환."""
    info = {}
    for key, col in PERSONAL_FIELDS.items():
        val = body.get(key)
        if val:
            info[col] = str(val).strip()

    # createTime → 날짜 (없으면 오늘)
    raw_time = body.get("createTime") or body.get("lastSubmittedTime")
    info["date"] = raw_time[:10] if raw_time else datetime.today().strftime("%Y-%m-%d")

    # 물품 1~4 순서대로 — 있는 것만 수집
    items = []
    for key in ITEM_KEYS:
        val = body.get(key)
        if val and str(val).strip():
            items.append(str(val).strip())

    info["items"] = items
    return info


# ---------- Models ----------

class RentalStatusUpdate(BaseModel):
    status: str
    notes: Optional[str] = None
    deposit: Optional[int] = None
    idType: Optional[str] = None
    manager: Optional[str] = None


class NewRental(BaseModel):
    date: Optional[str] = None
    college: Optional[str] = ""
    department: Optional[str] = ""
    studentId: Optional[str] = ""
    name: str
    phone: Optional[str] = ""
    itemName: str
    itemCode: Optional[str] = ""
    manager: Optional[str] = ""
    status: Optional[str] = ""
    notes: Optional[str] = ""


# ---------- Rental endpoints ----------

@app.get("/api/rentals")
async def get_rentals():
    try:
        return await xl_run(xl.read_all_rentals)
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.post("/api/rentals")
async def create_rental(rental: NewRental):
    try:
        data = rental.model_dump()
        if not data.get("date"):
            data["date"] = datetime.today().strftime("%Y-%m-%d")
        return await xl_run(xl.append_rental, data)
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.patch("/api/rentals/{rental_id}/status")
async def update_status(rental_id: int, body: RentalStatusUpdate):
    notes = body.notes
    if body.deposit is not None or body.idType or body.manager:
        parts = []
        if body.deposit is not None:
            parts.append(f"보증금: {'없음' if body.deposit == 0 else f'{body.deposit:,}원'}")
        if body.idType:
            parts.append(f"신분증: {body.idType}")
        if body.manager:
            parts.append(f"담당자: {body.manager}")
        if body.notes:
            parts.append(body.notes)
        notes = " | ".join(parts) if parts else body.notes

    success = await xl_run(xl.update_rental_status, rental_id, body.status, notes)
    if not success:
        raise HTTPException(status_code=404, detail="Rental not found")
    return {"ok": True, "id": rental_id, "status": body.status, "notes": notes}


# ---------- Inventory & managers ----------

@app.patch("/api/rentals/{rental_id}/codes")
async def update_codes(rental_id: int, request: Request):
    """승인 시 물품번호(itemCode1~4) 업데이트."""
    body = await request.json()
    allowed = {"itemCode1", "itemCode2", "itemCode3", "itemCode4", "manager"}
    fields = {k: v for k, v in body.items() if k in allowed}
    success = await xl_run(xl.update_rental, rental_id, fields)
    if not success:
        raise HTTPException(status_code=404, detail="Rental not found")
    return {"ok": True}


@app.patch("/api/rentals/{rental_id}/restore")
async def restore_rental(rental_id: int):
    """반납된(O/△) 항목을 대여중으로 복구.
    - 현재 시각 < 마감 시각 → '' (대여중)
    - 현재 시각 >= 마감 시각 → 'X' (미반납)
    """
    rentals = await xl_run(xl.read_all_rentals)
    rental  = next((r for r in rentals if r.get("id") == rental_id), None)
    if not rental:
        raise HTTPException(status_code=404, detail="Rental not found")

    deadline   = xl._calc_deadline(
        rental.get("date", ""),
        [rental.get(f"item{i}", "") for i in range(1, 5)],
    )
    new_status = "X" if datetime.now() > deadline else ""

    success = await xl_run(xl.update_rental_status, rental_id, new_status, None)
    if not success:
        raise HTTPException(status_code=404, detail="Update failed")
    return {"ok": True, "status": new_status}


@app.post("/api/rentals/sync-overdue")
async def sync_overdue():
    """마감 초과 대여를 X로 업데이트. 프론트엔드에서 주기적으로 호출."""
    try:
        updated = await xl_run(xl.sync_overdue)
        return {"ok": True, "updated": updated}
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.delete("/api/rentals/all")
async def clear_rentals():
    try:
        deleted = await xl_run(xl.clear_all_rentals)
        return {"ok": True, "deleted": deleted}
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


# ---------- SSE — real-time push to dashboard ----------

@app.get("/api/events")
async def sse(request: Request):
    queue: asyncio.Queue = asyncio.Queue(maxsize=50)
    _sse_clients.add(queue)

    async def generator():
        try:
            yield "event: connected\ndata: {}\n\n"
            while True:
                if await request.is_disconnected():
                    break
                try:
                    msg = await asyncio.wait_for(queue.get(), timeout=25)
                    yield msg
                except asyncio.TimeoutError:
                    yield ": keepalive\n\n"   # prevent proxy timeout
        finally:
            _sse_clients.discard(queue)

    return StreamingResponse(
        generator(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


@app.get("/api/items")
async def get_items():
    try:
        return await xl_run(xl.read_items)
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.get("/api/managers")
async def get_managers():
    try:
        return await xl_run(xl.read_managers)
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


# ---------- 설정 ----------

@app.get("/api/settings")
def get_settings():
    return cfg.load()


@app.put("/api/settings")
async def update_settings(request: Request):
    body = await request.json()
    cfg.save(body)
    return {"ok": True}


# ---------- 자동 승인 ----------

def _strip(name: str) -> str:
    return _re.sub(r'\s*\(.*?\)\s*$', '', name).strip() if name else ""


def _get_available_codes(item_name: str, items: dict, rented: set) -> list:
    """서버 사이드 재고 코드 조회 (ApprovalModal과 동일 로직)."""
    base  = _strip(item_name)
    paren = (item_name[item_name.find('(')+1:item_name.find(')')] if '(' in item_name else "").lower()
    cat   = next(
        (c for c in items if _strip(c) == base or base in _strip(c) or _strip(c) in base),
        None,
    )
    if not cat:
        return []
    codes = items[cat]
    if paren:
        if '8pin' in paren or '8핀' in paren:
            filtered = [c for c in codes if c.lower().startswith('8pin')]
        elif 'type c' in paren or 'ctype' in paren:
            filtered = [c for c in codes if c.lower().startswith('ctype')]
        else:
            filtered = codes
        if filtered:
            codes = filtered
    return [c for c in codes if c not in rented]


async def try_auto_approve(pending_data: dict) -> dict | None:
    """
    자동 승인 시도.
    문제 없으면 엑셀에 저장 후 결과 dict 반환.
    자동 승인 불가면 None 반환.
    """
    if not cfg.load().get("auto_approve", False):
        return None

    student_id = str(pending_data.get("studentId", "")).strip()

    # 1) 과거 대여 이력 조회
    rentals = await xl_run(xl.read_all_rentals)
    history = [r for r in rentals if str(r.get("studentId", "")).strip() == student_id]
    if any(r.get("status") in ("X", "△") for r in history):
        return None   # 미반납·지각 이력 있음

    # 2) 지각 목록 확인
    late_list = await xl_run(xl.read_late_list)
    if any(str(e.get("studentId", "")).strip() == student_id for e in late_list):
        return None

    # 3) 가용 코드 자동 배정
    items_map = await xl_run(xl.read_items)
    rented_codes: set = {
        r.get(f"itemCode{i}", "")
        for r in rentals if r.get("status") not in ("O", "△", "거절")
        for i in range(1, 5)
        if r.get(f"itemCode{i}")
    }

    codes = {}
    for slot in range(1, 5):
        raw_name = pending_data.get(f"item{slot}", "")
        if not raw_name:
            continue
        available = _get_available_codes(raw_name, items_map, rented_codes)
        if available:
            code = available[0]
            codes[f"itemCode{slot}"] = code
            rented_codes.add(code)   # 같은 신청 내 중복 방지
        else:
            codes[f"itemCode{slot}"] = ""

    # 4) 우산 분리 후 엑셀 저장
    def build_rental(pairs):
        r = {
            **pending_data,
            "manager": "",
            "status":  "",
            "notes":   "자동 승인",
        }
        for i in range(1, 5):
            r[f"item{i}"]     = _strip(pairs[i-1][0]) if i <= len(pairs) else ""
            r[f"itemCode{i}"] = pairs[i-1][1]         if i <= len(pairs) else ""
        return r

    item_code_pairs = [
        (_strip(pending_data.get(f"item{s}", "")), codes.get(f"itemCode{s}", ""))
        for s in range(1, 5)
        if pending_data.get(f"item{s}", "")
    ]
    umbrella = [(n, c) for n, c in item_code_pairs if "우산" in n]
    regular  = [(n, c) for n, c in item_code_pairs if "우산" not in n]

    rows = []
    if regular:  rows.append(build_rental(regular))
    if umbrella: rows.append(build_rental(umbrella))
    if not rows: rows.append(build_rental(item_code_pairs))

    saved_ids = []
    for row in rows:
        result = await xl_run(xl.append_rental, row)
        saved_ids.append(result["id"])

    return {"rental_ids": saved_ids, "student_id": student_id}


# ---------- Zapier webhook ----------

@app.post("/api/webhook/zapier")
async def zapier_webhook(request: Request, x_webhook_secret: Optional[str] = Header(None)):
    if WEBHOOK_SECRET and x_webhook_secret != WEBHOOK_SECRET:
        raise HTTPException(status_code=403, detail="Invalid webhook secret")

    raw = await request.body()
    try:
        body = json.loads(raw)
    except Exception:
        raise HTTPException(status_code=400, detail="Invalid JSON body")

    parsed = parse_webhook_body(body)
    items = parsed.pop("items", [])

    # 엑셀에 바로 쓰지 않고 승인 대기 목록(pending.json)에만 저장
    pending_data = {
        "date":       parsed.get("date", datetime.today().strftime("%Y-%m-%d")),
        "college":    parsed.get("college", ""),
        "department": parsed.get("department", ""),
        "studentId":  parsed.get("studentId", ""),
        "name":       parsed.get("name", ""),
        "phone":      parsed.get("phone", ""),
        "email":      parsed.get("email", ""),
        "item1":      items[0] if len(items) > 0 else "",
        "item2":      items[1] if len(items) > 1 else "",
        "item3":      items[2] if len(items) > 2 else "",
        "item4":      items[3] if len(items) > 3 else "",
    }

    # pending에 저장만 — 판단은 Zapier+ChatGPT가 별도 엔드포인트로 처리
    pending_id = ps.add(pending_data)
    return {
        "ok":         True,
        "pending_id": pending_id,
        "name":       pending_data.get("name", ""),
        "student_id": pending_data.get("studentId", ""),
        "items":      [i for i in items if i],
    }


# ---------- Zapier AI 에이전트용 엔드포인트 ----------

@app.get("/api/rental-history")
async def rental_history(studentId: str):
    """
    Zapier가 ChatGPT에게 넘길 대여 이력 요약.
    회차별 상세 내역 포함.
    """
    rentals  = await xl_run(xl.read_all_rentals)
    late_lst = await xl_run(xl.read_late_list)

    sid = str(studentId).strip()

    # 날짜순 정렬 → 회차 부여
    history = sorted(
        [r for r in rentals if str(r.get("studentId", "")).strip() == sid],
        key=lambda r: r.get("date", ""),
    )
    total   = len(history)
    late_entries = [e for e in late_lst if str(e.get("studentId", "")).strip() == sid]
    in_late      = len(late_entries) > 0

    # 회차별 상세 분류
    def item_label(r):
        items = [r.get(f"item{i}", "") for i in range(1, 5) if r.get(f"item{i}", "")]
        return "·".join(items) if items else "품목미상"

    late_cases       = []   # [(회차, 품목), ...]
    unreturned_cases = []
    for idx, r in enumerate(history, 1):
        status = r.get("status", "")
        if status == "△":
            late_cases.append((idx, item_label(r)))
        elif status == "X":
            unreturned_cases.append((idx, item_label(r)))

    # 자연어 summary 구성
    parts = [f"총 {total}회 대여"]

    if late_cases:
        detail = "·".join(f"{n}회차({item})" for n, item in late_cases)
        parts.append(f"{detail} 지각 반납")

    if unreturned_cases:
        detail = "·".join(f"{n}회차({item})" for n, item in unreturned_cases)
        parts.append(f"{detail} 미반납")

    if in_late:
        for e in late_entries:
            note = e.get("notes", "").strip()
            memo = f" ({note})" if note else ""
            parts.append(f"지각 목록 등록됨{memo}")

    summary = " / ".join(parts)
    if not late_cases and not unreturned_cases and not in_late:
        summary += " / 문제 없음"

    recommendation = "APPROVE" if (not late_cases and not unreturned_cases and not in_late) else "REVIEW"

    return {
        "student_id":       sid,
        "total_rentals":    total,
        "late_cases":       late_cases,
        "unreturned_cases": unreturned_cases,
        "in_late_list":     in_late,
        "late_list_notes":  [e.get("notes", "") for e in late_entries if e.get("notes", "")],
        "summary":          summary,
        "recommendation":   recommendation,
    }


@app.post("/api/pending/{pending_id}/auto-approve")
async def zapier_auto_approve(pending_id: str, request: Request):
    """
    Zapier+ChatGPT가 항상 이 엔드포인트를 호출.
    Body: { "reason": "..." }
    - auto_approve ON  → 자동 승인 후 SSE auto_approved
    - auto_approve OFF → 수동 검토 모달로 보내되 AI 이유 포함 (SSE new_rental)
    """
    raw = await request.body()
    try:
        body = json.loads(raw) if raw else {}
    except Exception:
        body = {}
    reason = body.get("reason", "")

    # auto_approve 가 OFF 면 → 모달 팝업으로만 전달
    if not cfg.load().get("auto_approve", False):
        pending_list = ps.get_all()
        rental = next((r for r in pending_list if r.get("pending_id") == pending_id), None)
        if rental is None:
            raise HTTPException(status_code=404, detail="Pending not found")
        items = [rental.get(f"item{i}", "") for i in range(1, 5) if rental.get(f"item{i}")]
        await _broadcast("new_rental", {**rental, "items": items, "ai_reason": reason})
        return {"ok": True, "action": "notify", "reason": reason}

    rental_data = ps.remove(pending_id)
    if rental_data is None:
        raise HTTPException(status_code=404, detail="Pending not found")
    rental_data.pop("pending_id", None)

    # 가용 코드 자동 배정
    items_map = await xl_run(xl.read_items)
    rentals   = await xl_run(xl.read_all_rentals)
    rented: set = {
        r.get(f"itemCode{i}", "")
        for r in rentals if r.get("status") not in ("O", "△", "거절")
        for i in range(1, 5) if r.get(f"itemCode{i}")
    }

    codes = {}
    for slot in range(1, 5):
        raw = rental_data.get(f"item{slot}", "")
        if not raw: continue
        avail = _get_available_codes(raw, items_map, rented)
        code = avail[0] if avail else ""
        codes[f"itemCode{slot}"] = code
        if code: rented.add(code)

    def build(pairs):
        r = {**rental_data, "manager": "", "status": "", "notes": "자동 승인"}
        for i in range(1, 5):
            r[f"item{i}"]     = _strip(pairs[i-1][0]) if i <= len(pairs) else ""
            r[f"itemCode{i}"] = pairs[i-1][1]         if i <= len(pairs) else ""
        return r

    pairs    = [(_strip(rental_data.get(f"item{s}", "")), codes.get(f"itemCode{s}", ""))
                for s in range(1, 5) if rental_data.get(f"item{s}", "")]
    umbrella = [(n, c) for n, c in pairs if "우산" in n]
    regular  = [(n, c) for n, c in pairs if "우산" not in n]
    rows     = ([build(regular)] if regular else []) + ([build(umbrella)] if umbrella else [])
    if not rows: rows = [build(pairs)]

    saved_ids = []
    try:
        for row in rows:
            row["notes"] = f"자동 승인 | {reason}"
            result = await xl_run(xl.append_rental, row)
            saved_ids.append(result["id"])
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

    await _broadcast("auto_approved", {
        **rental_data,
        "rental_ids": saved_ids,
        "reason":     reason,
        "items": [rental_data.get(f"item{i}", "") for i in range(1, 5) if rental_data.get(f"item{i}")],
    })
    return {"ok": True, "rental_ids": saved_ids, "reason": reason}


@app.post("/api/pending/{pending_id}/notify")
async def zapier_notify_review(pending_id: str, request: Request):
    """
    Zapier+ChatGPT가 수동 검토 결정했을 때 호출.
    Body: { "reason": "..." }
    대시보드에 new_rental SSE를 보내 승인 모달을 띄운다.
    """
    body = await request.json()
    reason = body.get("reason", "")

    pending_list = ps.get_all()
    rental = next((r for r in pending_list if r.get("pending_id") == pending_id), None)
    if rental is None:
        raise HTTPException(status_code=404, detail="Pending not found")

    items = [rental.get(f"item{i}", "") for i in range(1, 5) if rental.get(f"item{i}")]
    await _broadcast("new_rental", {**rental, "items": items, "ai_reason": reason})
    return {"ok": True}


# ---------- Pending (승인 대기) ----------

@app.get("/api/pending")
def get_pending():
    return ps.get_all()


@app.post("/api/pending/{pending_id}/approve")
async def approve_pending(pending_id: str, request: Request):
    """승인: pending에서 제거 후 엑셀에 기록."""
    body = await request.json()

    rental_data = ps.remove(pending_id)
    if rental_data is None:
        raise HTTPException(status_code=404, detail="Pending rental not found")
    rental_data.pop("pending_id", None)

    # 승인 데이터 병합 (물품번호, 담당자, 메모)
    deposit    = body.get("deposit", 0)
    id_type    = body.get("idType", "")
    manager    = body.get("manager", "")
    codes      = body.get("codes", {})
    notes = " | ".join(filter(None, [
        f"보증금: {'없음' if not deposit else f'{int(deposit):,}원'}",
        f"신분증: {id_type}" if id_type else "",
        f"담당자: {manager}" if manager else "",
    ]))

    import re
    def strip_paren(name: str) -> str:
        return re.sub(r'\s*\(.*?\)\s*$', '', name).strip() if name else ""

    # 물품-코드 쌍 구성 (괄호 제거 후)
    item_code_pairs = []
    for slot in range(1, 5):
        name = strip_paren(rental_data.get(f"item{slot}", ""))
        code = codes.get(f"itemCode{slot}", "")
        if name:
            item_code_pairs.append((name, code))

    # 우산 / 일반 품목 분리
    umbrella = [(n, c) for n, c in item_code_pairs if "우산" in n]
    regular  = [(n, c) for n, c in item_code_pairs if "우산" not in n]

    def build_rental(pairs: list) -> dict:
        """pairs → 최대 4슬롯 rental dict"""
        r = {
            **rental_data,
            "manager": manager,
            "status":  "",
            "notes":   notes,
        }
        for i in range(1, 5):
            r[f"item{i}"]     = pairs[i - 1][0] if i <= len(pairs) else ""
            r[f"itemCode{i}"] = pairs[i - 1][1] if i <= len(pairs) else ""
        return r

    # 저장할 행 목록 결정
    # 우산 없음 → 1행 / 우산만 → 1행 / 우산+일반 → 2행 (일반 먼저, 우산 나중)
    rows_to_save = []
    if regular:
        rows_to_save.append(build_rental(regular))
    if umbrella:
        rows_to_save.append(build_rental(umbrella))
    if not rows_to_save:
        rows_to_save.append(build_rental(item_code_pairs))  # 빈 신청 방어

    try:
        saved_ids = []
        for row in rows_to_save:
            result = await xl_run(xl.append_rental, row)
            saved_ids.append(result["id"])
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

    return {"ok": True, "rental_ids": saved_ids, "rows": len(saved_ids)}


@app.post("/api/pending/{pending_id}/reject")
async def reject_pending(pending_id: str, request: Request):
    """거절: pending에서 제거 + rejected.json에 사유 포함 로그 저장."""
    body = await request.json()
    reason = body.get("reason", "")

    found = ps.remove(pending_id)
    if found is None:
        raise HTTPException(status_code=404, detail="Pending rental not found")

    rs.add(found, reason)
    return {"ok": True}


@app.get("/api/rejected")
def get_rejected():
    return rs.get_all()


@app.delete("/api/rejected/{pending_id}")
def delete_rejected(pending_id: str):
    rs.remove(pending_id)
    return {"ok": True}


# ---------- Webhook debug ----------

@app.post("/api/webhook/debug")
async def webhook_debug(request: Request):
    raw = await request.body()
    try:
        body = json.loads(raw)
    except Exception:
        try:
            from urllib.parse import parse_qs
            parsed_qs = parse_qs(raw.decode("utf-8", errors="replace"))
            body = {k: v[0] if len(v) == 1 else v for k, v in parsed_qs.items()}
        except Exception:
            body = {"raw": raw.decode("utf-8", errors="replace")}

    # 각 키에 역할 주석 달기
    annotated = {}
    for k, v in body.items():
        if k in METADATA_KEYS:
            role = "metadata"
        elif k in PERSONAL_FIELDS:
            role = f"개인정보:{PERSONAL_FIELDS[k]}"
        elif k in ITEM_KEYS:
            slot = ITEM_KEYS.index(k) + 1
            role = f"사용물품{slot}"
        else:
            role = "unknown"
        annotated[k] = {"value": v, "role": role}

    parsed = parse_webhook_body(body) if isinstance(body, dict) else {}
    entry = {
        "received_at": datetime.now().isoformat(),
        "body": body,
        "annotated": annotated,
        "parsed": {**parsed, "items": parsed.get("items", [])},
    }
    _webhook_log.appendleft(entry)

    return {
        "ok": True,
        "parsed": entry["parsed"],
        "annotated": annotated,
    }


@app.get("/api/webhook/debug/log")
def get_webhook_log():
    return list(_webhook_log)


@app.delete("/api/webhook/debug/log")
def clear_webhook_log():
    _webhook_log.clear()
    return {"ok": True}


# ---------- 지각 목록 ----------

@app.get("/api/late-list")
async def get_late_list():
    try:
        return await xl_run(xl.read_late_list)
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.post("/api/late-list")
async def add_late(request: Request):
    body = await request.json()
    try:
        await xl_run(xl.add_to_late_list, body)
        return {"ok": True}
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.patch("/api/late-list/{excel_row}")
async def update_late(excel_row: int, request: Request):
    body = await request.json()
    try:
        ok = await xl_run(xl.update_late_entry, excel_row, body)
        if not ok:
            raise HTTPException(status_code=404, detail="Row not found")
        return {"ok": True}
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.delete("/api/late-list/{excel_row}")
async def delete_late(excel_row: int):
    try:
        ok = await xl_run(xl.delete_from_late_list, excel_row)
        if not ok:
            raise HTTPException(status_code=404, detail="Row not found")
        return {"ok": True}
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


# ---------- 이메일 일괄 발송 ----------

def _build_email_payload(rental: dict) -> dict | None:
    """대여 항목 1건의 Zapier 이메일 웹훅 payload 생성."""
    email = rental.get("email", "")
    if not email:
        return None

    items_str = ", ".join(filter(None, [
        f"{rental.get('item1','')} ({rental.get('itemCode1','')})" if rental.get('item1') else "",
        f"{rental.get('item2','')} ({rental.get('itemCode2','')})" if rental.get('item2') else "",
        f"{rental.get('item3','')} ({rental.get('itemCode3','')})" if rental.get('item3') else "",
        f"{rental.get('item4','')} ({rental.get('itemCode4','')})" if rental.get('item4') else "",
    ]))
    items_str = items_str.replace(" ()", "")  # 코드 없는 경우 괄호 제거

    # 마감 시각 계산 (우산 포함 시 익일 18:30)
    from datetime import datetime, timedelta
    has_umbrella = any("우산" in (rental.get(f"item{i}", "") or "") for i in range(1, 5))
    try:
        rental_dt = datetime.strptime(rental.get("date", ""), "%Y-%m-%d")
        deadline_dt = rental_dt + timedelta(days=1 if has_umbrella else 0)
        deadline_str = f"{deadline_dt.strftime('%m/%d')} 18:30까지" + (" (익일)" if has_umbrella else "")
    except Exception:
        deadline_str = "당일 18:30까지"

    manager = rental.get("manager", "")
    notes   = rental.get("notes", "")

    body = et.BODY.format(
        name=rental.get("name", ""),
        items=items_str,
        deadline=deadline_str,
        manager=manager,
        notes=notes,
    )

    return {
        "to":       email,
        "subject":  et.SUBJECT,
        "name":     rental.get("name", ""),
        "items":    items_str,
        "deadline": deadline_str,
        "manager":  manager,
        "body":     body,
        "rental_id": rental.get("id"),
    }


@app.post("/api/email/send-return-notice")
async def send_return_notice(request: Request):
    """
    대여중 인원에게 반납 안내 이메일 발송.
    Body: { "rental_ids": [1, 2, ...] }  ← 특정 인원
          { "all": true }                 ← 전체
    """
    body = await request.json()

    rentals = await xl_run(xl.read_all_rentals)
    active  = [r for r in rentals if not r.get("status")]  # 대여중 = status 빈칸

    if body.get("all"):
        targets = active
    else:
        ids = set(body.get("rental_ids", []))
        targets = [r for r in active if r.get("id") in ids]

    if not targets:
        return {"ok": True, "sent": 0, "skipped": 0, "reason": "대상 없음"}

    # 수신자 목록 구성 (이메일 없는 항목 제외)
    recipients = []
    skipped = 0
    for rental in targets:
        payload = _build_email_payload(rental)
        if payload is None:
            skipped += 1
        else:
            recipients.append(payload)

    if not recipients:
        return {"ok": True, "sent": 0, "skipped": skipped, "reason": "이메일 주소 없음"}

    # Zapier로 한 번에 전송 — Zapier에서 Looping by Zapier로 recipients 순회
    try:
        async with httpx.AsyncClient(timeout=15) as client:
            resp = await client.post(
                ZAPIER_EMAIL_WEBHOOK,
                json={"recipients": recipients},
            )
            resp.raise_for_status()
    except Exception as e:
        return {"ok": False, "sent": 0, "skipped": skipped, "error": str(e)}

    return {"ok": True, "sent": len(recipients), "skipped": skipped}


# ---------- 당직 시간표 ----------

@app.get("/api/schedule")
def get_schedule():
    return sched.load()


@app.put("/api/schedule")
async def update_schedule(request: Request):
    body = await request.json()
    sched.save(body)
    return {"ok": True}


# ---------- 연체 에스컬레이션 ----------

def _rental_deadline(rental: dict) -> datetime:
    items = [rental.get(f"item{i}", "") for i in range(1, 5)]
    return xl._calc_deadline(rental.get("date", ""), items)


def _days_overdue(rental: dict) -> float:
    dl = _rental_deadline(rental)
    if dl == datetime.max:
        return 0.0
    delta = datetime.now() - dl
    return max(0.0, delta.total_seconds() / 86400)



def _get_overdue_rentals(rentals: list) -> list:
    """X 상태 + 마감 초과 미sync 항목 모두 반환."""
    now = datetime.now()
    result = []
    for r in rentals:
        status = r.get('status', '')
        if status == 'X':
            result.append(r)
        elif status == '' and r.get('itemCode1'):
            if now > _rental_deadline(r):
                result.append(r)
    return result

_STAGE_TONE = {
    1: "친절하고 부드럽게. 혹시 깜빡하셨는지 묻는 느낌.",
    2: "정중하지만 단호하게. 즉각적인 반납을 요청하는 느낌.",
    3: "공식적이고 엄중하게. 미반납 지속 시 서비스 이용이 제한될 수 있음을 명시.",
}


def _to_email_payload(rental: dict, stage: int, days: float) -> dict:
    items_str = ", ".join(filter(None, [
        f"{rental.get(f'item{i}','')} ({rental.get(f'itemCode{i}','')})"
        if rental.get(f"item{i}") else ""
        for i in range(1, 5)
    ])).replace(" ()", "")
    dl = _rental_deadline(rental)
    deadline_str = dl.strftime("%m/%d %H:%M") if dl != datetime.max else "-"
    return {
        "rental_id":    rental.get("id"),
        "stage":        stage,
        "stage_tone":   _STAGE_TONE.get(stage, ""),   # ChatGPT 프롬프트용 톤 힌트
        "days_overdue": round(days, 1),
        "name":         rental.get("name", ""),
        "email":        rental.get("email", ""),
        "phone":        rental.get("phone", ""),
        "student_id":   rental.get("studentId", ""),
        "department":   rental.get("department", ""),
        "items":        items_str,
        "deadline":     deadline_str,
        "manager":      rental.get("manager", ""),
    }


@app.get("/api/escalation/pending")
async def escalation_pending(stage: int = 1):
    """
    Zapier Schedule 트리거 → 해당 stage 알림을 보내야 할 대상자 목록 반환.
    이미 발송된 건은 제외 (escalation_log.json 기준).

    stage 1 : 당일 연체 (0~1일 미만 초과) — 18:40 트리거
    stage 2 : 1일 이상 ~ 3일 미만 초과   — 다음날 09:00 트리거
    stage 3 : 3일 이상 초과              — 매일 09:00 트리거
    """
    setting_key = f"escalation_stage{stage}_enabled"
    if not cfg.load().get(setting_key, False):
        return []   # OFF → 빈 목록 반환 (Zapier Filter로 처리)

    rentals = await xl_run(xl.read_all_rentals)
    overdue = _get_overdue_rentals(rentals)

    result = []
    for r in overdue:
        rid  = r.get("id")
        days = _days_overdue(r)

        # 단계별 초과 일수 범위
        in_stage = (
            (stage == 1 and 0 <= days < 1) or
            (stage == 2 and 1 <= days < 3) or
            (stage == 3 and days >= 3)
        )
        if not in_stage:
            continue
        if esc.already_sent(rid, stage):
            continue
        if not r.get("email"):
            continue

        result.append(_to_email_payload(r, stage, days))

    return result


@app.get("/api/escalation/pending-multi")
async def escalation_pending_multi():
    """
    2단계 + 3단계를 합쳐서 반환 — 09:00 Zap 하나로 처리.
    각 항목에 stage_tone 필드 포함 → ChatGPT 프롬프트에 그대로 사용.
    두 단계 중 하나라도 OFF면 해당 단계는 제외.
    """
    rentals = await xl_run(xl.read_all_rentals)
    overdue = _get_overdue_rentals(rentals)
    settings = cfg.load()
    result = []

    for stage in (2, 3):
        if not settings.get(f"escalation_stage{stage}_enabled", False):
            continue
        for r in overdue:
            rid  = r.get("id")
            days = _days_overdue(r)
            in_stage = (
                (stage == 2 and 1 <= days < 3) or
                (stage == 3 and days >= 3)
            )
            if not in_stage:
                continue
            if esc.already_sent(rid, stage):
                continue
            if not r.get("email"):
                continue
            result.append(_to_email_payload(r, stage, days))

    return result


@app.post("/api/escalation/mark-sent")
async def escalation_mark_sent(request: Request):
    """
    Zapier가 이메일 발송 완료 후 호출 — 중복 발송 방지 기록.
    Body: { "rental_id": 5, "stage": 1 }
    또는 배열: [{ "rental_id": 5, "stage": 1 }, ...]
    """
    raw = await request.body()
    try:
        body = json.loads(raw) if raw else {}
    except Exception:
        body = {}
    items = body if isinstance(body, list) else ([body] if body else [])
    for item in items:
        rid   = item.get("rental_id")
        stage = item.get("stage")
        if rid is not None and stage is not None:
            esc.mark_sent(int(rid), int(stage))
    return {"ok": True, "marked": len(items)}


@app.get("/api/escalation/summary")
async def escalation_summary():
    """
    관리자 지정 이메일로 보낼 전체 연체자 목록.
    설정이 OFF면 빈 목록 반환.
    """
    if not cfg.load().get("escalation_summary_enabled", False):
        return {"enabled": False, "recipients": [], "total": 0}

    rentals = await xl_run(xl.read_all_rentals)
    overdue = _get_overdue_rentals(rentals)

    rows = []
    for r in overdue:
        days = _days_overdue(r)
        stage = 3 if days >= 3 else (2 if days >= 1 else 1)
        rows.append({**_to_email_payload(r, stage, days), "stage_label": f"{stage}단계"})

    rows.sort(key=lambda x: x["days_overdue"], reverse=True)

    # 관리자 수신 정보 포함
    settings = cfg.load()
    return {
        "enabled":       True,
        "summary_email": settings.get("escalation_summary_email", ""),
        "total":         len(rows),
        "recipients":    rows,
        # Zapier 이메일 본문용 텍스트 요약
        "body_text": (
            f"[연체자 현황] 총 {len(rows)}명\n\n" +
            "\n".join(
                f"- {r['name']} ({r['student_id']}) | {r['items']} | "
                f"{r['days_overdue']}일 초과 | {r['stage_label']}"
                for r in rows
            )
        ),
    }


@app.get("/api/inventory-status")
async def inventory_status():
    """
    Zapier/ChatGPT용 재고 현황 요약.
    코드 없이 카테고리별 수량만 반환 + 자연어 요약 포함.
    """
    try:
        items   = await xl_run(xl.read_items)
        rentals = await xl_run(xl.read_all_rentals)
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

    # 현재 대여 중인 코드 집합 (반납 완료·거절 제외)
    rented_codes: set[str] = set()
    for r in rentals:
        if r.get("status") in ("O", "△", "거절"):
            continue
        for i in range(1, 5):
            code = r.get(f"itemCode{i}", "")
            if code:
                rented_codes.add(code)

    # 카테고리별 수량 집계
    categories = []
    for name, codes in items.items():
        total     = len(codes)
        rented    = sum(1 for c in codes if c in rented_codes)
        available = total - rented
        categories.append({
            "name":      name,
            "total":     total,
            "available": available,
            "rented":    rented,
        })

    # ChatGPT가 읽기 쉬운 자연어 요약
    lines = ["[한울타리 총학생회 빌려드립니다 현재 재고 현황]\n"]
    for c in categories:
        status = "전체 대여중" if c["available"] == 0 else f"{c['available']}개 대여 가능"
        lines.append(f"• {c['name']}: 전체 {c['total']}개 / {status} (대여중 {c['rented']}개)")

    summary = "\n".join(lines)

    return {
        "summary":    summary,
        "categories": categories,
        "updated_at": datetime.now().strftime("%Y-%m-%d %H:%M"),
    }


@app.get("/api/health")
def health():
    return {"status": "ok", "time": datetime.now().isoformat()}
