@echo off
setlocal
set "SCRIPT_DIR=%~dp0"

where bun >nul 2>nul
if %errorlevel% equ 0 (
  bun "%SCRIPT_DIR%tdn.mjs" %*
  exit /b %errorlevel%
)

where node >nul 2>nul
if %errorlevel% equ 0 (
  node "%SCRIPT_DIR%tdn.mjs" %*
  exit /b %errorlevel%
)

echo Error: tdn-explorer necesita Node.js 18 o superior (o Bun).
exit /b 1
