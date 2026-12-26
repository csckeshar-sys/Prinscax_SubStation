@echo off
setlocal
title Legacy PrinScaX Setup Launcher
cd /d "%~dp0"

call "%~dp0setup-substation.bat"
exit /b %ERRORLEVEL%
