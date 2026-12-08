@echo off
setlocal
cd /d "%~dp0"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0PUSH-TO-GITHUB.ps1"
if errorlevel 1 (
  echo.
  echo Upload did not complete. Read the error above.
  pause
  exit /b 1
)
echo.
echo Upload command completed. Check the repository and Actions workflow.
pause
