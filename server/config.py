import os
from dotenv import load_dotenv

load_dotenv(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".env"))

# Path to the Excel file
# 저장소 구조 기준 상대경로로 계산 → PC/드라이브가 바뀌어도 동작 (D:, I: 무관).
# 필요 시 EXCEL_PATH 환경변수로 덮어쓸 수 있음.
_HERE = os.path.dirname(os.path.abspath(__file__))
_DEFAULT_EXCEL = os.path.normpath(os.path.join(
    _HERE, "..",
    "2026학년 제58대 한울타리 총학생회 빌려드립니다 엑셀 수정본.xlsm",
))
EXCEL_PATH = os.environ.get("EXCEL_PATH", _DEFAULT_EXCEL)

# Sheet names
SHEET_RENTAL = "빌려드립니다"
SHEET_ITEMS = "물품"
SHEET_DEPT = "학부/학과"
SHEET_MANAGER = "책임자"
SHEET_STAFF = "운영"

# Webhook secret (optional, set via env var for security)
WEBHOOK_SECRET = os.environ.get("WEBHOOK_SECRET", "")

# CORS origins
CORS_ORIGINS = os.environ.get("CORS_ORIGINS", "http://localhost:5173,http://localhost:4173").split(",")

# Zapier 이메일 발송 웹훅
ZAPIER_EMAIL_WEBHOOK = os.environ.get(
    "ZAPIER_EMAIL_WEBHOOK",
    "https://hooks.zapier.com/hooks/catch/26788077/4bz814p/",
)

# Zapier 연체 에스컬레이션 웹훅
ZAPIER_ESCALATION_WEBHOOK = os.environ.get(
    "ZAPIER_ESCALATION_WEBHOOK",
    "https://hooks.zapier.com/hooks/catch/26788077/4bktjsp/",
)

# Zapier 주간 브리핑 웹훅 (고정 — 설정 UI에서 변경 불가)
ZAPIER_WEEKLY_WEBHOOK = os.environ.get(
    "ZAPIER_WEEKLY_WEBHOOK",
    "https://hooks.zapier.com/hooks/catch/26788077/4bpsz4k/",
)

# OpenAI API 키 (물품 번호 카메라 인식용)
OPENAI_API_KEY = os.environ.get("OPENAI_API_KEY", "")
