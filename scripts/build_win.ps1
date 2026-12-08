# Сборка Windows-версии (запускать на Windows в PowerShell).
#
#   .\scripts\build_win.ps1
#
# Результат: dist\music-speed-changer-<версия>-windows-setup.exe
#            dist\music-speed-changer-<версия>-windows-portable.exe
#
# Нужны: Python 3.12 x64, Node.js 20+. ffmpeg для экспорта ставится отдельно
# (winget install Gyan.FFmpeg) либо кладётся рядом с движком как ffmpeg.exe.
$ErrorActionPreference = "Stop"
Set-Location (Join-Path $PSScriptRoot "..")

if (-not (Test-Path ".venv\Scripts\python.exe")) {
  Write-Host "==> Виртуальное окружение Python"
  if (Get-Command py -ErrorAction SilentlyContinue) {
    py -3.12 -m venv .venv
  } else {
    python -m venv .venv
  }
}

$py = ".venv\Scripts\python.exe"

Write-Host "==> Зависимости Python"
& $py -m pip install --upgrade pip
& $py -m pip install -r python\requirements.txt pyinstaller==6.22.3

Write-Host "==> Аудиодвижок (PyInstaller)"
& $py scripts\build_engine.py

Write-Host "==> Проверка движка"
& $py scripts\smoke_engine.py build\pyinstaller\msc-engine.exe

Write-Host "==> Зависимости Node"
npm ci

Write-Host "==> Пакеты Windows"
$env:CSC_IDENTITY_AUTO_DISCOVERY = "false"
npx electron-builder --win --x64 --publish never

Write-Host ""
Write-Host "Готово:"
Get-ChildItem dist\*.exe | ForEach-Object { Write-Host ("  " + $_.FullName) }
