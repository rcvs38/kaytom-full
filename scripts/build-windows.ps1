$ErrorActionPreference = 'Stop'
Set-Location (Split-Path -Parent $PSScriptRoot)

# package.json'dan sürümü oku
$packageJson = Get-Content 'package.json' -Raw | ConvertFrom-Json
$version = $packageJson.version
Write-Host "Sürüm: $version"

Write-Host '[1/2] Web derlemesi ve tip kontrolu...'
npm run build
if ($LASTEXITCODE -ne 0) { throw 'Web derlemesi basarisiz.' }

Write-Host '[2/2] Windows NSIS installer uretiliyor...'

# electron-builder'in winCodeSign arsivindeki macOS sembolik linkleri
# yetkisiz kullanicide acilamadigi icin darwin klasoru haric onceden aciyoruz.
$wcsCache = Join-Path $env:LOCALAPPDATA 'electron-builder\Cache\winCodeSign'
$wcsReady = Join-Path $wcsCache 'winCodeSign-2.6.0'
$sevenZip = Join-Path $PSScriptRoot '..\node_modules\7zip-bin\win\x64\7za.exe'
if (-not (Test-Path $wcsReady) -and (Test-Path $sevenZip)) {
  New-Item -ItemType Directory -Force -Path $wcsCache | Out-Null
  $archive = Join-Path $wcsCache 'winCodeSign-2.6.0.7z'
  if (-not (Test-Path $archive)) {
    Invoke-WebRequest -Uri 'https://github.com/electron-userland/electron-builder-binaries/releases/download/winCodeSign-2.6.0/winCodeSign-2.6.0.7z' -OutFile $archive -UseBasicParsing
  }
  & $sevenZip x $archive "-o$wcsReady" '-x!darwin' -y -bd | Out-Null
}

# electron-builder normally extracts the temporary uninstaller by EXECUTING the
# freshly built NSIS installer. On this machine the application-control policy
# blocks that unsigned temporary exe (spawn UNKNOWN). Force the built-in reader
# which extracts the uninstaller from the PE/NSIS data without running it.
$nsisTarget = Join-Path $PSScriptRoot '..\node_modules\app-builder-lib\out\targets\nsis\NsisTarget.js'
if (Test-Path $nsisTarget) {
  $content = [System.IO.File]::ReadAllText($nsisTarget)
  $needle = 'await (0, wine_1.execWine)(installerPath, null, [], { env: { __COMPAT_LAYER: "RunAsInvoker" } });'
  $replacement = 'await nsisUtil_1.UninstallerReader.exec(installerPath, uninstallerPath);'
  if ($content.Contains($needle)) {
    [System.IO.File]::WriteAllText($nsisTarget, $content.Replace($needle, $replacement))
    Write-Host 'NSIS uninstaller extraction patched (UninstallerReader).'
  }
}

npx electron-builder --win --x64
if ($LASTEXITCODE -ne 0) { throw 'Installer uretimi basarisiz.' }

# SmartApp Control / SmartScreen icin yerel imzalama sertifikasiyla imzala.
$signScript = Join-Path $PSScriptRoot 'sign-local.ps1'
if (Test-Path $signScript) {
  Write-Host '[3/3] Yerel kod imzalama...'
  $installerPath = "release\KAYTOM-Setup-$version.exe"
  $unpackedExePath = "release\win-unpacked\KAYTOM.exe"
  $targets = @()
  if (Test-Path $installerPath) { $targets += $installerPath }
  if (Test-Path $unpackedExePath) { $targets += $unpackedExePath }
  if ($targets.Count -gt 0) {
    & $signScript -Targets $targets
    if ($LASTEXITCODE -ne 0) { throw 'Yerel imzalama basarisiz.' }
  } else {
    Write-Host "UYARI: İmzalanacak dosya bulunamadı (installer: $installerPath, unpacked: $unpackedExePath) - atlanıyor."
  }
}

$exe = Get-ChildItem -Path 'release' -Filter 'KAYTOM-Setup-*.exe' -File | Sort-Object LastWriteTime -Descending | Select-Object -First 1
if ($exe) {
  Write-Host ""
  Write-Host "HAZIR: $($exe.FullName)"
  Write-Host "Boyut: $([math]::Round($exe.Length / 1MB, 1)) MB"
} else {
  throw 'Installer dosyasi bulunamadi.'
}
