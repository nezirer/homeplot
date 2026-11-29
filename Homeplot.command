#!/bin/sh
# macOS: double-click to start Homeplot (opens http://localhost:8780 in your browser). Close this window to stop it.
cd "$(dirname "$0")" || exit 1
if ! command -v python3 >/dev/null 2>&1; then
  echo "Python 3 is needed: install it from https://www.python.org/downloads/ (or run: xcode-select --install), then try again."
  read -r _
  exit 1
fi
exec python3 serve.py 8780 --open
