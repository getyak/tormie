# Tormie on Apple Watch: voice capture and quiet notifications

Date: November 5, 2026, Asia/Shanghai. [GET-390](https://linear.app/getyak/issue/GET-390/design-voice-first-apple-watch-capture-and-quiet-notifications).

Status: completed design proposal for owner review. No watchOS product code, Watch target, distribution or notification infrastructure is implemented by this change. The owner requested a voice-first Watch experience, receiving notifications, a minimal efficient interface and very low input friction. Defaults below are the agent's recommendations, not additional owner-approved decisions.

November 5 implementation continuation: the owner approved this design and requested a real Watch implementation, complete testing and publication to the existing Private Preview TestFlight group. They additionally selected live text during recording and requested native typography/screenshot and transcription-state polish. This supersedes the deferred-live-text portion below: new recordings may explicitly opt into a bounded iPhone/Doubao relay; offline originals remain independent, captions remain derived, and historical/recovered recordings never automatically enter a model request. The [implementation plan](../plans/2026-11-05-apple-watch.md) records current scope and acceptance gates. Proposal and implementation evidence remain distinct.

The [interactive design](../../../design/watch/preview.html) is a self-contained, synthetic review artifact. Open it directly in a browser; it makes no network requests and never accesses a microphone. The eight overview screens remain static; the larger Watch below them is clickable. `?view=board` provides a compact presentation. Do not infer native performance, saving or notification delivery from this simulation.

## Product intent

A thought should take two deliberate taps: **Record → Finish**. After local persistence, the person can lower their wrist or immediately record again. Transfer, transcription and conversation never hold that path open. The Watch is a small capture surface and a useful return point for something the person asked to revisit.

Success means the person can tell whether recording started, stop it without precision, and know where the original is saved. "Best experience" is a design objective; this proposal does not assign an unmeasured quality score.

Keep the original audio, its capture time, source device and immutable identity. Derived words never replace it. Saving a recording does not send a conversation message, authorize a model call or execute a tool. The existing [product baseline](../../product.md), [design baseline](../../../DESIGN.md) and [system capture proposal](2026-11-04-ios-system-capture-design.md) continue to apply.

## What the reference actually contains

DayPage was inspected at remote `github/main` **1ef7fe92cf77b4dce44cea619a735b12406467b3**, fetched during this task. Its April design document is historical; current Swift source takes precedence.

| Owning source at that revision | Observed behavior | Tormie design consequence |
| --- | --- | --- |
| [RootView.swift](https://github.com/getyak/daypage/blob/1ef7fe92cf77b4dce44cea619a735b12406467b3/DayPageWatch/App/RootView.swift) | Feature-flagged vertical History / Record / Settings pages, defaulting to Record | Put capture first; keep Recents one level away and configuration mainly on iPhone |
| [RecordingView.swift](https://github.com/getyak/daypage/blob/1ef7fe92cf77b4dce44cea619a735b12406467b3/DayPageWatch/Features/RecordingView.swift) | Tap and hold modes; default tap has a stop-confirmation state; Crown changes duration; illustrated waveform; interruption handling | Default to direct tap finish, a real level meter and ordinary Crown scrolling; keep partial originals |
| [WatchSettingsStore.swift](https://github.com/getyak/daypage/blob/1ef7fe92cf77b4dce44cea619a735b12406467b3/DayPageWatch/Services/WatchSettingsStore.swift) | Tap default, 60-second default, 30–180-second range; seven-day undelivered retention default | Avoid daily mode/length decisions and age-based deletion of undelivered originals |
| [WatchTransferService.swift](https://github.com/getyak/daypage/blob/1ef7fe92cf77b4dce44cea619a735b12406467b3/DayPageWatch/Services/WatchTransferService.swift) | Queued file transfer, content hash, retry; transport completion marks delivered and removes source audio | Distinguish transport, durable iPhone storage and service commit; cleanup follows an application receipt |
| [WatchHistoryStore.swift](https://github.com/getyak/daypage/blob/1ef7fe92cf77b4dce44cea619a735b12406467b3/DayPageWatch/Services/WatchHistoryStore.swift) | In-memory sending/failed lists and up to 20 recent transcript summaries | Persist Tormie's pending journal; show exact delivery scope; no historical transcript replication by default |
| [WatchReceiveService.swift](https://github.com/getyak/daypage/blob/1ef7fe92cf77b4dce44cea619a735b12406467b3/DayPage/Services/WatchReceiveService.swift) | Hash-checked file intake, stable dedupe and a persisted delivery obligation before subsequent memo/transcript work | Reuse the pattern of preserving an obligation, adapted to Tormie's service/outbox and account ownership |

These are source observations, not a DayPage device acceptance result or a recommendation to copy its vault/Whisper implementation. Tormie currently has iOS local reminders and system capture, but independent Watch capture and remote result notifications remain later capabilities in [the existing delivery record](../../ios-system-capture-2026-11-04.md).

## Approaches considered

| Approach | Advantage | Cost / decision |
| --- | --- | --- |
| Tap to start, tap to finish | Hands-free between taps, visible action, comfortable for longer thoughts | **Recommended default.** No routine stop confirmation, countdown or send/review screen |
| Hold to record, release to finish | Familiar for very short speech | Sustained contact and competing cancellation gestures add friction on a wrist. Defer; do not ship two modes in the first version |
| Automatically record when the app opens | Saves a tap | An ordinary open, notification or stale route could start a microphone. Reject. Only a clearly named Record action can request foreground capture |

This is the agent's proposed selection for review. The owner has not selected among these alternatives. No implementation starts as a consequence of delivering this document.

## Information architecture and entry points

1. **Capture**, the ordinary launch destination: Tormie identity, native time, one large microphone, Record label and a Recents button.
2. **Recents**, one explicit step away: Watch recordings, delivery scope and recovery. Pending originals remain at the top. Detail contains duration, full capture date/time, original playback and actual retry when relevant. No full library, chat timeline, tags or search on the Watch in v1.
3. **Contextual reminder detail**, reached from a notification: authenticate/revalidate the owner, open the exact selected version and expose reminder actions. Return to capture without creating a message.

App icon, complication and Smart Stack use the same open-only capture route. The complication shows a microphone, not personal text, counts, streaks or a persistent warning. A recording state may use a session-specific foreground return action; an old recording route never starts or finishes a different session. Standard open URLs remain open-only.

An explicitly named **Record in Tormie** App Intent/shortcut may foreground the Watch app and request recording after permission and owner checks. The ordinary complication still opens Ready. Do not claim every watch face, hardware button, Siri phrase or AirPods gesture can be assigned freely. On supported devices, nominate Record / Finish as the visible scene's single primary hand-gesture action; the touchscreen path always remains available. Smart Stack widgets and any mirrored iPhone Live Activity must say which device owns a recording: finishing the iPhone session must never stop a Watch session, or vice versa.

## Screen and interaction contract

| Screen | Primary action | Visible feedback and next state |
| --- | --- | --- |
| Ready | Large Record target | Touch-down highlight; begin only after successful recorder activation; then start haptic, elapsed time and measured input |
| Recording | Full-width Finish | Stop/finalize the current session and write the original plus journal; successful local commit produces Saved on Watch |
| Saved on Watch | Record again | Short receipt, no transcription/upload spinner. New recording can start immediately. Keep this state until explicit action or a later ordinary app re-entry; there is no timed swap of Record again to Recents |
| Recents | Select a recording / Record | Date/time, duration, actual saved scope and retry if needed. Crown scrolls. View positions survive a temporary return |
| Reminder short/long look | Review | Generic copy only. Open a validated app route; notification presentation remains OS-owned |
| Reminder detail | Mark reviewed | Exact-version source remains inspectable; scroll for Snooze 1 Hour. These actions change only the reminder |
| Offline receipt | Record again | Saved on Watch; Will sync with iPhone. No error because the phone is away |
| Interrupted | Record again | Recording stopped; exact recoverable duration and save scope. Never auto-resume the microphone |

The reference frame is **198 × 242 logical points**, with an 88-point Record target and a 44-point full-width footer. The HTML scales that artboard for reading; CSS pixels are not an implementation prescription. Controls stay in a stable footer slot. Success never replaces the Record again hit area with a moving toast. Keep the stop action below the meter rather than making a waveform an invisible button.

Use a default **five-minute maximum** for v1, a proposal budget rather than a platform limit. No duration picker on the capture surface. Show time remaining only during the last 30 seconds, give one warning at 10 seconds and finalize safely at the limit. Continue as a new original through Record again. Longer recording support requires battery, thermal and interruption evidence. Very short but valid audio is preserved; do not silently discard it based on a one-second threshold.

**An active recording, finalization or unresolved local recovery owns the foreground route.** Ordinary reopen and duplicate Record intents return to that same session without starting another recorder. A reminder/result route stores only an owner-bound opaque pending pointer and offers review after capture finishes; it never replaces Finish or navigates over a failed local save. After saving, show a nonblocking Review reminder entrance only for that queued pointer; do not automatically leave the receipt. Cancellation of that deferred route leaves the capture untouched. If learned account revocation arrives mid-recording, stop and preserve recoverable bytes under the old owner, hide private previews and require original-owner recovery before delivery. System-owned notification presentation can overlay the app; on returning, the active session remains intact.

No silent-pause auto-stop or automatic voice activity cutoff. The person decides when a thought ends. A lowered wrist does not mean Finish. Background capture must start in the foreground, preserve the actual session indicator and be verified on hardware. AOD uses static, low-luminance duration/status without live bars or visible personal content. On wake, elapsed time comes from the real recorder/session clock, not from animation ticks.

Destructive discard stays in the current session's secondary actions and requires a clear confirmation. Long-pressing the main control must not silently destroy audio. After ordinary Finish there is no mandatory Undo delay. A record can be deliberately deleted later using Tormie's normal original/version rules.

## Original-first delivery and receipts

Use a Watch-local durable journal and application-support audio directory; a temporary file and an in-memory list are insufficient. Assign a capture UUID before recording and bind it to the approved account/service generation. Checkpoint recoverable session metadata. An interrupted or restarted app reconciles that journal with real files before reporting status. Never invent a full success receipt for an unfinalized or unreadable audio file.

```mermaid
stateDiagram-v2
    Ready --> Recording: deliberate Record + owner/permission checks
    Recording --> LocalCommit: Finish / interruption / duration limit
    LocalCommit --> OnWatch: readable original + durable journal
    LocalCommit --> NeedsRecovery: commit failed
    OnWatch --> PhoneQueued: opportunistic transfer
    PhoneQueued --> OnWatch: transfer failure / lost receipt
    PhoneQueued --> OnPhone: durable file + owned phone outbox receipt
    OnPhone --> Synced: service original + record commit receipt
    OnWatch --> Recording: record another independent original
    OnPhone --> Recording: record another independent original
    NeedsRecovery --> LocalCommit: retry same capture identity
```

| User copy | Required evidence before showing it |
| --- | --- |
| Saved on Watch / On Watch | Finalized, readable local original and journal committed |
| Saved on iPhone / On iPhone | iPhone durably owns the file, checksum and recoverable account-bound outbox obligation |
| Synced to Tormie | Shared service confirms the original and its record; no implication that transcription or AI is complete |
| Not saved yet | Local commit failed; preserve any recoverable file and offer retry without claiming durability |

`WCSession.transferFile` completion is not the last two receipts. Keep retry identity stable across app termination, late callbacks and duplicate transfer. Receiver intake must synchronously secure the ephemeral incoming file before returning. Dedupe by owner/service binding plus capture UUID and checksum; a content hash alone is not a cross-account identity. Conflicting bytes under the same capture identity are quarantined for recovery, not overwritten.

Use queued file transfer for originals, a durable reverse receipt channel for per-capture transitions, and application context only for replaceable aggregate state. Immediate reachable messages can accelerate the interaction but cannot be the only acknowledgment path. Retry is bounded and reconciles outstanding transfers so relaunch does not enqueue duplicate storms. The iPhone uploader reuses Tormie's existing serial, durable original-delivery path; do not introduce a Watch-only record format on the server.

Default retention: **never age-delete undelivered originals**. Keep Watch audio until the shared service commit is acknowledged; afterward it may remain a local recent-playback cache for 24 hours, then be evicted. Keep at most 20 delivered metadata rows; pending rows are not removed by that cap. If audio was evicted, detail says Available on iPhone, not a playable-looking disconnected control. Under storage pressure, evict only acknowledged cache; stop accepting a new recording if safe finalization cannot fit. Preserve old pending originals and provide a phone recovery route. Exact disk reserves, audio encoding and bounded journal limits are builder choices backed by measurements; no absolute storage guarantee is inferred from DayPage's old constants.

## Pairing, authentication and privacy

Setup happens once in the signed-in iPhone app. It explicitly connects this paired Watch to the current verified Tormie account/service. The Watch receives a minimal revocable pairing binding, not a copied long-lived iPhone session token. Do not show an email/password form on the Watch or link accounts with different email addresses.

Agent proposal: permit offline capture against that previously verified binding for **seven days since its last owner verification**. After expiry, Ready becomes Open Tormie on iPhone; existing recordings remain recoverable. A recording already started before expiry may finalize under its original binding. The exact offline period is visible in phone Watch settings and may be changed during design review.

Logout/account change revokes the old generation, clears private previews and stops new capture when the Watch learns the change. Revocation cannot propagate instantly across a disconnected pair; this limitation is explicit. A stale offline capture remains pinned to its original owner and never uploads to the newly signed-in account. Recovery requires that original owner's verification. Do not silently discard the old queue, attach it to the new account, or send it to ASR during reconciliation. Unpair/reinstall/lost-device recovery and storage protection require separate physical-device verification.

## Transcription and conversation

Watch v1 defaults to **original-only capture**, even if an existing iPhone capture setting enables live cloud captions. Do not inherit an unrelated consent. Phone Settings → Apple Watch has a separate **Transcribe new Watch recordings** control, initially off, naming the configured provider and explaining that future audio leaves the device after delivery. Each capture snapshots this choice; later enabling it never sweeps old recordings into a provider request. A later explicit Transcribe action can authorize one older original.

There is no live cloud transcript, language picker, on-Watch model inference or automatic AI reply on the capture path. Final derived text may return for that exact capture only after processing; show its original audio and source information separately. A corrected transcript does not replace audio or fabricate the person's spoken words as a sent message.

Full conversational voice replies are a later, separate design slice: **Reply by voice → explicit transcript review → Send**. That send must bind the exact account, conversation, source references and model scope. A general Record capture never becomes this operation merely because the Watch was opened from an AI notification.

## Notifications: quiet, private and actionable

The owner explicitly selected **user-created reminders first** during this task. Requested AI-result completion remains a separately controlled later proposal, outside the first implementation scope.

| Event | Default | Presentation and action |
| --- | --- | --- |
| A reminder the person explicitly scheduled | Enabled for that reminder after contextual permission | Time to revisit. / A record you chose. Review; then exact-version app detail, Snooze 1 Hour, Mark reviewed |
| A requested AI reply/result finishes | Separate opt-in, later APNs phase | Your reply is ready. / A reply you requested. Open Tormie; no text excerpt or autoplay |
| Ordinary saved audio, sync completion, transcription completion | No notification | Short in-app receipt or Recents status |
| Connectivity trouble or upload failure | No unsolicited wrist alert | Keep actual saved scope and recovery in Recents |
| Daily writing prompts / streaks / engagement campaigns | Off, outside v1 | No pressure or repeated reminders |

Notification access is requested when creating the first reminder, not on app launch or before recording. Denial never blocks capture. Respect Focus, Summary and sound settings; no Critical Alerts or Time Sensitive request. A requested time is not a guaranteed hardware wake-up deadline. Notification payloads include opaque routing identifiers, not original text, transcript, AI reply or account email. A generic short look remains safe even when the OS permits locked summaries.

**V1 has one scheduling authority: the existing iPhone local reminder coordinator.** Allow the OS to route/mirror that notification to Watch; do not also schedule a duplicate Watch-local notification. Apple normally chooses iPhone or Watch based on device state, so this design does not promise simultaneous delivery. Phone disconnection, authorization, Focus and OS scheduling can prevent/delay a wrist alert. Independent Watch scheduling without a phone is a later handoff/deduplication project.

Review opens the Watch app only after device/account validation. It requests the selected immutable version through the paired phone; the phone may supply an already-owned cached version while the backend is unavailable. Cache only that explicitly selected reminder/version, protected and scoped to its owner. If the phone or exact version is unavailable, show **Connect iPhone to view this record** with retry. Do not substitute today's version or another cached record. Deleted/revoked targets show Record unavailable; a newer edit leaves the reminder on its original version.

Snooze/Mark reviewed revalidate the reminder owner/generation and current event revision. In v1 they require a reachable, authenticated phone coordinator and a durable acknowledgment before showing Snoozed or Reminder done. If it is unreachable, say Connect iPhone to update this reminder; do not queue an action that could unexpectedly fire much later. Snooze retains an actual one-hour instant chosen at successful execution. Repeated actions are idempotent; a resolved reminder cannot reappear from a stale callback. Dismissing a notification only dismisses it, not the reminder or original. Mark reviewed neither edits the source nor sends a chat message.

For a later remote AI-result phase, implement per-request notification intent, owner-bound APNs registration/rotation/revocation, exact run routing, delivery dedupe and withdrawal before exposing the toggle. Suspended polling cannot promise remote completion delivery. Mirroring a generic result must not also generate an independent Watch push for the same event. Tapping it opens the correct context without starting recording or sending a response.

## Visual and sensory design

Use watchOS black rather than shrinking the white phone feed. Maintain Tormie's restrained sage accent, readable neutral text, system typography and calm copy. Normal reading surfaces are solid; system glass may belong to native navigation/control chrome, not layers of decorative panels. No mascot, gradient dial, transcript ticker, artificial progress ring or constant identity animation during capture.

Proposed Watch palette: background `#000000`, primary `#F7F9F7`, secondary `#AAB3AD`, action fill `#BEDAC5` with `#101D14` text, neutral action `#202522`; recording Finish uses `#4C211F` / `#FFB9B3` plus square and text. These are Watch proposal values rather than a new global dark-mode implementation. The preview uses upstream Lucide icons as local stand-ins; native uses SF Symbols (`mic.fill`, `stop.fill`, `checkmark`, `play.fill`, `bell.fill`).

Use semantic SF Compact styles, tabular time and meaningful labels. Default secondary text is about 13 points, never a faint decorative caption needed to understand save scope. Dynamic Type reflows into a scroller without shrinking labels; keep Finish reachable at large sizes and small supported screens. All actions have text or an accessible name. VoiceOver order is current state → duration → primary action → secondary action; do not announce every second. Announce recording started, local save, interruption and unresolved errors. No gesture is the only route to an action.

Start haptic fires after successful microphone activation. Finish feedback follows actual stop; success follows durable local save, not a network callback. Use one clear error haptic only for an actionable failure. Default sound is off. Idle is static. Actual amplitude drives active bars; silence yields quiet bars, not a synthetic "listening" animation. A short 150–250 ms color/opacity transition is sufficient, interruptible and omitted under Reduce Motion. Reduce Transparency keeps solid controls; high contrast retains text and shape distinctions.

## Failure and recovery inventory

| Condition | Required experience |
| --- | --- |
| First microphone request | Contextual OS prompt only after Record; never claim Recording before grant and recorder start |
| Permission denied | Microphone is off. Enable it in Settings. Try again rechecks real authorization; verify the actual supported settings route during implementation |
| Local write/finalization failure | Not saved yet. Keep Tormie open. Try saving again. Preserve temporary/recoverable bytes and identity; no success haptic or new recording that overwrites them |
| Low disk before start | Explain storage need and offer recovery/phone continuation; never clean pending originals to make a new recording possible |
| Phone away / service unavailable | Local save remains usable; background queue persists across relaunch, no indefinite blocking spinner |
| Interruption / crash | Finalize valid partial media if possible; show exact recovered duration/scope. If recovery fails, say so; never auto-resume |
| Account changed / lease expired | Verify on iPhone; old queue stays pinned to original owner, no private preview or model dispatch |
| Source deleted / exact version unavailable | Record unavailable or Connect iPhone; no replacement version and no fabricated empty source |
| Notification action denied / stale / offline | Leave reminder unchanged and state the reason; no fake completion |

## Implementation slices and gates

1. **Watch shell and original capture:** packaging, one-time account pairing, revocable offline binding, recorder coordination, durable original journal, interruption/low-disk recovery, semantic accessibility. Keep networking optional for a capture. Gate: native unit/state/file tests and Watch UI/build checks.
2. **Owned transfer and Recents:** checksum/UUID-bound file intake, persisted phone obligations, restart-safe receipts and service acknowledgment, truthful delivery states, original playback and bounded acknowledged-cache cleanup. Gate: paired physical Watch/iPhone tests, including termination during intake and duplicate receipts. A Simulator cannot validate `transferFile`.
3. **Fast entrances and lifecycle:** complication, Smart Stack, foreground Record intent, supported primary hand gesture, AOD and background recording; never route to another device's session. Gate: supported physical devices and OS/hardware discovery, measured latency, battery and wrist-down recording.
4. **Requested local reminders:** phone scheduling authority, contextual notification permission, generic Watch presentation, owner-bound exact-version fetch and acknowledged snooze/review actions. Gate: real notification delivery/routing, Focus, lock state and missing-target cases.
5. **Optional derived words and requested results:** separate future-capture transcription consent, per-original processing and derived display; then APNs result subscriptions and conversational voice review/send. Gate: real provider and remote delivery evidence, separately from shell/simulator evidence.

No cloud/service migration, provider change, APNs rollout, DNS change or new Apple entitlement is performed by this design PR. Reuse current iOS/service modules where applicable; verify deployment targets and watchOS API availability rather than assuming the latest SDK is already configured. Encoding/codec tuning, exact native module boundaries and measured storage budgets are builder decisions within these contracts.

## Acceptance checklist for implementation

- After permissions/setup, Ready → Recording → local receipt needs exactly two taps, without a hold, review, upload wait or ASR wait. Returning from an ordinary app/notification open never starts a mic.
- Instrument touch acknowledgment, actual recorder start and durable stop separately. Proposed targets: visual acknowledgment within 100 ms, warm start p95 within 500 ms, cold start p95 within 1.5 s, and local finalized receipt p95 within 500 ms for a typical short capture. These are targets, not measurements. Report device/OS/sample counts and thermal/background conditions.
- Finish remains usable during upload, offline and immediately after a previous receipt; no overlapping recorder, lost hit target or duplicated original from rapid taps.
- Record 12-second and five-minute synthetic samples with the phone out of range, then restore transfer. Compare original bytes/duration/identity across Watch, phone and service.
- Terminate/relaunch both apps around record stop, receiver file movement, phone journal commit, service commit and lost acknowledgment. Verify recovery and exact receipt scope; no age-deletion of pending originals.
- Interrupt with calls, Siri/audio contention, wrist-down, app switching and low battery/storage. Verify actual hardware behavior and recovered duration. Simulator screenshots do not establish these results.
- Test A→B account switch while disconnected, offline-binding expiry, late file/notification callbacks, logout and re-pair. No old original, preview, transcript or action reaches B.
- Enable future Watch transcription: one fresh synthetic capture may be sent to the named provider; old originals remain unprocessed. Opt out and recovered files never automatically dispatch.
- Test local reminder on locked/unlocked iPhone and Watch, Focus, denied permission, unavailable source/version, stale/duplicate actions and phone disconnection. No duplicate scheduler, private preview or completion without acknowledgment.
- Check smallest supported Watch, a regular size and Ultra where applicable, largest supported Dynamic Type, VoiceOver, Reduce Motion, high contrast, AOD and long English/Chinese derived content. Do not claim universal ergonomics from a browser design.
- In a small usability pass, ask people to capture while walking and return from a reminder; measure taps, missed stops, save-scope comprehension and accidental starts. Usability feedback supplements technical evidence.

## Source-grounded platform constraints

Primary Apple sources consulted November 5, 2026:

- [Designing for watchOS](https://developer.apple.com/design/human-interface-guidelines/designing-for-watchos): focused, glanceable tasks, shallow navigation and Crown scrolling.
- [transferFile](https://developer.apple.com/documentation/watchconnectivity/wcsession/transferfile(_:metadata:)): asynchronous, system-scheduled transfer; paired-device testing required.
- [Receiving a transferred file](https://developer.apple.com/documentation/watchconnectivity/wcsessiondelegate/session(_:didreceive:)): incoming temporary files must be secured synchronously before the callback returns.
- [Transferring data with Watch Connectivity](https://developer.apple.com/documentation/watchconnectivity/transferring-data-with-watch-connectivity): context replacement versus queued event delivery, reachability and suspension differences.
- [Enabling the double-tap gesture](https://developer.apple.com/documentation/watchos-apps/enabling-double-tap): one visible primary action and hardware/OS constraints.
- [Background audio sessions](https://developer.apple.com/documentation/watchkit/enabling-background-sessions) and [recording category](https://developer.apple.com/documentation/avfaudio/avaudiosession/category-swift.struct/record): foreground initiation and background/audio configuration; hardware behavior remains an acceptance gate.
- [Notifications on Apple Watch](https://support.apple.com/en-gb/108369): device routing, privacy and mirroring constraints.

## Design verification and delivery status

Source review and the synthetic visual/interaction checks are recorded in the linked PR. No original private records, production account, model, ASR, microphone or notification service was used. The resource-pause marker was preserved; no iOS/Watch build or Simulator run is part of this design task.

An editable Figma file was attempted, but Watch library imports were denied, a component font-property operation failed, and the Starter-plan MCP call limit then prevented completion. That canvas is not a completed deliverable. The deterministic local HTML is the review source and has no external runtime dependencies. Its icon sources and upstream license are in [icons.json](../../../design/watch/icons.json) and [lucide-LICENSE.txt](../../../design/watch/lucide-LICENSE.txt), pinned to Lucide revision `91a1359b5ea235f620ba3a9682015ab8d6ada3af`.

The [overview PNG](../../../design/watch/overview.png) was rendered offline and visually inspected. It uses static Arial as an illustration stand-in because the available canvas renderer mishandled the Mac's variable SF files; HTML/native typography remains platform system/SF Compact. The browser's protocol policy rejected local `file:` navigation. No browser workaround was attempted, and no browser layout/interaction acceptance is claimed.

Completed local checks: `npm run check`, extracted HTML JavaScript syntax and 21 synthetic state/artifact assertions in a DOM stub. Those checks cover the two-tap path, active-recording route guard, three receipt levels, offline receipt prevention, interruption, failed local-save recovery and reminder/result state transitions. Independent builder review found two important gaps: new routes interrupting active capture, and a timed receipt swapping the recording target. Both were corrected above and in the prototype; the follow-up found no remaining important planning gaps. These are design/source checks, not runtime acceptance.
