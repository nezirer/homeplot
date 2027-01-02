#!/bin/sh
# macOS: double-click to start Homeplot (it opens in your browser). Close this window, or press Ctrl+C, to stop it.
# Needs Python 3.9 or newer: the one of Apple's Command Line Tools (/usr/bin/python3), python.org or Homebrew.
# First start of a downloaded copy: macOS blocks it (unidentified developer). Try to open it once, then go to
# System Settings > Privacy & Security and click Open Anyway; macOS remembers the choice.
# macOS 14 and earlier: Control-click Homeplot.command and choose Open also works.

pause() { printf '\n%s\n' "Press Enter to close this window."; read -r _; }
fail() { printf '\n%s\n' "$@"; pause; exit 1; }

cd "$(dirname "$0")" || fail "Cannot open the Homeplot folder."
[ -f serve.py ] || fail "serve.py is missing: keep Homeplot.command inside the Homeplot folder."

ok() { "$1" -c 'import sys; sys.exit(0 if sys.version_info >= (3, 9) else 1)' >/dev/null 2>&1; }

# Apple's /usr/bin/python3 is only a stub until the Command Line Tools are installed: running it then opens the
# "install command line developer tools" dialog. Ask xcode-select first and run the stub only when they are there.
apple_ok() { [ -x /usr/bin/python3 ] && xcode-select -p >/dev/null 2>&1 && ok /usr/bin/python3; }

PY=
for c in "$(command -v python3 2>/dev/null)" /opt/homebrew/bin/python3 /usr/local/bin/python3 \
         /Library/Frameworks/Python.framework/Versions/Current/bin/python3; do
  [ -n "$c" ] && [ "$c" != /usr/bin/python3 ] && [ -x "$c" ] && ok "$c" && { PY=$c; break; }
done
[ -z "$PY" ] && apple_ok && PY=/usr/bin/python3

if [ -z "$PY" ]; then
  if [ -x /usr/bin/python3 ] && ! xcode-select -p >/dev/null 2>&1; then
    xcode-select --install >/dev/null 2>&1  # opens Apple's installer dialog
    fail "Homeplot needs Python 3. macOS is now offering to install the Command Line Tools (they include it):" \
         "click Install in that dialog, wait until it finishes, then double-click Homeplot.command again." \
         "Or install Python from https://www.python.org/downloads/macos/ ."
  fi
  fail "Homeplot needs Python 3.9 or newer, and none was found." \
       "Install it from https://www.python.org/downloads/macos/ (or run: xcode-select --install)," \
       "then double-click Homeplot.command again."
fi

echo "Starting Homeplot with $("$PY" -c 'import sys; print("Python %d.%d.%d" % sys.version_info[:3])') ($PY)"
"$PY" serve.py 8780 --open || fail "Homeplot stopped with an error, see above."
