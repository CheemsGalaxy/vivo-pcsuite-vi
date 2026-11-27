@echo off
chcp 65001 >nul
setlocal
title Tu Dong Va Lai Khi App Cap Nhat (Task Scheduler)

net session >nul 2>&1
if %errorlevel% neq 0 (
    echo [!] Can quyen Administrator de dang ky Task Scheduler. Dang mo UAC...
    powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
    exit /b
)

set "TASK_NAME=VivoPCSuite_AutoViPatch"
set "CHECK_PS1=%~dp0core\task_check.ps1"

echo ========================================================
echo   TU DONG KIEM TRA ^& VA LAI KHI APP CAP NHAT
echo ========================================================
echo   Tac vu se chi kiem tra nhanh luc dang nhap Windows:
echo   - Neu app.asar van con ban Viet hoa: thoat ngay (0%% CPU).
echo   - Neu app.asar vua bi update ghi de: tu dong va lai ngay.
echo.
echo   1. Dang ky tac vu tu dong (Task Scheduler)
echo   2. Go bo tac vu tu dong
echo   3. Kiem tra trang thai tac vu
echo   0. Thoat
echo.
set /p "CHOICE=Chon [1/2/3/0]: "

if "%CHOICE%"=="1" (
    schtasks /create /tn "%TASK_NAME%" /tr "powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File \"%CHECK_PS1%\"" /sc onlogon /rl highest /f
    if %errorlevel% equ 0 (
        echo [OK] Da dang ky tac vu tu dong "%TASK_NAME%" thanh cong!
    ) else (
        echo [LOI] Dang ky tac vu that bai.
    )
) else if "%CHOICE%"=="2" (
    schtasks /delete /tn "%TASK_NAME%" /f
    echo [OK] Da go bo tac vu "%TASK_NAME%".
) else if "%CHOICE%"=="3" (
    schtasks /query /tn "%TASK_NAME%" /fo list 2>nul
    if %errorlevel% neq 0 echo [INFO] Tac vu "%TASK_NAME%" chua duoc dang ky.
)

echo.
pause
exit /b 0
