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
import reservation_service as resv
from config import CORS_ORIGINS, WEBHOOK_SECRET, ZAPIER_EMAIL_WEBHOOK, ZAPIER_ESCALATION_WEBHOOK, ZAPIER_WEEKLY_WEBHOOK, OPENAI_API_KEY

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


async def _send_escalation(stages: list, force: bool = False) -> int:
    """지정 단계 대상자를 Zapier 에스컬레이션 웹훅으로 POST.
    force=True 이면 설정 ON/OFF 무시하고 강제 발송 (즉시 전송 버튼용).
    """
    settings = cfg.load()
    rentals  = await xl_run(xl.read_all_rentals)
    overdue  = _get_overdue_rentals(rentals)
    recipients = []

    for stage in stages:
        if not force and not settings.get(f"escalation_stage{stage}_enabled"):
            continue
        for r in overdue:
            days = _days_overdue(r)
            in_stage = (
                (stage == 1 and 0 <= days < 1) or
                (stage == 2 and 1 <= days < 3) or
                (stage == 3 and days >= 3)
            )
            if in_stage and (force or not esc.already_sent(r.get("id"), stage)) and r.get("email"):
                recipients.append(_to_email_payload(r, stage, days))

    if not recipients:
        return 0

    async with httpx.AsyncClient(timeout=15) as client:
        resp = await client.post(
            ZAPIER_ESCALATION_WEBHOOK,
            json={"recipients": recipients},
        )
        resp.raise_for_status()

    for p in recipients:
        esc.mark_sent(p["rental_id"], p["stage"])

    return len(recipients)


async def _auto_mark_overdue_job():
    """매일 18:40 — X 처리 + 1단계 에스컬레이션 발송."""
    try:
        updated = await xl_run(xl.sync_overdue)
        if updated:
            print(f"[18:40 auto X] {updated}건 미반납 처리됨")
    except Exception as e:
        print(f"[18:40 auto X] 오류: {e}")

    try:
        sent = await _send_escalation([1])
        if sent:
            print(f"[18:40 escalation] 1단계 {sent}명 발송")
    except Exception as e:
        print(f"[18:40 escalation] 오류: {e}")


async def _escalation_morning_job():
    """매일 09:00 — 2·3단계 에스컬레이션 발송."""
    try:
        sent = await _send_escalation([2, 3])
        if sent:
            print(f"[09:00 escalation] 2·3단계 {sent}명 발송")
    except Exception as e:
        print(f"[09:00 escalation] 오류: {e}")


# ---------- 주간 브리핑 ----------

_DAY_MAP = {"월":"mon","화":"tue","수":"wed","목":"thu","금":"fri","토":"sat","일":"sun"}


async def _build_weekly_summary() -> dict:
    from collections import Counter
    from datetime import timedelta

    _KO_WEEKDAY = ["월", "화", "수", "목", "금", "토", "일"]

    now    = datetime.now()
    cutoff = now - timedelta(days=7)
    cutoff_str = cutoff.strftime("%Y-%m-%d")

    rentals = await xl_run(xl.read_all_rentals)

    prev_cutoff_str = (cutoff - timedelta(days=7)).strftime("%Y-%m-%d")
    week      = [r for r in rentals if r.get("date", "") >= cutoff_str]
    prev_week = [r for r in rentals if prev_cutoff_str <= r.get("date", "") < cutoff_str]

    # ── 주간 반납 현황 ──────────────────────────────────────────
    w_normal     = sum(1 for r in week if r.get("status") == "O")
    w_late       = sum(1 for r in week if r.get("status") == "△")
    w_unreturned = sum(1 for r in week if r.get("status") == "X")
    w_active     = sum(1 for r in week if not r.get("status"))
    w_total      = len(week)
    returned     = w_normal + w_late
    return_rate  = round(returned / w_total * 100, 1) if w_total else 0.0

    # ── 전주 대비 ──────────────────────────────────────────────
    p_total   = len(prev_week)
    p_returned = sum(1 for r in prev_week if r.get("status") in ("O", "△"))
    p_rate    = round(p_returned / p_total * 100, 1) if p_total else 0.0

    def _delta(curr, prev):
        return round(curr - prev, 1)

    prev_week_comparison = {
        "total":           p_total,
        "return_rate_pct": p_rate,
        "total_delta":     _delta(w_total, p_total),
        "return_rate_delta": _delta(return_rate, p_rate),
    }

    # ── 전체 누적 현황 ──────────────────────────────────────────
    all_total      = len(rentals)
    all_unreturned = sum(1 for r in rentals if r.get("status") == "X")
    all_active     = sum(1 for r in rentals if not r.get("status"))

    # ── 물품별 대여/미반납 횟수 (주간) ─────────────────────────
    item_rented:     Counter = Counter()
    item_unreturned: Counter = Counter()
    multi_item_count = 0
    unique_renters: set = set()
    for r in week:
        items_in_row = [r.get(f"item{i}", "") for i in range(1, 5) if r.get(f"item{i}")]
        item_rented.update(items_in_row)
        if r.get("status") == "X":
            item_unreturned.update(items_in_row)
        if len(items_in_row) >= 2:
            multi_item_count += 1
        sid = r.get("studentId", "")
        if sid:
            unique_renters.add(sid)

    top_items = [
        {
            "name":              n,
            "rented":            item_rented[n],
            "unreturned":        item_unreturned.get(n, 0),
            "unreturned_rate_pct": round(item_unreturned.get(n, 0) / item_rented[n] * 100, 1),
        }
        for n, _ in item_rented.most_common()
    ]

    # ── 요일별 대여 건수 (주간, 7일 슬롯 모두 표시) ────────────
    daily: dict[str, int] = {}
    for i in range(7):
        d = (cutoff + timedelta(days=i+1))
        daily[d.strftime("%Y-%m-%d")] = 0
    for r in week:
        d = r.get("date", "")
        if d in daily:
            daily[d] += 1
    daily_breakdown = [
        {
            "date":    d,
            "weekday": _KO_WEEKDAY[datetime.strptime(d, "%Y-%m-%d").weekday()],
            "count":   c,
        }
        for d, c in daily.items()
    ]

    # ── 학부/학과별 대여 건수 (주간) ───────────────────────────
    dept_counter: Counter = Counter()
    for r in week:
        key = (r.get("college", "미입력"), r.get("department", "미입력"))
        dept_counter[key] += 1
    by_department = [
        {"college": col, "department": dept, "count": c}
        for (col, dept), c in dept_counter.most_common()
    ]

    # ── 책임자별 처리 건수 (주간) ──────────────────────────────
    mgr_counter: Counter = Counter(
        r.get("manager", "미지정") or "미지정" for r in week
    )
    by_manager = [
        {"name": m, "count": c} for m, c in mgr_counter.most_common()
    ]

    # ── 현재 연체 단계별 현황 + 최대/평균 연체일 (전체 기준) ───
    overdue_all = _get_overdue_rentals(rentals)
    s1 = s2 = s3 = 0
    overdue_days_list = []
    for r in overdue_all:
        days = _days_overdue(r)
        overdue_days_list.append(days)
        if days < 1:
            s1 += 1
        elif days < 3:
            s2 += 1
        else:
            s3 += 1
    max_overdue_days  = round(max(overdue_days_list), 1)  if overdue_days_list else 0.0
    avg_overdue_days  = round(sum(overdue_days_list) / len(overdue_days_list), 1) if overdue_days_list else 0.0

    return {
        "period": {
            "start":        cutoff_str,
            "end":          now.strftime("%Y-%m-%d"),
            "generated_at": now.strftime("%Y-%m-%dT%H:%M:%S"),
        },
        "week": {
            "total":              w_total,
            "unique_renters":     len(unique_renters),
            "returned_normal":    w_normal,
            "returned_late":      w_late,
            "unreturned":         w_unreturned,
            "active":             w_active,
            "return_rate_pct":    return_rate,
        },
        "prev_week_comparison": prev_week_comparison,
        "all_time": {
            "total":            all_total,
            "unreturned_x":     all_unreturned,
            "currently_active": all_active,
        },
        "items": {
            "top_items":               top_items,
            "total_slots_used":        sum(item_rented.values()),
            "multi_item_rental_count": multi_item_count,
        },
        "daily_breakdown": daily_breakdown,
        "by_department":   by_department,
        "by_manager":      by_manager,
        "overdue_now": {
            "stage1_under_1d":  s1,
            "stage2_1to3d":     s2,
            "stage3_over_3d":   s3,
            "total":            s1 + s2 + s3,
            "max_days":         max_overdue_days,
            "avg_days":         avg_overdue_days,
        },
    }


async def _weekly_summary_job():
    s = cfg.load()
    if not s.get("weekly_summary_enabled"):
        return
    try:
        data = await _build_weekly_summary()
        payload = {"to": s.get("weekly_summary_email", ""), "data": data}
        async with httpx.AsyncClient(timeout=15) as client:
            await client.post(ZAPIER_WEEKLY_WEBHOOK, json=payload)
        print("[weekly summary] 발송 완료")
    except Exception as e:
        print(f"[weekly summary] 오류: {e}")


@asynccontextmanager
async def lifespan(app):
    # 이전 실행이 강제 종료되며 남았을 수 있는 Excel 잠금 파일(~$...) 정리
    xl.cleanup_stale_lock()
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
    _scheduler.add_job(
        _escalation_morning_job,
        CronTrigger(hour=9, minute=0),
        id="escalation_morning",
        replace_existing=True,
    )
    _scheduler.add_job(
        _weekly_summary_job,
        CronTrigger(day_of_week="mon", hour=9, minute=0),
        id="weekly_summary",
        replace_existing=True,
    )
    _scheduler.add_job(
        _rental_auto_open_job,
        CronTrigger(hour=9, minute=0),
        id="rental_auto_open",
        replace_existing=True,
    )
    _scheduler.add_job(
        _rental_auto_close_job,
        CronTrigger(hour=18, minute=30),
        id="rental_auto_close",
        replace_existing=True,
    )
    _scheduler.start()
    yield
    _scheduler.shutdown(wait=False)
    # 정상 종료 시 서버가 연 숨김 Excel을 닫는다(강제 종료는 Job Object가 담당).
    xl.shutdown()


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


class ScanRequest(BaseModel):
    image: str           # base64 JPEG
    valid_codes: list[str] = []


# ---------- 배치 초기 로드 ----------

@app.get("/api/init-data")
async def get_init_data():
    """페이지 초기 로드용 — Excel 전체를 한 번만 열어 모든 데이터를 일괄 반환."""
    try:
        excel_data = await xl_run(xl.read_all)
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))
    settings_data = cfg.load()
    pending_data  = ps.get_all()
    rejected_data = rs.get_all()
    return {
        "rentals":   excel_data["rentals"],
        "items":     excel_data["items"],
        "managers":  excel_data["managers"],
        "lateList":  excel_data["late_list"],
        "pending":   pending_data,
        "rejected":  rejected_data,
        "settings":  settings_data,
    }


# ---------- Excel 직접 편집 ----------

@app.get("/api/excel/sheets")
async def excel_list_sheets():
    try:
        return await xl_run(xl.list_sheets)
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.get("/api/excel/sheet/{sheet_name}")
async def excel_get_sheet(sheet_name: str):
    try:
        return await xl_run(xl.read_sheet_raw, sheet_name)
    except ValueError as e:
        raise HTTPException(status_code=404, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.put("/api/excel/sheet/{sheet_name}")
async def excel_put_sheet(sheet_name: str, request: Request):
    body = await request.json()
    rows = body.get("rows", [])
    try:
        await xl_run(xl.write_sheet_raw, sheet_name, rows)
    except ValueError as e:
        raise HTTPException(status_code=404, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))
    return {"ok": True}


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


@app.post("/api/items/add-code")
async def add_item_code(request: Request):
    """카테고리에 코드 추가 (카테고리가 없으면 생성). body: {category, code}"""
    body = await request.json()
    category = (body.get("category") or "").strip()
    code     = (body.get("code")     or "").strip()
    if not category:
        raise HTTPException(status_code=400, detail="카테고리를 입력하세요")
    if not code:
        raise HTTPException(status_code=400, detail="코드를 입력하세요")
    try:
        await xl_run(xl.add_item_code, category, code)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))
    return {"ok": True}


@app.post("/api/items/remove-code")
async def delete_item_code(request: Request):
    """카테고리에서 코드 삭제. body: {category, code}"""
    body = await request.json()
    category = (body.get("category") or "").strip()
    code     = (body.get("code")     or "").strip()
    if not category or not code:
        raise HTTPException(status_code=400, detail="category, code 필요")
    try:
        await xl_run(xl.delete_item_code, category, code)
    except ValueError as e:
        raise HTTPException(status_code=404, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))
    return {"ok": True}


@app.get("/api/item-code-stats")
async def item_code_stats():
    """각 물품 코드별 누적 대여 횟수 집계."""
    try:
        rentals = await xl_run(xl.read_all_rentals)
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

    counts: dict[str, int] = {}
    for r in rentals:
        for i in range(1, 5):
            code = r.get(f"itemCode{i}", "")
            if code:
                counts[code] = counts.get(code, 0) + 1
    return counts


@app.get("/api/recommend-code")
async def recommend_code(item: str):
    """
    특정 물품명에 대해 누적 대여 횟수가 가장 적고 현재 대여 가능한 코드 1개 추천.
    반환: { code, count, all: [{code, count, available}] }
    """
    try:
        rentals = await xl_run(xl.read_all_rentals)
        items   = await xl_run(xl.read_items)
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

    # 누적 대여 횟수
    counts: dict[str, int] = {}
    for r in rentals:
        for i in range(1, 5):
            code = r.get(f"itemCode{i}", "")
            if code:
                counts[code] = counts.get(code, 0) + 1

    # 현재 대여 중인 코드 (반납 완료·거절 제외)
    rented: set[str] = set()
    for r in rentals:
        if r.get("status") in ("O", "△"):
            continue
        for i in range(1, 5):
            code = r.get(f"itemCode{i}", "")
            if code:
                rented.add(code)

    available_codes = _get_available_codes(item, items, rented)

    # 해당 카테고리의 전체 코드 목록 (가용 여부 포함)
    base = _strip(item)
    cat  = next((c for c in items if _strip(c) == base or base in _strip(c) or _strip(c) in base), None)
    all_codes = [
        {"code": code, "count": counts.get(code, 0), "available": code in available_codes}
        for code in (items.get(cat, []) if cat else [])
    ]

    if not available_codes:
        return {"code": None, "count": 0, "reason": "재고 없음", "all": all_codes}

    best = min(available_codes, key=lambda c: counts.get(c, 0))
    return {"code": best, "count": counts.get(best, 0), "all": all_codes}


@app.get("/api/managers")
async def get_managers():
    try:
        return await xl_run(xl.read_managers)
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


# ---------- 설정 ----------

def _parse_hm(t: str, default_h: int, default_m: int):
    try:
        h, m = map(int, t.split(':'))
        return h, m
    except Exception:
        return default_h, default_m


async def _rental_auto_open_job():
    s = cfg.load()
    if not s.get("rental_auto_schedule", False):
        return
    s["rental_open"] = True
    cfg.save(s)
    await _broadcast("rental_status", {"open": True, "reason": ""})
    print("[rental schedule] 대여 자동 시작")


async def _rental_auto_close_job():
    s = cfg.load()
    if not s.get("rental_auto_schedule", False):
        return
    s["rental_open"] = False
    cfg.save(s)
    reason = s.get("rental_closed_reason", "대여 가능시간이 아닙니다")
    await _broadcast("rental_status", {"open": False, "reason": reason})
    print("[rental schedule] 대여 자동 종료")


def _reschedule_jobs(s: dict):
    """settings 저장 시 스케줄 재설정."""
    h, m = _parse_hm(s.get("auto_email_time", "18:00"), 18, 0)
    _scheduler.reschedule_job("daily_return_email", trigger=CronTrigger(hour=h, minute=m))

    h, m = _parse_hm(s.get("escalation_stage1_time", "18:40"), 18, 40)
    _scheduler.reschedule_job("auto_mark_overdue", trigger=CronTrigger(hour=h, minute=m))

    h, m = _parse_hm(s.get("escalation_stage23_time", "09:00"), 9, 0)
    _scheduler.reschedule_job("escalation_morning", trigger=CronTrigger(hour=h, minute=m))

    h, m  = _parse_hm(s.get("weekly_summary_time", "09:00"), 9, 0)
    day   = _DAY_MAP.get(s.get("weekly_summary_day", "월"), "mon")
    _scheduler.reschedule_job("weekly_summary", trigger=CronTrigger(day_of_week=day, hour=h, minute=m))

    h, m = _parse_hm(s.get("rental_open_time", "09:00"), 9, 0)
    _scheduler.reschedule_job("rental_auto_open", trigger=CronTrigger(hour=h, minute=m))

    h, m = _parse_hm(s.get("rental_close_time", "18:30"), 18, 30)
    _scheduler.reschedule_job("rental_auto_close", trigger=CronTrigger(hour=h, minute=m))


@app.get("/api/rental-status")
def get_rental_status():
    s = cfg.load()
    return {
        "open":           s.get("rental_open", True),
        "reason":         s.get("rental_closed_reason", "대여 가능시간이 아닙니다"),
        "auto_schedule":  s.get("rental_auto_schedule", False),
        "open_time":      s.get("rental_open_time", "09:00"),
        "close_time":     s.get("rental_close_time", "18:30"),
    }


@app.put("/api/rental-status")
async def update_rental_status_endpoint(request: Request):
    raw = await request.body()
    body = json.loads(raw.decode("utf-8"))
    s = cfg.load()
    # 프론트엔드의 짧은 키 → 내부 저장 키 매핑
    key_map = {
        "open":          "rental_open",
        "reason":        "rental_closed_reason",
        "auto_schedule": "rental_auto_schedule",
        "open_time":     "rental_open_time",
        "close_time":    "rental_close_time",
    }
    for front_key, store_key in key_map.items():
        if front_key in body:
            s[store_key] = body[front_key]
    cfg.save(s)
    try:
        _reschedule_jobs(s)
    except Exception:
        pass
    open_now = s.get("rental_open", True)
    reason   = s.get("rental_closed_reason", "대여 가능시간이 아닙니다")
    await _broadcast("rental_status", {"open": open_now, "reason": reason if not open_now else ""})
    return {"ok": True, "open": open_now}


@app.get("/api/settings")
def get_settings():
    return cfg.load()


@app.put("/api/settings")
async def update_settings(request: Request):
    body = await request.json()
    cfg.save(body)
    try:
        _reschedule_jobs(body)
    except Exception:
        pass   # 스케줄러 미시작 상태(테스트 환경)에서는 무시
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
    s = cfg.load()
    rental_open   = s.get("rental_open", True)
    closed_reason = s.get("rental_closed_reason", "대여 가능시간이 아닙니다")
    return {
        "ok":           True,
        "pending_id":   pending_id,
        "name":         pending_data.get("name", ""),
        "student_id":   pending_data.get("studentId", ""),
        "items":        [i for i in items if i],
        "rental_open":  rental_open,
        "closed_reason": closed_reason if not rental_open else "",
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
async def get_schedule():
    # Excel COM은 전용 스레드에서만 안전 → xl_run 사용
    try:
        data = await xl_run(xl.read_manager_schedule)
        sched.save(data)   # JSON도 최신 상태 유지
        return data
    except Exception:
        return sched.load()


@app.put("/api/schedule")
async def update_schedule(request: Request):
    body = await request.json()
    sched.save(body)
    try:
        await xl_run(xl.write_manager_schedule, body)
    except Exception:
        pass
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


@app.post("/api/escalation/send-now")
async def escalation_send_now(request: Request):
    """즉시 전송 — 대시보드 버튼에서 호출.
    Body: { "stages": [1,2,3] }  — 생략 시 현재 시각 기준 자동 선택.
    """
    raw = await request.body()
    try:
        body = json.loads(raw) if raw else {}
    except Exception:
        body = {}

    stages = body.get("stages")
    if not stages:
        # 시각 기준 자동 선택
        hour = datetime.now().hour
        stages = [1] if hour >= 18 else [2, 3]

    try:
        sent = await _send_escalation(stages, force=True)
        return {"ok": True, "sent": sent, "stages": stages}
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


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


@app.post("/api/weekly-summary/send-now")
async def weekly_summary_send_now():
    """주간 브리핑 즉시 발송."""
    try:
        s = cfg.load()
        data = await _build_weekly_summary()
        payload = {"to": s.get("weekly_summary_email", ""), "data": data}
        async with httpx.AsyncClient(timeout=15) as client:
            await client.post(ZAPIER_WEEKLY_WEBHOOK, json=payload)
        return {"ok": True, "period": data["period"]}
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.post("/api/scan-item-code")
async def scan_item_code(body: ScanRequest):
    """GPT-4o Vision으로 물품 라벨 이미지에서 코드 인식."""
    if not OPENAI_API_KEY:
        raise HTTPException(status_code=500, detail="OPENAI_API_KEY가 설정되지 않았습니다.")

    codes_hint = ", ".join(body.valid_codes[:30]) if body.valid_codes else "없음"
    prompt = (
        f"이 물품 라벨 이미지에서 물품 코드를 읽어주세요.\n\n"
        f"가능한 코드 목록: {codes_hint}\n\n"
        "규칙:\n"
        "1. 이미지에서 물품 코드 텍스트를 찾아 정확히 반환하세요.\n"
        "2. 가능한 코드 목록에 있는 코드와 일치하면 그 코드를 반환하세요.\n"
        "3. 대소문자 차이나 사소한 오차가 있으면 목록에서 가장 가까운 코드를 반환하세요.\n"
        "4. 코드를 전혀 찾을 수 없으면 NONE 을 반환하세요.\n"
        "5. 코드 텍스트만 반환하세요. 다른 설명 없이."
    )

    headers = {
        "Authorization": f"Bearer {OPENAI_API_KEY}",
        "Content-Type": "application/json",
    }
    payload = {
        "model": "gpt-4o",
        "messages": [
            {
                "role": "user",
                "content": [
                    {
                        "type": "image_url",
                        "image_url": {
                            "url": f"data:image/jpeg;base64,{body.image}",
                            "detail": "low",
                        },
                    },
                    {"type": "text", "text": prompt},
                ],
            }
        ],
        "max_tokens": 30,
    }

    try:
        async with httpx.AsyncClient(timeout=20) as client:
            resp = await client.post(
                "https://api.openai.com/v1/chat/completions",
                json=payload,
                headers=headers,
            )
            resp.raise_for_status()
    except httpx.HTTPStatusError as e:
        raise HTTPException(status_code=502, detail=f"OpenAI 오류: {e.response.text}")

    raw = resp.json()["choices"][0]["message"]["content"].strip()

    if raw.upper() == "NONE":
        return {"code": None, "raw": raw}

    # valid_codes 중 대소문자 무시 매칭
    if body.valid_codes:
        matched = next((c for c in body.valid_codes if c.lower() == raw.lower()), None)
        if matched:
            return {"code": matched, "raw": raw}

    return {"code": raw, "raw": raw}


@app.get("/api/health")
def health():
    return {"status": "ok", "time": datetime.now().isoformat()}


# ---------- 방문 예약 ----------

@app.post("/api/webhook/visit-reservation")
async def visit_reservation_webhook(request: Request):
    """카카오 챗봇 → Zapier → 서버 웹훅. 예약 처리 후 결과 반환."""
    raw = await request.body()
    try:
        body = json.loads(raw)
    except Exception:
        raise HTTPException(status_code=400, detail="Invalid JSON body")

    s = cfg.load()
    if not s.get("reservation_enabled", True):
        return {"ok": False, "message": "현재 방문 예약을 받지 않습니다."}

    name       = str(body.get("name", "")).strip()
    student_id = str(body.get("student_id", "")).strip()
    department = str(body.get("department", "")).strip()
    email      = str(body.get("email", "")).strip()
    date       = str(body.get("date", "")).strip()
    try:
        hour = int(body.get("hour", -1))
    except (TypeError, ValueError):
        hour = -1

    if not name:
        return {"ok": False, "message": "이름을 입력해 주세요."}
    if not date:
        return {"ok": False, "message": "날짜를 입력해 주세요."}
    if hour < 0:
        return {"ok": False, "message": "시간을 입력해 주세요."}

    start_h = s.get("reservation_start_hour", 9)
    end_h   = s.get("reservation_end_hour", 18)
    if not (start_h <= hour < end_h):
        return {
            "ok": False,
            "message": f"예약 가능 시간은 {start_h:02d}:00~{end_h:02d}:00 입니다.",
        }

    max_per_slot = s.get("reservation_max_per_slot", 1)
    current_count = resv.count_for_slot(date, hour)
    if current_count >= max_per_slot:
        return {"ok": False, "message": f"해당 시간대({hour:02d}:00)는 이미 마감되었습니다."}

    data = {
        "name":       name,
        "student_id": student_id,
        "department": department,
        "email":      email,
        "date":       date,
        "hour":       hour,
    }
    slot_id = resv.add(data)
    await _broadcast("new_reservation", {"slot_id": slot_id, **data})
    return {
        "ok":      True,
        "slot_id": slot_id,
        "message": f"{date} {hour:02d}:00 방문 예약이 완료되었습니다.",
    }


@app.get("/api/reservations")
def get_reservations(date: str = ""):
    if date:
        return resv.get_by_date(date)
    return resv.get_all()


@app.get("/api/reservations/slots")
def get_reservation_slots(date: str):
    """날짜별 전체 슬롯 상태 반환 (빈 슬롯 포함)."""
    s = cfg.load()
    start_h = s.get("reservation_start_hour", 9)
    end_h   = s.get("reservation_end_hour", 18)
    bookings = {r["hour"]: r for r in resv.get_by_date(date)}
    slots = []
    for h in range(start_h, end_h):
        if h in bookings:
            slots.append({"hour": h, "available": False, "reservation": bookings[h]})
        else:
            slots.append({"hour": h, "available": True, "reservation": None})
    return slots


@app.delete("/api/reservations/{slot_id}")
def delete_reservation(slot_id: str):
    found = resv.remove(slot_id)
    if found is None:
        raise HTTPException(status_code=404, detail="예약을 찾을 수 없습니다.")
    return {"ok": True}
