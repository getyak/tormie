# Continuous conversation implementation plan

**Spec** [Continuous conversation and focused discussions](../specs/2026-11-21-conversation-continuity.md)

1. Extend the owned card lookup with exact and related-version matches. Exercise concurrent reuse, explicit branches, revision-checked continuation and old send payloads.
2. Route implicit messages to the primary conversation, preserve explicit conversation IDs, and apply mode-specific context and feedback budgets. Verify multi-note sources, capture isolation, exact anchors and explicit feedback provenance.
3. Reuse run reads and cancellation. Add owned, idempotent retries for safely replayable attempts. Verify a cancelled lease cannot publish, stale evidence fails, and retry creates a single successor without repeating the user message.
4. Connect the shared desktop discussion UI and native conversation controls. Check draft separation, retained responder, note feedback quotation and conversation-local run status.
5. Run the service and Web suite, Mac adapter checks and native checks. Review the branch independently and verify required CI against the PR head.
