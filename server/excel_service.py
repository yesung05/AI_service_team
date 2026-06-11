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
import os
import sys
import atexit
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

# 서버가 직접 연 숨김 Excel 인스턴스 (프로세스 종료까지 유지)
_persistent_book = None
_persistent_opened = False  # True = 우리가 열었음

# 읽기 결과 캐시 — 쓰기 후 해당 키만 무효화
_cache: dict = {}


def _invalidate(*keys: str):
    for k in keys:
        _cache.pop(k, None)


# ──────────────────────────────────────────────
# 강제 종료 안전장치
# 숨김 Excel 프로세스를 이 파이썬 프로세스의 Job Object(KILL_ON_JOB_CLOSE)에 묶는다.
# 파이썬이 어떤 식으로 종료되든(정상/예외/taskkill /F/크래시) OS가 Job 핸들을 닫으며
# 묶여 있던 Excel 프로세스도 강제 종료 → .xlsm 파일 잠금이 즉시 해제된다.
# ──────────────────────────────────────────────
_job_handle = None  # 프로세스 수명 동안 살아 있어야 함 (절대 close 안 함)


def _ensure_job():
    """KILL_ON_JOB_CLOSE Job Object를 한 번만 생성해 모듈 전역에 보관."""
    global _job_handle
    if _job_handle is not None:
        return _job_handle
    if not sys.platform.startswith("win"):
        return None
    try:
        import ctypes
        from ctypes import wintypes

        k32 = ctypes.WinDLL("kernel32", use_last_error=True)

        class _BASIC(ctypes.Structure):
            _fields_ = [
                ("PerProcessUserTimeLimit", wintypes.LARGE_INTEGER),
                ("PerJobUserTimeLimit",     wintypes.LARGE_INTEGER),
                ("LimitFlags",              wintypes.DWORD),
                ("MinimumWorkingSetSize",   ctypes.c_size_t),
                ("MaximumWorkingSetSize",   ctypes.c_size_t),
                ("ActiveProcessLimit",      wintypes.DWORD),
                ("Affinity",                ctypes.c_size_t),
                ("PriorityClass",           wintypes.DWORD),
                ("SchedulingClass",         wintypes.DWORD),
            ]

        class _IO(ctypes.Structure):
            _fields_ = [
                ("ReadOperationCount",  ctypes.c_ulonglong),
                ("WriteOperationCount", ctypes.c_ulonglong),
                ("OtherOperationCount", ctypes.c_ulonglong),
                ("ReadTransferCount",   ctypes.c_ulonglong),
                ("WriteTransferCount",  ctypes.c_ulonglong),
                ("OtherTransferCount",  ctypes.c_ulonglong),
            ]

        class _EXT(ctypes.Structure):
            _fields_ = [
                ("BasicLimitInformation", _BASIC),
                ("IoInfo",                _IO),
                ("ProcessMemoryLimit",    ctypes.c_size_t),
                ("JobMemoryLimit",        ctypes.c_size_t),
                ("PeakProcessMemoryUsed", ctypes.c_size_t),
                ("PeakJobMemoryUsed",     ctypes.c_size_t),
            ]

        CreateJobObject = k32.CreateJobObjectW
        CreateJobObject.restype = wintypes.HANDLE
        CreateJobObject.argtypes = [wintypes.LPVOID, wintypes.LPCWSTR]

        SetInformationJobObject = k32.SetInformationJobObject
        SetInformationJobObject.restype = wintypes.BOOL
        SetInformationJobObject.argtypes = [
            wintypes.HANDLE, ctypes.c_int, wintypes.LPVOID, wintypes.DWORD,
        ]

        JobObjectExtendedLimitInformation = 9
        JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE = 0x2000

        h = CreateJobObject(None, None)
        if not h:
            return None
        info = _EXT()
        info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
        if not SetInformationJobObject(
            h, JobObjectExtendedLimitInformation, ctypes.byref(info), ctypes.sizeof(info)
        ):
            return None
        _job_handle = h
        return h
    except Exception:
        return None


def _bind_excel_to_job(app_pid):
    """숨김 Excel 프로세스를 Job에 묶는다. 실패해도 조용히 무시(기능엔 지장 없음)."""
    h = _ensure_job()
    if not h or not app_pid:
        return
    try:
        import ctypes
        from ctypes import wintypes

        k32 = ctypes.WinDLL("kernel32", use_last_error=True)
        PROCESS_TERMINATE = 0x0001
        PROCESS_SET_QUOTA = 0x0100

        OpenProcess = k32.OpenProcess
        OpenProcess.restype = wintypes.HANDLE
        OpenProcess.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]

        AssignProcessToJobObject = k32.AssignProcessToJobObject
        AssignProcessToJobObject.restype = wintypes.BOOL
        AssignProcessToJobObject.argtypes = [wintypes.HANDLE, wintypes.HANDLE]

        CloseHandle = k32.CloseHandle
        CloseHandle.argtypes = [wintypes.HANDLE]

        hproc = OpenProcess(PROCESS_TERMINATE | PROCESS_SET_QUOTA, False, int(app_pid))
        if hproc:
            try:
                AssignProcessToJobObject(h, hproc)
            finally:
                CloseHandle(hproc)
    except Exception:
        pass


def cleanup_stale_lock():
    """
    서버 시작 시 호출 — 이전 강제 종료로 남은 Excel 소유 잠금 파일(~$<파일명>)을 제거.
    아직 살아 있는 Excel이 파일을 쥐고 있으면 삭제가 실패하므로 그대로 둔다(정상 동작).
    """
    try:
        d = os.path.dirname(EXCEL_PATH)
        base = os.path.basename(EXCEL_PATH)
        lock = os.path.join(d, "~$" + base)
        if os.path.exists(lock):
            os.remove(lock)
    except Exception:
        pass


def shutdown():
    """서버 정상 종료 시 호출 — 서버가 연 숨김 Excel을 닫는다."""
    global _persistent_book, _persistent_opened
    if _persistent_opened and _persistent_book is not None:
        try:
            _persistent_book.app.quit()
        except Exception:
            pass
    _persistent_book = None
    _persistent_opened = False


# 인터프리터 정상 종료 시 자동 정리(강제 종료는 위 Job Object가 담당).
atexit.register(shutdown)


def _get_book():
    """
    워크북 레퍼런스를 반환.
    1. 사용자가 Excel에서 이미 연 경우 → 그 인스턴스 재사용 (우선순위)
    2. 서버가 연 숨김 인스턴스가 살아 있으면 → 재사용
    3. 없으면 → 새 숨김 앱으로 열고 모듈 변수에 보관
    """
    global _persistent_book, _persistent_opened

    # 1. 사용자가 visible Excel에서 열어 놓은 경우만 재사용
    #    visible=False 인 앱은 서버가 열었을 숨김 앱이므로 건너뜀.
    #    이 체크를 빠뜨리면 자기 자신의 숨김 인스턴스를 발견 →
    #    quit() 호출 후 이미 죽은 COM 객체를 반환하는 버그가 발생.
    for app in xw.apps:
        if not app.visible:
            continue   # ← 핵심: 숨김 앱은 건너뜀
        for book in app.books:
            try:
                if book.fullname.lower() == EXCEL_PATH.lower():
                    # 사용자 visible 인스턴스 발견 → 서버 숨김 인스턴스 종료
                    if _persistent_opened and _persistent_book is not None:
                        try:
                            _persistent_book.app.quit()
                        except Exception:
                            pass
                        _persistent_book = None
                        _persistent_opened = False
                    return book
            except Exception:
                continue

    # 2. 서버 숨김 인스턴스 유효성 확인
    if _persistent_book is not None:
        try:
            _ = _persistent_book.fullname  # COM 유효성 검사
            return _persistent_book
        except Exception:
            _persistent_book = None
            _persistent_opened = False

    # 3. 새 숨김 앱 열기
    hidden_app = xw.App(visible=False)
    hidden_app.display_alerts = False
    # 강제 종료에도 파일을 잡지 않도록 Excel 프로세스를 Job에 묶는다.
    try:
        _bind_excel_to_job(hidden_app.pid)
    except Exception:
        pass
    try:
        book = hidden_app.books.open(EXCEL_PATH, read_only=False)
    except Exception:
        try:
            hidden_app.quit()
        except Exception:
            pass
        raise
    _persistent_book = book
    _persistent_opened = True
    return book


LAST_COL   = "S"
SHEET_LATE = "지각"
LATE_HEADERS = ["학번", "이름", "날짜", "물품", "비고"]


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


def _col_letter(n: int) -> str:
    result = ""
    while n:
        n, r = divmod(n - 1, 26)
        result = chr(65 + r) + result
    return result


# ──────────────────────────────────────────────
# 지각 시트 관련 내부 헬퍼
# ──────────────────────────────────────────────

_LATE_DATA_START = 3
_LATE_COL_RANGE  = "B:E"


def _get_late_ws(book):
    try:
        return book.sheets[SHEET_LATE]
    except Exception:
        return None


def _late_last_row(ws) -> int:
    last = ws.range("B1048576").end("up").row
    return last if last >= _LATE_DATA_START else _LATE_DATA_START - 1


def _read_late_from_ws(ws) -> list[dict]:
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


def _read_items_from_ws(ws) -> dict:
    try:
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


def _write_items_to_ws(ws, items_dict: dict) -> None:
    """시트 전체를 지우고 items_dict를 다시 씀."""
    ws.clear_contents()
    categories = list(items_dict.keys())
    if not categories:
        return
    max_len = max((len(v) for v in items_dict.values()), default=0)
    rows = [categories]
    for ri in range(max_len):
        row = []
        for cat in categories:
            codes = items_dict[cat]
            row.append(codes[ri] if ri < len(codes) else None)
        rows.append(row)
    end_col = _col_letter(len(categories))
    ws.range(f"A1:{end_col}{max_len + 1}").value = rows


# ──────────────────────────────────────────────
# Public API — 읽기
# ──────────────────────────────────────────────

def read_all_rentals() -> list[dict]:
    cached = _cache.get('rentals')
    if cached is not None:
        return cached
    with _lock:
        cached = _cache.get('rentals')
        if cached is not None:
            return cached
        book = _get_book()
        ws = book.sheets[SHEET_RENTAL]
        last_row = _last_data_row(ws)
        if last_row < 2:
            result = []
        else:
            data = ws.range(f"A2:{LAST_COL}{last_row}").value
            if not data:
                result = []
            else:
                if not isinstance(data[0], list):
                    data = [data]
                result = [_parse_row(row) for row in data if row[0] is not None]
        _cache['rentals'] = result
        return result


def read_items() -> dict:
    cached = _cache.get('items')
    if cached is not None:
        return cached
    with _lock:
        cached = _cache.get('items')
        if cached is not None:
            return cached
        book = _get_book()
        result = _read_items_from_ws(book.sheets["물품"])
        _cache['items'] = result
        return result


def add_item_code(category: str, code: str) -> None:
    """카테고리에 코드 추가. 카테고리가 없으면 새로 생성."""
    with _lock:
        book = _get_book()
        ws = book.sheets["물품"]
        cur = _read_items_from_ws(ws)
        if category not in cur:
            cur[category] = []
        if code in cur[category]:
            raise ValueError(f"코드 '{code}'가 이미 '{category}'에 존재합니다.")
        cur[category].append(code)
        _write_items_to_ws(ws, cur)
        book.save()
        _invalidate('items')


def delete_item_code(category: str, code: str) -> None:
    """카테고리에서 코드 삭제. 카테고리가 비면 카테고리도 제거."""
    with _lock:
        book = _get_book()
        ws = book.sheets["물품"]
        cur = _read_items_from_ws(ws)
        if category not in cur or code not in cur[category]:
            raise ValueError(f"'{code}'을(를) '{category}'에서 찾을 수 없습니다.")
        cur[category].remove(code)
        if not cur[category]:
            del cur[category]
        _write_items_to_ws(ws, cur)
        book.save()
        _invalidate('items')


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
            # 책임자 시트 구조: A1=레이블("이름"), B1,C1,...=이름들 (가로 배열)
            last_col = ws.range("A1").end("right").column
            if last_col < 2:
                result = []
            else:
                data = ws.range(f"B1:{_col_letter(last_col)}1").value
                if not data:
                    result = []
                elif not isinstance(data, list):
                    result = [str(data)]
                else:
                    result = [str(v) for v in data if v]
        except Exception:
            result = []
        _cache['managers'] = result
        return result


def read_manager_schedule() -> dict:
    """책임자 시트의 행1(이름)+행2(요일)를 읽어 스케줄 dict 반환.
    시트 구조: A1=레이블, B1+C1+...=이름 / A2=레이블, B2+C2+...=요일
    반환 형식: {"월": ["이윤석"], "화": ["조예성"], ...}
    쉼표 구분 복수 요일 지원 (예: "월,목").
    """
    VALID_DAYS = {"월", "화", "수", "목", "금", "토", "일"}
    with _lock:
        try:
            book = _get_book()
            ws = book.sheets["책임자"]
            last_col = ws.range("A1").end("right").column
            if last_col < 2:
                return {day: [] for day in ["월", "화", "수", "목", "금", "토", "일"]}
            end_col = _col_letter(last_col)
            # 행1: 이름, 행2: 요일
            names_row = ws.range(f"B1:{end_col}1").value
            days_row  = ws.range(f"B2:{end_col}2").value
            if not isinstance(names_row, list):
                names_row = [names_row]
            if not isinstance(days_row, list):
                days_row = [days_row]
            result = {day: [] for day in ["월", "화", "수", "목", "금", "토", "일"]}
            for name_val, day_val in zip(names_row, days_row):
                name = _s(name_val)
                day_cell = _s(day_val)
                if not name or not day_cell:
                    continue
                for day in [d.strip() for d in day_cell.split(",")]:
                    if day in VALID_DAYS and name not in result[day]:
                        result[day].append(name)
            return result
        except Exception:
            return {day: [] for day in ["월", "화", "수", "목", "금", "토", "일"]}


def write_manager_schedule(schedule: dict) -> None:
    """스케줄 dict를 책임자 시트 행2(요일 행)에 씀.
    시트 구조: 행1=이름들(B1+), 행2=요일들(B2+) — 이름 바로 아래에 요일
    A2에 "요일" 레이블 기록. 스케줄에 없는 이름은 빈칸으로 둠.
    """
    with _lock:
        try:
            book = _get_book()
            ws = book.sheets["책임자"]
            last_col = ws.range("A1").end("right").column
            if last_col < 2:
                return
            # A2에 "요일" 레이블 기록
            ws.range("A2").value = "요일"
            end_col = _col_letter(last_col)
            # 행1에서 이름 읽기
            names_row = ws.range(f"B1:{end_col}1").value
            if not isinstance(names_row, list):
                names_row = [names_row]
            # 역방향 맵: 이름 → 요일 목록
            name_to_days: dict = {}
            for day, names in schedule.items():
                for name in names:
                    if name not in name_to_days:
                        name_to_days[name] = []
                    if day not in name_to_days[name]:
                        name_to_days[name].append(day)
            # 행2에 요일 쓰기 (이름 순서 유지)
            day_values = []
            for v in names_row:
                name = _s(v)
                if name and name in name_to_days:
                    day_values.append(",".join(name_to_days[name]))
                else:
                    day_values.append("")
            ws.range(f"B2:{end_col}2").value = day_values
            book.save()
            _invalidate('managers')
        except Exception:
            pass


def read_late_list() -> list[dict]:
    cached = _cache.get('late_list')
    if cached is not None:
        return cached
    with _lock:
        cached = _cache.get('late_list')
        if cached is not None:
            return cached
        book = _get_book()
        ws = _get_late_ws(book)
        result = _read_late_from_ws(ws) if ws else []
        _cache['late_list'] = result
        return result


def read_all() -> dict:
    """단일 Excel 세션에서 모든 시트를 일괄 읽기. 배치 초기 로드용."""
    with _lock:
        book = _get_book()

        # 대여 이력
        try:
            ws = book.sheets[SHEET_RENTAL]
            last_row = _last_data_row(ws)
            if last_row < 2:
                rentals = []
            else:
                data = ws.range(f"A2:{LAST_COL}{last_row}").value
                if not data:
                    rentals = []
                else:
                    if not isinstance(data[0], list):
                        data = [data]
                    rentals = [_parse_row(row) for row in data if row[0] is not None]
        except Exception:
            rentals = []

        # 물품
        try:
            items = _read_items_from_ws(book.sheets["물품"])
        except Exception:
            items = {}

        # 책임자 (행1 가로 배열: A1=레이블, B1+C1+...=이름)
        try:
            ws_m = book.sheets["책임자"]
            last_col_m = ws_m.range("A1").end("right").column
            if last_col_m < 2:
                managers = []
            else:
                data_m = ws_m.range(f"B1:{_col_letter(last_col_m)}1").value
                if not data_m:
                    managers = []
                elif not isinstance(data_m, list):
                    managers = [str(data_m)]
                else:
                    managers = [str(v) for v in data_m if v]
        except Exception:
            managers = []

        # 지각 목록
        ws_l = _get_late_ws(book)
        late_list = _read_late_from_ws(ws_l) if ws_l else []

        # 캐시 갱신
        _cache['rentals']  = rentals
        _cache['items']    = items
        _cache['managers'] = managers
        _cache['late_list'] = late_list

        return {
            'rentals':   rentals,
            'items':     items,
            'managers':  managers,
            'late_list': late_list,
        }


# ──────────────────────────────────────────────
# Public API — 쓰기 (캐시 무효화 포함)
# ──────────────────────────────────────────────

def sync_overdue() -> int:
    """마감 초과된 대여(status 빈칸 + 코드 있음)를 X로 업데이트. 변경된 건수 반환."""
    now = datetime.now()
    with _lock:
        book = _get_book()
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
            status    = _s(row[17])
            itemCode1 = _s(row[9])
            date_str  = _d(row[1])
            if status == "" and itemCode1 != "":
                items = [_s(row[8]), _s(row[10]), _s(row[12]), _s(row[14])]
                if now > _calc_deadline(date_str, items):
                    overdue.append(i + 2)
        if overdue:
            for excel_row in overdue:
                ws.range(f"R{excel_row}").value = "X"
            book.save()
            _invalidate('rentals')
        return len(overdue)


def append_rental(rental: dict) -> dict:
    with _lock:
        book = _get_book()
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
            rental.get("email", ""),
            rental.get("item1", ""),
            rental.get("itemCode1", ""),
            rental.get("item2", ""),
            rental.get("itemCode2", ""),
            rental.get("item3", ""),
            rental.get("itemCode3", ""),
            rental.get("item4", ""),
            rental.get("itemCode4", ""),
            rental.get("manager", ""),
            rental.get("status", ""),
            rental.get("notes", ""),
        ]
        book.save()
        _invalidate('rentals')
        return {**rental, "id": new_id}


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
        book = _get_book()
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
                _invalidate('rentals')
                if fields.get("status") == "△":
                    full = ws.range(f"A{excel_row}:{LAST_COL}{excel_row}").value
                    rental_data = _parse_row(full)
                    _append_late(book, rental_data)
                return True
        return False


def update_rental_status(rental_id: int, status: str, notes: Optional[str] = None) -> bool:
    fields = {"status": status}
    if notes is not None:
        fields["notes"] = notes
    return update_rental(rental_id, fields)


def _append_late(book, rental: dict):
    """update_rental 내에서 이미 열린 book을 재사용."""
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
    _invalidate('late_list')


def add_to_late_list(entry: dict) -> None:
    with _lock:
        book = _get_book()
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
        _invalidate('late_list')


def update_late_entry(excel_row: int, entry: dict) -> bool:
    if excel_row < _LATE_DATA_START:
        return False
    with _lock:
        book = _get_book()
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
        _invalidate('late_list')
        return True


def delete_from_late_list(excel_row: int) -> bool:
    if excel_row < _LATE_DATA_START:
        return False
    with _lock:
        book = _get_book()
        ws = _get_late_ws(book)
        if ws is None:
            return False
        ws.range(f"{excel_row}:{excel_row}").delete()
        book.save()
        _invalidate('late_list')
        return True


# ──────────────────────────────────────────────
# 직접 편집 API
# ──────────────────────────────────────────────

def list_sheets() -> list[str]:
    """워크북의 모든 시트 이름 목록."""
    with _lock:
        book = _get_book()
        return [ws.name for ws in book.sheets]


def _cell_to_str(v) -> str:
    if v is None:
        return ""
    if isinstance(v, bool):
        return "TRUE" if v else "FALSE"
    if isinstance(v, datetime):
        return v.strftime("%Y-%m-%d")
    if isinstance(v, date):
        return v.isoformat()
    if isinstance(v, float):
        return str(int(v)) if v == int(v) else str(v)
    return str(v).strip()


def read_sheet_raw(sheet_name: str) -> dict:
    """시트 전체를 문자열 2D 배열로 반환. {rows, nrows, ncols}"""
    with _lock:
        book = _get_book()
        try:
            ws = book.sheets[sheet_name]
        except Exception:
            raise ValueError(f"시트 '{sheet_name}' 없음")

        try:
            ur   = ws.used_range
            nrow = ur.rows.count
            ncol = ur.columns.count
            if nrow < 1 or ncol < 1:
                return {"rows": [], "nrows": 0, "ncols": 0}
            end_cell = f"{_col_letter(ncol)}{nrow}"
            data = ws.range(f"A1:{end_cell}").value
        except Exception:
            return {"rows": [], "nrows": 0, "ncols": 0}

        if data is None:
            return {"rows": [], "nrows": 0, "ncols": 0}
        # xlwings: 1행이면 list, 여러 행이면 list of list
        if not isinstance(data, list):
            data = [[data]]
        elif not isinstance(data[0], list):
            data = [data]

        ncols = max((len(row) for row in data), default=0)
        rows = []
        for row in data:
            cells = [_cell_to_str(v) for v in row]
            while len(cells) < ncols:
                cells.append("")
            rows.append(cells)
        return {"rows": rows, "nrows": len(rows), "ncols": ncols}


def write_sheet_raw(sheet_name: str, rows: list) -> None:
    """시트 내용 전체를 rows(문자열 2D 배열)로 덮어씀. 캐시 무효화 포함."""
    _CACHE_KEY_MAP = {
        SHEET_RENTAL: "rentals",
        "물품":       "items",
        "책임자":     "managers",
        SHEET_LATE:   "late_list",
    }
    with _lock:
        book = _get_book()
        try:
            ws = book.sheets[sheet_name]
        except Exception:
            raise ValueError(f"시트 '{sheet_name}' 없음")
        try:
            ws.used_range.clear_contents()
        except Exception:
            pass
        if rows:
            ws.range("A1").value = rows
        book.save()
        key = _CACHE_KEY_MAP.get(sheet_name)
        if key:
            _invalidate(key)


def clear_all_rentals() -> int:
    with _lock:
        book = _get_book()
        ws = book.sheets[SHEET_RENTAL]
        last_row = _last_data_row(ws)
        if last_row < 2:
            return 0
        deleted = last_row - 1
        ws.range(f"2:{last_row}").delete()
        book.save()
        _invalidate('rentals')
        return deleted
