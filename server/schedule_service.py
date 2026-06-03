"""요일별 당직 시간표 — schedule.json"""
import json, threading
from pathlib import Path

SCHEDULE_FILE = Path(__file__).parent / "schedule.json"
DAYS = ["월", "화", "수", "목", "금", "토", "일"]
_lock = threading.Lock()


def _default() -> dict:
    return {day: [] for day in DAYS}


def load() -> dict:
    with _lock:
        if SCHEDULE_FILE.exists():
            try:
                data = json.loads(SCHEDULE_FILE.read_text(encoding="utf-8"))
                # 누락된 요일 보정
                for day in DAYS:
                    data.setdefault(day, [])
                return data
            except Exception:
                pass
        return _default()


def save(schedule: dict) -> None:
    with _lock:
        SCHEDULE_FILE.write_text(
            json.dumps(schedule, ensure_ascii=False, indent=2),
            encoding="utf-8",
        )
