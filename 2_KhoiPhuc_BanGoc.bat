@echo off
chcp 65001 >nul
setlocal EnableDelayedExpansion
title Khoi Phuc Ban Goc vivo PC Suite

net session >nul 2>&1
if %errorlevel% neq 0 (
    echo [!] Can quyen Administrator. Dang mo UAC...
    powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
    exit /b
)

set "INSTALL_DIR=C:\Program Files (x86)\pcsuite"
set "TARGET_ASAR=%INSTALL_DIR%\resources\app.asar"
set "BACKUP_ORIG=%INSTALL_DIR%\_backup\app.asar"
set "BACKUP_AUTO=%INSTALL_DIR%\_backup_auto\app.asar"

echo ========================================================
echo   KHOI PHUC BAN GOC VIVO PC SUITE
echo ========================================================
echo   1. Khoi phuc tu ban goc ban dau (_backup\app.asar)
echo   2. Khoi phuc tu ban truoc lan va gan nhat (_backup_auto\app.asar)
echo   0. Huy bo
echo.
set /p "CHOICE=Chon [1/2/0]: "

if "%CHOICE%"=="0" exit /b 0
if "%CHOICE%"=="1" set "SRC=%BACKUP_ORIG%"
if "%CHOICE%"=="2" set "SRC=%BACKUP_AUTO%"

if not defined SRC (
    echo [LOI] Lua chon khong hop le.
    pause
    exit /b 1
)

if not exist "!SRC!" (
    echo [LOI] Khong tim thay file sao luu: "!SRC!"
    pause
    exit /b 1
)

echo.
echo [*] Dang tat toan bo tien trinh pcsuite...
powershell -NoProfile -Command "Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.Path -and $_.Path.StartsWith('%INSTALL_DIR%', [System.StringComparison]::OrdinalIgnoreCase) } | Stop-Process -Force -ErrorAction SilentlyContinue"
timeout /t 2 /nobreak >nul

echo [*] Dang khoi phuc "!SRC!" -^> "!TARGET_ASAR!"...
copy /y "!SRC!" "!TARGET_ASAR!" >nul
if !errorlevel! neq 0 (
    echo [LOI] Khong the ghi de file!
    pause
    exit /b 1
)

if "%CHOICE%"=="1" (
    if exist "%INSTALL_DIR%\_backup_mirror\vivoScreen.exe" copy /y "%INSTALL_DIR%\_backup_mirror\vivoScreen.exe" "%INSTALL_DIR%\vivoScreen\vivoScreen.exe" >nul
    if exist "%INSTALL_DIR%\_backup_mirror\PCMode.exe" copy /y "%INSTALL_DIR%\_backup_mirror\PCMode.exe" "%INSTALL_DIR%\vivoScreen\PCMode.exe" >nul
    if exist "%INSTALL_DIR%\_backup_mirror\vCamera_core.dll" copy /y "%INSTALL_DIR%\_backup_mirror\vCamera_core.dll" "%INSTALL_DIR%\vivoCamera\vCamera_core.dll" >nul
    echo [*] Da khoi phuc ca mo-dun phan chieu man hinh tu _backup_mirror (neu co).
)

echo [*] Dang don cache giao dien tam...
for %%C in ("Cache" "Code Cache" "GPUCache" "DawnCache") do (
    if exist "%APPDATA%\pcsuite\%%~C" rmdir /s /q "%APPDATA%\pcsuite\%%~C" >nul 2>&1
)

echo [*] Dang mo lai pcsuite.exe...
start "" "%INSTALL_DIR%\pcsuite.exe"
echo.
echo [HOAN TAT] Da khoi phuc thanh cong!
pause
exit /b 0
