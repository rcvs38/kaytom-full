# Kullanım (PowerShell):  .\duzeltmeleri-uygula.ps1
# Bu klasördeki düzeltilmiş dosyaları projeye kopyalar.
$ErrorActionPreference = 'Stop'
$Project = 'C:\Users\AR\Desktop\Uygulamalarim\OPEN CODE'
$Here = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)

if (-not (Test-Path $Project)) { throw "Proje klasörü bulunamadı: $Project" }

# 1) Yedek
$Backup = Join-Path $Project ("_yedek_" + (Get-Date -Format 'yyyyMMdd_HHmmss'))
New-Item -ItemType Directory -Path (Join-Path $Backup 'src\lib') -Force | Out-Null
foreach ($f in 'phone.ts','tomkayRelay.ts','AppContext.tsx','internetSignaling.ts','iceConfig.ts','CallContext.tsx') {
  $src = Join-Path $Project "src\lib\$f"
  if (Test-Path $src) { Copy-Item $src (Join-Path $Backup "src\lib\$f") }
}

# 2) Düzeltilmiş kaynak dosyalar
Copy-Item (Join-Path $Here 'src\lib\*') (Join-Path $Project 'src\lib') -Force

# 3) Betikler
New-Item -ItemType Directory -Path (Join-Path $Project 'scripts') -Force | Out-Null
Copy-Item (Join-Path $Here 'scripts\patch-electron-media.mjs') (Join-Path $Project 'scripts') -Force

# 4) Android manifest (android klasörü varsa)
$Manifest = Join-Path $Project 'android\app\src\main\AndroidManifest.xml'
if (Test-Path $Manifest) {
  Copy-Item $Manifest ($Manifest + '.bak') -Force
  Copy-Item (Join-Path $Here 'android\app\src\main\AndroidManifest.xml') $Manifest -Force
} else {
  Write-Warning 'android klasörü yok: önce "npm run cap:add:android" çalıştırın, sonra bu betiği tekrar çalıştırın.'
}

Write-Host "Tamam. Yedek: $Backup"
