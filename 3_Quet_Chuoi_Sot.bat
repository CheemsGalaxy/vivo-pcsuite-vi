@echo off
chcp 65001 >nul
setlocal EnableDelayedExpansion
title Quet Chuoi Tieng Trung Con Sot - vivo PC Suite

set "INSTALL_DIR=C:\Program Files (x86)\pcsuite"

echo ========================================================
echo   QUET KIEM TOAN CHUOI TIENG TRUNG CON SOT
echo ========================================================
echo.

where node >nul 2>&1
if !errorlevel! equ 0 (
    node "%~dp0core\audit_engine.js" "%INSTALL_DIR%"
) else if exist "%INSTALL_DIR%\pcsuite.exe" (
    powershell -NoProfile -Command "$env:ELECTRON_RUN_AS_NODE='1'; $env:ELECTRON_NO_ASAR='1'; & '%INSTALL_DIR%\pcsuite.exe' '%~dp0core\audit_engine.js' '%INSTALL_DIR%' 2>&1 | Out-String | Write-Host"
) else (
    echo [LOI] Khong tim thay Node.js hoac pcsuite.exe.
)

echo.
pause
exit /b 0
