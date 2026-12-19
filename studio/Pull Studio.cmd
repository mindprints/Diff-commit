@echo off
setlocal
cd /d "%~dp0" || exit /b 1
for /f %%b in ('git branch --show-current') do set "branch=%%b"
if not "%branch%"=="studio/isolated-trial" (
  echo Open the studio/isolated-trial checkout to update Studio.
  pause
  exit /b 1
)
for /f %%s in ('git rev-parse HEAD') do set "before=%%s"
git pull --ff-only origin studio/isolated-trial || goto failed
git diff --quiet "%before%" HEAD -- package.json package-lock.json
if errorlevel 1 (
  echo Dependencies changed. Close Studio Dev, then run npm ci in this folder and reopen it.
) else (
  git diff --quiet "%before%" HEAD -- main.cjs router.cjs
  if errorlevel 1 (
    echo Restart Studio Dev to load the desktop changes.
  ) else (
    echo Studio Dev reloads interface changes automatically.
  )
)
pause
exit /b 0

:failed
echo Update stopped. Check the Git message above.
pause
exit /b 1
