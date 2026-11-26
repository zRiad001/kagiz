@echo off
rem Double-click to run Kagiz locally. Close this window to stop it.
cd /d "%~dp0"
if not exist node_modules call npm install
call npm start
pause
