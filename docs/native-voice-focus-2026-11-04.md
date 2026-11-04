# Focused voice capture and record actions

Status: GET-386 implementation is available in draft [PR #26](https://github.com/getyak/tormie/pull/26), source `72b6fdd`. No merge, Simulator build/UI acceptance, service activation or TestFlight publication is claimed.

## Behavior

The bottom capture dock, standalone voice sheet and conversation voice sheet reuse one recording module. The recorder floats on native Liquid Glass with a solid reduced-transparency fallback. A tapered history of actual microphone power, restrained status/timer and visible live words give feedback. Send/Cancel live outside scrolling content; large accessibility text stacks them. Live Doubao speech-to-text defaults on when no explicit preference exists; an explicit opt-out remains respected. The visible control names Doubao and describes microphone streaming in its accessibility hint. Recognition remains bilingual and model-selected. A live-preview failure offers a small retry, preserving all words recognized before the restarted stream. Original audio remains independent of live text and final provider transcription.

Record cards and sent conversation attachments show recognized text first, followed by a compact player with real seeking/duration/loading/error states. There is no Transcript disclosure. Provenance remains in original/version inspection. A failed saved transcription uses quiet inline progress/retry. Retry ownership and request identity belong to the workspace's account and exact source version, so a second presentation cannot issue another request while the first is running. A reopened preview observes the same progress and successful new text version.

Holding anywhere on the card opens its focused reading/action surface. The explicit ellipsis opens the same surface. Full text has no Show more and scrolls separately from the actions. Share, Copy, Edit, Reference and Original remain reachable. The underlying feed/pager/chrome do not receive input or accessibility focus until it closes. Close, outside tap and accessibility escape dismiss it; account/navigation/scene changes release focus. System sharing is owned by the workspace rather than the focused view. An exported audio file is retained through the Activity controller's lifetime and cleaned afterward, including cancellation. Sharing opens system choices and does not itself send a message.

## Design and implementation

- [Design choices and boundaries](superpowers/specs/2026-11-04-voice-focus-design.md)
- [Implementation plan](superpowers/plans/2026-11-04-voice-focus.md)
- Apple guidance: [custom Liquid Glass](https://developer.apple.com/documentation/SwiftUI/Applying-Liquid-Glass-to-custom-views), [context menus](https://developer.apple.com/design/human-interface-guidelines/context-menus).

## Evidence and remaining gates

Evidence is limited to the named source and host checks. The incident-owned `.agent-pause` remains intact. No local full app build, Simulator execution, private account access, actual microphone capture, new real provider call, service restart or distribution has been substituted for that gate.

- Repository source/resource/document validation passed, including the final design/evidence links.
- New live-text continuation regression was observed failing before implementation. All **16** live-caption host checks then passed, including partial replacement, Unicode and preservation across restarts.
- New shared-retry regression was observed failing before implementation. All **11** host/loopback HTTP checks then passed: shared progress/failure, no duplicate request, stable identity across reopened presentations, successful new version and rejected late sign-out response. No provider is called.
- Audit-runner unit checks: **5 passed**, with mocked pause/identity/preflight state. Their sample exception text is test data, not authorization for this work.
- Initial incomplete-source SDK type checking failed on missing dependencies. Complete-source type checking then identified an oversized SwiftUI workspace expression; presentation/observer composition was split into bounded view expressions. The final complete production Swift source set and synthetic QA host passed type checking against the iOS 26 Simulator SDK. This is source type checking, with no app build, resource/signing validation or Simulator launch.
- Independent source review found and led to fixes for retry ownership, lost words after live-text restart and short audio-share file lifetime. Review produced no build/device evidence.
- Updated/new UI cases cover text/metadata holds, full text, sharing/editing, Unicode/huge records and synthetic recorder presentation. Dedicated accessibility-size injection reaches stacked controls, unlike the older `.xxxLarge` fixture. These cases are written and not yet executed. The recorder fixture starts no microphone, network socket, ASR or private account.

Full native tests, optimized Simulator build/rendered UI, physical audio/VoiceOver/haptics/frame pacing, latest applicable hosted CI and native distribution remain distinct unverified gates. GET-386 stays open until its acceptance is actually complete.

## Hosted gate and current handoff

Both workflows for source `72b6fdd` completed without starting a job: [service/Web](https://github.com/getyak/tormie/actions/runs/41770666411) and [native interaction](https://github.com/getyak/tormie/actions/runs/41770666380). Their failure annotations state that recent account payments failed or the spending limit needs increasing. This is a platform gate, not a test failure or a hosted test success. No billing, branch protection or check status was altered.

GET-386 remains In Progress with `need human`. The current chat has an explicit pending request for a one-run serialized local build/Simulator exception while retaining the shared incident pause. No exception has been assumed. The registered local evidence directory is `/private/tmp/ai-test-GET-386.D2redY`; it retains host logs, source type-check attempts, the synthetic retry cache and exact CI annotations. Keep this worktree and evidence while acceptance remains open.
