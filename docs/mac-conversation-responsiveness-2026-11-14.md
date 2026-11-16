# Responsive local Agent conversations — November 14, 2026

[GET-554](https://linear.app/getyak/issue/GET-554/keep-mac-agent-conversations-responsive-and-focus-replies-on-content) follows the owner's report that a Mac Pi conversation locks after sending and exposes too much execution detail.

The screenshot's local conversation uses Tormie's own HTML/CSS controller and local execution bridge. Pi is the open-source `@earendil-works/pi-coding-agent`, controlled through RPC. The separate shared Web conversation includes the open-source `assistant-ui` React renderer; installing that dependency does not make the local Mac conversation use it.

## Behavior

Local Pi, Codex and Claude conversations accept further human messages while a reply runs. At most eight replies can wait per conversation. Saved messages and idempotent receipts appear immediately; one conversation executes in order even while an earlier tool approval temporarily releases the Mac execution slot. Each queued reply can be cancelled. Its original visible user message remains, but a cancelled, undispatched request is excluded from later model replay.

Context is compiled at dispatch, after earlier answers finish, and excludes later queued messages. Capability snapshots, source validation, explicit tool review and account boundaries remain enforced. Configuration changes during active work require review before another admission. Failed executors are retired before the next turn. Runtime cleanup always releases execution slots and conversation locks.

The account-hosted Tormie route retains its existing one-reply admission contract; its next draft is editable while sending waits. This change does not add a cloud or iPhone queue.

Each AI reply has one lightly bordered card with Agent name and time. Active work has one short state and Stop; duplicated execution location, completion labels and waiting paragraphs are removed. Details, exact source citations, actual failures, saved artifacts and tool approvals remain inspectable. Prompts request a direct answer in one to three short sentences by default, expanding for questions that need detail or explicitly request it. No saved reply is truncated or rewritten.

## Verification boundary

Source checks, synthetic HTTP queue tests and Chromium/WebKit acceptance are recorded in the change report. They cover ordered sends, bounded capacity, idempotent retries, cancelled queued turns, continuation after failure, preceding-answer context, editable drafts, retained source inspection and narrow layouts. Provider response timing and installed-app acceptance are separate observations. No service deployment or iPhone release is implied.
