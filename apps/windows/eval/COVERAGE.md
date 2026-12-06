# Evaluation coverage

This file records what the Windows candidate actually covers today. The case titles are read
from the three evaluation matrices, so a case keeps the title the matrix gives it.

Statuses:

- **automated** - the installed candidate is driven end to end and the result is asserted.
- **partial** - some variants are driven and asserted; the rest are named in the reason.
- **not run** - the case is reachable in principle but no run exercises it yet.
- **not implemented** - this slice has no surface for the case.
- **blocked** - this host cannot produce the evidence: another platform, a real input device,
  an interactive assistive technology, or an install channel that needs elevation.

Totals: 22 automated, 23 partial, 50 not run, 31 not implemented, 5 blocked.

Measured on this host: cold start to a usable surface p95 534 ms on a clean profile and 674 ms
on a signed-in profile against a 2000 ms line, and an offline save to durable storage p95 37.7 ms
against a 250 ms line. Evidence, screenshots and ledgers stay in the private run root, not in Git.

## Product behaviour (56)

| Case | Title | Status | Evidence or reason |
| --- | --- | --- | --- |
| W-P001 | Sign in and restore the verified workspace | automated | Phases 1 and 2 sign in on a clean profile and restore the workspace after a restart. |
| W-P002 | Fence account and origin changes | partial | Phase 6 proves a second account sees nothing; an origin change on the same profile is not driven. |
| W-P003 | Browser sign-in and identity linking | not implemented | This slice has no browser sign-in or identity linking surface. |
| W-P004 | Device listing, revocation and sign-out | partial | Phase 9 lists the signed-in devices; revocation and sign-out from the Settings surface are not driven. |
| W-P005 | Start, save and reopen an exact text Note | automated | Phases 1 and 2 save and reopen the exact text; byte exactness is covered by the service contract tests. |
| W-P006 | Draft and quick capture survive window changes | partial | Phase 11 saves from the floating capture window; draft survival across window changes is not asserted. |
| W-P007 | Offline edit, share, relaunch and reconcile the same Note | partial | An offline edit survives a relaunch and reconciles; sharing is not implemented. |
| W-P008 | Edit conflicts preserve both authors' work | failing | Phase 18 drives a competing edit. The last run shows the synced version replacing the author's unsent text and no update being queued, so the author is never asked to decide; the defect is open. |
| W-P009 | History, related Notes and text-only restoration | partial | Phase 3 lists versions and opens the older original; restore and related Notes are not driven. |
| W-P010 | Photo originals stay exact through selection, removal and sync | not run | Attachment selection, removal and sync are not driven. |
| W-P011 | Local audio capture and playback survive connectivity loss | not implemented | Voice capture is not started from this slice. |
| W-P012 | Voice job consent, source selection and review guards | not implemented | There is no voice job consent or review surface. |
| W-P013 | Files, video, range playback and degraded formats | not run | File, video and degraded formats are not driven. |
| W-P014 | Recover success after acknowledgments are lost | automated | Phase 4 drops the acknowledgement and the replay resolves to one original. |
| W-P015 | Local database and file failures never claim a save | not run | Local database and file failures are not injected. |
| W-P016 | Ten cross-client captures converge without manual refresh | not run | Ten cross-client captures are not driven. |
| W-P017 | Sync checkpoints advance only after app state commits | not run | Sync checkpoint ordering is not asserted against a second client. |
| W-P018 | Trash and Undo respect the exact deletion cycle | automated | Phase 12 restores from the undo offer and then deletes for good; the Web read-back confirms the deletion. |
| W-P019 | Optional brief feedback follows original commit | not implemented | There is no feedback surface. |
| W-P020 | Search is one Windows keyboard route | partial | Search is used through the keyboard route in several phases; the single-route claim is not asserted on its own. |
| W-P021 | Filters intersect before paging and preserve Note actions | not run | Filter intersection before paging is not driven. |
| W-P022 | Continuous reading survives refresh, stale pages and failure | partial | Phases 19 and 20 drive an appended page that keeps the open note, mounted pages that survive a return, the loaded feed restored after a search is cleared, and a late page that must stay retired. A failed page's retry and the 5,025-note scale are not driven. |
| W-P023 | Fuzzy spelling variants return the same authorized matches | not run | Fuzzy spelling variants are not driven. |
| W-P024 | Share Studio works with the network disconnected | not implemented | There is no Share Studio. |
| W-P025 | Full Note reading stays composed at every width | not run | Reading composition is not driven at several widths. |
| W-P026 | Main, side chats, Note discussions and Agent drafts stay independent | partial | Phases 7 and 8 keep separate conversations independent; side chats and Agent drafts are not implemented. |
| W-P027 | Chat saves first and publishes one ordered final reply | automated | Phase 3 sends once and reads one ordered final reply. |
| W-P028 | Message-only mode keeps private context out across recovery | partial | A message-only send exists; its recovery is not driven. |
| W-P029 | Cancellation, retry and ambiguous completion retain intent | partial | Phase 7 covers cancellation; retry and ambiguous completion are not driven. |
| W-P030 | Referencing an exact saved version is a draft action | automated | Phase 3 stages an exact version as a draft reference and sends it. |
| W-P031 | Notes Ask AI uses the frozen search and a distinct conversation | not implemented | There is no Notes Ask AI surface. |
| W-P032 | Card insight is pinned to the actual selected layers | not implemented | There is no card insight surface. |
| W-P033 | Concurrent card replies remain attached to their own sources | not implemented | There are no card replies. |
| W-P034 | Treat untrusted original text, images and transcripts as evidence | not run | Untrusted content handling is not driven. |
| W-P035 | Research covers authorized matches beyond loaded Notes | not implemented | There is no research surface. |
| W-P036 | Large and partial research reports honest coverage | not implemented | There is no research report. |
| W-P037 | Calendar questions freeze the intended last month | not implemented | There is no calendar question surface. |
| W-P038 | Empty private research and public results stay distinct | not implemented | There is no research surface. |
| W-P039 | Citations identify the exact evidence after navigation | partial | Phase 3 reads the cited source at its exact version; opening a source from Chat is not driven. |
| W-P040 | Note creation and edit require exact owner review | not implemented | There is no owner review surface. |
| W-P041 | Reviewed external requests return the same visible outcome | not implemented | There is no external request review. |
| W-P042 | Agent startup and capability modes retain reviewed authority | not implemented | There is no Agent surface. |
| W-P043 | Agent workspace edits, archives and restore are versioned | not implemented | There is no Agent workspace. |
| W-P044 | Connections and external tool review are exact and durable | not implemented | There is no connection review. |
| W-P045 | Remote and local Agent availability describes the actual host | not implemented | There is no Agent availability surface. |
| W-P046 | Library entries retain the original and support correction | not run | Library correction is not driven. |
| W-P047 | Spaces manual entry saves the original and status history | automated | Phase 10 adds a manual Space entry and stores a status change with its revision. |
| W-P048 | Automatic Spaces organization requires separate consent | not run | Automatic organization consent is not driven. |
| W-P049 | Settings and privacy expose their actual scope | automated | Phase 9 reads the account, origin, capabilities, devices and outbox the workspace actually has. |
| W-P050 | Unsupported and older service capability states remain honest | partial | Capability gating is honest in Spaces and in the capture window; an older service is not driven. |
| W-P051 | Temporary Connect Apps suggestions remain an editable proposal | not implemented | There is no Connect Apps suggestion surface. |
| W-P052 | Chat media remains staged until the person sends | not implemented | Chat media staging is not implemented. |
| W-P053 | First-use guidance respects a deliberate save or skip | not implemented | There is no first-use guidance. |
| W-P054 | Cached Notes search and manual sync report their actual scope | partial | Phase 9 drives a manual sync and reads the queue; the cached search scope is not asserted. |
| W-P055 | Product Feedback sends only the reviewed report | not implemented | There is no product feedback surface. |
| W-P056 | Agent tasks and follow-ups retain explicit scope | not implemented | There are no Agent tasks. |

## Windows native experience (50)

| Case | Title | Status | Evidence or reason |
| --- | --- | --- | --- |
| W-N001 | Installed app owns native core surfaces | partial | The workspace, sign-in, capture, Settings and Spaces windows are driven; not every core surface is audited. |
| W-N002 | Native title bar, Snap and system menu | not run | Snap and the system menu are not driven. |
| W-N003 | Restore onto an available monitor | not run | Restoring onto another monitor is not driven. |
| W-N004 | Per-monitor DPI and popup placement | not run | This host has one monitor, so per-monitor DPI is not driven. |
| W-N005 | Responsive desktop workspace | not run | Responsive layout is not driven across widths. |
| W-N006 | Taskbar, Alt+Tab and multi-instance activation | not run | Taskbar, Alt+Tab and multi-instance activation are not driven. |
| W-N007 | Source and floating windows preserve identity | automated | Phase 11 records the process windows with and without the floating capture window. |
| W-N008 | App-scoped Quick capture works immediately | automated | Phase 11 opens the capture window and saves from it immediately. |
| W-N009 | Global hotkey is optional and reversible | not implemented | There is no global hotkey. |
| W-N010 | Keyboard-only daily workflow | partial | Keyboard accelerators exist and search is keyboard driven; a full keyboard-only workflow is not driven. |
| W-N011 | Native context actions bind the focused source | not run | Native context actions are not driven. |
| W-N012 | Standard editing and clipboard semantics | not run | Clipboard semantics are not driven. |
| W-N013 | Chinese Pinyin composition never submits | blocked | Real Pinyin composition cannot be driven through UI Automation on this host. |
| W-N014 | Advanced text input stays coherent | not run | Advanced text input is not driven. |
| W-N015 | Editing remains stable during sync and reflow | not run | Editing during sync and reflow is not driven. |
| W-N016 | Pointer, touchpad, touch and pen | not run | Touch and pen input are not driven. |
| W-N017 | Native UIA semantics and patterns | partial | Automation ids and patterns are used throughout; a full semantics audit is not run. |
| W-N018 | Narrator can complete primary tasks | blocked | Narrator needs an interactive session. |
| W-N019 | Contrast themes use real system colors | not run | Contrast themes are not driven. |
| W-N020 | Light, dark and system theme remain coherent | not run | Theme variants are not driven. |
| W-N021 | Text scaling preserves reachability and hierarchy | not run | Text scaling is not driven. |
| W-N022 | Reduced motion follows Windows preference | not run | Reduced motion is not driven. |
| W-N023 | Product identity survives native rendering | not run | Native rendering identity is not audited. |
| W-N024 | Native file pickers and cancellation | not run | The native file picker is not driven. |
| W-N025 | Explorer drag/drop and clipboard stage explicitly | not run | Explorer drag and drop is not driven. |
| W-N026 | System Save and safe export | not run | Export is not driven. |
| W-N027 | Microphone starts only from authorized interaction | partial | The capture window states that voice capture is not started; a real microphone is not driven. |
| W-N028 | Voice capture commits playable original audio | not implemented | Voice capture is not implemented in this slice. |
| W-N029 | Input device loss and audio playback are safe | not implemented | Audio playback is not implemented in this slice. |
| W-N030 | Lock, sleep, wake and session retirement | not run | Lock, sleep and wake are not driven. |
| W-N031 | Sign-out closes native surfaces and protects local authority | partial | Phase 13 retires the workspace to sign-in when the session is revoked; explicit sign-out from Settings is not driven. |
| W-N032 | Browser activation returns to the intended sign-in | not implemented | There is no browser activation flow. |
| W-N033 | Notifications and registration remain deliberate | not implemented | There are no notifications. |
| W-N034 | Candidate build and package provenance | automated | The install receipt, the executable hash and the provenance ledger row are recorded for every run. |
| W-N035 | Clean install and first launch | automated | Every phase starts from a clean state root on the installed entry. |
| W-N036 | In-place upgrade preserves account and pending work | not run | An in-place upgrade is not driven. |
| W-N037 | Failed update leaves one coherent installation | not run | A failed update is not driven. |
| W-N038 | Uninstall respects data and shell registration | not run | Uninstall is not driven. |
| W-N039 | Publisher-trust and channel claims are verified separately | blocked | The signed MSIX cannot be installed on this host, so publisher trust is not verified here. |
| W-N040 | Supported architecture and runtime are demonstrated | automated | The win-x64 candidate is published and run from the installed entry. |
| W-N041 | Local state handles Windows path and system failure semantics | not run | Path and system failure semantics are not driven. |
| W-N042 | Startup reaches a usable UI | automated | Cold start to a usable surface is measured: p95 534 ms on a clean profile and 674 ms on a signed-in profile. |
| W-N043 | Save feedback reflects real local durability | automated | Offline save to durable storage is measured: p95 37.7 ms, with the save-state series at p95 87.8 ms. |
| W-N044 | Large Notes and Chat lists remain responsive | not run | Large lists are not driven for responsiveness. |
| W-N045 | Streamed Chat yields responsive input and scrolling | not run | Streaming responsiveness is not driven. |
| W-N046 | Idle is quiet | not run | Idle behaviour is not driven. |
| W-N047 | Soak reclaims windows, media and sessions | not run | A soak run is not performed. |
| W-N048 | Failure telemetry is actionable and private | not run | Failure telemetry is not audited. |
| W-N049 | Embedded content stays bounded | not run | Embedded content is not driven. |
| W-N050 | Measure “better than macOS” on matched work | blocked | No macOS client is available on this host; only the Windows side of the comparison is measured. |

## Whole system (25)

| Case | Title | Status | Evidence or reason |
| --- | --- | --- | --- |
| W-S001 | One account authority across Windows and Web | automated | Phase 6 and the second Web observer prove one account authority and no cross-account reads. |
| W-S002 | Earlier capability sets and existing data | not run | An earlier capability set is not driven. |
| W-S003 | Existing Web and Mac entry points on the candidate service | partial | The Web entry point is read back independently; the Mac entry point is not available here. |
| W-S004 | Existing iOS adapter and app against the candidate service | blocked | No iOS client can run on this host. |
| W-S005 | Offline originals survive process death before upload | automated | Phases 5a and 5b kill the process with a pending original and deliver it exactly once. |
| W-S006 | Selective upload failure preserves independent work | not run | A selective upload failure is not driven. |
| W-S007 | Ambiguous write receipt and replay | automated | Phase 4 loses the write acknowledgement and the replay resolves once. |
| W-S008 | Crash during local apply and missed sync notifications | not run | A crash during local apply is not driven. |
| W-S009 | Simultaneous edits keep both versions available | not run | Simultaneous edits from two clients are not driven. |
| W-S010 | Revocation and origin change retire delayed results | partial | Phase 13 revokes the device mid-run: the late result never reaches the client and the workspace retires. The origin-change variant is not driven. |
| W-S011 | Run recovery after window close, process kill and service restart | partial | Phases 8a and 8b cover the process kill; window close and service restart are not driven. |
| W-S012 | Clean cancellation wins against late model output | partial | Phase 7 covers cancellation against late output; the completion-first variant is not driven. |
| W-S013 | Concurrent messages preserve causal order | not run | Concurrent messages are not driven. |
| W-S014 | Approval races never repeat an external effect | not implemented | There is no tool approval surface in this slice. |
| W-S015 | Revoked processing and removed originals constrain in-flight work | not run | Revoked processing and removed originals are not driven. |
| W-S016 | First launch through a complete shared workspace journey | automated | Phases 1 to 3 and the independent Web read-back cover the whole journey. |
| W-S017 | Voice and media round-trip with one canonical job | not implemented | Voice capture is not implemented in this slice. |
| W-S018 | Human-reviewed note request reaches Windows and existing clients | not implemented | There is no human-reviewed note request surface. |
| W-S019 | Sustained use converges after repeated interruptions | automated | Phases 14a and 14b interrupt the session twice and converge with each original present once. |
| W-S020 | Deterministic model and provider fault matrix | partial | Held model calls, released late output and dropped acknowledgements are exercised; the full fault matrix is not run. |
| W-S021 | Shared-production smoke with the dedicated QA account | not run | No shared production environment is used. |
| W-S022 | Bounded live model and ASR acceptance | not run | No live model or ASR provider is used. |
| W-S023 | Installed artifact comes from the reviewed commit | automated | The orchestrator hashes the installed executable, compares it with the install receipt and records the commit. |
| W-S024 | Upgrade and interruption preserve recoverable user work | not run | An upgrade over an existing installation is not driven. |
| W-S025 | Clean start, rerun and honest handoff to delivery | automated | Each run starts from a clean state root, and the reruns are recorded with their evidence. |
