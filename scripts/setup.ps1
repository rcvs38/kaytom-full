$ErrorActionPreference = 'Stop'
Set-Location (Split-Path -Parent $PSScriptRoot)

Write-Host '=== KAYTOM kurulumu ==='

if (-not (Get-Command npm -ErrorAction SilentlyContinue)) {
  Write-Host 'npm bulunamadi. Tasinabilir Node 22 indiriliyor...'
  $nodeDir = Join-Path $env:LOCALAPPDATA 'KAYTOM\node'
  New-Item -ItemType Directory -Force -Path $nodeDir | Out-Null
  $zip = Join-Path $nodeDir 'node.zip'
  Invoke-WebRequest -Uri 'https://nodejs.org/dist/v22.14.0/node-v22.14.0-win-x64.zip' -OutFile $zip -UseBasicParsing
  Expand-Archive -Path $zip -DestinationPath $nodeDir -Force
  $extracted = Get-ChildItem $nodeDir -Directory | Where-Object { $_.Name -like 'node-v*' } | Select-Object -First 1
  $env:PATH = "$($extracted.FullName);$env:PATH"
}

Write-Host '[1/4] Node surumu:'
node -v

Write-Host '[2/4] Bagimliliklar kuruluyor...'
& npm.cmd install --no-audit --no-fund
if ($LASTEXITCODE -ne 0) { throw 'npm install basarisiz.' }

Write-Host '[3/4] Ikonlar uretiliyor...'
& node scripts/generate-icons.mjs
if ($LASTEXITCODE -ne 0) { throw 'Ikon uretimi basarisiz.' }

Write-Host '[4/4] Tip kontrolu ve web derlemesi...'
& npm.cmd run build
if ($LASTEXITCODE -ne 0) { throw 'Derleme basarisiz.' }

Write-Host ''
Write-Host 'KURULUM TAMAM.'
Write-Host 'Gelistirme: npm run dev'
Write-Host 'Windows installer: npm run build:win'
Write-Host 'Android APK: npm run build:android'
