@echo off
rem Windows: double-click to start Homeplot (opens Homeplot in your browser). Close this window to stop it.
cd /d "%~dp0"
rem Find a working Python 3.9+: "py -3" first, then "python". The Microsoft Store "python" stub fails the -c test.
set "PY="
where py >nul 2>nul && py -3 -c "import sys; sys.exit(sys.version_info < (3, 9))" >nul 2>nul && set "PY=py -3"
if defined PY goto run
where python >nul 2>nul && python -c "import sys; sys.exit(sys.version_info < (3, 9))" >nul 2>nul && set "PY=python"
if defined PY goto run
echo Python 3.9 or newer is needed: install it from https://www.python.org/downloads/
echo (tick "Add python.exe to PATH"), then try again.
pause
exit /b 1
:run
%PY% serve.py 8780 --open
if errorlevel 1 (
  echo.
  echo Homeplot stopped with an error, see above.
  pause
)
