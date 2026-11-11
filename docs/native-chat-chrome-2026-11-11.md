# Native chat input and menu refinement

Status: local visual correction, based on the native multi-Agent branch at `69aba36`. Distribution is separate.

The supplied iPhone screenshot showed a visually disconnected multiline input inside a heavy floating composer and a workspace menu tall enough to clip its final action.

The composer now uses an explicitly plain text field with a hidden scroll background, one white rounded surface, a faint border and a small shadow. Attachment and Emoji controls retain their 44 pt targets; the attachment button no longer adds another circular background. Small horizontal spacing adjustments leave more room for writing. Large text retains the existing stacked controls. Draft ownership, quoted sources, Emoji insertion, voice gestures and Send behavior are unchanged.

The workspace menu groups existing capture actions under **New record**, and Agent switching/settings under **Agent**. Navigation, unsent captures, App settings and Refresh remain available. Those menu shortcuts take one extra tap; chat attachments and the center Agent picker remain direct entries.

## Verification

- Existing host-native composer checks: 87 passed, zero failures.
- Existing host-native Emoji checks: 107 passed, zero failures.
- Whitespace check passed.
- iPhone-only Xcode Simulator app build passed. A temporary verification project outside Git uses the same app sources/resources and excludes the Watch and extension targets. The full workspace build is blocked by the missing watchOS Simulator runtime on this Mac; that build is not claimed as passing.
- Fresh dedicated QA server identity and native account checks passed, reusing the existing test session.
- Simulator inspection passed for the idle composer, three-line synthetic draft, Emoji insertion and `accessibility-extra-large` input layout. The field and action row stay separate at the larger size; attachment, Emoji, expand and Send targets remain 44 pt and on-screen. The default text size was restored afterward.
- The main menu displays all five entries, including Refresh, without clipping. The New record submenu opens correctly. Existing App settings remains reachable through the same QA account-navigation path.
- Only a synthetic unsent draft body was used for input inspection, then removed while retaining its pre-existing reply quote. No message was sent. Software-keyboard avoidance, physical keyboard/IME behavior and whole-app accessibility were not accepted by these checks.
- The service briefly became unreachable during input inspection; the app displayed its existing recovery banner. This correction does not establish network/service availability or online sending acceptance.

Local evidence is retained outside Git under `~/.codex/outputs/tormie-chat-polish-20261111/`. No live message, model or transcription request is needed for this correction. Physical-device, VoiceOver speech and TestFlight acceptance are separate.
