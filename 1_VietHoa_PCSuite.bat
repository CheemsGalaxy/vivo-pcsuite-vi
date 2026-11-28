@echo off
chcp 65001 >nul
setlocal EnableDelayedExpansion
title Viet Hoa vivo PC Suite (1-Click Patcher)

set "SILENT=0"
if /I "%~1"=="--silent" set "SILENT=1"

:: Kiem tra quyen Administrator va tu dong nang quyen
net session >nul 2>&1
if %errorlevel% neq 0 (
    echo [!] Can quyen Administrator de ghi de vao Program Files. Dang mo UAC...
    if "%~1"=="" (
        powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
    ) else (
        powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -ArgumentList '%~1' -Verb RunAs"
    )
    if %errorlevel% neq 0 (
        echo [LOI] Khong the mo cua so quyen Administrator. Hay click chuot phai chon "Run as administrator".
        pause
    )
    exit /b
)

set "INSTALL_DIR=C:\Program Files (x86)\pcsuite"
set "TARGET_ASAR=%INSTALL_DIR%\resources\app.asar"
set "BACKUP_ORIG=%INSTALL_DIR%\_backup\app.asar"
set "BACKUP_AUTO=%INSTALL_DIR%\_backup_auto\app.asar"
set "CORE_DIR=%~dp0core"
set "TEMP_ASAR=%CORE_DIR%\app.asar.tmp"
set "APPDATA_DIR=%APPDATA%\pcsuite"

echo ========================================================
echo   VIET HOA VIVO PC SUITE (TUONG THICH MOI PHIEN BAN)
echo ========================================================

set "NODE_BIN="
set "USE_ELECTRON_NODE=0"
where node >nul 2>&1
if !errorlevel! equ 0 (
    set "NODE_BIN=node"
) else if exist "%INSTALL_DIR%\pcsuite.exe" (
    set "NODE_BIN=%INSTALL_DIR%\pcsuite.exe"
    set "USE_ELECTRON_NODE=1"
    echo [INFO] Khong thay Node.js roi - tu dong dung Node.js tich hop trong pcsuite.exe.
) else (
    echo [LOI] Khong tim thay Node.js hoac pcsuite.exe.
    if "!SILENT!"=="0" pause
    exit /b 1
)

if not exist "%TARGET_ASAR%" (
    echo [LOI] Khong tim thay: "!TARGET_ASAR!"
    if "!SILENT!"=="0" pause
    exit /b 1
)

echo.
echo [1/5] Dang tat toan bo tien trinh dang chay tu "!INSTALL_DIR!"...
powershell -NoProfile -Command "Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.Path -and $_.Path.StartsWith('%INSTALL_DIR%', [System.StringComparison]::OrdinalIgnoreCase) } | Stop-Process -Force -ErrorAction SilentlyContinue"
timeout /t 2 /nobreak >nul

echo [2/5] Dang sao luu an toan...
if not exist "%INSTALL_DIR%\_backup" mkdir "%INSTALL_DIR%\_backup"
if not exist "%BACKUP_ORIG%" (
    copy /y "%TARGET_ASAR%" "%BACKUP_ORIG%" >nul
    echo       Da tao ban sao luu goc: "!BACKUP_ORIG!"
) else (
    echo       Giu nguyen ban sao luu goc: "!BACKUP_ORIG!"
)
if not exist "%INSTALL_DIR%\_backup_auto" mkdir "%INSTALL_DIR%\_backup_auto"
copy /y "%TARGET_ASAR%" "%BACKUP_AUTO%" >nul
echo       Da luu trang thai hien tai vao: "!BACKUP_AUTO!"

echo [3/5] Dang trich xuat, dich va dong goi lai app.asar...
if "!USE_ELECTRON_NODE!"=="1" (
    powershell -NoProfile -Command "$env:ELECTRON_RUN_AS_NODE='1'; $env:ELECTRON_NO_ASAR='1'; $out = (& '%INSTALL_DIR%\pcsuite.exe' '%CORE_DIR%\patch_engine.js' '%INSTALL_DIR%' 2>&1 | Out-String); Write-Host $out; exit $LASTEXITCODE"
    set "PATCH_RC=!errorlevel!"
) else (
    "!NODE_BIN!" "%CORE_DIR%\patch_engine.js" "%INSTALL_DIR%"
    set "PATCH_RC=!errorlevel!"
)
if !PATCH_RC! neq 0 (
    echo [LOI] Qua trinh va that bai. File goc chua bi thay doi.
    if "!SILENT!"=="0" pause
    exit /b 1
)

echo [4/5] Dang ghi de app.asar va don cache giao dien tam...
move /y "%TEMP_ASAR%" "%TARGET_ASAR%" >nul
if !errorlevel! neq 0 (
    echo [LOI] Khong the ghi de "!TARGET_ASAR!". Hay dam bao app da tat han.
    if "!SILENT!"=="0" pause
    exit /b 1
)

for %%C in ("Cache" "Code Cache" "GPUCache" "DawnCache") do (
    if exist "%APPDATA_DIR%\%%~C" (
        rmdir /s /q "%APPDATA_DIR%\%%~C" >nul 2>&1
    )
)

echo [5/5] Dang khoi chay lai vivo PC Suite...
start "" "%INSTALL_DIR%\pcsuite.exe"

echo.
echo [HOAN TAT] Da Viet hoa thanh cong!
if "%SILENT%"=="0" pause
exit /b 0
