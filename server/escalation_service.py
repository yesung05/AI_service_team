"""연체 에스컬레이션 로그 — escalation_log.json
key: "{rental_id}_{stage}"  value: 발송 시각
중복 발송 방지 목적.
"""
import json, threading
from datetime import datetime
from pathlib import Path

LOG_FILE = Path(__file__).parent / "escalation_log.json"
_lock = threading.Lock()


def _load() -> dict:
    if LOG_FILE.exists():
        try:
            return json.loads(LOG_FILE.read_text(encoding="utf-8"))
        except Exception:
            pass
    return {}


def _save(data: dict):
    LOG_FILE.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")


def already_sent(rental_id: int, stage: int) -> bool:
    with _lock:
        return f"{rental_id}_{stage}" in _load()


def mark_sent(rental_id: int, stage: int):
    with _lock:
        data = _load()
        data[f"{rental_id}_{stage}"] = datetime.now().isoformat()
        _save(data)


def clear_rental(rental_id: int):
    """반납 처리 시 에스컬레이션 기록 삭제."""
    with _lock:
        data = _load()
        keys = [k for k in data if k.startswith(f"{rental_id}_")]
        for k in keys:
            del data[k]
        _save(data)
