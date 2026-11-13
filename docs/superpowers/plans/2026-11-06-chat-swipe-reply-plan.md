# GET-411 implementation plan

1. Add behavioral policy and owner-boundary regressions; record actual red failures before implementing behavior.
2. Extend the existing timestamp pan with explicit phases, a consumed terminal sequence, progress and reversible preparation. Bind UIKit state to account/message identity and reset all cancelled or inactive paths.
3. Route menu, accessibility and full swipe through one owner-safe operation that reads the current saved message and current draft. Keep pending and streaming rows ineligible.
4. Add bounded native UI regressions for short/full/reversed swipes and retained draft, plus nested-scroll/menu alternatives. Validate explicit audit-runner selectors before any build.
5. Run lightweight checks through the shared iOS session. The parent runs complete host/native/UI checks, independent code/experience review, and records exact evidence before shipping.

Status: implementation, local review and reviewed PR CI completed; PR #41 merged at `d08f411a674015c234d45fc8e028bd1cc4900a2d` and GET-411 was read back Done. REP-03/REP-04 later passed their required supplemental native cases on frozen 0fa, whose production tree equals M3, with external QA0939. This numbered plan records the implementation sequence; [delivery](../../chat-swipe-reply-2026-11-06.md) records exact results and the remaining physical/provider/distribution boundaries. Task4/5-head verification is separate.
