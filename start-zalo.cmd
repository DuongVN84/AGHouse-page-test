@echo off
rem AG^House - worker CSKH (Zalo OA + Telegram Bot): nhan tin, gui tin theo hang doi, lam moi token.
rem Chay SAU start-database.cmd. Che do "mock" (mac dinh) khong gui tin that.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0server\zalo-worker.ps1"
pause
