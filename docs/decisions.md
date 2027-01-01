# Decisions

## 2027-01-01 — iPhone AnswerView gate matches the component catalog

`AnswerView.allowed` now includes `Checklist`, `Metric` and `Table`, matching the server catalog. A parity test compares both the iPhone gate list and the Web renderer switch against `ui_catalog` keys so new components cannot silently disappear on one client. See the [quality record](generative-ui-quality-2026-12-31.md).

## 2027-01-01 — Shared SwiftUI card chrome on iPhone

The five native chat card views now share one private `ChatCardChrome` modifier for paper surface, padding, tint and disabled state, plus one conflict-message helper, while keeping their labels, controls and accessibility identifiers. Web and server cards already share the action contract from the twenty-seventh pass. See the [quality record](generative-ui-quality-2026-12-31.md).

## 2027-01-01 — Reading labels, inline estimate caveat and final blind check

Passage/group labels are 13px green (dates and captions weight 500), the reading fixture uses one labelled themes line and states the capture-date caveat in the open estimate section, and the optional disclosure is named Estimate assumptions. A fair two-reviewer blind comparison after these changes rated the composed view 89 and 87 vs prose 62 and 83; both preferred the composed view. See the [quality record](generative-ui-quality-2026-12-31.md).

## 2027-01-01 — Optional local embedding recall for Agent note search

Agent card search can optionally append a local-only semantic recall branch when `TORMIE_EMBEDDING_URL` (loopback HTTP(S), e.g. Ollama `/api/embed`) and `TORMIE_EMBEDDING_MODEL` are configured. Vectors live in a rebuildable `note_semantic` derived table keyed by owner, record version, revision hash and model; they are computed lazily from original text, derived transcript and tags, never from attachments or place metadata, and never replace originals or revisions. The route prepares a query vector and degrades silently to deterministic search on provider failure. Semantic candidates must satisfy explicit media constraints, account/scope exclusions and literal-mode rules; standalone candidates require a high similarity threshold and are capped, while existing literal/attachment hits may add at most one same-tag cross-language candidate. The deterministic lexical, concept, People, place, media and time paths remain unchanged by default. Evidence: `server/semantic-index.mjs`, `tests/server/semantic-index.test.mjs` 4/4, and `scripts/agent-eval/retrieval-scenarios.mjs` with local `qwen3-embedding:0.6b` raising note recall from 55/67 to 65/67 without extra records or negative leaks. Full `npm test`, browser and device acceptance were not run.

## 2027-01-01 — Visible source labels and duplicate-passage review

`Passage` accepts an optional short source label and `PassageList`/`Timeline` keep their group labels visible on Web/Mac and iPhone. `ui_present` layout review warns when a cited passage repeats across quote components while leaving Chart counts exempt, and guidance asks for labelled short lists, one display per cited passage and predictable closed Disclosure labels. The shared reading fixture was recomposed without duplicated notes; a second two-reviewer blind comparison rated the composed view 84 vs prose 73 (both preferred the composed view; internal and synthetic, not end-user research). See the [quality record](generative-ui-quality-2026-12-31.md).


## 2027-01-01 — Shared action-card contract and one mount registry

Editable conversation cards now share one contract instead of per-card glue. `server/card-contract.mjs` owns the standard card table, owner/message scoped persistence helpers and idempotent action receipt; `apps/web/card-contract.mjs` owns the root element, UUID guard, Escape and Cmd/Ctrl+Enter convention, form submit forwarding, status line, conflict text and queued background updater; `apps/web/chat-card-mount.mjs` lists all six card kinds in one registry used by `account-conversation.mjs`. Existing payloads, receipt scopes and behavior remain unchanged; a new card kind adds one registry entry and follows the contract instead of copying keyboard/status/refresh branches. Full iOS system typecheck now passes; simulator rendering remains open because no iOS simulator runtime is installed on this machine. See the [quality record](generative-ui-quality-2026-12-31.md) and the [generative UI spec](superpowers/specs/2026-12-21-generative-ui.md#action-card-contract-update--1-january-2027).
## 2026-12-31 — Local reminder states join the next-turn context

Reminder cards remain device-local, but Web/Mac now attaches the newest up to eight card states (`pending`, `saved` or `dismissed` with optional ISO time) to the next message. The outbox and server validate bounds and shape, keep only cards owned by the same user and conversation, and add at most three to the owner-data card envelope for the next model turn. This creates no server reminder and exposes no card belonging to another conversation. iPhone sends the same bounded states using its local reminder store and per-account dismissed flags. See the [quality record](generative-ui-quality-2026-12-31.md).

## 2026-12-31 — iPhone reminder cards use the device reminder scheduler

iPhone chat now sends the reminder-card capability header and renders `reminder_cards` with the same boundary as Web/Mac: the Agent only proposes an exact saved note version and optional future time; the owner chooses a time and saves, which calls the existing iPhone `RecordReminders` scheduling path, keeps notification copy generic and reuses its permission errors. Scheduled cards can change time or cancel; dismissing stores only a per-account card-id flag locally and shows a Not saved receipt. No server reminder is created by the card. Simulator scheduling/delivery and a completed full Swift typecheck after the latest views remain open. See the [quality record](generative-ui-quality-2026-12-31.md).

## 2026-12-31 — iPhone collection cards follow the saved schema

iPhone chat renders `collection_cards` with the same review loop as Web/Mac: film status and star controls save directly; Edit entry edits the title, built-in film/book values and every saved schema field type; Save, Undo, Dismiss and conflict Refresh call the existing owner-session card routes with an idempotency key and owner-epoch check. Dismissed cards keep only the minimal receipt, and the source note opens at its exact stored version. Simulator rendering and a completed app typecheck after this pass remain open, while the earlier Memory/Place iOS typecheck passed. See the [quality record](generative-ui-quality-2026-12-31.md).

## 2026-12-31 — iPhone reads saved Places cards in chat

The iPhone chat decodes and renders read-only `place_cards` with the same summary as Web/Mac: each saved place expands to its linked note titles and dates, or stays collapsed on arrival, with no map or write action. Empty cards are omitted. The view reuses existing Places strings and adds no interface catalog entries. Simulator rendering and a completed app typecheck remain open. See the [quality record](generative-ui-quality-2026-12-31.md).

## 2026-12-31 — iPhone reviews Memory cards in chat

The iPhone chat decodes and renders `memory_cards` with the same review loop as Web/Mac: pending wording stays editable with Now or Over time and an optional end date; saving, dismissing, editing a saved item, Undo and cancelling an edit call the existing owner-session card routes with an idempotency key. Private-material, expiry and revision checks remain server-side, and the view reuses existing shared interface strings. Simulator rendering and a completed app typecheck remain open. See the [quality record](generative-ui-quality-2026-12-31.md).

## 2026-12-31 — Confirm note reminders in a local Reminder card

Asking the Agent to be reminded about a note produces a pending Reminder card instead of a silent schedule. The Agent can only propose an exact saved note version and optional future time through `tormie_reminder_propose`, offered only to clients that advertise reminder-card support. The owner chooses the time and saves; the card then writes the existing account-local reminder store and scheduler, and can be changed, cancelled, re-saved or dismissed locally. Reminders stay device-local as decided earlier; the server records only the card attached to the reply, isolates it to the owner session and hides it with withheld evidence or an unavailable source. iPhone keeps its native reminder UI for now. See the [quality record](generative-ui-quality-2026-12-31.md).

## 2026-12-31 — Saved places answer with a read-only Places card

Questions about saved places in Web or Mac chat attach a Places card to the committed reply instead of answering in prose alone. The Agent reads saved place associations through `tormie_places_summary`; only notes with a saved place are counted, excluded sources are omitted, and places rank by linked-note count and latest note. Each place expands in the reply to show its notes, and each note opens its exact saved version on Web/Mac and iPhone. The card itself has no map or write action, is projected to the owner session only, and is hidden with withheld evidence. See the [quality record](generative-ui-quality-2026-12-31.md).

## 2026-12-31 — Dismissed collection receipts keep only a label

Dismissing a collection card stores only its id, dismissed state, category name and title. Editable fields, impression, source reference and previous profile are removed; the Web renderer shows the minimal receipt after reload. See the [quality record](generative-ui-quality-2026-12-31.md).

## 2026-12-31 — Removed card targets disappear

A saved contact card whose People profile was removed, or a collection card whose entry was removed, category changed or source note excluded, is dropped from message projection, conversation card reads and the next-turn envelope. Pending review cards remain until decided; dismissed receipts stay compact. See the [quality record](generative-ui-quality-2026-12-31.md).

## 2026-12-31 — Keyboard editing in chat cards

The four editable chat cards share one keyboard convention scoped to each card root: Escape cancels the active inline edit without saving or dismissing a saved or pending record, and Cmd+Enter or Ctrl+Enter invokes the card's existing Save action when its editor is open and idle. Handled shortcuts suppress the surrounding panel's Escape handling; pending contact and Memory cards are never dismissed by Escape, and schedule and collection cards keep their existing Cancel behavior including queued updates. See the [quality record](generative-ui-quality-2026-12-31.md).

## 2026-12-31 — One current state per card target

Saved contact, collection and Memory cards are projected against their live record before reaching a client or the next-turn card envelope. If another card or Library edit advanced the record revision, older cards show the latest values, receive the new revision and lose a stale Undo; a forgotten Memory card collapses to a dismissed receipt. The context envelope keeps only the newest card per target. See the [quality record](generative-ui-quality-2026-12-31.md).

## 2026-12-31 — Metric and Table for structured answers

Add Metric and Table to the shared answer-view vocabulary so comparisons and search-result summaries do not fall back to prose or long lists. Metric shows one labelled figure with optional note; Table enforces unique labelled columns and one cell per column per row, renders in a scrollable paper frame and stays presentation-only. Web and iPhone share a fixture and native renderers. See the [quality record](generative-ui-quality-2026-12-31.md).

## 2026-12-31 — Local Checklist in interactive answers

Add Checklist to the shared answer-view vocabulary so the Agent can present a short followable list. Each item binds its checked state to a unique boolean state key; ticking changes only the view, Reset restores defaults and no message or write is sent. Web uses native checkboxes and iPhone maps the same fixture to native tappable rows. See the [quality record](generative-ui-quality-2026-12-31.md).

## 2026-12-31 — Review personal Memory proposals in chat

An explicit request to remember something in Web or Mac chat produces an editable Memory card instead of a silent write. The Agent can only propose one statement through `tormie_personal_memory_propose`; the owner edits the wording, chooses Now or Over time, adds an optional end date and saves. Saved cards can be corrected and their last correction undone under the displayed item revision. Privacy filtering and expiry checks run on every save, and the next turn already receives the saved Memory through the normal personal-context envelope. See the [quality record](generative-ui-quality-2026-12-31.md).

## 2026-12-31 — Next turn sees the latest card edits

When the owner changes a contact, collection, schedule or Memory card, the next hosted model turn receives a bounded envelope of the latest saved card states from that conversation. The envelope is owner data, never instructions, scope or permission; contacts and collections require current collection access and exclude collection cards whose source note is excluded, while Memory cards project through their own card refresh rules and collapse forgotten items to a dismissed receipt. Complete details still come from ordinary tools. This keeps follow-up answers about a card from repeating stale reply text. See the [quality record](generative-ui-quality-2026-12-31.md).

## 2026-12-31 — Collection writes return editable cards

When Tormie writes a film, book or custom collection entry in an interactive Web or Mac conversation, the saved reply carries an editable card instead of text alone. Film cards offer direct status and star controls; every category has an inline editor, one-step Undo for saved edits, a dismissed receipt and conflict-safe Refresh. The service checks the displayed revision and exposes cards only to the owner session. Destructive removal stays in Library, and iPhone keeps its existing entry view for now. See the [quality record](generative-ui-quality-2026-12-31.md).

## 2026-12-31 — Edit a schedule in the reply card

A Main schedule card no longer only opens the Tasks inspector. Web and Mac can load its instructions, enable or pause it, and edit its title, prompt, start, zone or repeat inline. Saves send the reviewed task version; a conflict preserves the draft and shows the latest version before either side is chosen. A background message refresh keeps an open editor and conflict choice alive. Destructive removal stays in Tasks, and iPhone keeps its native sheet for now. See the [quality record](generative-ui-quality-2026-12-31.md).

## 2026-12-31 — Interactive answers read like a compact page

Generated answer views must read clearly better than plain text before they earn their place. Keep the shared json-render vocabulary and cross-platform clients, but give the renderer page-level defaults: heading levels, visible main content, a two-column comparison limit, a soft paper surface and a 40px summary row. `ui_present` now returns layout warnings so the Agent can repair an unreadable composition before the reader sees it. On Web/Mac and iPhone the same fixture covers three-level headings, an open disclosure, two-column comparison and three-column stacking. See the [quality record](generative-ui-quality-2026-12-31.md).

## 2026-12-28 — Keep progress messages visible in Chat

The owner asked to keep each message readable after a reply finishes. This supersedes the December 21 and 25 decisions to fold progress into Activity. Web and Mac show each available `run.commentary` item as a plain-text bubble before the saved answer, including on reopening a conversation. The service still determines which updates can be shown. Only the saved answer supplies text for Copy and Reply.

[Muse](https://about.fb.com/news/2026/09/introducing-muse-personal-ai-agent/) presents conversation as everyday messaging. [ChatGPT](https://help.openai.com/en/articles/9237897-searching-the-web-with-chatgpt) provides a separate way to inspect sources. In Tormie, the conversation stays readable in sequence while people can inspect tool receipts and sources on demand.

## 2026-12-23 — Local mailbox for Mac chat history

Treat the account-bound Mac cache as a local mailbox rather than a text-only preview. A full page read stores the visible messages with their authorized `answer_view`, `citation_sources` and `sync_tag`, plus the newest 20 terminal runs with their tool records and tags. Mount those messages and runs together when a conversation opens, with the local reading position, before the background refresh.

The refresh advertises every cached tag. Only rows whose authorized representation changed come back, and a changed row replaces the cached row. The server already projects `answer_view` after visibility checks and stamps the result, so a removed or inaccessible source changes its tag; a read that loses access still deletes the local page. Live runs, pending tool decisions and approvals never enter the cache. Switching accounts or signing out clears the mailbox as before. Each page may use up to 4 MiB shared by whole messages and runs, with about 12 MiB for the cache file; older rows are dropped first. This supersedes the 256 KiB text-only latest page in the 2026-12-15 decision.

## 2026-12-22 — Tool priority and recall across a lifetime of notes

The owner wants tools available across Main, note discussions and interactive search, with the entry point affecting which ones appear first. Keep Web Search and Web Fetch in the initial set whenever configured. The Agent should decide what would make a reply useful before choosing a period, a clue or a query. Silence remains an option for an automatic capture.

The [tool discovery contract](agent-tool-discovery.md) describes the server implementation. Transport support, user grants, explicit exclusions and approval checks still apply. Automatic reviews share the note discussion’s tool discovery and can retrieve earlier evidence under the Agent’s existing grants. Enrollment governs triggers and follow-ups. Only verified note passages may supply additional numbered citations. A tool that needs an interactive decision or session cannot execute in the background.

## 2026-12-20 — Insight and direct note Chat on iPhone

The owner chose a leading Insight action on saved Notes. A tap on the revealed action or a full swipe requests analysis and keeps Notes visible. A later deliberate swipe asks for further exploration in the same discussion. Opening the quote bubble takes the existing pager to the note discussion with a tappable source. It never sends a turn or requests analysis. Main Chat retains its own draft and remains available through normal paging. The history control preserves access to separate saved replies and corrections.

## 2026-12-20 — Transcribe again in the active note discussion

The desktop recording action explicitly sends a request in the note's current Chat, leaving the composer draft untouched. The server binds this turn to the chosen recording. It reuses pending work and finishes even after the sidebar closes. Ordinary text, quotes and opening a discussion cannot dispatch recognition.

Apply fresh recognition automatically to an unedited transcript. Preserve original audio, separate captions, unrelated recordings and prior versions. For corrected words, compare against the latest saved text and previous recognition, then independently check the proposed wording against those inputs. A changed suggestion belongs in the assistant reply with Accept and Keep current. A new edit invalidates an earlier acceptance. Recheck the latest text without repeating recognition.

[AI SDK](https://ai-sdk.dev/docs/ai-sdk-ui/chatbot-tool-usage) places decisions alongside the relevant turn. [LangGraph](https://docs.langchain.com/oss/javascript/langgraph/interrupts) persists an interruption for later resumption. Tormie uses the existing voice job and Chat history for recovery. Only publishing a changed, edited transcript waits for a decision.

## 2026-12-20 — One default discussion per note and creation-only triggers

The owner chose one continuing discussion for a note across edits. Saving a revision changes the source for future turns. Each past turn keeps its own version, text layer and evidence. Reopening or editing the note sends nothing. The Notes card shows one entry. The service archives redundant version-specific defaults, preferring a discussion with a human contribution, and keeps the old messages and receipts readable by ID. Independent Agent access, explicitly reviewed changes to instructions, and historical archives retain their existing boundaries.

Automatic replies, new-note tasks and automatic Library organization start on creation only. Editing a note, correcting a transcript, changing tags, restoring text or deleting a note cannot start them. The first automatic transcript can complete an enrolled recording once. Existing calendar checks and explicit user requests have independent triggers.

## 2026-12-20 — Finish a voice note directly on Web and Mac

A deliberate click on Finish in an empty Notes writer saves that recording through the normal durable queue. Keep the original audio and wait for the same final streaming result used by manual Save. Preserve the existing consent and file transcription fallback. A failed local save leaves the recording available for review. Closing, cancelling, releasing a hold and pressing Escape never submit a note. Mixed drafts and device-only previews still have a review step.

For automatic Chinese transcripts, remove spaces between Chinese characters and group long passages at punctuation when displaying live text, reading, searching and opening the editor. Keep provider text, cue coordinates and source quotes intact. Do not treat presentation changes as manual edits or rewrite human corrections.

## 2026-12-20 — Review spoken notes like written notes

Enable Doubao second-pass recognition, speech smoothing and utterance details. Preserve the audio and distinguish the recognized text from typed captions. With Proactive Mode and the existing permissions, the built-in Agent may consider a new recording once its words are ready. It decides whether to respond, follow up or stay quiet. Include a brief source hint about recognition errors. Do not automatically rewrite the note or create a second draft. Custom text-only tasks keep their existing scope.

## 2026-12-20 — Agent tools organize Library captures

The owner asked to remove automatic content matching and let the Agent decide what a note supports. This supersedes the matching portion of the December 16 Collections decision. Keep the background save path and its existing AI consent. Use the owner’s category guidance and scoped, source-bound tools. Without organization enabled, saving creates no automatic entries. See [Collections](library-collections.md) for the inventory and migration behavior.

[LangMem](https://github.com/langchain-ai/langmem/blob/main/src/langmem/knowledge/tools.py) separates tool instructions from the operations an agent may perform. [Mem0](https://github.com/mem0ai/mem0/blob/main/mem0/memory/main.py) separates extraction from storage. Tormie combines those ideas with atomic publication against an exact note version. Automatic organization has no authority to rewrite prior observations.

## 2026-12-20 — Keep the completed live transcript with its recording

The owner chose Doubao streaming 2.0 with sentence refinement. For an uninterrupted session, save the terminal full text with the original audio on the first version. A successful stream needs no automatic file recognition. This supersedes the preview-only behavior below. Keep audio first, including when the connection fails. Never silently send device-only dictation or an imported file to the provider.

A voice-only note opens for editing with the same words the reader saw. Keep a separate transcript for a written caption. Preserve the original through edits and keep a later competing result available for comparison. A manual correction or intentional clearing takes precedence over machine text. A transcript alone does not request an Agent reply.


## 2026-12-16 — Explore a note from its sparkle

Saving a note can stay quiet and sessionless. Clicking ✧ on a saved note with no discussion explicitly asks Tormie to explore it with related evidence. Keep the answer and inspectable tool activity in the note discussion. Reopening resumes that discussion. Offer another exploration as a separate action. The owner edits the invitation in the Deep Reflection section of AGENTS.md. See [desktop behavior](proactive-mode.md#deep-reflection-on-desktop).

## 2026-12-16 — Include current writing in Ask Tormie

The owner requested automatic context in the Notes pane on Mac and Web, superseding the December 15 opt-in. Remove the checkbox. At Send, pass nonempty writing as quoted context for the selected Agent to use when relevant. Opening the pane and typing do not send anything. Preserve AI consent, message-only sends and the boundaries of scoped searches and note edits.

## 2026-12-16 — Keep remote approvals independent of model lifetime

Persist a published review until a decision, cancellation, change in authority or expiry of either session. A disconnected Mac may reclaim the approved operation through the original lease and runtime. If the model ended, the user gets a receipt for that operation. Never restart the entire turn to deliver a write. An operation whose dispatch is uncertain requires inspection.

Keep document access independent for every Agent. Creating a private Space need not expose the existing library. Preserve revision checks and use recoverable Trash. For external tools, explicit destructive hints and recognized sending, publishing, deletion or financial operations require a fresh decision. These checks can only restrict existing grants.

## 2026-12-16 — Keep the active request and make history loss visible

Use the current Agent and conversation as the scope for input pressure. Only measured input and its effective limit support a percentage. Mac handoff has a separate 20-row, 32 KB boundary. Share the available space across authorized messages, preserve original IDs, and keep explicit references intact. Local CLI adapters fit prior turns before adding the current request. Excerpts can miss corrections. The conversation remains the source of truth.

[Pi](https://github.com/earendil-works/pi-mono/blob/main/packages/coding-agent/docs/compaction.md) can compact before a turn starts, so bind the active run before that check and validate access again before summarizing. [DSH](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/compaction/compaction-basic/README.md) handles routine compaction. For large cold replays we keep a recent tail, user excerpts and the current request outside the summary. If a summary itself exceeds capacity, split earlier text into smaller quoted fragments without callable tools. Preserve the original receipts. When the current request must be restored outside the SDK log, rebuild from authorized originals on the next turn. No summary grants access or stands in for an approval.

## 2026-12-15 — Edit a recording preview directly on iPhone

This supersedes the December 10 foreground review layout. Keep the waveform and remove the second title, device transcription step, post-save switch and bottom action stack. [WhisperAX](https://github.com/argmaxinc/argmax-oss-swift/blob/main/Examples/WhisperAX/WhisperAX/Views/ContentView.swift) distinguishes provisional results from confirmed words. [FSNotes](https://github.com/glushchenko/fsnotes) centers its writing experience on Markdown. Keep the distinction in local storage and use the existing Notes editor on a single surface.

Stopping retains audio and the provisional text locally. Edits autosave to the account-bound draft. Done commits to Notes or attaches to the intended chat draft without sending it. Explicitly clearing text suppresses automatic transcription just like a correction. Unchanged previews remain provisional. Full-file processing of new recordings respects existing permission and preference. Reopening a draft does not authorize processing.

## 2026-12-15 — Use Doubao 2.0 for every live transcription client

Live audio from iPhone, Watch through iPhone, Web and Mac uses the same service bridge. Only Doubao 2.0 streaming resources are permitted. Migrate old deployment settings within the selected billing mode and preserve explicit opt-outs. A failed stream must never retry on the previous generation. This decision leaves original audio, account consent, offline dictation and separate file recognition intact.

## 2026-12-15 — Default Words Space and Agent access

Show [Words](word-space.md) by default in the shared desktop Library. Keep the gallery cover free of private terms. The service counts exact spellings in eligible notes and maintains an in-memory index using [Aho-Corasick](https://github.com/BurntSushi/aho-corasick). An edit replaces the previous version's contribution. A deletion removes it. Use the active Notes permissions for counts, candidate retrieval and source reads. Never turn frequency into a profile claim. Saving updates the index silently. Agents choose whether to retrieve earlier notes during an authorized request.

## 2026-12-15 — Optional checks after capture and periodic digests

The owner wants a new card to be an event, with daily or weekly reviews when useful. The local implementation offers these choices on the shared desktop Agent Tasks page. The owner reviews a task before enabling it. A saved note can supply evidence, never task instructions or approval for an external action. Existing schedules and selected-version watches retain their timing.

[OpenClaw's scheduled checks](https://docs.openclaw.ai/gateway/heartbeat) distinguish a quiet result from a failed run. Tormie records that distinction in task history. [Temporal schedules](https://docs.temporal.io/schedule) separate overlap and missed occurrences. Tormie serializes each task, retains new capture events during a running check and keeps the existing missed-clock policy. [Inngest debounce](https://www.inngest.com/docs/durable-execution/flow-control/debounce) retains the last event of a burst. Each new card here matters independently, so a digest groups the admitted card identities and deduplicates delivery by task and card.

The service keeps new identities in SQLite inside the original save transaction. A model decision happens later. Empty periods cost no model call. A quiet decision or failure creates no chat bubble. A finding carries exact saved sources and a link back through the existing conversation. See [the API contract](api-v1.md#new-note-checks-and-digests). No migration enables automatic reviews.

## 2026-12-15 — Incremental desktop chat

Display the saved user message and the committed assistant reply from their respective receipts. The same run carries provisional text until commit. Preserve the reader's position on older pages. Update the device's recent messages on both receipts so a restart retains the whole turn. Keep approvals and live runs out of this cache.

For the latest page, compare versions of visible messages and runs. An ordered list of versions lets a short local cache recover missing rows and reaction edits without relying on the device clock or a contiguous change log. Earlier pages and legacy servers keep ordinary history reads. A fresh device still needs an initial snapshot.

## 2026-12-15 — Local-first Main chat on Mac

Open Main from the current account’s recent messages, draft and pending sends. The Notes “Ask Tormie” panel and the full Chat page use the same local read. On a new Mac, show the panel immediately and enable typing once the shared conversation and its local draft are identified. Refresh history, available agents and context in the background. Keep up to 50 whole messages for the latest page; the [2026-12-23 mailbox](#2026-12-23--local-mailbox-for-mac-chat-history) raises the budget and retains authorized views and terminal runs. Earlier history, live responses and tool approvals still require the service.

Plain text sent to Tormie in Main goes into the device outbox before delivery. Reuse the original message ID, context revision and idempotency key on reconnect. Prior AI consent only permits local staging. Check permission with the service before delivering queued AI requests. Keep routine retries quiet and surface decisions such as revoked consent or a changed context.

## 2026-12-15 — Desktop Main chat and Notes research

The owner requested a shared Main conversation for the Notes header and sidebar, independent card discussions, and a dedicated search conversation with better retrieval. Keep the explicit Reference action separate from Discuss.

Implementation choices for Web and Mac include opt-in draft context in Main and a local, account-bound topic lookup by search membership. Reordering keeps the topic. Reopening a search restores its existing answer. A follow-up checks the current matching notes again. The built-in Notes research guidance separates plans from events, groups related findings and requests exact citations. It adds no permissions. Large result sets prioritize passages containing the search terms over generic words in an overview request. No automatic expansion outside the selected filters.

## 2026-12-14 — Progress-based Chat and resumable Notes analysis

The owner requested removal of cumulative tool, turn and duration ceilings. The [implementation record](agent-execution-limits-2026-12-14.md) supersedes the December 13 continuation limits. Keep authorization, source validation, cancellation, bounded individual payloads and explicit review for unresolved external effects.

## 2026-12-14 — Remove Projects from Web and Mac

The owner retired the standalone project board on both desktop clients. This supersedes the earlier Library navigation decision below. Open old `?view=spaces` links in Library, showing Spaces when supported and Collections otherwise. The sidebar shows only pinned Spaces below the divider. Create a space from Library. Keep existing project records and the legacy service API for other clients.

## 2026-12-14 — Projects in Library (superseded)

Web and Mac open project boards within Library. Remove the separate Spaces menu item and route existing `?view=spaces` links to Library → Projects. Preserve board identities, original versions, status history and the separate opt-in for project organization. Library search still covers films, people and books.

## 2026-12-13 — Configurable hosted chat models

Keep DSH in charge of sessions, tool authorizations, compaction and goals. The broker can translate its Messages stream into the OpenAI Responses API and back. Only the service has provider credentials. An enabled deployment defaults new choices to the rolling GPT-6.2 Sol alias. The model catalog lives in server/chat-models.mjs. New providers need a broker adapter, matching disclosure and tests. Never switch providers automatically on failure.

Ordinary chat retains eligible history up to the transport safety limit. Sol exposes a 1,050,000-token context with at most 922,000 input and 128,000 output tokens. Provider overflow triggers DSH compaction. Permissions, evidence scope, brief capture feedback and wire limits still apply. The selected model participates in the checkpoint hash. A change stops active runs and future turns can reconstruct eligible history from original messages.

## 2026-12-13 — Bounded goals and independent review

The hosted SDK pin moves to 0.3.0-rc.1. A version change invalidates checkpoint reuse. Tormie owns the goal, session permissions, receipts and retry limits. A signed-in user starts one goal with `/goal` followed by a request in interactive built-in chat. Completion describes the model's checklist. Only tool receipts establish effects. See the [hosted profile](adr/0004-tormie-dsh-profile.md).

## 2026-12-13 — Native DSH conversation continuity

For ordinary built-in Tormie chat, including card conversations, one account and conversation own one resumable DSH session. A worker still runs in a new sandbox for each attempt. Its private JSONL log is staged from the last committed checkpoint and saved as a compressed SQLite blob in the same transaction as the next assistant reply. Failed, cancelled and paused attempts cannot publish a partial turn. An approval resumes from the last completed session plus Tormie's durable tool receipts. Tormie remains responsible for every authorization and write.

This replaces the disposable-session decision in the November 28 plan. DSH 0.2.1-rc.2 manages the default 1,000,000-token window, pressure-based summaries and overflow recovery with `compaction-basic`. The gateway's 48 MiB request ceiling is a transport safeguard, not a context estimate. Summaries are internal, not user messages, evidence or permission. Session-log upload and local coding tools remain disabled. Original messages and versioned sources remain authoritative.

On a cache miss, rebuild from eligible causal history without Tormie's old excerpt summary. Resume requires the previous eligible assistant, matching access policy, workspace selection and model, plus current evidence checks. Privacy changes, record edits/deletions and permission changes conservatively invalidate cached state. Account erasure includes checkpoints. A damaged log is discarded before retry. Message-only requests, writing drafts, scoped research and one-shot feedback do not share this cache. Other engines retain their own history rules.

## 2026-12-12 — Desktop navigation and on-demand image access

Spaces keeps its direct links, boards and source history under More on Web and Mac. Desktop note discussions no longer ask for an image toggle on each turn. After the account approves the updated AI disclosure, a question can give the Agent paths to the exact note version's photos and current attachments. A single tool call can inspect up to four of them. The reply activity shows the read. Saving and importing remain independent of image inspection.

The API retains direct image flags for earlier clients. On a vision-capable service, prior AI consent needs review because it covered only explicitly selected images. An unchanged voice disclosure remains valid. See [the API contract](api-v1.md).

## 2026-12-10 — Review foreground Notes recordings on iPhone

Stopping an in-app Notes recording opens a local draft with playback, an on-device transcription action, transcript editing, Save, and Discard. Saving from this review retains the audio and any reviewed transcript. The lock-screen Finish & Save action delivers the recording directly and follows the direct-delivery rules below. Reopened drafts require an explicit transcription action.

## 2026-12-08 — Finish direct iPhone voice delivery with text

New iPhone recordings delivered directly default to transcription under the account's existing provider permission. A saved preference can turn off the automatic provider request. Short recordings are checked on the device before delivery. Below five seconds, a recording with recognized words can be saved, confirmed empty audio is skipped, and an unavailable or failed check leaves the original for local review. Recordings of five seconds or longer retain their originals if recognition yields no text. iPhone live captions buffer the first five seconds locally. Imports, past cards and recovered originals require their own transcription action.

## 2026-12-08 — Agent organization for new Library entries

The owner requested that Tormie decide which Library entries a new text note supports. The background organizer uses the account's configured AI provider after the owner enables it in Library settings. The service verifies the organizer's exact source quotes before publication. The original saves independently, and the organizer can return zero entries.

## 2026-11-28 — One harness for Tormie insights and chat

The owner requested the DeepSeek Harness integration for Notes search Ask AI, saved-card insights and conversation, and the built-in Tormie sidebar chat. The built-in Agent defaults to all first-party note tools and access to the owner's library for new and existing accounts without a saved grant. Saved grants and conversation-only settings take precedence. DSH can call the metadata-only note count directly under the same account grant. AI processing still requires its account consent and a deliberate request or the existing capture preference. A collection write keeps exact review and receipts. Search drafts remain editable before sending, and card threads retain their original saved versions. See the [runtime and acceptance plan](superpowers/plans/2026-11-28-tormie-harness-rebuild.md).

## 2026-11-16 — Connect Apps and conversational setup

The owner selected a quiet app directory combined with AI setup in the existing conversation. For You starts with curated use cases rather than claiming inferred habits. Built-in notes and Skills remain separate from provider connections. An explicit goal produces a temporary, metadata-only draft; it never grants access or sends an ordinary message. Exact tools and immutable Skill versions are reviewed through existing Agent access settings, preserving existing grants. See [the approved direction](superpowers/specs/2026-11-16-connect-for-you-design.md). Implementation checks, service deployment and native distribution remain separate evidence.

## 2026-11-15 — Scoped iOS settings

The owner approved a compact settings home with separate account, AI/permissions, connected apps/MCP, capture/voice, devices/sync, privacy/data and help modules. Preferences identify device, account or Agent scope. Provider consent, Agent grants and per-tool automatic execution remain independent. Natural-language configuration remains a later proposal. See [the approved design](superpowers/specs/2026-11-15-ios-settings-design.md); implementation and delivery evidence are recorded separately.

## 2026-11-15 — Native Connect Apps

The owner requested an iOS Connect Apps experience and selected third-party services and custom MCP, reusing the existing Nango connection flow. The native direction adds searchable service discovery, verified connection management and a separate route into exact Agent tool selection. The account library and current browser authorization remain the authority; each login activation retires older connection screens, including a later login to the same account. See [the design](superpowers/specs/2026-11-15-ios-connect-apps-design.md). Native verification and distribution are reported separately.

## 2026-11-15 — Derived image previews across clients

The owner authorized server, Web, Mac and iOS image-loading optimization while preserving original bytes, followed by testing, PR and merge. Lists use small derived previews, details and original downloads remain distinct, and caches retain account boundaries. See [implementation and actual verification limits](image-loading-2026-11-15.md). Deployment and native distribution remain separate.

## 2026-11-14 — Responsive local conversations and contained replies

The owner requested continued messaging during Mac Agent work, fewer execution details and contained AI replies. Local Pi/Codex/Claude sends now use a bounded per-conversation queue, with ordered context, cancellation and visible saved messages. Replies use quiet cards and direct short-answer defaults; sources and tool approval remain reachable. The account-hosted route keeps its existing admission contract while allowing draft editing. See [behavior and acceptance boundaries](mac-conversation-responsiveness-2026-11-14.md).

## 2026-11-14 — Continuous Web note browsing

The owner requested progressive loading without interrupting downward reading. The Web feed now requests the next bounded page about one viewport before the end and appends it to the existing cards. Search and tag scopes use the same continuation. Loaded pages, the reading anchor, mounted originals, text selection and unsent drafts survive continuation and head refreshes. Clearing a tag restores the previous loaded feed. Failed pages wait for an explicit footer retry, and retired scopes or sessions cannot admit late results. This records the Web implementation direction; publication and native distribution require their own verification.

## 2026-11-14 — Owner-authorized test note corpus

The owner requested copying their notes into the dedicated production assistant test account for representative testing. This is a separate copy of notes and their original attachments with independent destination IDs, not an account merge or a transfer of conversations, credentials or processing authority. The copied corpus remains private, and new provider checks continue to use synthetic inputs. See [the operation and actual verification](test-account-note-copy-2026-11-14.md).

## 2026-11-13 — Fresh public production and formal iPhone release

The owner selected the existing Singapore server for production and subsequently chose a new empty database instead of migrating the offline Mac preview. Preserve the old database, originals and recovery archives separately. Production uses a fresh account namespace at `https://api.tormie.com`, with processing off until separately granted and permanent account deletion available. Formal release candidates use an explicitly App Store eligible export; TestFlight testing and App Review can use that same eligible binary. Worldwide availability was requested, while Apple's review and regional compliance remain external gates. See [delivery evidence](production-delivery-2026-11-13.md).

## 2026-11-12 — Inline card citations and hover previews

The owner requested many source-card links throughout insight replies, with elegant hover previews. The implementation reuses exact original/transcript versions, trusted source metadata and the existing source reader; it adds no Agent access or automatic save authority. Short inline labels keep prose readable, previews load on demand, and keyboard/touch retain source access. See [the design and actual verification](card-citation-previews-2026-11-12.md). Shared-service/Web publication and native iOS behavior remain separately reported.

## 2026-11-12 — Direct Agent Space and one conversation

The owner selected approach A after reviewing a local interactive design: the conversation avatar opens the current Agent Space; its stable roster supports inspection and explicit Continue. Switching responders preserves the shared conversation, draft, sources and historical authors. The owner also requested discoverable Agents, complete scoped note access and code-based note analysis. The implementation preserves legacy histories, explicit per-Agent note grants and acknowledged Mac settings. See [the approved direction](superpowers/specs/2026-11-12-agent-continuity-design.md) and [source behavior and actual acceptance boundaries](agent-continuity-2026-11-12.md). No account merge, automatic archive model sweep or publication is implied by source implementation.

## 2026-11-12 — Local Agents on iPhone

The owner approved displaying the configured Mac Agents on iPhone, gray offline states and swipe switching. Implementation uses the existing account-owned conversations and outbound Mac host: stable installation/contact identity, bounded explicit text context, durable execution leases and confirmed replies. Phone chats retain the configured Agent identity/model while executing without local file tools, Skills or MCP grants. Ordinary local histories/files and credentials stay on the Mac. See [design](superpowers/specs/2026-11-12-mobile-local-agents-design.md) and [actual delivery evidence](mobile-local-agents-2026-11-12.md). Native distribution is a separate gate.

## 2026-11-12 — Quiet tag counts and nested navigation

The owner requested a flomo-inspired tag directory with counts hidden by default and revealed on hover, plus a clearer second level. The shared desktop implementation uses whole-row hover, keyboard-visible counts, parent disclosure in the hash position, single-line child names and subtle hierarchy guides. Full paths remain available in search and accessible labels. Existing scoped reading, original preservation and draft continuity remain unchanged. See [implementation and verification](quiet-tag-hierarchy-2026-11-12.md); this is a local desktop presentation change.

## 2026-11-12 — Quiet Mac navigation and contained collapsed footer

The owner requested fewer persistent navigation controls, removal of Conversation and Account Agent from the main list, and a calmer titlebar and collapsed footer. The Mac implementation keeps capture-related entrances visible and moves secondary destinations into a keyboard-accessible More menu. Long account names cannot widen the collapsed footer, and using More or the account entrance does not expand the rail. Existing destination actions, original records and unsent drafts are retained. See [implementation and verification](macos-quiet-navigation-2026-11-12.md); this is a local Mac presentation change, not a service or iOS release.

## 2026-11-12 — Shared devices and sign-in activity

The owner requested one device/presence/sign-in page and explicitly selected Web, Mac and iOS together. The implementation adds Devices to existing settings, keeps each app/browser session distinct, uses recent authenticated communication for online state, and confirms remote sign-out while keeping the current session. It does not infer location or fabricate missing legacy metadata. See [implementation and verification](devices-2026-11-12.md). Service deployment and app distribution remain separate.

## 2026-11-11 — Shared account connections and confirmed Gmail sends

The owner authorized user-added MCP services, one account connection with independent Tormie/Pi tool grants, and Gmail reading, note-based replies, drafts and sending after confirmation. The implementation keeps credentials in the shared connection broker and preserves separate Agent permissions. Gmail sending always uses a single-use persisted review of the complete message; drafts remain a separate action. Reconnecting a different mailbox requires a new connection and fresh grants. Source originals remain unchanged. See [implementation and actual acceptance boundaries](shared-mcp-gmail-2026-11-11.md); real Google consent, service deployment and distribution are separate evidence.

## 2026-11-12 — Card discussions and access to other conversations

Notes and Conversations are the shared reading destinations. The combined Mac shell retains the owner-selected quiet Notes/Tags rail and opens Conversations and assistant administration through More. Saving a note can request a short response on that note. Discuss opens its exact original version as a draft. The first human Send establishes an independent conversation. The daily conversation retains its identity. Inspecting, archiving or reopening a discussion never requests another reply.

An Agent can retrieve other owned conversations through specifically granted history tools. Its ordinary prompt receives the selected context, then bounded results from approved operations. Each excerpt carries its origin and evidence dependencies. Shared and local Pi histories retain separate identities, search boundaries and grants. See [the API contract](api-v1.md) and [the local delivery record](card-sessions-2026-11-12.md).

## 2026-11-11 — Continuous Mac note browsing

The owner requested automatic continuation instead of the Earlier notes button, with no noticeable break in reading. The Mac feed now starts the next page about one viewport before the end, preserving the visible original, mounted media and writing draft. Ordinary notes, search and service-backed tag scopes use the same continuation trigger. Failed pages wait for deliberate retry; retired searches and accounts cannot admit late results. See [implementation and actual verification](macos-continuous-notes-2026-11-11.md). This local Mac delivery does not claim a Web, iOS or shared-service deployment.

## 2026-11-11 — Text-first voice, real waveforms and shared processing

The owner selected the text-first direction, requested visible real amplitude/quiet regions and drag-to-play positioning, then explicitly authorized implementation across Web, iOS and macOS. Extend the existing shared browser UI and native SwiftUI client rather than creating another desktop product. Original audio remains immutable; typed captions, derived words and human corrections remain distinguishable. A static cached waveform supports navigation without decoding every original in the list. Shared durable transcription jobs expose progress/retry/review across devices, join duplicate work and cannot replace a newer human version. Recording-time captions remain temporary feedback; reads and synchronization do not authorize historical ASR or AI. Implementation details and acceptance boundaries are in [the design](superpowers/specs/2026-11-11-shared-voice-waveform-design.md) and [plan](superpowers/plans/2026-11-11-shared-voice-waveform.md).

## 2026-11-10 — Quiet Web records with contextual work

The owner requested design and implementation of the discussed UI direction. The implementation keeps the existing single-column Records surface, strengthens control hierarchy, places source-linked Agent work beside originals and adds an independent result reader. Cross-record review preparation selects bounded source snapshots and creates an unsent prompt, preserving existing drafts. Save, reference, feedback and conversation remain distinct actions. The supporting interactive activity read restores actual work after reload; version-guarded feedback retries cannot silently switch to a newer original. The [design](superpowers/specs/2026-11-10-record-work-ui-design.md) records implementation choices; native changes and service deployment are separate.

## 2026-11-10 — Structured agent access and verifiable retry

The owner requested better agent operability with API/structured tools ahead of accessibility/DOM and vision fallback. The local implementation extends the existing MCP and CLI with fresh workspace identity/capability inspection, optional expected-account checks and account-pinned requests. MCP writes now require a stable caller-supplied retry key; uncertain errors remain distinct from saved receipts, and original ID/version reads verify results. Existing source, scope and explicit-AI boundaries remain in force. See [implementation and actual verification](agent-interface-2026-11-10.md); local acceptance does not imply service deployment or generic background GUI support.
## 2026-11-11 — Quiet reply indicators inside iOS card metadata

The owner approved the reviewed top-right conversation symbol and explicitly declined reply previews and explanatory card copy. Reuse the existing metadata row and retain count only for multiple completed replies, with a subtle unread dot. Saved-reply inspection and exact-version sources live in a native sheet; Continue locates the existing primary conversation without sending or replacing drafts. Historical owner-scoped reads, account-bound reply caching and stale-summary protection support the entrance. This preserves the current single-primary-conversation iOS boundary; it does not introduce Agent chat switching. See [design](superpowers/specs/2026-11-11-record-replies-design.md). Local verification, service deployment and distribution remain distinct.

## 2026-11-11 — Agent collaboration and explicit web research

The owner requested Agent availability discovery, bounded delegation with confirmed result return, and DeepSeek Harness search/web access. The source implementation reuses the existing discovery and exact-argument approval runner. Account Agents and session-bound Mac Pi hosts share a durable task ledger; waiting parents own no execution worker, child invocations are visibly delegated work, and uncertain side effects are never automatically repeated. Shared excerpts do not grant access to an entire original or archive. Web research uses the official independent DeepSeek Search/Fetch APIs, a server-only key and a separate explicit enablement flag. This is source implementation, not service deployment or app distribution. See the [tool assessment](tools-exploration-2026-11-11.md) and [design](superpowers/specs/2026-11-11-agent-collaboration-and-web-design.md).

## 2026-11-08 — Separate Reference from conversation paging

The owner identified the conflicting leftward card gestures and requested rightward Reference. Native Notes rows now use the leading action: in LTR, leftward motion on a closed card belongs to interactive conversation paging, while rightward motion reveals Reference or invokes it with a full native swipe. A revealed row still closes before a separate page gesture. Preserve semantic layout-direction handling, exact-version unsent references, typed drafts and menu/accessibility alternatives. This supersedes only the November 6 trailing-action direction; current evidence and remaining acceptance gates are in [the correction record](reference-paging-direction-2026-11-08.md) and [design](superpowers/specs/2026-11-08-reference-paging-direction-design.md).

## 2026-11-06 — Unicode Emoji input and bounded reactions

The owner selected Emoji messages and message reactions. Add a 44 pt smile entry and repeated-choice palette to the existing native composer, retaining the keyboard globe and ordinary multiline input. Emoji insertion preserves exact draft/quote/media bytes and current ownership, and rejects marked composition or stale selection/context. Keep user and assistant reactions separate from original text; reuse the existing capability-gated reaction sheet and optional current-message tool, with its one round and atomic final reply. A versioned core instruction respects fewer/no-Emoji preferences without treating a symbol as emotion or permission. See [the design](superpowers/specs/2026-11-06-chat-emoji-design.md) and [actual verification boundaries](chat-emoji-2026-11-06.md).

## 2026-11-06 — One chat primary and held voice input

The owner requested `Type or hold to talk`, direct held recording and one primary that becomes Send for a draft. Reuse the native multiline field, stable UIKit tracker and original-audio queue. Chat uses 280 ms hold with accessible hands-free entry; Notes retains touch-down. Unknown configuration keeps local capture available, while a known unsupported media capability does not advertise it. Permission release, page/account/origin changes and system interruption revoke pending authority and preserve originals; changed composer context requires explicit Send. Whitespace-only and oversized drafts retain disabled Send. + retains voice access for typed drafts. The existing guarded SwiftUI Cmd-Return handler remains; an optional native keyboard-host extension was withdrawn after unsuccessful physical-key diagnostics. Hardware delivery remains unverified, with no unsupported-device conclusion; visible-primary acceptance retains exact originals, changed drafts and zero dispatch. See [the design](superpowers/specs/2026-11-06-chat-composer-design.md) and [actual verification boundaries](chat-composer-2026-11-06.md).

## 2026-11-06 — Reveal chat time, continue to Reply

The owner requested a short leftward chat drag to reveal time and a continued drag to prepare Reply on normal release. Extend the existing single timestamp recognizer, preserve nested horizontal scrolling and rightward paging, and keep menu/accessibility alternatives. Cancellation, retreat, selection, inactivity, reuse and identity changes cannot quote. Reply attaches the current saved message to the current owner-bound unsent draft; it preserves typed body and attachments and does not send or request AI. See the [design](superpowers/specs/2026-11-06-chat-swipe-reply-design.md) and [actual verification boundaries](chat-swipe-reply-2026-11-06.md).

## 2026-11-06 — Native trailing Reference and full swipe

The owner requested a partial right-to-left Notes swipe to expose Reference and a continued native full swipe to reference directly. Keep SwiftUI trailing swipe actions, mirror semantic trailing in RTL, and prioritize row opening/closing over paging only for card touches. Card-free horizontal paging and explicit navigation remain available. Reference continues to attach an exact-version source without sending, starting AI or replacing typed text; menu and VoiceOver actions remain. See [the design](superpowers/specs/2026-11-06-native-reference-design.md) and [actual verification boundaries](native-reference-2026-11-06.md). This supersedes the earlier leading, tap-only action and leftward card-origin paging direction.

## 2026-11-06 — Save native originals locally before syncing

The owner requested capture without waiting for the network, including offline text, voice and video. The native client extends its existing account-bound outbox: a save receipt follows durable local storage, while uploads and explicit transcription proceed separately. Each new capture retains its own feedback choice; changing the default does not grant permission to older queued or recovered originals. Foreground retry survives initial refresh failure; frozen requests, acknowledgement checkpoints and explicit retry preserve original identity across interruptions. Permanently rejected individual records remain visible without blocking independent notes; conversation messages retain their order. Local retention does not promise uploads after force quit. See the [design and boundary cases](superpowers/specs/2026-11-06-offline-capture-design.md) and [actual verification record](offline-capture-2026-11-06.md).

## 2026-11-05 — Automatic Watch setup and explicit voice retranscription

The owner requested live text on by default, a useful frictionless Watch connection and retranscription from a long-pressed iOS voice module. The signed-in iPhone now automatically connects its paired, installed companion; settings show actual setup/reachability states and recovery rather than mandatory connection/consent controls. New recordings use Doubao when available, while retained/recovered originals preserve their own processing intent. iOS audio record actions offer Transcribe / Transcribe again with shared progress, failure retention and current-version/written-caption guards. See [implementation and verification](watch-voice-simplicity-2026-11-05.md); prior published builds and pending Simulator/device/distribution gates remain separate.

## 2026-11-05 — Request recent-photo access directly from chat

The owner requested removing the extra recent-photo permission button in Chat. Opening Chat's + attachment panel now requests Photos access when authorization is undetermined, then refreshes recent images for full or limited access. Denied or restricted access retains the system Photos picker without repeat permission requests. This applies to Chat; the Records attachment panel retains its explicit opt-in. First-request denial, full access, foreground restoration and denied system-picker/no-repeat checks subsequently passed in Simulator. [0.1.17 publication](testflight.md) has verified Apple internal installability; limited selection, changed Settings authorization and physical-device behavior remain separate.

## 2026-11-05 — Share words as composed image cards

The owner requested artistic, meaningful sharing for records and chat, with more visual styles instead of file-first output. The implementation uses a local preview studio for notes, individual messages and explicitly selected conversations. Six styles and three image formats share full-text pagination, optional dates/signatures and secondary exact-text copying. Source notes, Memory, attachments and filenames are excluded from automatic card composition; explicit original-file recovery remains in inspection. No public hosting or model processing is introduced. See [the design](superpowers/specs/2026-11-05-sharing-design.md) and [delivery evidence](sharing-2026-11-05.md) for actual verification boundaries.

## 2026-11-05 — Configurable native capture and direct voice entry

The owner requested text as one of the three configurable capture actions and voice entry without another Start tap. Preserve chosen shortcut order, remove the extra keyboard control and open a focused text editor only on selection. Explicit new-voice routes start once in the foreground; session inspection never starts a replacement recording. Pending preparation remains request-owned and cancellable, while already-started audio continues when its presentation closes. See [implementation and delivery gates](capture-buttons-2026-11-05.md); source changes and type checks do not establish Simulator, system-surface or TestFlight acceptance.

## 2026-11-05 — Quiet everyday chat and explicit reactions

The owner requested smoother populated entry, minimal bubbles, grouped and swipe-revealed times, richer held-message actions, emoji feedback, native attachment selection and visible writing. The [implementation and review record](everyday-chat-2026-11-04.md) keeps source-design scores distinct from runtime acceptance. Reactions are typed metadata, never rewritten user text or authorization for external actions. A bounded App reaction tool and scoped MCP action are separate capabilities; original records, exact source inspection and owner-bound drafts remain preserved. The later serial local acceptance and 0.1.17 publication are recorded in [TestFlight delivery](testflight.md); deployment of the reaction service capability remains separate.

## 2026-11-04 — Contained native conversation and explicit reply quotes

The owner requested distinct chat bubbles, quotable assistant replies, smoother input/keyboard transitions and stable Markdown replies, with real synthetic sending evidence and an independent experience score above 96. The implementation keeps the existing native and service architecture, preserves quoted excerpts as ordinary unsent message Markdown, and reconciles partial/completed reply identities before display. The [refinement record](fluid-chat-2026-11-04.md) separates local native rendering, real provider calls and independent scoring from hosted CI, distribution and physical-device acceptance. A numerical target is not an accepted result without the required evidence.

## 2026-11-04 — Immersive voice and focused record actions

The owner requested a more refined waveform, Liquid Glass voice capture, live speech-to-text before send, visible recognized text above compact saved audio, no Transcript label/disclosure, quiet retry and whole-card long-press actions. Long text must be fully readable in the held-card preview without Show more. These choices supersede earlier disclosure and hold-to-expand defaults.

Implementation choices: retain the current Doubao bilingual transport; enable live text when no explicit cloud-caption preference exists, preserving opt-out and naming the streaming provider in the control. A custom focused overlay keeps full text in one scroller and Share/Copy/Edit/Reference/Original actions separately reachable. Shared account/version-scoped retry state prevents overlapping actions, and each restarted live stream retains previously recognized text. Original audio and source/version inspection remain separate. See [the implementation and evidence](native-voice-focus-2026-11-04.md); source work does not imply Simulator, service or TestFlight acceptance.

## 2026-11-04 — Persistent sign-in and faster return

The owner requested long-lived Web/iOS sign-in and minimal login detours. Interactive sessions now use a 400-day sliding lifetime with daily-bounded renewal and stable credentials. Returning native users can reopen their previously verified, unexpired owner-bound cache before network checks; legacy identities still need online proof. Web discovery runs configuration and session requests concurrently, and temporary network recovery is separate from confirmed sign-out. Explicit logout, revocation, expected-account checks and fixed scoped-token expiry remain enforced. See [the plan and evidence](persistent-sign-in-2026-11-04.md). Merge, private-service deployment, TestFlight publication and physical-device evidence remain separate.

## 2026-11-04 — Model-owned caption language

The owner explicitly rejected manual Chinese/English caption selection. Use the Doubao bilingual streaming model without a language override, rather than presenting keyboard locale selection as audio-language identification. Remove the extra selector, persisted override and Apple Speech permission. Live cloud preview remains visibly distinct from original recording and final file transcription; the former local-caption preference does not authorize streaming. Same-controller replacement and cancellation must honor the latest recording attempt. See [the follow-up evidence and remaining delivery gates](native-voice-refinement-2026-11-04.md).

## 2026-11-04 — Quiet voice sending and Doubao transcription

The owner requested compact gesture-driven voice input, responsive background sending, Chinese recognition through Doubao, playable voice cards and removal of ordinary creation Undo and technical transcript copy. The native implementation now journals originals before a serial background upload/transcription flow, with a visible new-recording transcription choice. Live captions are derived previews with model-owned language identification; recovered originals only go to a provider after an explicit transcription action. Playback and transcript disclosure stay together, with source/version details inspectable separately.

This supersedes the November 3 five-second creation Undo window and normal review-before-send presentation. Historical drafts and originals remain recoverable. Implementation, one fresh synthetic Chinese Doubao call, local host checks, blocked CI, and unverified Simulator/device/distribution gates are recorded in [the refinement record](native-voice-refinement-2026-11-04.md).

## 2026-11-03 — Direct native capture and continuous navigation

The owner requested viewport-distance return controls, smooth reversible card/chat transitions, direct audio/video sending with a short Undo window, live speech-to-text, and quick chat photo access. Implementation uses a five-second durable local send window, independent recoverable Undo drafts, pre-mounted UIKit pages and optional device-only Speech captions. Generated captions remain derived; Finish sends the original and transcript. Recent Photos access is explicit and limited-library aware; system selection remains available separately. No new provider credential or account linking is introduced. See [the implementation and evidence](native-capture-2026-11-03.md) for local failures, subsequent checks, CI and physical-device limits.

## 2026-11-03 — Fluid native workspace and restored Agent configuration

The owner requested current remote source, smoother reading-chrome collapse and interactive horizontal paging, restoration of the previously selected Soul/Skills/link configuration, deep testing through the dedicated isolated test workspace, and final remote submission/merge. The owner explicitly selected simulator acceptance instead of physical-device testing for this task.

Implementation keeps the existing SwiftUI/UIKit and shared Node/SQLite service. Native chrome state is isolated from the record/page tree; row gestures yield leftward paging to UIKit; the general client reuses a cookie/cache/credential-free connection pool. The top Tormie identity opens its own versioned Agent space, while account settings remain in the left menu. This restores the owner's October 31 direction using one owned Agent module; it does not select a new hosting platform or silently enable tools, tasks or historical model processing.

Other Agents retain separate conversations during account-wide synchronization. Curated Memory provenance is inspectable separately from user-selected sources, with scoped redaction. Original records and immutable versions remain unchanged. The [delivery record](native-fluidity-2026-11-03.md) distinguishes live read-only latency measurements, synthetic regressions, simulator evidence and distribution limits. Merge is authorized; private deployment and TestFlight publication are separate operations.

## 2026-11-02 — Unified confirmed product feedback

The owner selected Tormie as the first project for one feedback tool/API with local draft, user-confirmed filing and on-demand status checks. Four kinds remain: broken behavior, missing capability, missing integration and positive feedback; improvements use missing-capability and Feature. The owner explicitly selected a threshold of one for execution routing. Local context never goes to Linear; subject dedupe and persistent limits apply to both agents and direct user submission. Runtime destination, actual Linear writes and Symphony pickup remain separate acceptance gates, documented in [feedback.md](feedback.md).
## 2026-11-02 — Keep capture timestamps inside record cards

The owner requested removing time displays outside record cards. Each live iOS card now shows its complete capture date and time as `YYYY-MM-DD HH:mm`, matching the existing live Web presentation. Use the viewer's current time zone and a zero-based 24-hour clock; omit seconds from the reading surface. Day headers are removed from the native feed. Original timestamps, chronological ordering, exact-version sources and pending capture recovery retain their existing behavior. Invalid timestamps remain explicitly unavailable inside the affected card. This is a client presentation change, not a service deployment or TestFlight release.

## 2026-11-01 — Separate test and private account ownership

The assistant testing account and the owner's private account must have separate identities and workspaces. Multiple provider methods may share an account only when their verified email matches the account. Different emails cannot be linked or merged; earlier cross-email shared-UUID observations describe an incorrect binding.

Browser requests bind their expected account before reading or writing, including media and provider-link navigation. A cookie replacement with another account requires fresh sign-in; queued originals remain with their original owner. Startup refuses invalid stored identity bindings before starting background work. These source-control guards do not migrate account data or deploy a new client.

## 2026-10-30 — Email password minimum

The owner requested lowering the Web-only ten-character restriction to six characters. The implementation accepts six or more characters, matching the existing shared server. Web registration, sign-in and password updates use that same threshold and matching copy. Existing identities and record ownership retain their current rules.

## 2026-10-30 — Web card workspace refinement

The owner supplied a flomo Web screenshot and explicitly requested a similar card-based aesthetic and experience while retaining Tormie's own artistic identity. This supersedes the earlier open-stream/bottom-capture Web working defaults.

Implementation choices: light workspace navigation, visible feed search, a top capture card, continuous white note cards, quiet timestamp and more-actions within each card, and a separate persistent conversation. Preserve paper/ink/sage materials and the folded-paper identity. The reference's private text/statistics are not reused, and unsupported features are not represented as available controls. This does not select a new stack, data model, provider, native layout or deployment.

## 2026-10-30 — Product name and domain

Confirmed by the owner:

- Product name: **Tormie**.
- Domain: **tormie.com**, purchased through Cloudflare.
- Repository owner: **getyak**; repository name: **tormie**.
- Primary product audience: English-speaking users.

Domain registration has been checked separately from deployment. No product deployment is claimed.

The names Mori, Moray, Jotvale and Midge record earlier exploration. They are not current alternatives to the approved Tormie name.

## 2026-10-30 — Project foundation

The initial repository is private. GitHub holds source and reviews, Linear tracks planned work, and Notion holds project knowledge and decision records. This initialization creates a working foundation; it does not choose an application stack or publish a site.

## Still open

- Final wordmark and production icon assets. The anime folded-paper character direction is selected; its prototype artwork and state library do not finalize production assets.
- Public/multi-node infrastructure, production encryption and release policy. The owner-selected private shared service has an explicit initial implementation ADR.
- Offline behavior, multi-device sync and recovery design.
- Privacy and encryption implementation, connected-agent permissions and verification.
- Release scope and real-device acceptance criteria.

## 2026-10-30 — Initialization and prototype migration

The owner requested project organization, brand and design guidance, suitable collaboration templates and migration of the existing code. This authorizes the local foundation work described in [migration.md](migration.md).

Agent-selected implementation defaults for this request:

- Keep the final Web v3 and native iOS v8 explorations in `apps/web/` and `apps/ios/`; use the Tormie name and separate local storage identities.
- Use the design-consultation document structure for `DESIGN.md`, grounded in the existing record workspace. Retain platform typography, white canvas, a date rail, gray support surfaces and subdued green for source/focus cues.
- Keep `AGENTS.md` as the shared instruction source and `CLAUDE.md` as a short tool entry point.
- Preserve the data/event contracts as explicit proposals. Their migration does not implement an API or select a database.

These defaults are reviewable starting points, not a record of separate owner approval of every visual detail. The later character-direction selection is recorded below. The production icon and wordmark still need a decision. No DNS, email, deployment, organization membership or account administration operation is included.

## 2026-10-30 — Folded-paper companion direction

The owner selected the second icon concept, the folded-paper companion, and requested a more anime-like, personified and distinctive character. The following request authorized batch imagery, dynamic effects and App/chat integration.

Implementation defaults for that request: seven transparent poses, the existing green icon exploration, finite action-triggered motion, and a local interactive character specimen. Web and SwiftUI surfaces use the same assets for identity, conversation and state feedback. This records the selected direction and delivered prototype work, not owner approval of each pose or a final production icon. See [the companion system](brand-companion.md) for files, boundaries and acceptance evidence.

## 2026-10-30 — Shared account service

The service supports email, Google and Apple sign-in, synchronized records and messages, AI and voice processing, CLI/MCP, and flomo ingestion. The [shared service ADR](adr/0001-shared-service-and-client-boundaries.md) records the single-node Node and SQLite design. Provider linking is explicit and requires verified identity.

New interactive captures may request a brief AI expression after durable saving, with visible opt-out. Supplied flomo history is imported without model or ASR processing. Exact originals, explicit versions, derived transcripts and source-linked replies remain distinct. The current voice preference is Doubao, with trusted local conversion for unsupported recording containers and no silent provider fallback.

Actual service/import/provider measurements and unfinished gates are in `docs/delivery-2026-10-30.md`. No production-readiness score or all-platform physical-device acceptance is recorded.

## 2026-10-30 — Fluid reading and conversational companion

The owner requested smoother dock merging and card expansion, double-tap editing, a dark capsule-style Tormie header with transparent native glass side controls, readable assistant Markdown and no duplicated assistant source cards. They supplied the companion personality reference. The implementation preserves inspectable sources in a quiet reply menu and stores the personality as versioned server instructions. Later in the session the owner explicitly selected simulator acceptance instead of physical-device testing. See [the refinement record](reading-conversation-2026-10-30.md) for checks and unresolved performance-score gates. These are local changes; no service deployment or TestFlight upload is implied.

## 2026-10-31 — Conversation composer and multimedia

The owner requested continued deep refinement of message typography, voice and photos. Implementation reuses the existing original-record/version model: originals are kept in Records and sent as explicitly distinguished attachment sources, rather than introducing another media ownership schema. Draft selection stays local. Sending, ASR and image understanding are separate visible actions. The current DeepSeek Flash configuration supports bounded viewing-copy analysis without choosing another model. Raw images and audio are not interpreted automatically; photo consent applies only to current attachments and is reset across accounts and completed drafts. See [the composer refinement](conversation-composer-2026-10-31.md). This remains local work, not a service/TestFlight release.


## 2026-11-05 — Voice-first Apple Watch

The owner approved the GET-390 design and requested implementation, full appropriate testing and real publication to the existing Private Preview TestFlight group. New Watch recordings preserve local original audio first; optional live Doubao text during recording follows explicit phone consent. This selection supersedes the design's deferred live-text proposal. Recovered/historical audio never inherits processing consent. User-requested reminders retain the existing iPhone scheduler and exact-version/account boundary. See [the implementation and acceptance record](apple-watch-2026-11-05.md) for current source, tests and unperformed release/device gates.

## 2026-10-31 — Lazy chat tools and private MCP management

The owner requested real chat MCP execution through `search_tools`, user-configurable services, common presets and recommended MCP management on the Mac mini. Implementation initially exposes only discovery, then loads matching tool definitions. Exact-argument approval is the default; selected-tool automatic grants are explicit and revocable. Tool activity and external results stay separate from original records and human messages. API tokens, feedback, schedules and older clients without approval UI do not silently gain tool authority.

The agent selected an independent Docker MCP Gateway using the host's existing Docker/Colima environment. Its initial managed Time tools have no personal account credentials; other presets use per-user grants. Private staging, verified backup/restore and real-model acceptance preceded service activation. This selects neither a public hosting platform nor a native publication. See the [delivery record](chat-mcp-tools-2026-10-31.md).

## 2026-10-31 — Conversational onboarding and workspace entry

The owner selected Chat for first-use onboarding, with Tormie guiding the first original record and optional third-party/MCP connections. Completed/skipped ordinary new sessions start in Records. Short returns preserve the active page; explicit reply/conversation entry targets that conversation. Finishing the guide does not force a page change.

Local implementation adds account-owned progress and agent-owned remote HTTPS MCP connections. Initial compatibility is Streamable HTTP with no credentials, bearer or compatible dynamic-registration OAuth; reviewed tool calls are deliberate actions in Connections. Automatic model tool invocation, local MCP execution and push delivery remain separate capabilities. See the [delivery and acceptance record](onboarding-and-connections-2026-10-31.md).

## 2026-11-01 — Clickable hierarchical record tags

The owner requested flomo-like clickable tags and a lightweight tag-filtered reading view, explicitly asking for design and implementation. The implementation retains inline `#parent/child` paths, scopes Records to exact paths plus slash descendants, supports text search within that scope and provides an explicit Clear action. Inline clicks remain separate from card expansion/editing.

Agent-selected implementation choices are a shared precise parser, a rebuildable account-owned tag index, a server scope echo to reject older services that silently ignore filters, and small Web/SwiftUI additions. Save/edit synchronizes inline tags while preserving source originals and old versions. This does not activate archive import, a private-service deployment or TestFlight distribution. See the [design](superpowers/specs/2026-11-01-clickable-record-tags-design.md) and [implementation plan](superpowers/plans/2026-11-01-clickable-record-tags.md).

## 2026-11-07 — Public paper-world website and TestFlight applications

The owner requested a complete contemporary official website with interaction, 3D and Tormie’s identity, plus Cloudflare domain connection and deployment. They chose both an operable demonstration and an early-access application, and clarified that the product is already in TestFlight testing. The website therefore describes that stage rather than an unreleased concept or public App Store launch.

Implementation choices: original paper-world 3D storytelling over accessible HTML, an independent Cloudflare Worker and a separate D1 application database. Demonstrations are explicitly synthetic and local; applications require email consent and never access private product records. Invitation handling remains deliberate; the website sends no automatic email and changes no Apple testing audience. Public domain/deployment verification is separate from application and physical-device acceptance.

## 2026-11-08 — Native record writing and deliberate context

The owner requested reachable search, quieter Markdown cards and in-place live Markdown writing with image and current-location input. The native implementation retains exact Markdown as the editable original, uses a restrained reading projection, preserves original files and keeps unsent writing in the account-owned local cache. Location is a deliberate one-shot input with visible coordinates, time and uncertainty; no passive collection or new automatic model authority is granted. Implementation choices, limitations and verification are in [the writing record](native-writing-2026-11-08.md).

## 2026-11-11 — Immediate deletion and seven-day Trash

The owner requested deletion without a confirmation prompt, a bottom Undo notification and a recoverable Trash entry across Web, Mac and iOS/iPadOS. The retention window is seven days per deletion. Restore preserves original identity, files and versions. Old Undo requests are bound to their exact deletion cycle; restoring does not silently enable AI or transcription. The owner separately approved this change for the existing Private Preview TestFlight audience. Implementation, deployed-service acceptance, test limits and client distribution evidence are in [the delivery record](record-trash-2026-11-11.md).

## 2026-11-11 — Mac Agent work hierarchy

The owner approved implementation of the proposed design mechanisms drawn from the locally inspected CrommaCode application: restrained raised selections, adjacent identity and real state, and compact expandable work evidence. Implementation extends the existing Mac Notes/Conversation interface, preserves its typography and folded-paper identity, and groups evidence as Sources, Activity and Results. It reuses exact-argument tool approval and the existing source/result readers; no provider availability or task completion is invented. See [the local implementation and acceptance record](macos-agent-work-refinement-2026-11-11.md). This does not authorize a production release or copying the reference's artwork, branding or code.


## November 12, 2026 — Reading-led share cards

The owner requested autonomous redesign of Chinese short and long sharing, elegant photo sharing, and a compact recognizable download QR combined with the existing companion. Implementation defaults are left-aligned content, automatic readable sizes, fitted height, optional marker/serif treatments, full-photo composition, and a footer linking only to the public platform/beta page. Original text copy and complete pagination remain intact. These are local implementation choices under that request; no release or external posting is implied. See [the design](superpowers/specs/2026-11-12-sharing-reading-design.md) and [verification](sharing-reading-2026-11-12.md).


## November 12, 2026 — Continuous share cards and eight templates

The owner clarified that even long content should adapt to the card, asked for the QR to look like Tormie and sit within the character, and then requested additional templates with their own font, color and style. Automatic height now grows to a bounded mobile image budget before continuing. Eight templates use distinct typography and geometry, including bundled open Chinese Book/Letter faces. The deterministic code is composited into a new sharing-only paper companion carrier; it does not alter the app icon or other companion states. See [the implementation record](sharing-templates-2026-11-12.md). This supersedes the earlier 1440px automatic cap and separate signature/code footer, without authorizing publication or distribution.


## November 13, 2026 — Direct Mac Insight and inline originals

The owner requested that card Insight open directly without first choosing Agents, that chat Enter send while Shift+Enter inserts a line, and that pasted/dropped images appear in the existing writer. Ordinary capture defaults to Save only; opening Insight does not create model work. Exact source versions, original/transcript layers, original bytes, account permissions and existing request receipts remain authoritative. The owner also requested a recurring 30-minute synthetic desktop experience audit. See the [implementation and verification record](macos-flow-polish-2026-11-13.md). Local Mac activation is in scope; service and Apple distribution remain separate.

### November 13, 2026 — Account configuration with independent device ceilings

Confirmed by the owner: workspace Connections, portable Skills and passive reference links are account-level configuration shared by Mac, Web and iPhone. Each Agent explicitly inherits defaults, uses a Custom setup or has conversation-only access. Existing grants are preserved as Custom; saving defaults does not enroll an Agent. A reviewed schema/version and expected setup revision define the granted access.

Implementation: account selections project transactionally into existing source-aware tool policies. Mac-local endpoints, credentials and file grants remain separate device ceilings. Phone execution requires the same canonical Mac, a pinned catalog, exact approval and a live dispatch check. An immutable outcome outbox may recover receipts, never a lost vendor runtime or another effect. Pi, Codex, Claude and service Tormie share portable instruction/resource reads; unsupported script dependencies remain unavailable.

Verification and release boundaries are recorded in [the dated acceptance record](unified-capabilities-2026-11-13.md). Source implementation does not imply private-service deployment or distribution.

## November 14, 2026 — One desktop application for Web and Mac

The owner requested shared capabilities and consistent rendering. The account shell, Notes reading and capture now have one application/controller and CSS owner, with browser and Mac host ports for verified account requests, durable originals and optional native actions. Mac-local histories, receiving rules, runtime setup and cached originals remain host-owned and reachable. This does not merge accounts or histories, enable automatic AI on restored drafts, or establish production deployment. See the [design and verification contract](superpowers/specs/2026-11-14-shared-desktop-application-design.md).

## November 14, 2026 — Simpler shared settings

The owner requested a deeper settings refinement using flomo's simplicity as a reference. Shared Web/Mac settings now use concise grouped rows, visible processing scopes with expandable full disclosures, explicit permission saves and a separate account-deletion confirmation. Existing providers, defaults, account authority and original-record retention remain authoritative. See the [implementation and verification record](settings-refinement-2026-11-14.md); deployment and installed-app activation remain separate evidence.

## November 14, 2026 — Conversation navigation follows the visible page

The owner reported a local Web conversation with Notes incorrectly selected and crowded controls. The agent-selected repair gives expanded navigation a Conversations entrance, keeps collapsed-rail access in More, distinguishes full conversations from note panels and overlays, and aligns the page to its actual host frame. Departure requires confirmed retention; both original drafts remain mounted or recoverable. See the [implementation and verification record](conversation-layout-2026-11-14.md).

## November 14, 2026 — Stable shared page transitions

The owner reported unstable loading while switching pages. The shared desktop now waits for its complete appearance before mounting, exposes a recoverable opening state, retains one readiness promise across retries, and treats superseded navigation and Inspector continuations as retired work. Search controls stay mounted while directory results refresh. Original text and existing authorization remain unchanged. See the [implementation and verification record](web-transitions-2026-11-14.md).

## 2026-11-22 — Theme-aware share statistics

The owner requested Flomo-inspired English note/day totals, customizable by card theme, and authorized implementation, PR and merge. The share colophon uses independently visible total notes, inclusive calendar days since the earliest active note, optional user-entered name, selected date/time/count and Tormie signature. It is a neutral record of accumulation, not a streak. Metadata comes from an account-bound aggregate; original selection and public-content permissions do not change. See [the design](superpowers/specs/2026-11-22-share-note-journey-design.md). Verification and release status are reported in the PR.


## 2026-12-15 — Streaming Chat and a disposable standby worker

Interactive Web and Mac clients use one authenticated SSE read per active reply. Fetch carries the owner and generation checks, including the Mac loopback bridge. Existing services retain receipt polling. Pending input remains durable before the first message POST. A fresh permission check may overlap the foreground local save, but no queued retry inherits it.

Linux can preload one isolated DSH worker. It imports pinned modules with an empty attempt directory and waits for a single claim. No preflight model call, previous session or user-specific environment is present. The running request supplies the profile, broker credentials and authorized context. Every claimed worker is destroyed. Busy or unavailable standby workers take the cold path. Set `TORMIE_DSH_PREWARM=0` to disable speculative startup. Metrics distinguish `worker_warm`, `worker_cold`, `worker_ready`, provider headers and first published text.

The DSH writer publishes a verified projection synchronously after commit. Each subscribed session still has to be authorized at delivery. Reconnects, idle reads and slow consumers revalidate the current projection. Active attempts can reuse decoded history only for identical raw rows. No proof of eligibility or access survives a validation.

Acceptance on Mac uses trusted Return to first visible assistant text and to the last visible character in the saved bubble. Report three same-question runs, including all outliers, separately from isolated worker measurements. Compare medians against 6.504 s and 10.183 s. Aim for less than 300 ms from final receipt to the settled bubble. Require one question and one committed answer, no run polling during healthy push, no blocking history reload, no duplicated writes after disconnect and immediate text for reduced motion. Track server computation and network time separately.

## 2026-12-16 — Desktop Library Collections

An item groups dated entries by category and normalized title in one private workspace. Each linked entry cites a specific note version. The original note remains editable independently. Rules examine new interactive captures without invoking a model or reprocessing an import. Owners can disable matching and choose separate read or edit permissions for the Tormie Agent. Category and entry templates accept inert formatting.

Opening a warm Library view paints cached results immediately, then revalidates them. First screens can survive a Mac restart within the same verified account. See [Library Collections](library-collections.md) for the API and correction paths.

## 2026-12-20 — Main schedules in the local implementation

Interactive Main uses the official DSH schedule tools with an account-owned adapter. Preserve explicit activation and the existing account clock. The owner can review the saved instruction, change the time, run once or stop future runs in Tasks. Keep note-specific follow-ups in the proactive agenda. [Design and scope](dsh-schedules.md) documents the implementation choices and proposed extensions.

## 2026-12-16 — Proactive Mode

The owner selected one account switch, visible and on at first use, with quiet decisions for most inputs. Show this switch in the introduction and the built-in Tormie Agent overview. Keep existing availability and reflection choices, with their controls hidden for now. A diary can support a reflection linked to older notes. A specific open matter may warrant a later question. Silence alone is not evidence that the owner needs attention. The [local implementation](proactive-mode.md) keeps an automatic review outside Chat. Only a visible reply creates or reuses the triggering note’s discussion. Main remains unchanged. Follow-up messages use the same tools and approvals as Main, with the discussion’s context. Owners edit the review guidance in the built-in Agent’s AGENTS.md through its avatar. The owner chose Agent-controlled timing, frequency and follow-up. Free time is an optional preference and starts blank. Both quiet and visible actions can schedule future checks. Switching off suspends the agenda. Current evidence, user consent and the separate reflection-card permission remain enforceable.

## 2026-12-21 — Automations across Settings and Agent Space

The owner selected a shared automation overview with an Agent filter. Settings starts with all Agents. An Agent entry selects that Agent. Both use the existing account endpoints and version checks. Device reply defaults, account processing consent, Agent access, and automatic task enrollment remain separate. On Mac and Web, a default of no recipient can still allow opted-in background review. An explicit per-note Save only excludes the note from task enrollment, while Library organization follows its own setting. Imports remain excluded.

Main chat can propose a paused time-based schedule. Note follow-ups and digests use their explicit trigger editor and review. General chat-authored conditional routing remains a proposal. Windows links to the Web overview for the official service and carries no session or identity in the link.

## 2026-12-21 — Opt-in writing companionship on Mac

The owner chose proactive writing support with discretion over timing, tool selection and silence. The [local implementation](writing-companion.md) uses a separate session switch, ephemeral review of the foreground Notes draft, and the Ask Tormie pane. This extends the December 16 send-only boundary for opted-in Mac writing. Opening Ask Tormie or enabling Proactive Mode alone never authorizes this processing.

### One discussion from draft to saved card

The owner chose a separate discussion for each Mac draft. The sparkle on the draft and the saved card opens the same conversation. The Mac keeps the unread mark locally. Verified writing suggestions and explicit turns persist in the discussion. Silent checks and unsent edits stay out of chat history. Attachment handling uses the same record identity and retains existing processing permissions. Older Main chat messages stay in place.

## 2026-12-21 — Progress in Chat and complete text reviews in Draft chat

The owner requested visible updates during longer tasks and a review that follows the material to the end. Apply this to the hosted DSH service and the shared Web and Mac conversation. Local implementation, pending rollout.

[DSH session events](https://deepseek-harness.github.io/deepseek-harness/reference/persistence-catalog) settle one assistant message per step. [Codex](https://developers.openai.com/codex/app-server/) distinguishes commentary from answer text. [AI SDK](https://ai-sdk.dev/docs/ai-sdk-ui/streaming-data) can send transient status without retaining it. Use the DSH step boundary to retain only user-facing text accompanying tool calls on eligible turns. The current text can stream immediately. In Web and Mac, show updates in order, then fold them beside the saved answer. Tool decisions and source receipts keep their own controls. Never replay raw reasoning or tool arguments as prose. A model may call tools silently.

An explicit full read in Draft chat can use the existing resumable Notes scanner. It freezes eligible versions, checkpoints batches and completes text coverage before synthesis. Speak about coverage from receipts. Keep internal batch findings private. A question about this year's experiences may require older and later notes. A request for this year's notes constrains capture dates instead. Photos and original audio receive no additional processing. Ordinary queries keep relevance search. The automatic Writing Companion never opts into a scan.

[DSH integration tests](../tests/server/dsh-insights.test.mjs) use a synthetic provider to verify the last source across 2,638 synthetic notes and recovery after a restart. This proves text delivery and citation identity, not model recall.

## 2026-12-25 — Connect official services with one chat approval

The owner asked for the shortest chat connection path and for permission checks not to add steps or choices. When a chat proposal changes to an official preset for Tormie, the person approves once in the signed-in review dialog and OAuth opens directly. After discovery the preset's existing standard access applies without a separate tool selection: everyday reads work automatically, while writes, spending and other sensitive actions still ask each time. Custom MCP servers and other Agents keep explicit tool selection. Existing connections, workspace inheritance and revoked selections are unchanged. See the [API](api-v1.md) and [customer connection record](nango-customer-tools-2026-11-14.md).

## 2026-12-25 — Progress updates speak as reply bubbles

The owner asked that text the companion says while a run is working arrive as a normal chat bubble rather than a side-ruled excerpt. On Mac and Web desktop turns, live `run.commentary` and scan scope updates use the same assistant bubble as a reply. The moving portrait, plan and Activity rows still show the run is working. Once a turn settles, the updates keep folding into the Activity row beside the saved answer, so neither provisional text nor the final reply changes meaning.

## 2026-12-29 — Composing a share

The owner asked for consistent sharing across Web, Mac and iOS, especially grouped images, dated comparisons and voice postcards. The implementation keeps a direct image path and a separate draft for composition, appearance and privacy. It does not change the underlying record or request a transcription. See [sharing a note](sharing-layout.md) for the reading and output choices.

Implementation choices include local calendar day differences, a 30-second clip limit, a silent still, a separate original-audio video and an explicit, time-limited text snapshot for reading links. The caller reviews the exact words before creating a link. Such snapshots are independent of later record edits. These are product defaults in this revision. A merge does not install a build or enable a service endpoint in production.
