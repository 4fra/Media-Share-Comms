@echo off
cd /d "%~dp0"
echo Building shared packages...
call pnpm --filter @media-share/shared build
if errorlevel 1 (
    echo Build failed!
    pause
    exit /b 1
)
echo Starting Tauri desktop app...
call pnpm --filter client tauri dev
pause