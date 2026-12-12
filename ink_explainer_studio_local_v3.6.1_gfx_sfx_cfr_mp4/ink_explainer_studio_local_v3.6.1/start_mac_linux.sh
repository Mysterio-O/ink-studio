#!/usr/bin/env bash
echo "========================================================"
echo "  INK EXPLAINER STUDIO v3.6.1.1 - OFFLINE CFR MP4 EDITOR"
echo "========================================================"
if command -v python3 >/dev/null 2>&1; then
  echo "Starting local studio server at http://localhost:8081 ..."
  (sleep 1 && (open "http://localhost:8081/index.html" 2>/dev/null || xdg-open "http://localhost:8081/index.html" 2>/dev/null)) &
  python3 -m http.server 8081
else
  open "index.html" 2>/dev/null || xdg-open "index.html" 2>/dev/null
fi
