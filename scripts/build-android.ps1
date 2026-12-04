$ErrorActionPreference = 'Stop'
Set-Location (Split-Path -Parent $PSScriptRoot)

if (-not (Test-Path 'android\gradlew.bat')) {
  Write-Host 'Capacitor Android projesi olusturuluyor...'
  npx cap add android
  if ($LASTEXITCODE -ne 0) { throw 'cap add android basarisiz.' }
}

# Capacitor 6 varsayilan olarak Gradle 8.2.1 ister. Yerel cache'de genellikle
# daha yeni bir surum bulundugu icin derlemeyi hizlandirmak icin 8.9 kullaniriz.
$wrapperProps = 'android\gradle\wrapper\gradle-wrapper.properties'
if (Test-Path $wrapperProps) {
  (Get-Content $wrapperProps) -replace 'gradle-[0-9.]+-bin\.zip', 'gradle-8.9-bin.zip' -replace 'gradle-[0-9.]+-all\.zip', 'gradle-8.9-bin.zip' | Set-Content $wrapperProps
}

Write-Host '[1/3] Web derlemesi...'
npm run build
if ($LASTEXITCODE -ne 0) { throw 'Web derlemesi basarisiz.' }

Write-Host '[2/3] Capacitor senkronizasyonu...'
npx cap sync android
if ($LASTEXITCODE -ne 0) { throw 'cap sync basarisiz.' }

Write-Host '[3/3] APK derleniyor (debug - dogrudan kurulum icin)...'
# Gradle artimsal paketlemesi bayat assets/public'i gomebiliyor: ciktiyi silerek
# paketlemenin dist'ten gelen EN YENI web varliklarini kullandigini garantileriz.
if (Test-Path 'android\app\build\outputs\apk\debug') {
  Remove-Item -Recurse -Force 'android\app\build\outputs\apk\debug'
}
Push-Location 'android'
try {
  # stderr'i stdout'a birlestir: javac'in "veraltete API" notu PowerShell
  # tarafindan hata gibi algilanip derlemeyi yarida kesmesin.
  cmd /c '.\gradlew.bat assembleDebug --no-daemon 2>&1'
  if ($LASTEXITCODE -ne 0) { throw 'Gradle derlemesi basarisiz.' }
} finally {
  Pop-Location
}

$apk = Get-ChildItem -Path 'android\app\build\outputs\apk\debug' -Filter '*.apk' -File | Sort-Object LastWriteTime -Descending | Select-Object -First 1
if ($apk) {
  New-Item -ItemType Directory -Force -Path 'release' | Out-Null
  # Tarihli yedek + kalıcı "KAYTOM-GUNCEL.apk" (OTA/GitHub yayınları bu adı kullanır).
  $dated = Join-Path (Get-Location) ('release\KAYTOM-' + (Get-Date -Format 'yyyyMMdd-HHmm') + '.apk')
  $guncel = Join-Path (Get-Location) 'release\KAYTOM-GUNCEL.apk'
  Copy-Item $apk.FullName $dated -Force
  Copy-Item $apk.FullName $guncel -Force
  Write-Host ""
  Write-Host "HAZIR: $dated"
  Write-Host "GUNCEL: $guncel"
  Write-Host "Boyut: $([math]::Round((Get-Item $dated).Length / 1MB, 1)) MB"
} else {
  throw 'APK dosyasi bulunamadi.'
}
