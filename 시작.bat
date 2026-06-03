@echo off
cd /d "%~dp0"
echo Starting API server (port 8000)...
start "API Server" cmd /k "cd /d "%~dp0server" && pip install -r requirements.txt -q && uvicorn main:app --reload --port 8000"
timeout /t 4 /nobreak > nul
echo Starting Dashboard (port 5173)...
start "Dashboard" cmd /k "cd /d "%~dp0rental-dashboard" && npm run dev"
timeout /t 4 /nobreak > nul
start http://localhost:5173
echo.
echo Dashboard : http://localhost:5173
echo API Docs  : http://localhost:8000/docs
echo.
echo Close each window to stop the server.