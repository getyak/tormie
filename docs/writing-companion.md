# Writing Companion on Mac

Status • implemented for local evaluation. The service and Mac must both support this feature. No hosted rollout is implied.

## Enable and pause

Open More → Agents → Tormie → Overview. Turn on Proactive Mode, review the AI processing disclosure and enable Writing Companion. This additional switch starts off for each authenticated session. Enabling it permits automatic processing of unsaved text in the main Mac Notes writer. The configured provider receives the current text, selection when applicable, caret position, event, idle time and a brief prior cue. Permitted tool results may be sent in subsequent model calls. Provider retention terms apply. Raw keystrokes, other windows, unsent chat messages, live audio, imports and inline edits are outside this feature.

Open the sparkle in the writer to pause or resume the current note. A green dot announces an unread suggestion. Opening the discussion clears the dot. Unread suggestions carry over to the saved card on this Mac. No automatic action opens chat, moves focus or changes the original. Discuss prepares an editable question only in an empty Tormie composer. It leaves sending to the writer. Note excerpts open through the version-aware source reader. Conversation excerpts identify the speaker and date. Curated Memory keeps its title.

## Agency

A stable edit invites the first evaluation. The Mac coalesces changes and holds evaluation while composing with an input method or outside the foreground editor. The initial defaults allow 1.5 seconds after a sentence, paragraph or selection, and 3 seconds after other edits. These are opportunities for a decision. They have no direct effect on whether a suggestion is shown.

Tormie chooses whether to investigate. It can use permitted note search, date, list, related and exact-read tools, enabled curated Memory, or automatically approved history search and read. A draft-only review remains possible without library access. The model can revise its queries after an error, pursue contradictory evidence, or stop without a suggestion. The service does not grant external actions or run arbitrary code. It validates actual text excerpts, source ownership, tool permissions and current versions before returning them.

A writer can add a dedicated section to the built-in Agent's AGENTS.md. For example

    ## Writing Companion
    When I reflect on a decision, look for a concrete experience I overlooked.
    Give me room to reach my own conclusion. Leave short journal entries alone.

This section is excluded from ordinary chat and save-time review. It cannot expand permissions.

## Protocol

Services advertising `writing_companion` support interactive session requests to `/api/v1/writing-companion`. GET returns `enabled`, `ready` and an opaque `epoch`. PUT requires the current epoch and an explicit boolean. POST includes that epoch, a local revision, the draft, event and idle duration in milliseconds. Optional fields include caret, selected text and previous cue. Review requests do not enter the durable chat queue. When the service advertises `writing_sessions`, the client supplies the local record UUID as `draft_id` and an attachment count. A verified offer becomes an assistant message in that draft's discussion. Dismissing the prompt leaves the message in history. Quiet and wait decisions create no conversation. Sending a question explicitly can include an excerpt of the unsaved draft. Attachment changes share the draft identity. Automatic review receives only the count. Upload, transcription and analysis keep their existing consent and save paths. Draft recovery still uses the existing local writer.

Each response echoes the draft revision, names the tools used and selects one decision.

| Decision | Behavior |
| --- | --- |
| quiet | Stay silent until new activity or the Agent's chosen wake. |
| wait | Keep a brief topic and reconsideration condition in memory. Re-evaluate on a selected event or after the chosen idle interval. |
| offer | Present a finding tied to an exact draft phrase, with verified sources for recalled material. Retire the inline prompt on an edit. |

A synthetic decision might be

```json
{"decision":"wait","topic":"Time to launch","condition":"Check whether the writer already recalled Saturday.","wake":{"events":["paragraph","rewrite"],"settle_ms":2300,"idle_ms":17000}}
```

The Agent can choose edit, sentence, paragraph, rewrite, selection or resume. A new turn reads the updated writing. The Mac discards late results after edits, composition, pause, save, session retirement or loss of focus. A shown discovery marks an otherwise ordinary Mac save as `accompanied`. This preserves explicit new-note tasks and future decisions while suppressing a second immediate automatic reply. Explicit feedback and Save only retain their existing routing.

## Design and evaluation

[Designing Proactive Thought Partners for Writing](https://arxiv.org/html/2609.01588v1) separates observable events from a judgment of relevance. [Semantic Backlinks](https://github.com/Brightwav3/semantic-backlinks) makes a match inspectable with a sentence preview. Tormie uses the existing side pane to leave the insertion point alone. Following the distinction in [ProactiveAgent](https://github.com/thunlp/ProactiveAgent), evaluate missed opportunities and unwanted interruptions separately. A synthetic provider can verify routing and evidence integrity. Judging whether a question helps or interrupts still requires writers.

Exercise the same synthetic draft twice. Once, pause before recalling Saturday. Then write the answer before the suggestion arrives. Check the source, dismissal, editable discussion, cancellation, absence of duplicate replies, and unchanged original. See the [service tests](../tests/server/writing-companion.test.mjs) and [Mac WebKit tests](../tests/web/writing-companion.test.cjs).
