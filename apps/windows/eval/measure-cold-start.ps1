#!/usr/bin/env pwsh
# Measures the launch-to-first-window time of the installed Tormie candidate.
#
# The acceptance line in docs/windows-desktop/native-evals.md is a cold start p95 of at most
# two seconds on the target machine. Each sample starts from the installed Start menu entry and
# stops when UI Automation can see the application's first window.
[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)][string]$Shortcut,
  [string]$StateRoot = '',
  [int]$Iterations = 20,
  [string]$Output = ''
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes

$root = [System.Windows.Automation.AutomationElement]::RootElement
$samples = New-Object System.Collections.Generic.List[double]

for ($index = 0; $index -lt $Iterations; $index++) {
  if ($StateRoot) { $env:TORMIE_WINDOWS_STATE_ROOT = $StateRoot }

  $watch = [System.Diagnostics.Stopwatch]::StartNew()
  $process = Start-Process -FilePath $Shortcut -PassThru
  $window = $null
  $deadline = (Get-Date).AddSeconds(30)
  while ((Get-Date) -lt $deadline) {
    $condition = New-Object System.Windows.Automation.PropertyCondition(
      [System.Windows.Automation.AutomationElement]::ProcessIdProperty, $process.Id)
    $window = $root.FindFirst([System.Windows.Automation.TreeScope]::Children, $condition)
    if ($null -ne $window) { break }
    Start-Sleep -Milliseconds 5
  }
  $watch.Stop()

  if ($null -eq $window) { throw "No window appeared on iteration $index." }
  $samples.Add([Math]::Round($watch.Elapsed.TotalMilliseconds, 1))
  Write-Output ("sample {0}: {1} ms" -f ($index + 1), $samples[$samples.Count - 1])

  $pattern = $null
  if ($window.TryGetCurrentPattern([System.Windows.Automation.WindowPattern]::Pattern, [ref]$pattern)) {
    $pattern.Close()
  }
  if (-not $process.WaitForExit(15000)) { $process.Kill() }
  Start-Sleep -Milliseconds 500
}

$ordered = $samples | Sort-Object
function Get-Percentile {
  param([double[]]$Values, [double]$Percentile)
  if ($Values.Count -eq 0) { return 0 }
  $position = [Math]::Ceiling(($Percentile / 100.0) * $Values.Count) - 1
  if ($position -lt 0) { $position = 0 }
  if ($position -ge $Values.Count) { $position = $Values.Count - 1 }
  return $Values[$position]
}

$report = [ordered]@{
  measured_at = (Get-Date).ToUniversalTime().ToString('o')
  shortcut = $Shortcut
  state_root = $StateRoot
  iterations = $Iterations
  samples_ms = $samples.ToArray()
  min_ms = $ordered[0]
  median_ms = (Get-Percentile -Values $ordered -Percentile 50)
  p95_ms = (Get-Percentile -Values $ordered -Percentile 95)
  max_ms = $ordered[$ordered.Count - 1]
  acceptance_line_p95_ms = 2000
  passed = ((Get-Percentile -Values $ordered -Percentile 95) -le 2000)
  note = 'Each sample starts the installed entry and stops when UI Automation sees the first window. Polling adds a few milliseconds of observation latency.'
}

$json = $report | ConvertTo-Json -Depth 5
if ($Output) {
  $directory = Split-Path -Parent $Output
  if ($directory -and -not (Test-Path $directory)) { New-Item -ItemType Directory -Force -Path $directory | Out-Null }
  Set-Content -Path $Output -Value $json -Encoding utf8
  Write-Output "wrote $Output"
} else {
  Write-Output $json
}