# Agent Space, shared conversations and note analysis

November 12, 2026. Source implementation of the owner's selected **approach A**. The local design study is separate from application/runtime acceptance. TestFlight distribution and physical-device installation are separate gates.

## Interaction and continuity

The conversation avatar opens the selected Agent's Space directly. Its stable roster keeps offline Agents visible in gray. Selecting an Agent inspects settings; Continue chooses the next responder and returns to the same conversation. Mac and Web keep their conversation mounted beside a settings inspector, with a full-width presentation in narrow windows.

The authenticated `GET /conversation` route marks and returns the existing primary conversation. `shared_agent_conversation` advertises support. Explicit requests carrying this shared ID can use another owned Agent; ordinary legacy Agent conversation routes retain their old histories. Device-local drafts and responder choices do not redirect another device's pending message. Each pending send and run freezes its target. The UI exposes Previous conversation separately, without merging history or moving its draft into the shared conversation.

Assistant messages carry immutable `agent_id` and `agent_name` attribution; copying, quoting and sharing retain that author. Original message text is unchanged. Older runs without a stored display-name snapshot retain available historical identity rather than borrowing the current selector's name.

## Safe remote settings

`remote_agent_settings` enables an owned Mac contact's Space projection. Only the projected `profile.name` and `prompt` are remotely editable; credentials, model/provider administration, files, Skills and arbitrary paths remain Mac-managed. A host without the safe metadata projection remains inspectable and read-only.

PUT `agents/:id/space` returns the acknowledged Space plus `pending_update`. Queued or applying updates return HTTP 202. The original requesting session, enrolling Mac session, installation, Agent and expected revision all remain bound. A Mac claims through `agent-hosts/:host/settings/claim`, applies an idle Agent's allowed fields once, persists its receipt and posts `settings/:command/result`. An acknowledgement does not overwrite a newer local revision. Offline, conflict, failure and uncertain outcomes retain the draft; they never appear as an acknowledged Mac save.

## Tools and evidence

The existing per-Agent card policy remains the authority. The UI loads the server's tool definitions and offers explicit selected-source or library scope; adding an Agent or opening settings does not grant library reads.

The catalog adds `tormie_notes_list`, a paged, account-scoped entry to all granted notes, and `tormie_eval`, code over one to twenty exact admitted snapshots. Existing date, exact-version chunk, related-word, context and reviewed collection tools remain available under their grants. True semantic indexing is still unavailable; lexical fallback remains explicit. Pagination is access to the library, not proof that a model has read all of it.

Remote Pi and Codex conversations use a bounded explicit tool-round protocol through the account service. This is a Tormie harness protocol, not vendor-native tool support. They retain conversation-only runtime access without native file tools, terminal, local Skills or ambient MCP grants. Private broker transport holds the account credential; Agent input receives only tool descriptions, admitted data and confirmed results. Task/lease-bound discovery and calls recheck current account, both sessions, Agent revision, policy generation and sources before model handoff and final delivery.

Phone-originated Pi work uses a fresh working directory, Agent directory and home, an explicit system prompt and only the selected transport. It does not load the Mac's global instructions, conversation history or settings. Cache warming and automatic compaction are disabled. API-key values and environment references are supported; an existing fixed shared-credential adapter may resolve one identifier without a shell. OAuth and arbitrary credential commands remain unavailable for this remote-chat path. Ordinary local Pi and existing delegation retain their own authentication behavior. Temporary runtime directories are cleaned on exit or termination; provider credentials are not written into the temporary configuration files.

Agent discovery reports the account's real directory. The existing cloud collaboration path retains its reviewed delegation behavior. The remote conversation adapter does **not** offer collection writes or delegation without the required exact-action review; it reports these unavailable actions and does not fabricate completion or deadlock on its own Mac execution slot.

Shared cloud turns and scoped remote replies carry a grounding receipt and exact-version sources. Successful empty retrieval and unavailable note access produce explicit no-evidence outcomes. Unsupported personal-history text is withheld when there is no note evidence. Sources can support a selected batch; they do not establish exhaustive archive coverage or prove every inference correct. Sources and interpretations remain inspectable and correctable.

A connected tool's confirmed result or the owner's recorded refusal can still be explained without note citations. This uses a separate `tool_outcome` response basis, while the note receipt stays empty or unavailable. Pending, failed and uncertain work cannot satisfy this exception. An operation result is evidence about that operation, not about the owner's personal history.

## Contained calculation

`tormie_eval` supplies immutable `{ref,text,captured_at,tags,kind}` snapshots to a fresh QuickJS WASM engine in a separate trusted helper process. It exposes no guest filesystem, process, module loader, network or service credentials. The exact dependency is `quickjs-emscripten@0.32.0`, checked against its [official versioned documentation](https://github.com/justjake/quickjs-emscripten/blob/v0.32.0/README.md).

Service ceilings are 16 KiB code, 1 MiB/1000 snapshots, 64 KiB output, 250 ms helper CPU, two seconds total wall time, 10000 interrupt callbacks, a 16 MiB engine heap, 256 KiB stack and 32 MiB WASM linear memory. Callers can only lower limits; the card tool further limits source count and its complete result to 4000 bytes. Two computations may be active per service process; excess requests return 429 before a helper starts. Cancellation and every termination retain the slot until the child exits.

Containment depends on QuickJS, WASM and Node. There is no additional operating-system syscall policy or process-RSS hard cap. Output uses captured serialization primitives and rejects unsupported values, accessors, cycles and prototype attacks. A wall-time failure remains a bounded failure, not a successful calculation.

Coverage is explicitly `supplied_snapshot`, with `reads_tracked:false`. Input count does not prove the code inspected every entry or analyzed the full library. Results are derived; saving or changing originals is a separate authorized action. Exact sources and permissions are rechecked after asynchronous calculation before its result is released.

## Verification record

Implementation regressions use synthetic accounts, notes and subprocess adapters. Focused checks cover shared routing/authorship, real HTTP settings acknowledgement, bounded note calculation, source/grant revocation, native state/migration/quotes, actual browser entry points and scoped Pi/Codex transport. Review also caught and corrected cold-start draft migration, consent captured after an asynchronous draft save, mixed-runtime ordering and external tool confirmations suppressed by the note-evidence gate.

Actual configured Codex and Pi runtimes each completed four provider turns against a disposable synthetic account and broker: two exact-version note reads, one contained calculation returning 42, and a final answer with both version-one sources. Codex took 53.63 seconds; Pi took 4.77 seconds. These are individual successful calls, not latency benchmarks. Original synthetic notes and existing provider/authentication files remained unchanged. No existing account's note archive was used. This establishes actual provider/tool interoperability; it does not establish private-service rollout, TestFlight availability or physical-iPhone acceptance.

The coordinated repository check and full Node/Web/service suite passed: 1062 cases passed, nine conditional skips, zero failures. Complete native host checks and the Simulator build passed; the continuity and remote-Space groups passed 37 and seven checks respectively. The Mac suite's final complete run passed 513 of 514 cases, with one synthetic sign-in timeout; that case passed its isolated recheck, and all 19 related checks passed in the correctly configured runtime environment. An earlier installed-SDK check was adapted to verify older Pi versions that do not implement cache warming. Missing runtime paths in a separate verification invocation caused fixture-helper failures; those invocation failures are not counted as product fixes or a passing full run.

Independent review closed the Important findings in shared routing, migration, consent, ordering, Pi isolation and ordinary-delegation compatibility. The resident service overlay separately passed 115 retained regressions, 62 new service checks, 20 Mac contracts, 22 browser checks, migration/rollback and an independently restored backup. These are distinct suites and are not added into a single inflated test count.

## Running service and installed Mac

The private shared service now uses the reviewed resident-preserving overlay. Its existing recovery and security behavior, originals, revisions, media, runtime configuration, original dependencies and independent MCP process were retained. The overlay adds only the required service/Web changes and the seven verified QuickJS packages; it does not claim to synchronize every unrelated canonical capability into the resident installation. Actual HTTPS capability readback and metadata/content-hash preservation checks passed.

The installed Mac preview was updated and restarted with its existing runtime, secure helper and data bindings retained. Its existing secure account transport verified the dedicated test identity, loaded the same primary conversation on reopening, and observed Pi and Codex online with readable safe Spaces and the projected name/instruction fields. This acceptance read only identity, conversation and Agent metadata; it did not fetch conversation bodies, submit existing notes to a model, switch to the private owner account or merge accounts.

## Native layout acceptance

Actual Simulator review caught displaced and clipped roster content despite successful compilation. The final layout pins the roster above the page and confines the navigation-inset override to that roster's own horizontal scroll view. It does not change global scroll appearance or reset horizontal position. Independent source review found no Important issue in the override.

The final installed Simulator build passed visual inspection at ordinary and accessibility-large text sizes. Agent names/statuses remain visible, the roster scrolls to its last Agent, and the settings body scrolls independently while the roster stays fixed. Long names retain their full accessibility label. The original text-size setting was restored. The same-source continuity and remote-Space checks passed 37 and seven cases; the UI-only change is separately bound to its completed Simulator build and screenshots rather than represented as another full native-suite run.

The existing test login was retained. New server credential checks passed, but automated account-page navigation did not complete its fresh native UI identity check under the host's input delays. These screenshots establish layout acceptance, not a new end-to-end login or performance result. No sign-out, account switch, user message or note operation was performed during the layout pass.

Internal preview distribution is verified separately: **0.1.27 / 1028**, bound to merged source `52527efbe3b9d04e2dfdfff1735bf088de5e29db`, is `VALID`, `INTERNAL_ONLY` and `IN_BETA_TESTING` in the existing automatic Private Preview group. Fresh GET-only readback on November 13 confirmed its availability and matching notes. See [the signed-publication record](testflight.md#0127-verified-agent-space-publication--november-12-2026). Physical-iPhone acceptance and fresh native account-page identity revalidation remain unverified.
