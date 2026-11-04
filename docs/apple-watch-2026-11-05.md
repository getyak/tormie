# Apple Watch implementation — GET-390

The owner approved the voice-first design, then requested implementation and publication to the existing Private Preview internal TestFlight group. They selected live text while recording and user-requested reminders first. This extends the design's originally deferred live-text scope; it does not authorize automatic processing of recovered or historical originals.

## Implemented behavior

- Explicit iPhone Settings → Apple Watch approval creates a seven-day offline capture lease for the exact service/account generation. Credentials remain on iPhone. Signing out closes the known connection; another account cannot see or claim retained originals.
- A single microphone stream writes AAC locally before optional live preview work. Finish stays at the bottom while captions change. Real audio levels, a monotonic duration, a five-minute limit, interruption handling and save retry belong to that recording identity. Leaving during permission preparation cancels the start.
- Live text requires the iPhone toggle, the current recording's consent and a reachable configured iPhone/service. Bounded transient PCM goes through the existing Doubao connection. A failed preview leaves the original recording active, retains existing words and offers an explicit retry. Neither preview nor save sends a conversation message.
- A protected original/manifest journal preserves UUID, capture time, timezone, owner, bytes and checksum across relaunch. Receiving on iPhone secures bytes before the WatchConnectivity callback returns. Interrupted receives reconcile from matching complete files. Invalid neighbors remain preserved without disabling healthy captures.
- “On Watch,” “On iPhone” and “Synced to Tormie” follow distinct, verified receipts. Delivery and derived-text receipt revisions cannot move backward. Watch audio remains until a service receipt and at least 24 hours; unsynced originals are retained. The iPhone receive copy is currently retained as recovery evidence and is not automatically purged.
- Final transcripts are derived from the synced original only for explicitly enabled new recordings while consent is still active. Recovered audio is never automatically transcribed. Original playback and a separately labeled transcript are available in Recents; edits and manual transcription retry use iPhone.
- iPhone remains the only reminder scheduler. Watch receives the existing private generic notification, requests the exact saved version and offers Snooze 1 hour / Mark reviewed. A later notification cannot replace the target being viewed. Commands persist across lost responses and relaunch; verified removal intent can reconcile after termination before the receipt is written.

## Verification recorded so far

Implementation source was integrated with remote main `81030f3d0218cf86fa9c92bb9420c66266b28054` (the recorded 0.1.14 publication). At this checkpoint:

- Watch host tests: **114 assertions** (54 journal/state, 36 phone intake/recovery/action intent, 24 relay/command identity). Tests use only synthetic data and temporary files, not microphone, real accounts, Watch transport or a provider.
- Full Watch app type check with the watchOS 26.5 device SDK passed. iPhone system layer, Widgets/Live Activity and Share extension type checks passed. The final linked-build checks remain pending.
- Three release profile validation tests passed. The native XcodeGen project generated with the explicit Watch target and embed phase. This does not establish a successful linked build or archive.
- Repository static checks passed. Full repository/native suites, native builds, runtime interaction, archive/export and actual upload remain separate pending gates.
- Independent code review identified and verified fixes for stale account replies, stale caption attempts, retry identity, orphan directories, receipt recovery, reminder target drift, notification startup, required-reason APIs and interrupted transactions. It found no remaining actionable P0/P1/P2 in the reviewed paths; this is source review, not runtime acceptance.

The native offline gallery renders the same production SwiftUI content and footer using system fonts/SF Symbols, with synthetic English, Chinese and emoji. macOS ImageRenderer cannot capture the AppKit-backed ScrollView, so the gallery renders its static content directly. These are labeled macOS layout previews, not Watch Simulator or physical-device screenshots. The initial blank ScrollView render was rejected, not counted as visual acceptance. The earlier HTML illustration remains design history.

## Release state and remaining acceptance

Apple readback confirmed existing **0.1.14 / 1015 VALID** before this work. A new `com.tormie.app.watchkitapp` identifier and **ACTIVE IOS_APP_STORE** profile were created under the existing Tormie team, reusing its exact distribution certificate. No signing credential or profile is committed. These setup results do not mean the Watch app has been uploaded.

The incident-owned `/Users/cubxxw/.agent-pause` remains present. Resources were approximately 41 GiB free and 9.36 GiB swap at the last preflight. Light source, host and type checks proceeded; full native build/runtime, signing and upload have not been performed. The current machine has the watchOS SDK but no installed Watch Simulator runtime or connected physical device. GitHub's earlier checks were rejected before execution for account billing/spending restrictions. No hosted success, billing/protection change or pause removal is claimed.

Before publication: fresh final checks, linked iPhone/Watch builds, appropriate Simulator acceptance, source review readback, signed archive/export and verification of the embedded Watch identity/version/signature, followed by one upload and Apple **VALID / INTERNAL_ONLY / Private Preview / IN_BETA_TESTING** readback. Reuse the existing internal audience. No new testers, public link, external beta review, App Store submission or service deployment is part of this task.

Actual WatchConnectivity file and user-info transfer requires paired physical devices: [Apple's transferFile documentation](https://developer.apple.com/documentation/watchconnectivity/wcsession/transferfile(_:metadata:)) explicitly excludes Simulator support. Microphone quality, background/lock-screen recording, hardware interruptions, bilingual provider accuracy/latency, mirrored-notification routing, haptics, VoiceOver speech, battery and frame pacing therefore remain device acceptance, even after a successful build or internal upload.

The shared privacy manifest includes SystemBootTime `35F9.1` for the in-app recording timer and DiskSpace `E174.1` for a user-visible storage preflight. See [Apple's required-reason API definitions](https://developer.apple.com/documentation/bundleresources/app-privacy-configuration/nsprivacyaccessedapitypes/nsprivacyaccessedapitype). No boot time or disk capacity is sent to the service.
