#!/usr/bin/env bash
# Ink Explainer Studio — macOS / Linux launcher
set -e
cd "$(dirname "$0")"

echo "========================================================"
echo "  INK EXPLAINER STUDIO - Local Editor"
echo "========================================================"

if ! command -v npm >/dev/null 2>&1; then
  echo "npm not found. Install Node.js 20+ first."
  exit 1
fi

if [ -f dist/index.html ]; then
  echo "Found production build. Serving dist/ ..."
  if command -v python3 >/dev/null 2>&1; then
    (sleep 0.5 && open "http://localhost:8081/index.html" 2>/dev/null || xdg-open "http://localhost:8081/index.html" 2>/dev/null || true) &
    python3 -m http.server 8081
  else
    (sleep 0.5 && open "http://localhost:8081" 2>/dev/null || xdg-open "http://localhost:8081" 2>/dev/null || true) &
    npm run preview -- --port 8081 --strictPort
  fi
else
  echo "No dist/ found. Starting Vite dev server..."
  (sleep 1 && open "http://localhost:5173" 2>/dev/null || xdg-open "http://localhost:5173" 2>/dev/null || true) &
  npm run dev
fi
