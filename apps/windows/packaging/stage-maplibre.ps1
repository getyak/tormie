[CmdletBinding()]
param([Parameter(Mandatory)][string]$Directory)

$ErrorActionPreference = 'Stop'
$repo = Resolve-Path (Join-Path $PSScriptRoot '../../..')
$mapMetadata = & node -p "JSON.stringify(require(process.argv[1]).packages['node_modules/maplibre-gl'])" (Join-Path $repo 'package-lock.json')
if ($LASTEXITCODE -ne 0) { throw 'Could not read the MapLibre version from package-lock.json.' }
$dependency = ConvertFrom-Json -InputObject $mapMetadata
if ($dependency.version -notmatch '^\d+\.\d+\.\d+$' -or $dependency.integrity -notmatch '^sha512-') {
    throw 'MapLibre requires a pinned package with SHA-512 integrity in package-lock.json.'
}

New-Item -ItemType Directory -Force -Path $Directory | Out-Null
$archive = Join-Path $Directory "maplibre-gl-$($dependency.version).tgz"
& npm pack "maplibre-gl@$($dependency.version)" --registry https://registry.npmjs.org --ignore-scripts --silent --pack-destination $Directory | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'Could not download the pinned MapLibre package.' }

$hasher = [System.Security.Cryptography.SHA512]::Create()
$stream = [System.IO.File]::OpenRead($archive)
try { $integrity = 'sha512-' + [Convert]::ToBase64String($hasher.ComputeHash($stream)) }
finally { $stream.Dispose(); $hasher.Dispose() }
if ($integrity -cne $dependency.integrity) { throw 'MapLibre package integrity did not match package-lock.json.' }

tar -xf $archive -C $Directory package/dist/maplibre-gl.mjs package/dist/maplibre-gl-worker.mjs package/dist/maplibre-gl-shared.mjs package/dist/maplibre-gl.css package/LICENSE.txt
if ($LASTEXITCODE -ne 0) { throw 'Could not extract the pinned MapLibre assets.' }
(Join-Path $Directory 'package')
