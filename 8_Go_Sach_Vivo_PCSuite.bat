@echo off
chcp 65001 >nul
setlocal EnableDelayedExpansion
title Go Sach Moi Phien Ban vivo PC Suite (Clean Uninstaller)

set "FORCE=0"
if /I "%~1"=="--force" set "FORCE=1"

net session >nul 2>&1
if %errorlevel% neq 0 (
    echo [!] Can quyen Administrator de go sach dich vu va file he thong. Dang mo UAC...
    if "%~1"=="" (
        powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
    ) else (
        powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -ArgumentList '%~1' -Verb RunAs"
    )
    exit /b
)

echo ========================================================
echo   GO SACH TOAN BO VIVO PC SUITE / OFFICE SUITE
echo   (Tuong thich moi phien ban noi dia & quoc te)
echo ========================================================
echo.
echo Cong cu nay se go bo triet de de tranh xung dot phien ban:
echo   - Tat toan bo tien trinh va xoa Windows Services cua vivo
echo   - Chay trinh go cai dat goc (neu co)
echo   - Xoa sach thu muc cai dat, AppData, LocalAppData, ProgramData, Temp
echo   - Xoa Registry, shortcut Desktop/Start Menu, Task Scheduler va Firewall
echo.
echo [AN TOAN] Thu muc sao luu ca nhan trong Documents\vivo办公套件 se DUOC GIU NGUYEN.
echo.

if "!FORCE!"=="0" (
    set /p "CONFIRM=Ban co chac chan muon go sach vivo PC Suite? (Y/N): "
    if /I not "!CONFIRM!"=="Y" (
        echo Da huy thao tac.
        pause
        exit /b 0
    )
)

echo.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0core\clean_all_vivo.ps1"
if %errorlevel% neq 0 (
    echo [LOI] Co loi xay ra trong qua trinh don dep.
)

echo.
if "!FORCE!"=="0" pause
exit /b 0
