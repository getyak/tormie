# Tormie Harness Rebuild Implementation Plan

**Goal** — Rebuild AI execution and context admission around explicit evidence, scoped tool discovery, durable runs and measurable outcomes.

**Base** — ff02e21e. Reuse the existing Tormie account, conversations, permission, approval and receipt services. Keep the existing execution path available for comparison and fallback.

| Module | Design and implementation contract | Acceptance |
| --- | --- | --- |
| 1. Links and context | Keep saved links passive. Discover only selected labels and opaque IDs through model tools. Expand a selected ID into its exact URL on the server and use the existing reviewed web fetch. Maintain separate model instruction, user intent and evidence inputs. | No URL or fetch at discovery, exact review, bounded reply, bad/foreign/stale IDs rejected, no dispatch after revocation. |
| 2. Tool namespaces and skills | Add scope-filtered namespace loading while preserving search_tools, existing aliases and per-connection identity. Let the runtime attach only the selected schemas. | Existing tool flows and grants pass. Correct scope, namespace, argument schema, cache invalidation and no side effects at discovery. Compare schema bytes and rounds. |
| 3. DSH runtime | Pin a supported SDK composition. Validate an isolated process with a synthetic provider and selected read tools. Use a per-attempt lease and preserve Tormie approval and receipt ownership. | Process, tool and provider boundaries are demonstrated end to end, including shutdown, egress and rejection of late results. |
| 4. Session and delivery | Keep the primary conversation ID, exact card anchors and distinct author attribution. Add explicit card-to-Main references and return durable execution results to the origin. | Reopen, concurrent sends, switch responder, reference revocation, cancellation and reconnect. |
| 5. Evidence, follow-ups and artifacts | Produce structured, cited findings over notes, conversations and transcripts. Users save follow-ups and private drafts. Reuse the reviewed Gmail path. | Verify missing, conflicting and revised evidence. No duplicate effects, cite exact versions, confirm actual outcomes. |
| 6. Memory and skills | Save reviewable candidates and versioned methods only within approved scope. Make corrections invalidate future recall. | Distinguish historical and current state, verify wrong-identity and stale evidence rejection, enforce current skills and grants. |
| 7. Scheduling and delivery | Extend the existing occurrence service to operate on explicit sources and bounded changes. Add quiet delivery and user controls. | Every due or changed occurrence runs at most once. No model dispatch after pause or revocation. |
| 8. Eval and release gates | Reuse synthetic state and scripted provider fixtures for CI. Compare the legacy loop with DSH under matched tool and model budgets. | Verified checks, actual runtime receipts, independent review and clear distinction between synthetic and live evidence. |

**Local evidence** — Test outputs and task artifacts are isolated on DataSSD. Real account archives and private note content are excluded from fixtures, model comparison and diagnostics.

**Rollout scope** — Worktree implementation and verification. Individual new execution paths are guarded until their integration and regression gates pass.

## Context admission and execution

The Main conversation owns intent and delivery. A card discussion owns its note version and text layer. Tormie resolves both before compiling an execution context. DSH executes one bounded attempt. The result returns through the same Run and evidence ledger as the existing loop. [DeepSeek Harness minimal SDK profile](https://github.com/deepseek-ai/deepseek-harness/tree/master/packages/bundle/sdk-minimal)

Muse's public prompt archive informed progressive discovery. Tormie applies that pattern to account grants, immutable note versions and inspectable tool receipts. [Muse prompt archive](https://github.com/asgeirtj/system_prompts_leaks/blob/8c615a1387fec799b96f28d30617aab98d196afd/Meta/muse-agent/system_prompt.md#L279-L286)

1. Assemble system policy from product rules, turn mode and owner-selected Agent instructions. Put originals, transcripts, summaries, quotations, reactions and curated Memory in labeled evidence messages. Keep the current human turn after those envelopes.
2. Freeze the account session, discussion revision, Agent grant, note versions and text layers before dispatch. Resolve aliases and URLs inside the service. Reference handles last for one Run.
3. Progressively load schemas from `notes`, `analysis`, `conversations`, `web`, `agents`, `memory`, `references`, `skills` or `connections`. Enable this entry point with `TORMIE_TOOL_NAMESPACES_ENABLED=1`. Link fetch appears after listing. Skill read appears after listing selected Skills. Skill resources remain quoted data.
4. Dispatch through Tormie's current authority check and ledger. A saved URL becomes a fetch after exact URL review. A collection write uses the existing exact-content review. Discovery grants no execution authority.
5. Recheck the Run lease, source availability, permissions and evidence before saving an answer. The Main hub accepts explicit references from selected card replies. Worker sessions and scratch files are local to the execution attempt.

## Worktree implementation and local acceptance

| Module | Implemented | Local acceptance |
| --- | --- | --- |
| Links and injection | Opaque per-Run handles, URL-bearing label masking, reviewed retrieval, current grant enforcement and lower-priority evidence envelopes. | Exact review, masked label, zero preapproval dispatch, revoked discovery and revoked pending fetch. |
| Tool namespaces | Lazy first-party, connector, reference and Skill schemas with free-text tool search compatibility. | Schema staging, connector scoping, Skill resources and exact provenance. |
| DSH | Real SDK-minimal worker with a local model broker and exact read-tool allowlist. An in-process Eval profile selects one synthetic account conversation. The production server leaves that profile unset. | Actual pinned DSH boots, calls MCP, and saves a cited answer. Cancellation and revocation reject late publication. macOS canaries deny extra loopback ports, sibling data, user temp reads, scratch-external writes and shell launches. Matched scripted note read took two model calls with the preloaded DSH tool and three through the baseline discovery path. |
| Sessions | Shared exact card routing across responders, updated-settings migration, intentional branches and explicit Main handoff. | Concurrent first send, reopen, handoff with a synthetic provider, foreign owner rejection and stale evidence exclusion. |
| Evidence and artifacts | Exact note-version comparison, original/transcript distinction and Main provenance for comparisons, quotations and Memory. Existing reviewed collection saves keep their contract. | Scope, two exact version citations, deletion checks and suppression of stale results. |
| Memory and Skills | Scoped search of enabled Memory with exact revisions. Portable Skills load on demand under current grants. | Unrelated item exclusion, correction before completion, Skill resource visibility and source-backed Main grounding. |
| Scheduler | Fixed selected versions, quiet note watch, immutable Run snapshots, stable watch baseline and task revision fences. | No unchanged/unrelated run, no replay after pause/resume, exact next version, and no dispatch of paused legacy work. |

## Remaining implementation and acceptance

| Module | Implementation contract | Release evidence |
| --- | --- | --- |
| Production runtime | Pin a supported DSH package and Node image by digest. Use a non-root worker with an isolated filesystem, no service credentials and a network policy admitting only the Tormie broker. Recheck the attempt lease at result admission. Persist exact reviewed calls while awaiting approval and start a fresh worker attempt on resume. Add per-workspace rollout routing, draining and rollback. | Cold start, killed lease, authority loss mid-stream, denied host/egress canaries, byte/step budgets, restart, load and reconnect on the actual deployment target. |
| Follow-ups and artifacts | Store a typed draft with stable action ID, origin Run, source references and proposed destination. Reuse exact review and receipts for saved notes, tasks, reminders and email. Keep proposed and actual outcomes as distinct events. | Exact consent, decline without effect, revision conflicts, repeat-delivery idempotency, connector failure and confirmed destination outcome. |
| Memory proposals | Build candidates from cited notes or explicit corrections. Show evidence, current Memory and proposed changes. Adopt using the expected Space revision. Exclude stale or repeated suggestions from recall. | Edit, accept, reject, source deletion, cross-Agent restrictions, revocation and idempotency. |
| Skill lifecycle | Review new or changed portable versions with provenance, schemas and tool dependencies. Resolve dependencies under matching grants and retain the prior version for rollback. | Dependency loss, schema drift, rollback and resource access. |
| Execution coverage | Route Main, card, feedback, delegation, scheduler and Mac remote work through the same admission contract. Preserve the product's capture and transcription boundaries. | Normal Web and native paths, responder switching, reconnect, mixed legacy sessions and no cross-account leakage. |
| Comparative Eval | Match model, tool grants and task budgets for the existing loop and DSH. Measure task completion, citation precision, recall, tool-error recovery, review accuracy, prompt bytes, provider rounds, p50/p95 latency and cost per completed task. | Unauthorized effects, cross-account exposure, stale publication and wrong fixture source versions block release. Record blinded quality and cost deltas before changing the default engine. |

## Reproduction

Run static checks with `node scripts/check.mjs`. Run the server regression with `node --test --test-concurrency=2 tests/server/*.test.mjs tests/web/desktop-delivery.test.mjs`. Run `tests/server/dsh-runtime.test.mjs` separately with `TORMIE_EVAL_DSH_NODE`, `TORMIE_EVAL_DSH_BIN` and `TORMIE_EVAL_DSH_ARTIFACT` set to the verified runtime and task artifact directory. The pinned local Eval runtime is `0.2.1-rc.2`. DSH model replies and all Eval records are synthetic. Quality, production worker isolation and native client acceptance remain release gates.


## Default engine for Tormie insights

The built-in account Agent uses the same durable Run boundary for ordinary sidebar chat, the Notes Ask AI turn and version-anchored card discussions. Explicit and capture-triggered card feedback uses the same engine with the existing short output budget and the saved source only. Opening a card or search draft remains passive.

- Freeze the selected engine and exact card versions when creating the Run. The Notes composer sends an explicit research intent only when the user sends the search draft.
- Default the built-in Tormie Agent to all first-party note tools and owner-library scope. Stored Agent or workspace choices take precedence. Existing processing consent and token scopes still govern execution. Derived collection saves keep exact confirmation.
- Launch the pinned SDK-minimal worker for each attempt. Give it direct note search and exact reads and access to the existing discovery and tool approval ledger. While an action waits for a human or delegated result, release the worker. Start a fresh worker on resume and include the bounded recorded outcomes, with identical approved or declined actions resolved from their receipts.
- Keep current image bytes in Tormie's provider broker. Translate only the explicitly admitted viewing copies to the [official Anthropic format](https://api-docs.deepseek.com/guides/anthropic_api/). Keep reaction commits atomic with the reply.
- Verify the normal HTTP paths and browser send, current grants and owner isolation, worker restart after approval, revoked access and both platform sandboxes. Treat SDK runs with synthetic provider responses separately from live DeepSeek verification and deployment.

## iOS Notes search

An eligible Notes search shows **Ask AI** next to the search filters. The current search text seeds an editable question. Opening or leaving this screen does not create a chat message or start a Run. The search filters apply to the results list. The question can use notes within the account's current Tormie grant.

**Send** checks the account's AI processing consent and saves the question to the same durable queue as Chat. It targets the built-in Tormie Agent in the shared conversation without replacing the current Chat draft, attachments, or selected responder. The request carries `note_research: true` and retains that intent on retry. Chat renders the resulting answer and source references using its existing evidence views. Older servers that do not advertise note research keep the ordinary search experience.
