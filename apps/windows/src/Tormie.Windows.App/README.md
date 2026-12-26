# Tormie Windows desktop client (WinUI 3)

Native Windows presentation layer for Tormie. The views and view models talk to
`Tormie.Windows.Core.Contracts.IWorkspaceController` only; transport and storage stay in the core.

## Layout

| Path | Purpose |
| --- | --- |
| `Tormie.Windows.App.csproj` | WinUI 3 project (unpackaged, self-contained Windows App SDK, win-x64) |
| `Directory.Build.targets` | Stages the self-contained Windows App SDK payload in a short temporary path (deep workspaces otherwise exceed MAX_PATH) |
| `app.manifest` | DPI awareness and execution level for the unpackaged app |
| `App.xaml` / `App.xaml.cs` | Theme resources (paper/ink/sage tokens from `design/tokens.css`) and the startup flow |
| `Composition/AppServices.cs` | Composition root. `AppServices.RealControllerFactory` defaults to the real controller and stays assignable |
| `Composition/WindowsComposition.cs` | Binds the real controller: transport, local store, private filesystem, DPAPI vault, state root |
| `Dev/FakeWorkspaceController.cs` | Development-only in-memory controller, used only when `TORMIE_UI_FAKE=1` |
| `Infrastructure/` | Observable base, async command, window sizing, local settings, startup log, DPAPI credential vault |
| `ViewModels/` | Sign-in, main, notes, chat, spaces, settings and quick capture view models |
| `Views/` | Sign-in, main, notes, chat, spaces, settings and quick capture windows/pages |

## Running

The app runs unpackaged and starts on the real composition in
`Composition/WindowsComposition.cs`: the shared-service transport, the transactional local
store, the private per-account filesystem and DPAPI credential custody. For development the
in-memory controller can be used instead:

```powershell
$env:TORMIE_UI_FAKE = '1'
apps/windows/src/Tormie.Windows.App/bin/Release/net8.0-windows10.0.19041.0/win-x64/Tormie.Windows.App.exe
```

`TORMIE_UI_FAKE_UNREACHABLE=1` makes the fake service refuse every sign-in so the recoverable
"cannot reach service" state can be exercised.

## AutomationId inventory

Ids are stable and never depend on localized text. Value TextBlocks deliberately carry no
`AutomationProperties.Name` so UI Automation and Narrator read the value itself.

### Sign in (`Tormie.SignIn.*`)
`Origin`, `Email`, `Password`, `Submit`, `CreateAccount`, `Retry`, `Error`, `Status`, `Busy`

### Shell (`Tormie.*`)
`Nav`, `Nav.Notes`, `Nav.Chat`, `Nav.Spaces`, `Nav.Settings`,
`Status.Account`, `Status.Origin`, `Status.Connection`, `Status.PendingCount`, `Status.LastSync`, `Status.Sync`

### Notes (`Tormie.Notes.*`)
`Search`, `SortToggle`, `SortText`, `List`, `Item`, `LoadMore`, `Total`, `ListStatus`, `New`, `QuickCapture`,
`Back`, `DetailTitle`, `SaveStateBadge`, `SaveState`, `Status`, `Save`, `History`, `Export`, `ReferenceInChat`, `Delete`,
`Undo`, `UndoButton`, `Editor`, `Tags`, `AttachAdd`, `Attachments`, `AttachmentExport`, `AttachmentRemove`,
`HistoryList`, `HistoryVersion`, `HistoryOpen`, `HistoryRestore`, `HistoryLoadMore`,
`Snapshot`, `SnapshotTitle`, `SnapshotText`, `SnapshotClose`, `Related`

### Chat (`Tormie.Chat.*`)
`NewConversation`, `Conversations`, `Back`, `Title`, `Messages`, `MessageRole`, `MessageText`, `MessageSources`,
`SourceLabel`, `OpenSource`, `RunState`, `RunCancel`, `ReferenceChips`, `ReferenceChip`, `ReferenceChipText`,
`ReferenceRemove`, `ReferenceHint`, `Composer`, `Send`, `SendOnly`, `Status`

### Spaces (`Tormie.Spaces.*`)
`Panels`, `PanelTitle`, `Items`, `Status`, `SaveStatus`, `NewTitle`, `NewText`, `AddItem`

### Settings (`Tormie.Settings.*`)
`Email`, `UserId`, `Origin`, `Capabilities`, `Devices`, `DeviceRevoke`, `SignOutOtherDevices`,
`Outbox`, `OutboxSummary`, `OutboxRetry`, `OutboxDiscard`, `SyncNow`, `SignOut`, `Status`

### Quick capture (`Tormie.QuickCapture.*`)
`Title`, `Editor`, `Attach`, `Attachments`, `Remove`, `VoiceReason`, `Save`, `Cancel`, `Status`

## Keyboard

`Ctrl+N` new note, `Ctrl+S` save, `Ctrl+K` quick capture, `Ctrl+F` focus search, `F5` sync, `Esc` dismiss.
