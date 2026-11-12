# Native iOS Agent selection

The Conversation title now selects an account-owned Agent through a native sheet. The existing Notes/Conversation pager, floating header, held-voice input, original-media delivery, source inspection and expanded draft editor remain the application interface. Agent settings open the selected Agent's existing space. This replaces the rejected standalone mobile navigation mockup as the implementation direction.

## State and delivery

Each Agent keeps its own conversation history, older-page cursor, exact local draft, references, attachments and image-understanding choice. A queued send freezes both Agent and conversation before persistence or network work. Retries reuse the original bytes and request identity. Historical queues without routing still belong to the primary Tormie conversation. Secondary caches never replace the primary conversation identity or the account's global synchronization cursor.

Partial replies, pending rows, tool approvals and request-specific failures appear only in their owning conversation. A rejected send keeps its conversation in order while another Agent’s eligible messages can still progress. Recovery rows show only the current conversation’s message drafts and identify their retained recipient. Authentication, connection, service and device-storage failures retain account-wide handling. Account handoff retires the old composer before waiting, preserves its immutable checkpoint and closes admission until the next draft is ready. A selection fetch resolves an owned conversation before changing the usable composer; failed or canceled selection leaves it intact. Delayed imports and callbacks check both account and conversation.

The Agent directory comes from the same shared account service used by desktop clients. Local Mac Pi profiles do not have a shared-service host binding in the current implementation, and are not presented as callable mobile Agents. This change does not add computer registration or remote execution.

## Native acceptance

The dedicated iPhone 17 Pro Agent QA Simulator used the registered service and test identity. Server and native account checks passed with the existing Keychain session. Two newly created, synthetic shared-service profiles, Research QA and Reading QA, provided isolated empty conversations for interaction acceptance. No imported note content or live AI, vision or transcription request was used.

Observed in the actual SwiftUI app:

- The native Agent sheet lists the three shared profiles and marks the selected one.
- Selecting either synthetic Agent updates the original Conversation title and composer identity.
- Typing separate unsent drafts, switching between the two Agents, and returning restores the exact corresponding text.
- Agent settings opens the selected synthetic profile's existing Agent Space.
- A fresh App relaunch restores the test login, selected Agent and exact unsent draft.

The header icons and accessibility-large Agent sheet were visually inspected in Simulator. Names, checkmarks and settings fit without horizontal clipping; the system text size was restored afterward. The final integrated suite and post-review build passed as recorded below. Physical iPhone input, microphone hardware and computer-host execution are outside this acceptance.

## Final verification

Production code was frozen at `669ca80`; `e495bac` adds only the missing synthetic session/origin to an existing source-reselection test fixture, preserving its assertions. The source hashes remained unchanged throughout the final complete run.

- `bash apps/ios/test.sh` completed with exit 0. Its 39 numeric check summaries report **1,120 checks**, each with zero failures, through the final record-tag scope suite. This includes 105 Agent-controller checks, 24 Agent-core checks, 59 sync checks, 21 session-boundary checks, the unchanged five chat account-boundary checks, and the existing media/composer/voice/Agent/tag regressions.
- The standard Xcode iPhone Simulator build completed with exit 0 after the production freeze. Registered preparation preserved linked Keychain entitlements; fresh server and native account verification reused the existing session.
- Final-build UI checks restored both exact synthetic drafts, exercised settings from the Conversation and Notes picker, verified the direct Notes title still opens Tormie, and returned to the same selected conversation without sending either draft. Accessibility-large rows fit; the original text-size preference was restored.
- One whole-feature review and one scoped final-fix review completed. All eight findings were addressed, including actual composed timeline rows, independent eligible queue heads, suspended account admission, unread-draft protection, recipient-labelled recovery, secondary refresh, explicit settings destinations and mixed sync ownership. No finding remains parked.
- `git diff --check` passed. No hosted-run success, physical-device behavior or live model/tool execution is inferred from these local checks.

The automatic QA startup monitor was restored after manual acceptance. Earlier interrupted runs and incomplete native preparations are not counted as passing verification.

## Build boundary

The local machine lacks a watchOS Simulator runtime. The ignored iPhone QA project omits only the Watch target; the shipping project specification is unchanged. The build uses the existing serialized Simulator session and standard Xcode linked Keychain entitlements, followed by registered build preparation and fresh native identity verification. No release, TestFlight upload, backend rollout or paid CI run is included.

Glass controls follow Apple's [custom-view guidance](https://developer.apple.com/documentation/SwiftUI/Applying-Liquid-Glass-to-custom-views). The existing menu/search symbols now precede the glass modifier so the foreground remains legible; accessibility text sizes use the large Agent-sheet detent.

## Native previews

![Existing Conversation header with current Agent](design/2026-11-11-native-agents/conversation-header.png)

![Native Agent picker](design/2026-11-11-native-agents/agents-picker.png)

![Native Agent sheet at an accessibility text size](design/2026-11-11-native-agents/agents-accessibility-text.png)
