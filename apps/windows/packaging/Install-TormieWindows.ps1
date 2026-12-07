#!/usr/bin/env pwsh
# Per-user installation for the Tormie Windows candidate.
#
# This channel needs no elevation and no developer mode. The reviewed payload lives in a
# versioned directory under the per-user program directory; `current` is a directory junction
# that points at the installed version, so switching versions is atomic and never duplicates
# the payload. A Start menu entry, an uninstall entry and a versioned receipt are registered.
#
# The MSIX produced by build-msix.ps1 is the packaging artifact for a trusted or sideloading
# channel; see apps/windows/README.md for why this host cannot install it.
[CmdletBinding()]
param(
  [string]$Source = '',
  [string]$PayloadPath = '',
  [string]$InstallRoot = (Join-Path $env:LOCALAPPDATA 'Programs\Tormie'),
  [string]$Version = '0.1.0.0',
  [switch]$Uninstall
)

$ErrorActionPreference = 'Stop'

function Get-ShortcutPath { param([string]$Name) Join-Path $env:APPDATA ('Microsoft\Windows\Start Menu\Programs\' + $Name + '.lnk') }

function Remove-Junction {
  param([string]$Path)
  # Directory.Delete removes the reparse point itself and never follows it into the target.
  if (Test-Path -LiteralPath $Path) { [System.IO.Directory]::Delete($Path, $false) }
}

function New-Junction {
  param([string]$Path, [string]$Target)
  if (Test-Path -LiteralPath $Path) {
    $item = Get-Item -LiteralPath $Path -Force
    if ($item.Attributes -band [System.IO.FileAttributes]::ReparsePoint) {
      Remove-Junction -Path $Path
    } else {
      $superseded = Join-Path (Split-Path -Parent $Path) ('superseded-' + (Get-Date).ToString('yyyyMMddHHmmss'))
      Move-Item -LiteralPath $Path -Destination $superseded
    }
  }
  New-Item -ItemType Junction -Path $Path -Target $Target | Out-Null
}

if ($Uninstall) {
  $versions = Join-Path $InstallRoot 'versions'
  $current = Join-Path $InstallRoot 'current'
  Remove-Junction -Path $current
  if (Test-Path -LiteralPath $versions) {
    Get-ChildItem -LiteralPath $versions -Directory | ForEach-Object {
      if ($_.Name -notlike 'superseded-*') { Remove-Item -LiteralPath $_.FullName -Recurse -Force }
    }
  }
  $shortcut = Get-ShortcutPath 'Tormie'
  if (Test-Path -LiteralPath $shortcut) { Remove-Item -LiteralPath $shortcut -Force }
  $uninstallKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\Tormie.Windows'
  if (Test-Path $uninstallKey) { Remove-Item $uninstallKey -Force }
  Write-Output "Tormie removed from $InstallRoot"
  exit 0
}

if (-not $Source -and -not $PayloadPath) { throw 'Pass -Source with a published build directory, or -PayloadPath with a payload already in place.' }
if ($Source -and $PayloadPath) { throw 'Pass only one of -Source or -PayloadPath.' }

$versions = Join-Path $InstallRoot 'versions'
New-Item -ItemType Directory -Force -Path $versions | Out-Null

if ($Source) {
  if (-not (Test-Path (Join-Path $Source 'Tormie.Windows.App.exe'))) { throw "No Tormie.Windows.App.exe in $Source" }
  $destination = Join-Path $versions $Version
  if (Test-Path -LiteralPath $destination) { Remove-Item -LiteralPath $destination -Recurse -Force }
  New-Item -ItemType Directory -Force -Path $destination | Out-Null
  Copy-Item -Path (Join-Path $Source '*') -Destination $destination -Recurse -Force
  $payload = $destination
  $layout = 'copied'
} else {
  if (-not (Test-Path (Join-Path $PayloadPath 'Tormie.Windows.App.exe'))) { throw "No Tormie.Windows.App.exe in $PayloadPath" }
  $payload = (Resolve-Path -LiteralPath $PayloadPath).Path
  $layout = 'in-place'
}

$current = Join-Path $InstallRoot 'current'
New-Junction -Path $current -Target $payload

$exe = Join-Path $current 'Tormie.Windows.App.exe'
$shortcut = Get-ShortcutPath 'Tormie'
$shell = New-Object -ComObject WScript.Shell
$link = $shell.CreateShortcut($shortcut)
$link.TargetPath = $exe
$link.WorkingDirectory = $current
$link.Description = 'Tormie for Windows'
$link.Save()

$uninstallKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\Tormie.Windows'
New-Item -Path $uninstallKey -Force | Out-Null
Set-ItemProperty -Path $uninstallKey -Name DisplayName -Value 'Tormie (Windows candidate)'
Set-ItemProperty -Path $uninstallKey -Name DisplayVersion -Value $Version
Set-ItemProperty -Path $uninstallKey -Name Publisher -Value 'Tormie'
Set-ItemProperty -Path $uninstallKey -Name InstallLocation -Value $current
Set-ItemProperty -Path $uninstallKey -Name UninstallString -Value ("powershell -NoProfile -ExecutionPolicy Bypass -File `"$PSCommandPath`" -Uninstall")
Set-ItemProperty -Path $uninstallKey -Name NoModify -Value 1 -Type DWord
Set-ItemProperty -Path $uninstallKey -Name NoRepair -Value 1 -Type DWord

$hash = (Get-FileHash -Algorithm SHA256 (Join-Path $current 'Tormie.Windows.App.exe')).Hash.ToLowerInvariant()
$receipt = [ordered]@{
  version = $Version
  installed_at = (Get-Date).ToUniversalTime().ToString('o')
  install_root = $InstallRoot
  payload = $payload
  payload_layout = $layout
  current = $current
  current_is_junction = [bool]((Get-Item -LiteralPath $current -Force).Attributes -band [System.IO.FileAttributes]::ReparsePoint)
  executable = $exe
  executable_sha256 = $hash
  shortcut = $shortcut
  channel = 'per-user-unpackaged'
}
# Windows PowerShell 5.1 writes a BOM with -Encoding utf8, which stops a JSON reader from
# parsing the receipt, so the file is written as BOM-free UTF-8.
$receiptJson = $receipt | ConvertTo-Json -Depth 4
[System.IO.File]::WriteAllText((Join-Path $InstallRoot 'install-receipt.json'), $receiptJson, (New-Object System.Text.UTF8Encoding($false)))

Write-Output "Installed Tormie $Version"
Write-Output "  payload    : $payload ($layout)"
Write-Output "  executable : $exe"
Write-Output "  sha256     : $hash"
Write-Output "  start menu : $shortcut"