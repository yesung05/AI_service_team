"""서비스 설정 — settings.json"""
import json, threading
from pathlib import Path

SETTINGS_FILE = Path(__file__).parent / "settings.json"
_lock = threading.Lock()

DEFAULTS = {
    "auto_approve":              False,   # 자동 승인 On/Off
    "auto_email_enabled":        False,   # 18:00 반납 안내 이메일 자동 발송
    "escalation_stage1_enabled": False,   # 연체 1단계 알림 (당일 18:40)
    "escalation_stage2_enabled": False,   # 연체 2단계 알림 (다음날 09:00)
    "escalation_stage3_enabled": False,   # 연체 3단계 알림 (3일+ 초과)
    "escalation_summary_enabled": False,  # 관리자 연체 요약 이메일
    "escalation_summary_email":   "",     # 요약 이메일 수신 주소
    "escalation_summary_time":    "18:30", # 요약 발송 시각 (HH:MM)
}


def load() -> dict:
    with _lock:
        if SETTINGS_FILE.exists():
            try:
                data = json.loads(SETTINGS_FILE.read_text(encoding="utf-8"))
                return {**DEFAULTS, **data}
            except Exception:
                pass
        return dict(DEFAULTS)


def save(settings: dict) -> None:
    with _lock:
        merged = {**DEFAULTS, **settings}
        SETTINGS_FILE.write_text(
            json.dumps(merged, ensure_ascii=False, indent=2),
            encoding="utf-8",
        )
