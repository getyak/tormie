# Tormie native client

The SwiftUI app connects to the shared `/api/v1` service described in [the API contract](../../docs/api-v1.md). It defaults to the hosted Tormie service at `https://api.tormie.com`. Set `TORMIE_SERVICE_URL` to override the origin for an isolated simulator run. Remote services require HTTPS. Development HTTP is limited to loopback.

The local command below produces an iOS simulator build. The [tag-driven release workflow](../../docs/testflight.md) signs and uploads builds for TestFlight distribution. Provider configuration, AI and transcription availability come from the service. Verify provider behavior and Apple distribution separately from the simulator build.

## Checks and build

Requires macOS, Xcode and an installed iOS 26 or newer simulator SDK:

```sh
./apps/ios/test.sh
./apps/ios/build.sh
```

The tests cover inherited interaction policies, account/cache separation, exact-original retry storage, and real HTTP client requests against a local synthetic-only fixture. A WorkspaceStore regression also drains 4,515 synthetic historical events plus a new last-page record across 123 pages and checks cursor commits, cancellation, account changes, failed storage, event ordering and pending originals. The sync regressions use no artificial polling delay or future clock values. They do not use private records or live provider credentials. The build creates `apps/ios/build/Tormie.app` and does not install or launch it. `TORMIE_SIMULATOR_ARCH=arm64` or `x86_64` selects a supported simulator target. `TORMIE_BUNDLE_IDENTIFIER=com.tormie.qa.example` creates an isolated QA identity. Simulator builds embed bundle-specific Keychain entitlements in the simulator executable and use plain ad hoc signing. The release workflow generates the Xcode project and uses the dedicated distribution profile; signing and TestFlight availability remain distinct from physical-device acceptance.

`bash apps/ios/test-record-trash.sh` runs the focused synthetic loopback Trash contract suite. It covers exact deletion cycles, lost-acknowledgment retries, six-second notification expiry, account switches, selected-tag recovery, delayed sync/readback races, persisted sequence barriers, restore replay after edits and late-page resurrection. Fixture dates and injected notification times are synthetic; no device installation, live account or provider is used.

Optional checks against an already booted simulator or a running service:

```sh
./apps/ios/test-keychain.sh <booted-simulator-UDID>
./apps/ios/test-gateway.sh http://127.0.0.1:4173
```

The Keychain check uses a unique synthetic namespace and removes only its own item. The gateway smoke creates an isolated synthetic account and records; it never reads the owner's workspace. It checks canonical UUIDs, original whitespace, retry idempotency, retained revisions, source snapshots, messages, asset bytes and sync decoding. It does not prove a provider login or real AI output.

## Connected behavior

- Email login/registration and configured Google/Apple browser authentication use the same server-issued account UUID. OAuth returns a short-lived code for native exchange. Native tokens stay in Keychain with device-only, unlocked accessibility; they are excluded from cache files and diagnostics. Passwords are submitted unchanged and never saved. The account settings can add/change an email password on the existing UUID.
- Loaded records, messages, pending text captures and pending sent messages are cached under the service origin plus UUID. Switching accounts cannot upload another account's queue. Atomic disk work runs on a separate actor; failed uploads retain the pending original and idempotency key for retry.
- Records and messages load in pages. Foreground invalidation polling runs every two seconds and applies the service's record/message data in batches. Catch-up drains all advertised pages immediately in bounded units, saving each applied page and its cursor before continuing. It rejects stalled cursors and reports up to date only after the final page commits. Same-page updates and deletions retain their event order. Record invalidation polling stops in the background. Loaded originals remain readable while disconnected. This does not establish a measured cross-device latency guarantee.
- A service advertising `capabilities.record_trash` enables Delete in saved-note actions and Trash in normal navigation. An acknowledged delete earns a six-second Undo notification; Undo and Trash Restore use the exact deletion receipt. Failed requests retain recovery. Uncertain retries keep their operation keys within the workspace lifetime; a proved obsolete operation requires a later deliberate action. Account switches discard old authority. Owner-bound per-record sync sequence barriers are cached with the corresponding record state, so historical or delayed changes cannot undo a newer acknowledged action. Restore replay accepts the same original at a newer saved version. Pending captures and writing/chat drafts are separate. Retention and automatic seven-day cleanup belong to the shared service; an older service does not gain fake local deletion.
- A record selected for conversation is an unsent, versioned reference. Sending retains the exact snapshot and version. Sources reopen that snapshot alongside the current original. Human edits use expected versions and retain server revision history.
- Voice writes an origin-and-account-bound recovery manifest before recording starts. Reopening Voice under the same account lists retained originals for selection, sharing and manual retry; other accounts and services do not enumerate them. Interrupted recordings with retained bytes remain discoverable. Older files from the unbound global audio folder are preserved and are not automatically assigned to any account. Configured transcription retains the service asset and marks the derived text separately. “Save original audio” remains available whether transcription is configured, unavailable or failed. A pending service-save payload keeps its stable record ID, original asset and capture timezone across retries. The manifest is linked only after the service confirms the record and the local workspace cache saves successfully; original bytes are retained afterward. Failed requests or manifest writes preserve the recoverable file. Standalone Record audio/file recovery remains manual. Conversation attachments use the persisted message outbox described below.
- Files, images and video upload through authenticated asset routes. Imported HTML is shown as text. Asset previews use authenticated bytes rather than embedding access tokens in URLs.
- Record and conversation image previews use account/version-scoped memory keys, bounded authenticated streaming (8 MiB), SHA-256 verification when supplied, and ImageIO downsampling to at most 1200 px. The 16 MiB thumbnail cache does not save originals to disk. Full-original preparation for export/playback remains an explicit action. Old quoted versions never borrow current-version images. Legacy ordinary references keep their minimal wire format and bounded local presentation fallback; explicit attachments carry immutable media descriptors, never inline original bytes, in their source snapshots.
- When the service advertises `chat_media`, the conversation composer stages up to four local originals with preview/removal, an expanding text field, full draft editing and owner-bound draft restoration. Send preserves each original in Records, then sends its exact-version attachment source. Uploads, original creation and message submission are checkpointed with frozen request bodies so retries retain stable identities and newer drafts. Transcription is explicit, derived and separate from the typed caption. Photo understanding is off by default and requires the service's `vision` capability plus a choice for that draft; only the current attachments' prepared still viewing copies enter the model request. Ordinary references and historical photos are excluded. See [the composer acceptance record](../../docs/conversation-composer-2026-10-31.md) for synthetic provider/simulator evidence and remaining limits.
- New record saving is independent of optional brief AI feedback. Imported history never starts automatic AI feedback. Conversation bubbles preserve authorship. Actual partial run text appears as an in-progress reply and is replaced by the durable assistant message on completion; unavailable AI does not fabricate a reply.

The connected views use semantic platform typography, lazy record/message stacks, stable IDs and explicit loading/error/pending states. Scroll following stops when the user leaves the conversation bottom. Local simulator runs exercised real configured image responses and explicit speech transcription using synthetic material; they do not establish physical microphone/speaker, native OAuth, hardware keyboard/IME, VoiceOver speech, every Dynamic Type size, network-transition or long-term recovery acceptance. Local caches are not an independently audited encryption or backup system.

## Bounded record read-ahead

Records request thirty items per page and read ahead near the final thirty cached rows. Inactive or tag-filtered views do not start unfiltered read-ahead. Failed pages keep loaded originals readable and offer an inline retry; cancellation and superseded requests cannot advance another paging context. The mainline flat-row list, tag scope, original-media queue and native actions remain in place. See [the PR reconciliation](../../docs/native-reading-pr50-2026-11-07.md) for current verification and the excluded historical viewport experiment.

## Optional historical demo

Launch with `-demo` to open the migrated synthetic interaction prototype. It uses the separate `Tormie-Prototype-Demo` local folder and does not contact the service. Its AI and voice are simulations. The connected workspace never seeds an account with these examples or imports the prototype's stored records.

The historical prototype came from `moray-parallel/03-ios/native-v8` on October 30, 2026. The allowlisted sources and SHA-256 checksums remain in `source-provenance.json`. The generated bookshop photograph, its camera-motion video and the fictional English `photobook-notes.txt` are demonstration resources.
