#!/usr/bin/env pwsh
# Per-user installation for the Tormie Windows candidate.
#
# This channel needs no elevation and no developer mode: it copies the exact
# reviewed build into the per-user program directory, registers a Start menu
# entry, an uninstall entry and a versioned manifest. The MSIX produced by
# build-msix.ps1 is the packaging artifact for a trusted/sideloading channel.
[CmdletBinding()]
param(
  [string]$Source = '',
  [string]$InstallRoot = (Join-Path $env:LOCALAPPDATA 'Programs\Tormie'),
  [string]$Version = '0.1.0.0',
  [switch]$Uninstall
)

$ErrorActionPreference = 'Stop'

function Get-ShortcutPath { param([string]$Name) Join-Path $env:APPDATA ('Microsoft\Windows\Start Menu\Programs\' + $Name + '.lnk') }

if ($Uninstall) {
  $target = Join-Path $InstallRoot 'current'
  if (Test-Path $target) { Remove-Item $target -Recurse -Force }
  $shortcut = Get-ShortcutPath 'Tormie'
  if (Test-Path $shortcut) { Remove-Item $shortcut -Force }
  $uninstallKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\Tormie.Windows'
  if (Test-Path $uninstallKey) { Remove-Item $uninstallKey -Force }
  Write-Output "Tormie removed from $InstallRoot"
  exit 0
}

if (-not $Source) { throw 'Pass -Source with the published build directory.' }
if (-not (Test-Path (Join-Path $Source 'Tormie.Windows.App.exe'))) { throw "No Tormie.Windows.App.exe in $Source" }

$versions = Join-Path $InstallRoot 'versions'
New-Item -ItemType Directory -Force -Path $versions | Out-Null
$destination = Join-Path $versions $Version
if (Test-Path $destination) { Remove-Item $destination -Recurse -Force }
New-Item -ItemType Directory -Force -Path $destination | Out-Null
Copy-Item -Path (Join-Path $Source '*') -Destination $destination -Recurse -Force

$current = Join-Path $InstallRoot 'current'
if (Test-Path $current) { Remove-Item $current -Recurse -Force }
Copy-Item -Path $destination -Destination $current -Recurse -Force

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
Set-ItemProperty -Path $uninstallKey -Name UninstallString -Value ("pwsh -NoProfile -File `"$PSCommandPath`" -Uninstall")
Set-ItemProperty -Path $uninstallKey -Name NoModify -Value 1 -Type DWord
Set-ItemProperty -Path $uninstallKey -Name NoRepair -Value 1 -Type DWord

$hash = (Get-FileHash -Algorithm SHA256 (Join-Path $current 'Tormie.Windows.App.exe')).Hash.ToLowerInvariant()
$receipt = [ordered]@{
  version = $Version
  installed_at = (Get-Date).ToUniversalTime().ToString('o')
  install_root = $InstallRoot
  executable = $exe
  executable_sha256 = $hash
  shortcut = $shortcut
  channel = 'per-user-unpackaged'
}
$receipt | ConvertTo-Json -Depth 4 | Set-Content -Path (Join-Path $InstallRoot 'install-receipt.json') -Encoding utf8

Write-Output "Installed Tormie $Version"
Write-Output "  executable : $exe"
Write-Output "  sha256     : $hash"
Write-Output "  start menu : $shortcut"
