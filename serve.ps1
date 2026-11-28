# Minimal static file server for this folder (no dependencies).
# Usage:  powershell -ExecutionPolicy Bypass -File serve.ps1 [-Port 8787] [-NoOpen]
param(
  [int]$Port = 8787,
  [switch]$NoOpen
)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

$root = $PSScriptRoot
if (-not $root) { $root = (Get-Location).Path }
$root = (Resolve-Path $root).Path

$mime = @{
  '.html' = 'text/html; charset=utf-8'
  '.htm'  = 'text/html; charset=utf-8'
  '.css'  = 'text/css; charset=utf-8'
  '.js'   = 'application/javascript; charset=utf-8'
  '.json' = 'application/json; charset=utf-8'
  '.svg'  = 'image/svg+xml'
  '.png'  = 'image/png'
  '.jpg'  = 'image/jpeg'
  '.jpeg' = 'image/jpeg'
  '.ico'  = 'image/x-icon'
  '.sql'  = 'text/plain; charset=utf-8'
  '.md'   = 'text/plain; charset=utf-8'
  '.txt'  = 'text/plain; charset=utf-8'
}

$listener = New-Object System.Net.Sockets.TcpListener([System.Net.IPAddress]::Loopback, $Port)
$listener.Start()

$url = "http://localhost:$Port/"
Write-Host ""
Write-Host "  Home care server is running" -ForegroundColor Green
Write-Host "  $url" -ForegroundColor Cyan
Write-Host "  Press Ctrl+C to stop" -ForegroundColor DarkGray
Write-Host ""

if (-not $NoOpen) { Start-Process $url }

try {
  while ($true) {
    $client = $listener.AcceptTcpClient()
    try {
      $client.ReceiveTimeout = 3000
      $stream = $client.GetStream()
      $reader = New-Object System.IO.StreamReader($stream, [System.Text.Encoding]::ASCII, $false, 1024, $true)

      $requestLine = $reader.ReadLine()
      if ([string]::IsNullOrWhiteSpace($requestLine)) { continue }

      while ($true) {
        $line = $reader.ReadLine()
        if ($null -eq $line -or $line -eq '') { break }
      }

      $parts = $requestLine.Split(' ')
      $rawPath = if ($parts.Length -gt 1) { $parts[1] } else { '/' }
      $rawPath = $rawPath.Split('?')[0]
      $rel = [System.Uri]::UnescapeDataString($rawPath).TrimStart('/')
      if ($rel -eq '') { $rel = 'index.html' }

      $full = [System.IO.Path]::GetFullPath((Join-Path $root $rel))

      $status = '200 OK'
      $type = 'text/plain; charset=utf-8'
      $body = $null

      if (-not $full.StartsWith($root, [System.StringComparison]::OrdinalIgnoreCase)) {
        $status = '403 Forbidden'
        $body = [System.Text.Encoding]::UTF8.GetBytes('Forbidden')
      } else {
        if (Test-Path -LiteralPath $full -PathType Container) {
          $full = Join-Path $full 'index.html'
        }
        if (Test-Path -LiteralPath $full -PathType Leaf) {
          $ext = [System.IO.Path]::GetExtension($full).ToLowerInvariant()
          if ($mime.ContainsKey($ext)) { $type = $mime[$ext] }
          $body = [System.IO.File]::ReadAllBytes($full)
        } else {
          $status = '404 Not Found'
          $type = 'text/plain; charset=utf-8'
          $body = [System.Text.Encoding]::UTF8.GetBytes('Not found')
        }
      }

      $head = "HTTP/1.1 $status`r`nContent-Type: $type`r`nContent-Length: $($body.Length)`r`nCache-Control: no-store`r`nConnection: close`r`n`r`n"
      $headBytes = [System.Text.Encoding]::ASCII.GetBytes($head)
      $stream.Write($headBytes, 0, $headBytes.Length)
      $stream.Write($body, 0, $body.Length)
      $stream.Flush()
    } catch {
      # ignore errors for a single request
    } finally {
      $client.Close()
    }
  }
} finally {
  $listener.Stop()
}
