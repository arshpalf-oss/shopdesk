@echo off
setlocal EnableExtensions
title shopdesk
cd /d "%~dp0"

echo(
echo   ============================================
echo     shopdesk - Desktop Billing ^& Inventory
echo   ============================================
echo(

where node >nul 2>nul
if errorlevel 1 (
  echo   [X] Node.js not found on this PC.
  echo       Install Node.js 20 LTS from https://nodejs.org then run me again.
  echo(
  pause
  exit /b 1
)

if not exist node_modules (
  echo   First run: installing dependencies... one-time, takes a minute.
  set ELECTRON_SKIP_BINARY_DOWNLOAD=1
  call npm install
  if errorlevel 1 (
    echo   [X] npm install failed. Check internet connection and try again.
    pause
    exit /b 1
  )
)

if not exist dist\index.html (
  echo   Building the interface... one-time.
  call npm run build
  if errorlevel 1 (
    echo   [X] Build failed. See errors above.
    pause
    exit /b 1
  )
)

set HOST=127.0.0.1
set PORT=8787

netstat -ano | findstr /C:":8787 " | findstr "LISTENING" >nul 2>nul
if not errorlevel 1 (
  echo   shopdesk is already running - opening the counter...
  start "" "http://127.0.0.1:8787"
  exit /b 0
)

echo   Starting shopdesk... browser will open at http://127.0.0.1:8787
echo   To stop the app: close the black window titled "shopdesk".
echo(

start "shopdesk" cmd /k "title shopdesk && node server\index.js"
timeout /t 2 /nobreak >nul
start "" "http://127.0.0.1:8787"
exit /b 0
