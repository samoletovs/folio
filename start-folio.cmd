@echo off
setlocal
rem One-click local start for folio on Windows. Financial data stays in encrypted browser storage.
cd /d "%~dp0addon" || goto :fail

where node >nul 2>nul || (echo folio needs Node.js 22.18 or later from https://nodejs.org/ & goto :fail)
node -e "const [a,b]=process.versions.node.split('.').map(Number);process.exit(a>22||(a===22&&b>=18)?0:1)" || (echo folio needs Node.js 22.18 or later from https://nodejs.org/ & goto :fail)

rem If folio is already running, open it instead of rebuilding under the running server.
node -e "require('http').get('http://127.0.0.1:4179/',r=>{r.resume();process.exit(r.statusCode===200?0:1)}).on('error',()=>process.exit(1))" && (
  echo folio is already running at http://127.0.0.1:4179/
  if /i not "%~1"=="--no-open" start "" "http://127.0.0.1:4179/"
  exit /b 0
)

rem Reinstall only when package-lock.json is newer than the last install.
node -e "const fs=require('fs');let i=0;try{i=fs.statSync('node_modules/.package-lock.json').mtimeMs}catch{}process.exit(i>=fs.statSync('package-lock.json').mtimeMs?0:1)" || (
  echo Installing locked dependencies...
  call npm ci || goto :fail
)

echo Building folio...
call npm run build:standalone || goto :fail

echo Keep this window open while you use folio. Close it to stop folio.
if /i "%~1"=="--no-open" (
  call npm start
) else (
  call npm start -- --open
)
if errorlevel 1 goto :fail
exit /b 0

:fail
echo.
echo folio could not start. Read the message above.
pause
exit /b 1
