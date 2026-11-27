@echo off
chcp 65001 >nul
setlocal
title Bat / Tat Tu Dong Cap Nhat - vivo PC Suite

net session >nul 2>&1
if %errorlevel% neq 0 (
    echo [!] Can quyen Administrator. Dang mo UAC...
    powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
    exit /b
)

set "INSTALL_DIR=C:\Program Files (x86)\pcsuite"
set "UPD_EXE=%INSTALL_DIR%\update.exe"
set "UPD_YML=%INSTALL_DIR%\resources\app-update.yml"

echo ========================================================
echo   BAT / TAT TU DONG CAP NHAT VIVO PC SUITE
echo ========================================================
if exist "%UPD_EXE%" (
    echo   Trang thai hien tai: DANG BAT Auto-Update
) else if exist "%UPD_EXE%.disabled" (
    echo   Trang thai hien tai: DANG TAT Auto-Update
) else (
    echo   Trang thai hien tai: Khong tim thay update.exe
)
echo.
echo   1. TAT Auto-Update (Giu ban Viet hoa ben vung, khong bi ghi de ngam)
echo   2. BAT lai Auto-Update (De cap nhat ban moi khi can)
echo   0. Thoat
echo.
set /p "CHOICE=Chon [1/2/0]: "

if "%CHOICE%"=="1" (
    if exist "%UPD_EXE%" ren "%UPD_EXE%" "update.exe.disabled"
    if exist "%UPD_YML%" ren "%UPD_YML%" "app-update.yml.disabled"
    echo [OK] Da TAT tu dong cap nhat! Ban Viet hoa se khong bi ghi de ngam.
) else if "%CHOICE%"=="2" (
    if exist "%UPD_EXE%.disabled" ren "%UPD_EXE%.disabled" "update.exe"
    if exist "%UPD_YML%.disabled" ren "%UPD_YML%.disabled" "app-update.yml"
    echo [OK] Da BAT lai tu dong cap nhat! Sau khi cap nhat xong, hay chay lai 1_VietHoa_PCSuite.bat.
)
echo.
pause
exit /b 0
