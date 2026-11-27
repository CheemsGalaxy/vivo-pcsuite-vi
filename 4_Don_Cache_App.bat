@echo off
chcp 65001 >nul
setlocal
title Don Cache Giao Dien Tam - vivo PC Suite

set "INSTALL_DIR=C:\Program Files (x86)\pcsuite"
set "APPDATA_DIR=%APPDATA%\pcsuite"

echo ========================================================
echo   DON CACHE GIAO DIEN TAM (GIU NGUYEN GHEP NOI & DATA)
echo ========================================================
echo.
echo [*] Dang tat pcsuite.exe...
taskkill /f /im pcsuite.exe >nul 2>&1
timeout /t 2 /nobreak >nul

echo [*] Dang xoa Cache, Code Cache, GPUCache, DawnCache...
for %%C in ("Cache" "Code Cache" "GPUCache" "DawnCache") do (
    if exist "%APPDATA_DIR%\%%~C" (
        rmdir /s /q "%APPDATA_DIR%\%%~C" >nul 2>&1
        echo     - Da xoa: %%~C
    ) else (
        echo     - Khong co: %%~C
    )
)

echo.
echo [*] Dang khoi chay lai pcsuite.exe...
start "" "%INSTALL_DIR%\pcsuite.exe"
echo [HOAN TAT] Da don cache tam va mo lai ung dung!
pause
exit /b 0
