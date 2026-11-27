@echo off
chcp 65001 >nul
setlocal
title Quet Chuoi Tieng Trung Con Sot - vivo PC Suite

set "INSTALL_DIR=C:\Program Files (x86)\pcsuite"

echo ========================================================
echo   QUET KIEM TOAN CHUOI TIENG TRUNG CON SOT
echo ========================================================
echo.

where node >nul 2>&1
if %errorlevel% neq 0 (
    echo [LOI] Khong tim thay Node.js trong PATH.
    pause
    exit /b 1
)

node "%~dp0core\audit_engine.js" "%INSTALL_DIR%"
echo.
pause
exit /b 0
