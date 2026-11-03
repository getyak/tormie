# Faster iOS capture, quiet notifications and recording continuity

Date: November 4, 2026, Asia/Shanghai. Issue: [GET-379](https://linear.app/getyak/issue/GET-379/design-faster-ios-capture-quiet-notifications-and-live-activities).

Status: the owner requested implementation of this design on November 4. Implementation follows the [execution plan](../plans/2026-11-04-ios-system-capture.md); shipping and acceptance remain separate. Newer GET-376 instructions supersede the five-second routine-creation Undo and device-only captions below: new system routes save originals without a creation delay or automatic recognition/provider request. See the [source audit and platform research](../../research/2026-11-04-ios-system-capture.md).

## Intended outcome

Let someone leave an original thought at the moment it occurs, understand whether it is safe, and return directly to it. Keep the existing floating capture dock, compact original cards and separate conversation. Make system entry points do useful work without turning Tormie into a collection of dashboards.

Three experience goals guide the proposal:

1. Start: one deliberate entry action reaches typing or a ready microphone, after required authentication/permission.
2. Continue: a recording can survive a supported foreground-to-background transition with an accurate system indicator and a reliable finish path.
3. Return: a requested reminder/result opens its exact record, version, draft or run, without manufacturing a sent message.

The first goal is a target, not a measured claim. OS authentication, cold launch, unavailable local storage and provider/network latency must remain visible in evaluation.

## Approaches

The research compares an island-first layer, shared capture actions followed by system entry points, and an all-channel expansion. The owner's continuation authorizes implementation of the recommended shared-action approach. It offers the broadest useful reuse while preserving the existing capture and account model. Runtime acceptance and release remain separate from that authorization.

## Experience architecture

```mermaid
flowchart LR
  A[Action button / Controls / Widgets / Siri] --> C[Shared capture coordinator]
  B[Share extension / Text shortcut] --> J[Owner-bound local staging]
  C --> J
  C --> R[Actual recording session]
  R --> L[Live Activity status and Finish & Save]
  R --> J
  J --> U[Durable receipt / Undo when applicable]
  U --> S[Existing shared-service delivery]
  N[Requested reminder / result] --> D[Authenticated contextual router]
  D --> O[Original / exact version / draft / run]
```

All new capture routes default to an original record. Sending to Conversation is a separately named, intentional action. System capture does not inherit an unseen AI-feedback preference: its initial version requests neither server ASR nor AI feedback. Existing in-app actions retain their visible scope. On-device captions follow the existing visible preference and availability, remain derived, and never replace audio.

## Entry points and priority

| Channel | Proposed behavior | Priority / dependency |
| --- | --- | --- |
| App Shortcuts / Siri | Capture Text, Start Voice Recording, Open Capture; concise phrases including Tormie | Foundation; voice action follows recording gate |
| Action button | Recommend Start Voice Recording once accepted; offer Open Capture for people who prefer typing | Foundation action reuse; supported hardware only |
| Control Center / Lock Screen controls | Separate Record Voice and Write a Record controls; no history previews | First ship opening the relevant app workflow; background voice follows recording gate |
| Lock Screen widget | One circular microphone launcher or rectangular capture launcher | First slice; navigation authenticates as required |
| Home Screen widget | Small: Record Voice and Write; medium adds Add Attachment and Search | First slice; no note excerpts or counts by default |
| Home Screen quick actions | Write a Record, Record Voice, Search Records | Low-cost companion to the router; validate cold launch |
| Share extension | Preview incoming text/link/file; Save to Records; retain source URL where supplied | Second slice; durable extension staging |
| Back Tap / NFC | Recipes that run Open Capture or Capture Text | Documentation after actions exist; user configured |
| Spotlight | Discover app actions and open in-app search | First slice; private-content indexing deferred |
| Hardware keyboard / iPad | Proposed Cmd-N to write, Cmd-F to search, Cmd-Return to save an active editor, Escape to dismiss a safe transient surface | Follow-up; shortcuts must respect current focus and unsaved drafts |
| Apple Watch / AirPods | Siri invocation can be evaluated without a Watch app; independent Watch recording needs its own local journal/sync | Later; no claim of arbitrary AirPods gesture assignment or offline Watch capture |
| Camera Control / locked camera | Consider only after evidence that photo/video diary capture is frequent | Later; separate camera-specific extension |
| Keyboard extension, inbox email, messaging bots | Investigate only after unmet demand is observed | Deferred; new privacy, delivery and account boundaries |

Do not require an Action button or Dynamic Island for core capture. Provide the normal app workflow and Lock/Home Screen entry alternatives. Do not place a text field inside a widget or claim a generic global iOS overlay.

### A small action contract

| Intent | Input / output | Runtime and authorization |
| --- | --- | --- |
| Capture Text | Required text, optional explicit tag; local receipt ID and truthful status | Can finish inline with valid owner/session and durable storage. Empty input requests text rather than silently saving a blank record. Requires local-device authentication. |
| Open Capture | Fixed mode: write, voice, attachment or search | Foreground handoff after authentication; no content in the URL; voice may prepare permissions before starting. |
| Start Voice Recording | No private content; returns recording-session ID only after actual audio startup | `AudioRecordingIntent`, active Live Activity and background-audio lifecycle required. If unavailable, open foreground recording with an explanation. Requires local-device authentication. |
| Finish & Save | Exact opaque session ID; result from the durable queue | Session-specific internal action, not a public assistant command over arbitrary records. Respect system authentication and current workspace identity. |

Use `supportedModes` for the iOS 26 runtime. App Shortcuts advertise the first three actions; internal finish/Undo actions are not an expanded public record API. No `RecordEntity` library query or private history donation is required for the first release. `Open Capture` may use a fixed enum; durable business logic belongs outside intent types. See the [platform findings](../../research/2026-11-04-ios-system-capture.md#actions-are-the-reusable-foundation).

An invocation has a stable local request ID, origin, canonical account UUID, session generation and capture ID. A retry with the same request reuses the receipt; two intentional invocations with identical content remain two originals. Rapid repeated start focuses the existing recording rather than opening another microphone. Pending authentication cannot replay a start after cancellation or an account switch.

### Five useful Shortcuts recipes

1. **Quick thought:** Action button → Start Voice Recording. A second invocation returns to the active session; it never silently discards or toggles a recording off.
2. **Quiet capture:** Ask for Input → Capture Text. Use when speaking is inappropriate; report Saved on this device only after persistence.
3. **Dictated text:** system Dictate Text → preview → Capture Text. Explain that system dictation has its own processing behavior; this recipe preserves supplied text, not an original audio recording.
4. **Read and keep:** share selected text and URL → Tormie preview → Save. Preserve both the supplied selection and source URL; do not silently crawl a private web page.
5. **Desk check-in:** user-configured NFC or Focus automation → Open Capture. Triggering an automation must not start a microphone, read the clipboard or send historical notes automatically.

Provide short setup guidance in Settings → Quick Capture with a preview of the chosen route. Do not automatically install automations, reassign hardware controls or request location access. Never require API tokens embedded in shortcut text. Back Tap opens capture rather than starting background audio, reducing accidental activation.

## Recording Live Activity and Dynamic Island

### Presentation

| Presentation | Content | Interaction |
| --- | --- | --- |
| Compact island | Microphone/state icon at leading; elapsed duration at trailing | Tap either side reopens the same session |
| Minimal island | Recognizable microphone/state mark | Open the same session; do not rely on color alone |
| Expanded island | Recording · elapsed duration; Original audio; one primary Finish & Save control | Save ends audio and enters durable queue/Undo |
| Lock Screen | Same hierarchy at readable size; no transcript, title, tags, email or note excerpt | Same primary action; tapping body opens session |
| Short Undo state | Audio stopped · Saved here; one Undo action | Restores this capture to its editable local draft |
| Finished summary | Saved on this device or Synced only if acknowledged | End activity; brief Lock Screen summary, proposed 15 seconds |

Apple's system owns island placement, expansion and arbitration with other activities. Do not promise permanent visibility, force expansion or imitate the orange microphone privacy indicator. No permanent idle activity, decorative mascot, looping waveform or character eye animation. Use semantic system typography, tabular elapsed time, a restrained state symbol and platform materials; preserve readable tinted, dark and Always-On appearances. The in-app light-only appearance must not be copied to these system surfaces.

Use the system's elapsed-time presentation rather than sending one update per second. Do not transfer live transcripts or microphone buffers through ActivityKit. For an initial version, show no waveform in the island; actual metering remains in the in-app recorder. The primary control has a readable label and an effective 44 pt target where layout permits; larger text reflows the Lock Screen layout.

### State and truth

| State | Transition / copy | Required invariant |
| --- | --- | --- |
| Preparing | Authenticating / Starting microphone | Never show Recording or start the elapsed timer before the engine succeeds |
| Recording | Recording · 00:42 | A valid owner-bound file, actual audio session and required active Live Activity exist |
| Finalizing | Finishing recording | Repeated Finish is inert; original file is closed and checked before success |
| Undo window | Saved here · Undo | Five seconds begins only after journal/receipt persistence; no upload, model or server ASR during this window |
| Locally queued | Saved on this device · Waiting to sync | Original and frozen payload remain recoverable; scheduler permission/network determines delivery time |
| Acknowledged | Synced | Existing service confirms the matching original ID; lost acknowledgement retries idempotently |
| Interrupted | Recording stopped · Draft kept on this device | Call/route/error stops audio, preserves partial original and ends the activity; no automatic resumption or delivery |
| Storage failure | Couldn't save · Open Tormie | No successful-save copy; preserve any recoverable bytes, stop unsafe recording and provide recovery in app |

The island's **Finish & Save** explicitly saves the original as a record, using the existing queue and five-second Undo. The label communicates more than Stop. Undo is the sole primary action during that bounded phase; in-app receipts and Unsent captures remain reachable. A rejected/undone capture is not uploaded later through an independent path. Activity updates are projections of the journal; they do not become the source of truth.

The persisted Undo deadline is authoritative at action execution, including time spent authenticating. A tap before the deadline does not reserve an Undo if execution arrives late. Normal activated deadlines do not receive another five seconds after restart; only the existing unarmed/sentinel recovery case re-arms. Carry the deadline in the activity projection, use a system countdown and stale-state presentation, and replace the action with a neutral saved-state link when the system refreshes it. Suspension can delay that refresh or activity ending: an overdue button must return Undo period ended without changing or duplicating the original. Do not promise exactly five seconds of on-screen availability or immediate background upload/dismissal. End/reconcile the activity at the next permitted execution opportunity; it must never continue saying Recording once audio has stopped.

Proposed release sequencing: first ship safe foreground open/start routes; later enable continuous recording and the system action after device acceptance. For that later slice, a single session coordinator replaces view-owned lifetime. Backgrounding must not trigger the current unconditional stop callback for a valid continuous session. Opening another in-app surface returns to the active session rather than hiding it. Account switch/logout still stops and retains the original in its original account.

If Live Activities are disabled or cannot start, the recording intent must not claim background recording. Offer foreground capture. If its required activity is dismissed or ends unexpectedly, stop the system-started recording, preserve a local draft and explain the result on reopening. This is Tormie's proposed stop policy, not a claim that dismissing any Live Activity inherently cancels its task. If authentication for Finish is canceled, do not claim it stopped; retain the actual recording state and the foreground recovery path.

Handle calls, Siri/audio conflicts, Bluetooth route loss, media-services reset, suspension, termination, low storage and restart. Device-only captions may become unavailable in the background; preserve the original and show that boundary in app. Do not silently invoke server transcription. Start with no Pause/Resume in the island; add it only after a coherent segmented-original model and recovery evidence exist.

Cap a continuous recording session at a proposed 60 minutes for the initial release, with an in-app explanation before use. At the limit, stop and preserve a draft, end the activity and show the reason on return. This product limit is deliberately below ActivityKit's platform limit; it is an agent proposal and must be evaluated for longer diaries.

## Quiet notification design

Notifications are optional. Capture, syncing, original access and in-app results continue without authorization. Ask for notification access when the person chooses Remind Me or Notify When Ready, after explaining that particular benefit; never at first launch. Microphone, speech, Live Activity and notification capabilities have independent states.

| Event | Default and copy | Tap / actions |
| --- | --- | --- |
| Ordinary successful save or completed sync | No notification; local receipt/in-app state | No push |
| Explicit record reminder | Enabled only for that chosen reminder. Reminder · A record you chose to revisit is ready. | Body opens saved target/version; actions Snooze 1 Hour and Mark Reviewed |
| Requested remote transcription or long result | Off unless Notify When Ready was selected. Transcript Ready · Your requested transcript is available. | Body opens derived transcript with original reachable; no duplicated Open button |
| Optional evening capture prompt | Off. If enabled, one at the person's chosen local time. A Moment to Capture · Leave something from today, if you'd like. | Body opens a new original editor; actions Later and Skip Today |
| Foreground failure / pending delivery | Inline error/recovery and Unsent captures; no notification as an error dialog | Exact retry remains in app |
| Inactivity, streak, imported history, unsolicited AI reflection | Never generated by this proposal | No re-engagement campaign |

Use ordinary active interruption for explicitly timed reminders, passive delivery for requested completion and optional evening prompts. No Critical Alerts, communication-notification impersonation or Time Sensitive permission in the initial version. Respect Focus, Summary, sound settings and OS scheduling; a requested time is not a guaranteed wake-up deadline. Default app badge off; pending captures remain an honest in-app state.

The first notification slice supports device-local reminders and prompts only. Remote completion is a later APNs slice: a suspended polling client cannot promise it. Use one deduplication key per account/event/revision/device, withdraw delivered/pending notifications when the event is resolved, and never notify the same change through both a push and a Live Activity alert. Optional ambient prompts have a maximum of one per local day; explicit reminders are individually scheduled and independently cancellable.

Provide Settings → Notifications with independent Reminders, Requested Results and Daily Prompt choices, their actual system authorization state, local-time scheduling and a clear system-settings link after denial. On a timezone change, daily prompts follow local wall-clock time; explicit one-time reminders retain their scheduled instant and display the resulting local time. Recompute around daylight-saving changes without duplicating a daily prompt.

Private previews are generic by default even when the OS permits full previews. Payloads contain no original text, transcript, title, quote, attachment, bearer token or email. Reminders store the account/service identity and exact source version; opening never creates reference context, sends a message or calls AI. Deleted targets show Record Unavailable without leaking content or falling through to another account. Updating to a newer version is an explicit in-app choice.

Mark Reviewed completes only the specified local reminder; it does not modify an original, create a record version or introduce synchronized read-state metadata. Snooze and Mark Reviewed require device authentication and revalidate the reminder's account/service and generation at execution. A canceled authentication or mismatched current account leaves the reminder unchanged. A deleted/resolved reminder makes a repeated action an idempotent no-op. Logout cancels this account's pending/delivered local notifications; another account cannot reactivate them.

## Share capture and fast text input

The extension opens a compact capture sheet with an editable text preview, supplied source link, attachment count and destination Records. Save is the primary action; Cancel returns without creating a record. Keep provenance about the originally supplied content separate from a human-edited record. For ambiguous or unresolved ownership, offer Open Tormie to Sign In and do not stage into the previous account.

Persist selected originals and an owner-bound manifest atomically before displaying Saved on this device and completing the extension request. A killed host, slow provider or revoked session must not lose an acknowledged item. The initial extension does not upload independently: the main app drains the staged queue on the next eligible activation. Say Waiting to sync until that happens. Background URLSession is a separately accepted enhancement, not a hidden dependency of Save.

Proposed initial extension budget: 20 selected items and 25 MiB total, copied incrementally without decoding every image into memory. Exceeding either offers Open Tormie and leaves the source selection intact; it must not report partial success as complete. These are agent-selected starting limits to validate against the current server/media constraints before implementation, not observed platform limits.

For link sharing, store the supplied URL/title/selected text; distinguish missing full-page content from a saved page. Preview does not fetch the URL or generate a summary. Photos, PDF, video and audio retain supplied original bytes/metadata; a future OCR or transcript is a separately identified derivative. Reject unsupported content honestly. No automatic clipboard reads, cross-app keystroke collection or account tokens in URLs.

Use the native text editor, system keyboard/dictation, paste affordances and existing attachment picker in the app. Auto-focus the editor only for a deliberate Write entry; ordinary launch restores reading. Do not replace the keyboard or autofocus search during every return. One contextual Quick Capture setup suggestion is enough; no persistent tutorial overlays in the reading flow.

## Engineering boundaries and delivery slices

1. **Shared entry and safe actions:** capture coordinator, pending-route queue, authenticated router, Capture Text / Open Capture intents, App Shortcuts, widgets/controls and quick actions. Voice controls initially open the existing recorder. Preserve an unsaved composer when a new request arrives; never overwrite it. Reject unknown route parameters and keep `tormie://auth-callback` behavior separate. Prefer typed intents to content-bearing custom URLs.
2. **Share extension:** App Group staging with coordinated access, bounded item loading, account-generation checks, atomic manifests and main-app import/readback. Existing app-private journals remain readable; do not bulk move all history to a shared group. Extensions need only the staging contract, not the full session cache or private library. Review App Group entitlements and credential-sharing needs before any new access is granted.
3. **Continuous voice and Live Activity:** replace view-owned recording lifetime, handle background audio/file protection, add session-specific intents and state projection, enforce Undo across entry points and recover activity/audio mismatches. Decide protection classes explicitly so an already-open original can finish while locked without making the whole library accessible.
4. **Requested local reminders:** add reminder persistence, permission flow, scheduling/cancellation, privacy-safe payloads and exact-version reopening. Daily prompts stay off. Add reminder copy to English localization; Chinese is a tested localization rather than the repository default.
5. **Remote results and optional channels:** APNs token registration/rotation, logout revocation, per-owner event routing, server deduplication and stale-state handling. Evaluate private search indexing, Watch capture and camera extension only after the first slices have evidence.

Each slice needs its own implementation issue/PR and acceptance evidence. GET-379 delivers these documents only. Coordinate source choices with GET-376 (voice) and GET-378 (session/startup); retain GET-367 as physical interaction work. A task issue is not closed just because a concept board looks finished.

The current release pipeline builds one app and signs its existing capabilities. A widget/Share extension adds targets, embedded bundles, extension-safe code, bundle identifiers, provisioning profiles and signing/export checks. Extend the tag-driven private pipeline deliberately; a successful main-app Simulator compile does not validate extension distribution. No new Apple capability, APNs key, profile, DNS entry, email channel or service deployment is created by this design PR.

## Acceptance plan

| Area | Required evidence before that slice ships |
| --- | --- |
| Action routing | Warm, cold and terminated launch; first-use permissions; denied/canceled auth; offline/expired session; queued route while signing in; unsupported mode; existing unsaved composer |
| Original safety | Acknowledgement only after local readback; killed extension/app; storage full; lost service acknowledgement; exact original bytes/IDs; duplicate retry versus intentional identical capture |
| Account safety | A→B switch during permission/start/staging/result; logout revocation; late callbacks; wrong-origin UUID; no cross-account route/notification/widget snapshot; test assistant and private accounts remain separate |
| Recording | Physical screen lock/background for 1/10/60 minutes; calls/alarms/Siri; wired/Bluetooth changes; activity disable/dismiss; canceled Finish authentication; force quit/relaunch; device restart; partial audio recovery |
| Delivery / Undo | Finish at permission/start/finalization boundaries; duplicate Finish/Undo; suspension inside the five seconds; no upload/model/server ASR before deadline; restart re-arms according to the existing delivery policy |
| System presentation | Compact/minimal/expanded/Lock Screen; competing activities; device without island; Dynamic Type; VoiceOver actual speech; Reduce Motion; tinted/clear/dark/Always-On; remote mirrored surfaces stay generic |
| Notifications | Allow/deny/revoke; foreground suppression; Focus/Summary; no duplicated result; cancel/edit/delete target; timezone and daylight-saving change; offline click; exact version available/unavailable |
| Share input | Safari selection/URL, Photos limited library, Files PDF/audio/video, unsupported types, count/size limits, source app killed, extension completion and next-app-activation drain |
| Distribution | Host logic tests, native extension Simulator build, signed archive includes correct extension profiles/entitlements, internal TestFlight install and actual system discovery |

Run repository checks appropriate to actual code changes; server/Web/tooling changes require `npm run check` and `npm test`, native changes require host tests and Simulator build, followed by physical system-surface acceptance. Frozen proposal contracts remain untouched. Use only the verified assistant workspace and synthetic examples. Preserve the host pause, shared devices and existing services; no bypass follows from this proposal.

### Success measures to collect, not claim

Measure trigger → usable editor/microphone separately for warm/cold launch and authentication time. Proposed local targets after required authentication: warm p95 ≤1 second, cold p95 ≤2.5 seconds; disclose device, OS and sample count. Measure local receipt readback, save/retry duplication, interruption recovery and ability to find the original later. Prefer on-device aggregate diagnostics; never collect note content.

Ask a small usability cohort to capture while walking, typing silently, reading a page and returning to a reminder. Compare completion time, errors and confidence with the current in-app route. Inspect notification disable/dismiss patterns without turning them into pressure to return. A five-person study can expose usability problems; it is not a population reliability estimate.

## Decisions still needing product acceptance

The agent recommends original-only system capture, authentication before all new capture intents, the shared-action approach, a 60-minute initial voice limit, the stated Share extension budget, private previews and notifications off until requested. These are explicit proposal choices. The owner may change them after reviewing the flows; no repeated clarification is needed to complete this research deliverable.

## Verification record for this document

Baseline code and source documentation were inspected and current primary sources were researched. The associated PR records actual documentation checks and independent builder review. No native code, service behavior or distribution changed. No physical system integration, latency result or notification delivery is verified by this proposal or its illustrative preview.

Completed checks: `npm run check` passed (syntax, JSON, source resources and local documentation links). Independent builder review identified Undo-deadline/authentication timing and reminder-completion semantics; both were resolved above and the reviewer found no remaining important planning gaps. The synthetic chat preview passed fragment validation and local interaction checks using a DOM stub; it was not browser-rendered or tested as native UI. Full service/Web/native tests and Simulator builds were not run for this documentation-only change. The active resource pause was preserved.
