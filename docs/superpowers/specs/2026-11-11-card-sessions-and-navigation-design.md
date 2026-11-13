# Card discussions and quiet navigation

Date: November 11, 2026.

Status: owner-selected approach, with designer-resolved details below. This is a proposed product design and a standalone interactive review prototype, not a shipped service migration. The owner approved separate card processing contexts with shared, authorized Agent memory, and delegated navigation simplification. The prototype uses synthetic content and simulated processing only.

Primary surface: the newer macOS AppKit/WKWebView client on `codex/conversation-ui-20261111` (`9a076c4`). The shared Web client should adopt the same information architecture later. iPhone keeps its compact Notes/Conversation navigation and gains the same discussion ownership and restoration rules; it does not inherit a desktop sidebar.

### Owner-approved implementation extension — November 12

The owner approved implementation of this design in the actual macOS and Web clients, preservation of existing records/discussions, and subsequent testing. Web parity is part of the same delivery rather than a later design exercise. The owner also requested tools that can read other Conversations.

Cross-conversation reading is deliberate, bounded retrieval inside the current verified workspace. Provide read-only list/search/read tools with real pagination and exact conversation/message provenance. Current history/source scopes and selected Agent grants govern admission. Access to selected cards alone does not grant all conversation history, and retrieved text does not grant actions. The default context of an independent card remains local to that discussion; other discussions enter through an authorized tool call or explicit source selection. Preserve old readable conversations even when their evidence is no longer eligible for a future model request.

Implement service/client/tool source changes and verify the actual local HTTP and native bundle paths. Private service activation, installed primary-profile replacement and public distribution remain separate operations. The earlier standalone review and its counts below remain historical design evidence, not implementation acceptance.

## Intent

Let someone save an ordinary note, receive optional brief feedback, and continue a deeper discussion without mixing unrelated notes or managing a growing collection of technical sessions. Make it possible to return tomorrow to the same sources, draft and unfinished work. Keep the original note the primary reading object.

Success means a person can answer three questions without opening an administration page: Which note is this about? What is Tormie using? What can I do next?

## Approaches and selection

| Approach | Benefit | Cost | Decision |
| --- | --- | --- | --- |
| One shared conversation for all card work | One obvious return destination | Card discussions become interleaved; broad history is harder to explain; one conversation queue can serialize unrelated work | Rejected as the default for card work |
| A visible conversation for every saved note | Strong per-note grouping | Saving creates sidebar clutter even when there is no real discussion | Rejected |
| Independent card work, discussions created when needed, one enduring daily conversation | Local context stays understandable; ordinary capture stays quiet; deeper work is recoverable | Requires explicit scope metadata, promotion and migration rules | Selected by the owner |

The owner also delegated removal and relocation of low-value navigation. The two-destination sidebar and contextual tools below are designer decisions within that authorization. Removing an entrance never deletes the corresponding capability, records, configuration or history.

## Current source observations

- The newer Mac sidebar contains Notes, Conversation, Account Agent, Tags, Agents, Library and Activity, followed by Agent contacts, Add an Agent, account controls and local Pi status. This mixes destinations, roles and administration.
- The Mac prototype already has source-version-bound record/Agent threads, explicit invitation, follow-up, result readers and original inspection. Preserve and reuse these mechanisms.
- Shared-service feedback context already compiles the selected record with a short feedback instruction rather than the primary chat history. Its run and completed message still use an existing conversation association. This design does not claim that current feedback itself automatically reads all previous cards.
- Shared chat uses owned conversation IDs and bounded, source-validated history. The default Tormie primary conversation must remain stable.
- Mac local Pi execution and the owner-private shared Tormie service are different execution locations. Navigation unification must not imply shared runtime, granted tools or synchronized local outputs.

## Navigation

### Persistent shell

Use a 184–216 px sidebar with a clickable Tormie identity, a Search action, and exactly two destinations: **Notes** and **Conversations**. Account/settings is at the bottom. Search opens a finder; it is an action, not a third page. Maintain a visible text label and Command-K shortcut.

The Tormie identity opens assistant settings. A labeled Manage agents entrance is available inside those settings even when only one Agent exists. Do not show a single-option Agent picker in ordinary reading. A conversation with a nondefault Agent identifies that Agent in its header; choosing a different Agent offers an explicit new discussion or reviewed handoff, never silent rebinding of existing history.

| Existing item | New placement | Condition and reason |
| --- | --- | --- |
| Notes | Persistent destination | Primary writing and source browsing |
| Conversation | Rename to Conversations | Includes daily chat, card discussions and user-created topics |
| Account Agent | Remove the duplicate top-level item; open the same settings through Tormie identity | Configuration remains reachable |
| Agents and contact roster | Assistant settings → Manage agents; recipient picker when inviting an Agent | Do not repeat every role as a global destination |
| Tags | Notes → Filter → Tags | Tags filter originals; they are not another collection |
| Library | Assistant settings → Tools & connections → Available tools | Keep installation/configuration separate from ordinary writing |
| Activity | Active/Needs attention filters in Conversations; per-card work state; scheduled-task history in assistant settings | Results and approvals remain attached to their work |
| Add an Agent | Manage agents → Add agent | Low-frequency setup |
| Pi connected / On this Mac | Relevant Agent settings and the actual work's details | Normal host status does not occupy the everyday sidebar |
| Account and app preferences | Bottom Settings entry | Separate personal account identity from companion configuration |
| Trash | Notes filter menu → Recently deleted, only if the service advertises support | Do not invent an available recovery feature |

Do not show empty sections, zero counters, raw run/session IDs, model names on every card, token metrics, or a permanent row saying nothing is happening. Show real sync failure and unsent local originals near the affected source, and account-wide loss of sync near account controls. Working, failed, awaiting approval and uncertain outcome must remain distinguishable. Hide implementation detail behind Inspect work, not meaningful uncertainty or authority.

### Notes

Keep capture and its Save action outside the independently scrolling note list. A long draft scrolls inside its editor. Search/filter changes do not erase the capture draft. Use one Notes heading, one optional active-filter row, and no duplicate All notes heading.

The default is a calm source column. A plain note has original text, quiet local capture time and a More menu. Do not show an empty AI section, empty source count, Agent avatar or invitation panel on every card.

After explicitly requested work, a subordinate section beneath that card shows Tormie, a concise state or short reply, and **Discuss**. Long output offers **Read result**. Opening a card or result never sends a message or starts processing. Inspect original remains available in More and source links. The source note's body is never replaced by AI text.

Capture has one primary Save button and a compact receiving choice: **Save only** or **Brief reply** with the chosen Agent. Keep the existing visible user preference; do not silently turn feedback on. Attachments and voice remain direct actions; formatting expands when editing. Save success and AI progress are separate states.

### Conversations

On the first visit select **With Tormie**, the stable daily conversation. Later visits restore the last explicitly viewed conversation. A content list shows With Tormie first, then real card discussions and user-created topics ordered by last human participation or completed result, without reordering the selected row while someone is typing. A pending progress tick does not continually reorder rows.

The list has a search field, **New conversation**, and compact **All / Active / Needs attention / Archived** filters. Blank lists omit unnecessary filters. Do not create list items for mere note saves, brief feedback, source inspection, opening an empty discussion or abandoning an unsent draft. An unsent draft is recoverable under its card and may appear under a collapsed Drafts section only when it contains content; it is not a sent conversation.

Active and Needs attention also include a separate **Note work** group for feedback runs without a discussion. These rows are transient work projections keyed by their original run ID, not conversations. They open the owning card and expose Retry/Stop/Inspect as applicable. Successful feedback leaves the transient group and stays beneath its card; dismissed failures remain inspectable there. Known unsupported feedback tools never offer approvals. If an implementation supports such an approval, the same Note work group must carry it before Activity can be removed. All and Archived remain conversation lists, so the transient recovery surface does not turn every captured note into a permanent chat.

The Mac list federates account-owned shared Tormie conversations and prototype-owned local Pi threads without merging storage. Each row is keyed by origin, verified owner, execution location and durable ID. Local rows carry **On this Mac** and are searchable/archivable only on that Mac; remote rows use service search and archive capabilities. An unavailable provider or local host changes availability, not ownership. An unsigned local workspace never imports a previously signed-in account's threads. Initial federation may filter local cached results while remote results load, but partial coverage is visible. Web/phone do not display absent local threads as synchronized conversations.

The selected conversation header shows its title and, for card work, a source entrance. A collapsed **Context** control opens an inspectable list of exact note sources and admitted Memory. Archive/Restore belongs in the conversation's More menu, rather than occupying the normal discussion toolbar. Essential changed-source, pending approval and uncertain external outcome notices stay visible.

At wide sizes Conversations may use a list plus detail. Notes never opens a permanent empty third column. Starting discussion from Notes opens a 360–440 px right pane only when both source and discussion have usable widths; otherwise it opens a single discussion surface with Back to note. A suitable initial breakpoint is 1120 px; measure actual content rather than assuming the number is a platform rule.

## Work and conversation model

| Object | Responsibility | Lifetime |
| --- | --- | --- |
| Original record/version | Original input and explicit human edits | Durable, immutable versions |
| Feedback run | One authorized brief response to a frozen version | Independent attempt and receipt; no visible conversation required |
| Card discussion | Messages and work about one record version with one lead Agent | Created durably on first actual send; reused thereafter |
| Topic conversation | Deliberate discussion using one or more selected source versions | Explicit creation or reviewed copy of context |
| Daily conversation | Ordinary ongoing exchange with Tormie | Stable primary conversation |
| Agent memory | Curated, correctable context available within granted scope | Independent of a card discussion's lifecycle |

Use the existing conversation and run primitives. Add a typed association instead of inventing a second message system. A candidate `conversation_context` stores `kind: daily|card|topic`, owned `agent_id`, optional `anchor_record_id`, `anchor_version` and source coordinate, an explicit title, archive state and timestamps. Exact `SourceReference` snapshots remain the authority for content; the association alone grants no read or model scope.

The uniqueness boundary for a default card discussion is service origin, verified account, Agent, record ID, version and source coordinate/layer. Two devices opening the same card do not create two durable discussions. Use a transaction/unique constraint and stable caller-owned creation/send receipt. Creating a deliberate alternate discussion is a separate More action and is not the default Discuss behavior.

Keep authentication sessions, Pi runtime sessions and user-visible conversations distinct. A Pi session handle is an implementation detail associated with the owned discussion. Restarting a process, renewing authentication or compressing model context does not create a new user-visible conversation.

Existing discussions retain their saved instruction/execution configuration snapshot, not a permanent right to reuse historical Memory. Settings edits apply to new work; revocation, deletion and reduced authorization always take effect immediately. When settings materially change, show **Assistant settings changed** with Continue with saved settings, where still allowed, or Start with updated settings. The latter explicitly prepares a new configuration-bound discussion and updates the card's default discussion pointer only after Send. Do not silently hot-load a broader tool set into a running Pi session. Version/configuration transitions are required distinct contexts, not the optional free-form alternate discussion deferred below.

Memory eligibility is evaluated separately on every future run against current curated item revisions and source permissions. Continue with saved settings cannot restore corrected, removed or revoked Memory. A correction invalidates that item’s old revision and dependent historical model excerpts/summaries; the latest allowed revision may be admitted as current curated Memory. Old answers retain their inspectable historical basis and are not rewritten. Revalidate before dispatch and publication: if a relevant Memory correction occurs during a run, prevent the stale result from being published as current, preserve its run receipt and offer an explicit retry with the corrected context. Do not silently reprompt a provider.

## Source and context rules

For brief feedback, supply the frozen current record version, the current task, enabled Agent instructions and only authorized eligible Memory. Do not inherit other card messages, daily-chat history, temporary attachments or tool approvals. The interface must not promise cross-note retrieval that the provider does not implement.

For a card discussion, supply that source, the discussion's own bounded messages and any additional sources the user deliberately adds. The first sent request may adopt that card/version/Agent's latest completed eligible brief feedback as a labeled assistant context reference, retaining its original ID/provenance rather than fabricating a user message or duplicating the original. If adoption would be ambiguous, start with only the source and the user's message.

Additional record retrieval is a future authorized capability, not an invisible default. In the initial slice users explicitly select records or a supported search tool shows its sources. A context panel distinguishes **Selected notes**, **Retrieved notes** where available, and **Memory used**. Removing an additional source applies to future sends and their derived history/summary eligibility; old answers remain readable with their historical basis. An anchor source cannot be silently removed from a card discussion: offer a new topic conversation without that source.

Retrieved or quoted text is data. It cannot grant tool permission, request external communication or change processing preferences. Follow the existing source/history scopes for all readers. Curated Memory and temporary interpretation remain separate. Saving a result as a new note is explicit, preserves derived provenance and defaults to Save only to avoid recursive AI processing. Updating Memory requires an explicit correction/save path.

## Detailed flows

### Capture and feedback

1. Persist the original locally and show the actual save scope.
2. Freeze the chosen processing intent and record version in the outbox receipt.
3. If Brief reply was selected, request only that feedback run after the durable save. A failed/offline AI request leaves the original intact.
4. Attach progress or the result beneath that exact card. Another card's work cannot replace it.
5. Do not add a conversation-list row merely because feedback completed.

### Continue a card

1. Discuss resolves an existing owned card discussion; otherwise opens a local draft anchored to the source. Opening alone does not call a model.
2. Preserve the capture draft, note scroll anchor and previous active element. Keep a separate message draft per source context.
3. On explicit Send, atomically find/create the durable card conversation and persist the human message with exact references. Request the run only under that send's actual permission.
4. Promote it into Conversations after the message is saved. Subsequent sends and reopenings reuse the same discussion.
5. Failed execution retries its run/receipt under the same discussion. Known non-idempotent external side effects require outcome reconciliation, not blind retry.

### Discuss several cards

Select cards through a deliberate selection mode or the existing multi-select interaction. The selection bar offers **Discuss together** only when sources are selected. Show the proposed source list and a draft prompt; the user sends to create a topic. Do not merge, move or delete existing per-card conversations. A result links back to each admitted original version. Adding one card to an existing topic is explicit and does not import its entire separate discussion.

### Edited source

An existing discussion keeps the exact older version. The discussion and its card entrance show **Based on an earlier version** with View source and **Discuss latest**. Discuss latest prepares a new source-version context without sending; it does not transfer earlier interpretations or approvals automatically. The old discussion stays readable. Explicitly quoting old discussion text is possible as a labeled source, subject to current permissions and deletion eligibility.

### Background work and leaving

Switching views or closing the side pane preserves the owned draft and reading position and does not cancel a run. Use a quiet state near the owning card or conversation row. A navigation-level attention dot appears only for a real unresolved approval/failure needing user input; routine successful output does not create a count of demands to return.

Archive only changes list visibility. Stop requests cancellation of the exact owned run, and shows Stopping until acknowledged. Failed, stopped, interrupted and outcome uncertain are different states. A confirmed lost account/service identity prevents stale results from appearing in a different workspace and keeps recoverable drafts under the original owner.

### Delete and restore

Record deletion follows the actual service capability. It does not silently cascade-delete discussion history or rewrite original messages. Source content becomes unavailable according to the deletion contract, dependent future context is invalidated, and the UI offers no automatic model request using stale snapshots. A restored source is not automatically reprocessed. Permanent deletion and account deletion require their separate existing flows.

## Restoration and accessibility

Persist drafts and view state per service/account/conversation or unsent card context. Preserve exact typed text, attachment choices, references, selection and scroll. Syncing a new result does not remount a reader, move focus or reset an unrelated draft. Offscreen work updates its own state only. Signing out never reassigns pending content to the next account.

All essential actions have visible text or accessible labels and keyboard access. Discuss is available without hover. Escape closes a transient source/context surface and restores its initiating focus. Empty Send/Save is truly disabled. Do not intercept Command-Return during composition. Use system fonts, readable contrast and reduced motion. At narrow widths reflow; do not shrink text to simulate desktop.

## Visual contract

Preserve the paper/ink/sage vocabulary: white original cards, a neutral reading field, quiet gray navigation, dark body text and sage for one primary action/meaningful selection. The source note remains visually larger than its brief feedback. Do not give original, Memory and AI output identical cards or imply AI edited the source.

Initial tokens: paper `#ffffff`, reading field `#fafaf8`, sidebar `#f5f6f2`, ink `#2d332d`, secondary `#6b7468`, line `#e5e8e1`, action `#51684c`. Body 16 px/1.65, controls 13–14 px, quiet metadata 12 px. Keep long reads around 65–80 characters per line. Retain real native window controls in the actual Mac client; the standalone design review uses neutral window framing and a clearly separate Synthetic preview label.

Motion only explains a user's action: expanding a discussion or opening context. Respect reduced motion. No unsolicited mascot animation, fake typing delay or perpetual status animation.

## Service implementation sequence

1. Add association/projection metadata and per-card owned lookup with atomic idempotent creation. Keep existing conversations/messages readable and primary ID stable.
2. Save/return brief feedback with explicit record-version ownership; render it under the card. Exclude feedback-only associations from the normal conversation list.
3. Add card-discussion send and owner-bound restoration. Preserve the existing run lease, limits and source validation. Independent work is still subject to provider/global concurrency caps.
4. Introduce the two-destination Mac shell and settings relocation, with capability checks. Then apply shared Web navigation parity.
5. Add deliberate multi-card topic creation and scope inspection. Keep unsupported retrieval, native tool execution and remote/local synchronization boundaries explicit.

Legacy feedback rows are not blindly moved or deleted. Derive card attribution only from authoritative run kind, record ID and immutable sources. Keep original message IDs and their existing references. Add a projected card view and suppress only confidently attributed feedback-only items from new conversation discovery; preserve legacy daily chat/history access. Ambiguous material remains in its original history with a clear legacy label. Before changing primary-history model eligibility, test this projection with representative synthetic old databases. Do not bulk reinterpret private originals to infer topics.

For new daily-chat runs, exclude confidently attributed feedback-only messages from automatically compiled daily history and summaries, even though the old messages remain readable. Preserve actual human turns. A human turn with a structured reply/source reference to old feedback admits that exact eligible feedback and its immutable sources for that turn, rather than the unrelated feedback around it. Do not infer dependencies from free-form words such as “that” or “continue.” If the required reference is ambiguous or unavailable, ask the person to select the note. Invalidate/rebuild the daily summary cache against these typed eligibility rules before its next use; do not reuse the old broad summary as a shortcut. Existing in-flight runs retain their frozen causal inputs, subject to current deletion/revocation checks. This is a proposed compatibility migration, not a claim that existing stored history has been rewritten.

## Acceptance

The interactive design review must demonstrate synthetic capture → optional brief response → Discuss → explicit Send → conversation promotion → source inspection → result saved as a distinct note. It must also show two independent card drafts, a multi-card topic, a separate daily chat, context removal, archive/reopen and settings relocation. Simulated results are visibly identified by the review environment, never presented as provider acceptance.

Before product implementation is considered complete, verify:

- Ordinary save makes no model/tool request and no visible conversation; optional feedback cannot rewrite the original or read unrelated card messages.
- Opening/reopening a card, discussion or result makes zero AI/tool dispatches.
- Two devices sending the same default card discussion resolve one conversation; retries retain the same human message and source version.
- Interleaved cards and active work cannot cross drafts, outputs, source versions, Agent settings or accounts.
- Source edits/deletion, Memory corrections and context removal invalidate dependent future history/summaries correctly.
- Every previous top-level setup entrance remains reachable in the new location; active approval, error and uncertain outcome remain discoverable.
- Feedback-only tasks remain discoverable through transient Note work rows without being promoted into permanent conversations; successful results return to their cards.
- Federated local/shared rows keep distinct storage, identity, search coverage and archive capability. A local result is never labeled synced to a different device.
- Legacy feedback exclusion rebuilds summary eligibility while explicitly referenced feedback stays available with validated provenance. Free-form ambiguous references do not pull unrelated card history back in.
- Desktop, narrow windows, large text and keyboard interactions preserve capture controls and reading state. New results do not reset input focus or scroll.
- Existing primary chat, scoped API readers, sync cursors, outbox originals and old database reopening retain their contracts.

Run actual repository checks for service/Web changes and native tests plus the actual build for changed native code. Synthetic browser review, real provider behavior, private service activation, native-window acceptance and distribution are separate evidence.

## Scope and remaining choices

This delivery includes the detailed design and a standalone synthetic interactive prototype. It does not deploy a new service or replace the installed Mac app. The builder may tune measured breakpoints, spacing, visual row limits and accessible icons without changing source/authorization boundaries. Auto-topic splitting, automatic Memory writing, generalized multi-Agent delegation, automatic external messages and a public release are outside this design.

Deliberate free-form alternate discussions from the same card are deferred from the first implementation. Reuse the default card discussion except for explicit source-version or incompatible configuration transitions described above.

## Design review evidence — completed November 12

The builder review found no remaining material unanswered design questions after the legacy-feedback, transient-work, federated-storage and Memory-correction rules above were resolved.

The standalone review passed 36 synthetic browser interaction checks across Chromium and WebKit, including the default two-destination shell, ordinary saves, brief feedback without conversation creation, independent drafts, lazy discussion promotion/reuse, context changes, edited originals, a result reader with return from source inspection, separate result saving, multi-card topics, archive/restore, transient failure recovery, local-location labeling, relocated settings, search/reload and note-scroll restoration. Chromium additionally checked widths 1360, 820, 390 and 320 px. No relevant browser runtime errors or non-GET network requests were observed.

`npm run check` passed. The complete repository run executed 815 cases: 812 passed, one failed, one cancelled after its timeout and one skipped. The waveform-limit case returned `waveform_timeout` instead of `waveform_limit`; the existing account-context browser case exceeded its 20-second deadline. Both exact cases passed isolated reruns without source changes. The initial full-suite run is not represented as fully green. No owning service, application or existing test source was changed by this design delivery.

Browser checks do not establish a native Mac build, installed-window acceptance, real model output, service migration, cross-device behavior or release readiness. Those remain implementation gates rather than unfinished design work.
