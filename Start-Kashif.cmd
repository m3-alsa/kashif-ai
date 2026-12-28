@echo off
setlocal EnableExtensions DisableDelayedExpansion
cd /d "%~dp0" || exit /b 1
title Kashif AI - Docker Desktop
set "KASHIF_DOCKER=%ProgramFiles%\Docker\Docker\resources\bin\docker.exe"
if not exist "%KASHIF_DOCKER%" set "KASHIF_DOCKER=%LOCALAPPDATA%\Programs\DockerDesktop\resources\bin\docker.exe"
if not exist "%KASHIF_DOCKER%" goto needdocker
if defined DOCKER_HOST goto context
"%KASHIF_DOCKER%" context inspect --format "{{.Endpoints.docker.Host}}" | "%SystemRoot%\System32\findstr.exe" /B /L "npipe://" >nul
if errorlevel 1 goto context
echo Starting Kashif AI. Keep this window open. The first build may take several minutes.
"%KASHIF_DOCKER%" info >nul 2>&1
if errorlevel 1 "%KASHIF_DOCKER%" desktop start --timeout 150
if errorlevel 1 goto needdocker
"%KASHIF_DOCKER%" compose up --build --detach --wait --wait-timeout 300
if errorlevel 1 goto failed
echo Ready at http://127.0.0.1:4180/login
set "KASHIF_CHECK="
if /I "%~1"=="--check" set "KASHIF_CHECK=1"
if not defined KASHIF_CHECK start "" "http://127.0.0.1:4180/login"
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -STA -Command "$ErrorActionPreference='Stop'; Add-Type -AssemblyName Microsoft.VisualBasic; $p = & $env:KASHIF_DOCKER compose run --rm --no-deps -T setup welcome; if($LASTEXITCODE -ne 0){exit 1}; if($p){if($p -cnotmatch '^[a-zA-Z0-9_-]{32}$'){exit 1}; if($env:KASHIF_CHECK){Write-Host 'First-login credential available'}else{[void][Microsoft.VisualBasic.Interaction]::InputBox('Manager: 24164341@su.edu.ye' + [Environment]::NewLine + 'Copy the temporary password below. Change it at first login.','Kashif AI - First login',$p)}}"
if errorlevel 1 goto failed
exit /b 0

:needdocker
echo Install or start Docker Desktop with Linux containers, then open this file again.
goto failed
:context
echo Select the local Docker Desktop context and remove remote Docker overrides.
:failed
echo Startup did not finish. Review the messages above and check Docker Desktop.
if /I not "%~1"=="--check" pause
exit /b 1
