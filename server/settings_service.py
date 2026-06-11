"""서비스 설정 — settings.json"""
import json, threading
from pathlib import Path

SETTINGS_FILE = Path(__file__).parent / "settings.json"
_lock = threading.Lock()

DEFAULTS = {
    "auto_approve":              False,    # 자동 승인 에이전트
    "auto_email_enabled":        False,    # 반납 안내 이메일 자동 발송
    "auto_email_time":           "18:00",  # 반납 안내 발송 시각
    "escalation_stage1_enabled": False,    # 연체 1단계 알림
    "escalation_stage1_time":    "18:40",  # 1단계 발송 시각
    "escalation_stage2_enabled": False,    # 연체 2단계 알림
    "escalation_stage3_enabled": False,    # 연체 3단계 알림
    "escalation_stage23_time":   "09:00",  # 2·3단계 발송 시각
    "weekly_summary_enabled":    False,    # 주간 브리핑 이메일
    "weekly_summary_email":      "",       # 수신 이메일 주소
    "weekly_summary_day":        "월",     # 발송 요일 (월~일)
    "weekly_summary_time":       "09:00",  # 발송 시각
    # 대여 운영 상태
    "rental_open":               True,     # 현재 대여 가능 여부
    "rental_closed_reason":      "대여 가능시간이 아닙니다",  # 중단 사유
    "rental_auto_schedule":      False,    # 자동 시간 스케줄 사용 여부
    "rental_open_time":          "09:00",  # 자동 시작 시각
    "rental_close_time":         "18:30",  # 자동 종료 시각
    # 방문 예약
    "reservation_enabled":       True,     # 예약 시스템 ON/OFF
    "reservation_start_hour":    9,        # 예약 가능 시작 시간 (9 = 09:00)
    "reservation_end_hour":      18,       # 예약 가능 종료 시간 (마지막 슬롯 17:00~18:00)
    "reservation_max_per_slot":  1,        # 슬롯당 최대 예약 수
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
        # DEFAULTS 키만 저장 (불필요한 구형 키 자동 제거)
        merged = {k: settings.get(k, v) for k, v in DEFAULTS.items()}
        SETTINGS_FILE.write_text(
            json.dumps(merged, ensure_ascii=False, indent=2),
            encoding="utf-8",
        )
