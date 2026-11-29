@echo off
rem Windows: double-click to start Homeplot (opens http://localhost:8780 in your browser). Close this window to stop it.
cd /d "%~dp0"
where py >nul 2>nul && (py -3 serve.py 8780 --open & goto :end)
where python >nul 2>nul && (python serve.py 8780 --open & goto :end)
echo Python 3 is needed: install it from https://www.python.org/downloads/ (tick "Add python.exe to PATH"), then try again.
pause
:end
