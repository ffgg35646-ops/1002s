@echo off
setlocal
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js 20 is required on the build PC.& pause & exit /b 1)
where npm >nul 2>nul || (echo npm was not found.& pause & exit /b 1)
echo Installing build dependencies (internet required)...
npm install --no-audit --no-fund
if errorlevel 1 goto failed
echo Checking recovered source files...
npm run check
if errorlevel 1 goto failed
echo Building Windows 7 x64 portable executable...
npm run dist:portable
if errorlevel 1 goto failed
echo Build completed. See the release folder.
pause
exit /b 0
:failed
echo Build did not complete. Review the error above.
pause
exit /b 1
