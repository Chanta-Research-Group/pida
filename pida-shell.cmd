@echo off
setlocal
pushd "%~dp0" || exit /b 1
where node.exe >nul 2>nul || (echo Install Node.js 22.19+ first. & goto fail)
if not exist node_modules (
  call npm.cmd ci --ignore-scripts --no-audit --no-fund
  if errorlevel 1 goto fail
)
node scripts\task.mjs pida shell .
if errorlevel 1 goto fail
popd
exit /b 0
:fail
pause
popd
exit /b 1
