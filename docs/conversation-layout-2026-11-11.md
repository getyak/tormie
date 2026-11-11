# Shared Conversation layout correction

Date: November 11, 2026. Scope: the existing account Conversation in Web and the macOS WebKit host. This is an implementation correction, not a new service or storage design.

The account Conversation was rendered inside a generic scrolling workspace dialog without a definite pane height. Its generic message classes also inherited the older host's user-card padding and margins. Selection checkboxes, four actions per message and every capture control were permanently visible.

The conversation route now owns the available dialog height. Messages scroll independently above a bounded composer. Explicitly scoped message styles retain a readable column, right-aligned user bubbles and open assistant replies. A one-line input grows with the draft. Attachments expand deliberately, remain expanded while recording or retaining selected originals, and keep image-inspection consent alongside those originals. The AI-reply preference stays visible.

Each message has a keyboard-operable actions disclosure containing Reply, Copy, Share, reactions and explicit selection. Only one opens at a time. The panel chooses the available side of its trigger; Escape closes it without closing the conversation. Exact source versions, raw media, account pinning, durable delivery and tool approvals retain their existing owners.

## Verification and delivery

The regression first reproduced the missing pane height, then exercised both host styles at 1280 × 820 and 390 × 640. It checks independent scrolling, reachable compact input, absence of horizontal overflow, collapsed secondary actions and deliberate quoting without dispatch. Existing reply, selection, reaction, recording, original-byte, recovery and account-boundary checks use synthetic content.

Final checks: `npm run check` and whitespace validation passed. The complete `npm test` run finished with 814 passed, zero failed and one existing owner-private overlay check skipped because its external fixture was unavailable (815 total). The focused Conversation/tools/host suite passed 58/58 in Chromium and 58/58 in WebKit. Shipping Web/Mac synthetic cross-client acceptance passed 11/11 after its reaction step was updated to open the deliberate actions menu.

The installed Mac preview's three common frontend resources were backed up, replaced and signature-verified. The app was reopened; its actual Conversation showed the updated messages and compact composer. Native source was unchanged. Service, browser-engine and complete-suite results are recorded in the task's external verification logs; only completed checks count as passing.

The online Web correction is limited to the same three public frontend resources. It checks the exact previous hashes, saves recoverable originals, replaces each file atomically and verifies unchanged backend/static-server hashes. It does not require a service restart. Private data, configuration and provider dispatch are outside this operation.

Publication completed against the active `20261111-shared-voice-28cb5e5` release without restarting its process. All three HTTPS resource hashes matched the reviewed source afterward; the public configuration endpoint returned 200. The installed Mac resources also matched the source. Backups, publication receipts, verification logs and synthetic screenshots are retained outside Git.
