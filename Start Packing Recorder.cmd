@echo off
setlocal
cd /d "%~dp0"
python recorder.py
if errorlevel 1 pause
