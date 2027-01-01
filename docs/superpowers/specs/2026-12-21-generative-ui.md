# Generative UI in Tormie conversations

**Local implementation · 21 December 2026.** The first version is available in the working tree. The [design specimen](../../design/2026-12-21-generative-ui/preview.html) illustrates the early interaction design with synthetic examples. The [service catalog](../../../server/answer-view.mjs) and [shared fixture](../../../tests/fixtures/answer-view.json) define the implemented profile. The remaining sections describe design goals and possible extensions.

### Reading quality update — 31 December 2026

A follow-up audit compared the first renderer with a plain reply (60 points for text, 50 for the composed view, target 80+). Four causes made generated views read worse than prose in the real chat column: `Columns` needed 690 CSS pixels for three items and left a 2+1 orphan inside the roughly 620-pixel reply; every heading was 1.08em and every stack gap was 16px, so a page had no visible structure; `Disclosure` always started closed, letting a view hide its entire content; and the view floated inside the reply bubble without a surface. `ui_present` only returned a component count, so the model could not tell that its layout would break.

The 31 December pass adds `Heading.level` (1 title, 2 default section, 3 minor), `Disclosure.open`, and page presentation tokens in the shared stylesheet: a softly tinted 16px paper panel with a fine sage outline, stronger heading steps, tighter heading-to-body spacing, and a quiet chevron summary row. `Columns` now stacks three children in the ordinary chat column and only shows three columns when the view itself is at least 760px wide; two children share a row from 480px and fall back to one column on narrow phones. `ui_present` returns a compact `layout` report (columns, disclosure counts, whether controls or citations exist) and actionable `warnings` for orphan columns, closed disclosures that hide controls, all-closed content, and prose-only views. The written guidance and catalog descriptions ask for the same rules, so new tools inherit the defaults without a per-domain template. Web/Mac and iPhone share the fixture [answer-view-reading.json](../../../tests/fixtures/answer-view-reading.json). The [quality record](../../generative-ui-quality-2026-12-31.md) preserves the before/after evidence and remaining gaps.

### Action-card contract update — 1 January 2027

The six editable chat cards now share one action contract instead of per-card glue. A new tool that projects a card follows this path:

1. **Server (`server/card-contract.mjs`)**: `defineCardTable` creates the standard owner/message-scoped draft table; `attachCardRows`, `readCardRows`, `readRecentCardRows`, `readCardRow`, `writeCardRow` and `deleteCardRow` handle persistence; `cardReceipt` wraps every action in the existing idempotent `<scope>:<action>` receipt. The card repository still validates the current target revision and returns `{id, state, ...}`; a 409 leaves the stored card unchanged so the client can offer refresh or keep-draft.
2. **Web (`apps/web/card-contract.mjs`)**: `createCardRoot` and `isCardId` define the shell; `bindCardKeys` and `bindCardSubmit` own Escape, Cmd/Ctrl+Enter and form submit; `cardStatusMarkup` and `setCardStatus` own the `role=status` line; `createCardUpdater` holds newer revisions while a card is busy, editing or in conflict and applies them on exit; `cardErrorMessage` maps conflicts. A card module still supplies its domain editor and actions.
3. **Mount registry (`apps/web/chat-card-mount.mjs`)**: `CHAT_CARD_KINDS` declares each card field (`contact_cards`, `collection_cards`, `memory_cards`, `place_cards`, `reminder_cards`, `schedule_cards`), its selector/data attribute, reuse mode (`update`, `state` or `keep`), renderer and stamp. `account-conversation.mjs` mounts, reuses and updates cards through `mountChatCards`; new kinds add one registry entry and list the module in `apps/web/desktop-assets.json`.
4. **iPhone**: native `Chat*Card` SwiftUI views call the `ServiceClient` review methods and decode the same shared fixtures; they share `ChatCardChrome` and `chatCardFailure` in `LibraryViews.swift` for surface, busy state and conflict text. They keep their native editors; a new card adds the corresponding `Chat*Card` view, `ServiceClient` method and fixture decode assertion.

The contract keeps the existing privacy boundary: owner-only session projection, hidden with `evidence_withheld`, API tokens never receive cards, and reminders stay device-local.

### Reading quality follow-up — 1 January 2027

`Passage` accepts an optional short source label, and `PassageList`/`Timeline` keep each group's label visible above its notes on Web/Mac and iPhone. `ui_present` layout review warns when a cited passage is repeated across quote components (Chart counts are exempt), and the model guide asks for labelled short lists, one display per cited passage and closed Disclosure labels that predict their contents. The shared reading fixture was recomposed to avoid duplicated notes. A second two-reviewer blind internal comparison rated the composed view 84 vs 73 for prose with both reviewers preferring the composed view; after label contrast, compact themes and inline caveat polish, a further two fresh reviewers rated it 89 and 87 vs prose 62 and 83. These are small synthetic internal reviews, not end-user research. See the [quality record](../../generative-ui-quality-2026-12-31.md).

### What ships in the first implementation

The hosted built-in Agent can choose ordinary text, inspect the component catalog and eligible passage handles, replace a complete candidate, or clear it. It can link multiple components through message-local state. The server uses `@json-render/core` for its schema, catalog and tree validation, with strict Zod props. The [Web and Mac renderer](../../../apps/web/answer-view.mjs) reuses the host's citation and composer paths, including the alternate assistant-ui thread. The [iPhone renderer](../../../apps/ios/AnswerView.swift) uses native SwiftUI controls and the existing service JSON decoder. Both clients consume the same flat spec. Neither runs generated scripts.

The implemented vocabulary is Stack, Columns, Disclosure, Heading, Text, Passage, PassageList, Timeline, Chart, Metric, Table, Choice, Range, Toggle, Checklist, Estimate, Draft and Replies. The host supplies the passage text, capture date and transcript label. Tap the whole passage to open the cited revision. Version identifiers remain in metadata. Charts count distinct cited records per group. The first profile has no generic table, arbitrary chart series, review actions, remote Agent support or streaming partial views. Later additions on 31 December: Checklist items bind to unique boolean state keys and ticking stays local (Reset restores defaults); Metric shows one labelled figure with optional context; Table shows a 1–6 column by 1–20 row comparison with one cell per column. Checklist, Metric and Table were added later on 31 December; Metric presents a headline figure with optional context, Table presents a 1–6 column by 1–20 row comparison with one cell per column, and each item binds to a unique boolean state key, the client renders native checkboxes, and ticking stays local (Reset restores the defaults).

An individual candidate may use 32 KiB of JSON, 16 levels of layout and 20 levels of arithmetic to bound per-message parsing and rendering. The existing 20-source window also applies to views. Catalog pages expose 40 handles at a time via `offset` and `next_offset`. An invalid replacement clears the pending candidate. The Agent can repair it or use text. A restarted worker must prepare its own candidate. Only committed answers appear on the client. Reopening starts from the saved defaults. Local choices and unsent drafts are separate from the saved answer.

## Start with the question

An answer should work when read aloud or reopened on a text-only client. When the user can learn something by changing a value, choosing evidence or comparing two versions, the Agent can put those controls beside its explanation. There is no new tab, mode switch or special command. The example chooser and JSON inspector belong only to the specimen.

| One podcast, four questions | A useful answer | Why this form |
| --- | --- | --- |
| How many microphones did we borrow? | “Two microphones.” Link to the cited transcript. | A single fact takes less effort to read than to explore. |
| How did my approach change? | A sentence followed by two passages. Compare the ten-question script with the three-question opening. | The exact words show what changed. The comparison uses ordinary columns and sources. |
| Which parts of recording did I write about? | A topic selector filters a list of dated passages. “Ask about this note” prepares an editable question about the visible selection. | The reader decides which thread to follow. Switching topics needs no model call. |
| How many evenings will it take to edit 90 minutes of audio? | Show assumptions, the formula, adjustable pace and time per evening. At four editing minutes per recorded minute, 45 minutes an evening gives eight evenings. Changing 45 to 60 gives six. | The user can try a different assumption without giving the Agent calendar access. |

These are examples of choices, never routing rules. A user may ask for just the answer, a table, an adjustable model or a particular arrangement. Respect that preference where supported. If the evidence is thin, show what is known and what remains uncertain. A quiet capture acknowledgement stays quiet.

## Bounded replies

Replies works when the next step is closed and one tap saves typing. The reader taps an option; the client sends that exact text as their next ordinary message. Write options in the reader's voice, as a reply they would send, not as a command to the Agent.

| Situation | Replies | Why |
| --- | --- | --- |
| Two versions conflict and the difference is already explained | Prominent: “Keep my original wording” / “Use the revised wording” | One consequential choice, no typing. |
| A comparison ends with two reasonable ways to continue | Quiet: “Draft an opening from the three questions” / “Compare both versions side by side” | Closed next steps of equal weight. |
| The reader's goal is still open: “What should I write about next?” | None; ask in prose. | Options would narrow an open question. |
| An estimate changes as a slider moves | None next to the result, or options independent of the slider value. | A fixed reply must not carry a stale number. |

The host enforces the boundary. The Agent declares Replies through `ui_present` with 2–4 unique options of 1–120 characters and chooses `quiet` (the default dotted-outline replies) or `prominent` (centered filled buttons for one consequential choice). The client owns layout, contrast, focus and touch targets, and hides the offer once a later user message exists after reopening. A tap goes through the ordinary conversation path, so unsent drafts, attachments, quoted references, privacy consent, run limits and permissions stay in force. Presentation still cannot approve or execute actions; any effect follows the normal review flow on the next turn.

## What the Agent controls

The Agent chooses whether to show a view, what to emphasize, which eligible data to use, the number and order of sections, nesting, linked controls, initial values, grouping, chart encodings, local calculations and follow-up opportunities. Several independent or linked explorations can share the same message. The client picks the layout for the available width, typography, native controls, accessibility, localization and focus. Tormie owns data access, reference identity, permission prompts and all claims about saved effects.

Offer the following guidance to the model, with catalog details available on demand.

> Answer the question directly. You may compose a view when it helps the reader inspect evidence, understand a relationship, try an assumption or make a choice. Choose any supported combination. Use the smallest useful interaction. Keep the text meaningful on its own. Use returned references for personal facts. Show the basis of counts, distinguish assumptions from observations, and keep actions separate from results. If the view cannot express an idea accurately, explain it in words. When a closed next step would save the reader typing, offer two to four Replies in their voice; keep open questions in prose.

No keyword-to-layout map, required first tool, fixed card sequence, UI quota or extra task-wide retry limit. A view is optional even when tools ran. Purely explanatory interactions can use user-provided values without reading Notes. Preserve the current tool and context restrictions in every mode.

## One vocabulary, many arrangements

Start with flat json-render specs consisting of a root, keyed elements, child IDs and optional typed local state. A model can combine primitives directly. Give reusable components narrowly defined semantics, so the catalog can stay small as new questions appear.

| Capability | Proposed components | Contract |
| --- | --- | --- |
| Layout and prose | Stack, Columns, Heading, Text, Disclosure | Semantic order, fit columns when both are readable, stack in the same order otherwise. Plain text and inert Markdown follow existing link rules. |
| Evidence | Passage, PassageList, SourceLink | Resolve opaque handles to checked excerpts and exact versions. Preserve the source layer and any gaps. The host supplies author labels, dates and source controls. |
| Exploration | Choice, Range, Toggle, Table, Chart, Timeline | Read a scoped collection or state value. An explicit interaction changes local state. Use labeled units and offer an equivalent list for every chart. |
| Calculations | Estimate, Metric | Typed, inspectable expressions over supplied constants, approved aggregates and local values. Units, assumptions and rounding must be visible. |
| Handoff | Draft, ReviewLink | Point to the currently selected data or an existing host-owned proposal. The host supplies the verb, destination, disabled state and outcome. |

A narrow vertical comparison uses Stack, Columns and two Passage nodes. Reuse PassageList with a Choice for stage, a time control, both or neither. Allow any valid data flow through the typed state contract. The same selected group can drive a chart, list and draft. Do not add a podcast-specific view or a separate tool for each chart.

The specimen implements a subset. Its three trees are inspectable. This smaller example shows a simple combination that needs no custom comparison component.

```json
{
  "root": "pair",
  "elements": {
    "pair": {"type":"Columns","props":{},"children":["then","later"]},
    "then": {"type":"Passage","props":{"ref":"a"}},
    "later": {"type":"Passage","props":{"ref":"b"}}
  }
}
```

Generate catalog schemas, examples, capability identifiers, platform fixtures and model guidance from one versioned definition. The server schema owns accepted types and bindings. The Swift and desktop registries implement the same semantics. New components require an accessible fallback, an example fixture and a cross-platform test. Avoid exposing platform layout coordinates, arbitrary URLs, style strings or executable scripts.

### State and computation

Each view has private state isolated by owner, conversation, message and view revision. Inside that state, `$bindState` on a control writes a declared scalar and `$state` reads it. Selections carry opaque keys. Scope and user grants live outside this store. Repeated controls may use the same key only with compatible domains. Use a pure derived-data graph for grouping, filtering, distinct counts, sorting and selected rows. Changes are synchronous local updates. Never send slider movement, search terms or form keystrokes to a model or analytics.

For the estimate, the prototype evaluates `ceil(divide(multiply(90, pace), time))`. The formula grammar is a Tormie component contract. json-render resolves bindings. Validate operators, capabilities, type, units, denominator, finite range and dependencies. Reject cycles before evaluation. Provide meaningful undefined states for missing inputs. Do not silently turn unknowns into zero. Preserve the original assumptions in the written answer. Label the adjustable result separately, with Reset. A changed estimate does not modify the saved answer.

In-session state survives an ordinary rerender, inspecting a source and returning to the thread. A new device opens the original saved answer with its defaults. Keep drafts under the normal account-bound composer rules. A follow-up can reuse prior meaning by explicitly attaching a reviewed selection. It must never inherit hidden UI state or stale authority. If the user asks for a modified view, the Agent may reuse authorized structure and stable element IDs to prepare a new answer. Older answers stay intact.

## How the Agent composes a view

Use a **presentation-only channel** in the hosted Agent runtime. The following new internal operations are proposed. They grant no access to Notes, credentials, devices, pages or external services.

| Operation | Inputs | Feedback to the Agent |
| --- | --- | --- |
| `ui_catalog` | Optional component names or capability query | Available components, props, binding types, examples, data shapes and current renderer support. Provide a compact manifest up front so familiar compositions need no discovery call. |
| `ui_present` | A complete candidate spec with stable element IDs, optional base revision for replacement | Prepared revision, issues with element paths, allowed alternatives, missing bindings and fallback reasons. The result says “prepared” until commit. |
| `ui_clear` | Current prepared revision | Drop the candidate for this turn. Text and completed operations are untouched. |

The operations can be invoked as needed, in any useful order. The Agent can inspect further evidence, revise its choices, simplify or finish with text. Keep the latest successfully prepared revision while editing. A failed replacement marks the candidate unresolved. Require a successful revision or explicit reselection before publication, so an obsolete draft cannot accompany a changed conclusion. Detect duplicate IDs, stale bases and replayed calls using run, attempt, call ID and payload identity. After an interruption, resume only the authorized run and return the current revision and status. Do not replay completed operations.

For an invalid binding, return a useful repair observation such as `{"status":"invalid","path":"elements.later.props.ref","reason":"not_in_current_evidence","repair":"Use an inspected handle from this turn or omit this passage."}`. Do not reveal whether an arbitrary ID exists. When multiple views are useful, compose siblings under a shared root. Each subtree can use independent state. Stable IDs allow subsequent updates without destroying focus.

### Integration with the current harness

- Negotiate `answer_view_v1` and a catalog version for a signed-in client. Prefer the common supported vocabulary. Clients with older registries show a meaningful fallback. Include the capability profile in checkpoint compatibility. It never changes Agent grants.
- Register the presentation operations as host-local model functions alongside the prepared-response path in [runs.mjs](../../../server/runs.mjs), using the existing broker and lease checks. Account for schemas in the actual input budget. Keep names reserved and separate from third-party MCP dispatch. Do not let a saved note, HTML block, code fence, tool result or old model turn register a view.
- [RunTools](../../../server/run-tools.mjs) restricts question-mode research to specific read tools. Preserve that data-tool policy. Add the UI operations explicitly as a separate output capability. The existing interactive question path excludes read-only turns. Avoid making research writable just to display a view. A presentation cannot answer a pending question, grant a scope or approve an action.
- Begin with explicit Main and Notes research questions on supported built-in Agent routes. The same composition works in a note discussion with that discussion's scope. Do not inject the feature into automatic imports, background capture, terminal reads or tasks. Extend to other Agent adapters once they can offer the same typed channel. Clients and providers without it retain current text and citations.
- A provider supporting a native structured side channel can submit the same candidate without an intermediate model round trip. Measure the extra cost of the function route. No mandatory second model, gateway, or repair call on the ordinary text path.

## Evidence and actions

**Inspect.** Assign compact handles to inspected passages or other authorized results. Keep a host registry binding each to the account, Agent, conversation, run, tool receipt, version, coordinate, hash and inspected range when available. The model may attach an interpretation to a group. It cannot declare a quote, authority, verified fact or success badge. Personal numbers shown as verified values come from typed source fields or deterministic aggregation. Label estimates and inferred labels. Free prose still requires source inspection and a correction path.

**Commit.** Run final grounding and any partial-answer substitution before attaching the view. Resolve the proposed bindings against the actual authorized saved citation projection and exact reads. Include view-only references in the requested grounding candidates without expanding the existing access, storage or quote budget. Reject an unsupported dependent block including its counts and labels. Discard the entire view if the remainder changes meaning. An ordinary missing component must never break valid text. A revoked authorization follows the existing withholding policy for text as well as views.

**Count.** [Grounding](../../../server/note-grounding.mjs) currently retains up to 20 sources in this path and can shorten quotes. [Question-mode research](../../../server/notes-research.mjs) can inspect part of a version. Show “among these cited notes” on a chart over those records. For monthly totals across a collection, obtain a separate authorized aggregate with a fixed scope, snapshot, time zone, coverage, unit and paged drill-down. Keep events separate from the dates their notes were created. Deduplicate by record where the unit is a note. Disclose overlapping groups. Zero citations does not establish zero activity.

| User action | Host response |
| --- | --- |
| Filter, sort, compare, recalculate, reset | Local state only. No model or write. |
| Inspect a passage | Reuse the exact reference. On desktop open a keyboard-accessible preview. On iPhone open the source sheet. Fetch only the authorized cited version if needed. |
| Ask about a selection or correct an interpretation | Show what will be included and prepare an unsent draft. Preserve existing text. Only Send starts another turn. A correction leaves the original untouched. |
| Expand hard search filters | Show the changed scope and open the appropriate new topic after the user's choice. A text cue does not enforce a data boundary. |
| Apply an edit, schedule, save a Space or perform an external action | Open the host's existing review or destination. Recheck current authority, target version and idempotency. Only a real receipt can show success. |

A scoped research question currently cannot include separate note references. For a follow-up, keep its existing filters and use the cited passage labels in the draft. For exact hard narrowing, add a server-validated selection contract or start a different scoped topic. Until then, promise “Ask about” rather than an exclusive filter. A durable interactive Space would require its own layout and state revisions and renewed access checks. The existing [Space](../../library-pages.md) permissions continue to apply.

## Delivery and recovery

Persist a versioned, normalized spec, defaults and immutable binding manifest against the assistant message, in the existing completion transaction. Reuse the exact evidence store. Avoid duplicating private excerpts into UI JSON. The server projects the optional `answer_view` only after visibility checks for that read. Apply the same projection to the final receipt and history before creating timeline tags. Integrate with existing spaces and schedule attachments without losing either on early returns. Prevent raw UI arguments from appearing in public tool history, API tokens, notification snippets, analytics, automatic sharing or future model context.

1. Stream regular text using the existing authenticated run events. For the pilot, activate the view only when its validated message receipt arrives. Keep the reader's scroll position. Reading a history page never plays a new animation or runs an action.
2. If measured wait justifies it, send a separate revisioned preview snapshot of complete validated subtrees. Keep text append offsets untouched. Preview controls can update local state only. On final receipt retain compatible values for unchanged IDs. Cancellation, lease loss, scope change or aborted output discards provisional UI.
3. Reconnect to the same run on a gap. Ignore duplicate and out-of-order revisions. Never resend a user turn, tool action or approval to restore a view. Persist the authorized projection (`answer_view`, its citations and `sync_tag`) in the account-bound Mac chat mailbox so a reopened conversation mounts messages and interactive views together from local state. Keep only what the server already projected for the owner, never inputs or visibility rules. Reconcile with the timeline tags on every open: a changed authorization or source replaces the cached row, and a read that loses access purges the page. Live runs and pending decisions are never cached. Purge local state on account change. A newer note revision keeps the old citation inspectable under current policy. A removed or inaccessible source must not be reconstructed from stale state.

Validate shape with json-render, then validate the catalog and application policy. Verify all children, slots, expressions, actions, source IDs, binding paths and derived values. Guard against cycles, oversized expansion and costly inputs per payload and render. Explain rejected inputs to the Agent. These safeguards protect UI responsiveness and do not impose a cumulative task limit. V1 omits executable content, arbitrary navigation, background watchers and general network functions because each would create an independent path to private data or side effects.

## Platform fit and alternatives

The [json-render core](https://github.com/vercel-labs/json-render/tree/main/packages/core) and [Swift package](https://github.com/vercel-labs/json-render/tree/main/swift/JSONRender) share a flat spec. Use their state and catalog APIs with a Tormie-owned vocabulary. Keep the existing Web/Mac conversation in [account-conversation.mjs](../../../apps/web/account-conversation.mjs). Mount a small DOM renderer beside saved attachments. The [React thread](../../../apps/web/assistant-ui/thread.tsx) can embed the same renderer. On iPhone, decode the optional field independently in [ServiceClient.swift](../../../apps/ios/ServiceClient.swift). Cover both [research](../../../apps/ios/RecordSearchView.swift) and [chat](../../../apps/ios/LiveWorkspace.swift). Respect Dynamic Type, VoiceOver, keyboard controls, RTL order, reduced motion, intrinsic layout and a text fallback.

[OpenAI's engineering account](https://openai.com/index/how-we-built-intelligent-ui/) demonstrates the benefit of expressive primitives with strong defaults. [OpenUI](https://github.com/thesysdev/open-intelligent-ui) is a reference for progressive content. [A2UI](https://a2ui.org/specification/v1.0-a2ui/) would be useful for independent upstream hosts, with explicit mappings for supported actions and state. Introducing its surface lifecycle now adds a second source of truth alongside saved messages. A dedicated template for every domain would require product changes for each new arrangement. A generic renderer still needs Tormie's evidence, accessibility and permission semantics.

## Delivery plan and review gates

| Milestone | Evidence required before expansion |
| --- | --- |
| Contract and fixtures | Derive the catalog and type tests. Run identical fixtures through JS and Swift, including an unseen arrangement of existing primitives. Verify resolved values, source IDs, order, fallbacks and edits. |
| Hosted pilot | Exercise real model choice on synthetic Main, research and direct note turns. Compare with text-only answers on a lookup, a disputed claim, exploration and an estimate. Test repair after an invalid candidate and no view when text suffices. |
| Web/Mac and iPhone | Verify a saved answer after reconnect, restart and another authorized device. Test accessibility, long translations, narrow layouts, offline behavior, wrong owner, edits, deletions and revoked grants. Never duplicate a send or save. |
| Extension | Evaluate preview streaming, broader chart types, saved Spaces and other Agents using measured task benefit. Turn off the capability without invalidating written history. |

Measure time to the correct original, success tracing a disputed claim, correct recalculation, unnecessary turns, first text and first usable view latency, additional model calls, invalid-spec repairs and fallback frequency. Compare like-for-like tasks. Track timings and counts without recording prompts or private props. No hidden side effects or unauthorized source disclosure are acceptable. A high rate of generated UI has no inherent value.

**Initial design spike.** The design specimen uses local sample data and a hand-written renderer. Its three JSON fixtures passed structural validation with @json-render/core 0.24.0 and built component trees in [JSONRenderCore at 0e1893d](https://github.com/vercel-labs/json-render/tree/0e1893d47fe889fdf0e31c567e81675104aaab00/swift/JSONRender/Sources/JSONRenderCore) using string renderers. The Swift check changed the stage binding and observed the list's selected value. Chrome and WebKit exercised all four examples at 320, 390 and 1280 CSS pixels. These checks do not establish model quality, native rendering, service integration or device acceptance.
