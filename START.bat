@echo off
for /f "tokens=5" %%a in ('netstat -ano ^| findstr LISTENING ^| findstr ":3000 :8000"') do taskkill /F /PID %%a
start "Chaska Backend" /D "%~dp0backend" cmd /k .venv\Scripts\python.exe -m uvicorn app.main:app --port 8000
start "Chaska Website" /D "%~dp0frontend" cmd /k npm run dev
timeout /t 12
start http://localhost:3000
