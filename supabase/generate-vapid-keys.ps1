# Generates a VAPID key pair for Web Push (P-256).
# Output: supabase/vapid.json  +  the public key printed to the console.
#
# Usage:
#   powershell -ExecutionPolicy Bypass -File supabase\generate-vapid-keys.ps1

$ErrorActionPreference = 'Stop'

$dir = $PSScriptRoot
if (-not $dir) { $dir = (Get-Location).Path }

function ConvertTo-B64Url([byte[]]$bytes) {
  return [Convert]::ToBase64String($bytes).TrimEnd('=').Replace('+', '-').Replace('/', '_')
}

function Pad32([byte[]]$bytes) {
  if ($bytes.Length -eq 32) { return $bytes }
  $out = New-Object byte[] 32
  [Array]::Copy($bytes, 0, $out, 32 - $bytes.Length, $bytes.Length)
  return $out
}

$curve = [System.Security.Cryptography.ECCurve]::CreateFromFriendlyName('nistP256')
$ecdsa = [System.Security.Cryptography.ECDsa]::Create($curve)
$p = $ecdsa.ExportParameters($true)
$ecdsa.Dispose()

$xBytes = Pad32 $p.Q.X
$yBytes = Pad32 $p.Q.Y
$dBytes = Pad32 $p.D

$x = ConvertTo-B64Url $xBytes
$y = ConvertTo-B64Url $yBytes
$d = ConvertTo-B64Url $dBytes

$publicJwk = [ordered]@{
  kty     = 'EC'
  crv     = 'P-256'
  x       = $x
  y       = $y
  ext     = $true
  key_ops = @('verify')
}

$privateJwk = [ordered]@{
  kty     = 'EC'
  crv     = 'P-256'
  x       = $x
  y       = $y
  d       = $d
  ext     = $true
  key_ops = @('sign')
}

$vapid = [ordered]@{
  publicKey  = $publicJwk
  privateKey = $privateJwk
}

# Uncompressed public point: 0x04 || X || Y  (what browsers need)
$raw = New-Object byte[] 65
$raw[0] = 4
[Array]::Copy($xBytes, 0, $raw, 1, 32)
[Array]::Copy($yBytes, 0, $raw, 33, 32)
$appServerKey = ConvertTo-B64Url $raw

$json = $vapid | ConvertTo-Json -Depth 8
$path = Join-Path $dir 'vapid.json'
[System.IO.File]::WriteAllText($path, $json, (New-Object System.Text.UTF8Encoding($false)))

Write-Host ""
Write-Host "  VAPID keys generated." -ForegroundColor Green
Write-Host "  File: $path" -ForegroundColor DarkGray
Write-Host ""
Write-Host "  1) Supabase > Edge Functions > Secrets" -ForegroundColor Cyan
Write-Host "     Name : VAPID_KEYS"
Write-Host "     Value: the whole content of vapid.json"
Write-Host ""
Write-Host "  2) Site > Settings > Push notification" -ForegroundColor Cyan
Write-Host "     VAPID public key:" -ForegroundColor Cyan
Write-Host "     $appServerKey" -ForegroundColor Yellow
Write-Host ""
Write-Host "  Keep vapid.json private. Do not share or commit it." -ForegroundColor DarkYellow
Write-Host ""
