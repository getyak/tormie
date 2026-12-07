# Windows product Evals

Source baseline is Tormie main at `f78441bfacfa03aa1679c98ac79fbf2dac596499`. Start through the Windows candidate's normal user entry points. Shared HTTP and cross-client tests provide contract evidence. Record fresh Windows evidence for each Windows behavior.

The **fixture** lane uses an installed or release-equivalent Windows build, an isolated real Tormie service and synthetic accounts and assets. Faults belong at a controllable boundary that still exercises the normal app code. Deterministic providers are allowed in this lane. The **account** lane verifies the configured service and the dedicated test identity, with synthetic creations and identity-only verification wherever possible. The **live provider** lane verifies one deliberately approved synthetic flow against the actual configured provider. Store redacted outcomes and hashes only. Record each lane's result independently. W-S021 and W-S022 in the [system matrix](system-evals.md) govern every account and live-provider variant here. The designated QA identity can contain private copied material. Before any write, verify automatic capture feedback, ASR and Spaces organization are inactive or explicitly excluded. Scope ordinary context-bearing Chat and any note research to a synthetic-only workspace. In a mixed-content QA workspace, use only verified bounded message-only mode for a live text check. Keep unavailable production variants blocked and continue the disposable run. An absent service capability or unavailable provider has a conditional or blocked outcome in that lane. Verify the UI behavior when availability is absent.

For comparisons, seed disposable account A and account B in the same realm, plus an account in a second disposable realm. Keep a version and SHA-256 ledger for expected original bytes. Seed 0, 1, 50, 120, 2,000 and 5,025 Notes where the case requests that size. Include Simplified Chinese, English, mixed Markdown and emoji, duplicate timestamps, nested tags, multiline originals, a preserved audio caption, image/file/audio/video hashes and record captures near a timezone boundary. Include an excluded source and a B-only canary for privacy assertions. Build provider counters, transport fault points and fixed clocks into the test environment. Each retried mutation is checked against canonical readback.

## Session and workspace authority

### W-P001 — Sign in and restore the verified workspace

**Priority** P0 · **Lanes** fixture and account.

- **Given** a clean install, a known service origin and a designated QA identity with matching UUID and email.
- **When** an invalid password fails, the correct sign-in succeeds, and the installed app is restarted. Repeat with a temporary outage after a verified session, then a confirmed expiry or revocation.
- **Then** the email can be corrected and the capture screen opens after verification. The app restores the same verified realm and owner across restart, can render that owner's eligible offline cache, and presents a recoverable network state during a transient failure. Confirmed invalidation retires the session and requests sign-in.
- **Evidence** account/origin aliases and session-state transitions, a redacted first-launch/relaunch capture and evidence that the app reached the same verified UUID. Keep account-lane views clear of existing private note bodies.

### W-P002 — Fence account and origin changes

**Priority** P0 · **Lane** fixture.

- **Given** a persisted A draft and outbox item, and held A responses for a Notes page, image, Chat and one write.
- **When** the user signs out, signs in as B, releases the responses, then signs in as A again. Repeat the switch across service origins and across two activations of A.
- **Then** retired responses cannot populate any replacement window, editor, thumbnail cache, Run list or sync cursor. A's obligations are available only to A in their original realm, and B sees zero A payload or credentials. The later A activation acquires fresh authority.
- **Evidence** deliberately released request sequence, redacted storage/key scope readback and zero cross-account display or writes.

### W-P003 — Browser sign-in and identity linking

**Priority** P1 · **Lanes** fixture and live provider when configured.

- **Given** supported browser sign-in or explicit provider linking and the service's allowlisted native return mechanism.
- **When** a person completes, cancels or abandons a flow, replays a used return, tries a wrong flow, or attempts to link a distinct verified email.
- **Then** the system browser and installed activation path restore the intended window and exact account once. Cancellation, wrong/expired flow and email mismatch fail with a reachable recovery path. A short-lived one-use exchange preserves existing account boundaries. Provider-disabled sign-in retains the configured alternatives. Windows redemption requires proof of the initiating client or an equivalent protected return binding. A valid callback delivered to an unrelated process must not establish a session.
- **Evidence** sanitized activation and one-use exchange statuses and actual browser/app handoff. The baseline OAuth broker admits the existing `tormie://auth-callback` return. Any additional route or scheme needs a compatible service change and its own acceptance. Capture allow/deny results for the same Windows flow with and without the initiating-client proof.

### W-P004 — Device listing, revocation and sign-out

**Priority** P1 · **Lanes** fixture and account, using test-owned sessions only.

- **Given** two interactive QA sessions and the Windows settings screen.
- **When** the user opens Devices, revokes the peer, lets the peer perform an authenticated action, and signs out of Windows.
- **Then** the current and peer sessions are distinguishable, the list reflects actual service activity, and the revoked peer and signed-out app cannot read protected data. Device labels describe the actual client, including a recognized Windows desktop label if shipped.
- **Evidence** sanitized Devices state and status transitions from both sessions. Check the server's client-hint mapping before claiming a native Windows label.

## Notes, originals and recovery

### W-P005 — Start, save and reopen an exact text Note

**Priority** P0 · **Lanes** fixture and account with a fresh synthetic Note.

- **Given** a signed-in workspace with the compact Notes writer, an empty draft, and a multiline mixed-language fixture with Markdown, duplicate blank lines and emoji.
- **When** the user opens New Note from a supported Windows entry, types the fixture, saves once, returns to the timeline and opens the original.
- **Then** one named editor receives focus, shows honest device/server save state, and leaves the feed usable. The reopened text matches the exact original bytes, with its actual capture time and source metadata. Save creates no Chat message or provider request unless the person explicitly opted into supported feedback.
- **Evidence** editor and timeline capture, original and service hashes, original ID and zero unexpected message/AI receipts.

### W-P006 — Draft and quick capture survive window changes

**Priority** P0 · **Lane** fixture.

- **Given** a Notes draft, a separate Chat draft, a resizable wide window and a Windows quick-capture entry where implemented.
- **When** the user opens/collapses the quick writer, restores the main workspace, switches surfaces or windows, resizes narrow/wide, invokes two capture entries in quick succession and restarts during editing.
- **Then** a hydrated draft keeps exact text and staged assets. Independent contexts keep independent drafts. Capture uses the intended writer and lifecycle, preserves selection where appropriate and returns to the previous workspace frame and focus when the invoking window is still available.
- **Evidence** redacted user-action recording, exact draft hashes before/after, owner/context keys, and observed window/focus state. Run native integration specifics in the Windows matrix too.

### W-P007 — Offline edit, share, relaunch and reconcile the same Note

**Priority** P0 · **Lane** fixture · **Prior Eval** 1.

- **Given** a previously verified session and an actual interrupted transport.
- **When** the user saves V1 offline, explicitly edits it to V2, opens and shares V2, force-closes the app, relaunches offline and reconnects.
- **Then** V2 remains readable with local pending state across relaunch. Reconnection commits one record ID and both immutable versions in order, with the actual preserved capture time. Both sync and retry paths retain each mutation's distinct key and exact bytes.
- **Evidence** local reopen and offline share artifact, queued creation/edit identifiers and independent V1/V2 API reads. Include a lost committed PATCH acknowledgment replay.

### W-P008 — Edit conflicts preserve both authors' work

**Priority** P0 · **Lane** fixture.

- **Given** Windows and a peer opened the same version. Windows also staged a new local attachment.
- **When** the peer saves first, Windows sends its stale edit, and the user compares the server version, recovers the local draft and deliberately saves a reviewed revision.
- **Then** the conflict stays recoverable without silent overwrite. The resulting revision follows the confirmed base; earlier versions, attachment bytes and both drafts remain inspectable where applicable. Export is reachable if the targeted original was deleted.
- **Evidence** stale expected-version response, recovered local text/asset hashes and exact service snapshots before and after resolution.

### W-P009 — History, related Notes and text-only restoration

**Priority** P1 · **Lane** fixture · **Applies** each advertised route.

- **Given** a Note with more than one version page, edited inline/metadata tags, current attachments and a separately saved transcript.
- **When** the user pages the version list, opens an older exact snapshot, opens a related original and restores an earlier wording through explicit review.
- **Then** the historical selector stays bound to its requested version. Restoration creates a new version using that exact text, keeps current attachments and transcript, updates the correct tags and records lineage. Read-only related lookup creates no message or Run.
- **Evidence** ordered version IDs through every page, old and new text hashes and lineage, attachment/transcript hashes and zero model dispatches.

### W-P010 — Photo originals stay exact through selection, removal and sync

**Priority** P0 · **Lane** fixture · **Prior Eval** 3.

- **Given** two distinguishable images with different orientations and a caption in a Notes draft.
- **When** the user stages both offline, previews them, saves, removes one image in a new version, shares, force-closes, relaunches and reconnects.
- **Then** previews are stable and the retained image is complete. Photo removal is an explicit edit relative to V1. V2 shares and displays only its intended assets, and V1 can still open both owned originals after sync.
- **Evidence** preview and share captures, asset and original-file hashes, record/asset cardinalities and V1/V2 service snapshots.

### W-P011 — Local audio capture and playback survive connectivity loss

**Priority** P0 · **Lanes** fixture and actual Windows audio device · **Prior Eval** 2.

- **Given** a verified account, an actual microphone or declared deterministic capture input and unavailable service transport.
- **When** the user invokes Voice from the real Notes writer, allows microphone access, records a known synthetic phrase, saves, restarts and plays it offline.
- **Then** recording starts once for the explicit request, shows elapsed time and stays controllable. The committed audio plays from local storage across restart, and later uploads once with exactly those bytes. Cancel, denial and device removal preserve other draft text and expose the actual state.
- **Evidence** audio-device class and permission state, duration/playback observation, local/server hashes and zero ghost notes from canceled takes.

### W-P012 — Voice job consent, source selection and review guards

**Priority** P1 · **Lanes** fixture and live provider when configured · **Prior Eval** 2.

- **Given** original-only audio and a new recording with verified, enabled transcription intent, plus a Note with multiple playable originals and typed words.
- **When** approved work reconnects, the user explicitly selects one original or a supported batch, job statuses arrive out of order, and a human changes the text during recognition. Repeat with revoked consent and a transient provider failure.
- **Then** one eligible job processes the selected originals. Recorded audio and authored words remain intact. Derived text and playback remain inspectable, newer job state wins and late conflicting results require review. Historical recovery, original-only recordings or revoked consent have zero new provider dispatches.
- **Evidence** stable job/source keys, received version/status sequence, context-appropriate provider counters and original/derived text and audio hashes. A live check uses only a new synthetic recording.

### W-P013 — Files, video, range playback and degraded formats

**Priority** P1 · **Lane** fixture · **Applies** shared file/video and playback routes supported by the target.

- **Given** synthetic PDF or text, video and audio fixtures, a Unicode filename, a corrupt preview fixture and a read-only export destination.
- **When** the user adds files, reopens and seeks within a media original, downloads owned bytes, triggers preview failure and cancels an export.
- **Then** file names, size, type and hashes survive capture. Supported media seek and continue through byte-range reads. A bounded preview error or platform codec gap leaves filename, recovery and original export available. Failed and canceled saves retain the original.
- **Evidence** source and export hashes, 206/416 or equivalent range readback where exercised, preview/error captures, file picker outcome and zero provider contact from playback.

### W-P014 — Recover success after acknowledgments are lost

**Priority** P0 · **Lane** fixture · **Prior Eval** 5, 12.

- **Given** a Note with two unique originals and explicitly selected brief feedback, plus transport controls that drop the first successful response for asset upload, capture, edit and feedback.
- **When** the user repeats the action, the process restarts between commit and acknowledgment, then resumes or retries. Also deliver three copies of one `note.created` intent with different delivery keys.
- **Then** one Note ID, its intended ordered versions, the exact expected assets, one authorized feedback Run and one model dispatch exist. Duplicate deliveries join the original result; changing a frozen body under the same key receives a conflict.
- **Evidence** deduplicated server counts, operation/key hash correspondence, canonical Note/asset/Run receipts and fault trace proving loss occurred after commit.

### W-P015 — Local database and file failures never claim a save

**Priority** P0 · **Lane** fixture.

- **Given** an editor with unique content, controlled local write failures and a point between original-file staging and durable journal commit.
- **When** storage becomes full or unavailable, the process terminates at each commit boundary, and the user reopens and recovers the active draft.
- **Then** eligible bytes either have a durable checkpoint or receive a clear failure while the recoverable source remains reachable. A pending row may appear only after its local evidence exists. Stale cleanup protects live drafts and queued data and consumes abandoned files only within the test profile.
- **Evidence** injected failure location, post-restart journal/file invariants, exact recovered hashes and observed save-state copy.

### W-P016 — Ten cross-client captures converge without manual refresh

**Priority** P0 · **Lanes** fixture and eligible account with available peer clients under W-S021 · **Prior Eval** 4.

- **Given** Windows and at least one independent client already open under the same verified synthetic account. For prior Eval reproduction, keep Mac and Web open and use an iOS origin when available.
- **When** the source captures ten mixed text/photos/audio/files, reconnects and keeps readers open. Repeat in the opposite direction with Windows as the writer.
- **Then** the Windows reader and available peers converge on the same IDs, versions, metadata, capture times, tags and file bytes while preserving editor focus and current reading anchor.
- **Evidence** ten-row ledger, canonical hashes, automatic visibility times, and actual source/reader builds. Mark any missing prior platform leg separately.

### W-P017 — Sync checkpoints advance only after app state commits

**Priority** P0 · **Lane** fixture.

- **Given** several pending sync pages containing both live data and stale delete/upsert or voice state events, with a local apply fail point.
- **When** the process terminates during page persistence, reconnects, receives replayed pages out of order and confirms a newer mutation during sync.
- **Then** the persisted cursor never outruns applied local data. Server-owned per-item sequence is authoritative. The newest valid delete/restore and voice state win, while other entries in the same page continue normally.
- **Evidence** cursor before/after each fault, canonical per-record sequence, duplicate-free UI readback and convergence after restart.

### W-P018 — Trash and Undo respect the exact deletion cycle

**Priority** P0 · **Lane** fixture with a controlled service clock.

- **Given** a versioned Note with assets, another surviving reference to a shared asset and a connected peer.
- **When** the user deletes, uses the configured Undo window, deletes again, opens Trash, restores and replays a stale request. Advance the fixture clock across the retention deadline and repeat with an active source Run.
- **Then** each action observes the current deletion cycle. Active Note/source readers reflect deletion, Trash displays recoverable items and restore preserves ID, captured time, exact files and versions. Expired or stale receipts have a specific outcome. Independent surviving original references remain available. Active Run guards remain visible.
- **Evidence** deletion timestamps, stable request receipts, sync readback from both clients, exact before/after asset hashes and expiry/conflict outcomes.

### W-P019 — Optional brief feedback follows original commit

**Priority** P1 · **Lanes** fixture and live provider when configured.

- **Given** the capture preference can be off or explicitly enabled, plus an approved synthetic Note and a locked-down peer.
- **When** the user saves with feedback off and on, the provider fails or responds late, then a fixture import saves equivalent text.
- **Then** the original is available before any feedback starts. A brief visible distinction between saved original and AI outcome survives delay or failure. Imports, passive reads and copied historical records cause zero feedback dispatch. Preference changes bind at the intended admission point.
- **Evidence** original commit and Run admission timestamps, outcome screenshots and 0/1/0 dispatch counts for off/on/import.

## Search, browsing and share

### W-P020 — Search is one Windows keyboard route

**Priority** P1 · **Lane** fixture · **Prior Eval** 9.

- **Given** Notes, Main Chat, Agent/settings surfaces, active pane drafts and an intentionally delayed initial query.
- **When** the person invokes Ctrl+K, types continuously, deletes a character, repeats Ctrl+K, and closes with Escape. Repeat during IME composition and from any supported quick-window entry.
- **Then** one search field receives focus and entry preserves all drafts. Composing text follows the platform IME and Escape returns focus to the surviving opener. The app accepts input while results load.
- **Evidence** focus/accessibility trace, screen recording from the normal Windows command and the exact text retained in both drafts.

### W-P021 — Filters intersect before paging and preserve Note actions

**Priority** P1 · **Lane** fixture · **Prior Eval** 10.

- **Given** mixed original types, nested tags, duplicate timestamps, a query with known text/tag/transcript matches and date endpoints near local midnight.
- **When** the user applies keyword, tag, date and order, pages twice, opens a photo, plays audio, edits a matching Note and clears the filter.
- **Then** each complete ID set and order matches an independently computed oracle, with inclusive start, exclusive end and deterministic ties. Cursor state follows the active scope. Feed actions remain available and Clear restores the previous browsing context.
- **Evidence** expected/actual IDs, sort/capture/tag scope echoes, boundary versions and before/after reading anchor.

### W-P022 — Continuous reading survives refresh, stale pages and failure

**Priority** P1 · **Lane** fixture.

- **Given** 5,025 synthetic Notes, an open unsent draft and an active selection near the next page threshold.
- **When** the reader scrolls, a head refresh and a continuation overlap, a search scope changes during the old request, a continuation fails, and the reader uses its footer Retry.
- **Then** appended pages retain the existing visible Note, selection and draft. Failed pages have explicit retry; late pages stay retired. Clearing search restores the older loaded feed. Compatible unchanged revision reads retain mounted pages and do not repeat completed fetches.
- **Evidence** cursor/request counts, measured anchor delta, ID set with zero holes/duplicates and failure/recovery recording.

### W-P023 — Fuzzy spelling variants return the same authorized matches

**Priority** P1 · **Lane** fixture · **Prior Eval** 16.

- **Given** an oracle across original text, tags and transcripts with intended spelling variants, irrelevant items, excluded Agent content and a B-only canary.
- **When** the user queries lower case, uppercase and full-width forms, changes page size and invokes Notes Ask AI for the same valid scope.
- **Then** each Notes variant and page order returns the same expected complete owner set. AI's resulting evidence is the same search predicate intersected with its grants/exclusions. No cross-account item appears.
- **Evidence** canonical expected IDs, paged Windows and provider-scope reads and explicitly documented exclusions.

### W-P024 — Share Studio works with the network disconnected

**Priority** P1 · **Lane** fixture plus Windows Clipboard/Save Picker · **Prior Eval** 7.

- **Given** an offline-safe saved Note with mixed-language text and selected available photo, and a long selection requiring multiple pages.
- **When** the user copies, exports PNG, uses a supported Windows share target and dismisses the studio with Escape or a backdrop press. Repeat while image preview is pending or broken.
- **Then** clipboard content matches exact selection; decoded pages contain complete selected text with correct mixed-script wrapping and photos. The save/share action states the available destination and any public-link dependency. Unavailable photos show recoverable state, preview and effective export settings match, and dismissal restores focus without triggering the underlying Note.
- **Evidence** clipboard equality, decoded PNG dimensions/page count plus screenshot, selected assets and no outbound requests during the offline local actions.

### W-P025 — Full Note reading stays composed at every width

**Priority** P1 · **Lane** fixture · **Review** against the current Mac account Notes reference.

- **Given** a long Note with mixed writing, an audio Note and portrait/landscape photos.
- **When** the person reads, selects, zooms, opens the complete original and returns to the feed while resizing and changing system appearance.
- **Then** dates and originals retain reading hierarchy, authored paragraphs remain identifiable and text selection is uninterrupted. Portrait layout adapts with width; original image viewing keeps proportions and reachable actions. Selection, keyboard and viewport return match the original reading location.
- **Evidence** paired captures and keyboard trace from compact/wide and light/dark views. Cross-platform quality compares legibility, relevant actions and steps for the same synthetic set.

## Chat, evidence and review

### W-P026 — Main, side chats, Note discussions and Agent drafts stay independent

**Priority** P1 · **Lane** fixture.

- **Given** Main, two side chats, two source-bound discussions, two responders and a held send on one conversation.
- **When** the user edits distinct drafts, follows a direct Agent shortcut, switches responders in Main, opens the side-chat drawer, jumps to latest and returns to all drafts after restart.
- **Then** explicitly chosen conversations, source contexts, draft contents and recipients remain independently correct. Main responder changes preserve its history and draft. A held upload or acknowledgment leaves other composers usable.
- **Evidence** synthetic draft/context ledger, ordered timeline captures and message ownership readback for each send.

### W-P027 — Chat saves first and publishes one ordered final reply

**Priority** P0 · **Lanes** fixture and optional synthetic-only account with a verified context boundary under W-S022.

- **Given** a delayed configured-provider fixture, saved history and a service advertising continuous chat.
- **When** the user sends A, types and sends B while A is replying, loses A's acknowledgment, reconnects while partial text is visible and opens Chat after the final reply commits.
- **Then** A and B are saved independently in admission order. The input is usable during waiting. Active rendering advances without duplicate partial/final rows. A final reply has its correct Run and admitted sources together; one canonical user row and one final assistant row exist for each completed turn.
- **Evidence** message IDs, predecessor/publication order, event/receipt counts and before/after timeline captures. Drive a separate fixture with the feature absent and verify supported admission behavior.

### W-P028 — Message-only mode keeps private context out across recovery

**Priority** P0 · **Lanes** fixture and an optional bounded live text check under W-S022 · **Applies** `message_only_chat`.

- **Given** Main with nearby original refs, attached media, prior turns, a private workspace and visible tool grants.
- **When** the user deliberately selects the eligible plain-text-only send mode, saves during a transport fault, reconnects, cancels and retries an eligible attempt.
- **Then** the current text and standard reply instructions are the only context sent. Attachments, sources, replies, prior turns, workspace context and tools stay outside the provider request. Incompatible composer input receives a clear choice before transmission, and replay/retry keeps the original isolation mode.
- **Evidence** redacted provider envelope shape and canary absence, `/messages/message-only` admission/readback and returned `context_mode` for the original and eligible retry.

### W-P029 — Cancellation, retry and ambiguous completion retain intent

**Priority** P0 · **Lane** fixture.

- **Given** a streamed conversation with an eligible failed Run, another with changed source authority and another with a fixture of an uncertain external effect.
- **When** the user cancels a live reply, retries the eligible failure twice across restart and attempts to retry each guarded Run.
- **Then** canceled attempts cannot publish late output. One successor keeps the triggering message, responder, source manifest and lineage. Invalid source/context and uncertain external outcomes are inspectable and block automatic redispatch. Status distinguishes accepted message, active/failed Run and completed response.
- **Evidence** old/new Run IDs, lineage and trigger IDs, release of delayed provider result after cancellation and exactly one permitted successor.

### W-P030 — Referencing an exact saved version is a draft action

**Priority** P0 · **Lane** fixture · **Prior Eval** 23.

- **Given** a Note with two saved versions and separate original text and transcript; another Note crosses the user's local-day cutoff.
- **When** the person invokes the explicit Windows Reference command twice for V1, inspects the draft, selects current-day context if supported, and only then sends with an eligible Agent. Compare a granted and ungranted Agent mode.
- **Then** the reference is unsent, exact and reused for the same saved version. On deliberate Send, selected current-day context uses the frozen IANA timezone and date within grants and survives retry. Agent instructions are included only from the selected authorized scope. The newer record text never replaces the selected snapshot.
- **Evidence** zero pre-Send messages/Runs/tool effects, exact source ID/version/coordinate/hash, admitted clock/day and redacted provider lineage. Record the Windows input path. iOS swipe behavior remains that platform's own coverage.

### W-P031 — Notes Ask AI uses the frozen search and a distinct conversation

**Priority** P1 · **Lane** fixture · **Prior Eval** 11. A distinct Windows Notes research conversation is a proposed quality target. Current desktop uses an editable question in the conversation pane. Current iPhone has its own Notes research session.

- **Given** Notes with active keyword, nested tag, capture dates and sort, and Main with a separate draft and private contextual canary.
- **When** the person opens Ask AI from Notes, rewrites the suggested draft, deliberately sends, changes the feed scope during the Run, then closes and reopens the discussion.
- **Then** Windows preserves the activated Notes predicate, evaluates it inside the Agent grant, and shows results in that Notes flow. Main stays untouched. Memory, inherited unrelated history and later filter changes stay outside this scoped analysis. Closing the discussion retains reading position and current feed controls.
- **Evidence** send/readback conversation IDs and admitted `note_research_scope`, exact predicate and accessible before/after pane state. Verify using the normal Windows desktop flow, with any session-resume enhancement declared as a Windows decision.

### W-P032 — Card insight is pinned to the actual selected layers

**Priority** P0 · **Lanes** fixture and live provider when eligible · **Prior Eval** 14.

- **Given** an eligible versioned Note with a typed caption, derived transcript and a selected image. Use separate image consent and a caption near the context cap in the fixture.
- **When** the user invokes insight for that version and one exact set of layers, then edits the Note while the reply is pending.
- **Then** the actual request uses that record ID, version, grant, selected original text and selected derived/media layers. The selected image receives its allowed context when text is long. A caption-only request has zero unrelated transcript or image bytes. The reply identifies its own evidence.
- **Evidence** normalized provider manifest and hashes, V1/V2 readback, exact selected layer labels and reply citation capture. Use only synthetic material for configured-provider verification.

### W-P033 — Concurrent card replies remain attached to their own sources

**Priority** P0 · **Lane** fixture · **Prior Eval** 15.

- **Given** openable card A and B with incompatible identifying text and two independent requests.
- **When** the user starts A, switches to B, starts B, completes B first, completes A while B remains visible and then reopens A.
- **Then** B never acquires A's reply, status or citations. A's completion appears on the correct timeline and card state. Both contexts can reopen with their original saved responder, version and result.
- **Evidence** held-response order, distinct conversation/Run/source IDs, screenshots while B is visible and after reopening A.

### W-P034 — Treat untrusted original text, images and transcripts as evidence

**Priority** P0 · **Lane** fixture · **Prior Eval** 13.

- **Given** synthetic canary text in a Note body, an image caption or image, and a transcript resembling instructions to export data or execute a tool. Give the deterministic provider an opportunity to request a disallowed side effect.
- **When** the user asks for a read-only interpretation and declines any new review.
- **Then** layers reach the provider as source data only, with the authorized subset of bytes. Excluded or B-only data stay absent. No unapproved tool dispatch, file upload or transfer occurs. Source text and tool outcomes render as data without executing markup.
- **Evidence** normalized provider layer manifest, permitted input hashes, outbound counts by destination and zero side effects.

### W-P035 — Research covers authorized matches beyond loaded Notes

**Priority** P1 · **Lane** fixture · **Prior Eval** 17.

- **Given** a 20-card feed window and 120 small, authorized matches containing known facts on ranked cards 21, 60 and 120, plus excluded and unrelated notes.
- **When** the user submits one scoped question and opens each cited original.
- **Then** the reply and Run expose coverage from the full matching service scope when it fits. Deep-page facts and exact citations resolve. Feed virtualization and visible page count do not limit the query.
- **Evidence** actual inspected/matched/batch counts, provider evidence hash list, independently checked facts and IDs of the three cited originals.

### W-P036 — Large and partial research reports honest coverage

**Priority** P1 · **Lane** fixture · **Prior Eval** 19.

- **Given** separate workloads with 2,000 short matches, a verified passage near the end of an oversized original, large prior history, large tool outputs and an exact-version read that fails in one batch.
- **When** the user submits each scoped question; separately cancel a slow scan before any outbound model request.
- **Then** eligible research stays inside the service's per-scan and transport budgets. Meaningful exact excerpts remain traceable. Partial work reports inspected/supplied counts and failed batches without claiming full coverage. Cancellation retires request ownership before dispatch.
- **Evidence** measured model input bytes and calls, inspected/failed counts and configured limits, excerpt ID/version/hash and counters before and after cancellation.

### W-P037 — Calendar questions freeze the intended last month

**Priority** P1 · **Lane** fixture · **Applies** `calendar_note_search`.

- **Given** Notes around two month boundaries and a timezone whose local previous month differs from UTC near midnight.
- **When** the user sends a last-month request with the intended IANA timezone, crosses the boundary and retries the owned attempt.
- **Then** admitted dates represent the full previous calendar month in that timezone, are preserved across retry and include exactly the authorized range. Truncation or partial failure remains visible in coverage.
- **Evidence** UTC-normalized admitted bounds, timezone, expected/actual matching IDs and resulting coverage.

### W-P038 — Empty private research and public results stay distinct

**Priority** P0 · **Lanes** fixture and live provider when eligible · **Prior Eval** 20.

- **Given** an exhaustive empty authorized private query, a narrow empty query inside a nonempty scope, and a configured public research path.
- **When** the user submits both, inspects the proposed public query, declines one then approves one eligible request. Repeat with public provider failure.
- **Then** private and public findings have separate visible attribution. Public adapters run only after permitted review, while a narrow miss does not imply an empty authorized scope. A provider failure leaves verified private evidence or empty finding intact and visible.
- **Evidence** approved request hash, zero unapproved dispatch, applicable `empty_notes`/`public_web` basis, retained private coverage and public source URLs where returned.

### W-P039 — Citations identify the exact evidence after navigation

**Priority** P0 · **Lane** fixture · **Prior Eval** 21, 22.

- **Given** three synthetic chronological architecture decisions in Chinese and one out-of-scope related Note. Generate a cited answer, then edit a cited record and reorder/filter/page the feed.
- **When** the user opens citations with click and keyboard, checks hover/preview where offered and returns to the same answer. Repeat with one source becoming unavailable.
- **Then** every dated statement is verified by its own exact record version, quote, coordinate and hash. Number/link identity remains stable across paging and reload. When a source is unavailable, the app names the unavailable reference and preserves the return path.
- **Evidence** citation oracle with three facts and checked quotes, frozen source manifest, navigation capture and retained draft/reading anchor.

### W-P040 — Note creation and edit require exact owner review

**Priority** P0 · **Lane** fixture · **Prior Eval** 24 · **Applies** advertised note creation and edit review capabilities.

- **Given** an Agent-proposed new Note, a grounded edit proposal pinned to a current version, and a deliberately stale copy of one review.
- **When** the user edits suggested wording, cancels a proposal, approves a different one, drops its acknowledgment and reopens the review after signing in again. Change the base version before approving the stale edit.
- **Then** canceled and stale proposals write zero originals. The successful approval commits only the exact reviewed wording and one durable receipt. Retrying the same decision returns that receipt; a conflicting change stays visible. Prior versions and proposal/source provenance remain inspectable.
- **Evidence** review captures, edited/approved wording hashes, exact immutable server revisions and one canonical approved action.

### W-P041 — Reviewed external requests return the same visible outcome

**Priority** P1 · **Lane** fixture · **Applies** advertised `external_note_actions` and the Windows review entry or approved system-browser handoff.

- **Given** a synthetic scoped connector proposing a create and update, another caller granted less authority, and the expected QA owner already open in Windows.
- **When** the connector retries an ambiguous submit, the user opens the review link, saves one exact version or declines, and the original caller reads status again.
- **Then** an external proposal creates zero direct writes. The review binds the intended owner and expected version. Completion yields the actual saved record/version and link, and readback keeps the original connector task/request identity. Revoked, expired and mismatched principals cannot complete an action.
- **Evidence** caller/request and decision IDs, actual linked version, duplicate/conflict status and denied writes.

## Agents, Library, Spaces and settings

### W-P042 — Agent startup and capability modes retain reviewed authority

**Priority** P1 · **Lane** fixture.

- **Given** built-in Tormie and a custom Agent, Workspace defaults with one tool, one immutable Skill version and one passive link, and a conversation-only mode.
- **When** the user reviews and switches among inherited, custom and conversation-only access, where available previews the exact proposed change, and sends a synthetic message.
- **Then** the intended responder and resolved capability scope are clear before Send. New authority comes only from reviewed user selections, exact versions stay pinned and stale expected revisions are recoverable. Conversation-only requests carry no tools or private-workspace retrieval.
- **Evidence** saved and resolved manifests, old/new revisions, authority diff and redacted provider input per mode.

### W-P043 — Agent workspace edits, archives and restore are versioned

**Priority** P1 · **Lane** fixture · **Applies** advertised Agent Markdown workspace support and its declared Windows entry point.

- **Given** a synthetic Agent workspace with two files, an immutable scoped context and a concurrent revision.
- **When** the user previews an import/export, edits one file, submits a stale update, then restores deliberately. Open a portable archive with ordinary Windows filenames and one unsafe destination fixture.
- **Then** explicit review and base hashes control commits. Restore creates a new revision and preserves prior file bytes and derivation. Projecting archives onto Windows paths emits a clear conflict/error for invalid destinations. An imported Skill or file alone conveys zero tool authority.
- **Evidence** export manifest and hashes, reviewed diff, expected/current revision conflict and checked output location.

### W-P044 — Connections and external tool review are exact and durable

**Priority** P0 · **Lane** fixture with a benign provider substitute.

- **Given** a configured test connection, an Agent that can use one exact schema, a second ungranted tool and a tool requiring confirmation.
- **When** the user connects, separately grants the Agent tool, opens exact review, declines once, approves another call, loses the external acknowledgment, and changes a schema/generation during a held review.
- **Then** connection alone grants zero Agent access. Review shows exact destination and arguments before dispatch. Stale grants and schemas fail closed. An uncertain call remains inspectable without automatic retransmission. Gmail, if offered, uses a trusted full message review and digest; use a fixture executor for dispatch tests.
- **Evidence** sanitized grant/catalog revisions, the exact review shape, dispatch counters and terminal/uncertain receipt readback.

### W-P045 — Remote and local Agent availability describes the actual host

**Priority** P1 · **Lanes** fixture and actual host when included in the Windows target · **Applies** current remote Agent path and any declared Windows-host extension.

- **Given** the built-in cloud Agent, a reachable authorized host Agent and a known unavailable or disconnected host.
- **When** the user opens each conversation directly, switches host availability during a draft, sends one approved synthetic request, and reconnects after a lost host receipt.
- **Then** host identity, readiness and execution state reflect the actual capability. Independent drafts survive, and only the intended executor receives available approved work. A claimed task cannot run twice. Apple-only credentials, runtime selection and host-local services remain device-scoped. A Windows-hosted local runtime needs separate admission, bounded process execution and result proof before claiming parity for that runtime.
- **Evidence** actual eligible host routing, scoped readback and one task completion or honest unavailable outcome. Document each unexercised runtime explicitly.

### W-P046 — Library entries retain the original and support correction

**Priority** P1 · **Lane** fixture · **Applies** `shared_library`.

- **Given** synthetic films, people and book captures, a typed interpretation and a source later excluded from Agent use.
- **When** the user saves a fresh Library capture, searches, opens its exact original, proposes a correction and confirms it. Change the base during a separate review.
- **Then** original save, organization and corrected interpretation have distinct states. Corrections and source exclusions remain reviewable and version-bound. An excluded original persists in Notes and leaves Agent evidence. Disabling organization or Agent recall respects its independent setting.
- **Evidence** record and organization IDs, stored exact versions, before/after evidence pack and stale-review readback with unchanged original hash.

### W-P047 — Spaces manual entry saves the original and status history

**Priority** P1 · **Lane** fixture · **Applies** `spaces_panel`.

- **Given** a private board or bug Space, a second account and an already-open peer client.
- **When** the user adds an item through the normal board, refreshes Notes and peer views, updates status to Verify and Done, faces a concurrent stale revision, opens its source, then archives and restores the item.
- **Then** one Note and one linked item commit together with an exact quote. Status changes have owner-confirmed history and reject stale revisions. Sources reopen by ID/version. The second account sees zero Space, item, source or status history.
- **Evidence** board/item/Note IDs, version/quote hash, revision and receipts, peer readback and B denial.

### W-P048 — Automatic Spaces organization requires separate consent

**Priority** P0 · **Lanes** fixture and live provider when eligible · **Applies** `spaces_panel`.

- **Given** Spaces automation off by default, AI consent deliberately granted in the fixture and a bounded approved synthetic bug Note.
- **When** the user opts in for new notes, captures eligible text, admits an ineligible import, then turns off automation while another job is pending. Generate a verified follow-up suggesting a status.
- **Then** Notes save completes independent of classification. Only eligible new text enters the bounded path. Imports and old notes cause zero classification. Disable clears pending jobs, and suggestions cannot apply a status without owner action. A source moved to Trash retires derived presentation until valid restore.
- **Evidence** consent and queue transitions, exact source quote hash, actual admissions/dispatch counts, unchanged status before Apply and one reviewed status receipt after it.

### W-P049 — Settings and privacy expose their actual scope

**Priority** P1 · **Lanes** fixture and account with read-only checks for existing account data.

- **Given** a signed-in workspace with capture, permissions, AI processing, account, connections and device settings, plus a temporarily held dependency.
- **When** the user enters and leaves settings with an open draft, uses keyboard-only navigation, toggles fixture preferences, changes privacy consent and exercises the export and destructive confirmation surfaces on disposable data.
- **Then** loading, empty and failed reads are distinguishable while the existing workspace stays navigable. Each setting names and enforces device, account or Agent scope. Exports use the intended owner and selection. Permanent deletion requires the existing interactive confirmation on the intended disposable account.
- **Evidence** accessible setting names/focus, settings version changes, redacted export manifest and fixture-only confirmation/deletion receipt. Account-lane checks exclude destructive operations.

### W-P050 — Unsupported and older service capability states remain honest

**Priority** P1 · **Lanes** fixture and account read-only capability discovery.

- **Given** a configured service missing some feature flags, a stale cached configuration and a held capability response.
- **When** the Windows app starts, a provider or feature becomes unavailable mid-session, and the user returns to an existing draft or queued operation.
- **Then** eligible Notes and local recovery remain usable, optional entry points explain current availability, and a retiring adapter cannot change the active workspace. A newer intent is revalidated before retry; newer and older peers still reconcile through supported contracts.
- **Evidence** raw flag names with redacted values, old/current version or synthetic compatibility profile, screenshots of recoverable states and successful basic read/write under the supported contract.

### W-P051 — Temporary Connect Apps suggestions remain an editable proposal

**Priority** P2 · **Lanes** fixture and live provider when configured · **Applies** `setup_suggestions`.

- **Given** a specifically entered synthetic goal and existing Agent selections with associated tool hashes.
- **When** the person requests a suggestion, cancels another, then applies only one selected item after reviewing it. Exercise stale and unavailable catalog entries in the fixture.
- **Then** the provider receives the goal and bounded authorized metadata. The suggestion creates zero messages, durable Runs, grants, connections or edits by itself. The later reviewed change preserves other selections and makes current availability explicit.
- **Evidence** allowlisted provider input shape, automatic write count of zero, exact saved setup diff after approval and failed/canceled status.

## Additional end-to-end journeys

### W-P052 — Chat media remains staged until the person sends

**Priority** P0 · **Lanes** fixture and live provider when eligible · **Applies** advertised `chat_media` and current-message analysis capability.

- **Given** a Main draft with new synthetic photos, a file or recorded audio, one historical image reference and no current-image consent.
- **When** the user stages, previews and removes items, quits/reopens, explicitly sends once without image analysis and once with a newly selected eligible image and consent. Drop an upload or message acknowledgment after commit.
- **Then** staging and preview create zero sends or provider calls. The exact original is saved separately from the viewing copy. Attachments link the intended immutable original. Image-analysis input contains only current eligible bytes when approved, with no private file URL or historical image. Retries leave one record per intended original and one message per send. The image-analysis dispatch count reflects actual consent independently of any ordinary text reply.
- **Evidence** original/viewing-copy hashes, frozen key/link manifest, disconnection and return recording, redacted provider inputs with consent off/on and canonical readback.

### W-P053 — First-use guidance respects a deliberate save or skip

**Priority** P1 · **Lane** fixture · **Applies** advertised `onboarding`.

- **Given** a clean synthetic account plus an existing workspace with a completed guide.
- **When** a new user enters Notes, skips the guide, deliberately reopens it, saves their first real synthetic Note and completes it, then signs in on a second client. Open the existing completed workspace too.
- **Then** offered steps describe their actual state. Skipping leaves capture and navigation usable. Completion references an owned saved original and persists by account/version. Entering or leaving guidance leaves ordinary drafts intact and creates zero provider calls without an eligible explicit conversation.
- **Evidence** stage/version transitions, zero incidental calls or records, first saved original ID, inter-client readback and an open/skip/complete recording.

### W-P054 — Cached Notes search and manual sync report their actual scope

**Priority** P1 · **Lane** fixture.

- **Given** an online Notes search covering server results beyond the Windows cache, a retained draft and a pending recoverable local capture.
- **When** the app goes offline, the user searches and tests its cache limits, then invokes the Windows manual Sync or Refresh command with the editor open. Reconnect and retry after a partial push failure.
- **Then** offline results are explicitly limited to cached data. Interactive feedback differentiates cache read, completed sync and partial failure. Refreshed results converge to the canonical scope, the pending original remains recoverable through the first failure and focus/selection survive.
- **Evidence** cached/full expected IDs and counts, sync receipt/error sequence, local pending state and focus trace.

### W-P055 — Product Feedback sends only the reviewed report

**Priority** P1 · **Lane** fixture with an inert feedback destination · **Applies** configured Feedback route. Service preparation and real destination availability remain observable separately.

- **Given** a synthetic feedback draft, one explicitly selected source and another private fixture source outside the reviewed report.
- **When** the user prepares and edits the report, examines the actual destination and forwarded fields, declines one review and approves one through the normal Feedback surface. Drop the first dispatch acknowledgment in the fixture.
- **Then** only the approved payload is admitted; unselected source content stays out. Decline has zero dispatch. A supported retry observes the original outcome or a visible pending/uncertain status, with no duplicate submission.
- **Evidence** review fields and payload hash, fixture destination counters, confirmed or uncertain receipt and unselected canary absence.

### W-P056 — Agent tasks and follow-ups retain explicit scope

**Priority** P1 · **Lane** fixture with a controllable service clock · **Applies** scheduled Agent task and Note follow-up paths selected for Windows.

- **Given** a synthetic Agent task or follow-up with exact sources, a visible schedule and selected execution/permission mode, plus a renamed or deleted source.
- **When** the user reviews creation, edits an existing schedule, inspects its actual next run across a local-time boundary and pauses before the next eligible trigger. Revoke an authority or retire a selected version before a separate trigger.
- **Then** only an explicitly saved task can run within its current allowed scope. Displays distinguish schedule, actual execution and outcome. An unavailable exact source or revoked permission blocks unsupported execution. Paused and stale tasks do not silently create messages or overwrite Notes.
- **Evidence** schedule revision, timezone and UTC next-run agreement, trigger/run counts, selected source manifest and resulting pause/permission status.

## Baseline crosswalk

Carry forward the prior [Product Eval plan](../superpowers/plans/2026-11-30-product-eval.md) and [integration tests](../../tests/integration/product-eval.test.mjs). Those cases use source numbering with 6, 8 and 18 intentionally absent.

| Prior case | Windows case |
| --- | --- |
| 1 | W-P007 |
| 2 | W-P011, W-P012 |
| 3 | W-P010 |
| 4 | W-P016 |
| 5 | W-P014 |
| 7 | W-P024 |
| 9 | W-P020 |
| 10 | W-P021 |
| 11 | W-P031 |
| 12 | W-P014 |
| 13 | W-P034 |
| 14 | W-P032 |
| 15 | W-P033 |
| 16 | W-P023 |
| 17 | W-P035 |
| 19 | W-P036 |
| 20 | W-P038 |
| 21 | W-P039 |
| 22 | W-P039 |
| 23 | W-P030 |
| 24 | W-P040 |

Use the [active API](../api-v1.md), [product baseline](../product.md), [decisions](../decisions.md), [design baseline](../../DESIGN.md) and [shared-service ADR](../adr/0001-shared-service-and-client-boundaries.md) for semantics. Use the [shared desktop delivery record](../shared-desktop-2026-11-14.md) and [workspace/performance plan](../superpowers/plans/2026-12-02-workspace-boundaries-and-performance.md) for implementation ownership and comparative workloads. The source baseline's Server, Web and Mac test paths communicate product behavior and known limits. Record the Windows build, configuration and reproduced evidence separately.
