"""
Excel service using xlwings.

연결 정책:
- 사용자가 이미 Excel에서 파일을 열어 놓은 경우 → 그 인스턴스에 연결 (visible 유지)
- 열려 있지 않은 경우 → visible=False로 한 번만 열고, 서버 종료까지 유지
- 절대 close() 호출 안 함 → 3개 창 뜨는 문제 방지

열 구조 (19열):
A 신청번호 | B 날짜 | C 학부 | D 학과 | E 학번 | F 이름 | G 연락처 | H 이메일
I 품목1 | J 물품번호1 | K 품목2 | L 물품번호2 | M 품목3 | N 물품번호3 | O 품목4 | P 물품번호4
Q 책임자 | R 반납여부 | S 비고
"""
import threading
from datetime import datetime, date, timedelta
from typing import Optional
import xlwings as xw
from config import EXCEL_PATH, SHEET_RENTAL

DEADLINE_HOUR = 18
DEADLINE_MIN  = 30

def _calc_deadline(rental_date_str: str, item_names: list) -> datetime:
    """대여 마감 시각 계산. 우산 포함 시 익일 18:30, 나머지 당일 18:30."""
    try:
        rental_dt = datetime.strptime(rental_date_str, "%Y-%m-%d")
    except Exception:
        return datetime.max
    is_umbrella = any("우산" in (n or "") for n in item_names)
    return rental_dt.replace(hour=DEADLINE_HOUR, minute=DEADLINE_MIN, second=0, microsecond=0) \
           + (timedelta(days=1) if is_umbrella else timedelta(0))

_lock = threading.Lock()


def _open_book():
    """
    워크북과 '내가 열었는지' 여부를 반환.
    - 사람이 이미 열어 놓은 경우: 그 인스턴스 재사용, opened=False (닫지 않음)
    - 아무도 안 열었으면: 숨김 앱으로 열기, opened=True (작업 후 닫아야 함)
    """
    # 사람이 이미 Excel에서 열어 놓은 인스턴스 탐색
    for app in xw.apps:
        for book in app.books:
            try:
                if book.fullname.lower() == EXCEL_PATH.lower():
                    return book, False   # 재사용, 닫지 않음
            except Exception:
                continue

    # 없으면 숨김 앱으로 새로 열기 (창 없음, 읽기 전용 방지)
    hidden_app = xw.App(visible=False)
    hidden_app.display_alerts = False
    try:
        book = hidden_app.books.open(EXCEL_PATH, read_only=False)
    except Exception:
        # open 실패(파일 없음 등) 시 방금 띄운 앱을 반드시 정리 → 고아 Excel 누적 방지
        try:
            hidden_app.quit()
        except Exception:
            pass
        raise
    return book, True    # 열었으므로 작업 후 닫아야 함


LAST_COL   = "S"
SHEET_LATE = "지각"
LATE_HEADERS = ["학번", "이름", "날짜", "물품", "비고"]


def _close_if_opened(book, opened: bool):
    """서버가 직접 열었을 경우에만 앱 종료 (사람이 연 경우는 닫지 않음)."""
    if opened:
        try:
            book.app.quit()
        except Exception:
            pass


def _last_data_row(ws) -> int:
    """마지막 데이터 행. end('up')으로 데이터 1건일 때 1048576 버그 방지."""
    last = ws.range("A1048576").end("up").row
    return last if last >= 2 else 1


def _s(v) -> str:
    if v is None:
        return ""
    if isinstance(v, float) and v == int(v):
        return str(int(v))
    return str(v).strip()


def _d(v) -> str:
    if isinstance(v, datetime):
        return v.strftime("%Y-%m-%d")
    if isinstance(v, date):
        return v.isoformat()
    return _s(v)


def _parse_row(row: list) -> dict:
    return {
        "id":         int(row[0]) if row[0] is not None else None,
        "date":       _d(row[1]),
        "college":    _s(row[2]),
        "department": _s(row[3]),
        "studentId":  _s(row[4]),
        "name":       _s(row[5]),
        "phone":      _s(row[6]),
        "email":      _s(row[7]),      # H — 이메일 (신규)
        "item1":      _s(row[8]),      # I
        "itemCode1":  _s(row[9]),      # J
        "item2":      _s(row[10]),     # K
        "itemCode2":  _s(row[11]),     # L
        "item3":      _s(row[12]),     # M
        "itemCode3":  _s(row[13]),     # N
        "item4":      _s(row[14]),     # O
        "itemCode4":  _s(row[15]),     # P
        "manager":    _s(row[16]),     # Q
        "status":     _s(row[17]),     # R
        "notes":      _s(row[18]),     # S
    }


# ──────────────────────────────────────────────
# Public API
# ──────────────────────────────────────────────

def read_all_rentals() -> list[dict]:
    with _lock:
        book, opened = _open_book()
        try:
            ws = book.sheets[SHEET_RENTAL]
            last_row = _last_data_row(ws)
            if last_row < 2:
                return []
            data = ws.range(f"A2:{LAST_COL}{last_row}").value
            if not data:
                return []
            if not isinstance(data[0], list):
                data = [data]
            return [_parse_row(row) for row in data if row[0] is not None]
        finally:
            _close_if_opened(book, opened)


def sync_overdue() -> int:
    """마감 초과된 대여(status 빈칸 + 코드 있음)를 X로 업데이트. 변경된 건수 반환."""
    now = datetime.now()
    with _lock:
        book, opened = _open_book()
        try:
            ws = book.sheets[SHEET_RENTAL]
            last_row = _last_data_row(ws)
            if last_row < 2:
                return 0
            data = ws.range(f"A2:{LAST_COL}{last_row}").value
            if not data:
                return 0
            if not isinstance(data[0], list):
                data = [data]
            overdue = []
            for i, row in enumerate(data):
                if row[0] is None:
                    continue
                status    = _s(row[17])    # R
                itemCode1 = _s(row[9])     # J
                date_str  = _d(row[1])
                if status == "" and itemCode1 != "":
                    items = [_s(row[8]), _s(row[10]), _s(row[12]), _s(row[14])]  # I,K,M,O
                    if now > _calc_deadline(date_str, items):
                        overdue.append(i + 2)
            if overdue:
                for excel_row in overdue:
                    ws.range(f"R{excel_row}").value = "X"  # R = 반납여부
                book.save()
            return len(overdue)
        finally:
            _close_if_opened(book, opened)


def append_rental(rental: dict) -> dict:
    with _lock:
        book, opened = _open_book()
        try:
            ws = book.sheets[SHEET_RENTAL]
            last_row = _last_data_row(ws)
            new_id = (int(ws.range(f"A{last_row}").value) + 1) if last_row >= 2 else 1
            target = last_row + 1 if last_row >= 2 else 2
            ws.range(f"A{target}:{LAST_COL}{target}").value = [
                new_id,
                rental.get("date", datetime.today().strftime("%Y-%m-%d")),
                rental.get("college", ""),
                rental.get("department", ""),
                rental.get("studentId", ""),
                rental.get("name", ""),
                rental.get("phone", ""),
                rental.get("email", ""),       # H
                rental.get("item1", ""),       # I
                rental.get("itemCode1", ""),   # J
                rental.get("item2", ""),       # K
                rental.get("itemCode2", ""),   # L
                rental.get("item3", ""),       # M
                rental.get("itemCode3", ""),   # N
                rental.get("item4", ""),       # O
                rental.get("itemCode4", ""),   # P
                rental.get("manager", ""),     # Q
                rental.get("status", ""),      # R
                rental.get("notes", ""),       # S
            ]
            book.save()
            return {**rental, "id": new_id}
        finally:
            _close_if_opened(book, opened)


def update_rental(rental_id: int, fields: dict) -> bool:
    col_map = {
        "email":     "H",
        "item1":     "I", "itemCode1": "J",
        "item2":     "K", "itemCode2": "L",
        "item3":     "M", "itemCode3": "N",
        "item4":     "O", "itemCode4": "P",
        "manager":   "Q", "status":    "R", "notes": "S",
    }
    with _lock:
        book, opened = _open_book()
        try:
            ws = book.sheets[SHEET_RENTAL]
            last_row = _last_data_row(ws)
            if last_row < 2:
                return False
            ids = ws.range(f"A2:A{last_row}").value
            if not isinstance(ids, list):
                ids = [ids]
            for i, val in enumerate(ids):
                if val is None:
                    continue
                if int(val) == rental_id:
                    excel_row = i + 2
                    for field, col in col_map.items():
                        if field in fields:
                            ws.range(f"{col}{excel_row}").value = fields[field]
                    book.save()
                    if fields.get("status") == "△":
                        full = ws.range(f"A{excel_row}:{LAST_COL}{excel_row}").value
                        rental_data = _parse_row(full)
                        _append_late(book, rental_data)
                    return True
            return False
        finally:
            _close_if_opened(book, opened)


def update_rental_status(rental_id: int, status: str, notes: Optional[str] = None) -> bool:
    fields = {"status": status}
    if notes is not None:
        fields["notes"] = notes
    return update_rental(rental_id, fields)


# ──────────────────────────────────────────────
# 지각 시트 관리
# 구조: 헤더=B2행, 데이터=B3행부터 (B=학번, C=이름, D=전화번호, E=비고)
# ──────────────────────────────────────────────

_LATE_DATA_START = 3   # 데이터 시작 행
_LATE_COL_RANGE  = "B:E"


def _get_late_ws(book):
    try:
        return book.sheets[SHEET_LATE]
    except Exception:
        return None


def _late_last_row(ws) -> int:
    last = ws.range("B1048576").end("up").row
    return last if last >= _LATE_DATA_START else _LATE_DATA_START - 1


def read_late_list() -> list[dict]:
    with _lock:
        book, opened = _open_book()
        try:
            ws = _get_late_ws(book)
            if ws is None:
                return []
            last = _late_last_row(ws)
            if last < _LATE_DATA_START:
                return []
            data = ws.range(f"B{_LATE_DATA_START}:E{last}").value
            if not data:
                return []
            if not isinstance(data[0], list):
                data = [data]
            result = []
            for i, row in enumerate(data):
                if all(v is None for v in row):
                    continue
                result.append({
                    "row":       i + _LATE_DATA_START,
                    "studentId": _s(row[0]),
                    "name":      _s(row[1]),
                    "phone":     _s(row[2]),
                    "notes":     _s(row[3]) if len(row) > 3 else "",
                })
            return result
        finally:
            _close_if_opened(book, opened)


def add_to_late_list(entry: dict) -> None:
    with _lock:
        book, opened = _open_book()
        try:
            ws = _get_late_ws(book)
            if ws is None:
                return
            last = _late_last_row(ws)
            target = last + 1 if last >= _LATE_DATA_START - 1 else _LATE_DATA_START
            ws.range(f"B{target}:E{target}").value = [
                entry.get("studentId", ""),
                entry.get("name", ""),
                entry.get("phone", ""),
                entry.get("notes", ""),
            ]
            book.save()
        finally:
            _close_if_opened(book, opened)


def update_late_entry(excel_row: int, entry: dict) -> bool:
    if excel_row < _LATE_DATA_START:
        return False
    with _lock:
        book, opened = _open_book()
        try:
            ws = _get_late_ws(book)
            if ws is None:
                return False
            ws.range(f"B{excel_row}:E{excel_row}").value = [
                entry.get("studentId", ""),
                entry.get("name", ""),
                entry.get("phone", ""),
                entry.get("notes", ""),
            ]
            book.save()
            return True
        finally:
            _close_if_opened(book, opened)


def delete_from_late_list(excel_row: int) -> bool:
    if excel_row < _LATE_DATA_START:
        return False
    with _lock:
        book, opened = _open_book()
        try:
            ws = _get_late_ws(book)
            if ws is None:
                return False
            ws.range(f"{excel_row}:{excel_row}").delete()
            book.save()
            return True
        finally:
            _close_if_opened(book, opened)


def _append_late(book, rental: dict):
    """update_rental 내에서 이미 열린 book을 재사용 — 별도 open/close 없음."""
    ws = _get_late_ws(book)
    if ws is None:
        return
    last = _late_last_row(ws)
    target = last + 1 if last >= _LATE_DATA_START - 1 else _LATE_DATA_START
    ws.range(f"B{target}:E{target}").value = [
        rental.get("studentId", ""),
        rental.get("name", ""),
        rental.get("phone", ""),
        rental.get("notes", ""),
    ]
    book.save()


def clear_all_rentals() -> int:
    with _lock:
        book, opened = _open_book()
        try:
            ws = book.sheets[SHEET_RENTAL]
            last_row = _last_data_row(ws)
            if last_row < 2:
                return 0
            deleted = last_row - 1
            ws.range(f"2:{last_row}").delete()
            book.save()
            return deleted
        finally:
            _close_if_opened(book, opened)


def read_items() -> dict:
    with _lock:
        book, opened = _open_book()
        try:
            ws = book.sheets["물품"]
            last_col = ws.range("A1").end("right").column
            last_row = ws.range("A1").end("down").row
            data = ws.range(f"A1:{_col_letter(last_col)}{last_row}").value
            if not data or not isinstance(data[0], list):
                return {}
            items = {}
            for col_idx, cat in enumerate(data[0]):
                if not cat:
                    continue
                items[cat] = [row[col_idx] for row in data[1:] if col_idx < len(row) and row[col_idx]]
            return items
        except Exception:
            return {}
        finally:
            _close_if_opened(book, opened)


def read_managers() -> list[str]:
    with _lock:
        book, opened = _open_book()
        try:
            ws = book.sheets["책임자"]
            last_row = ws.range("A1048576").end("up").row
            if last_row < 2:
                return []
            data = ws.range(f"A2:A{last_row}").value
            if not data:
                return []
            if not isinstance(data, list):
                return [str(data)]
            return [str(v) for v in data if v]
        except Exception:
            return []
        finally:
            _close_if_opened(book, opened)


def _col_letter(n: int) -> str:
    result = ""
    while n:
        n, r = divmod(n - 1, 26)
        result = chr(65 + r) + result
    return result
