@echo off
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0server\server.ps1" -SetPassword
pause
