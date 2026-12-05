# Tormie Windows desktop architecture

Proposed implementation direction for December 5, 2026. Reviewed against Tormie source `f78441bfacfa03aa1679c98ac79fbf2dac596499`. Reconfirm the implementation base, API capabilities and installed reference builds before execution.

## Authority and compatibility

Tormie's account service owns canonical user identity, originals, versions, media, delivery receipts, sync, messages, runs, grants, and private Spaces. Windows owns native presentation, OS integration, credential custody, drafts and delivery obligations. Model calls, ASR, provider credentials and tool authority stay with the existing service or an explicitly configured executor. Users can see the same canonical account state from other supported clients.

The current macOS client combines an AppKit host and selected native surfaces with shared desktop Web views. Measure the installed Mac's ordinary entry points when using it as a comparison. The existing Windows x64 Rust CLI build is a separate product entry with scoped authority. The source baseline contains no Windows GUI. Confirm each API extension through `/config`, its owning implementation and the active API. Keep older capabilities absent when unadvertised. A needed API change should be additive and small enough to review with current Web, Mac and iOS consumers.

- [Product](../product.md) · [Product decisions](../decisions.md) · [Design](../../DESIGN.md)
- [Shared-service ADR](../adr/0001-shared-service-and-client-boundaries.md) · [Current API](../api-v1.md) · [Web and macOS ownership](../shared-desktop-2026-11-14.md)
- [Workspace boundaries and performance](../superpowers/plans/2026-12-02-workspace-boundaries-and-performance.md) · [Existing product Eval](../superpowers/plans/2026-11-30-product-eval.md)

## Native Windows design

Start with WinUI 3 and C# on stable supported .NET and Windows App SDK versions. Initial target is a supported Windows 11 x64 system. Pin the actual SDK, target and minimum OS, .NET and package versions after proving clean restore, build, start and package on the host. Record the OS build and actual runtime architecture. ARM64 native and x64 emulation are separate runs. [WinUI 3](https://learn.microsoft.com/en-us/windows/apps/winui) · [Windows App SDK release channels](https://learn.microsoft.com/en-us/windows/apps/windows-app-sdk/release-channels)

Prove the stack early with a system window and an accessible native editor, real Pinyin composition and undo, Explorer or picker attachment, local draft persistence, and one text note saved through the real service. Collect Snap and UI Automation evidence. If a specific framework blocker threatens core access or durability, record the repro and test one viable native fallback, such as WPF plus Windows App SDK. The same acceptance cases apply after switching. Keep one shipping UI framework.

Use native controls for navigation, Notes, editors, Chat, Settings, approval, quick capture and window management. Preserve Tormie's paper/ink/sage reading hierarchy and source/interpretation distinction. Use Windows system typography, theme resources, window commands, OS file and media UI, opening focus and input conventions. Build responsive column breakpoints and independent scrolling around actual user tasks. Pane changes, window resizing and activation preserve active drafts and reading anchors. Render readable original line breaks and explicit source versions. Start with a dependable native editor and rich read rendering. Improve inline formatting only after selection, undo, Chinese IME, spellcheck, accessibility and original-format round trips hold. Keep system materials in chrome, with quiet readable content surfaces. Any isolated WebView2 rendering exception requires an enumerated surface, a demonstrated native gap, bounded privileges, and a follow-up decision. Keep account transport, credentials, file access, edits and action execution outside that rendering surface. [Windowing](https://learn.microsoft.com/en-us/windows/apps/develop/ui/windowing-overview) · [Title bar design](https://learn.microsoft.com/en-us/windows/apps/design/basics/titlebar-design) · [WebView2 security](https://learn.microsoft.com/en-us/microsoft-edge/webview2/concepts/security)

## Source boundaries

Place new Windows code under `apps/windows/`. Treat these as proposed ownership boundaries and split projects when dependency direction warrants it.

| Owner | Responsibilities |
| --- | --- |
| Native app | XAML views, view state, interactions and commands. Dispatch explicit user intents. Report local, remote and recoverable failures at the relevant surface. Stable UI Automation IDs are independent of translated labels. |
| Client core | Session generation, sync reducer, local drafts, durable operation journal, outbox and delivery state. Keep state transitions testable independently of XAML. |
| API transport | Typed v1 request/response contracts, config discovery, session-bound HTTP, owner context, asset streams, cursors, error codes and cancellation. Keep raw payloads and protected credentials out of diagnostics. |
| Windows adapters | Credential protection, per-user filesystem, activation, window placement, theme, OS picking, media and share/export. Release handles at the end of the owning operation. |
| Tests and packaging | Pure state tests, real-service contract tests, installed product UI Automation, reproducible builds, clean install/update and operating system measurements. |

Share established protocol semantics, fixtures, product language, templates and visual assets where appropriate. Extract reusable logic when actual consumers or a fielded divergence warrant it. Add no new standalone service or general desktop bridge as a prerequisite for Windows.

## Identity, persistence and lifecycle

1. Use the native email sign-in (`client: "native"`), session discovery and sign-out flow first. Bind only after obtaining a verified canonical UUID. Store opaque credentials in current-user OS-protected storage, such as DPAPI `CurrentUser`, with private app data ACLs. Keys, cache, drafts, outbox and original bytes are partitioned by normalized service origin plus verified UUID. Guard every pending response, including assets, with the matching workspace generation. Confirmed expiry/revoke or account switch immediately hides the previous workspace and retires its delivery. A transient outage may open the verified unexpired local account under the native restoration contract. [Authentication](../api-v1.md#configuration-and-authentication) · [DPAPI ProtectedData](https://learn.microsoft.com/en-us/dotnet/api/system.security.cryptography.protecteddata?view=windowsdesktop-10.0)
2. For OAuth, use the system browser, an allowlisted callback and the existing short-lived, one-use exchange. The current allowlist has `tormie://auth-callback`. Verify callback ownership, flow correlation, intended origin and account, cancellation and duplicate activation. Add new return URIs through a reviewed compatible server change if required. Prefer one app instance per Windows user with deliberate multiple windows, redirected activations and one delivery owner. Bind each draft to its window/document and prevent two active writers from silently overwriting it. [Tormie OAuth](../../server/oauth.mjs) · [Windows App SDK instancing](https://learn.microsoft.com/en-us/windows/apps/develop/launch/multi-instance-apps)
3. Persist original bytes and a durable local operation before showing local save. Use transactional local metadata, such as SQLite. When files are separate, stage them privately, verify size/hash and use a crash-recoverable promotion so a visible pending item always has its bytes. Preserve obligations across migration, cache eviction, exit, upgrade and account switching. Show local save, pending delivery, acknowledged account save and independent AI/ASR state.
4. Persist the exact intent, payload, dependencies, expected version and stable key before the first applicable request. Reuse the same key and payload after an ambiguous outcome. Resolve divergence against the current account version, keeping the unsent original recoverable and using a new operation only after explicit resolution. Respect service-specific receipts and upload deduplication. Keep authorization, retryable transport, rate limit, conflict and terminal input errors distinct.
5. Consume the account's committed cursor and apply corresponding events in a local transaction. Advance only after durable apply. Retire old generations without applying late writes to a new workspace. Reconnect from the last committed cursor. Preserve per-record sequence barriers and account changes while refreshing visible state. A conditional Notes revision applies only to its original query, filters, order and applicable loaded pages. Offline search describes the cached scope. [Sync and delivery contract](../api-v1.md#transport-and-errors)

## Reading, Chat and Agent execution

- Keep Notes search and the primary Chat independent. A distinct Windows Notes research session is a proposed continuation of the existing scoped research behavior, with the iPhone research session and current desktop Notes pane as references. Preserve Notes' filters, order, draft, scroll anchor and result set when opening research, sources or shares. Pin the saved source version and coordinate, including non-ASCII text. Selecting a source creates a visible unsent reference. Reopening the same saved version reuses the existing context.
- Bind compose, recipient, history, live snapshots, receipts and response to the correct conversation/run/attempt. Preserve message-only mode, retries, tool decisions, scoped activity and stable citations across in-flight send, cancellation and restart. Imported text and files remain original input. Explicit user selection, review and grants supply authority. Use the existing review and publication path for actual tool actions.
- Surface configured account Agents, Tasks, review requests, private Spaces and settings through existing capability and ownership checks. A Windows-local executor requires separate enrollment, opt-in scope, execution isolation, cancellation and provenance acceptance. The existing account flows can operate without a Windows-local executor.
- Choose the supported OS capture/player path for audio. Record after a deliberate user action and release the mic on cancel, denial or exit. Restore pending originals before attempting ASR. Keep transcripts, original files and processing status visibly distinct. [Windows microphone privacy controls](https://learn.microsoft.com/en-us/windows/client-management/manage-desktop-app-privacy-access)

## Packaging

Prefer packaged MSIX for a local x64 candidate. Choose framework-dependent or self-contained deployment based on the clean-machine result and servicing responsibilities. Specify a test publisher identity and ordered package versions, and exercise upgrade with pending local data. Use development trust only on the designated disposable machine/profile as its policy allows. An unpackaged binary can supply native UI and contract evidence. Package acceptance requires installing the exact candidate via the claimed channel. Production signature, trusted clean-machine install, update and rollback follow their own evidence gates. [Deployment overview](https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/deploy-overview) · [MSIX signing](https://learn.microsoft.com/en-us/windows/msix/package/signing-package-overview)

## Review focus

1. Can a late response, callback, asset or notification surface cross account or origin after a switch?
2. Can process termination around a local commit, migration or lost acknowledgement lose an original or create a second canonical outcome?
3. Does native composition and undo preserve the user's exact draft through live sync, resize, pane switches and restart?
4. Can a note reference, a send and an Agent approval race into the wrong version, recipient or conversation?
5. Does the installed build preserve active recording/draft/delivery state appropriately on close, suspend and upgrade, with one writer for each durable operation?
