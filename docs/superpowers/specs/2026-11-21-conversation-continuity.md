# Continuous conversation and focused discussions

[GET-603](https://linear.app/getyak/issue/GET-603/specify-continuous-main-conversation-focused-context-tools-and-session) starts from the repository after GET-596. In the API, a session remains an authentication credential. Conversations own transcripts, runs own attempts, and compiled context is a bounded input for one execution.

## Entry points

- The regular composer sends to the primary conversation unless the user is already in a specific conversation. Adding exact note references updates the draft. Send admits a human turn and can request a reply even when the draft contains only references.
- Discuss opens an exact saved version. The existing matching discussion is preferred. An explicit new discussion opens a separate draft and is created on Send. If only other versions have a matching discussion, show the original version and offer to pin the displayed version in that discussion or start a new one. Pinning uses the existing context revision check and keeps the original anchor inspectable.
- Note feedback is a short run attached to its exact original, with an internal transcript. Reading it can prepare a quoted draft in the current or primary conversation. Sending that draft is a separate decision. The server resolves the quotation and its provenance by owned message ID.
- A long reply appears in its original conversation. Stop targets that attempt. Retry is explicit, keeps the original user message, responder and frozen sources, and creates at most one successor per attempt. An attempt with an external outcome that may have taken effect needs inspection before another request.

## Execution

Conversation mode and card anchors are computed from owned database rows. System identity and mode constraints precede user-controlled instructions. Source and history envelopes identify their contents as quoted data. Feedback has a smaller budget, a fixed request and no chat tools or conversation history. Read-only history tools retain their existing contracts and scopes. The server owns output routing, admission, evidence validation and terminal state transitions.
