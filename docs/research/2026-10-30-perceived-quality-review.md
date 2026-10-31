# Perceived quality: independent flow review

Status: implemented, independently reviewed and verified in the local browser scope. October 30, 2026. Local preview updated; no remote deployment.

## Request and scope

The owner identified five moments: login, sample entry, record timeline, note capture and Memory. They requested continued refinement and a separate independent review for every point, targeting at least 96/100.

The current live Web entry and the historical browser-local demo are separate runtimes. Memory is implemented in the demo; this refinement does not promote it to a live service feature. The local live service has no configured Google/Apple providers even though the separately deployed private service has its own configuration. UI availability follows the actual local config; no credential/provider/deployment change is implied.

## Design decisions

- Preserve the selected original/conversation distinction, original bytes/versions and correction-before-Memory behavior.
- Keep login focused on one usable primary route. Unavailable sign-in methods do not occupy its main visual hierarchy; configured alternatives remain usable.
- A sample workspace has one persistent, readable identity marker with full scope available on demand. Active simulated audio/transfer operations remain honestly identified nearby. Remove fabricated default failures and fake progress/waveforms from ordinary reading.
- Give ordinary text visual rest. Attachment and source details follow inspection; failures explain saved scope and a real recovery action next to the affected surface.
- Use depth where a layer changes interaction: editors, source inspection, menus and dialogs. The original reading stream stays flat and white.
- Motion preserves spatial relationships, not decoration. Explicit surface changes use finite 200–400ms motion, anchored to the initiating object where useful. Resize/drag/first render stay immediate. Transitions remain interruptible and reduced-motion remains functional.
- The character defaults to stillness. Listening/saved feedback follows actual runtime state and has finite motion; failed persistence never produces a saved expression. Demo state never masquerades as actual microphone/upload/model activity.

## Five independent review packages

| Area | Required paths and evidence | Main owner |
| --- | --- | --- |
| Login | Email success/error/confirmation, configured/unconfigured provider layout, keyboard, narrow view | Auth implementer |
| Demo entry | One identity marker, scope detail, active simulated voice/transfer, return to reading | Demo implementer |
| Timeline | Plain original, attachment/PDF/audio details, failure/retry, long content, no accidental reference | Demo implementer + root live integration |
| Capture | Idle/editing/saving/error, original retained on failure, explicit Save versus Send, finite actual-state character | Root + demo/motion implementers |
| Memory/panels | Conversation-to-Memory and back, inspect sources, correct/save interpretation, unchanged original, interruption/reduced motion | Demo + motion implementers |

Reviewers must be different agents from the relevant implementer. Each reviewer records concrete observations, synthetic screenshots/interaction evidence, blockers, a scoped score and its deductions. No reviewer is instructed to raise a score to meet the target. A score is an internal design judgment for the tested browser scope, not customer research, production certification or proof of physical-device/provider behavior.

## Acceptance rubric requested by the owner

| Dimension | Weight | Evidence |
| --- | --- | --- |
| Task clarity | 20 | The next action and consequence are understandable in the actual flow. |
| Hierarchy and restraint | 20 | Default content leads; labels and tools appear where needed, with readable type. |
| Feedback and motion | 20 | State changes are visible, spatially coherent, finite and interruptible. |
| Completion and recovery | 20 | Success and failure follow real persistence/action outcomes; recovery preserves originals/drafts. |
| Accessibility and reflow | 15 | Keyboard, focus, narrow/short windows and reduced motion remain usable. |
| Provenance and honesty | 5 | Original/derived/simulated layers and action scope remain distinguishable. |

Any unresolved correctness, privacy, original-loss, misleading-state or inaccessible-primary-action blocker prevents acceptance regardless of the numeric total. Below-target findings are implemented and independently rechecked. Unverified external gates remain stated separately rather than concealed in the number.

## Verification boundary

Use synthetic browser fixtures and isolated local service data only. Do not capture or log owner-private imported records. Run the required source and complete repository tests after integration, plus relevant WebKit, animation interruption, action hit-testing and reduced-motion checks. Keep desktop/phone and transient-state artifacts outside Git. No native, domain, remote deployment or real provider operation is included.

## Independent results

| Package | Independent reviewer | Initial → final | Closed findings |
| --- | --- | --- | --- |
| Login | `review_login` | 94 → 97 → **99** | Bounded/cancelable wait, late-response/account guards, visible password rule, applicable accessible descriptions and honest ambiguous-registration recovery. |
| Demo entry | `review_demo` | Interruption blocker → **97** | One honest identity marker; interrupted simulated transfers cannot survive forever after reload; originals/drafts/Memory retained. |
| Timeline | `review_timeline` | Findings → **99** | Long attachment wrapping, direct attachment inspection and voiced keyboard-reference consequence; exact originals/earlier versions preserved. |
| Capture | `review_capture` | 94 → 95 → **98** | Failed storage no longer shows a success mark; local recovery/retry retains words; short-window explanation/action geometry corrected. |
| Memory/panels | `review_memory` | 90 → **99** | Failed Undo rolls back and remains retryable; named dialogs, restored focus, finite outgoing motion, stale-close cancellation and reduced-motion intent preserved. |

All five met the owner's requested internal 96-point line after independent rechecks. These are scoped design judgments by distinct non-author agents, not an objective taste metric, user study or production certification. Original reports and intermediate findings remain under ignored `.local/perceived-review/` and are copied into the delivery evidence bundle.

Remaining deductions were retained: optional password reveal, the small demo marker and an offline-cache scope row that needs reopening to refresh, comfortable demo touch-target size, repeated storage wording/small acknowledgement cue, and brief text overlap during panel exit. None was an unresolved blocker within the tested scope.

## Verification actually run

- `npm run check`: passed syntax, JSON, local resources and maintained document links.
- `npm test`: **195 passed, zero failed**.
- Focused serial WebKit suites: **51 passed, zero failed**, covering auth, demo, feedback, motion and exact-source records.
- Independent tests additionally exercised both engines, 280/320px short windows, real pointer hits, keyboard/IME, interrupted close/reopen, dynamic reduced motion, quota-failure retry, and Memory Undo/reload consistency.
- Isolated local-service timeline evidence retained a 99,993-character original and a 1 MiB synthetic attachment exactly, with zero provider runs. This was not owner-private data or PDF rendering acceptance.
- Local HTTP checks returned 200 for the main/sample entries and every newly introduced module/style. The loopback development service was restarted to apply the fixed static route list.

Memory remains a sample-workspace interaction, not a newly implemented live Memory service. Real Google/Apple authorization, microphone hardware, screen-reader speech, physical devices, native clients and remote production remain outside this refinement. All user-visible evidence uses synthetic data. No source commit or remote deployment was performed.
