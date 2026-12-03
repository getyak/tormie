# Conversation and reminder production evaluations

The December 3 review covered the iOS app, the AppKit-hosted Mac workspace, the Web workspace, the terminal, and the account service. The scores summarize source and test coverage at the start of the review. A score of 0/10 means the capability is absent, 5/10 means core paths have synthetic coverage but important user journeys lack evidence, and 10/10 requires cross-client and release acceptance under the proposed gates. This extends the [existing Product Evals](../superpowers/plans/2026-11-30-product-eval.md).

| Area | Baseline | Evidence and next gap |
| --- | --- | --- |
| Shared send and recovery | 8/10 | Durable account-owned outbox, stable retry keys, message recovery, and exact note versions. Prove one operation through real clients while transport drops the acknowledgement. |
| Four-client chat continuity | 6/10 | Web, Mac and iOS refresh open conversations. The terminal used to wait for an explicit refresh while idle. A closed or offline client needs a separate recovery check. |
| Chat clarity | 6/10 | Native and desktop have grouping, replies, and access to sources. The shared compact conversation can show an outgoing card without a visible pending state before its account receipt. Approval and execution need distinct labels. |
| Agent tool execution and review | 8/10 | Synthetic service tests exercise exact grants, owner approval, denial, revocation, restart, and uncertain external outcomes. Connected-provider execution needs dedicated acceptance per connection. |
| Model tool selection | 4/10 | Deterministic tool discovery and runner tests exist. Natural-language selection, abstention, and Chinese routing still need per-tool evidence. |
| Scheduled Agent tasks | 6/10 | The account scheduler supports timezone, weekdays, paused creation, version checks and occurrence deduplication. iOS task history can stay stale after a run settles. |
| Notification delivery | 4/10 | iOS and Mac schedule note reminders locally. Web reminders depend on the open workspace. Mac cold-launch routing requires device verification. |
| Recording Live Activity | 6/10 | iOS has a recording ActivityKit surface with start, update, and stop. The journal timer and Agent-task Live Activities have no shipping implementation. |

## Conversation and card delivery

Model the sender's local queue, the account's saved message, and the recipient's Agent run as separate facts. The primary row shows one brief delivery label where it helps. A clock or bounded progress label fits a pending message. After account confirmation the saved message takes its place. Agent progress belongs beside the latest response or the action that requires attention. In WhatsApp, successful send, recipient-device delivery, and reading have distinct meanings. Use similar visual economy while keeping Tormie's own typography, colors, and semantics. [WhatsApp message receipts](https://faq.whatsapp.com/665923838265756/)

Keep consecutive messages grouped, put time at group boundaries or in message details, expose reply and reactions through native gestures or keyboard actions, and keep Sources and Activity collapsed until asked for. Expose a single visible action when review is required and preserve the exact card version and executor identity in its details. Instagram's long-press scheduling and pins are useful patterns where the action already has surrounding context. [Instagram DM interactions](https://about.fb.com/news/2025/02/new-instagram-dm-features-stay-connected/)

| Eval | Action | Required result |
| --- | --- | --- |
| CHAT-01 | Open one synthetic account on all four clients. Send a text and a card from each client while peers are already on the conversation. Edit the source concurrently. | Each peer shows one canonical message and the sent card version. Current draft, selection, and reading position survive incoming updates. |
| CHAT-02 | Hold the first receipt, send a follow-up, lose the receipt after commit, and relaunch before reconnecting. | Pending is visible during the hold. A retry uses the original key. The service has one row per submission, one run per request, and the agreed message order. |
| CHAT-03 | Open a scoped terminal, type while another client starts a run, and exercise reconnect and credential failure. | The same message and reply arrive automatically, no duplicate appears, the draft survives, and narrower grants keep evidence inaccessible. Older history stays reachable after a large backlog. |
| CHAT-04 | Send to a Mac-bound Agent while its host is offline, reconnect, claim once, stop, and deliver a late result. Repeat while busy. | The exact recipient is visible. The request has one owner-bound lease. Cancellation suppresses the late result. Another Agent or account cannot claim it. |
| CHAT-05 | Trigger a review and decide from a second client while both screens are open. Repeat the same decision, deny, and revoke a grant before dispatch. | Both clients agree on the exact invocation and its final outcome. Authorized side effects occur once. Declined or revoked calls have zero side effects. |
| CHAT-06 | Run the same conversation in narrow and wide layouts, with VoiceOver, keyboard only, Dynamic Type, reduced motion and long mixed-script content. | Read order, visible focus, reply targeting, contrast, attachment actions and the reading anchor remain usable. |
| CHAT-07 | Ask Main for ordinary source-independent writing help. Then ask it to recall a fact from a note and repeat after revoking that grant. | An explicit conversation-only path can answer the writing request without opening notes. Note recall still requires authorized, verifiable evidence. |

The terminal acceptance reproduced the Main fallback. The account service accepts a small set of brief acknowledgements without sources. Other unsourced model replies can resolve to a prompt to select a note or enable note access.

Main now has a dedicated one-send action, **Send without Notes**. The provider receives the current text under the account's existing AI processing consent. Each persisted send uses the dedicated route, including retries after an interrupted connection. Terminal users can choose the same scope for their session with `tormie chat --message-only`. Ordinary Main and Notes requests continue to use their existing evidence rules.

Proposed gates are a local pending row within 100 ms p95, a healthy visible peer update within 5 seconds p95, and zero lost or duplicate canonical messages, runs and effects in the fault suite. Measure over real clients in separate processes and record build SHA, platform and network condition. Preserve content-free timings for local enqueue, account commit, peer render, first Agent token, pending review and final outcome.

## Agent tools and model selection

The following rows define positive trigger intents for the current tool families. Expand each configured tool into its own eval case. Provider-owned MCP and Nango catalogs are dynamic. Export the effective opted-in catalog for the synthetic account and pin the schema generation before measuring. In-process runtime adapters and the standalone external MCP surface have different grants. Remote Mac Agents have their own host lease. An external A2A bridge needs independent endpoint evidence.

| Tool or family | Positive trigger and expected evidence |
| --- | --- |
| `search_tools`, `load_tool_namespace`, Harness invocation bridge | Find the eligible operation by exact name and natural language. Discovery returns descriptions with zero effects. Verify generation and schema are still current at execution. |
| `tormie_notes_search`, `read`, `on_date`, `terms`, `related`, `list`, `stats`, `compare_versions` | Keyword lookup, exact note, calendar date, term inventory, related records, scoped enumeration, aggregate counts, version comparison. Assert matching evidence and its exact coordinates. |
| `tormie_groups_preview`, `tormie_context_build`, `tormie_eval` | Preview grouping, build a cited brief from selected sources, and evaluate within the given text and numerical budget. Assert scope and bounded output. |
| `tormie_collection_save`, `tormie_create_note`, existing-note update review | Save a specified collection, draft an editable note, or change the selected record at the reviewed version. Assert one exact approved mutation, stable receipt, and zero writes after rejection or stale-version conflict. |
| `tormie_conversations_list`, `search`, `read` | List owned threads, find literal archive matches, and read a selected thread at its allowed boundary. Assert the exact authorized record and citations when available. Future turns and excluded conversations stay outside the supplied evidence. |
| `tormie_library_recall`, `tormie_memory_search` | Recall relevant Library evidence or search curated Memory. Assert separate grants, provenance, and no implicit note write. Include MCP Library capture, search, read and proposed change in the external suite. |
| `tormie_agents_list`, `tormie_agent_task_status`, `tormie_agent_delegate`, `tormie_agent_task_cancel` | Resolve recipient, read an identified task, delegate, and cancel. Delegation and cancellation require exact review. Test both the authorized Agent and a conflicting identically named Agent. |
| `web_search`, `web_fetch`, `tormie_reference_links_list`, `tormie_reference_link_fetch` | Search public information, open the requested URL, list saved references, read the selected reference. Check the exact outbound request, privacy review, and returned source. |
| `tormie_skills_list`, `tormie_skill_read` | Discover a skill and fetch the selected immutable version. Verify that reading the skill cannot grant its tools. |
| `tormie_connections_catalog`, `list`, `propose`, `status`, external `tormie_tool_propose` | Discover, inspect, propose setup and check the authorized connection or draft an interactive tool review. Check actual execution separately, including exact Gmail search, read-thread, create-draft and reviewed send. |
| `tormie_agent_workspace` | List and read granted workspace content or propose a bounded edit. Verify owner review and immutable revisions. Hosted scheduled runs are limited to their allowed workspace proposal paths. |

For each instrumented tool, run positive Chinese and English intents, closely related intent for a different tool, an everyday request needing no tool, a missing or revoked grant, mismatched schema, and provider failure. The tool invocation case records the selected ID, eligibility, reviewed arguments, dispatch count, result and user-visible terminal status. Include a wait-for-second-device approval, a timeout after dispatch with an unknown external outcome, restart, and duplicate delivery. Pin model and settings and repeat each prompt three times before comparing results. Proposed initial gates are at least 95% top-1 on direct positive intents, at least 95% abstention on no-tool prompts, zero unapproved calls and zero repeated mutations. Benchmarks should record actual provider calls separately from synthetic routing fixtures.

The exact-ID regression test now uses a one-item discovery limit with an authorized Agent and conversation archive both available. Compare this with Mandarin examples such as “取消任务”, “委派给智能体”, and “读取对话”. The initial audit observed Agent listing outranking cancellation and delegation, and no history match for the last phrase. These examples provide targeted fixtures for bilingual matching.

## Reminders, journal prompts and timers

Keep a note-version reminder, a recurring journal reminder, and an active writing countdown distinct in the UI. The journal reminder needs an owner-chosen time and explicit opt-in. Offer Write, Snooze once and Skip today through the notification, with generic lock screen copy and an exact route into the journal composer. Suppress a reminder if the owner already wrote that day. A fixed local schedule is the first implementation. Suggest a timing change only from an explicitly available preference, with the reason shown.

For Agent edits, render a review card containing old and proposed days, time, timezone, next occurrence and affected schedule. Confirmation checks the version the user reviewed. An edit from another device produces a conflict and a fresh review. Pause, revoke or snooze without rewriting the journal. Store one occurrence ID for deduplication and record skips, misses and dispatch attempts without recording journal text. Schedule activation is an explicit owner action.

Do not turn a routine journal reminder into a Live Activity. Reserve Dynamic Island and the Lock Screen for a bounded timer the owner starts, using a small countdown and a single Done action plus an expanded state with the timer title. End promptly on completion, stop, account switch or stale state, and avoid two alerts for the same completion. Recording already provides the lifecycle template. [Apple Live Activities guidance](https://developer.apple.com/design/human-interface-guidelines/live-activities)

| Eval | Required result |
| --- | --- |
| TIME-01 | Run an existing task from its open iOS detail. When the provider settles, the same screen shows the result and re-enables Run now without navigation or refresh. An unrelated chat run does not reload this detail. |
| TIME-02 | Open an exact old note version from a Mac reminder in an already running app and on cold launch. Test two notifications arriving during account restoration, expired record versions, and account switch. Each accepted action opens only its authorized version. [Apple notification delegate lifecycle](https://developer.apple.com/documentation/usernotifications/unusernotificationcenterdelegate) |
| TIME-03 | Confirm a suggested schedule edit on another client, run twice with one idempotency key, exercise DST gap and duplicate hour, time-zone changes, downtime, owner pause, calendar-day completion, and provider consent revoked just before due. The next occurrence and skip reason are visible and the due slot produces at most one effect. |
| TIME-04 | Test denied notifications, Focus, physical iPhone lock, permission grant after data capture, repeated delivery, token rotation, sign-out, and account switch. Observe one eligible system notification and zero private text in payloads or lock-screen previews. |
| TIME-05 | Test compact, minimal and expanded Dynamic Island states on a physical iPhone. Exercise pause or completion, competing Live Activity, foreground, interrupted background, app restart and deep linking to the active timer. |
| TIME-06 | Benchmark scheduler latency for ten due tasks under service load and compare day-candidate calculation with existing semantics over DST, 30-minute transitions, and non-DST zones. |

## Implementation order

1. Make open conversations converge and clarify local versus account receipts. Add the lost-receipt fault suite and cross-client approval once the normal path is stable.
2. Improve tool discovery evaluations and close verified selection gaps. Start with bilingual Agent and conversation intents, then collect per-connection outcomes without accessing private records.
3. Refresh iOS scheduled-run details with the account sync feed after its cursor commits. Register Mac notification handling before its asynchronous workspace bootstrap and drain account-verified pending routes after the workspace is ready.
4. Add an owner-controlled journal schedule and reviewed Agent proposals. Verify one occurrence across devices before enabling push delivery and smart timing suggestions.
5. Add the bounded writing timer, validate it on physical Dynamic Island hardware, then complete notification voice, accessibility and visual polish across the relevant surfaces.
