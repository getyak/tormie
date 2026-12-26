[CmdletBinding()]
param(
    [Parameter(Mandatory)]
    [ValidatePattern('^\d+\.\d+\.\d+$')]
    [string]$Version,
    [Parameter(Mandatory)]
    [string]$OutputDirectory
)

$ErrorActionPreference = 'Stop'
$project = Join-Path $PSScriptRoot '../src/Tormie.Windows.App/Tormie.Windows.App.csproj'
$root = (New-Item -ItemType Directory -Force -Path $OutputDirectory).FullName
$payload = Join-Path $root 'payload'
$release = Join-Path $root 'release'
if ((Test-Path $payload) -or (Test-Path $release)) { throw 'Use a fresh output directory.' }

$mapPackage = & (Join-Path $PSScriptRoot 'stage-maplibre.ps1') -Directory (Join-Path $root 'maplibre')
dotnet publish $project -c Release -r win-x64 --self-contained true "-p:Version=$Version" "-p:TormieMapLibreDir=$mapPackage" -o $payload
if ($LASTEXITCODE -ne 0) { throw "Publish failed with exit code $LASTEXITCODE." }
$mapAssets = Join-Path $payload 'Assets/Places/vendor'
foreach ($asset in 'maplibre-gl.mjs', 'maplibre-gl-worker.mjs', 'maplibre-gl-shared.mjs', 'maplibre-gl.css', 'LICENSE.txt') {
    if (-not (Test-Path -LiteralPath (Join-Path $mapAssets $asset) -PathType Leaf)) { throw "Published map asset missing: $asset" }
}

$compiler = Get-Command ISCC.exe -ErrorAction SilentlyContinue
$compilerPath = if ($compiler) { $compiler.Source } else {
    Join-Path ${env:ProgramFiles(x86)} 'Inno Setup 6/ISCC.exe'
}
if (-not (Test-Path -LiteralPath $compilerPath)) { throw 'Inno Setup 6 is required.' }

& $compilerPath "/DReleaseVersion=$Version" "/DPayloadPath=$payload" "/DOutputPath=$release" (Join-Path $PSScriptRoot 'Tormie.iss')
if ($LASTEXITCODE -ne 0) { throw "Installer build failed with exit code $LASTEXITCODE." }

$installer = Join-Path $release 'Tormie-Windows-x64-Setup.exe'
$hash = (Get-FileHash -LiteralPath $installer -Algorithm SHA256).Hash.ToLowerInvariant()
Set-Content -LiteralPath (Join-Path $release 'SHA256SUMS.txt') -Value "$hash  Tormie-Windows-x64-Setup.exe" -Encoding ascii
