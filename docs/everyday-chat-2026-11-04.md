# Everyday chat refinement — GET-389

Status: source implementation with local host and Simulator interaction evidence; publication is tracked separately in GET-391. Request began November 4; work continued November 5 (Asia/Shanghai). No deployment or distribution is implied.

## Five changes

1. **Return and scrolling.** Publish cached records before hidden-chat Markdown work. The hidden conversation mounts a lightweight placeholder until an owner/generation-checked, cancellable utility task warms at most 60 replies. Prepared record rows are flat and retain stable IDs. Automatic earlier-page requests require real downward travel near the loaded end; footer prefetch no longer initiates requests. Time grouping caches identity/timestamp/calendar keys so streamed text does not reparse every timestamp. Actual frame pacing remains unmeasured.
2. **Quiet conversation.** Remove per-bubble avatar/name/time/ellipsis, retain accessible authorship, use scaled callout body text. Center small date/time labels for the first message, a new day or a five-minute gap. Direction-gated UIKit left drag reveals time with resistance and spring return; right drag belongs to paging, vertical reading stays native, and Show time is an accessible alternative.
3. **Message actions and reactions.** Long press exposes Reply, Copy, Share text, Select, React and exact original/Memory sources. Selection shares in displayed causal order and temporarily replaces the composer. Default sharing includes message text or attachment filenames; it never appends hidden source quotes. User/assistant reactions remain separate, editable, owner-scoped metadata with typed set/remove actions and monotonic versions. Recent reactions include bounded target excerpts in the next intentional conversation request, including older targets; causal windows, source deletion and budgets remain enforced.
4. **Native attachments.** Both plus paths use native bottom sheets with Photos, Files and distinct Message/Write actions. Recent photo access is optional and respects limited/denied library access. System selection is deferred until panel dismissal. Selected record originals are staged durably before Save; caption changes persist to the account-bound draft. Photo preparation cancellation and account changes discard late results.
5. **Writing.** Keep the chat field and Send visible. Preserve a single visible Records writing entrance both when its configured shortcut is present and when the dock collapses. Capture drafts scroll at smaller sizes and retain attachment captions.

## Bounded Agent tool

`PUT /messages/:id/reaction` requires messages read/write. Interactive sessions write only the user actor; scoped Agent tokens additionally require agent:run and write only the assistant actor. The actor is determined by the service. The receipt freezes the action; a retry reads current message state rather than replaying an obsolete message snapshot. Reactions sync with a monotonic reaction_version.

`tormie_message_react` exposes that narrow action through MCP with all three scopes. The App model separately receives `react_to_current_message` only when a newly frozen request explicitly enables allow_reaction and the service advertises message_reactions. That tool has no target-ID parameter; it can only change the assistant's emoji/null on the current user message. One tool round and one tool-disabled continuation are allowed. Arguments are bounded and validated, provider reasoning is retained only transiently for protocol continuity, and reaction plus final reply commit in one transaction. Failure/cancellation does not leave a partial reaction. No record write, external tool or automatic model call follows from saving a user reaction.

Original message text and records are unchanged. Source provenance, explicit image consent, outbox recovery and account isolation remain distinct from reaction metadata.

## Independent review

Independent source review identified and led to fixes for hidden-original sharing, inaccessible selection, wrong sharing order, caption persistence, hidden-chat parsing, account-switch presentation cleanup, future-turn reaction leakage, inherited source deletion checks, stale receipt snapshots and input-budget edge cases.

| Area | Independent source-design pre-score after corrections | Runtime acceptance |
| --- | ---: | --- |
| Return and scrolling | 96 | Synthetic scrolling/reversal path passed; frame pacing unmeasured |
| Bubbles and time | 97 | Simulator conversation paths passed; physical/VoiceOver acceptance pending |
| Actions and reactions | 96 | Synthetic held-message, selection, reaction/edit/removal path passed |
| Attachments | 96 | Synthetic native panel path passed; actual Photos permissions remain separate |
| Writing entrance | 96 after keeping Write visible during collapse | Synthetic writing/keyboard/navigation paths passed |

These are design/code-review scores, not observed Simulator or device experience scores. The requested >95 runtime target is not yet accepted.

## Verification

- Bounded native host suites: 54 interaction/core, 10 timeline/share, 26 Markdown, 19 record-feed and 59 sync/staging checks passed (168 total, 0 failures). The new attachment regression initially reproduced a Swift Observation exclusivity crash; computing the draft snapshot before the observed write fixed it, and the same regression passed.
- Service/Agent host run: 159 tests, 158 passed, 1 skipped, 0 failed. This includes persisted reactions, actor/scope isolation, stale receipt retry, bounded native tool continuation, causal windows, source invalidation and near-budget optional feedback.
- `npm run check`, Swift parser checks and whitespace checks passed. These are not a Simulator app build.
- Existing UI cases were updated for native panels and long-press actions; a synthetic reaction/selection/removal case was added. They have not run locally.
- Resource audit: about 35 GiB free; all three Simulator devices and nine Compose projects are allowlisted. The existing incident pause remains. Safe cache dry-run found no candidates; bounded ops maintenance skipped under its cooldown. No unrelated process, service, database, device or worktree was removed.

Heavy local build/UI work remains paused under INC-20261102194933-5bfd49. Host-only logic checks used dev-ios-session with the existing Primary iPhone pool lease and left the already-running device unchanged. The dedicated test account was not opened because rendered acceptance has not run; no private archive data entered fixtures or evidence.

## Remaining acceptance

Same-revision full app build, applicable hosted gates, populated synthetic cold/warm launch and reversal tests, time-reveal/pager conflicts, small-screen large text, VoiceOver, Photos permission states, real configured-provider tool acceptance and test-account continuity. Physical-device quality, service deployment and TestFlight publication are separate gates.

See [design and alternatives](superpowers/specs/2026-11-04-everyday-chat-design.md) and [implementation plan](superpowers/plans/2026-11-04-everyday-chat.md). Research included [Apple native sheets](https://developer.apple.com/documentation/swiftui/view/presentationdetents(_:)), [MCEmojiPicker](https://github.com/izyumkin/MCEmojiPicker), [Elegant Emoji Picker](https://github.com/Finalet/Elegant-Emoji-Picker) and the [DeepSeek tool protocol](https://api-docs.deepseek.com/api/create-chat-completion/). The selected implementation uses system Unicode emoji without adding an emoji dependency.


## November 5 merge/publication acceptance

The owner renewed the request to merge and publish TestFlight. Under the repository's documented serial local publication path, the incident-owned global pause and borrowed Primary iPhone are preserved. GitHub's actual check annotation now confirms that the service/Web job did not start because of account payment/spending restrictions; the native worker remains unavailable. No hosted status, billing or protection setting is changed.

A full production-source Simulator App build passed. The first optimized interaction run, release014a on 4b6a0c7, executed 26 tests: 21 passed, 4 optional live-session tests skipped, and one failure. The failure identified a product regression: generic attachment filenames had replaced the recognizable Voice draft label in the recovered-capture library. Commit 5995c83 restores friendly audio/video draft names and appropriate file/photo symbols; the original test assertion is retained.

The complete release014b rerun on 5995c83 executed 26 tests: **22 passed, 4 optional real-session cases skipped, 0 failures**, in 525.551 seconds. The previously failing original recovery/playback/caption/restart/send path passed, as did the new message-action, selection and reaction/removal case. Independent review of four actual Simulator screenshots found no additional required visual or usability corrections. These are bounded synthetic/Simulator results, not hardware FPS, VoiceOver speech, actual library permissions or real configured-provider tool acceptance.

Final production App/Widget/Share, Simulator Keychain and repository checks are recorded by the release handoff. The current private service does not advertise message_reactions. This TestFlight publication retains that capability gate and does not deploy a service update. The original feature issue retains that remaining rollout boundary; GET-391 tracks the native publication.

Final local checks on the accepted runtime passed: **509 printed native host checks**, four additionally named system host suites, the production main App/Widget/Share Simulator build and seven actual Simulator Keychain/session scenarios. The complete service/Web/tooling suite executed **336 tests: 335 passed, 1 optional FFmpeg discovery-path skip, 0 failures**. Repository syntax/resource/document checks, five audit-runner tests, two signing/profile tests and three internal-distribution tests also passed. The existing installed full Chromium was selected without changing assertions or browser behavior options.

The final source review found no remaining confirmed P0/P1. ECC Tools reported that its private-repository audit was blocked before scanning; no external audit success is claimed. The local publication basis leaves hosted check results, billing and permissions unchanged. Merge and Apple availability must still be recorded separately by GET-391.
