@echo off
setlocal
title PrinScaX Substation Initial Setup
cd /d "%~dp0"

echo ============================================================
echo PrinScaX Substation - Initial Software Setup
echo ============================================================
echo.
echo This setup checks/installs Node.js LTS and SumatraPDF,
echo installs the locked project packages, builds PrinScaX, and
echo helps configure this station's local printer settings.
echo.
echo Before continuing:
echo   - Copy the complete PrinScaX project folder to this PC.
echo   - Connect the station to the internet for software setup.
echo   - Install and connect the correct Windows printer driver.
echo.
echo This does not configure Windows Firewall or connect this station
echo to a central management server. It does not upload print documents.
echo.
pause

if not exist "%~dp0setup-printdesk.ps1" (
  echo ERROR: setup-printdesk.ps1 was not found. Copy the complete
  echo PrinScaX project folder to this PC and run setup again.
  pause
  exit /b 1
)

powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0setup-printdesk.ps1"
set "SETUP_EXIT=%ERRORLEVEL%"

echo.
if not "%SETUP_EXIT%"=="0" (
  echo Initial setup did not complete successfully. Review the error above.
) else (
  echo Initial software setup completed.
  echo Review this station's .env file and README before starting PrinScaX.
  echo Launch the application with start-printdesk.bat after setup.
)
pause
exit /b %SETUP_EXIT%
