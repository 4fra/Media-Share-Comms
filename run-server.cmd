@echo off
cd /d "%~dp0"
echo Building server and shared packages...
call pnpm --filter @media-share/server... build
if errorlevel 1 (
    echo Build failed!
    pause
    exit /b 1
)
echo Starting server...
call pnpm --filter @media-share/server start
pause
