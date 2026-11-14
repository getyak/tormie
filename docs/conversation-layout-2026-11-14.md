# Conversation layout and navigation — November 14, 2026

[GET-553](https://linear.app/getyak/issue/d6b14fe6-8e89-4a72-b3f6-9fc4ad65a5e2) follows the owner's screenshot of a local Web conversation with Notes still selected, a clipped search placeholder, redundant headings and crowded composer controls. The live DOM confirmed that Agent shortcuts bypassed the application's route state, while the conversation surface aligned only to the host frame's left edge and covered its titlebar.

## Shared behavior

The expanded sidebar has a direct Conversations entrance and derives its current page from the workspace's mounted presentation. Collapsed-rail access remains in More. Full conversations, note discussion panels and modal overlays are distinct. Full conversations hide the underlying Notes/Trash view without destroying its editor; card discussions keep Notes selected. Explicit close, Escape and the compact Back entrance restore the underlying workspace.

Leaving Notes first settles recording, permission requests, originals and pending draft writes. A failure keeps its controls and current navigation visible. Card-to-page and page-to-card changes use separate controller keys, so the outgoing conversation must confirm retention before its presentation changes. Generation checks and a committed-close result prevent a delayed Back from replacing a newer navigation. No account, source, permission or sending authority changes.

The full page uses the host frame's top, left and remaining viewport height at every width. Compact layouts retain sidebar and Agent-space access. A stable optional header slot holds Context and conversation actions in the same heading; source and configuration notices remain in the content area. The directory has a wider search field, an accessible icon submit and Enter submission. It adapts to width until deliberately toggled and yields its space to the Agent inspector. Tools and Send stay on one row; reply choices, availability and expanded originals have separate rows. Storage errors have their own row without compressing the conversation or inspector columns. Cloud Agents without a reported status no longer imply an unknown device status.

## Verification and delivery boundary

The initial synthetic regressions reproduced both the incorrect Notes selection and the conversation covering the host titlebar. A controlled removal of the presentation boundary also reproduces the rejected-card-write transition. Current focused checks cover Agent/navigation/Back/Escape, IME, persistent Notes and conversation drafts, failed retention, original recording handoff, attached files and responsive controls. Actual service and Mac-helper acceptance compare sixteen shared conversation regions at 1440 and 820 in Chromium and WebKit, after responsive state settles. Within each engine the measured host differences are zero CSS pixels. This does not claim cross-engine pixel equality or native system-chrome equivalence.

Acceptance uses synthetic accounts, originals and provider fixtures. Final source review and the latest actual PR workflow gate merging; exact receipts and screenshots are retained privately. The owner's local Web preview is activated and read back separately. Private-service deployment and installed Mac/iOS replacement are outside this source-delivery claim.
