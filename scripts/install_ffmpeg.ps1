# Ставит ffmpeg для Music Speed Changer на Windows без winget.
#
# Запуск в PowerShell (не в окне Win+R):
#   irm https://raw.githubusercontent.com/skrrrwwwwwww/music-speed-changer-pc/main/scripts/install_ffmpeg.ps1 | iex
#
# Скрипт скачивает сборку Gyan ffmpeg, кладёт ffmpeg.exe и ffprobe.exe
# в папку resources\bin рядом с msc-engine.exe и ничего не меняет в PATH.

$ErrorActionPreference = "Stop"

$url = "https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip"
$zip = Join-Path $env:TEMP "msc-ffmpeg.zip"
$tmp = Join-Path $env:TEMP "msc-ffmpeg"

Write-Host "1/4 Скачиваю ffmpeg (около 100 МБ)…"
Invoke-WebRequest -Uri $url -OutFile $zip -UseBasicParsing

Write-Host "2/4 Распаковываю…"
if (Test-Path $tmp) {
    Remove-Item $tmp -Recurse -Force
}
Expand-Archive -Path $zip -DestinationPath $tmp -Force
$ffmpeg = Get-ChildItem $tmp -Recurse -Filter ffmpeg.exe | Select-Object -First 1
if (-not $ffmpeg) {
    throw "в архиве нет ffmpeg.exe"
}
$bin = $ffmpeg.DirectoryName

Write-Host "3/4 Ищу папку Music Speed Changer…"
$candidates = @(
    (Join-Path $env:LOCALAPPDATA "Programs\MusicSpeedChanger\resources\bin"),
    (Join-Path $env:PROGRAMFILES "MusicSpeedChanger\resources\bin")
)
$targets = @($candidates | Where-Object { Test-Path (Join-Path $_ "msc-engine.exe") })

if (-not $targets) {
    # Установщик мог положить программу в другую папку.
    $found = Get-ChildItem (Join-Path $env:LOCALAPPDATA "Programs") -Recurse -Filter msc-engine.exe -ErrorAction SilentlyContinue |
        Select-Object -First 1
    if ($found) {
        $targets = @($found.DirectoryName)
    }
}

if (-not $targets) {
    Write-Host ""
    Write-Host "Не нашёл установленную программу." -ForegroundColor Yellow
    Write-Host "Скорее всего, используется portable.exe: у него нет постоянной папки."
    Write-Host "Установите music-speed-changer-0.1.15-windows-setup.exe и запустите этот скрипт снова."
    return
}

Write-Host "4/4 Копирую ffmpeg…"
foreach ($target in $targets) {
    Copy-Item (Join-Path $bin "ffmpeg.exe") $target -Force
    Copy-Item (Join-Path $bin "ffprobe.exe") $target -Force
    Write-Host "    $target"
}

Remove-Item $zip -Force -ErrorAction SilentlyContinue
Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue

Write-Host ""
Write-Host "Готово. Закройте окно Music Speed Changer и откройте снова." -ForegroundColor Green
Write-Host "Внизу окна должно быть: ffmpeg: есть, rubberband"
