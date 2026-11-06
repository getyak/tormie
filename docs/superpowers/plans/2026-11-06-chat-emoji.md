# Native Emoji implementation plan

> **For agentic workers:** Execute the scoped implementation task by task. Root owns independent review and delivery; this worker does not commit or delegate.

**Goal:** Add discoverable, byte-preserving Unicode Emoji input while reusing bounded reactions.

**Architecture:** Keep the native SwiftUI multiline field and add a local public input observer for composition and selection checks. Use exact-byte snapshots and store-owned authority to guard repeatable palette edits; reuse all existing reaction execution.

**Tech stack:** SwiftUI/UIKit on iOS 26; Foundation host checks; Node 22 server contracts.

**Spec:** [Native Emoji design](../specs/2026-11-06-chat-emoji-design.md).

## Constraints and review focus

- Existing GET-412 capsule, voice, Return/Cmd-Return and durable outbox remain.
- Marked or unresolved native input must preserve text/focus and reject presentation.
- NFC/NFD-equivalent byte changes, quote prefixes and every context boundary require exact checks.
- Repeated own insertions renew authority; unrelated edits and page/scene changes revoke it.
- No broader reaction authority, real provider/private service calls, deployment or TestFlight.

## 1. Exact draft editing and store authority

Files: `ChatMarkdown.swift`, `ChatMedia.swift`, `WorkspaceStore.swift`, `Tests/ChatEmojiTests.swift`, `test-emoji.sh`, `test.sh`.

- [x] Add failing insertion/replacement/deletion, exact-prefix, stale-byte/context, persistence/outbox tests.
- [x] Observe missing helper/store APIs in the focused native red run.
- [x] Implement `ChatEmojiAnchor(draft:selection:marked:)`, exact-byte replacement and `WorkspaceStore.insertChatEmoji(_:anchor:context:)`.
- [x] Run the managed native Emoji host suite and verify 107 exact Emoji/selection/authority/outbox checks; the full local host run recorded 847 checks across 30 groups plus four named suites. These are the original local inputs, not a future restacked-head rerun.

## 2. Native input and palette

Files: `ChatComposerEmoji.swift`, `LiveChatComposer.swift`, `build.sh`, `project.yml`.

- [x] Add a field-local public input probe with a synchronous marked/native-byte/selection guard and read-only QA metadata.
- [x] Add public SwiftUI selection binding, 44 pt smile entry and repeated-choice sheet; preserve existing keyboard handler.
- [x] Renew only successful own edits; dismiss stale context, restore focus only with live exact authority.
- [x] Root production build and final UI7 cases 37–39 passed; stable selectors, exact bytes and no-dispatch postconditions retained.

## 3. Bounded agent expression

Files: `server/personality.mjs`, `tests/server/chat-emoji.test.mjs`, `tests/server/runs.test.mjs`.

- [x] Observe the missing minimum-budget Emoji rule in the focused host red run.
- [x] Add the core sentence and version bump; retain current authority/source rules.
- [x] Run focused context/reaction/run checks and exact minimum/tool input-budget checks.

## 4. Delivery

- [x] Record actual focused results, source hashes and remaining root-owned gates in `docs/chat-emoji-2026-11-06.md`.
- [x] Root independently reviews final local UI and applicable local checks; scoped experience 97/100 with no confirmed unresolved P0/P1.

- [x] Restack the single Emoji feature onto actual merged Task4 M4 `0cdc4ac24d13310263df570a07ccfb5fbe5d6d8c` with unchanged Emoji runtime/host/server inputs, all 44 QA methods and their core assertions. Case 38 has a later visibility-only precondition correction documented in the [delivery record](../../chat-emoji-2026-11-06.md).
Delivery criteria require independent final-source review and applicable exact-head service/native checks, followed by full CI: 44 Phone methods, at least 40 passes, only the four existing optional skips and all four Watch cases; zero failures and expected failures. Actual CI/merge/GET-413 receipts are tracked by [PR #43](https://github.com/getyak/tormie/pull/43) and its linked Linear issue. The final scope audit reads those results before closing delivery. Local UI7 and M3 supplements keep their own source scope.
