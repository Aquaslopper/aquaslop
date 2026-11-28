@echo off
setlocal

cd /d "%~dp0"

echo ========================================
echo TinyAI - local browser language model
echo ========================================
echo.
echo Server starting...
echo A separate server window will open so you can see logs.
echo To stop: close the TinyAI Server window.
echo.

where python >nul 2>nul
if errorlevel 1 (
    echo Python 3 was not found on PATH.
    echo Please install Python 3, then run this launcher again.
    pause
    exit /b 1
)

start "TinyAI Server" cmd /k python server.py --host 0.0.0.0 --port 8000

echo Waiting for the server to initialize...
timeout /t 3 /nobreak >nul

echo Opening Firefox at http://localhost:8000/ ...

if exist "C:\Program Files\Mozilla Firefox\firefox.exe" (
    start "" "C:\Program Files\Mozilla Firefox\firefox.exe" "http://localhost:8000/"
) else if exist "C:\Program Files (x86)\Mozilla Firefox\firefox.exe" (
    start "" "C:\Program Files (x86)\Mozilla Firefox\firefox.exe" "http://localhost:8000/"
) else (
    where firefox >nul 2>nul
    if not errorlevel 1 (
        start firefox "http://localhost:8000/"
    ) else (
        echo Firefox was not found; opening the default browser instead.
        start "" "http://localhost:8000/"
    )
)

echo.
echo TinyAI should now be open in your browser.
echo To stop: close the TinyAI Server window.
timeout /t 5 /nobreak >nul
endlocal
