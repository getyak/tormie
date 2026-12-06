#!/usr/bin/env pwsh
# Dumps the UI Automation tree of the running Tormie window so an evaluation run can see
# exactly which automation ids exist, what each element reports as its name and whether it
# accepts a value. Used to keep scenario assertions aligned with the real surface.
[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)][int]$ProcessId,
  [string]$Output = '',
  [int]$TimeoutSeconds = 30
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes

$root = [System.Windows.Automation.AutomationElement]::RootElement
$condition = New-Object System.Windows.Automation.PropertyCondition(
  [System.Windows.Automation.AutomationElement]::ProcessIdProperty, $ProcessId)

$window = $null
$deadline = (Get-Date).AddSeconds($TimeoutSeconds)
while ((Get-Date) -lt $deadline) {
  $window = $root.FindFirst([System.Windows.Automation.TreeScope]::Children, $condition)
  if ($null -ne $window) { break }
  Start-Sleep -Milliseconds 250
}
if ($null -eq $window) { throw "No window for process $ProcessId within $TimeoutSeconds s" }

$rows = New-Object System.Collections.Generic.List[object]

function Get-Value {
  param($Element)
  $pattern = $null
  if ($Element.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$pattern)) {
    return $pattern.Current.Value
  }
  return $null
}

function Test-ValuePattern {
  param($Element)
  $pattern = $null
  return [bool]$Element.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$pattern)
}

function Walk {
  param($Element, [int]$Depth)
  if ($Depth -gt 24) { return }
  $info = $Element.Current
  $rows.Add([ordered]@{
    depth = $Depth
    automation_id = $info.AutomationId
    name = $info.Name
    control_type = $info.ControlType.ProgrammaticName
    class_name = $info.ClassName
    is_offscreen = $info.IsOffscreen
    is_enabled = $info.IsEnabled
    has_value_pattern = (Test-ValuePattern -Element $Element)
    value = (Get-Value -Element $Element)
  })
  $children = $Element.FindAll([System.Windows.Automation.TreeScope]::Children,
    [System.Windows.Automation.Condition]::TrueCondition)
  foreach ($child in $children) { Walk -Element $child -Depth ($Depth + 1) }
}

Walk -Element $window -Depth 0

$document = [ordered]@{
  process_id = $ProcessId
  window_name = $window.Current.Name
  window_class = $window.Current.ClassName
  captured_at = (Get-Date).ToUniversalTime().ToString('o')
  elements = $rows
}

$json = $document | ConvertTo-Json -Depth 6
if ($Output) {
  $directory = Split-Path -Parent $Output
  if ($directory -and -not (Test-Path $directory)) { New-Item -ItemType Directory -Force -Path $directory | Out-Null }
  Set-Content -Path $Output -Value $json -Encoding utf8
  Write-Output "wrote $Output ($($rows.Count) elements)"
} else {
  Write-Output $json
}