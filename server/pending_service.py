"""
승인 대기 중인 대여 신청을 pending.json 파일로 관리.
웹훅 수신 → pending.json 저장
승인 → Excel 기록 후 pending.json에서 제거
거절 → pending.json에서 제거 (Excel에는 기록 안 함)
"""
import json
import threading
from pathlib import Path

PENDING_FILE = Path(__file__).parent / "pending.json"
_lock = threading.Lock()


def _load() -> list:
    if PENDING_FILE.exists():
        try:
            return json.loads(PENDING_FILE.read_text(encoding="utf-8"))
        except Exception:
            return []
    return []


def _save(data: list):
    PENDING_FILE.write_text(
        json.dumps(data, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )


def add(rental: dict) -> str:
    """승인 대기 목록에 추가. pending_id를 반환."""
    from datetime import datetime
    import random, string
    pid = datetime.now().strftime("%Y%m%d%H%M%S") + "".join(
        random.choices(string.ascii_lowercase, k=4)
    )
    with _lock:
        items = _load()
        items.append({**rental, "pending_id": pid})
        _save(items)
    return pid


def get_all() -> list:
    with _lock:
        return _load()


def remove(pending_id: str) -> dict | None:
    """pending_id에 해당하는 항목을 제거하고 반환. 없으면 None."""
    with _lock:
        items = _load()
        found = next((r for r in items if r.get("pending_id") == pending_id), None)
        if found:
            _save([r for r in items if r.get("pending_id") != pending_id])
        return found
