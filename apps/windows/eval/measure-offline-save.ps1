#!/usr/bin/env pwsh
# Measures how long an offline save takes to reach durable local storage on the installed
# Tormie candidate.
#
# docs/windows-desktop/native-evals.md sets the acceptance line for an offline save that
# reaches durable local storage at a p95 of at most 250 ms. The local store commits with
# PRAGMA journal_mode=WAL and synchronous=FULL, so an enqueued operation survives power loss.
#
# Each sample starts a new note, presses Save while the service is unreachable and stops when
# the shell reports one more pending operation. That counter is published immediately after the
# durable enqueue and before the delivery attempt, so it observes the durable write itself
# rather than the doomed network call. The save-state badge is recorded as a second series: it
# appears only after the delivery attempt has failed, so it is the slower of the two.
#
# Reading a UI Automation name adds a few milliseconds of observation latency, so a passing
# sample is an upper bound on the durable write.
[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)][string]$Shortcut,
  [Parameter(Mandatory = $true)][string]$Origin,
  [Parameter(Mandatory = $true)][string]$Email,
  [Parameter(Mandatory = $true)][string]$Password,
  [string]$StateRoot = '',
  [string]$ControlOrigin = '',
  [string]$ControlToken = '',
  [int]$Iterations = 20,
  [string]$Output = ''
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes

$root = [System.Windows.Automation.AutomationElement]::RootElement

# Signing in replaces the sign-in window with the workspace window, so every lookup searches
# every top-level window of the process instead of holding one element across the switch.
function Get-ProcessWindows {
  param([int]$ProcessId)
  $condition = New-Object System.Windows.Automation.PropertyCondition(
    [System.Windows.Automation.AutomationElement]::ProcessIdProperty, $ProcessId)
  return $root.FindAll([System.Windows.Automation.TreeScope]::Children, $condition)
}

function Find-Id {
  param([int]$ProcessId, [string]$AutomationId, [int]$TimeoutMs = 30000)
  $deadline = (Get-Date).AddMilliseconds($TimeoutMs)
  $condition = New-Object System.Windows.Automation.PropertyCondition(
    [System.Windows.Automation.AutomationElement]::AutomationIdProperty, $AutomationId)
  while ((Get-Date) -lt $deadline) {
    foreach ($window in Get-ProcessWindows -ProcessId $ProcessId) {
      try {
        $element = $window.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $condition)
        if ($null -ne $element) { return $element }
      } catch [System.Windows.Automation.ElementNotAvailableException] {
        # The window went away while it was being searched.
      }
    }
    Start-Sleep -Milliseconds 50
  }
  throw "The element $AutomationId never appeared."
}

function Set-Value {
  param($Element, [string]$Text)
  $pattern = $null
  if (-not $Element.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$pattern)) {
    throw 'The element has no value pattern.'
  }
  $pattern.SetValue($Text)
}

function Invoke-Element {
  param($Element)
  # A navigation item is selectable rather than invokable, so the same fallbacks the evaluation
  # runner uses are applied here: invoke, then select, then expand.
  $pattern = $null
  if ($Element.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern, [ref]$pattern)) {
    $pattern.Invoke()
    return
  }
  if ($Element.TryGetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern, [ref]$pattern)) {
    $pattern.Select()
    return
  }
  if ($Element.TryGetCurrentPattern([System.Windows.Automation.ExpandCollapsePattern]::Pattern, [ref]$pattern)) {
    $pattern.Expand()
    return
  }
  throw 'The element has no invokable pattern.'
}

function Read-Name {
  param($Element)
  try { return $Element.Current.Name } catch { return $null }
}

function Get-Percentile {
  param([double[]]$Values, [double]$Percentile)
  if ($Values.Count -eq 0) { return 0 }
  $position = [Math]::Ceiling(($Percentile / 100.0) * $Values.Count) - 1
  if ($position -lt 0) { $position = 0 }
  if ($position -ge $Values.Count) { $position = $Values.Count - 1 }
  return $Values[$position]
}

if ($StateRoot) { $env:TORMIE_WINDOWS_STATE_ROOT = $StateRoot }

$process = Start-Process -FilePath $Shortcut -PassThru
try {
  Set-Value -Element (Find-Id -ProcessId $process.Id -AutomationId 'Tormie.SignIn.Origin' -TimeoutMs 60000) -Text $Origin
  Set-Value -Element (Find-Id -ProcessId $process.Id -AutomationId 'Tormie.SignIn.Email') -Text $Email
  Set-Value -Element (Find-Id -ProcessId $process.Id -AutomationId 'Tormie.SignIn.Password') -Text $Password
  Invoke-Element -Element (Find-Id -ProcessId $process.Id -AutomationId 'Tormie.SignIn.Submit')

  # The workspace replaces the sign-in window, so the navigation is awaited rather than slept on.
  $null = Find-Id -ProcessId $process.Id -AutomationId 'Tormie.Nav' -TimeoutMs 60000
  Invoke-Element -Element (Find-Id -ProcessId $process.Id -AutomationId 'Tormie.Nav.Notes')
  $null = Find-Id -ProcessId $process.Id -AutomationId 'Tormie.Notes.List'

  if ($ControlOrigin) {
    $headers = @{ 'X-Fixture-Token' = $ControlToken }
    $null = Invoke-RestMethod -Method Post -Uri ($ControlOrigin + '/control/cut') -Headers $headers
    Start-Sleep -Milliseconds 2500
  }

  $durable = New-Object System.Collections.Generic.List[double]
  $badge = New-Object System.Collections.Generic.List[double]

  for ($index = 0; $index -lt $Iterations; $index++) {
    Invoke-Element -Element (Find-Id -ProcessId $process.Id -AutomationId 'Tormie.Notes.New')
    Start-Sleep -Milliseconds 400

    $editor = Find-Id -ProcessId $process.Id -AutomationId 'Tormie.Notes.Editor'
    Set-Value -Element $editor -Text ("离线落盘测量 sample {0} {1}" -f ($index + 1), [DateTime]::UtcNow.Ticks)
    Start-Sleep -Milliseconds 250

    $pending = Find-Id -ProcessId $process.Id -AutomationId 'Tormie.Status.PendingCount'
    $saveState = Find-Id -ProcessId $process.Id -AutomationId 'Tormie.Notes.SaveState'
    $before = Read-Name -Element $pending

    $watch = [System.Diagnostics.Stopwatch]::StartNew()
    Invoke-Element -Element (Find-Id -ProcessId $process.Id -AutomationId 'Tormie.Notes.Save')

    $durableAt = $null
    $badgeAt = $null
    $deadline = (Get-Date).AddSeconds(20)
    while ((Get-Date) -lt $deadline) {
      if ($null -eq $durableAt) {
        $now = Read-Name -Element $pending
        if ($null -ne $now -and $now -ne $before) { $durableAt = $watch.Elapsed.TotalMilliseconds }
      }
      if ($null -eq $badgeAt) {
        $state = Read-Name -Element $saveState
        if ($null -ne $state -and $state -like '*Pending sync*') { $badgeAt = $watch.Elapsed.TotalMilliseconds }
      }
      if ($null -ne $durableAt -and $null -ne $badgeAt) { break }
      Start-Sleep -Milliseconds 2
    }
    $watch.Stop()

    if ($null -eq $durableAt) { throw "Sample $index never reported a durable pending original." }
    $durable.Add([Math]::Round($durableAt, 1))
    if ($null -ne $badgeAt) { $badge.Add([Math]::Round($badgeAt, 1)) }
    Write-Output ("sample {0}: durable {1} ms, save state {2} ms" -f ($index + 1), $durable[$durable.Count - 1], $badgeAt)
  }

  $orderedDurable = $durable | Sort-Object
  $orderedBadge = $badge | Sort-Object
  $report = [ordered]@{
    measured_at = (Get-Date).ToUniversalTime().ToString('o')
    shortcut = $Shortcut
    state_root = $StateRoot
    origin = $Origin
    iterations = $Iterations
    durable_samples_ms = $durable.ToArray()
    durable_min_ms = $orderedDurable[0]
    durable_median_ms = (Get-Percentile -Values $orderedDurable -Percentile 50)
    durable_p95_ms = (Get-Percentile -Values $orderedDurable -Percentile 95)
    durable_max_ms = $orderedDurable[$orderedDurable.Count - 1]
    save_state_samples_ms = $badge.ToArray()
    save_state_p95_ms = (Get-Percentile -Values $orderedBadge -Percentile 95)
    acceptance_line_p95_ms = 250
    passed = ((Get-Percentile -Values $orderedDurable -Percentile 95) -le 250)
    note = 'A sample stops when the pending-operation counter changes, which is published right after the durable enqueue and before the delivery attempt. The save-state series additionally waits for the failed delivery attempt, so it is the slower of the two. Reading a UI Automation name adds a few milliseconds of observation latency.'
  }

  $json = $report | ConvertTo-Json -Depth 5
  if ($Output) {
    $directory = Split-Path -Parent $Output
    if ($directory -and -not (Test-Path $directory)) { New-Item -ItemType Directory -Force -Path $directory | Out-Null }
    [System.IO.File]::WriteAllText($Output, $json, (New-Object System.Text.UTF8Encoding($false)))
    Write-Output "wrote $Output"
  } else {
    Write-Output $json
  }
}
finally {
  if (-not $process.HasExited) {
    $null = $process.CloseMainWindow()
    if (-not $process.WaitForExit(10000)) { $process.Kill() }
  }
}
