"""거절된 대여 신청 로그 — rejected.json"""
import json
import threading
from datetime import datetime
from pathlib import Path

REJECTED_FILE = Path(__file__).parent / "rejected.json"
_lock = threading.Lock()


def _load() -> list:
    if REJECTED_FILE.exists():
        try:
            return json.loads(REJECTED_FILE.read_text(encoding="utf-8"))
        except Exception:
            return []
    return []


def _save(data: list):
    REJECTED_FILE.write_text(
        json.dumps(data, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )


def add(rental: dict, reason: str) -> None:
    with _lock:
        items = _load()
        items.insert(0, {
            **rental,
            "rejected_at": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
            "reason": reason or "",
        })
        _save(items)


def get_all() -> list:
    with _lock:
        return _load()


def remove(rejected_id: str) -> bool:
    """로그에서 특정 항목 삭제 (관리용)."""
    with _lock:
        items = _load()
        filtered = [r for r in items if r.get("pending_id") != rejected_id]
        if len(filtered) == len(items):
            return False
        _save(filtered)
        return True
