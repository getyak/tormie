# Native login and Mori v8 continuity

> Historical record, recovered November 8, 2026. This document preserves its original dated plan or delivery claims. Tasks, architecture assumptions and verification counts below describe that earlier iteration; the [current decisions](decisions.md) and current implementation take precedence.

Status: local implementation and simulator review. No public release, provider configuration or physical-device acceptance is included.

The owner confirmed Mori iOS v8 as the layout reference. The connected workspace now retains its single companion header, date-grouped compact cards, horizontal records/conversation pages and floating three-control capture dock. It uses the existing service, originals, session and recovery model. The earlier conventional bottom-tab shell was an intermediate iteration and is superseded.

## Changed Swift files

| File | Responsibility |
| --- | --- |
| `apps/ios/LiveWorkspace.swift` | Configured-only sign-in methods, folded email form, shared state templates, login motion, system page shell, compact cards, scroll-driven dock and conversation input |
| `apps/ios/NativeOAuth.swift` | Apple's system `ASAuthorizationAppleIDButton`, press feedback and the existing server-mediated OAuth flow |
| `apps/ios/LiveSheets.swift` | Quiet account/help surfaces, consistent recovery states, lighter capture presentation and direct access to the existing attachment picker |
| `apps/ios/TormieCompanion.swift` | One finite state-entry response; no repeated decoration |
| `apps/ios/WorkspaceStore.swift` | Initial load versus empty-result presentation, refresh coalescing and retry status |

## Motion contract

| Event | Configured timing | Treatment |
| --- | --- | --- |
| Login companion | 0 ms delay + 240 ms spring | Opacity and 12 pt vertical offset |
| Login title | 100 ms delay + 240 ms spring | Same spring, zero bounce |
| Login form | 200 ms delay + 240 ms spring | Same spring, zero bounce |
| Login handoff | 240 ms spring | Opacity and 4 pt blur; no artificial wait |
| Press | 180 ms spring | Scale 1 to 0.98 and light impact feedback |
| Dock | Existing 32 pt forward / 16 pt reverse scroll policy; restore 1.1 s after idle | 300 ms spring, bounce 0.08; native glass morph |
| Pages, lists and menus | System defaults | Native page container and context menus |
| Reduce Motion | 160 ms login fade | No custom offset, scale, blur or dock movement |

SwiftUI `Spring(duration: 0.24, bounce: 0).settlingDuration` returned 0.4 s on the installed SDK. The entrance groups therefore settle at approximately 400 / 500 / 600 ms, within the requested 0.7 s budget. This is a framework calculation, separate from physical-device frame-time measurement. Press settling computed to 0.3 s.

## Presentation boundaries

Unconfigured OAuth is absent. Login contains no service address, debug mode, legal footer or default account-merging explanation. Linking information remains inside intentional sign-in help. Apple uses the system-rendered button while retaining the existing one-use-code exchange; no new credential flow was introduced. See [Apple's button guidance](https://developer.apple.com/documentation/signinwithapple/displaying-sign-in-with-apple-buttons-in-your-app).

Card taps create unsent exact-version references. Context menus retain full-original/version inspection and copying. No prototype pinning, Skills, Memory, fake waveform or automatic historical feedback is imported. Attachment summaries use actual file metadata. Body text uses semantic platform styles; at accessibility text sizes the dock uses named icon controls to retain its three-part layout. SF Symbols in fixed-size controls have bounded scaling.

Source references, transcripts, original media, later AI messages and human edits remain separate. Screenshot fixtures contain only synthetic records; no owner archive or credentials were used. Screenshots and the temporary HTTP fixture remain outside Git.

## Verification record

Native core, cache/account, HTTP, sync and audio-recovery tests passed 77 checks with zero failures. Simulator compilation and `npm run check` passed during this work. The visual review covers configured/unconfigured sign-in, expanded email, connection and credential errors, retry/loading, empty screens, maximum accessibility text with a keyboard, and the Mori-based populated workspace. Final interactions and any remaining limitations are recorded with the external screenshot comparison artifact.

Real Apple/Google completion, physical haptics, VoiceOver speech, real recording and broader device/network acceptance remain unverified. A successful simulator build does not establish those boundaries.

The isolated simulator review exercised the named reference action and removal, confirmed the “version 1 · not sent” state without adding a message, and reopened the full original. The final populated layout and maximum-text keyboard screenshots use the confirmed Mori page shell. The default simulator application was built and installed without opening or capturing its private workspace.

## Liquid Glass reading controls follow-up

The owner requested native glass for all three capture controls and the compact microphone state, with reading-driven top navigation hiding. All capture controls now share one `GlassEffectContainer`, stable glass identities and native matched-geometry transitions. Voice uses tinted glass without an opaque green background. Records scroll underneath the floating controls; a constant 88 pt scroll-content margin keeps the final original reachable above them.

The top navigation hides with a 200 ms transition while browsing records and restores on reverse movement or after returning to the top. It remains hidden when reading stops farther down the feed; the capture dock independently restores after 1.1 seconds. Layout/inset/content-size changes and rubber-band travel do not count toward the collapse thresholds. Unobserved reference storage accumulates gesture travel; SwiftUI state changes only when visible controls cross a threshold.

Reduce Motion keeps the top navigation visible and disables custom glass morphing. VoiceOver keeps every control visible so the focused action cannot disappear. All three controls retain at least 52 pt hit areas. Native glass handles the system transparency/contrast preferences. No capture, authentication, sync or model capability was added.

The expanded native-glass surface was inspected in the connected simulator with synthetic content. An isolated temporary build also rendered the collapsed state and recorded its native transition by invoking the existing policies once. This is a named-state preview, **not a verified physical drag**. Computer-use drag/wheel attempts did not reliably reach the simulator; gesture feel, reverse scrolling and the toolbar transition during an actual drag remain device acceptance items. No diagnostic logging or forced-state entry point is present in the repository client.

Native checks now pass **93/93**, including 16 additional cases for inset/viewport changes, async content growth, finite values, rubber-band filtering, accumulated travel and reverse restoration. The SwiftUI simulator build passes. Changed implementation files for this follow-up: `LiveWorkspace.swift`, `InteractionCore.swift`, and `Tests/CoreTests.swift`.

The subsequent title refinement removes the chevron and the two page-indicator strokes. The header now uses one centered 26 pt companion mark and semantic semibold Tormie title. Its existing account action and spoken page context remain, with a 44 pt minimum hit area. No navigation or service capability changed.

## Conversation entry and media continuation

Both horizontal paging and explicit selection retain the system page transition. Each page now owns its bottom controls, avoiding a whole-pager resize when the conversation composer replaces the capture dock. Every existing reference action selects the conversation, including a repeated exact version or selection from original details. It remains an unsent source until an explicit message save.

Record cards, draft references and message sources show actual authenticated image previews in fixed-size slots. Image arrival fades over 180 ms rather than changing the row height. Draft-reference changes use a 240 ms zero-bounce spring (160 ms opacity under Reduce Motion). Opening a source uses a native zoom with message-specific or draft-specific identities; Reduce Motion keeps ordinary sheet presentation. Video/audio preparation and full-original export remain explicit and have stable placeholder areas.

The preview pipeline streams at most 8 MiB, rejects redirects/non-image responses/invalid data, verifies supplied SHA-256, and downsamples with orientation to at most 1200 px. A 16 MiB LRU cache stores only thumbnail bytes, keyed by canonical account origin/UUID and asset metadata. Selected exact-version media and up to 32 just-sent source descriptors are memory-only; no asset is added to the wire source or model payload. Later versions cannot supply pictures to an earlier quote. Async detail requests also check owner/generation and selection identity before updating the screen.

Chat reading uses native scroll positioning with separate initial/alignment/size-change behavior. New output follows only when the reader is already following. Loading older messages restores the former anchor only after a real prepend and while account, page and user interaction revision are unchanged. Media errors keep their slots and provide recovery in the source view.

Checks for this continuation: **157 native checks passed** (32 interaction, 17 live core, 29 actual synthetic HTTP, 48 sync/reference/send, 11 audio recovery and 20 media-core checks), **149 Node checks passed**, and simulator compilation/source checks passed. Source/flow screenshots and their gesture limitations are recorded in the external artifact. Synthetic assistant samples are prewritten fixture content, not measured provider output.

The local message-save phase now prevents duplicate taps. A completed save clears only the draft and reference it actually saved; new typing or a newly selected reference remains. Send is released before network synchronization, so an offline connection does not prevent composing another message.

Simulator screenshots show the actual picture in the conversation source card, a not-sent draft image, the full source image, a delayed loading slot and the failure/reload state. The named-flow console trace confirms selection revision 0→1, the observer receiving it, and page 0→1 without a write-back to 0. This establishes the programmatic data/UI path, not physical touch acceptance.

| Follow-up SwiftUI file | Result |
| --- | --- |
| `LiveWorkspace.swift` | Stable per-page controls, reference routing, reading position, media cards and native source zoom |
| `LiveMedia.swift` | Fixed-size, owner-keyed image presentation and short load/failure states |
| `LiveSheets.swift` | Exact-version source media, recoverable image loading and explicit original preparation |

`MediaPreviewCore.swift`, `ServiceClient.swift` and `WorkspaceStore.swift` own bounded decoding/transport and local reference state. Native build/test commands include the new media modules. Wire and persisted source contracts remain unchanged.
