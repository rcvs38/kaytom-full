# KAYTOM — GitHub Releases + Relay'e otomatik yayın betisi.
#
# Yerel geliştirme ortamında mevcut
#   release/KAYTOM-GUNCEL.apk  ve  release/KAYTOM-Setup-<Version>.exe
# dosyalarını GitHub Release varlığı olarak yükler ve sunucuya (Render rölesi)
# POST /api/update/publish ile bildirir. Sunucu o an bağlı tüm WebSocket
# kullanıcılarına anında { t: "app_update" } iletir.
#
# Kullanım:
#   powershell -ExecutionPolicy Bypass -File scripts/publish-release.ps1 `
#     -Version 1.0.0 -Notes "Test yayını" -Mandatory -Pin <SAHIP_PIN>
#
# Token: -Token | $env:GITHUB_TOKEN | Windows Credential Manager (git).
[CmdletBinding()]
param(
  [string]$Version = '1.0.0',
  [string]$Notes = '',
  [switch]$Mandatory,
  [string]$Pin = '',
  [string]$Token = '',
  [string]$Relay = 'https://kaytom-tomkay-relay.onrender.com',
  [string]$Owner = 'rcvs38',
  [string]$Repo = 'kaytom-full'
)
$ErrorActionPreference = 'Stop'
Set-Location (Split-Path -Parent $PSScriptRoot)

$apk = Join-Path (Get-Location) "release\KAYTOM-GUNCEL.apk"
$exe = Join-Path (Get-Location) "release\KAYTOM-Setup-$Version.exe"
if (-not (Test-Path $apk)) { throw "APK yok: $apk" }
$hasExe = Test-Path $exe
if (-not $hasExe) { Write-Host "BILGI: $exe yok - yalnizca APK yayinlanacak." }

# ------------------------------------------------------------------ Token
if (-not $Token) { $Token = $env:GITHUB_TOKEN }
if (-not $Token) {
  $credLine = ($("protocol=https`nhost=github.com`n`n" | git credential fill 2>$null) | Where-Object { $_ -match '^password=' } | Select-Object -First 1)
  if ($credLine) { $Token = $credLine.Substring('password='.Length).Trim() }
}
if (-not $Token) { throw 'GITHUB_TOKEN bulunamadi: -Token, $env:GITHUB_TOKEN veya git credential kullan.' }

# ------------------------------------------------------------------ GitHub
$tag = "v$Version"
$uploadArgs = @($tag, $apk)
if ($hasExe) { $uploadArgs += $exe }
Write-Host "[1/2] GitHub Release'e yukleniyor: $tag"
$env:GH_TOKEN = $Token
$env:GH_OWNER = $Owner
$env:GH_REPO = $Repo
try {
  & node scripts/gh-upload.mjs $uploadArgs
  if ($LASTEXITCODE -ne 0) { throw "gh-upload.mjs basarisiz (kod $LASTEXITCODE)" }
} finally {
  Remove-Item Env:GH_TOKEN -ErrorAction SilentlyContinue
  Remove-Item Env:GH_OWNER -ErrorAction SilentlyContinue
  Remove-Item Env:GH_REPO -ErrorAction SilentlyContinue
}

# ------------------------------------------------------------------ Sunucu
$body = [ordered]@{
  key       = $Pin
  source    = 'manual'
  version   = $Version
  apkUrl    = "https://github.com/$Owner/$Repo/releases/download/$tag/KAYTOM-GUNCEL.apk"
  notes     = $Notes
  mandatory = [bool]$Mandatory
}
if ($hasExe) { $body['exeUrl'] = "https://github.com/$Owner/$Repo/releases/download/$tag/KAYTOM-Setup-$Version.exe" }

Write-Host "[2/2] Sunucuya bildiriliyor: $Relay/api/update/publish"
if (-not $Pin) { throw 'Sunucuya yayin icin -Pin (sahip ADMIN_KEY) gerekli.' }
# Sunucu anahtarı `Authorization: Bearer` veya `?key=` ile doğrular; gövdedeki
# `key` alanı update.js publish() denetimi için de taşınır (ikisi birden).
$headers = @{ Authorization = "Bearer $Pin" }
$result = Invoke-RestMethod -Method Post -Uri "$Relay/api/update/publish" `
  -Headers $headers `
  -Body ($body | ConvertTo-Json -Compress) `
  -ContentType 'application/json; charset=utf-8' `
  -TimeoutSec 60

Write-Host ""
Write-Host "YAYIN HAZIR:"
Write-Host "  version: $($result.update.version)  build: $($result.update.buildCode)"
Write-Host "  apk: $($result.update.apkUrl)"
Write-Host "  exe: $($result.update.exeUrl)"
Write-Host "  mandatory: $($result.update.mandatory)"
Write-Host "  aninda bildirilen WS kullanici sayisi: $($result.broadcast)"