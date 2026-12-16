# Conversational replies and follow-ups

Implementation in the shared service and the Web and Mac account conversation. Release and live model behavior require separate verification.

## What the conversation should feel like

Synthetic example

> **You** I stayed up until two again.\
> **You** I just want an early night today.
>
> **Tormie** Try setting an alarm for this evening.
>
> **Tormie** Half an hour before bed, as a reminder to wind down.

A short answer can end after the first bubble. A second thought can stand on its own. An article, a list or a code sample should read as a single piece of writing. There is no timer to imitate typing. The existing sending, waiting, tool and writing states acknowledge actual work. Private reasoning stays out of chat.

## Alternatives considered

Imagine asking for a trip plan and then adding “By train, after lunch” before an answer arrives.

- [Pi's agent loop](https://github.com/badlogic/pi-mono/blob/main/packages/agent/src/agent-loop.ts) checks for steering before the next step and separately handles queued follow-ups. Tormie makes a similar distinction at admission. Its isolated worker can already be streaming a response by the time a correction arrives.
- [Codex App Server](https://developers.openai.com/codex/app-server/) distinguishes steering an expected turn from interrupting it. Tormie needs to cover the gap before the first POST returns a run ID. A composer sequence, signed-in session and immediate predecessor identify the eligible run. Stop remains explicit.
- [OpenClaw's block streaming](https://docs.openclaw.ai/concepts/streaming) separates streaming previews from block delivery and protects Markdown. Tormie can render its own bubbles, so it needs neither transport-length cuts nor a random pause.

## Boundaries

Each send retains its own original, outbox identity and receipt. Pending messages can join the same run without delaying the first request. During generation, the service changes the trigger and invalidates the lease in the message transaction. After commit it aborts only the displaced worker. The next attempt recompiles the ordered originals with corrections pinned in context. Provider work already spent can be lost. A stale worker cannot publish. A failed receipt transaction leaves the original generation alone.

Only ordinary built-in Tormie text in the same signed-in composer qualifies. The DSH path can resume completed, revalidated automatic Notes reads. Explicit approvals, external effects, in-flight tools, goals, quotes, drafts, attachments, scoped research and changed grants keep normal ordering. A follow-up never approves or undoes an operation. A finished response stays in history. A separate window starts a different sequence.

Two blank lines between top-level prose paragraphs indicate a new bubble. This convention uses ordinary text on older clients. The shared Markdown parser keeps nested blocks and link definitions intact. Each bubble appears as the stream reaches it. A correction can replace provisional content. The existing authenticated final receipt commits one assistant message, with shared citations, reactions, copy, reply and sharing. Independent per-bubble message IDs and native iPhone rendering are outside this implementation.

## Verification

- [HTTP admission and rollback](../tests/server/conversation-contexts-http.test.mjs) exercises queued and live corrections, replay, stale completion, separate composers and sessions.
- [Tool dispatch](../tests/server/chat-tools.test.mjs) guards against repeating a write. [DSH integration](../tests/server/dsh-runtime.test.mjs) tests reuse of an exact read with the pinned SDK and a synthetic provider.
- [Browser fixtures](../tests/web/account-conversation.test.cjs) exercise incremental bubble layout, history reconciliation, rapid sending and Markdown structure.
- For a live model check, compare a short greeting, an observation with a separate suggestion, a correction during generation and a requested long Markdown answer. Check natural phrasing, correction uptake and unwanted splits. Synthetic transport tests cannot establish those rates.
