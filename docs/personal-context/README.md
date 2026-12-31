# Personal context for Tormie and connected assistants

[中文设计说明](overview.zh-CN.md)

**Implementation update · 31 December 2026.** Memory rows now keep an optional applicability `scope` and a topic key. A stated change to the same topic and scope waits as a conflict for the owner instead of displacing the current memory in chat or shared views. Duplicate memories can be merged while keeping each source and split again, and forgetting blocks repeat evidence plus, optionally, the topic. The Web and iPhone Libraries expose these controls and the CLI Markdown view now shows each scope. An explicit **Past notes** flow previews eligible older original-text notes and reviews them oldest first in batches of up to 20; it skips imports, attachments, save-only and excluded notes and can be stopped independently. Memory filters current rows and conflicts by text or scope, Learning lists stopped topics so automatic learning can resume without unblocking forgotten evidence, and the Share panel previews the exact recipient view (including scope and expiry) before issuing a grant, then shows whether each grant has been read and when. Items the extractor closes appear under Closed items, where the owner can restore them or forget them individually. Open questions and undated focuses proposed by the extractor stay under **For your review only** until you confirm them; they never enter chat or shared views. iPhone Memory now shows scopes, conflict review, search, duplicate merge and split, closed items, stopped topics, share preview, Markdown export of selected items, grant read state and the same Past notes preview and batch review. It can also stop a topic while forgetting an item and open original notes from evidence; live-model extraction behavior still needs verification.

**Implementation update · 29 December 2026.** The [current service contract](../api-v1.md#personal-memory) and [CLI and MCP setup](../cli-mcp-access.md#read-a-shared-personal-summary) supersede the initial design below. The workspace now contains the worker, Library UI, iOS view, typed profile and scoped connectors. Automatic learning from old history, importing files into Memory, automatic grants to model-generated replacements and broader evaluation targets remain proposals. Run [server tests](../../tests/server/personal-memory.test.mjs), [desktop checks](../../tests/web/personal-memory.test.cjs) and [client integration](../../tests/integration/agent-personal-profile.test.mjs) against local synthetic accounts.

**Initial design · 28 December 2026 · baseline `9cbddd5e6`.** [Seven open-source implementations](research.md) informed the design. The [executable example](reference.mjs) starts with synthetic, already extracted statements.

## What should work

A new writing assistant can open its very first draft in the user's preferred way. The owner can see which statement led to that choice, correct it once, and preview what each connected tool will see next time. A travel planner with a different grant can see a train preference without discovering that a writing project exists.

The user asked for continuous learning from notes and conversations and fast access for third parties through Tormie, MCP and CLI. The design choices below, including enrollment, publication rules and performance goals, are proposals.

**Keep one private account-level record of claims. Build a short view for each audience.** The first read needs one authorized tool call after normal connection setup, no query, no LLM and no search through originals. Each view can be rendered as human-readable text or typed JSON. A user may have no eligible profile yet.

### A week in one synthetic account

| Input or event | What changes | What the writer sees |
| --- | --- | --- |
| Dec 21, chat and two notes. The owner prefers Chinese, a scene at the start of travel stories, and trains. A friend likes night buses. | Separate the speaker, travel companion and task. Keep profession private. | Approved name, Chinese replies, scene first. No transport or friend. |
| Dec 24, note. A Kyoto booklet is this week's priority through Dec 27. | The owner approves the exact short project label for this writer until the end of Dec 27 in Shanghai time. | One dated focus. |
| Dec 24, chat. “Write this postcard in English.” Two photoshoots have happened at dawn. | Use English for this request only. A possible morning habit appears for private review. | The default stays Chinese. No habit. |
| Dec 26, chat. “From now on, give the route first in travel stories.” | Close the scope-matched previous value. The writer has a specific live grant for this field. | Route first. A planner's result and revision are unchanged. |
| Dec 28, no new note. | The booklet expires at local midnight. | No stale project. |
| The user disconnects the writer. | Stop reads immediately, including conditional reads. | No profile data. Copies already received are outside Tormie's control. |

## One page in Library

**Simplified proposal · December 29, 2026 · reviewed at `2ca0404a7`.** Open **Library → Memory**, beside Spaces and Collections. This is a private account view. Keep the sidebar, existing Agent workspaces and files intact. There is no new file to maintain. A single optional Markdown export renders exactly the authorized selection at that time.

Ask one question before keeping an item. **What would be useful to pick up next time?** Show only sections with evidence.

| Section | What belongs | When it leaves |
| --- | --- | --- |
| Now | A current goal, decision in progress, or constraint that will matter again. Include the relevant date. | Retire on completion, replacement or expiry. If the last observation is old or undated, omit the item from current context until refreshed. |
| Over time | A confirmed fact, reusable preference or an ongoing question the person keeps returning to. Distinguish a recurring subject from a stated belief. | Correct in place, keeping the history behind the item. Retire outdated interests. Never assume that a subject mentioned in the past is still current. |

Each row is a short sentence. Tap for dates, exact evidence and corrections. A reminder about a new pattern stays private and optional. Show it alongside the relevant evidence, never as an established trait. Suppress an empty section. If both are empty, offer a direct addition and explain why no memory is shown. No profile questionnaire or mandatory biography.

Keep topics open-ended. [Words](../word-space.md) can identify recurring terms, [Collections](../library-collections.md) can hold person and book entries, [Spaces](../library-pages.md) can hold a plan, and Notes and Calendar retain the timeline. Only carry forward the part that changes the next interaction. A tag, repeated word or title alone cannot promote a memory. An old question can support a dated observation about past interests. It cannot by itself establish a current project. Keep the same claim ID across views. Render scope, evidence and history on demand without separate topic files, a second profile or another timeline.

These are display groups. Do not ask a model to fill two boxes. Keep a statement once, with its scope, evidence, effective time and sharing policy. The reader derives the section from the time and purpose. Completion can remove an item from Now without promoting it to Over time. Corrections update the same underlying subject. A dated question is private by default and cannot become an instruction.

| Synthetic case | Next interaction to test | Failure |
| --- | --- | --- |
| A writer finishes a booklet and prefers a route first | The next travel story starts with a route after the deadline | The writer is still assumed to be making the booklet |
| A student has a speaking test this Sunday and likes examples | An unfamiliar word gets examples even after the test | The tutor keeps drilling the exam or applies the preference to every task |
| A diarist asked about the same magnolia in two previous springs | When asked about the tree again, offer the earlier dates with links, subject to source access | Calling the diarist a gardener, assuming a current project or disclosing a private question |
| Only old imports or no history | Leave Now empty. The owner can search, choose a source and write a sentence worth keeping | Treating import time as event time, automatically processing imports or inventing an introduction |

Measure whether the next task needs less repeated explanation and whether the user can correct a wrong assumption in place. Compare these cases across writing, study and everyday use before drawing population-level conclusions.

### Controls

- **Settings → Personal context** offers independent switches for new notes and ordinary user messages. Both begin off. Show which provider processes what, when it runs, whether Tormie can use the results and how sharing works. Provide a sample before enrollment. Old AI consent, Library organization, a connected app or Proactive Mode alone cannot enroll anyone.
- **Memory** is the sole reading surface for personal context. “About me” can be generated on demand from the selected items. A preview, CLI response and MCP response share the same access rules. No completion meter and no interruption on save.
- For each item show the exact scope and effective date, whether it was stated, confirmed or inferred, and **Why?** with source version, original excerpt, date and change history. Offer **Edit**, **Only for…**, **Until…**, **Forget** and **Don't learn this again**. Support a private note or “Don't learn from this chat” before sending. Users can edit a default directly even if the model is offline.
- **Connected apps → Preview as…** renders the same result the recipient gets, including effective date, expiry and missing fields. Make sharing the present wording and allowing future updates two distinct choices. Show a concrete future example before the latter. The owner can remove a field, revoke the whole connection or inspect when a recipient read which released versions.
- **Cold start.** Hand-enter a few facts or approve selections from an existing private Agent file, with an explicit audience. A separate “Review selected history” action previews sources, date range, estimated processing and provider, supports pause/resume/cancel, and skips imports and ineligible records. Never scan an archive on upgrade or enrollment. No stored profile is required to chat.

## Where data lives

```text
New note vN or human turn
  └─ durable event → observation + exact evidence
                       ↓
Owner edits ──────→ reconcile subject, field, scope and time
                       ↓
                    private claim history
                       ├─ owner review and authorized Tormie chat
                       └─ per-recipient policy + live checks
                            ├─ writer view  → HTTP / MCP / CLI
                            └─ planner view → HTTP / MCP / CLI
```

**Keep the files people already own.** [Agent workspaces](../../server/agent-workspace.mjs) are per Agent, backed by SQLite. The five core files have a context budget. Curated [Memory](../../server/agent-space.mjs) currently holds at most 32 entries and its Markdown view has a 200-line limit. That makes it a poor queue for years of learning.

| Current surface | Role after this proposal |
| --- | --- |
| `SOUL.md`, `IDENTITY.md`, `AGENTS.md` | Agent character, identity and working instructions. Background learning cannot write these. |
| `USER.md` | Owner's existing local-to-Agent preferences. Preserve each file byte for byte. Give a scoped owner choice priority over a learned default. Offer an explicit export of the allowed brief as Markdown for file-oriented clients. Never silently sync it into another Agent's files. |
| `MEMORY.md` | Selected, versioned memories. An explicit owner action can curate a claim using the existing review path. A claim withdrawal also invalidates dependent projections. Manually copied text cannot be recalled remotely. |
| `memory/YYYY-MM-DD.md` | Optional assistant journal. Do not ingest it. In a local two-turn HTTP check on the baseline, both runs finished and only the first reply was journaled. [Entry validation](../../server/agent-workspace.mjs#L393-L408) passes an incomplete traversal object to [history validation](../../server/conversation-evidence.mjs#L172-L189). Track this independently. |
| [Collections](../library-collections.md), note search and [context get](../../packages/cli-rs/src/knowledge.rs) | Retain exact retrieval and domain history. A derived entry, search hit or term frequency cannot provide independent support. |
| New personal context view | Private to the account. Each Agent gets an explicit subset. A connector sees only its released subset. The Markdown rendering is a disposable read view. |

## Learning from a save

### 1. Admit the original once

Start at the [interactive capture transaction](../../server/store.mjs#L439-L455) and the [signed-in message transaction](../../server/http.mjs#L1660-L1696). Record a source reference and enrollment generation atomically with the original. A worker consumes only committed events. No provider call, fresh assistant reply or open device is needed for a successful save. Recover a missed enqueue from an enrollment-bound receipt, never by scanning arbitrary historical content.

- Allow first-party, explicitly enrolled new text notes and ordinary signed-in user turns in selected conversations. A user turn can qualify even if its assistant reply fails. Identify the author and route on the server. A role string alone also matches some API-originated messages.
- Skip save-only, imports, API/connector writes, unsent drafts, selected quotes, attached source blocks, generated prompts, assistant/tool output, autonomous work, delegated inputs, isolated message-only turns and scoped research. Honor exclusions, private mode and the account's pause of automatic activity. Unclear origin stays out. Opening, editing, restoring or deleting a record never starts a new model call.
- A future transcript option can consume an already authorized, completed transcript once, preserving media parent, transcript revision, language, range and uncertainty. Never trigger transcription. Require review for uncertain speaker attribution. Keep this out of the first release.
- For a message such as “yes, just for this trip”, use only the minimum eligible preceding context to resolve references. Carry those dependencies. An assistant suggestion can explain a response but cannot supply evidence of its own truth. Ambiguous assent remains unresolved.

### 2. Extract observations in the background

Batch adjacent eligible turns within one thread after a short quiet period. Process important explicit owner edits synchronously. The worker has no tools and no ability to mutate notes or instructions. It may emit zero candidates. Supply only authorized input, stable source handles and the output schema. Do not send the full account profile to classify a new note.

For each candidate request a subject, a normalized key and value, task or project scope, literal supporting span, speech act, temporal phrase, possible end, sensitivity and a proposed relationship to earlier observations. Support statements, denials, corrections, plans, one-turn exceptions, quotations and hypotheticals. A server validator checks range and text against the original, actor, content layer, time interpretation and field vocabulary. A matching quote establishes provenance only. If attribution, negation, permanence or sensitivity is unclear, abstain or keep a private review candidate.

Synthetic extraction from a Dec 26 message, with offsets counted in Unicode code points relative to the immutable text layer:

```json
{
  "subject": "self",
  "key": "travelogue.opening",
  "value": "route_first",
  "scope": "travelogue",
  "act": "replace_default",
  "source": {"handle": "h", "start": 0, "end": 19},
  "quote": "以后写游记，先给路线，再讲沿路的故事。"
}
```

### 3. Reconcile the affected facts

For each subject and field, fetch all applicable active claims, owner decisions and overlapping time intervals by indexed key. Similarity can suggest aliases later. It cannot select the authoritative winner. Serialize conflicting writes or compare the previous head and retry against the new head. Only apply typed operations such as support, narrow, supersede, expire, dispute or ignore.

| Situation | Policy |
| --- | --- |
| Clear, low-risk self-statement with durable intent | Activate privately as **stated** after enrollment. A directly saved owner choice is **confirmed** for that revision. No approval prompt per capture. |
| Repeated behavior without explicit intent | Across independent dates and events, form a tentative pattern with cited examples. Start evaluation with two independent events for review. Never silently turn a pattern into a durable default. Copies, summaries, repeated reads and the assistant's own words add no votes. |
| Temporary preference | Bind to a conversation, project or dated interval. “This time” remains in the turn. A dated exception can override a broader default only within its scope. |
| Explicit permanent correction | Close the superseded value at the effective time, append a replacement and invalidate the old view. A direct owner edit wins. Conflicting evidence against an owner-pinned fact suspends automatic use of the disputed value and invites review. |
| Conflicting or out-of-order signals | Compare effective times within the same scope. Keep compatible scopes. Exclude unresolved conflicts from default use and sharing. An old offline note arriving today cannot undo yesterday's decision. |
| Sensitive or third-party information | Exclude credentials, intimate material, health, political or religious beliefs, precise locations and other people's details from automatic profile publication. Omit uncertain classifications. No inference about character or diagnosis. |
| Expiry or missing end date | A date boundary uses the source time zone and an exclusive end. Preserve ambiguous wording. Unbounded “recently” can enter private review with a freshness date, never a perpetual external default. Stable owner facts persist until corrected. |

Apply the current user request first, then explicit scoped owner settings, then broader owner settings, then relevant direct statements. Keep tentative observations in review. Existing Agent instructions and service policy continue to govern execution. A remembered preference can shape presentation but can never authorize an action.

### 4. Keep the introduction short as the history grows

Use typed fields for common decisions and scoped prose for things that cannot fit an enum. A private observation might say “When evaluating a new camera, the owner has chosen portability over resolution on two trips.” Bind the two events and any counterexample. Review it as a possible decision criterion specific to travel photography. Do not generalize it into a personality trait. The owner can confirm a narrower sentence, keep it private or share that wording with one assistant.

On each eligible event, refresh only affected topics and audiences. Coalesce repeated changes while a job is running. A background sweep can revisit unresolved contradictions, expiring projects and duplicate clusters using authorized observations. Schedule the next effective boundary and check it again at read time even if the timer failed. An update touching no visible fields leaves a recipient's bytes and revision unchanged.

For the default view, reserve space for owner pins, then rank current constraints and scope-matched preferences ahead of stable background. Preserve qualifiers with every item. Explicit examples and exceptions beat raw frequency. Never rank a fact higher merely because a model happened to use it. Show what did not fit to the owner. A future optional topic selector may narrow the already released view, while the empty request must still work. Going deeper into originals is a separate workflow with separate permissions.

## Revision and failure model

Use the existing SQLite service. Keep each proposed table account-owned with a `user_id` column and owner-scoped foreign keys, including indexes and erasure handling in [AccountPrivacy](../../server/privacy.mjs). Extend the [historical claim proposal](../../contracts/README.md) conceptually. Its examples are not live service types.

| Proposed data | Required state |
| --- | --- |
| Source events and jobs | Origin, enrolled channel, immutable reference, source version and hash, observation time, policy generation, extractor version, state, lease, retry time and completion receipt. Unique per owner, channel, source revision, operation and enrollment. |
| Observations and dependencies | Note ID + version + layer or conversation + message ID + text hash, exact range and offset unit, original time phrase and timezone, speaker, event cluster, act and flags. Index dependencies in both directions. |
| Claim revisions and heads | Immutable revision, subject, key, normalized value, applicability, effective interval, recorded time, supporting and conflicting observation IDs, predecessor, review state and eligibility. Store stated/inferred origin separately from pending/confirmed/rejected and live/disputed/expired/withdrawn. |
| Owner decisions | Pin, narrow, correct, mute or block. Bind review to exact wording, evidence and scope. Keep a minimal suppression record for forgotten source lineage or a blocked topic without retaining forgotten prose. |
| Recipient grants and views | Client, audience, purpose, expiry, generation, pinned release IDs, allowed live fields and values. Store per-field released values and reverse dependencies. Use an opaque revision per visible generation. |
| Usage receipts | Audience, revision and released claim revisions used by a run, tool or export. No credential, raw source, prompt or private content in operational logs. |

**Recovery.** Model work runs outside transactions. Lease jobs, check for an existing receipt before retry, distinguish successful no-op from provider failure, and recover expired leases. Validate consent, input versions, source accessibility, dependency generations and lease again before publishing. Commit the observation set, affected heads and dependent invalidations atomically. Late results cannot replace a newer head. Exposure stops immediately on invalidation even if rebuilding a view takes time. An outbound provider request already made cannot be undone. Report uncertain dispatch before replay where provider idempotency is unavailable.

**Correction and forgetting.** Record a correction without editing its source. Within the same transaction retire old claims, invalidate all dependent views, histories, tool receipts used for replay and [DSH session](../../server/dsh-sessions.mjs) reuse. At read and dispatch, validate the live dependencies of the exact admitted facts. Extend [conversation evidence](../../server/conversation-evidence.mjs) and [run admission](../../server/runs.mjs) to cover these dependencies transitively, including summaries, delegation, retries and cached prompts. Block personalized output from paths that cannot revalidate. Old receipts remain inspectable by an authorized owner with redaction where required.

- An edited, trashed, excluded or inaccessible source withdraws affected support immediately. Recompute conservatively from other valid observations. Re-review any changed approved revision. Never resurrect a superseded value just because its replacement disappeared.
- “Forget” removes the derived item from future use and prevents replay of the same evidence, including duplicate captures. Keep originals independent. “Don't learn this again” also suppresses the topic across new inputs until the owner reverses it. Explain that an independently authorized note search can still find the original.
- Stopping collection cancels pending processing and leaves saved items inspectable. Stopping personalization withholds the views from Agents. Stopping sharing blocks external access. Offer one master stop covering all three. Revoking AI consent halts model use and automatic processing. State separately whether previously approved static exports exist. Account erasure must cover every new table, materialized view, job and derived file under service control.

## Release a small, useful profile

**Private by default.** New recipients start with nothing. A separate, expiring, recipient-bound `profile:read` credential covers only the reviewed view. The server resolves owner and recipient from authentication. Client-supplied roles, project names, prompts or desired fields cannot expand a grant. Existing [knowledge, account and workspace grants](../cli-mcp-access.md) keep their current meaning. Never combine the profile token with note or workspace access. A raw-note grant is unnecessary for a released summary. Original reads still need their own authorization.

1. **Share this version** pins selected approved wording, evidence and scope. An update, expiry or revoked dependency removes it until the owner reapproves. This is the default for names, custom project labels and free text.
2. **Keep this field current** is a separate standing choice for a named recipient and a small typed vocabulary, such as reply language, travel-story opening or transport preference. Show allowed values and a sample replacement. Permit only unambiguous, non-sensitive, first-person defaults covered by the grant. Changes outside the vocabulary, free text, indirect inferences and new keys require review. Narrowing or revocation takes effect before another read.

Project authorized fields **before** rendering. A shared paragraph cannot summarize hidden inputs. Construct text from released values using deterministic templates. Do not expose raw excerpts, note links, identifiers, evidence counts, withheld field names, account-wide clocks or private revision numbers. Tie conditional reads only to visible changes. A private unrelated event must not change the response. Use explicit owner approval for anything a field might reveal in combination, especially a project and a location.

Two integration paths have different constraints. The first-party Tormie chat can use its independent, explicitly enabled scope. Other Agents require their own review. External MCP and CLI clients have no authority to review, write preferences or silently upgrade credentials. The initial public interface is read-only.

### One read after setup

All names below are proposed. Preserve normal workspace pinning, client registration and scope discovery. The same granted view yields the same fields and revision through every adapter.

| Consumer | Contract |
| --- | --- |
| Account service | `GET /api/v1/profile` with optional `if_revision`. Reject unknown parameters. Private, no-store. Require the pinned account and a current grant. |
| Rust CLI | `tormie profile show` emits JSON. `--format markdown` prints the same selection. `--if-revision <opaque>` is optional. Use a separate credential from the host's secure store. |
| Public and repository MCP | `tormie_profile_get({})` or `{"if_revision":"…"}`. Expose only status and this read in the profile-only session. Advertise a service flag named `personal_context_v1` and require the host allowlist. Recheck every call. |
| Tormie chat | Call the same projection service with a server-resolved internal audience. Supply a short quoted data block and an internal revision manifest. Keep profile data out of isolated sends, research with a narrower source scope and other unsupported paths. |
| Owner inspection | An interactive first-party session can preview as a recipient and inspect private lineage separately. Never ship hidden fields to the third-party renderer. |

Synthetic writer response on Dec 26, using the fixture's demo revision:

```json
{
  "schema": "profile.v1",
  "revision": "demo_e382a5f4fd2e",
  "use": "context_only",
  "state": "ready",
  "items": [
    {"field":"focus","value":"完成《京都散步手册》","basis":"approved","valid_until":"2026-12-28T00:00:00+08:00"},
    {"field":"name","value":"阿禾","basis":"approved"},
    {"field":"reply.language","value":"zh","basis":"stated"},
    {"field":"travelogue.opening","value":"route_first","basis":"stated"}
  ]
}
```

Field keys encode applicability. The opening applies only to travel stories. A date is an exclusive boundary. The absence of a field means unknown to this recipient. Clients should adopt relevant defaults only when the current instruction leaves a choice open. On “Where did I say this?” open the owner's review surface. An external assistant must not invent quotations or claim access to the originals.

- **ready** replaces the prior view. **empty** replaces it with an empty list. **unchanged** omits items only after rechecking the same audience, grant, live evidence and expiry. First clients can always request full results. Use opaque random revisions in production.
- For a revoked or unavailable grant return a generic error and `discard: true`. The CLI exits nonzero without putting profile data on stdout. MCP returns a tool error. A failed validation, unsupported version or timeout yields no usable context. Never fall back to another credential or cached value. A previously exported file or third-party transcript cannot be remotely purged.
- Clients should refresh before a new task and before reusing prior context on later turns. `unchanged` is useful only for an exact in-memory copy. An unknown or other recipient's revision is a cache miss. Do not use a long-lived prompt prefix as the permission check.
- Aim for a few hundred tokens. Measure the [whole MCP envelope](../../packages/mcp/budget.mjs) including JSON text and structured output. Enforce the existing 32 KiB limit by choosing complete fields and disclosing truncation of releasable items only. No partial constraints, exceptions or dangling dates. Offer a narrower grant preview for oversize profiles.

Use one response schema and golden fixtures. Wire both [scoped MCP](../../packages/public-cli/scoped-mcp.mjs) and [repository MCP](../../packages/mcp/index.mjs), [Rust CLI discovery](../../packages/cli-rs/src/cli.rs), [command schemas](../../packages/cli-rs/src/knowledge/catalog.json) and the Mac-bundled distribution. Leave the three default knowledge tools and `context get` unchanged. Follow [MCP structured tool results](https://modelcontextprotocol.io/specification/2025-11-25/server/tools#structured-content). The local server uses its existing stdio credential model. A future remote HTTP deployment needs [resource-specific authorization](https://modelcontextprotocol.io/specification/2025-11-25/basic/authorization) and separate client review.

## Shipping and evaluation

1. **Prove the boundary first.** Start with owner-written fields, private preview, dedicated read adapters and revoke. Verify absence of raw text across wire, stdout, logs and errors. Verify old tokens see no new data. Fix and test the separate daily-journal bug independently.
2. **Learn privately.** Run extraction on labeled synthetic bilingual histories. Compare direct statements with implied patterns. Add versioned enrollment, scoped chat use, dependency withdrawal and history controls. Offer explicit selection of prior eligible history. Never learn from the projection itself.
3. **Allow ongoing updates.** Enable the reviewed live fields per recipient only after correction, import, injection, concurrency, privacy and negative tests pass. Expand to transcripts, richer project context and optional retrieval only after measuring first-task value.

**Proposed gates, not measurements.** Start with a labeled set of at least 100 paired histories including negations, moves, one-time instructions, copied quotes, name collisions, delayed events and revocations. Report correct first-task behavior against the [baselines](research.md#evaluate-the-first-action), active-claim precision and recall by language and class, abstention, correction latency and missed withdrawals. Require zero unauthorized fields and zero stale post-revocation reads in the regression set. Target at least 95% precision on auto-active low-risk facts, report recall alongside it, and require all explicit correction and scope fixtures to pass. Do not infer population-level safety from this set.

**Operational targets.** Measure p95 warm authorized read below 150 ms server-side, with zero model calls. Target a first eligible update within five minutes at p95 under normal load. Direct corrections and revocations must govern the next read even when workers are stalled. Record queue age, unprocessed jobs, rejection reasons, latency, tokens and cost per active account without storing text in metrics. At a hypothetical 10,000 enrolled accounts × 12 eligible inputs/day, expect 120,000 events/day, about 1.4/s on average before batching. Benchmark bursts and contention before changing the database. Measure provider cost from actual batches and model prices. Revisit the queue backend if write contention harms capture, and the retrieval index only if typed lookups miss useful context.

**Failure drills.** Retry the same capture after a dropped acknowledgement. Kill a worker after extraction and before commit. Revoke during dispatch. Edit a source during compaction. Cross midnight with no writes. Restore an old snapshot under a newer suppression decision. Recheck owner and recipient on each handoff. Block stale reads until restored state has reconciled revocations. Test against the real service, both MCP servers and the installed Rust client before claiming parity.

### Run the offline example

```sh
node --test docs/personal-context/reference.test.mjs
node --input-type=module -e "import { read } from './docs/personal-context/reference.mjs'; console.log(read(2, 'writer'))"
```

The reference models a few preselected claims, one replacement, time, two synthetic grants, removal and conditional responses. It does not extract text, authenticate, run a real model, perform network requests, load private data or implement a CLI command or MCP server. The service, disclosure, UX, retrieval quality, distribution and performance gates are open.
