@echo off
chcp 65001 >nul
setlocal
title Tai Nhanh Ban Moi Nhat - vivo PC Suite

powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0core\download_latest.ps1" -OutDir "%~dp0."
if %errorlevel% neq 0 (
    echo.
    echo [LOI] Qua trinh tai xuong gap su co. Vui long kiem tra mang va thu lai.
)
echo.
pause
exit /b 0
