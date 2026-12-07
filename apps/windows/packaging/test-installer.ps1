[CmdletBinding()]
param([Parameter(Mandatory)][string]$BuildDirectory)

$ErrorActionPreference = 'Stop'
$installer = Join-Path $BuildDirectory 'release/Tormie-Windows-x64-Setup.exe'
$installDirectory = Join-Path $BuildDirectory 'test-install'
$flags = @('/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART')
$installation = Start-Process $installer -ArgumentList ($flags + "/DIR=`"$installDirectory`"") -Wait -PassThru
if ($installation.ExitCode -ne 0) { throw "Installer exited with $($installation.ExitCode)." }

$installedExe = Join-Path $installDirectory 'Tormie.Windows.App.exe'
$payloadExe = Join-Path $BuildDirectory 'payload/Tormie.Windows.App.exe'
$installedHash = (Get-FileHash -LiteralPath $installedExe).Hash
if ($installedHash -ne (Get-FileHash -LiteralPath $payloadExe).Hash) { throw 'Installed executable differs from the CI payload.' }
if (-not (Test-Path (Join-Path $installDirectory 'coreclr.dll'))) { throw 'The .NET runtime was not installed.' }
if (-not (Test-Path (Join-Path ([Environment]::GetFolderPath('Programs')) 'Tormie (Windows Preview).lnk'))) {
    throw 'The Start menu shortcut was not installed.'
}

$uninstaller = Get-ChildItem -LiteralPath $installDirectory -Filter 'unins*.exe' | Select-Object -First 1
if (-not $uninstaller) { throw 'The uninstaller is missing.' }
$removal = Start-Process $uninstaller.FullName -ArgumentList $flags -Wait -PassThru
if ($removal.ExitCode -ne 0 -or (Test-Path -LiteralPath $installedExe)) { throw 'Uninstall did not remove the app.' }
