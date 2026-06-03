@echo off
chcp 65001 > nul
echo =============================================
echo  ngrok - Zapier 웹훅용 외부 노출
echo =============================================
echo.
echo  ngrok이 설치되어 있어야 합니다.
echo  없으면: https://ngrok.com/download 에서 설치
echo.

where ngrok > nul 2>&1
if %errorlevel% neq 0 (
    echo  [오류] ngrok을 찾을 수 없습니다.
    echo.
    echo  설치 방법:
    echo   1. https://ngrok.com/download 접속
    echo   2. Windows 버전 다운로드 후 압축 해제
    echo   3. ngrok.exe 를 이 폴더에 복사하거나 PATH에 추가
    echo.
    pause
    exit /b 1
)

echo  API 서버(포트 8000)를 외부에 노출합니다...
echo  시작 후 표시되는 https://xxxx.ngrok.io 주소를 Zapier에 입력하세요.
echo  웹훅 URL 형식: https://xxxx.ngrok.io/api/webhook/zapier
echo.
ngrok http 8000
