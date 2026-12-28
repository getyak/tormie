# Terminal chat commands

OpenClaw and Pi expose session and run controls next to the conversation composer. OpenClaw distinguishes ending the current run from leaving the terminal, and Pi shows command suggestions as soon as a slash is typed. Tormie uses the same interaction patterns with its own account-backed conversation and run APIs. [OpenClaw TUI](https://docs.openclaw.ai/web/tui) · [OpenClaw command reference](https://docs.openclaw.ai/tools/slash-commands) · [Pi interactive usage](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/usage.md)

## Implemented checklist

| Pattern | Tormie command or shortcut | Behavior |
| --- | --- | --- |
| Pi command discovery | `/`, Up/Down, Tab, `/help` | Filter the command menu with text. Tab fills the highlighted command without running it. Enter runs a complete command. |
| Local command guide | F1, `/library [filter]`, `/cli [filter]` | Find shell examples for Notes, Search, Memory, Spaces, Agent workspaces and MCP. F1 preserves the current draft. |
| Pi shortcuts | `/hotkeys` | Open the shortcuts panel. |
| Pi and OpenClaw terminal exit | `/exit`, `/quit` | Exit the TUI and restore the terminal. |
| Pi and OpenClaw new session | `/new [title]` | Begin a fresh draft. The conversation is created on the first send. |
| Pi resume and OpenClaw session picker | `/resume [UUID]`, `/sessions`, Ctrl+P | Find one of up to 100 recent conversations by title or ID, or open a known UUID directly. Returning to an existing conversation restores its current-process draft. |
| Tormie daily conversation | `/main` | Return to the workspace's primary conversation. |
| Pi and OpenClaw session names | `/rename <title>`, `/name <title>` | Update the saved title or choose the title for a new draft. |
| OpenClaw status and Pi session details | `/status`, `/session` | Inspect the current account, conversation ID, loaded message count, and observed run. |
| OpenClaw active-run abort | `/stop`, `/abort`, Esc with an empty draft | Cancel the active run currently tracked by the terminal, using its exact ID. |
| Tormie shared history | `/refresh`, F5 | Reload saved history immediately. Open saved conversations also update in the background while you type. |
| Tormie send receipts | `/retry`, F6 | Retry an unconfirmed send with its original text and idempotency key. |
| Pi reply copy | `/copy` | Send the newest saved Agent reply to the terminal's OSC 52 clipboard handler. The terminal controls clipboard support. |

Commands are single-line inputs. Unknown command names stay in the composer. Type `//exit` to send the literal text `/exit`. Multiline input beginning with a slash is sent as conversation text. Opening a saved conversation reads it before changing the current view. An active run or an unconfirmed send stays attached to the current conversation until resolved. Text typed while leaving a conversation without a saved ID is held in one unpublished draft slot. The next `/new` restores it for editing.

## Find a terminal command without leaving a draft

Press F1 to open the local guide, or enter `/library memory` to filter the examples. Type to narrow the list, use Up or Down to browse, and press Ctrl+U to clear the filter. Enter or Esc closes the guide. Opening, filtering and closing it never send a message, run a shell command or change permissions.

Run a chosen example in a separate shell after checking the intended account and grant. A chat grant alone does not grant access to private Spaces or another Agent’s workspace. Use `tormie agent guide --compact` to list required scopes, then `tormie schema space read` to inspect a particular command.

## Tool-enabled conversations and long runs

`tormie chat --message-only` opens Main with only the current message available to Tormie for each reply. The terminal still shows the shared conversation. The mode requires a service that advertises `message_only_chat`, and retries use the same dedicated route and message ID.

`tormie chat --tools` opts in to tools. With a scoped chat grant, Tormie loads only granted note, history and Library reads. With the namespace loader enabled, scoped Memory recall is also available. It requires messages read/write, record read, Space read and Agent run scopes. A history read configured to Ask waits for review in the interactive workspace. With an explicitly supplied interactive session, the terminal uses the same reviewed tool workflow as the Web conversation. Review and approve the exact action in Tormie, then the terminal continues polling the same Run.

Terminal reads have no cumulative model-round or tool-call limit. The legacy terminal provider starts with a 54,000-byte input budget by default. An explicit `TORMIE_CONTEXT_INPUT_BYTES` overrides this budget. As the window fills, optional history and earlier completed reads can leave the prompt. The durable receipts retain exact evidence and remain subject to access checks. DSH manages its own compaction. Repeated cycles with identical results stop with `tool_no_progress`.

Leaving the terminal preserves an admitted Run. Reopening the conversation restores authorized active Runs. The terminal retries transient polling failures with backoff. F5 reconciles status from the saved conversation when polling is unavailable. Unconfirmed sends stay in the running terminal process with their original idempotency key.

## Acceptance coverage

| Area | Evidence |
| --- | --- |
| Terminal controls | Rust tests cover command parsing, held drafts, stable retry keys, conversation switches, keyboard repeat, Unicode and transcript updates. |
| Long read | The actual CLI in a pseudo-terminal sends, exits, reopens and polls the same Run, tolerates a transient status failure, reads an exact version sixteen times, publishes the cited answer and cancels another run. |
| Reviewed action | The interactive terminal publishes a request for an exact public URL. An interactive reviewer approves it, one fetch runs, and the terminal renders the result. The scoped credential cannot approve it. |
| Revocation and recovery | Service tests cover revoked suspended approvals, withheld late results, trimmed history, exact card handoff continuation and preserved current user input. |
| Environment | The provider, notes, grants and workspace in these acceptance tests are synthetic. The PTY tests use the rebuilt Rust binary. Real-provider quality and native UI remain separate. |

Run the PTY cases by setting `TORMIE_CHAT_SMOKE_BIN` to the absolute path of the built Rust binary and running `node --test tests/server/terminal-chat.test.mjs`. The PTY helper requires Python 3 on macOS or Linux.

## Further patterns to evaluate

| Pattern | Tormie requirement |
| --- | --- |
| Pi queued follow-ups and OpenClaw queue modes | Start with an explicit next-turn queue. Keep the destination conversation, exact draft and idempotency key together. Define what happens on cancellation and on a lost send receipt before adding automatic delivery. |
| Pi fork and tree navigation | Introduce a service-level fork based on exact message IDs and source versions so copied context remains attributable. |
| Pi model selector and OpenClaw thinking controls | Expose an allowed model catalog and conversation-scoped settings through the existing permission model. |
| Pi compaction and OpenClaw context inspection | Show which source versions and recent turns are included. Use Tormie's existing provenance rules for a summary or context repair. |
| Pi usage and export | Surface server-reported run metrics and offer an explicit local export with a selected conversation and destination. |
| Pi extension commands | Add reviewed, typed commands for Tormie capabilities. Their availability should follow the same scoped grants and approvals as other clients. |
