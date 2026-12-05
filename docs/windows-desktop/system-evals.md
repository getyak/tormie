# System Evals for Tormie on Windows

Run the installed Windows executable against the real Tormie account service with disposable users and deterministic external dependencies. Use the same candidate for Windows UI, HTTP and storage checks. Files and IDs in this matrix are generated for the run. Keep real-provider calls, shared-production acceptance and unchanged-client regressions identifiable in the results. [Runbook](README.md) · [Product Evals](product-evals.md) · [Native Windows Evals](native-evals.md)

## Fixtures and orchestration

- Use an isolated checkout without a private `.env`, a unique run directory, a loopback origin and two synthetic accounts, A and B, with distinct verified service UUIDs. Give the Windows and Web clients separate profiles under account A. Use a third profile for account B. For origin-switch cases, run an independent second service with its own data directory and create an account with the same synthetic email. Allow the test process to contact only the fixture endpoints. Keep shared production and existing app profiles outside this setup.
- For provider-free manual smoke, the documented service entry is `npm ci` followed by `npm run dev` with process-local `TORMIE_LOCAL_SERVICE=1`, `TORMIE_DATA_DIR=<unique directory>`, `TORMIE_PORT=<unused port>` and `TORMIE_AI_PROVIDER=none`. In PowerShell, set each value with `$env:NAME = 'value'` in the disposable shell. The launch receipt and `GET /api/v1/config` identify the actual endpoint. For deterministic AI or ASR, start the real `createApplication` and `createPreviewServer` with controlled provider dependencies, following the fixtures below. Keep service writes, auth, persistence and the installed Windows UI on their ordinary paths.
- Generate a UTF-8 note beginning with spaces, then a blank line, tab indentation, Chinese, one emoji, precomposed `é`, decomposed `e\u0301`, and trailing whitespace. Record the exact UTF-8 SHA-256 that the source editor submits. Keep a second known edit, two generated PNGs, and one valid WAV with recognizable synthetic speech and a sentinel tone. Record attachment MIME, byte count and SHA-256. Seed enough records to cross two pages at the client's configured page size, plus equal-timestamp cases and a visible canary unique to account B.
- Record an event when the real service accepts an operation, when a durable write is known to have committed, when the response is held, and when clients or providers are released. Wait for those events to place faults consistently. Vary one boundary per case. Run the nominal path once before each fault variant. For Windows process death, stop only the installed test process in its isolated profile. For service restart, retain the fixture origin and directory. For connectivity loss, affect the fixture connection only. On success, read back the canonical result and verify counts, identities, versions and hashes after another client restart.
- Capture the synthetic fixture manifest, source SHA, Windows package SHA-256, OS/build and architecture, actual profile and fixture labels, provider invocation counts, and event/receipt order. Use a second authenticated client for independent readback. Report separate case variants if a required service or device was unavailable. [API v1](../api-v1.md) · [Shared-service ADR](../adr/0001-shared-service-and-client-boundaries.md) · [Operations](../operations.md) · [Web/Mac parity fixture](../../tests/integration/client-parity.test.mjs) · [Product/provider fixture](../../tests/integration/product-eval.test.mjs) · [Voice job fixture](../../tests/server/voice-jobs-http.test.mjs)

For the installed journey, implement a persistent fixture launcher as the first test artifact. A proposed entry point is `node apps/windows/eval/start-fixture.mjs --port <unused-port> --data-dir <private-root> --seed windows-eval-v1`. This command path belongs to the Windows implementation. Create it before W-S016. Reuse the real service and test adapter seams from the files above. The launcher stays up across Windows and Web client relaunches, writes the synthetic fixture manifest and exact origin, and makes fresh credentials available through a private fixture-only channel. It records provider admissions/receipts and exposes deterministic gate and release controls only to the isolated test harness. Keep its counters and manifest outside Git. Reuse the designated data root when testing service restart. Provider-free manual smoke and ephemeral Node test fixtures are separate runs.

Start focused service probes with the pinned Node toolchain and installed dependencies. In a disposable, managed checkout, `npm run build:chat` prepares the shared Web bundle before its parity fixture. Run the repository's full checks for the final candidate.

```text
node --test tests/server/http.test.mjs tests/server/runs.test.mjs tests/server/chat-tools-integration.test.mjs tests/server/voice-jobs-http.test.mjs
node --test tests/integration/product-eval.test.mjs tests/integration/client-parity.test.mjs
```

Set `TORMIE_TEST_BROWSER=webkit` for the WebKit variant of the Web/Mac helper fixture on a supported host. Run Apple-only cases on Apple hardware or the existing native CI. Save per-platform totals and skips. [Shared CI](../../.github/workflows/check.yml) · [Apple CI](../../.github/workflows/native-verify.yml)

## Service and client compatibility

### W-S001 — One account authority across Windows and Web

**Priority: P0. Lane: installed Windows, Web and real local service.**

- Given an installed candidate with a clean Windows profile and accounts A and B, and the service advertises its capabilities.
- When A signs into Windows with ordinary native email sign-in and independently signs into the Web client, saves a canary in Windows, and signs B into its own Web profile.
- Then the two A clients resolve the same service UUID and origin. The canary reaches Web with the same record ID, source text and capture metadata. B sees its own canary. Reads for A's note, media, conversations and runs from B reveal no A data. A mismatched expected-owner header is rejected.
- Evidence. Redacted session/config receipts with A and B pseudonyms, ordered capture/sync/readback results and the status for each denied request. [Transport and auth](../api-v1.md#transport-and-errors) · [HTTP tests](../../tests/server/http.test.mjs)

### W-S002 — Earlier capability sets and existing data

**Priority: P1. Lane: installed Windows and isolated compatibility fixture.**

- Given an earlier supported service fixture, or a fixture pinned to the earlier documented response shapes, with existing notes, media, chats, a known revision, and several capability flags absent.
- When the installed candidate opens that workspace, searches and pages notes, reads history, saves a supported note and reopens after sign-out and sign-in.
- Then baseline sign-in, read and capture semantics remain correct. Controls for unavailable operations report the actual availability. Golden write-request comparisons show that Windows sends compatible fields and does not silently turn a message-only send, tool action or exact-source operation into a broader request. An unknown additive field from a newer response is tolerated.
- Evidence. Versions/capability snapshots, redacted route and request-key comparisons, source readback, and a visible unavailable state. Label response-shape compatibility separately from an actually executed earlier service. [API v1](../api-v1.md)

### W-S003 — Existing Web and Mac entry points on the candidate service

**Priority: P1. Lane: shared regression and actual supported desktop clients.**

- Given a candidate service ran against a fresh fixture directory, and a second disposable directory initialized by the previous deployed schema or a repository upgrade fixture.
- When the latest compatible Web and Mac clients sign in, read pre-existing originals and revisions, save and sync a new note in both directions, reply to an exact-version citation, and open supported Library and Spaces views. Run `npm run check` and `npm test -- --test-concurrency=1` with pinned project dependencies. Use the canonical CI workflow for required tools and browser installation.
- Then the source checks and shared suite pass on the candidate SHA. The earlier data migrate without ID or asset-hash churn. Each supported view loads with the original account semantics. On macOS, run the applicable Mac helper suite with `node --test apps/macos-prototype/tests/*.test.mjs` or the current repository command and verify the native app separately when its runtime or UI changed.
- Evidence. GitHub Actions or actual command receipts showing commit, platform, totals and skips, plus Web/Mac readbacks. `tests/integration/client-parity.test.mjs` exercises Web and an actual Mac helper with browser profiles, and belongs in the helper lane. Use the shipped Mac binary or a built Mac app in an isolated profile for Mac window evidence. [Check workflow](../../.github/workflows/check.yml) · [Web/Mac parity fixture](../../tests/integration/client-parity.test.mjs) · [Mac entry points](../../apps/macos-prototype/README.md)

### W-S004 — Existing iOS adapter and app against the candidate service

**Priority: P1. Lane: Apple-platform regression.**

- Given an Apple runner and the same schema/capability set used in the Windows candidate acceptance, with a reachable synthetic fixture origin.
- When the existing Swift API adapter and an iOS build open A's workspace, inspect an original and its saved revision, load a Windows-authored note, and write one deliberately edited version that Windows reads back.
- Then the native adapter consumes the unchanged contract and Windows opens the expected view and version. Audio jobs and other supported additive endpoints in the tested surface retain their existing ownership and response shapes. Use the applicable existing host and native CI checks, including `bash apps/ios/test.sh` under the Mac host's documented session and resource rules.
- Evidence. Apple runner, build SHA and applicable CI/Swift test totals, simulator identity and bidirectional readback when a device run is available. The actual Swift adapter integration file skips outside Darwin. Report host, Simulator and physical-device evidence at their observed levels. [Native client parity](../../tests/integration/native-client-parity.test.mjs) · [Native verify workflow](../../.github/workflows/native-verify.yml) · [Native interaction workflow](../../.github/workflows/native-interaction.yml)

## Commit, concurrency and recovery

### W-S005 — Offline originals survive process death before upload

**Priority: P0. Lane: installed Windows and local service.**

- Given A's verified local profile and a service connection that becomes unavailable before any capture request reaches the service.
- When A captures the synthetic note, two generated attachments and a Windows-recorded original or fixture-backed audio original, then closes or terminates the Windows process after its durable local-save signal. Relaunch offline before reconnecting.
- Then pending text, filenames, original bytes, capture time and processing choices survive. The UI distinguishes saving and pending sync. Locally saved media opens under A's profile. Reconnecting drains the same operations and another client finds exactly one server original per capture. An additional relaunch leaves the queue and server row counts stable.
- Evidence. Installed UI sequence before and after termination, committed outbox state transition, attachment hashes and canonical readback totals. Label injected audio and actual Windows microphone acquisition separately. [Offline capture](../offline-capture-2026-11-06.md)

### W-S006 — Selective upload failure preserves independent work

**Priority: P0. Lane: installed Windows, Web and local service.**

- Given three pending captures in one account and an identified attachment upload whose response can be held, rejected with a durable validation error or interrupted on the transport.
- When that upload fails and the person saves an independent text note, then relaunches and explicitly remedies the failed attachment.
- Then unrelated notes reach the service. The affected capture retains its original, exposes the exact failing attachment and supports a meaningful retry or export. A permanent error stays visible without an infinite loop. A transient failure converges after retry without another visible original or a changed processing choice.
- Evidence. Per-capture schedule and receipts, independent note readback during the failure, recovered attachment hash and before/after counts. [Offline capture](../offline-capture-2026-11-06.md#acceptance-boundaries) · [API idempotency](../api-v1.md#transport-and-errors)

### W-S007 — Ambiguous write receipt and replay

**Priority: P0. Lane: installed Windows and local service.**

- Given a forwarding harness that can close the fixture response only after the real service has committed the targeted write.
- When it drops the response to an original upload, record save, chat send, or eligible versioned update in separate variants. Restart the Windows app with a pending outbox entry and reconnect. In a separate fixture probe, attempt the same write key with different content.
- Then a retry reuses the persisted operation identity and exact payload, or recovers its known canonical receipt. There is one attachment identity by owner, hash and filename, one record or message per original action, and one new revision for the edit. The probe yields a conflict and preserves the committed version. A chat retry does not produce a second run.
- Evidence. Commit-before-drop and restart timeline, local operation alias, payload hashes, conflict code, and independent server row/version/run counts. [Transport and errors](../api-v1.md#transport-and-errors) · [HTTP tests](../../tests/server/http.test.mjs)

### W-S008 — Crash during local apply and missed sync notifications

**Priority: P0. Lane: installed Windows and local service.**

- Given A has a durably applied cursor, and Web creates edits, a trash event and a new note across multiple pages. Include a run that completes while Windows is stopped.
- When Windows misses notifications, restarts, and is terminated after fetching a page but before its local apply transaction commits. Include a variant that delivers duplicate wake-up notifications.
- Then Windows restarts from its last successfully applied cursor. It repeats or resumes the bounded page reads as needed, applies every event in order, and agrees with server IDs, latest versions, trash state and exactly one final reply. Duplicate hints do not create rows or extra writes.
- Evidence. Cursor/page sequence, recorded termination boundary, deduplication/row counts, and final comparison to server reads. [Sync and durable Runs](../api-v1.md#conversation-ai-and-bounded-context) · [Shared-service ADR](../adr/0001-shared-service-and-client-boundaries.md)

### W-S009 — Simultaneous edits keep both versions available

**Priority: P0. Lane: installed Windows, Web and local service.**

- Given Windows and Web both open A's record at v1, and a third client already has a message citing v1.
- When Web commits an edit first and the Windows v1-based edit arrives second, then the Windows user reviews the latest original and chooses to save a resolved edit.
- Then the stale edit yields the documented version conflict, the Windows draft remains recoverable, and the accepted resolution appends a version after the Web version. Opening the earlier citation returns the exact v1 quote and original. There is no silent last-writer-wins overwrite.
- Evidence. Expected/current versions, typed draft hash, ordered accepted/rejected edit receipts, and exact historical citation readback. [Records and assets](../api-v1.md#records-and-assets) · [HTTP tests](../../tests/server/http.test.mjs)

### W-S010 — Revocation and origin change retire delayed results

**Priority: P0. Lane: installed Windows, Web and two local fixture origins.**

- Given Windows has A's cached originals, pending work and an outstanding note/attachment read on origin one. A different verified account uses origin two with the same synthetic email.
- When Web signs out the Windows device, or Windows signs out and opens the second origin in separate variants. Release the delayed origin-one read after the identity change.
- Then confirmed revocation or explicit sign-out retires the old visible workspace and credentials. Late results and A's pending writes remain scoped to their original origin and UUID. The other account never shows A data, thumbnails, titles, previews or notifications. Recovery remains possible only through the original authorized workspace.
- Evidence. Auth and stale-response timeline, sanitized screen/UI Automation tree after account change, and per-origin write counters. [Auth and transport](../api-v1.md#configuration-and-authentication) · [Device sessions](../api-v1.md#devices-and-recent-sign-ins-november-12)

### W-S011 — Run recovery after window close, process kill and service restart

**Priority: P1. Lane: installed Windows, local service and deterministic model.**

- Given two A conversations and a held model stream on a source-grounded turn with a durable message and Run ID.
- When Windows closes the window or exits mid-turn, then reopens the originating conversation. In an independent case, terminate and restart the local fixture service against the same directory during that active run.
- Then the current run is found through owned history and run readback. Partial text yields to a single final assistant message once that saved message arrives. An abandoned attempt cannot publish after its execution lease is retired. A safely recovered run completes within the persisted attempt budget, or a terminal failure explains a permitted recovery. The other conversation receives none of this output.
- Evidence. One user-message ID, run attempt count, committed assistant count, delayed-output ordering, and result placement in both conversations. [Chat recovery](../chat-recovery-2026-11-15.md) · [Run tests](../../tests/server/runs.test.mjs)

### W-S012 — Clean cancellation wins against late model output

**Priority: P0. Lane: installed Windows, Web, local service and deterministic model.**

- Given a provider sends a partial and pauses before its terminal output, and both A clients can see the same owned Run.
- When Windows requests cancellation, the server confirms cancellation, and the fixture then releases late output. Repeat with completion committed before the cancellation reaches the service.
- Then the cancelled variant retains one original user message and commits no losing-attempt assistant result or action. Both clients converge on cancelled. The completion-first variant retains the sole committed result and reports the server's completed state. Any offered explicit retry preserves the original message and creates one successor under the documented conditions.
- Evidence. Barrier and cancellation/completion ordering, calculation of committed assistant results, run state from each client, and a successor receipt if exercised. [Run endpoints](../api-v1.md#conversation-ai-and-bounded-context) · [Run tests](../../tests/server/runs.test.mjs)

### W-S013 — Concurrent messages preserve causal order

**Priority: P1. Lane: installed Windows, Web, local service and deterministic model.**

- Given continuous chat is advertised, A has one open conversation on Windows and Web, and the first provider response is held. A second conversation has its own unsent draft.
- When the clients send two distinct actions in a controlled order while the first reply is pending, and one client retries the second receipt.
- Then two original messages are saved once and shown under their own accepted states. Provider inputs and final replies obey admission order for that conversation, pinned sources stay with their intended turns, and neither reply sees a future turn's text. The draft in the other conversation stays independent.
- Evidence. Two clients' accepted receipts, invocation ledger with fixture-only inputs, final message/run IDs, and persisted draft readback. [Continuous chat](../api-v1.md#conversation-ai-and-bounded-context) · [Run tests](../../tests/server/runs.test.mjs)

### W-S014 — Approval races never repeat an external effect

**Priority: P0. Lane: installed Windows, local service and synthetic tool adapter.**

- Given a durable tool request with reviewed arguments whose side effect is observable by a counting fixture. If the implementation offers external dispatch, add a distinct fixture that accepts a dispatch and loses its acknowledgement.
- When the user declines one request, explicitly approves another, and receives a lost approval response. Replay the identical decision. In separate variants, revise the relevant source or revoke the tool grant before decision, and exercise the ambiguous external dispatch.
- Then decline, stale evidence and revoked authority result in zero dispatches. The approved fixture records one effect with the exact reviewed arguments. Replaying a committed decision returns its result. The uncertain external case exposes inspection or recovery without blind redispatch. An approval produces no fabricated human message.
- Evidence. Review screenshot or UI Automation excerpt, grant/source revisions, decision receipts, explicit effect count and terminal status for each variant. [Chat tools](../api-v1.md#onboarding-and-connections-local-october-31-continuation) · [Shared call boundary](../api-v1.md#account-connection-library-and-gmail-november-11-implementation) · [Tool integration tests](../../tests/server/chat-tools-integration.test.mjs)

### W-S015 — Revoked processing and removed originals constrain in-flight work

**Priority: P0. Lane: installed Windows, Web, local service and deterministic providers.**

- Given A has consented separately to AI and voice processing. Hold a model run that reads a permitted exact note. In the ASR fixture, save a generated sample as an owned original and hold its transcription before completion.
- When the operator revokes one processing grant in Web before releasing that provider. In a separate variant, remove or trash the run's cited original while the run is held and inspect the saved history from Windows.
- Then the relevant operations reflect the service's denied, cancelled, redacted or unavailable state. The app preserves legitimate original assets that remain owned and keeps other independent processing scopes accurate. A retired or ineligible model result publishes no newly unauthorized message or source. Opening a hidden source yields the correct unavailable UI.
- Evidence. Disclosures and allowed/denied state transitions with timestamps, provider admissions before and after revocation, and owned original/source readback. [Voice processing](../api-v1.md#november-11-shared-voice-jobs-and-waveforms-source-implementation) · [Processing and deletion](../privacy-production-2026-11-13.md) · [Run tests](../../tests/server/runs.test.mjs)

## Installed Windows day-in-life

### W-S016 — First launch through a complete shared workspace journey

**Priority: P1. Lane: installed Windows, Web, real local service and deterministic providers.**

- Given a clean Windows profile, the installed candidate, account A, deterministic model/voice services and two generated files.
- When the person signs in, captures a text note and a voice original, attaches the files through Windows UI, finds a note through search, edits it, opens its history, and selects an exact version into a Notes discussion. Send deliberately, inspect the final reply and open its source. In Main, send a separate plain message using the supported intent. Open Library, create a private Spaces bug item if advertised, change its status, and export a share card to an explicit test destination. Cut only the Windows fixture connection, capture a fresh local original, close and relaunch, then reconnect and verify that it arrives exactly once in Web. End by signing out and reopening the app.
- Then originals and derived results have distinct UI, both conversation intents reach their own service routes and their results survive relaunch, and source navigation opens the selected versions. Library/Spaces and share actions use their actual owned routes or local export path. Web reads back matching record, revision, attachment, reply and Spaces IDs when present. The signed-out app hides the prior workspace. Use the focused Product Evals for branch-level acceptance.
- Evidence. One uninterrupted candidate-build recording with synthetic content or ordered screenshots and UI Automation steps, paired Web/API receipts, original hashes and exported-file readability.

### W-S017 — Voice and media round-trip with one canonical job

**Priority: P1. Lane: installed Windows, Web, real local service and deterministic ASR.**

- Given a generated WAV and an optional actual mic-captured Windows original, a voice note with two attached media originals, and the service advertising supported voice processing.
- When the person chooses the first original, explicitly requests transcription, and follows its status while Web opens the same note. Interrupt transport during polling, relaunch, and then correct the derived transcript through the supported edit path.
- Then the selected original alone is admitted, the job state and final derived text converge across both clients, and one invocation is recorded for that original and intent. Playback remains available from authorized original bytes. The explicit correction creates the documented revision while original bytes retain their hashes.
- Evidence. Original IDs, job receipt and status sequence, provider count, audio playback evidence, and corrected versus prior revision readback. [Voice jobs and waveforms](../api-v1.md#november-11-shared-voice-jobs-and-waveforms-source-implementation) · [Native client parity](../../tests/integration/native-client-parity.test.mjs)

### W-S018 — Human-reviewed note request reaches Windows and existing clients

**Priority: P1. Lane: installed Windows, Web, local service and scoped fixture caller.**

- Given the service advertises reviewed note requests, A has an original at a known version, and the fixture issues a proposal-only credential authorized for that intended account.
- When the caller drafts a create request and an edit request. Open the resulting review from the supported Windows link path or system-browser handoff, modify the draft wording and confirm it. Use a stale expected version and a replay as separate variants.
- Then submitting a request does not create or change an original. Only an interactive owner review applies the exact confirmed wording to one version. The caller's receipt resolves to that record/version. A stale request preserves the intervening edit and the repeated decision returns its existing result. Windows and Web read back the same data. Record actual ownership and entry point if the candidate uses browser review.
- Evidence. Request/status/decision sequence, independent route identities, exact-wording hashes and record-version counts. [Reviewed note requests](../api-v1.md#reviewed-note-requests-from-external-clients) · [External request tests](../../tests/server/external-note-actions.test.mjs)

### W-S019 — Sustained use converges after repeated interruptions

**Priority: P1. Lane: installed Windows, Web, local service and deterministic providers.**

- Given the paged synthetic workspace, application/service instrumentation and repeatable per-cycle barriers.
- When the agent repeats capture, search, attachment open, chat, sleep or transport loss, reopen and sync on the logged-in desktop. Start with a 60-minute soak target and extend it through the available overnight window. Report actual duration and cycle count. Capture a fresh nominal path after any repair and rerun affected fault variants.
- Then every accepted operation has one corresponding outcome, each independent pending action reaches a recoverable state, every completed run is visible exactly once, and the final server ledger and all client reads reconcile. Evidence names any unexpected process death, stalled work, broken references or resource growth. Use Native Evals for timing and resource thresholds.
- Evidence. Duration, cycle count, process/connection events, current and peak resource measurements, before/after queue counts and an exact ledger reconciliation.

## Providers and real shared-service acceptance

### W-S020 — Deterministic model and provider fault matrix

**Priority: P1. Lane: installed Windows, real local service and controlled provider adapters.**

- Given a mock transport with fixed synthetic streams, a clean service fixture and independent scenario modes for success, bounded retry, split UTF-8, truncation, malformed provider output, timeout, insufficient scope, and quota or unavailability. Include a notes-citation success and a message-only success.
- When each mode is requested normally through the installed UI and the fixture sequences faults deterministically.
- Then success persists one final answer with correct citation coordinates. Retriable failures follow the service's documented bounds. Terminal errors remain visible without a phantom complete message. Message-only admission sends the current text and standard instructions, excluding Notes, documents, conversation history and tools. An unavailable provider preserves the saved source and conversation draft.
- Evidence. Mode/expected-output manifest, alert and status readback, invocation counts and content-scope assertions on fixture-only payloads. [Product Evals fixture](../../tests/integration/product-eval.test.mjs) · [Run tests](../../tests/server/runs.test.mjs) · [Chat and message-only contracts](../api-v1.md#conversation-ai-and-bounded-context)

### W-S021 — Shared-production smoke with the dedicated QA account

**Priority: P1. Lane: installed Windows and current shared production; requires verified QA sign-in.**

- Given the candidate is installed, the intended production origin is `https://api.tormie.com`, and an authorized normal sign-in verifies the project’s designated test identity resolves to the dedicated QA UUID distinct from the owner’s UUID. The QA account may hold private copied notes. Before any write, confirm the synthetic path has automatic AI feedback, voice processing and Spaces organization inactive or explicitly excluded. Use the appropriate per-capture choice where available. When an account-level setting could send private board labels or other context, use an authorized isolated production workspace for mutations or record that variant as blocked.
- When a recorded exact filter or direct item ID isolates test artifacts, save one unique synthetic capture and generated attachment, relaunch, and read that exact record from the official shared Web entry authenticated as the same QA account. Remove only artifacts created for this task with the supported workflow.
- Then the native app uses verified HTTPS and the intended verified account, warm restoration returns the same record and original bytes, and post-cleanup reads confirm the test artifact state. Protect private copied content from evidence, screen recordings, logs and provider requests.
- Evidence. Installed package hash, capability flags and HTTPS result, sanitized account separation proof, exact record/asset receipts and cleanup. A local test pass belongs to its own lane when shared sign-in is unavailable. [Account isolation](../account-isolation-2026-11-01.md) · [Copied data boundary](../test-account-note-copy-2026-11-14.md) · [Production endpoint](../production-endpoint-2026-11-13.md)

### W-S022 — Bounded live model and ASR acceptance

**Priority: P1. Lane: installed Windows, approved live services and a synthetic-only account or explicitly provable bounded context.**

- Given currently configured provider capabilities, approved test access, an authorized synthetic-only disposable workspace or a documented scope that excludes private copied sources, and separate current processing consent for each operation.
- When the Windows app submits one intentionally selected generated text-source question to the approved model and one generated speech original to the approved ASR path. If only a mixed-content QA workspace is available, message-only chat is the bounded text option when advertised. Citation/model quality in the synthetic-only workspace remains a separate result.
- Then the actual service supplies a provider-backed receipt for each executed check. The model answers the fixture question within its permitted scope, and any citation resolves to the exact synthetic version. ASR returns the expected audible words within the declared sample tolerance, while the original media hash survives. Credentials, private context and raw provider payloads stay out of evidence.
- Evidence. Timestamp and sanitized origin/capability/provider identity, run/job IDs, synthetic expected versus actual outcome, source linkage and original hash, and cleanup. A successful mock, a configured capability, an unavailable entitlement and a real provider response are recorded distinctly. [Production provider acceptance precedent](../production-delivery-2026-11-13.md#actual-acceptance) · [Voice contract](../api-v1.md#november-11-shared-voice-jobs-and-waveforms-source-implementation)

## Candidate and delivery evidence

### W-S023 — Installed artifact comes from the reviewed commit

**Priority: P0. Lane: Windows build, package and clean installed candidate.**

- Given the reviewed commit, pinned restore inputs, exact build command and a Windows release artifact from the selected packaging route.
- When the agent produces SHA-256 digests, inspects identity, version, architecture, runtime dependencies and publisher trust, and installs that exact file from a clean test profile. Launch from Start or the registered entry point, then restart Windows or sign out/in as available and relaunch.
- Then version and package identity readbacks match the build receipt. The installed binary opens its normal first-run flow. Installation uses the declared dependency and privilege requirements, and the binary in the smoke test belongs to the delivered artifact. A local build, unsigned artifact, test-signed package and verified release-signed artifact have different claims. Where the packaging route requires trust, use only the authorized isolated test-distribution path.
- Evidence. Git SHA, package digest, toolchain versions, package manifest or installer properties, actual signature/trust verification with the meaning of the result, install logs and launched-app identity. Use Windows platform packaging methods from the Native Evals and runbook.

### W-S024 — Upgrade and interruption preserve recoverable user work

**Priority: P0. Lane: Windows packaged candidates and isolated local fixture.**

- Given the first installable Windows candidate and a newer candidate using the same identity/channel, with a working account session, unfinished draft, unsynced original and active conversation. For a first release, build two ordered fixture versions through the actual candidate pipeline if needed.
- When the agent applies the normal upgrade, verifies state and then exercises an interruption or failed installation in its disposable environment. Use rollback only where the chosen distribution channel supports it.
- Then the app restarts in a known usable installed state, or Windows reports the failed update with the earlier valid install still available per the installer contract. Account, originals, upload receipts and unsent drafts remain recoverable. Stable app identity and data-store migrations prevent a duplicate install or downgrade-induced silent reset.
- Evidence. Before/after package identities, versions and hashes, actual installer result, account/outbox/revision readback and recovery evidence. Unsupported rollback stays documented as a limitation of the tested distribution route.

### W-S025 — Clean start, rerun and honest handoff to delivery

**Priority: P1. Lane: exact Windows candidate and all applicable repository gates.**

- Given the final PR head and complete per-case evidence from the installed build, service and available platforms.
- When a second clean Windows installation or isolated new profile runs the shortest complete normal journey using the same artifact. Independently review the PR and fresh gate outputs for that head. Rebuild and repeat affected acceptance if a repair changes the candidate.
- Then the delivered digest equals the smoke and release-candidate digest. Every mandatory case has an observed outcome and open issue where applicable. Applicable repository checks and independent review apply to the same final commit. Live provider, release signing, public distribution and cross-platform UI claims require their own successful evidence.
- Evidence. Final commit and PR links, two install/profile receipts, checksum identity and case-result index, applicable CI checks with totals, review outcome and any explicit outstanding dependencies.
