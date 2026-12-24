@echo off
setlocal
cd /d "%~dp0"
node functions\school.cjs
if errorlevel 1 pause
