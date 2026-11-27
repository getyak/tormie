# Terminal chat commands

OpenClaw and Pi expose session and run controls next to the conversation composer. OpenClaw distinguishes ending the current run from leaving the terminal, and Pi shows command suggestions as soon as a slash is typed. Tormie uses the same interaction patterns with its own account-backed conversation and run APIs. [OpenClaw TUI](https://docs.openclaw.ai/web/tui) · [OpenClaw command reference](https://docs.openclaw.ai/tools/slash-commands) · [Pi interactive usage](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/usage.md)

## Implemented checklist

| Pattern | Tormie command or shortcut | Behavior |
| --- | --- | --- |
| Pi command discovery | `/`, Up/Down, Tab, `/help` | Filter the command menu with text. Tab fills the highlighted command without running it. Enter runs a complete command. |
| Pi shortcuts | `/hotkeys` | Open the shortcuts panel. |
| Pi and OpenClaw terminal exit | `/exit`, `/quit` | Exit the TUI and restore the terminal. |
| Pi and OpenClaw new session | `/new [title]` | Begin a fresh draft. The conversation is created on the first send. |
| Pi resume and OpenClaw session picker | `/resume [UUID]`, `/sessions`, Ctrl+P | Find one of up to 100 recent conversations by title or ID, or open a known UUID directly. Returning to an existing conversation restores its current-process draft. |
| Tormie daily conversation | `/main` | Return to the workspace's primary conversation. |
| Pi and OpenClaw session names | `/rename <title>`, `/name <title>` | Update the saved title or choose the title for a new draft. |
| OpenClaw status and Pi session details | `/status`, `/session` | Inspect the current account, conversation ID, loaded message count, and observed run. |
| OpenClaw active-run abort | `/stop`, `/abort`, Esc with an empty draft | Cancel the active run currently tracked by the terminal, using its exact ID. |
| Tormie shared history | `/refresh`, F5 | Reload saved history. |
| Tormie send receipts | `/retry`, F6 | Retry an unconfirmed send with its original text and idempotency key. |
| Pi reply copy | `/copy` | Send the newest saved Agent reply to the terminal's OSC 52 clipboard handler. The terminal controls clipboard support. |

Commands are single-line inputs. Unknown command names stay in the composer. Type `//exit` to send the literal text `/exit`. Multiline input beginning with a slash is sent as conversation text. Opening a saved conversation reads it before changing the current view. An active run or an unconfirmed send stays attached to the current conversation until resolved. Text typed while leaving a conversation without a saved ID is held in one unpublished draft slot. The next `/new` restores it for editing.

## Further patterns to evaluate

| Pattern | Tormie requirement |
| --- | --- |
| Pi queued follow-ups and OpenClaw queue modes | Start with an explicit next-turn queue. Keep the destination conversation, exact draft and idempotency key together. Define what happens on cancellation and on a lost send receipt before adding automatic delivery. |
| Pi fork and tree navigation | Introduce a service-level fork based on exact message IDs and source versions so copied context remains attributable. |
| Pi model selector and OpenClaw thinking controls | Expose an allowed model catalog and conversation-scoped settings through the existing permission model. |
| Pi compaction and OpenClaw context inspection | Show which source versions and recent turns are included. Use Tormie's existing provenance rules for a summary or context repair. |
| Pi usage and export | Surface server-reported run metrics and offer an explicit local export with a selected conversation and destination. |
| Pi extension commands | Add reviewed, typed commands for Tormie capabilities. Their availability should follow the same scoped grants and approvals as other clients. |
