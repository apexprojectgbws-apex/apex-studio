@echo off
setlocal
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js was not found.
  echo Install Node.js LTS from https://nodejs.org/ then run this file again.
  pause
  exit /b 1
)
set "APEX_PORT=4173"
if exist "%~dp0.env" (
  for /f "usebackq tokens=1,* delims==" %%A in ("%~dp0.env") do (
    if /i "%%A"=="APEX_PORT" set "APEX_PORT=%%B"
  )
)
echo Starting APEX Studio on http://127.0.0.1:%APEX_PORT%
start "APEX Studio Server" /D "%~dp0" cmd /k node server.js
timeout /t 3 /nobreak >nul
start "" "http://127.0.0.1:%APEX_PORT%"
endlocal
