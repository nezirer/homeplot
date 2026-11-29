#!/bin/sh
# macOS: double-click to start Homeplot (opens Homeplot in your browser). Close this window to stop it.
cd "$(dirname "$0")" || exit 1
if ! command -v python3 >/dev/null 2>&1 || ! python3 -c 'import sys; sys.exit(sys.version_info < (3, 9))' 2>/dev/null; then
  echo "Python 3.9 or newer is needed: install it from https://www.python.org/downloads/ (or run: xcode-select --install), then try again."
  read -r _
  exit 1
fi
python3 serve.py 8780 --open || { echo; echo "Homeplot stopped with an error, see above. Press Enter to close."; read -r _; exit 1; }
