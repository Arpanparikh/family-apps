@echo off
title Put your budget online
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is not installed. Get the LTS version from https://nodejs.org and try again.
  pause
  exit /b 1
)
node -e "const [a,b]=process.versions.node.split('.').map(Number);process.exit(a>22||(a===22&&b>=19)?0:1)"
if errorlevel 1 (
  echo Your Node.js is too old. Install the newest LTS version from https://nodejs.org and try again.
  pause
  exit /b 1
)
if not exist node_modules\wrangler (
  echo Installing Cloudflare's tool. This takes a minute...
  call npm install
  if errorlevel 1 (
    pause
    exit /b 1
  )
)
node scripts\setup.mjs
pause
