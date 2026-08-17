@echo off
setlocal
if exist "%~dp0ChatTaskManager.exe" (
  start "" "%~dp0ChatTaskManager.exe"
  exit /b 0
)
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0start.ps1"
if errorlevel 1 pause
