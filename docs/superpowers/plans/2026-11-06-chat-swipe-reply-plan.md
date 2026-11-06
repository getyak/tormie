# GET-411 implementation plan

1. Add behavioral policy and owner-boundary regressions; record actual red failures before implementing behavior.
2. Extend the existing timestamp pan with explicit phases, a consumed terminal sequence, progress and reversible preparation. Bind UIKit state to account/message identity and reset all cancelled or inactive paths.
3. Route menu, accessibility and full swipe through one owner-safe operation that reads the current saved message and current draft. Keep pending and streaming rows ineligible.
4. Add bounded native UI regressions for short/full/reversed swipes and retained draft, plus nested-scroll/menu alternatives. Validate explicit audit-runner selectors before any build.
5. Run lightweight checks through the shared iOS session. The parent runs complete host/native/UI checks, independent code/experience review, and records exact evidence before shipping.
