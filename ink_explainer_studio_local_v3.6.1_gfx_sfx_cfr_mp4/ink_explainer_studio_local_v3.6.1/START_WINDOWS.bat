@echo off
title Ink Explainer Studio v3.6.1.1 - Local CFR MP4 Launcher
echo ========================================================
echo   INK EXPLAINER STUDIO v3.6.1.1 - OFFLINE CFR MP4 EDITOR
echo ========================================================
echo.
where python >nul 2>nul
if %errorlevel%==0 (
    echo Starting local studio server at http://localhost:8081 ...
    start "" "http://localhost:8081/index.html"
    python -m http.server 8081
) else (
    echo Opening index.html directly in your default browser...
    echo (Install Python for http://localhost Offline CFR MP4 WebCodecs engine)
    start "" "%~dp0index.html"
)
