@echo off
setlocal
cd /d "%~dp0" || exit /b 1
if not exist "node_modules\electron\package.json" (
  call npm ci || goto failed
)
if not exist "node_modules\electron\dist\electron.exe" (
  call node_modules\.bin\install-electron.cmd || goto failed
)
start "" "node_modules\electron\dist\electron.exe" . --studio-dev
exit /b

:failed
echo Could not prepare Studio Dev. Check the errors above.
pause
exit /b 1
