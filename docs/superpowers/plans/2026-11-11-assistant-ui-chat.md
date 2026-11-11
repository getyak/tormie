# Assistant-ui chat implementation plan

**Goal:** Upgrade the existing Web conversation with editable assistant-ui components and deliberate action review.

**Architecture:** A bundled React island adapts existing messages/runs to ExternalStoreRuntime. The service and account-bound outbox retain ownership of all writes. Capture and Records stay on their current implementation.

**Spec:** [Conversation design](../specs/2026-11-11-assistant-ui-chat-design.md).

- [x] Add the scoped build, TypeScript checks, local thread, source and tool-card components.
- [x] Connect existing message loading, partial runs and approval decisions; preserve account disposal, exact sources and drafts.
- [x] Add unsent attachment previews and journal original records before message references.
- [x] Verify synthetic browser flows, responsive screenshots, npm run check and npm test; record observed limitations.

Browser plugin not available; use the repository's Playwright fixtures. Synthetic data only. No deployment, account merge or provider call is required.


Review found and corrected terminal reply replay on historical pages, partial attachment saves at quota, and dependency-blocked messages starving later independent records. Added regressions for all three. Final evidence is in [the delivery record](../../assistant-ui-chat-2026-11-11.md).
