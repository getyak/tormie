# Agent Space and conversation continuity

November 12, 2026. The owner selected visual approach **A, the persistent Agent row**, after reviewing the local interactive study. Conversation continuity, note-grounded answers, Agent discovery and code-based note analysis follow the owner's explicit request. Source implementation and acceptance evidence are recorded separately. The existing testing and private accounts remain separate.

## Requested behavior

The owner wants the conversation's current Agent avatar to open that Agent's settings directly. Other online Agents should be easy to inspect and select inside that page, with a comparable Mac/Web experience. Changing the responder should continue the same conversation. Agents should discover other Agents as tools, retrieve the account's notes, find notes by date or similarity, and run code to calculate and analyze note data. The owner clarified that `eval` means code execution, rather than answer scoring.

## Local visual alternatives

**A: visible Agent row, recommended.** iOS opens a full-height Agent Space. A horizontal row shows names and availability. Selecting a portrait inspects its settings; the explicit **Continue with Pi** action changes the responder and returns to the same conversation. Offline Agents remain gray, inspectable and labeled, with their conversation action disabled. This uses more vertical space but exposes the available choices immediately. The row can scroll when there are more Agents; swiping the row moves the list, rather than silently selecting a responder.

**B: compact selector.** The same Agent Space replaces the portrait row with a labeled menu. This preserves more space for settings but requires another interaction to discover the other Agents and their status. Both alternatives keep the chat avatar as a direct settings entrance.

Mac and Web use a dismissible settings inspector beside the conversation. Opening it leaves the message history and draft mounted. Narrow windows present a full page instead. A keyboard-operable selector offers the same account-scoped list. The prototype includes both layouts; it is not a native SwiftUI/AppKit build.

The study retains Tormie's existing system typography, white reading surfaces, subdued sage selection and quiet source controls. Regular note/chat text should use the native product's 16-point Dynamic Type baseline in implementation. Secondary controls remain legible and reachable; the HTML study approximates native layout and does not establish VoiceOver or Dynamic Type acceptance. Agent selection has an outline and a name, rather than relying on color alone. Status changes should preserve roster order and focus instead of moving an Agent under someone's finger. Apple navigation references are [Navigation and search](https://developer.apple.com/design/human-interface-guidelines/navigation-and-search) and [Sheets](https://developer.apple.com/design/human-interface-guidelines/sheets); these are platform references, not claims that Apple endorses this design.

The main design tradeoff is deliberate: browsing another Agent's settings does not immediately change who receives the next message. The bottom action makes that change explicit. It sends no message by itself. This is a proposed interaction for the owner to review.

## What the current source actually does

The inspected baseline is the clean linked checkout at `27d618c8e1c549b3b773a989a927ac25863b2266`, including the merged mobile Agent work. The original checkout has unrelated navigation changes, which this study leaves intact.

* `apps/ios/WorkspaceStore.swift` routes the chat identity button to the Agent chooser. Message and draft state are keyed by the selected Agent.
* `apps/ios/AgentSpaceViews.swift` contains a separate Space and chooser. The Space selector currently loads account-hosted Agents, whereas Mac contacts appear in the conversation chooser.
* `server/agents.mjs` binds a conversation to one Agent and rejects a requested conversation belonging to another Agent with `agent_conversation_mismatch`. It rejects remote Space editing with `remote_agent_settings`.
* `server/remote-agent-chat.mjs` uses those per-Agent conversation bindings. The new remote reply path deliberately has conversation access only; it does not inherit the Mac's local tool, file or extension authority.
* `server/card-tools.mjs` already implements search, exact-version reads, calendar-date reads, literal terms, related candidates, context building and reviewed collection saving. Search can use an empty query with structural pagination. Semantic/hybrid modes currently report a literal fallback; there is no verified embedding index.
* `server/agent-collaboration.mjs` and `server/run-tools.mjs` already provide discovery, explicit delegation, task status, cancellation and durable continuation. The account-hosted and local execution paths have different capabilities; a registered desktop Agent does not automatically gain note tools in the phone-originated conversation path.

These are source observations. The resident private service contains selective overlays, so merged source support alone does not establish that each capability is active online. The present study does not read private notes or invoke a model against the archive.

## One conversation, several possible responders

The product-level invariant should be a stable account-owned `conversation_id`. The selected responder is separate state. A responder change preserves messages, source attachments, draft text and scroll position, and emits no fabricated human turn.

Every sent turn freezes its intended Agent, Agent configuration revision and source scope. Every assistant message stores its actual author and run identity. Switching the current selector must never relabel earlier messages as if the newly selected Agent wrote them.

A provider may keep its own internal execution session or start a fresh worker. Pi and Codex cannot literally share one vendor-native session object. They can receive the same admitted conversation history through Tormie's stable conversation and bounded, source-linked context. Tool transcripts and internal reasoning from another runtime must not be replayed as trusted instructions. Any history compaction must retain a visible link to the saved full history, exact source references and omission information.

If one Agent is running, browsing settings and selecting the **next** responder can remain available. The in-flight turn stays with its frozen responder. A later send is serialized or visibly queued behind that turn; changing the selector does not cancel, duplicate or reassign the running request. A separate Stop action remains explicit.

Existing per-Agent histories should stay accessible as existing conversations. Do not merge old histories, rewrite authorship, change account ownership or silently adopt another conversation. New multi-responder behavior needs an additive schema/routing migration, owner/participant checks and response-author fields. The unique per-conversation Agent binding must be replaced deliberately, rather than bypassed through an unvalidated ID.

The responder selection and unsent draft are device-local, keyed by the shared conversation. Selecting Pi on the phone does not redirect an existing Mac draft. Sent messages and actual authors synchronize through the conversation ledger. This is the proposed default; the prototype mirrors layouts through a single local state store to make comparison easy, and does not simulate cross-device draft transport.

## Agent settings across the three clients

Use one account-scoped descriptor for display identity, actual availability, runtime kind, editable fields and available tool groups. Each runtime supplies its supported fields. Model names and safe configuration can be shown; provider keys, environment values and computer paths do not belong in this descriptor.

The current remote Space rejection is a real gap. Mobile and Web need a safe settings projection and an acknowledged update path to the Mac. An edit must carry the expected Agent revision and a durable command identity. The Mac applies it once and returns its new revision. Until acknowledged, the client shows a draft/pending change, not “saved on Mac.” Offline inspection can show the last received configuration with its timestamp; conflicting revisions retain the draft for review. Arbitrary files, executable paths and credentials remain Mac-managed.

Unsaved settings belong to the inspected Agent; conversation drafts belong to the conversation. Changing the inspected Agent retains each settings draft separately. Continuing with an Agent should use its acknowledged configuration; a pending draft cannot silently change a frozen run.

## Tool surface: reuse first, then fill the missing paths

| Need | Existing foundation | Proposed work |
| --- | --- | --- |
| Discover other Agents | `tormie_agents_list` | Return real status, readable capabilities and exact account-owned target identity consistently to cloud, Pi and Codex. |
| Ask an Agent | `tormie_agent_delegate`, status, cancel | Preserve an explicit target, selected excerpts and exact-action authority; show the result in the same conversation as typed tool work. Delegation remains a bounded child execution, not a new user chat. |
| Reach all owned notes | `tormie_notes_search` with empty query/cursor; `tormie_notes_read` with chunk offsets | Make an explicit `tormie_notes_list` discovery entry or documented alias; retain stable pagination, account/revision scope and completeness receipts. “All notes available” does not mean loading every note into a model prompt. |
| Read one day | `tormie_notes_on_date` | Expose the user's timezone and capture/creation/modification choice; preserve calendar-day and DST behavior. |
| Find related notes | `tormie_notes_related` and explicit lexical search | Keep present lexical matching honestly labeled. A true meaning-based index needs a separately reviewed embedding/runtime choice and consent for any provider exposure; do not imply the index already exists. |
| Analyze using code | No verified general `eval` service in this path | Add `tormie_eval` over a bounded, admitted note dataset. Calculations and transformations return derived output with traceable source refs. |
| Act on notes | Existing reviewed collection save; ordinary note API | Expose selected actions individually with version checks and visible review. Reads and calculations do not imply permission to edit, retag, delete or dispatch externally. |

Discovery should describe what is actually callable for this Agent and request. Tool visibility is distinct from authority. The desktop host and cloud runner need the same broker contract for these note tools; enabling full local terminal/file access would not solve this request appropriately. The concrete runtime choice for eval remains open until a narrowly scoped feasibility check.

The initial tool slice includes reading, computation, explicit Agent delegation, and the existing reviewed derived-collection save. Exposing new direct edit, retag, trash or delete actions is a later reviewed slice. This keeps the first implementation focused on the minimum capabilities requested without inventing broad write authority. The product APIs for ordinary human edits are not changed by this scope decision.

## Eval contract

`tormie_eval` should receive code plus a dataset handle containing exact admitted note IDs, versions and hashes. Computed fields parsed from prose must retain their source ranges and parsing assumptions. The example's `minutes` values are fixture annotations, not a claim that a general duration extractor exists.

The execution environment must be separate from the ordinary application process. It should expose the admitted dataset and a small calculation API, with no ambient filesystem, credentials, child processes, arbitrary modules or network. Node's `vm` alone is not an isolation design. Execution needs explicit CPU/wall-time, memory, output and dataset limits; numeric limits and a specific runtime are implementation decisions to verify before claiming isolation. Code and note contents remain untrusted.

For library-wide calculations, use revision-bound read-only dataset batches rather than squeezing the whole library into a context pack. Return `processed`, `eligible`, `excluded`, `complete`, exact sources and truncation/limit information. If a scan stops or access changes, report a partial outcome; a partial sample must never support “all notes” claims. Long work is cancellable. Reads recheck account ownership and live source authority at batch and result-release boundaries.

The result is a derived table, text or artifact; it does not rewrite originals. Saving a result as a collection or changing a note is a separately reviewed tool action. A timeout or uncertain write outcome is not automatically retried as a successful result.

## Note-grounded answering

Make grounding a real turn policy, not just an instruction string. Before a substantive answer, the runner must retrieve relevant notes or revalidate the selected exact versions, and record an evidence receipt. The reply carries inspected source references and actual author identity. If no supporting notes are available, the answer explicitly states that absence; it must not invent a personal-history conclusion. Brief acknowledgements need not fabricate citations.

Simple claims and library-wide claims need different coverage: finding three related notes is evidence about those three notes, not proof of the whole archive. Current reference versions remain distinct from the latest edited note. Citation inspection opens the cited version and offers a correction path. General knowledge and inference are identified separately from the user's own statements.

## Acceptance cases before product implementation is considered complete

1. iOS avatar opens the correct Agent Space directly, including Mac contacts. A/B switching alternatives remain reviewable in the local prototype.
2. Agent inspection preserves settings drafts. Continue changes only the next responder; conversation ID, unsent text, refs and reading position survive repeated changes.
3. Earlier assistant messages retain their original author; active/queued turns remain pinned to the sent target. Stale responses from another account/Agent cannot replace visible state.
4. Offline, unavailable, paused and busy states remain distinguishable. Stale presence is not reported as online; a disconnected request preserves the draft and offers recovery.
5. Mac/Web preserve the mounted conversation when opening/closing settings. Keyboard, narrow widths, large text and native VoiceOver require actual platform checks.
6. Two runtimes discover and execute the same note tools through scoped authority. A revoked source, disabled tool or changed account stops reuse. A read grant cannot become a write/delegation grant.
7. All-note pagination, Unicode chunks, timezone/DST dates, lexical fallback and empty results have explicit receipts. A full-library calculation must prove complete coverage or label omissions.
8. Eval demonstrates real code execution with source-linked inputs, finite budgets, cancellation and tested containment. Prototype fixture calculations do not count as that evidence.
9. Real-model acceptance starts with new synthetic notes in the dedicated testing workspace. Source, service, simulator, TestFlight and physical-device evidence are reported separately.

## Review and delivery order

The owner selected approach A. Use a small reviewed plan for the common conversation/author model, direct Space navigation, remote safe settings projection and the existing tool broker. Eval containment and semantic retrieval need their own implementation checks. No private-account switch, account merge or archive-wide automatic model read is authorized by this design. Deployment and distribution require their own verification evidence.
