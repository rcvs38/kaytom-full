# KAYTOM LAN sinyal rölesi için Windows Güvenlik Duvarı kuralı.
# Yönetici değilse UAC penceresiyle yükseltir. İnteraktif kullanım içindir;
# uygulama bunu ilk açılışta kendiliğinden çağırır.
$ErrorActionPreference = 'Stop'
$rule = 'KAYTOM-LAN-47832'
$port = '47832'
$script = @"
& netsh advfirewall firewall delete rule name="$rule" 2>`$null | Out-Null
& netsh advfirewall firewall add rule name="$rule" dir=in action=allow protocol=TCP localport=$port profile=any 2>`$null | Out-Null
exit `$LASTEXITCODE
"@
$encoded = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($script))
$principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  try {
    $process = Start-Process -FilePath 'powershell.exe' -ArgumentList @('-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-EncodedCommand', $encoded) -Verb RunAs -Wait -PassThru -ErrorAction Stop
    exit $process.ExitCode
  } catch {
    Write-Error 'Yönetici onayı alınamadi.'
    exit 1
  }
}
& powershell.exe -NoProfile -NonInteractive -WindowStyle Hidden -EncodedCommand $encoded
exit $LASTEXITCODE
