import os

# Path to the Excel file
EXCEL_PATH = os.environ.get(
    "EXCEL_PATH",
    r"I:\DMU\인공지능서비스프로젝트\TeamProject\2026학년 제58대 한울타리 총학생회 빌려드립니다 엑셀 수정본.xlsm",
)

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
