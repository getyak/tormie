# Tormie native client

The default SwiftUI app connects to the shared `/api/v1` service described in [the API contract](../../docs/api-v1.md). Its configured default is the dedicated Tormie origin `https://smile-m4-minimac-mini.tail25e61f.ts.net:18443`; the device needs access to that private network. Connection configuration stays outside the sign-in interface. `TORMIE_SERVICE_URL` can override it for an isolated simulator run; remote services require HTTPS and development HTTP is restricted to loopback.

The local build command below produces a simulator app. A separate [tag-driven release workflow](../../docs/testflight.md) signs and uploads the live app to the existing Private Preview TestFlight group. Version 0.1.4 (1005) has verified distribution; 0.1.5 prepares the direct-capture and editor-dismissal refinement. Provider configuration, live AI and transcription readiness come from the service. A successful native build does not prove those dependencies are available or that Apple has distributed that build.

## Checks and build

Requires macOS, Xcode and an installed iOS 26 or newer simulator SDK:

```sh
./apps/ios/test.sh
./apps/ios/build.sh
```

The tests cover inherited interaction policies, account/cache separation, exact-original retry storage, and real HTTP client requests against a local synthetic-only fixture. A WorkspaceStore regression also drains 4,515 synthetic historical events plus a new last-page record across 123 pages and checks cursor commits, cancellation, account changes, failed storage, event ordering and pending originals. Tests use no artificial polling delay or future clock values. They do not use private records or live provider credentials. The build creates `apps/ios/build/Tormie.app` and does not install or launch it. `TORMIE_SIMULATOR_ARCH=arm64` or `x86_64` selects a supported simulator target. `TORMIE_BUNDLE_IDENTIFIER=com.tormie.qa.example` creates an isolated QA identity. Simulator builds embed bundle-specific Keychain entitlements in the simulator executable and use plain ad hoc signing. The release workflow generates the Xcode project and uses the dedicated distribution profile; signing and TestFlight availability remain distinct from physical-device acceptance.

Optional checks against an already booted simulator or a running service:

```sh
./apps/ios/test-keychain.sh <booted-simulator-UDID>
./apps/ios/test-gateway.sh http://127.0.0.1:4174
```

The Keychain check uses a unique synthetic namespace and removes only its own item. The gateway smoke creates an isolated synthetic account and records; it never reads the owner's workspace. It checks canonical UUIDs, original whitespace, retry idempotency, retained revisions, source snapshots, messages, asset bytes and sync decoding. It does not prove a provider login or real AI output.

## Connected behavior

- Email login/registration and configured Google/Apple browser authentication use the same server-issued account UUID. OAuth returns a short-lived code for native exchange. Native tokens stay in Keychain with device-only, unlocked accessibility; they are excluded from cache files and diagnostics. Passwords are submitted unchanged and never saved. The account settings can add/change an email password on the existing UUID.
- Loaded records, messages, pending text captures and pending sent messages are cached under the service origin plus UUID. Switching accounts cannot upload another account's queue. Atomic disk work runs on a separate actor; failed uploads retain the pending original and idempotency key for retry.
- Records and messages load in pages. Foreground invalidation polling runs every two seconds and applies the service's record/message data in batches. Catch-up drains all advertised pages immediately in bounded units, saving each applied page and its cursor before continuing. It rejects stalled cursors and reports up to date only after the final page commits. Same-page updates and deletions retain their event order. Record invalidation polling stops in the background. Loaded originals remain readable while disconnected. This does not establish a measured cross-device latency guarantee.
- A record selected for conversation is an unsent, versioned reference. Sending retains the exact snapshot and version. Sources reopen that snapshot alongside the current original. Human edits use expected versions and retain server revision history.
- Voice writes an origin-and-account-bound recovery manifest before recording starts. Reopening Voice under the same account lists retained originals for selection, sharing and manual retry; other accounts and services do not enumerate them. Interrupted recordings with retained bytes remain discoverable. Older files from the unbound global audio folder are preserved and are not automatically assigned to any account. Configured transcription retains the service asset and marks the derived text separately. “Save original audio” remains available whether transcription is configured, unavailable or failed. A pending service-save payload keeps its stable record ID, original asset and capture timezone across retries. The manifest is linked only after the service confirms the record and the local workspace cache saves successfully; original bytes are retained afterward. Failed requests or manifest writes preserve the recoverable file. Standalone Record audio/file recovery remains manual. Conversation attachments use the persisted message outbox described below.
- Files, images and video upload through authenticated asset routes. Imported HTML is shown as text. Asset previews use authenticated bytes rather than embedding access tokens in URLs.
- Record and conversation image previews use account/version-scoped memory keys, bounded authenticated streaming (8 MiB), SHA-256 verification when supplied, and ImageIO downsampling to at most 1200 px. The 16 MiB thumbnail cache does not save originals to disk. Full-original preparation for export/playback remains an explicit action. Old quoted versions never borrow current-version images. Legacy ordinary references keep their minimal wire format and bounded local presentation fallback; explicit attachments carry immutable media descriptors, never inline original bytes, in their source snapshots.
- When the service advertises `chat_media`, the conversation composer stages up to four local originals with preview/removal, an expanding text field, full draft editing and owner-bound draft restoration. Send preserves each original in Records, then sends its exact-version attachment source. Uploads, original creation and message submission are checkpointed with frozen request bodies so retries retain stable identities and newer drafts. Transcription is explicit, derived and separate from the typed caption. Photo understanding is off by default and requires the service's `vision` capability plus a choice for that draft; only the current attachments' prepared still viewing copies enter the model request. Ordinary references and historical photos are excluded. See [the composer acceptance record](../../docs/conversation-composer-2026-10-31.md) for synthetic provider/simulator evidence and remaining limits.
- New record saving is independent of optional brief AI feedback. Imported history never starts automatic AI feedback. Conversation bubbles preserve authorship. Actual partial run text appears as an in-progress reply and is replaced by the durable assistant message on completion; unavailable AI does not fabricate a reply.

The connected views use semantic platform typography, lazy record/message stacks, stable IDs and explicit loading/error/pending states. Scroll following stops when the user leaves the conversation bottom. Local simulator runs exercised real configured image responses and explicit speech transcription using synthetic material; they do not establish physical microphone/speaker, native OAuth, hardware keyboard/IME, VoiceOver speech, every Dynamic Type size, network-transition or long-term recovery acceptance. Local caches are not an independently audited encryption or backup system.

## Continuous reading regression

The native feed now uses precomputed flat rows and thirty-record data read-ahead without imposing a thirty-view window. Cached content and reading/draft state remain available while page requests run. Automatic failure uses a local history-boundary retry; exact original data and account ownership remain unchanged. See [the continuity record](../../docs/native-continuity-2026-11-03.md) for acceptance scope and remaining physical-device checks.

The optional [optimized component regression](Tests/ReadingPerformance/README.md) runs a separate synthetic app and preserves source hashes and results outside Git. It checks large multi-day feeds, bounded card calculations and viewport/draft continuity; it is distinct from physical gestures and distribution.

## Optional historical demo

Launch with `-demo` to open the migrated synthetic interaction prototype. It uses the separate `Tormie-Prototype-Demo` local folder and does not contact the service. Its AI and voice are simulations. The connected workspace never seeds an account with these examples or imports the prototype's stored records.

The historical prototype was migrated from `01a18758-8625-7342-b436-874682b7deb4/moray-parallel/03-ios/native-v8` on October 30, 2026. Original allowlisted sources and SHA-256 checksums remain in `source-provenance.json`. The generated bookshop photograph, its camera-motion video and the explicitly fictional English `photobook-notes.txt` are demonstration resources. No historical private records, accounts or credentials were migrated.
