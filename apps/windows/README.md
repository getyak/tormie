# Tormie for Windows

Native WinUI 3 + C# desktop client for the shared Tormie account service.

- Product intent and acceptance: [docs/windows-desktop/README.md](../../docs/windows-desktop/README.md)
- Architecture and ownership boundaries: [docs/windows-desktop/architecture.md](../../docs/windows-desktop/architecture.md)
- Evaluation fixture launcher: [eval/README.md](eval/README.md)

## Layout

| Path | Owner |
| --- | --- |
| `src/Tormie.Windows.Core` | Session authority, API transport, local SQLite store, drafts, operation journal, sync and the UI-facing `IWorkspaceController`. No XAML. |
| `src/Tormie.Windows.App` | WinUI 3 presentation, Windows adapters (DPAPI credentials, per-user filesystem, window placement, pickers) and the composition root. |
| `src/Tormie.Windows.Tests` | Unit tests for state transitions and durability, plus contract tests against the real service. |
| `src/Tormie.Windows.EvalRunner` | JSON-driven UI Automation driver that runs installed-candidate cases and writes the JSON Lines ledger. |
| `eval/` | Persistent fixture launcher, deterministic providers, gate/release controls and the fixture verification harness. |
| `packaging/` | Per-user installer and the MSIX build/sign script. |

## Pinned toolchain

Verified on the build host on 2026-12-05.

| Component | Version |
| --- | --- |
| Windows | 11 build 26200, x64 |
| .NET SDK | 8.0.428 |
| Windows App SDK | 1.8.260921001 |
| Windows SDK build tools | 10.0.28000.3231 |
| Target framework | `net8.0-windows10.0.19041.0` (minimum 10.0.17763.0) |
| Node (fixture and Web observer) | 24.22.1 |

The .NET SDK is installed per user at `%USERPROFILE%\.dotnet`; every command below assumes:

```powershell
$env:DOTNET_ROOT = Join-Path $env:USERPROFILE '.dotnet'
$env:PATH = "$env:DOTNET_ROOT;$env:PATH"
$env:DOTNET_CLI_TELEMETRY_OPTOUT = '1'
```

## Build, test, run

```powershell
dotnet build apps/windows/src/Tormie.Windows.Core/Tormie.Windows.Core.csproj -c Release
dotnet test  apps/windows/src/Tormie.Windows.Tests/Tormie.Windows.Tests.csproj -c Release

# Unpackaged, self-contained candidate (no framework package or trust required)
dotnet publish apps/windows/src/Tormie.Windows.App/Tormie.Windows.App.csproj -c Release -r win-x64 -p:WindowsPackageType=None -p:WindowsAppSDKSelfContained=true
```

Contract tests run against a fixture data root:

```powershell
$env:TORMIE_EVAL_DATA_DIR = 'C:\Users\49595\tormie-win-eval\fixture-contract'
dotnet test apps/windows/src/Tormie.Windows.Tests/Tormie.Windows.Tests.csproj -c Release
```

## Installation channels

| Channel | Command | Requirements |
| --- | --- | --- |
| Per-user install (used for the installed acceptance run) | `pwsh apps/windows/packaging/Install-TormieWindows.ps1 -Source <publish dir> -Version <x.y.z.w>` | none; registers a Start menu entry, an uninstall entry and an install receipt |
| MSIX | `pwsh apps/windows/packaging/build-msix.ps1 -Version <x.y.z.w> [-Pfx <pfx> -PfxPassword <pw>]` | installing needs a trusted publisher or sideloading/developer mode |

The per-user channel installs the exact published build, keeps every version under
`%LOCALAPPDATA%\Programs\Tormie\versions\<version>`, and writes `install-receipt.json`
with the executable SHA-256.

## Running the installed candidate through UI Automation

```powershell
$env:TORMIE_EVAL_CONTROL = 'http://127.0.0.1:<control-port>'
$env:TORMIE_EVAL_TOKEN   = '<fixture control token>'
dotnet run --project apps/windows/src/Tormie.Windows.EvalRunner -c Release -- --scenario apps/windows/eval/scenarios/w-s016.json --ledger C:\Users\49595\tormie-win-eval\ledger\w-s016.jsonl --app "$env:LOCALAPPDATA\Programs\Tormie\current\Tormie.Windows.App.exe"
```

Evidence, receipts, screenshots and ledgers stay outside the repository under the
private evaluation root. Only synthetic fixtures, hashes and redacted status rows are
committed.
