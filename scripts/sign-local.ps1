param(
  [string[]]$Targets = @(
    'release\KAYTOM-Setup-1.0.0.exe',
    'release\win-unpacked\KAYTOM.exe'
  )
)

$ErrorActionPreference = 'Stop'
Set-Location (Split-Path -Parent $PSScriptRoot)

$subject = 'CN=KAYTOM Local Signing'

# Yerel imzalama sertifikasını bul; yoksa oluştur ve CurrentUser güven deposuna ekle.
$cert = Get-ChildItem 'Cert:\CurrentUser\My' -CodeSigningCert -ErrorAction SilentlyContinue |
  Where-Object { $_.Subject -eq $subject } |
  Select-Object -First 1

if (-not $cert) {
  Write-Host 'Yerel KAYTOM imzalama sertifikasi olusturuluyor...'
  $cert = New-SelfSignedCertificate `
    -Type CodeSigningCert `
    -Subject $subject `
    -KeyUsage DigitalSignature `
    -KeyAlgorithm RSA `
    -KeyLength 2048 `
    -CertStoreLocation 'Cert:\CurrentUser\My' `
    -NotAfter (Get-Date).AddYears(3) `
    -FriendlyName 'KAYTOM Local Signing'

  $rootStore = New-Object System.Security.Cryptography.X509Certificates.X509Store('Root', 'CurrentUser')
  $rootStore.Open('ReadWrite')
  if (-not ($rootStore.Certificates | Where-Object { $_.Thumbprint -eq $cert.Thumbprint })) {
    $rootStore.Add($cert)
  }
  $rootStore.Close()

  $pubStore = New-Object System.Security.Cryptography.X509Certificates.X509Store('TrustedPublisher', 'CurrentUser')
  $pubStore.Open('ReadWrite')
  if (-not ($pubStore.Certificates | Where-Object { $_.Thumbprint -eq $cert.Thumbprint })) {
    $pubStore.Add($cert)
  }
  $pubStore.Close()
  Write-Host "Sertifika CurrentUser Root/TrustedPublisher icine eklendi: $($cert.Thumbprint)"
}

# electron-builder cache veya Windows SDK icinden signtool bul.
$signtool = Get-ChildItem (Join-Path $env:LOCALAPPDATA 'electron-builder\Cache\winCodeSign') -Recurse -Filter 'signtool.exe' -ErrorAction SilentlyContinue |
  Where-Object { $_.FullName -like '*windows-10*x64*' } |
  Select-Object -First 1 -ExpandProperty FullName

if (-not $signtool) {
  $sdkRoot = 'C:\Program Files (x86)\Windows Kits\10\bin'
  if (Test-Path $sdkRoot) {
    $signtool = Get-ChildItem $sdkRoot -Recurse -Filter 'signtool.exe' -ErrorAction SilentlyContinue |
      Where-Object { $_.FullName -like '*x64*' } |
      Sort-Object FullName -Descending |
      Select-Object -First 1 -ExpandProperty FullName
  }
}
if (-not $signtool) { throw 'signtool.exe bulunamadi.' }

foreach ($target in $Targets) {
  $path = if ([System.IO.Path]::IsPathRooted($target)) { $target } else { Join-Path (Get-Location) $target }
  if (-not (Test-Path $path)) {
    Write-Host "Atlanıyor (bulunamadi): $path"
    continue
  }
  Write-Host "Imzalanıyor: $path"
  & $signtool sign /sha1 $cert.Thumbprint /fd sha256 $path
  if ($LASTEXITCODE -ne 0) { throw "Imzalama basarisiz: $path" }

  $signature = Get-AuthenticodeSignature $path
  if ($signature.Status -ne 'Valid') {
    throw "Imza dogrulanamadi: $path ($($signature.Status))"
  }
  Write-Host "  OK: $($signature.Status) - $($signature.SignerCertificate.Subject)"
}

Write-Host 'Yerel imzalama tamamlandi.'
