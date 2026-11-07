# Native recording and card hold — 0.1.9

Status: published to the existing private internal TestFlight group, November 3, 2026. Source tag: `v0.1.9`; build: `1010`.

## Scope

This candidate starts from 0.1.8 and selectively ports the owner's November 3 recording-module and card-hold work. It retains the released reading chrome, native paging, card timestamps, Agent spaces, exact-version sources and account isolation. Other onboarding, tag, connection, Web and server changes in the older local checkout are excluded. No service update is required.

The microphone starts on touch-down. Other capture slots start after a 280 ms hold; short taps keep their configured shortcut. Recording opens a bottom panel with microphone status, elapsed time, actual input metering, Cancel and Finish. Release a hold for original-audio review; slide left to arm reversible cancellation or upward to lock hands-free recording. A microphone tap also locks recording. Finish opens review. Original saving and transcription remain separate deliberate actions.

The recording control stays mounted while the panel appears. Navigation/background stopping, permission-attempt cancellation and account-owned recovery remain in place. Accessibility text stacks the panel controls, and constrained height permits scrolling. Reduce Motion removes the panel's movement transition.

Holding a collapsed card expands its original in place. Holding an expanded card leaves it readable. The ellipsis menu, Show More/Collapse, double-tap editing and explicit accessibility actions remain available. The source port preserves 0.1.8's text-only tap recognizer rather than adding the older checkout's whole-card tap and tag interactions.

## Verification

The isolated candidate passed 362 Swift checks, three Python HTTP-fixture helper tests, all 306 repository tests, three internal-distribution checks, repository source checks and the simulator build. The initial test attempt lacked dependencies in the new checkout; after dependency installation both complete suites passed. A separate read-only review found no release-blocking issue.

Three functional simulator UI tests passed on a fresh, separate iPhone 17 Pro simulator: long-card hold/repeat hold/collapse, reading-header hiding and native paging, and Agent editing/settings. They use 5,000 generated originals on a disposable loopback service with AI disabled. No live product account or private record was accessed. The UI interactions did not start audio capture, save captured media or request transcription.

The first UI runs exposed keyboard-covered login taps and the system Save Password sheet; the test now uses the existing Next/Go focus path and dismisses that sheet. A separate failing reading check caught an integration regression: an outer hit-testing/accessibility modifier overrode the reading header's hidden state. Recording and reading conditions are now combined inside the existing header component. All three UI tests passed after this correction, alongside a fresh complete native suite and rebuilt simulator app. The earlier signed artifact was superseded before upload.

The final local Release archive and internal-only App Store Connect IPA export passed bundle/version, signature and excluded-prototype checks for 0.1.9/build 1010. The IPA is 11,034,659 bytes, SHA-256 `6984c4d2c3fc5954b8b0306df6ad732bb7f08e5d9e9da4dcc235d5995c4f1fbd`. Signing uses the existing installed profile and keychain-backed credentials, outside Git.

## Publication

Tag `v0.1.9` identifies source `7411d4921d2e5cb1993f098960476e580ccdc1e8` in [PR #16](https://github.com/getyak/tormie/pull/16), which remains open for source integration. Local upload succeeded without errors at 04:13:18 UTC. Independent readback at 04:24:28 UTC confirmed Apple `VALID`, audience `INTERNAL_ONLY`, existing Private Preview membership and internal state `IN_BETA_TESTING`. The committed English testing notes matched exactly. The internal group retains automatic distribution with no public link; no tester or external review was added.

The [tag workflow](https://github.com/getyak/tormie/actions/runs/41576567910) reserved sequence 10/build 1010 but executed no steps and received no runner because GitHub reported a payment/spending restriction. The existing local signing/upload path completed publication instead. No billing, protection, audience or private-service setting was changed.

Physical installation, microphone/speaker quality, finger feel, haptics, VoiceOver speech, external keyboard, maximum text with landscape and native OAuth remain unverified. New recording gestures were checked by the native policy suite; this release's simulator UI run does not claim microphone/pager gesture arbitration acceptance.
