"""방문 예약 — reservations.json으로 관리 (1시간 슬롯 단위)."""
import json
import threading
from pathlib import Path

RESERVATIONS_FILE = Path(__file__).parent / "reservations.json"
_lock = threading.Lock()


def _load() -> list:
    if RESERVATIONS_FILE.exists():
        try:
            return json.loads(RESERVATIONS_FILE.read_text(encoding="utf-8"))
        except Exception:
            return []
    return []


def _save(data: list):
    RESERVATIONS_FILE.write_text(
        json.dumps(data, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )


def add(data: dict) -> str:
    """예약 추가. slot_id를 반환."""
    from datetime import datetime
    import random, string
    date = data.get("date", "")
    hour = data.get("hour", 0)
    suffix = "".join(random.choices(string.ascii_lowercase + string.digits, k=4))
    slot_id = f"{date.replace('-', '')}-{hour:02d}-{suffix}"
    entry = {
        **data,
        "slot_id": slot_id,
        "created_at": datetime.now().strftime("%Y-%m-%dT%H:%M:%S"),
    }
    with _lock:
        items = _load()
        items.append(entry)
        _save(items)
    return slot_id


def get_all() -> list:
    with _lock:
        return _load()


def get_by_date(date: str) -> list:
    with _lock:
        return [r for r in _load() if r.get("date") == date]


def remove(slot_id: str) -> dict | None:
    """slot_id에 해당하는 예약을 삭제하고 반환. 없으면 None."""
    with _lock:
        items = _load()
        found = next((r for r in items if r.get("slot_id") == slot_id), None)
        if found:
            _save([r for r in items if r.get("slot_id") != slot_id])
        return found


def count_for_slot(date: str, hour: int) -> int:
    """특정 날짜·시간 슬롯의 현재 예약 수."""
    with _lock:
        return sum(
            1 for r in _load()
            if r.get("date") == date and r.get("hour") == hour
        )
