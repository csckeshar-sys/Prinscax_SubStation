@echo off
title PrinScaX Station server
cd /d "%~dp0"

set API_HOST=0.0.0.0
set NODE_EXE=%~dp0node.exe
if not exist "%NODE_EXE%" set NODE_EXE=node

if not exist dist\index.html (
  echo The app is not built yet. Run the build first.
  pause
  exit /b 1
)

start "" /b cmd /c "timeout /t 4 /nobreak >nul & start "" http://localhost:3001"
"%NODE_EXE%" --env-file-if-exists=.env server\index.mjs

echo.
echo The PrinScaX server stopped. Close this window or press a key to exit.
pause
