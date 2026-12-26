#!/usr/bin/env pwsh
# Builds the MSIX packaging artifact for the Tormie Windows candidate and, when a
# test certificate is supplied, signs it. Installation through this channel needs a
# trusted publisher or sideloading/developer mode on the target machine.
[CmdletBinding()]
param(
  [string]$Configuration = 'Release',
  [string]$Runtime = 'win-x64',
  [string]$Version = '0.1.0.0',
  [string]$Pfx = '',
  [string]$PfxPassword = '',
  [string]$OutputDirectory = ''
)

$ErrorActionPreference = 'Stop'
$repo = Resolve-Path (Join-Path $PSScriptRoot '..\..\..')
$project = Join-Path $repo 'apps\windows\src\Tormie.Windows.App\Tormie.Windows.App.csproj'
$env:DOTNET_ROOT = Join-Path $env:USERPROFILE '.dotnet'
$env:PATH = "$env:DOTNET_ROOT;$env:PATH"
$env:DOTNET_CLI_TELEMETRY_OPTOUT = '1'

$mapStage = Join-Path ([System.IO.Path]::GetTempPath()) ('tormie-maplibre-' + [Guid]::NewGuid())
try {
  $mapPackage = & (Join-Path $PSScriptRoot 'stage-maplibre.ps1') -Directory $mapStage
  dotnet publish $project -c $Configuration -r $Runtime -p:GenerateAppxPackageOnBuild=true -p:AppxPackageVersion=$Version "-p:TormieMapLibreDir=$mapPackage"
  if ($LASTEXITCODE -ne 0) { throw "publish failed with $LASTEXITCODE" }
} finally {
  if (Test-Path -LiteralPath $mapStage) { Remove-Item -LiteralPath $mapStage -Recurse -Force }
}

$package = Get-ChildItem (Join-Path $repo 'apps\windows\src\Tormie.Windows.App\AppPackages') -Recurse -Filter '*.msix' |
  Sort-Object LastWriteTime -Descending | Select-Object -First 1
if (-not $package) { throw 'No MSIX was produced.' }

if ($Pfx) {
  $signtool = Get-ChildItem (Join-Path $env:USERPROFILE '.nuget\packages\microsoft.windows.sdk.buildtools') -Recurse -Filter 'signtool.exe' |
    Where-Object { $_.FullName -match '\\x64\\' } | Select-Object -Last 1
  if (-not $signtool) { throw 'signtool.exe was not found in the restored Windows SDK build tools.' }
  & $signtool.FullName sign /fd SHA256 /a /f $Pfx /p $PfxPassword $package.FullName
  if ($LASTEXITCODE -ne 0) { throw "signing failed with $LASTEXITCODE" }
}

if ($OutputDirectory) {
  New-Item -ItemType Directory -Force -Path $OutputDirectory | Out-Null
  Copy-Item $package.FullName $OutputDirectory -Force
}

$digest = (Get-FileHash -Algorithm SHA256 $package.FullName).Hash.ToLowerInvariant()
Write-Output "msix    : $($package.FullName)"
Write-Output "sha256  : $digest"
Write-Output "signed  : $([bool]$Pfx)"
