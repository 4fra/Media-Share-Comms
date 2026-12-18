@echo off
cd /d "%~dp0"
echo Building client and shared packages...
call pnpm --filter client... build
if errorlevel 1 (
    echo Build failed!
    pause
    exit /b 1
)
echo Starting client...
call pnpm --filter client preview
pause
