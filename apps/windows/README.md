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
| `eval/` | Persistent fixture launcher, deterministic providers, gate/release controls, the fixture verification harness and the installed acceptance run. |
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
dotnet publish apps/windows/src/Tormie.Windows.App/Tormie.Windows.App.csproj -c Release -r win-x64 -o <dir>
```

Contract tests run against a fixture data root:

```powershell
$env:TORMIE_EVAL_DATA_DIR = 'C:\Users\49595\tormie-win-eval\fixture-contract'
dotnet test apps/windows/src/Tormie.Windows.Tests/Tormie.Windows.Tests.csproj -c Release
```

## Desktop workspace

Windows follows the Mac workspace's Notes and Chat destinations, quiet paper surfaces and
exact-version references. The WinUI title bar keeps system caption controls and uses the
system Mica material on Windows 11. The navigation rail expands with the window; Notes and
Chat switch to a single pane in a narrow window. Windows theme resources cover light, dark,
and system contrast themes.

Use Ctrl+F to search Notes, Ctrl+K for Quick Capture, Ctrl+N for the current page's new item,
Ctrl+S to save a note, and F5 to sync. Note history, references, export and Trash are in the
note's action menu. Opening a cited version keeps the conversation and its composer in place.
Each conversation keeps its own unsent text and references when switching threads during the
same workspace session.

When the workspace supports Places, the navigation rail opens a map and grouped notes. Search
saved names and aliases there, or set the map to follow the system, light, or dark. A note's
**Manage places** action edits its capture and mention independently. Typing searches the workspace
and Tormie's place catalog. **Search public map sources** sends the typed place name for discovery.
The map uses the Evergreen WebView2 runtime, a bundled MapLibre renderer, and OpenFreeMap tiles.
The place list stays usable when the runtime or tiles are unavailable. The installer and MSIX
scripts use Node.js, npm and `tar` to package the renderer from the root lockfile. For direct
development builds with the map, run `npm ci` from the repository root first.

The **Check Windows desktop** workflow runs core tests, publishes the x64 WinUI candidate and
builds the UI Automation runner on Windows. Installed interactive acceptance, Narrator,
Snap, mixed DPI and MSIX publisher trust require their own target-host evidence.

## Public preview releases

The [Windows download page](https://tormie.com/download/#windows) offers an unsigned per-user setup for
Windows 11 x64. The package includes the .NET and Windows App SDK runtimes. A new installation uses
`https://api.tormie.com` and supports email sign-in.

The Windows workflow builds the application and installer, checks silent install and removal, and
builds the UI Automation runner. It also tests and builds the download page. A tag such as
`windows-v0.1.0` on a reviewed commit already reachable from `main` publishes the setup and
SHA-256 file to a GitHub prerelease. The job downloads and verifies both assets before it advances
the `windows-downloads` manifest. That manifest selects the version served by
`/download/windows` and `/download/windows/checksum`, so later tags update the website links without a
new Cloudflare deployment.

The hosted installer smoke checks the installed executable, runtime and Start menu registration.
Interactive Windows acceptance, Authenticode signing and MSIX publisher trust are separate release evidence.

## Composition and private state

`Composition/WindowsComposition.cs` binds the presentation layer to the real controller: the
shared-service transport, the transactional SQLite store, the per-account private filesystem and
`Infrastructure/DpapiCredentialVault.cs`, which seals every secret with Windows DPAPI at
CurrentUser scope through the platform `DataProtectionProvider`. The opaque session token is
never written to disk in the clear.

Private state lives under `%LOCALAPPDATA%\Tormie`. `TORMIE_WINDOWS_STATE_ROOT` relocates it so an
evaluation run can start from a clean profile; the credentials stay DPAPI-sealed at CurrentUser
scope in either location.

## Development installation channels

| Channel | Command | Requirements |
| --- | --- | --- |
| Per-user install (used for the installed acceptance run) | `powershell apps/windows/packaging/Install-TormieWindows.ps1 -Source <publish dir> -Version <x.y.z.w>` | none; registers a Start menu entry, an uninstall entry and an install receipt |
| Per-user install of a payload already in place | `powershell apps/windows/packaging/Install-TormieWindows.ps1 -PayloadPath <dir> -Version <x.y.z.w>` | the payload is already under the install root, for example published straight into `versions/<version>` |
| MSIX | `powershell apps/windows/packaging/build-msix.ps1 -Version <x.y.z.w> [-Pfx <pfx> -PfxPassword <pw>]` | installing needs a trusted publisher or sideloading/developer mode |

The per-user channel keeps every version under `%LOCALAPPDATA%\Programs\Tormie\versions\<version>`,
points `current` at the installed version with a directory junction so a version switch is atomic
and never duplicates the payload, and writes `install-receipt.json` with the executable SHA-256.

### MSIX installation on the evaluation host

The MSIX package builds and signs, but this host cannot install it: the account is a
non-elevated UAC-filtered token, developer mode is off, and `HKLM` and the machine certificate
store are not writable. Installing a signed package then fails with `0x800B0109` (untrusted root),
registering the manifest fails with `0x80073CFF` (no developer licence) and `-AllowUnsigned` fails
with `0x80073D2C`. The package is therefore delivered as a build and sign artifact, and the
installed acceptance run uses the per-user channel. Installing the MSIX needs an elevated session
with developer mode or a publisher certificate trusted on the machine.

## Installed acceptance run (W-S016)

`eval/acceptance/run-acceptance.mjs` drives the whole journey: it starts the real account service
through the fixture, publishes and installs the candidate, launches it from the installed Start
menu entry, runs the scenario phases with UI Automation and reads the result back from an
independent Web session.

```powershell
node apps/windows/eval/acceptance/run-acceptance.mjs --run-root C:\Users\49595\tormie-win-eval\runs\<id>
```

| Argument | Meaning |
| --- | --- |
| `--run-root` | private root for the fixture data, the app state, receipts, screenshots and the ledger |
| `--notes` | synthetic filler note count (default 120) |
| `--phases` | comma-separated phases to run (default: every phase, see the table below) |
| `--skip-publish`, `--skip-install`, `--skip-web` | reuse an existing payload, installation or skip the Web read-back |
| `--require-clean` | refuse to run when the working tree has uncommitted changes, so the installed artifact comes from the recorded commit |

The phases are declared in `eval/acceptance/scenarios.mjs`, `scenarios-surfaces.mjs`,
`scenarios-upgrade.mjs`, `scenarios-conflicts.mjs` and `scenarios-paging.mjs`. Each phase is one launch of the installed
candidate, and each writes ledger rows for the cases it exercises:

| Phase | What it does | Cases |
| --- | --- | --- |
| 1 | installed first launch, sign in, then capture a note while the service is unreachable | W-S016 |
| 2 | a fresh launch that still shows the offline original, then the service returns and it syncs | W-S016 |
| 3 | cite an older version's exact original text, send it to Chat and read the reply back | W-S016 |
| 4 | the service commits a create and the client never sees the acknowledgement; the replay resolves once | W-S007 |
| 5a/5b | the client is killed with a pending original, then recovers and delivers it exactly once | W-S005 |
| 6 | a second account on its own clean profile never sees the first account's originals | W-S001 |
| 7 | a run is cancelled while the model is still answering; the late reply is discarded | W-S012 |
| 8a/8b | the client is killed mid-run, and the finished reply is readable on the next launch | W-S011 |
| 9 | Settings shows the real account, devices, capabilities and outbox, and a manual sync drains it | W-P049, W-P004, W-P054 |
| 10 | a Spaces board takes a manual entry and records a status change with its revision | W-P047 |
| 11 | the floating capture window saves an original while the workspace stays open | W-P006, W-N007, W-N008 |
| 12 | delete to Trash, undo from the offer, then delete again for good | W-P018 |
| 13 | another device revokes this session mid-run: the late reply never arrives and the workspace retires | W-S010, W-N031 |
| 14a/14b | two interruptions in one session converge with each original present once | W-S019 |
| 15 | ten captures converge in the background without a manual refresh | W-P016 |
| 16a/16b | a run keeps going after its window is closed and is recovered on the next launch | W-S011 |
| 17a/17b | an in-place upgrade keeps the account and its pending work | W-N036, W-S024 |
| 18 | another client commits a newer version: both authors' text survives and the author decides what is published | W-P008 |
| 19 | an appended page keeps the open note and its text, the mounted pages survive a return, and clearing a search restores the loaded feed | W-P022 |
| 20 | a continuation that was in flight when the scope changed stays retired instead of appending | W-P022 |

The Web read-back then proves from an independent browser session that the offline original, the
deterministic reply and the cited source at its exact version are readable, and that another
account cannot read the first account's record.

Expected values come from the fixture manifest and `eval/fixture-content.mjs`, so a scenario never
hard-codes a hash or an identifier the fixture derives from its seed.

## Driving a single scenario

```powershell
$env:TORMIE_EVAL_CONTROL = 'http://127.0.0.1:<control-port>'
$env:TORMIE_EVAL_TOKEN   = '<fixture control token>'
dotnet apps/windows/src/Tormie.Windows.EvalRunner/bin/Release/net8.0-windows/Tormie.Windows.EvalRunner.dll --scenario <file.json> --ledger <file.jsonl>
```

A step may address a list row with `index` or `last`, read every match with `readAll`, count
matches with `count`, put the window into a visual state with `window`, and ask the application to
quit the way a user does with `quit`.

## Measurements

```powershell
# launch to first window, from the installed Start menu entry; p95 acceptance line 2000 ms
powershell apps/windows/eval/measure-cold-start.ps1 -Shortcut "$env:APPDATA\Microsoft\Windows\Start Menu\Programs\Tormie.lnk" -Iterations 20 -Output <json>

# offline save to durable local commit; p95 acceptance line 250 ms
powershell apps/windows/eval/measure-offline-save.ps1 -Shortcut "$env:APPDATA\Microsoft\Windows\Start Menu\Programs\Tormie.lnk" `
  -Origin <fixture origin> -Email <account> -Password <password> -StateRoot <clean profile> `
  -ControlOrigin <control origin> -ControlToken <token> -Iterations 20 -Output <json>
```

Both scripts stop the stopwatch on an observation, so a passing sample is an upper bound that
includes a few milliseconds of UI Automation latency.

The cold start sample records two moments: the first window, and the first moment that window
offers a usable surface — the sign-in form or the main navigation. The acceptance line is applied
to the usable surface, because W-N042 asks for startup that reaches a usable UI.

The offline save sample stops when the pending-operation counter changes, which the controller
publishes right after the durable enqueue and before the delivery attempt; the save-state badge is
recorded as a second, slower series.

## Evidence

Evidence, receipts, screenshots and ledgers stay outside the repository under the private
evaluation root. Only synthetic fixtures, hashes and redacted status rows are committed.
