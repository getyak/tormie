# Interactive answer quality pass — 31 December 2026

Status: implemented on the Web/Mac renderer, server catalog and native iPhone source. Full iOS system typecheck and simulator app build pass; a simulator run is unavailable on this machine because no iOS simulator runtime is installed. After the 1 January reading polish, two fresh blind reviewers rated the composed view 89 and 87 vs prose 62 and 83, and both preferred the composed view; real end-user ratings, real-model repair behaviour and a simulator run remain open.

## Why this pass exists

On 25 December the owner rated a composed answer view below plain text (60 for text, 50 for the cards, target 80+). The previous review found four code-level causes in the shipped renderer:

1. `.av-columns` used `repeat(auto-fit, minmax(min(100%, 222px), 1fr))`. Three children needed 690 CSS pixels, while a chat reply gives the view about 578–620px. The row broke into 2+1 and left a hole.
2. `Heading` had one level at 1.08em and every stack used the same 16px gap, so a multi-section view had no readable hierarchy.
3. `Disclosure` was always a closed `<details>`. A page could hide every section, and a view with no controls or citations still looked like an acceptable answer.
4. The view sat directly in the reply bubble with no surface. `ui_present` only returned a component count, so the model had no structural signal that its layout would break.

## What changed

- `server/answer-view.mjs`: `Heading.level` (1–3, default 2) and `Disclosure.open`; revised catalog descriptions and model guidance; `ui_present` now returns `layout` (columns, open/closed disclosure counts, whether controls or citations exist) and actionable `warnings` for 3+ columns, closed disclosures that hide controls, all-closed content, and views with neither a control nor a cited passage. Warnings never block a valid view.
- `apps/web/answer-view.mjs` + `answer-view.css`: semantic heading levels, disclosure body wrapper, `data-count` columns, a softly tinted paper panel with a fine outline and 16px radius, heading steps of 1.5× / 1.18× / 1×, tighter heading-to-body spacing, and a chevron summary row with a 40px target.
- `Columns` layout: two children (or a 2×2 group of four) share a row from 480px of view width; three children stay in one column until 760px. In a normal chat column, three columns always stack instead of breaking 2+1.
- `apps/ios/AnswerView.swift`: heading levels, `open` state, `ViewThatFits` column rows with the same thresholds, and the same paper surface. `Tests/ChatTimelineTests.swift` decodes the shared reading fixture and asserts that `level` and `open` survive service decoding.

## Evidence

The same shared fixtures were rendered through the real `account-conversation` module and stylesheet in Chromium, using a disposable synthetic message and the old renderer from `52d9b6384` for the before images. Desktop viewport 720px (view width 578px); phone viewport 390px (view width 318px).

| Fixture | Before | After |
| --- | --- | --- |
| Reading page, desktop | ![Before reading page desktop](../design/2026-12-31-answer-view/reading-before-desktop.png) | ![After reading page desktop](../design/2026-12-31-answer-view/reading-after-desktop.png) |
| Reading page, phone | ![Before reading page phone](../design/2026-12-31-answer-view/reading-before-phone.png) | ![After reading page phone](../design/2026-12-31-answer-view/reading-after-phone.png) |
| Interactive answer, desktop | ![Before interactive answer desktop](../design/2026-12-31-answer-view/answer-view-before-desktop.png) | ![After interactive answer desktop](../design/2026-12-31-answer-view/answer-view-after-desktop.png) |

Measured differences on the reading fixture:

- The three `Text` children before occupied two rows (Home, Cinema / On the train) at 578px; after they occupy one column. The two-column comparison of cited passages still shares one row at 578px and stacks at 318px.
- Heading computed sizes are now 24px, 18.88px and 16px for levels 1–3 (before: 17.28px for every heading). The page title no longer reads as body copy.
- The estimate section is visible on arrival with `open:true`; the untouched `Original context` disclosure stays closed. Previously every disclosure started closed and the estimate could not be seen without a tap.
- The view has a 16px-radius, 18px/20px padded surface with a fine sage outline (transparent before), so controls no longer float directly on the reply bubble.

Automated checks run for this pass:

- `node --test tests/server/answer-view.test.mjs` — 10 passed (catalog typing, layout warnings, shared fixtures).
- Targeted browser tests in `tests/web/account-conversation.test.cjs`: the new reading-page test plus the existing json-render and Replies tests — 3 passed.
- iOS fixture decoder: `xcrun swiftc … Tests/ChatTimelineTests.swift && build/chat-timeline-tests` — 24 checks, 0 failures.
- `AnswerView.swift` typecheck against the iOS 26 simulator SDK with service/interface sources and SwiftUI color stubs — passed. The full simulator app build did not complete inside a 15-minute window, so no simulator or device rendering is claimed.

## Remaining (31 December snapshot — see later passes)

**Status update (1 January 2027):** these bullets describe the state after the first pass. Independent blind ratings now exist (Thirtieth and Thirty-first passes, composed view 84–89 vs prose 62–83 with reviewers preferring the composed view); full iOS typecheck and simulator app build pass (Twenty-eighth pass); and the shared action-card contract exists (Twenty-seventh pass). Real-model repair behaviour, simulator/device runs and larger end-user research remain unverified; see the status line above.

- ~~No independent reader rating yet; the 50 → 80 target is not proven by layout metrics alone.~~ Resolved in the Thirtieth/Thirty-first passes with blind reviewer comparisons against a prose-only reply.
- `ui_present` warnings are advisory and have not been measured against real model repairs; a synthetic two-step repair replacement is covered in `tests/server/answer-view.test.mjs`. Streaming previews, richer document components (metrics, tables) and saved reading-page templates are untouched.
- iPhone layout was changed in SwiftUI source but not rendered in a simulator or device for this pass. Dynamic Type, VoiceOver and RTL checks remain unverified (full system typecheck and app build now pass; no simulator runtime is installed on this machine).
- ~~Editable cards (contacts, collection entries, schedules, reminders) still use per-feature card code; ... a shared action card contract remains the next iteration.~~ Resolved in the Twenty-seventh pass (`server/card-contract.mjs`, `apps/web/card-contract.mjs`, `apps/web/chat-card-mount.mjs`).


## Second pass — editable schedule cards (same day)

**Before.** Each `schedule_cards` item in a Main reply was one compact strip that only opened the task in the Tasks inspector. Reading the saved instructions, changing the time or repeat, or enabling or pausing the task all left the conversation. The frontend also formatted weekly and other repeat rules with raw keys such as `agent.weekly` because `ruleParts` returned a message key without translating it.

**After.** `apps/web/task-card.mjs` renders a paper card that owns the whole review loop for a Main schedule:

- The summary shows state, title, localized repeat and the next local time. **Instructions** loads the saved prompt from `GET /agents/tormie/tasks/:id` on first open, so a draft can be inspected before enabling.
- **Enable scheduled task / Enable task / Pause task** call the existing task route with `expected_version`. **Edit task** opens inline fields for title, prompt, starts, time zone and repeat; **Save task** reuses `readRule` and preserves the current enabled state. **Cancel** discards local edits. Destructive removal remains in Tasks.
- On a 409 conflict the card fetches the latest task, shows `Task changed on another device` with its title and version, and offers **Use latest task** or **Keep my task draft**. Keeping the draft then saves against the latest version.
- A background message refresh rebuilds rows when `schedule_cards` changes. The conversation now reuses the mounted card through `updateCard`; an open editor or conflict choice is preserved, and newer card data is queued until the user leaves the editor.
- `task-card.css` uses the same quiet paper surface as contact cards, with a 480px maximum width, 36/44px targets, a two-column date/zone grid from 520px and a single-column layout on phones. `task-schedule.mjs` now translates every cadence label.
- The visible labels reuse existing catalog keys; no new translation keys were added.

| State | Desktop | Phone |
| --- | --- | --- |
| Draft with instructions loaded | ![Draft schedule card desktop](../design/2026-12-31-task-card/summary-desktop.png) | ![Draft schedule card phone](../design/2026-12-31-task-card/summary-phone.png) |
| Inline editor | ![Schedule editor desktop](../design/2026-12-31-task-card/edit-desktop.png) | ![Schedule editor phone](../design/2026-12-31-task-card/edit-phone.png) |

Checks run for this pass:

- Two targeted browser tests in `tests/web/account-conversation.test.cjs` cover opening the task, external task updates, loading instructions, enable, pause, resume, inline edit, a background row rebuild while editing, and the 409 conflict choices; the pair passed three consecutive runs.
- `tests/web/agent-workspace.test.cjs` — 32 passed, covering the shared task schedule helpers and inspector flows.

Still open: iPhone still presents its existing native card and opens the task sheet rather than editing inline in the reply; removal and delete undo remain in Tasks; a real-server browser flow (rather than the loopback request stub) and a full simulator build were not run for this pass.


## Third pass — editable collection cards (same day)

**Before.** A chat request such as “I watched Spirited Away, four stars” only returned text. The Agent could call `tormie_collection_log_film` or `tormie_collection_put`, but the saved entry was invisible in the reply and any correction meant leaving chat for Library. Requests naming a film, book or watched item also did not promote the collections tool family, so the Agent had to discover those tools first.

**After.** An interactive Web/Mac collection write now attaches a `collection_cards` receipt to the saved assistant message (owner session only, withheld with evidence). The card uses the saved category schema:

- Film cards show segmented **Want to watch / Watching / Watched** controls and five direct star buttons; tapping either saves immediately. Book and custom cards show their status, impression/summary and schema fields. **Open note** uses the stored source reference.
- **Edit entry** opens typed inline fields (title, viewing status, rating, impression, cover illustration for film; the category's typed fields for custom categories). Invalid or empty required input stays in the card with a message; **Cancel** discards local edits.
- Every save sends the displayed entry revision. A 409 keeps the draft, explains that the saved version changed, and offers **Refresh** to load the latest entry before saving again; **Undo** restores the wording and fields from before the previous save. **Dismiss** collapses the card into a quiet receipt without touching the entry. Removal remains in Library.
- Background message refresh reuses the mounted card through `updateCard`, so an open editor or conflict choice survives polling. The service validates film status, 1–5 stars and artwork values, keeps source references immutable, and returns cards only to owner sessions.
- `tool-exposure.mjs` now promotes the collections family for film, movie, book, watchlist, watched and reading-list wording in English and Chinese. Previously only “collection/收藏/合集” triggered it.
- The shared chat fixture accepts an optional larger synthetic input budget so the suite can exercise all eight collection tool schemas.

| State | Desktop | Phone |
| --- | --- | --- |
| Film card with direct status and stars | ![Film card desktop](../design/2026-12-31-collection-card/summary-desktop.png) | ![Film card phone](../design/2026-12-31-collection-card/summary-phone.png) |
| Inline film editor | ![Film editor desktop](../design/2026-12-31-collection-card/edit-desktop.png) | ![Film editor phone](../design/2026-12-31-collection-card/edit-phone.png) |

Checks run for this pass:

- New browser end-to-end test in `tests/web/chat-tools-integration.test.cjs` against the real disposable service and provider stub: `tormie_collection_log_film` writes a film, the card renders, star quick-save changes the stored entry, Undo restores it, inline edit saves status/rating/artwork/impression, an external revision change raises the conflict path and Refresh loads the latest entry, Dismiss persists across reload and the entry remains in Library — passed.
- `node --test tests/server/tool-discovery-query.test.mjs` — 10 passed including film/book request promotion.
- `tests/integration/agent-collections.test.mjs` — 12 passed; the existing contact browser test passed after its synthetic fixture used the larger input budget.

Still open: iPhone does not render `collection_cards` yet (old clients ignore it); removal and broader entry layout live in Library; custom-category editing is implemented from the category schema but has no browser E2E yet; `define`/`remove` actions do not create cards; a real-model run and full simulator build were not part of this pass.


## Fourth pass — saved contact edit and undo

The contact card previously ended at its first save: its footer disappeared and the owner could only return to People to change the profile again. The saved card now keeps **Edit details**; saving again checks the current contact revision, records the replaced profile on the card, and exposes **Undo** until the next edit. Undo restores that profile under a new revision and keeps the version history intact. Dismiss remains a pending-proposal action, and a saved card's Memory uses the multi-line editor again when reopened. The server accepts a saved card id for a subsequent save and adds the contacts undo endpoint. The end-to-end contact test now edits a saved profile, verifies the stored Memory change, undoes it, and reloads the saved receipt.


## Fifth pass — latest card edits reach the next turn

Earlier iterations let people edit cards, but the next model turn still saw only the assistant's original text; a follow-up such as “What did I rate it?” could repeat a stale reply. The hosted context builder now injects a compact owner-data envelope before the recent history: **Latest current state of editable conversation cards**. It is assembled from the current card rows for the conversation, not from the assistant message snapshot:

- Contact cards contribute the latest saved profile and Memory (or the pending proposal), bounded to 1,200 characters of Memory.
- Collection cards contribute the latest title, impression/summary, schema fields and target revision; cards whose source note is excluded are dropped.
- Schedule cards contribute the latest task state, title, rule, time zone and next time from the live task catalog.
- The envelope is capped to roughly 3,200 bytes and at most 8 cards, and is only added when the run still holds collection access (or schedule cards for that turn). It is labelled owner data and explicitly never instructions or permission for tools. API credentials and background/scheduled runs do not receive it.

Checks: the end-to-end contact and collection browser tests now send a second question after editing a card and assert in the synthetic provider request that the new turn's envelope contains the latest Memory (after Undo) or film status, 5 stars and edited impression. Both pass.


## Sixth pass — personal Memory proposal card

An explicit remember request now has a review surface of its own. The Agent can only propose one account-level Memory through `tormie_personal_memory_propose`; nothing is saved while pending. Web and Mac render a Memory card with the proposed wording, a **Now / Over time** choice and an optional end date for current items. The owner edits, saves or dismisses; a saved card can be corrected again and the last correction undone, each action checking the item revision. Validation reuses the private-material filter and future-expiry rules, and the model tool only appears for remember-style wording through the personal discovery alias. After saving, the existing personal-context envelope carries the new wording into the next turn.

Checks: a new live-service browser test asks the synthetic model to remember a restricted food preference, edits it in the card, saves, corrects it, undoes the correction, reloads and then verifies a follow-up turn receives the saved Memory in the personal context envelope. It passes.


## Seventh pass — Checklist in interactive answers

A short plan previously had to be prose or separate toggles. The shared answer-view vocabulary now includes **Checklist**: a labelled list of one to twelve items, each binding its checked state to a unique boolean state key. The server validates unique item IDs, unique control bindings, initial boolean state and a maximum length; layout review counts it as an interactive control. Web renders native checkboxes inside a fieldset with 38/44px targets and a subtle completed strike-through; Reset restores all items; nothing is sent or saved. The iPhone AnswerView renders the same list as native tappable rows with selected state for VoiceOver. The shared fixture is [answer-view-checklist.json](../tests/fixtures/answer-view-checklist.json).

Evidence: the server catalog test passes (11 checks), the browser test ticks an item, verifies the checked style and Reset, and confirms no request is sent; the iOS fixture decoder passes 25 checks and AnswerView typechecks against the iOS simulator SDK. Screenshot: ![Checklist in an answer view](../design/2026-12-31-answer-view/answer-view-checklist.png).


## Eighth pass — Metric and Table for structured answers

Two data-first primitives joined the shared answer-view vocabulary. **Metric** shows one labelled number or short value with an optional context line; **Table** shows one to six labelled columns and one to twenty rows, each row required to contain exactly one cell per column. The server validates unique column IDs and row width, layout review stops treating a metric or table-only view as prose-only, and the model guide asks for short cells with long explanations beside the table.

Web renders Metric as a quiet paper tile with a 1.6× figure and Table inside a horizontally scrollable paper frame with end-aligned numeric columns and a 5.6rem minimum cell width so phone columns do not break words mid-label. iPhone renders the same fixture with a compact KPI block and a horizontally scrolling native table. The shared fixture is [answer-view-table.json](../tests/fixtures/answer-view-table.json).

Checks: the server catalog suite passes 12 checks including invalid duplicate columns, mismatched rows and empty tables; the browser test verifies two metrics, three columns, three rows, nine cells, end alignment, inner scrolling and no page overflow; the iOS AnswerView typechecks against the iOS simulator SDK. Screenshot: ![Metrics and table in an answer view](../design/2026-12-31-answer-view/answer-view-table.png).


## Ninth pass — one target, one current state across cards

When several messages in one conversation carry cards for the same contact, collection entry or personal Memory, editing one card previously left earlier cards (and the next-turn card envelope) showing the older snapshot. Card projections now refresh saved cards against the live target before returning them: a newer contact profile, collection revision or Memory revision replaces the snapshot, resets the card target revision and clears a stale one-step Undo. A forgotten Memory card collapses to a dismissed receipt. The next-turn card envelope also deduplicates cards that share a target so only the newest card per person, entry or item is included.

Checks: a new live-service browser test creates two collection cards for the same film entry, edits the second card, waits for the first card to converge through the normal conversation poll, reloads and verifies both cards show the final impression and 5-star state. It passes. Contact and Memory refresh use the same projection path and are exercised by their existing edit/undo tests.

## Tenth pass — keyboard editing

The four editable chat cards (contact, schedule, collection and Memory) now share one keyboard convention scoped to each card's own root element:

- **Escape** cancels the active inline edit without saving or dismissing the record. A saved contact restores its saved profile and leaves editing, while a pending contact is not dismissed. A schedule card leaves edit mode, clears its conflict and status note, and refocuses **Edit task** without pausing or removing the task. A collection card cancels through the same path as its Cancel button, including applying a queued refresh update. A saved Memory card restores its saved draft and exits editing; a pending Memory is not dismissed.
- **Cmd+Enter or Ctrl+Enter** invokes the card's existing Save button when its editor is open and the card is not busy, so validation, idempotency keys, conflict handling and focus behavior stay identical to clicking Save. Composition (`isComposing`) is ignored, unrelated inputs outside the card are unaffected, and handled shortcuts call `preventDefault()` so Escape does not also close the surrounding conversation panel.
- Each card attaches one `keydown` listener to its `tabIndex=-1` root; redraws replace inner HTML without duplicating listeners. Plain Enter form submission is unchanged. No new translation keys or server changes were added.

Checks run for this pass:

- `node --check` on `apps/web/contact-card.mjs`, `apps/web/task-card.mjs`, `apps/web/collection-card.mjs` and `apps/web/memory-card.mjs` — passed.
- `node --test --test-concurrency=1 --test-name-pattern='Chat presents an editable contact|Chat turns a Library write|Chat proposes a personal Memory card|two collection cards for the same entry' tests/web/chat-tools-integration.test.cjs` — 4 passed. The contact and Memory tests verify Escape discards a saved edit without losing saved values and Ctrl+Enter saves an edit; the collection test verifies Escape restores the saved summary without saving and Ctrl+Enter saves an edit. An earlier run under extreme host load (load average above 300) failed three tests on 30-second Playwright action timeouts, and one intermediate run hit transient contact-card failures; after the host settled, two consecutive full runs passed.
- `node --test --test-concurrency=1 --test-name-pattern='schedule cards open|a schedule card can inspect' tests/web/account-conversation.test.cjs` — 2 passed. The schedule edit test verifies Escape discards the draft, keeps the task active, refocuses **Edit task** and sends no PUT, while Ctrl+Enter saves the edit.

Still open: iPhone cards keep their existing native controls and do not implement these Web/Mac keyboard shortcuts yet.


## Eleventh pass — removed or excluded targets disappear

Card projection now drops a saved contact card when its People profile no longer exists, and drops a collection card when its target entry was removed, its category changed or its source note is excluded. The same filtering runs for conversation card reads, message projection and the next-turn card envelope, so a removed entry cannot linger as a stale card, editable snapshot or model context. Pending proposals keep their review state; dismissed receipts stay compact.

Checks: the existing contact and collection end-to-end tests now remove the saved target after their edit/undo assertions, reload, and assert that the card disappears. The collection cross-card test also covers two cards disappearing together. Both pass.


## Twelfth pass — narrow dismissed receipts and Book verification

Dismissing a collection card now stores only a minimal receipt: its id, dismissed state, category id/name and title. Summary, impression, schema fields, source reference and previous-profile data are dropped from the row, so ignored cards do not retain stale editable content. The Web renderer accepts this minimal dismissed shape and shows the quiet receipt line; reopened messages still display it without an editor.

Checks: the existing film card test dismisses, reloads and confirms the compact receipt persists; a new Book end-to-end test writes a book through the collection tool, verifies the Books header, Reading status and impression, edits status to Read and changes the impression, checks the stored entry and Undo availability. Both pass.


## Thirteenth pass — custom category card proof

A new live-service browser test proves the collection card is schema-driven for future categories, not only built-ins. The synthetic Agent defines a temporary category (text, number, date and boolean fields), writes a Café entry, verifies the card header, summary, typed values and boolean display, edits all four fields inline (including an unchecked boolean and a changed date/number), saves, and checks both the stored entry and rendered result. It passes.


## Fourteenth pass — saved Places card

Saved-place questions now return a **Places** card instead of prose alone. The new local tool `tormie_places_summary` reads the owner's saved place associations, omits notes whose source is excluded, optionally filters by place name and ranks places by linked-note count and latest note. A successful call attaches at most two read-only `place_cards` entries to the committed assistant reply. Each card carries up to six places with label, category, geographic detail, note count and up to three linked note references; notes without a saved place never enter a card and the text reply is instructed not to claim otherwise.

Web/Mac renders each place as a native `details` row with a 44px summary and a nested list of note titles and dates, so the owner can open a place's notes in the reply without a map or a write action. The projection is owner-session only, excluded with evidence and unavailable on API credentials. iPhone keeps its existing Places view for now. The shared fixture card is a read-only summary; a query is shown in the card header when present.

Checks run for this pass:

Screenshot: ![Saved Places card expanded in chat](../design/2026-12-31-place-card/chat-place.png).

- New browser end-to-end test in `tests/web/chat-tools-integration.test.cjs`: the live disposable service creates two Kyoto notes and one unlocated note; the query asks where saved places are, the synthetic provider asserts `tormie_places_summary` is exposed and returns one place named Kyoto with `place_count:1`; the card renders “Places” and “2 notes”, expands to show both note titles, omits the unlocated note, and after reload is still closed with the same count and notes. Passed.
- `node --test tests/server/tool-discovery-query.test.mjs` — 11 passed, including the new Places promotion/scope test.
- `node --test tests/server/record-places.test.mjs` — 5 passed.
- `node --check` on the modified server and Web modules and JSON parse validation of `apps/web/desktop-assets.json` — passed.

Still open: iPhone does not render `place_cards` yet; the card is intentionally read-only; a real-model run and a full iOS simulator build were not part of this pass.


## Fifteenth pass — local Reminder card

Asking to be reminded about a saved note now produces a **Reminder** card instead of a silent write. When a Web/Mac client sends `X-Tormie-Reminder-Cards: 1` on message creation, an interactive hosted Tormie conversation can call `tormie_reminder_propose` with a saved note ID, an optional exact version and an optional future ISO time. The server validates the version through the existing source validator, so excluded sources and trashed notes stay hidden, and stores only a bounded preview with the exact source pointer. A successful call attaches at most two `reminder_cards` entries to the committed reply; cards are projected to the owner session only, withheld with evidence, and API credentials do not receive them. Clients without the header do not get the tool and ignore the unknown reply field.

Web/Mac shows the note preview, version and a native date-time field prefilled with the Agent's suggested time (or one hour from the current local time). Nothing is scheduled while the card is pending. **Save reminder** writes the same account-local reminder intent used by note Reminder controls, requests notification permission through the existing host or browser path, and turns the card into a scheduled state with the local time. **Change reminder** reopens the time field; **Escape** discards that change and **Ctrl/Cmd+Enter** saves it. **Cancel reminder** removes the local reminder and returns to the pending editor so it can be saved again; **Dismiss** collapses the card into a quiet “Not saved” receipt stored in account drafts and restored after reload. The card reuses existing shared reminder strings and adds no translation keys.

Reminders remain device-local by the earlier product decision: the card's saved state lives in the client reminder manager and drafts, not on the server. The next model turn does not yet know whether the owner saved or cancelled the local reminder, and iPhone keeps its native reminder UI and ignores `reminder_cards`.

| State | Desktop |
| --- | --- |
| Pending with suggested time | ![Reminder card pending](../design/2026-12-31-reminder-card/chat-reminder.png) |
| Scheduled after saving | ![Reminder card scheduled](../design/2026-12-31-reminder-card/chat-reminder-saved.png) |

Checks run for this pass:

- New live-service browser end-to-end test in `tests/web/chat-tools-integration.test.cjs` with the real disposable service and synthetic provider: the Agent calls `tormie_reminder_propose` for a synthetic note; the card shows the note preview and version; the owner changes the time and saves; the card becomes scheduled; reload keeps it scheduled; Change + Escape keeps the saved reminder; Change + Ctrl+Enter saves a new time that survives reload; Cancel reminder returns to the pending editor with the cancelled message; Dismiss persists across reload. Passed.
- `node --test tests/server/tool-discovery-query.test.mjs` — 12 passed, including the new Reminder promotion/scope test.
- `node --check` on the modified server and Web modules and JSON validation of `apps/web/desktop-assets.json` — passed.

Still open: iPhone does not render or act on `reminder_cards`; saved/cancelled client state is not included in the next-turn card envelope; a real-model run and full simulator build were not part of this pass.


## Sixteenth pass — iPhone Memory card

iPhone chat previously decoded contact and schedule cards but ignored `memory_cards`, so a remember request showed the Agent's text without the review card. `ServiceMessage` now carries `memoryCards` with the pending, saved and minimal dismissed shapes, and iPhone renders `ChatMemoryCard` in both the settled conversation bubble and the live assistant surface.

The card matches Web semantics: a pending Memory opens in edit mode with the value, **Now / Over time** choice, an optional future end date for a Now item, **Dismiss** and **Save**; a saved card shows the wording and section (plus end date), **Undo** when a previous wording exists, and **Edit**; cancelling a saved edit leaves the stored Memory unchanged. Actions call `/personal-memory/cards/{save,dismiss,undo}` with an idempotency key reset whenever the draft changes, verify the returned card id and state against the current owner epoch, and show the existing localized version-change message on 409. The view reuses shared interface strings and adds no translation catalog entries. The iPhone does not send the reminder-card header, so its behavior for `reminder_cards`, `collection_cards` and `place_cards` is unchanged (still ignored).

Checks run for this pass:

- `tests/fixtures/chat-memory-cards.json` decodes through `ServiceMessage` in `Tests/ChatTimelineTests.swift`; the compiled test binary prints **30 chat timeline checks, 0 failures**, including the pending profile/end date, saved previous wording/target revision and dismissed shape.
- `xcrun --sdk iphonesimulator swiftc -parse LibraryViews.swift LiveWorkspace.swift ServiceClient.swift` — passed.
- `bash apps/ios/check-system-types.sh` was attempted twice (300 s and 600 s limits) and did not complete on this loaded machine; only pre-existing warnings were printed before timeout, no errors were reported. Full app typecheck, simulator rendering, VoiceOver/Dynamic Type and a real service run remain open.


## Seventeenth pass — iPhone Place card

iPhone chat now decodes `place_cards` and renders `ChatPlaceCard` in both the settled conversation bubble and the live assistant surface. The card shows the query (or localized place count), each saved place with its category and geographic detail, and a localized linked-note count. Tapping a place row expands up to three note references with their captured dates; rows start collapsed, matching Web. The card is read-only with no map or write action, renders nothing when the places array is empty, and reuses existing Places interface strings without adding translation keys.

Checks run for this pass:

- `tests/fixtures/chat-place-cards.json` decodes through `ServiceMessage` in `Tests/ChatTimelineTests.swift`; the compiled test binary prints **32 chat timeline checks, 0 failures**, including the query, place category/detail, note count and note references.
- `xcrun --sdk iphonesimulator swiftc -parse LibraryViews.swift LiveWorkspace.swift ServiceClient.swift` — passed.
- Full app typecheck, simulator rendering and a real service run were not completed for this pass; see the previous pass for the two timed-out `check-system-types.sh` attempts.


## Eighteenth pass — Memory card state enters the next turn

The next-turn card envelope already carried contacts, collections and schedules, but Memory cards were absent. `PersonalMemoryCards.recent` now projects recent cards for a conversation with the same refresh rules as message reads, and the envelope includes up to three Memory cards (deduplicated by Memory item id). Each entry carries `kind:'memory'`, state, target id/revision, value (bounded to 500 characters), section, optional scope/until and `has_previous`; a dismissed or forgotten item collapses to `{kind:'memory', card_id, state:'dismissed'}`. This group is independent of collection access, stays inside the same roughly 3,200-byte envelope budget and is omitted when the capability manifest has mode none.

Checks run for this pass:

- The Memory card browser E2E now asserts the next turn's synthetic provider request includes the owner-data envelope with a saved Memory card whose value, section, target revision and state match the final restored wording after Undo. It passes.
- Contact and collection card browser E2E regressions pass after restoring the concurrently overwritten `ContactCards` methods needed by existing callers (`recent`, `refresh`, saved-card re-edit and Undo).
- `node --check` on the changed server modules passes.

Still open: reminder-card state stays device-local and out of the envelope; iPhone renders Memory and Place cards in source only (simulator verification and a complete app typecheck remain open); real-model scoring and full repository checks were not run.


## Nineteenth pass — iPhone collection cards

iPhone chat now decodes `collection_cards` and renders `ChatCollectionCard` in both the settled conversation bubble and the live assistant surface. The summary shows category, occurred date and title. Film cards expose direct **Want to watch / Watching / Watched** buttons and five star buttons that save immediately; tapping the current rating clears it. Other categories show their status, impression or summary, and typed schema extras.

**Edit entry** opens inline fields for the title, film/book status, rating, impression and artwork, plus every other saved schema field: text, number, date, boolean and JSON, with required and format validation matching Web. Saves and quick controls call the existing `/library/collections/cards/{save,undo,dismiss,refresh}` routes with an idempotency key and owner-epoch check; a 409 shows the localized version-change message and a **Refresh** button that reloads the latest entry before retrying. **Undo** restores the previous profile when present, **Dismiss** collapses the card to the minimal receipt, and **Open note** opens the exact stored source version. A background card update refreshes a saved summary without clobbering an open editor or conflict state. The view reuses existing interface strings and adds no translation catalog entries.

Checks run for this pass:

- `tests/fixtures/chat-collection-cards.json` decodes through `ServiceMessage` in `Tests/ChatTimelineTests.swift`; the compiled test binary prints **35 chat timeline checks, 0 failures**, including the saved card profile, typed numeric field, schema, target revision, source pointer and minimal dismissed receipt.
- `xcrun --sdk iphonesimulator swiftc -parse LibraryViews.swift LiveWorkspace.swift ServiceClient.swift` — passed.
- The full `apps/ios/check-system-types.sh` passed earlier for the Memory and Place cards, but timed out at 300 s and 900 s after adding this large view while the host load average was 225–243; no error was printed before timeout. Simulator rendering and a completed re-run remain open.


## Twentieth pass — iPhone Reminder cards

iPhone chat now decodes `reminder_cards` and sends `X-Tormie-Reminder-Cards: 1` on chat messages, making the hosted reminder proposal available on the same device-local boundary as Web/Mac. `ChatReminderCard` reuses the existing iPhone reminder scheduler (`RecordReminders`) rather than a new store: it shows the note preview and version, a native date/time picker prefilled with the Agent's suggested future time or one hour ahead, **Dismiss** and **Save reminder**. Saving runs the existing scheduling flow, which requests notification permission when needed and keeps the notification copy generic. A scheduled card shows the local time with **Cancel reminder** and **Change time**; changing time reuses the editor and Cancel returns to the scheduled view, while removing returns to the editor with the previous time retained when still future. Dismiss stores only a per-account card-id flag in UserDefaults and collapses the card into a Not saved receipt; **View record** opens the exact source version. Errors reuse the existing localized reminder messages.

Checks run for this pass:

- `tests/fixtures/chat-reminder-cards.json` decodes through `ServiceMessage` in `Tests/ChatTimelineTests.swift`; the compiled test binary prints **37 chat timeline checks, 0 failures**, covering the exact source version, preview and suggested time.
- `xcrun --sdk iphonesimulator swiftc -parse LibraryViews.swift LiveWorkspace.swift ServiceClient.swift` — passed.
- A complete `check-system-types.sh` run after the large Collection/Reminder views remains open: attempts timed out at 300–900 s under host load 225–243, again at 300 s with load 45, and once more at 300 s after load dropped to 12 (warnings only, no errors reported before timeout). The Memory/Place pass had typechecked successfully before those changes. Both new views (`ChatCollectionCard` and `ChatReminderCard`, 707 lines extracted verbatim from `LibraryViews.swift`) typechecked cleanly in **1.3 s** against stub models with the iOS 26 simulator SDK, so the project-wide timeout is not caused by these view bodies; a full-project run still needs a quieter machine.

Still open: simulator/device verification of the reminder permission prompt, scheduling, cancellation and delivery; a completed full Swift typecheck after the latest views; real-model scoring and full repository checks were not run.


## Twenty-first pass — Place card notes open the exact version

Place cards previously listed note titles and dates as plain text, leaving the reader at a dead end after answering where notes happened. The server place-card projection now enriches each of the up-to-three note references with its current version and a bounded 160-character excerpt, using derived transcript text with its coordinate when a note has no original text. Web/Mac renders each note as a keyboard-focusable 36/44px button; clicking opens the exact cited version through the existing source reader. iPhone `ChatPlaceCard` note rows become tappable buttons when a version is present and call the same source opener. Notes without a version remain plain text for older cards, and no translation keys were added.

Checks run for this pass:

- The live Places-card browser E2E creates two Kyoto notes; after expanding the card it asserts two `.place-note` buttons with the expected version attribute, and the existing unlocated-note hiding and reload assertions still pass.
- A new browser test in `tests/web/account-conversation.test.cjs` renders a synthetic place card, expands it, clicks the first note and verifies the source opener received the exact `record_id`, `version` and `quote`. It passes (1.4 s).
- `tests/fixtures/chat-place-cards.json` now carries note versions and excerpts; the compiled iOS decoder test prints **38 chat timeline checks, 0 failures**, and `swiftc -parse` passes on the changed Swift files.


## Twenty-second pass — iPhone saved contact edit and undo

Saved contact cards on iPhone previously ended at the saved profile, and the editor exposed a Dismiss action that the server rejects for saved cards. A saved card now shows **Edit details**, opening the existing `PersonEditor` against the saved profile; saving uses the existing card save route and replaces the receipt. When a save replaces an earlier profile, **Undo** appears and calls `/library/contacts/undo`, checks the owner epoch, updates the profile and Memory, and reports version conflicts with the existing localized message. `PersonEditor` hides Dismiss unless the card is pending. No server change was needed on this branch; Web/Mac behavior is unchanged.

Checks: `tests/fixtures/chat-contact-cards.json` decodes through `ServiceMessage`; the compiled decoder test prints **40 chat timeline checks, 0 failures**, including the saved target revision and previous wording retained for Undo. The `ChatPersonCard` and `PersonEditor` views (extracted verbatim, 259 lines) typechecked cleanly in isolation against stub models with the iOS 26 simulator SDK in **1.9 s**. Web contact E2E and server contact tests passed earlier. Simulator UI verification and a completed full app typecheck remain open.


## Twenty-third pass — local reminder card states reach the next turn

Reminder cards stay device-local, so the model previously could not tell whether the owner had saved, ignored or left a reminder pending. On Web/Mac the send path now collects up to eight recent reminder cards from loaded messages and includes bounded `reminder_card_states` (`card_id`, `pending|saved|dismissed`, optional ISO `at`) in the message body. The outbox whitelist and server validate the shape; the server keeps only entries whose card belongs to the same owner and conversation, and records them as `kind:'reminder'` with the exact source pointer and time in the next-turn owner-data card envelope (at most three under the existing budget). Invalid, foreign or duplicate card IDs are dropped; no server reminder is created.

Checks: the reminder browser E2E now sends a follow-up after saving a reminder and asserts that the synthetic provider request's card envelope contains `kind:'reminder'`, `state:'saved'`, source version and the exact saved time; after cancelling and dismissing it sends another follow-up and asserts `state:'dismissed'` with the same source version. It passes in the main workspace (about 3 s) and PR worktree. `node --check` passes on the changed server and Web modules.


## Twenty-fourth pass — iPhone sends local reminder states too

The native iPhone client now builds the same bounded `reminder_card_states` field when creating a chat message: it scans up to eight recent assistant reminder cards, checks the shared `RecordReminders` local store for an active scheduled reminder, falls back to the per-account UserDefaults dismissed flag, and otherwise reports `pending`. `ServiceClient.messageBody` includes the field only for AI-requesting messages, and `WorkspaceStore` passes it when freezing the queued message body so retries keep the snapshot. This lets iPhone users' local reminder decisions reach the next model turn on the same owner-data envelope as Web/Mac without creating any server reminder.

Checks: `ServiceClient` compiles with `ChatTimelineTests` (**42 checks, 0 failures**), including that AI-requesting message bodies serialize `reminder_card_states` while non-AI messages omit the field; `swiftc -parse` passes on `WorkspaceStore.swift` and `ServiceClient.swift`. Simulator delivery and a full app typecheck remain open.


## Twenty-fifth pass — Place cards keep open rows across refresh

`renderPlaceCard` previously rebuilt its rows on every projection update, so a background message refresh collapsed any expanded place and lost the reader's position. The card now keeps its current data, records open place IDs before redrawing, restores matching `open` rows, exposes `updateCard`, and `account-conversation` reuses mounted place cards across message refreshes like the other card types. No server data or network behavior changed.

Checks: the browser place test now expands a place, opens a note, then mutates an existing message and pushes a synthetic assistant message to force a row rebuild before `chat.refresh()`; it asserts the expanded `details.place-row[open]` and both note buttons remain. It passes in the main workspace and PR worktree (about 1 s).


## Twenty-sixth pass — Answer views keep local state across row rebuilds

Interactive answer views previously reset local Choice filters, Range values and Checklist ticks whenever their message row rebuilt for an unrelated signature change. The conversation now stores the answer-view payload, citation-source signature and answered flag on the mounted panel and reuses it when all three match; otherwise it renders as before. This keeps presentation-only local state stable without persisting any values or widening writes.

Checks: the json-render browser test now sets a topic filter and range after Reset, forces a row rebuild by changing message text and calling `chat.refresh()`, and asserts one cited note and `6 evenings` remain. It passes (about 1 s).


## Twenty-seventh pass — Shared action-card contract

The six editable chat cards still duplicated their persistence, receipt, keyboard, status and refresh glue, and adding a card meant editing six separate branches in the conversation renderer. This pass extracts the shared contract without changing card payloads or visuals:

- `server/card-contract.mjs` now owns the standard card table shape, attach/read/recent/read-row/update/delete helpers and the idempotent `<scope>:<action>` receipt wrapper. Contact, collection, Memory, Place and Reminder repositories use it; existing receipt scope strings and table/index names are unchanged.
- `apps/web/card-contract.mjs` owns the card root element, UUID guard, card copy/compare helpers, Escape and Cmd/Ctrl+Enter convention, form-submit forwarding, status line markup/update, conflict text and the queued revision updater. Contact, schedule, collection, Memory, Place and Reminder renderers use it while preserving each card's existing conditions (pending-contact Escape never dismisses, Memory queues while editing, schedule keeps its monotonic version guard).
- `apps/web/chat-card-mount.mjs` declares all six card kinds in one registry (selector, reuse mode, render, update/patch wiring), and `account-conversation.mjs` mounts, reuses and updates cards through that one path instead of six hard-coded branches. New card kinds register there; `apps/web/desktop-assets.json` lists the two new browser modules.
- The shared module layout and extension steps are recorded in the [generative UI spec](superpowers/specs/2026-12-21-generative-ui.md#action-card-contract-update--1-january-2027). iPhone cards remain native SwiftUI views calling the shared `ServiceClient` review boundary; they were not rebuilt in this pass.

Checks run for this pass:

- `tests/server/card-contract.test.mjs` — 2 passed (owner/message scoping, recent ordering, update/delete, identifier guard, `<scope>:<action>` receipt).
- `tests/web/card-contract.test.cjs` — 2 passed in Chromium (keyboard/IME/busy behavior, status markup, queued updater, registry mount/update/reuse, invalid id and unknown kind).
- Existing server card tests (`conversation-card-policy`, `personal-memory`, `contact-notes`, `agent-collections`) — 52 passed after the server refactor.
- Existing browser card and answer-view tests (`chat-tools-integration` and the targeted `account-conversation` set) — 15 passed after the Web refactor.

Still open at this pass: iPhone cards did not yet share a SwiftUI chrome helper (resolved in the thirty-second pass); simulator/device verification remains unavailable (see next pass).


## Twenty-eighth pass — Full iOS type check completes; simulator runtime is absent

With host load near 4, `bash apps/ios/check-system-types.sh` completed in 4m28.853s and printed `System app layer, widgets/Live Activity and Share extension types passed.` The full simulator app build `bash apps/ios/build.sh` also completed in 2m32.097s and produced `apps/ios/build/Tormie.app` (arm64 Mach-O, 92,819,568 bytes). These retire the earlier full-project typecheck and build gaps for the merged iPhone cards (warnings only, including existing deprecation and duplicate-localized-literal warnings).

Simulator rendering remains unverified for an environment reason: `xcrun simctl list runtimes` lists no runtimes and `xcrun simctl runtime list` reports `Total Disk Images: 0 (0.0G)`, although the `iphonesimulator26.4` SDK is installed and `xcrun simctl list devicetypes` lists device types. No simulator device can boot until an iOS runtime is installed, so card layout, VoiceOver, Dynamic Type, reminder permission and notification delivery on iPhone are still open.


## Evidence inventory correction

The screenshots under `design/2026-12-31-*` contain 21 PNG files: 8 are four before/after pairs (reading page and interactive answer, desktop and phone) and the remaining 13 show only after states (schedule, collection, place and reminder cards, desktop/phone). The card passes' "before" states are described in text, not pictured. Earlier summaries that called all 21 images "before/after" were imprecise.


## Twenty-ninth pass — Independent blind reading review

The 31 December reading pass had no independent reader rating. To get one without treating layout metrics as proof, the same saved-note request was rendered twice through the real conversation fixture at 720px and 390px widths: the composed AnswerView reply and a prose-only reply carrying the same content. Two fresh reviewer agents (not the building agents, no repository context, rubric of overall score plus clarity, scanability, trust, visual comfort and effort) saw only the four images under swapped A/B labels. This is an internal independent review of two synthetic replies, not end-user research.

| Reply | Reviewer 1 overall | Reviewer 2 overall | Mean |
| --- | --- | --- | --- |
| Composed answer view | 76 | 69 | 72.5 |
| Prose-only reply | 68 | 78 | 73 |

The reviewers split on preference (one chose the composed view, one chose prose). Neither the composed view nor prose reached the 80+ target; the card view did not yet clearly beat prose. Images: [card desktop](../design/2027-01-01-blind-review/card-desktop.png), [card phone](../design/2027-01-01-blind-review/card-phone.png), [prose desktop](../design/2027-01-01-blind-review/prose-desktop.png), [prose phone](../design/2027-01-01-blind-review/prose-phone.png).

What reviewers credited in the composed view: the assistant's opening sentence is separated from the page, the two notes sit truly side by side on desktop, the estimate is prominent with its 45-minute slider, and "2 sources" is visible. What they flagged:

- **Duplication:** the two notes appear once in the comparison and again in "Interview notes", making the phone view long (1607px versus 805px for prose).
- **Unlabelled themes:** "Home / Cinema / On the train" read as loose lines without a group label.
- **Collapsed "Original context":** a closed disclosure directly above "Interview notes" is easy to misread as hidden content leaking, and "A minor note" carries too little context.
- **Source labels:** reviewers missed explicit Draft/Rehearsal labels on the passage cards and rated trust inconsistently (58 vs 70 for prose/card from one reviewer; 82 vs 64 for prose/card from the other).

These are concrete next-pass targets for answer-view composition guidance and layout review (duplicate passage detection, labelled groups, clearer collapsed-summary wording). Real-model repair behaviour and larger reader samples remain open.


## Thirtieth pass — Visible source labels, no duplicate notes, and higher blind rating

The blind review's four findings were addressed across the catalog, Web/Mac renderer, iPhone renderer and shared reading fixture:

- `Passage` accepts an optional short `label`, shown above the date and quote on Web/Mac and iPhone. `PassageList` and `Timeline` keep every group's label visible above its notes instead of flattening groups into an unlabelled stack; Web also deduplicates repeated refs within a group.
- `ui_present` layout review warns when a cited passage appears in more than one quote component (`s1: shown in 2 places. Show a cited passage once...`); Chart counts stay exempt because they summarize records rather than repeat quotes. Model guidance asks for labelled short lists/themes, one place per cited passage, and a closed Disclosure whose label predicts its content.
- The shared reading fixture was recomposed: the intro says "Two notes", Draft and Rehearsal Passages sit in a two-column comparison, the three themes sit under a level-3 `Themes` heading, the estimate section stays open with its slider and result, and `Original context` is the last block containing real explanation text. The duplicate PassageList/Choice pair was removed from this fixture; `tests/fixtures/answer-view.json` continues to cover Choice filtering and PassageList group labels.
- iPhone `AnswerView` mirrors the passage/group labels and deduplicates refs within a group; `ChatTimelineTests` checks that a Passage label survives decoding (**44 checks, 0 failures**).

Second blind review (same rubric and swapped A/B labels, two fresh reviewer agents who saw only the four images; synthetic fixture at 720px and 390px):

| Reply | Reviewer 3 overall | Reviewer 4 overall | Mean |
| --- | --- | --- | --- |
| Composed answer view | 84 | 84 | 84 |
| Prose-only reply | 70 | 76 | 73 |

Both reviewers preferred the composed view and both composed scores reached the 80+ target, up from 72.5 mean in the previous round (72.5 vs 73, split preference). Credited: separated opening sentence, labelled source cards, prominent "8 evenings" estimate panel with slider, clean phone stacking. Remaining friction: small low-contrast labels, the estimate caveat hidden in collapsed "Original context", the three-item Themes list taking vertical space, and the generic "2 sources" footer. This is a two-reviewer internal comparison of a synthetic fixture, not end-user research.

Evidence: [card desktop](../design/2027-01-01-reading-v2/card-desktop.png), [card phone](../design/2027-01-01-reading-v2/card-phone.png), [prose desktop](../design/2027-01-01-reading-v2/prose-desktop.png), [prose phone](../design/2027-01-01-reading-v2/prose-phone.png).

Checks run for this pass:

- `node --test tests/server/answer-view.test.mjs` — 13 passed (including duplicate-reference warning and reading fixture labels).
- Answer-view browser tests in `tests/web/account-conversation.test.cjs` (reading page, json-render group labels/filter, checklist, metric/table) — 4 passed.
- `apps/ios` `ChatTimelineTests` — 44 checks, 0 failures.
- `bash apps/ios/check-system-types.sh` — completed in 4m33.310s, `System app layer, widgets/Live Activity and Share extension types passed.`
- `bash apps/ios/build.sh` — completed in 2m29.343s and rebuilt `apps/ios/build/Tormie.app`.
- `npm run check` — passed.


## Thirty-first pass — Label contrast, inline caveat and final blind review

Small polish after the thirtieth pass, driven by the remaining reviewer friction:

- Passage and group labels use 13px green text instead of 12px muted/uppercase, and date/caption text uses weight 500 for stronger legibility.
- The reading fixture now renders the three themes as one labelled Text line (the three-column stacking rule remains covered by `tests/fixtures/answer-view.json` and the json-render browser test). The open estimate basis states "Only notes with a saved capture date count" inline, and the closed disclosure is renamed **Estimate assumptions** with the extra explanation moved inside.
- No production Swift source changed in this pass; the shared fixtures still decode in `ChatTimelineTests` (44 checks, 0 failures).

Fair blind re-review: a first rendering accidentally repeated the card's "Adjust the slider" sentence in the prose comparator; it was corrected, and two fresh reviewer agents who saw only the final four images rated the pair under swapped A/B labels:

| Reply | Reviewer 7 overall | Reviewer 8 overall | Mean |
| --- | --- | --- | --- |
| Composed answer view | 89 | 87 | 88 |
| Prose-only reply | 62 | 83 | 72.5 |

Both reviewers preferred the composed view and both composed scores reached the 80+ target. Remaining friction: "Estimate assumptions" is still collapsed by default, the small Reset/source footer text is low contrast, and the phone view remains longer than prose. This is a two-reviewer internal comparison of a synthetic fixture, not end-user research.

Evidence: [card desktop](../design/2027-01-01-reading-v3/card-desktop.png), [card phone](../design/2027-01-01-reading-v3/card-phone.png), [prose desktop](../design/2027-01-01-reading-v3/prose-desktop.png), [prose phone](../design/2027-01-01-reading-v3/prose-phone.png).


Checks run for this pass: `tests/server/answer-view.test.mjs` 13 passed; answer-view browser tests 4 passed; `ChatTimelineTests` 44 checks, 0 failures; `npm run check` passed.


## Thirty-second pass — Shared SwiftUI chrome for iPhone cards

The Web and server cards shared one action contract after the twenty-seventh pass, but the five native iPhone card views still repeated their paper surface, busy/tint state and 409 message mapping. `apps/ios/LibraryViews.swift` now defines one private `ChatCardChrome` view modifier (disabled state, `liveGreen` tint, 14px padding, 6% paper surface, optional accessibility identifier) and `chatCardFailure(_:_:)` for the shared version-conflict message. `ChatPersonCard`, `ChatMemoryCard`, `ChatReminderCard` (scheduled and editor states), `ChatCollectionCard` and `ChatPlaceCard` use them; labels, controls and accessibility identifiers are unchanged.

Checks run for this pass:

- `xcrun --sdk iphonesimulator swiftc -parse apps/ios/LibraryViews.swift` — passed.
- `bash apps/ios/check-system-types.sh` — completed in 4m21.185s, `System app layer, widgets/Live Activity and Share extension types passed.`

- `bash apps/ios/build.sh` — completed in 2m24.672s and rebuilt `apps/ios/build/Tormie.app`.


## Thirty-third pass — iPhone AnswerView accepts every catalog component

Review found that `AnswerView.allowed` still listed only the older components, so an iPhone answer view containing `Checklist`, `Metric` or `Table` would be rejected at the gate even though SwiftUI renderers and shared fixtures existed. Added all three names to the supported list. A new parity test compares the iOS gate list and the Web `answer-view.mjs` switch cases against `ui_catalog` component keys, so adding a server component without updating both clients fails the test.

Checks run for this pass:

- `node --test tests/server/answer-view.test.mjs` — 15 passed (new iPhone/Web catalog parity test).
- `xcrun --sdk iphonesimulator swiftc -parse apps/ios/AnswerView.swift` — passed.
- `bash apps/ios/check-system-types.sh` — completed in 4m22.489s, `System app layer, widgets/Live Activity and Share extension types passed.`
- `bash apps/ios/build.sh` — completed in 2m29.155s and rebuilt `apps/ios/build/Tormie.app`.
- `npm run check` — passed.
