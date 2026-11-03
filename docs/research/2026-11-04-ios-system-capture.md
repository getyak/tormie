# iOS system capture and attention research

Date: November 4, 2026, Asia/Shanghai. Issue: [GET-379](https://linear.app/getyak/issue/GET-379/design-faster-ios-capture-quiet-notifications-and-live-activities).

Status: research and agent recommendation. No native integration, notification permission, indexing, provider call or deployment is implemented by this document. The proposed experience is in the [design specification](../superpowers/specs/2026-11-04-ios-system-capture-design.md).

## Method and evidence boundary

1. Inspect current remote `main` at `01c67c1` after fetching, including the live entry point, capture lifecycle, local journals, release capabilities and API contract.
2. Consult current Apple HIG, framework documentation and Apple Support. Check API availability in Apple's documentation metadata rather than inferring it from a recent article's date.
3. Compare first-party documentation from Drafts, Just Press Record and Bear for concrete interaction patterns. These are documented capabilities, not hands-on product benchmarks.
4. Derive a Tormie-specific proposal, identify engineering dependencies and specify acceptance work. No user interviews, physical-device trials or measured improvement are claimed.

The repository currently builds for iOS 26.0 (`apps/ios/build.sh`). Apple documentation also includes newer platform material; this proposal uses capabilities available to that existing target. Newer App Intents schemas and additional platform coverage are follow-ups, not a reason to raise the deployment target.

## What exists today

| Surface | Owning source at the inspected baseline | Observation |
| --- | --- | --- |
| Live application | [TormieReleaseApp.swift](../../apps/ios/TormieReleaseApp.swift), [LiveWorkspace.swift](../../apps/ios/LiveWorkspace.swift) | Connected workspace; original records and conversation remain distinct. No general capture deep-link router is present. |
| In-app entry | [NativeCaptureCore.swift](../../apps/ios/NativeCaptureCore.swift), [NativeCaptureControls.swift](../../apps/ios/NativeCaptureControls.swift) | Three configurable slots, Write / Voice / Add by default. Side-slot taps retain their actions; holds share the recording gesture. |
| Voice lifecycle | [VoiceCapture.swift](../../apps/ios/VoiceCapture.swift), [LiveWorkspace.swift](../../apps/ios/LiveWorkspace.swift) | Actual microphone stream, owner-bound original file and optional device-only captions. Scene inactivity/navigation currently stops recording. Audio interruption also stops it. |
| Recovery and delivery | [AudioDraftStore.swift](../../apps/ios/AudioDraftStore.swift), [CaptureDelivery.swift](../../apps/ios/CaptureDelivery.swift), [WorkspaceStore.swift](../../apps/ios/WorkspaceStore.swift) | Durable drafts, account/service identity, queued delivery and five-second Undo. A timestamp alone does not prove remote storage. |
| URL registration | [Release/Info.plist](../../apps/ios/Release/Info.plist), [NativeOAuth.swift](../../apps/ios/NativeOAuth.swift) | `tormie` scheme supports the authentication callback. Scheme registration is not evidence that capture URLs work. |
| System integration | Swift source search; [release entitlements](../../apps/ios/Release/Tormie.entitlements), [release plist](../../apps/ios/Release/Info.plist) | No App Intents, App Shortcuts, WidgetKit/ControlWidget/ActivityKit or Share extension implementation found. No Live Activities flag, background-audio mode, App Group or APNs entitlement is declared. |
| Notifications/service | `apps/ios` and `server` source search; [API v1](../api-v1.md) | No user notification delivery or APNs device registration pipeline found. Current Agent schedules are a separate, paused-by-default feature. |

The current [capture delivery record](../native-capture-2026-11-03.md) supersedes earlier descriptions of Finish opening a review sheet. Preserve its direct queue and Undo semantics when designing additional capture routes. Ongoing voice changes are tracked separately in GET-376; this audit does not claim to inspect that branch's unmerged behavior.

## Platform findings and implications

### Actions are the reusable foundation

App Intents expose structured app actions to Siri, Shortcuts, Spotlight and other system experiences. Tormie should begin with capture actions rather than publishing its whole record graph. [Apple: App Intents](https://developer.apple.com/documentation/appintents)

For the current iOS 26 target, use `supportedModes` to specify foreground/background execution. `openAppWhenRun` is deprecated at iOS 26; older examples should not become the new architecture. Apple's documentation metadata identifies `supportedModes` as introduced in 26.0. [Apple: supportedModes](https://developer.apple.com/documentation/appintents/appintent/supportedmodes), [deprecated property](https://developer.apple.com/documentation/appintents/appintent/openappwhenrun-475kn)

App Intent authentication is a deliberate policy: the default permits execution while locked. Choose authentication for Tormie's actions explicitly rather than relying on that default. Device authentication and a valid Tormie workspace session are separate checks. [Apple: authenticationPolicy](https://developer.apple.com/documentation/appintents/appintent/authenticationpolicy), [authentication choices](https://developer.apple.com/documentation/appintents/intentauthenticationpolicy)

### Controls, widgets and hardware are different entry points

WidgetKit controls can run an action or open a specific app view from Control Center, the Lock Screen or the Action button. App-opening control intents need appropriate membership in both app and extension targets. [Apple: creating controls](https://developer.apple.com/documentation/widgetkit/creating-controls-to-perform-actions-across-the-system)

Users configure the Action button on supported hardware to run a shortcut. Back Tap can also run a shortcut; NFC, Focus and other personal-automation triggers are user-configured system features. These do not require Tormie to invent its own automation engine. [Apple: Action button](https://support.apple.com/guide/shortcuts/apdfea15680b/ios), [Back Tap](https://support.apple.com/guide/iphone/iphaa57e7885/ios), [automation triggers](https://support.apple.com/guide/shortcuts/setting-triggers-apde31e9638b/ios)

Widgets are glanceable entry points, not editable miniature applications. Interactive widgets and Live Activities use intents; their locked-device interactions can require authentication. Use a link for navigation rather than an action button that only opens the app. [Apple: widget and Live Activity interactivity](https://developer.apple.com/documentation/widgetkit/adding-interactivity-to-widgets-and-live-activities)

Support tinted, clear and accented rendering, not just the app's current light palette. A system surface can appear on other devices; data-protection/redaction choices matter independently of in-app presentation. [Apple: accented rendering and Liquid Glass](https://developer.apple.com/documentation/widgetkit/optimizing-your-widget-for-accented-rendering-mode-and-liquid-glass), [widget privacy](https://developer.apple.com/documentation/widgetkit/creating-a-widget-extension)

### Live Activities need a real ongoing session

Apple recommends finite tasks, concise status, minimal essential controls and direct contextual reopening. Support compact, minimal, expanded and Lock Screen presentations; account for system appearances beyond the originating phone. Avoid private content and duplicate alerts. This supports a recording-session design, with one primary action, rather than an always-present companion or capture launcher. [Apple: Live Activities HIG](https://developer.apple.com/design/human-interface-guidelines/live-activities)

`AudioRecordingIntent` is available from iOS 18 according to Apple's metadata. Recording initiated through it must have an active Live Activity throughout recording; without one, recording stops. This is a prerequisite, not decoration. [Apple: AudioRecordingIntent](https://developer.apple.com/documentation/appintents/audiorecordingintent)

Background recording additionally requires an appropriate audio session and the `audio` background mode. Calls and other nonmixable sessions can still interrupt it. Adding ActivityKit does not itself establish a working recording engine. [Apple: recording audio session category](https://developer.apple.com/documentation/avfaudio/avaudiosession/category-swift.struct/record)

A Live Activity cannot independently fetch network data. Its static and dynamic payload has a combined 4 KB limit, and its active lifetime is bounded, normally to eight hours. App execution or ActivityKit push updates supply new state. A dismissed activity is not, by itself, cancellation of the underlying task. [Apple: displaying live data](https://developer.apple.com/documentation/activitykit/displaying-live-data-with-live-activities)

Check Live Activity availability separately from notification authorization. A user can disable Live Activities in Settings. Remote ActivityKit updates require a distinct APNs integration, so a future remote transcription result cannot rely on today's polling loop while the app is suspended. [Apple: ActivityAuthorizationInfo](https://developer.apple.com/documentation/activitykit/activityauthorizationinfo), [ActivityKit push updates](https://developer.apple.com/documentation/activitykit/starting-and-updating-live-activities-with-activitykit-push-notifications)

### Notifications spend attention

Apple's guidance emphasizes timely value, concise content, privacy and avoiding repeated notifications. Foreground updates should fit the current interface. Actions should perform useful work; tapping the notification already opens its context. This supports requested reminders and requested results rather than capture-success pushes. [Apple: Notifications HIG](https://developer.apple.com/design/human-interface-guidelines/notifications)

Request permission in context and inspect current settings before scheduling. Provisional delivery is technically available but is not the recommended Tormie default. [Apple: notification authorization](https://developer.apple.com/documentation/usernotifications/asking-permission-to-use-notifications)

Time Sensitive notifications may bypass Focus/Summary subject to user settings. Ordinary capture, AI replies and journaling prompts do not justify this category. [Apple: managing notifications](https://developer.apple.com/design/human-interface-guidelines/managing-notifications), [timeSensitive](https://developer.apple.com/documentation/usernotifications/unnotificationinterruptionlevel/timesensitive)

### Sharing needs durable staging, not a fragile network request

A Share extension runs separately. Shared-container access must be coordinated; extension background transfers require a valid shared container/session configuration. Prefer a durable, owner-bound local receipt before returning control to the source app. [Apple: extension data sharing](https://developer.apple.com/library/archive/documentation/General/Conceptual/ExtensibilityPG/ExtensionScenarios.html), [sharedContainerIdentifier](https://developer.apple.com/documentation/foundation/urlsessionconfiguration/sharedcontaineridentifier)

### Some attractive channels have poor fit

Core Spotlight indexing creates another on-device searchable representation that must track edits and deletions. Start by exposing capture/search actions; defer private-record indexing until there is explicit opt-in, redaction and account-cleanup acceptance. [Apple: Spotlight indexing](https://developer.apple.com/documentation/corespotlight/adding-your-app-s-content-to-spotlight-indexes), [searchable items](https://developer.apple.com/documentation/corespotlight/cssearchableitem)

A custom keyboard cannot access the microphone and speaker, so a Tormie keyboard is a poor first investment for voice capture. [Apple: custom keyboard access](https://developer.apple.com/documentation/uikit/configuring-open-access-for-a-custom-keyboard)

LockedCameraCapture is a camera-specific extension with distinct temporary storage and security restrictions, including no network or App Group access. It is not a generic way to run Tormie's recorder on a locked phone. [Apple: Lock Screen camera capture](https://developer.apple.com/documentation/lockedcameracapture/creating-a-camera-experience-for-the-lock-screen)

## Comparative patterns

| Product / documented evidence | Useful pattern | Tormie adaptation |
| --- | --- | --- |
| [Drafts widgets](https://docs.getdrafts.com/docs/extensions/widgets) | Configurable commands are reused across Home/Lock Screen widgets and controls. | A small consistent action vocabulary; avoid a gallery of unrelated shortcuts. |
| [Drafts release notes](https://docs.getdrafts.com/changelog/) | Separates simple text capture from full creation with more parameters. | A low-friction Capture Text intent plus an intentional editor; advanced tagging stays optional. |
| [Just Press Record](https://www.openplanetsoftware.com/just-press-record/) | Documents one-tap entry, background recording and a Watch-specific capture experience. | Measure actual time to microphone readiness and make recording status dependable; independent Watch capture is a later project. |
| [Bear Share extension](https://bear.app/faq/ios-app-extension/) | Previews incoming text, links, photos and files before saving, with optional source-link capture. | Keep shared originals/source URL visible; Save creates a record, with analysis a separate action. |

These examples support interaction hypotheses, not a market ranking. No claim about their real-device latency, privacy implementation or superiority is made.

## Recommendation and alternatives

| Approach | Strength | Tradeoff | Recommendation |
| --- | --- | --- | --- |
| Add a prominent island/notification layer first | Immediately noticeable | Current recording ends on inactivity; weak capture access; more interruption | Do not lead with this. |
| Shared capture actions, then system entries, then recording continuity | Reduces the path to capture while preserving original/recovery rules | Requires a shared coordinator, extension packaging and separate device acceptance | Recommended proposal. |
| Build every channel together, including Watch, keyboard and bots | Broad reach | Several new products, account surfaces and recovery paths; little evidence of demand | Defer until the first channels are measured. |

Prioritize typed capture/actions and capture-opening controls first; build Share extension next; gate recording Live Activities on background-session recovery; introduce notifications after users can explicitly request a reminder/result. The [design specification](../superpowers/specs/2026-11-04-ios-system-capture-design.md) defines the flows, priorities and validation gates.

## Research limits

API documentation was checked on the date above, including availability metadata for `AudioRecordingIntent`, `supportedModes` and authentication. It is not proof that the installed signing/build pipeline packages new extensions correctly. Current code was inspected, not changed or launched. No private record was opened, indexed, sent to a model or used in an illustration. The active host incident pause was preserved; no Simulator, audio session or resident service was started for this research.
