@echo off
setlocal
cd /d "%~dp0"
set "CLI=%LOCALAPPDATA%\Temp\ees-tools\node_modules\.bin\firebase.cmd"
if not exist "%CLI%" set "CLI=firebase.cmd"
echo Starting local sample data only. Leave this window open. Press Ctrl+C to stop.
call "%CLI%" emulators:exec --only auth,firestore --project demo-ees "node tests/staging.cjs --preview"
if errorlevel 1 pause
