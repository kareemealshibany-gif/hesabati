@echo off
cd /d "%~dp0"
where py >nul 2>nul && (py -3 serve.py & goto :eof)
where python >nul 2>nul && (python serve.py & goto :eof)
echo Python is not installed. Install it from python.org (tick Add to PATH), or use the https hosting option in the setup guide.
pause
