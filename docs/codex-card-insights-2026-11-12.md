# Codex card tools and insight verification — November 12, 2026

Subsequent delivery: the owner explicitly requested main integration and installation in the everyday Mac app. That later work and its fresh checks are recorded in [the daily publication record](codex-card-daily-publication-2026-11-12.md). The observations below retain their original prototype scope.

Status: implementation, real provider/service acceptance and independent Mac preview packaging completed. This record separates live observations, implementation and actual verification; known baseline UI test failures remain explicitly listed.

## Current Tormie audit

At 21:13 Singapore time, the running installed Mac application identified the dedicated `test@cubxxw.com` account. The shared service independently confirmed the same canonical account through its current session endpoint. No account was switched or merged.

The live service advertises card tools. Tormie's persisted grant is nevertheless disabled at generation zero, with an empty tool list, selected-card scope and collection saving disabled. Its Agent space is version zero with no saved instruction Skills or Memory. Two completed local card invocations were checked against their actual shared-service run receipts; both had empty tool request lists. Thus these observed insights did not use the eight research tools. This is a bounded observation about this verified testing account, not an assertion about another account or all historical work.

No card grant was enabled as a side effect of this audit. No imported note bodies were reproduced or admitted to a model. Private runtime evidence is retained outside Git.

## Requested implementation

The owner requested Codex access to the existing eight card tools with selected/library scope and exact collection-save review. The implementation follows the [design](superpowers/specs/2026-11-12-codex-card-insights-design.md) and [plan](superpowers/plans/2026-11-12-codex-card-insights.md). The evidence-based instruction Skill adapts the owner's two supplied research references to the actual Tormie tools and permissions.

## Implemented boundary

Codex receives the selected card-service tools through a private run-bound MCP socket and a credential-free stdio proxy. Account credentials and the native broker capability remain in the helper. The frozen and current grants intersect in the existing native broker and CardConnection. Selected/library scope and exact source versions remain authoritative; collection saving additionally needs derivative permission and the existing exact-argument review.

The private `tormie` MCP server uses Codex's server-specific `default_tools_approval_mode="approve"` so requests reach Tormie's own review. This does not change Codex's global approval policy or approve a collection save. A first actual provider attempt reached Codex's separate approval gate and had no native tool receipts; that was correctly rejected as tool acceptance. The explicit server-specific setting resolved it.

The CLI uses an isolated temporary home and working directory, with no global MCP configuration, project AGENTS or unselected workspace Skills. Shell, image reading, multi-Agent, Apps, Memories and web search are disabled. Read-only sandboxing remains the actual file-write boundary: the installed model may still advertise built-in planning or patch tools, so eight MCP card tools must not be confused with Codex's entire built-in tool inventory. No model catalog override is introduced.

Source evidence is checked before admission, tool dispatch, evidence return and every buffered reply publication, including error/Stop paths. An individual MCP cancellation withdraws the native run lease and pending review and terminates the owned Codex process. The original Pi implementation and Claude's conversation-only grants remain distinct.

## Real provider and service acceptance

The actual installed Codex CLI ran through the actual Mac helper and configured shared service, using only one newly written, explicitly synthetic current card. A sparse isolated helper cache and selected-card grant avoided model admission of the imported archive. The new `card-insight` v1 instruction Skill was selected separately from tool permission.

- `tormie_notes_read`, `tormie_notes_terms` and `tormie_context_build` each returned a successful native receipt.
- The answer cited the actual record/version/text layer/hash/range, stated one inspected source, discussed a contradictory observation and disclosed that the context excerpt omitted evidence still available in the full original read. It did not generalize one invented card into a personal history.
- A subsequent actual Codex collection-save call reached `awaiting_approval`; decline returned a declined receipt without a save. A separately requested save waited again; approval returned a confirmed service collection at revision one. The exact source remained at its original version one.
- No Tormie account grant was enabled during these tests. Test setup belonged to a separate local Codex contact. No historical/private original was sent to either provider.

Real installed Codex plus shared-service acceptance establishes the current-card path. Library-scope positive/negative tests use a separate real local HTTP service with synthetic records; this report does not claim a real-provider whole-library archive review.

## Checks

- Before implementation, 51 affected existing CLI, capability, card-connection and shared-Tormie cases passed.
- Installed Codex CLI version: 0.161.0; its existing sign-in reports ChatGPT authentication.
- Final focused CLI, independent MCP process and actual local HTTP/CardConnection/CapabilityRuntime composition: 20 cases passed. The composition verifies a denied foreign read in selected scope, recovery with a permitted read, a permitted library read, decline saving zero, approval saving one, and unchanged originals.
- Skill validator and 21 affected Skill/card/Library checks passed. Independent fresh-context behavioral evaluations and source provenance are in [the Skill record](card-insight-skill-2026-11-12.md).
- Independent source review found and verified fixes for stale buffered replies, the default image-read entrance, cancelled requests retaining approval and startup Stop classification. No confirmed P1/P2 finding remained at final review.
- `npm run check` passed. The first `npm test` completed 980 cases: 972 passed, six failed, one cancelled and one existing environment skip. Failures included the integrated Web/Mac timeout and connection timeout-sensitive assertions. Both affected files were rerun unchanged under Node 22 with serial file execution: all 33 cases passed. A wholly green first full run is not claimed.
- A separate earlier expanded affected Mac run passed 75 cases and had three timeout/probe failures; the unchanged affected files passed all 14 cases on serial rerun.
- Full Mac suite under Node 22 with serial file execution: 482 cases, 472 passed and ten failed. One CLI assertion ran during the final cwd isolation edit with an earlier loaded implementation; the final CLI fixture passed afterwards. Other failures involved UI loading, Pi startup and the record filter. The unchanged five affected files were rerun: 48 of 52 passed. The remaining cases were one intermittent Devices load and three record-filter assertions.
- Devices A/B in identical disposable archive layouts, with the original six-second timeout: clean HEAD passed 2/2 and the final staged version passed 2/2. This did not reproduce a deterministic change-related failure; the original suite's load-timeout cause remains unassigned.
- Record-filter A/B under the same conditions: clean HEAD failed the same three cases as the final staged version. Both browsers fail the navigation-height assertion at `record-work-ui.test.mjs:44`; the final case waits for `.feed-local` at line 93. These baseline UI/test mismatches were not changed as part of the Codex work. Full-suite green is not claimed.
- The final packaged helper, after source isolation and cancellation fixes, again used the real installed Codex and configured shared service successfully. Exact read, bounded context and terms all produced confirmed receipts. The prior full real-provider run additionally confirmed decline and approve-save through the same native review.
- The standalone Mac preview was compiled and ad-hoc signed. Deep/strict signature verification passed. Eight owning runtime modules plus the full Skill matched final source byte for byte. The runtime is pinned to the tested Node 22 executable and an isolated test cache. A final `npm run check` and Skill validation passed.

## Delivery boundary

The deliverable is a separate local **Tormie Codex Insights Preview** Mac bundle, not replacement of the everyday installed application, a shared-service deployment or Apple distribution. Its Library contains `card-insight` v1 and a local testing Codex contact selects all eight card tools with current-card scope. No existing user Agent was silently granted broader access. Native window interaction was not exercised; actual provider acceptance used the packaged helper through its real HTTP surface.

A final independent live read at 22:16 Singapore time still found the original Tormie account grant disabled at generation zero and the same two earlier card runs without tool requests.

Private synthetic receipts and temporary acceptance scripts live outside Git. The first in-progress helper trial had no tools before server wiring; another cached trial correctly refused a changed materialized development Skill version. Final trials used a new isolated helper cache. These preliminary results are not counted as successful acceptance.

## Source references

- [Codex MCP configuration types](https://github.com/openai/codex/blob/main/codex-rs/config/src/mcp_types.rs) and [CLI configuration overrides](https://github.com/openai/codex/blob/main/codex-rs/utils/cli/src/config_override.rs); configuration behavior must also be verified against the actual installed binary.
- [Codex 0.161 feature defaults](https://github.com/openai/codex/blob/rust-v0.161.0/codex-rs/features/src/lib.rs) and [tool registration](https://github.com/openai/codex/blob/rust-v0.161.0/codex-rs/core/src/tools/spec_plan.rs) support the explicit built-in image/Agent restrictions and the read-only patch distinction.
- [Period-based journal insight instructions](https://github.com/adelaidasofia/claude-insights/blob/main/skills/insights/SKILL.md).
- [Hypothesis-led memo query strategy](https://github.com/Undertone0809/flomo-skills/blob/main/.agents/skills/flomo-insight/references/query-strategy.md).
