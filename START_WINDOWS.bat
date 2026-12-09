@echo off
title Ink Explainer Studio - Local Launcher
echo ========================================================
echo   INK EXPLAINER STUDIO - Local CFR MP4 Editor
echo ========================================================
echo.
cd /d "%~dp0"

where npm >nul 2>nul
if %errorlevel% neq 0 (
  echo npm not found. Install Node.js 20+ from https://nodejs.org
  pause
  exit /b 1
)

if exist "dist\index.html" (
  echo Found production build in dist\ .
  where python >nul 2>nul
  if %errorlevel%==0 (
    echo Serving dist\ on http://localhost:8081 ...
    start "" "http://localhost:8081/index.html"
    python -m http.server 8081 --directory dist
  ) else (
    echo Python not found - using vite preview on http://localhost:8081 ...
    start "" "http://localhost:8081"
    npm run preview -- --port 8081 --strictPort
  )
) else (
  echo No dist\ build found. Building first ...
  call npm run build
  if errorlevel 1 (
    echo Build failed. Falling back to dev server on http://localhost:5173 ...
    start "" "http://localhost:5173"
    npm run dev
    exit /b 0
  )
  echo Serving dist\ on http://localhost:8081 ...
  where python >nul 2>nul
  if %errorlevel%==0 (
    start "" "http://localhost:8081/index.html"
    python -m http.server 8081 --directory dist
  ) else (
    start "" "http://localhost:8081"
    npm run preview -- --port 8081 --strictPort
  )
)
