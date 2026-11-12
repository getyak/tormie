# Agent mentions and card research tools implementation

Spec: `docs/superpowers/specs/2026-11-10-agent-mentions-card-tools-design.md`.
Owner approved implementation on November 10, 2026.

## Constraints

Preserve originals and frozen revisions. No historical embedding/model/index job. Use synthetic content for tests and native acceptance. Keep eight-call cloud limits, 4,000-byte structural evidence envelopes and account/Agent scope checks. Do not deploy over the service's unrelated resident overlay.

## Tasks

1. Shared evidence core: implement eight tools in `server/card-tools.mjs`, owned date/tag/literal queries, exact-version reads, deterministic terms, expanded related search, temporary groups/context and revisioned/idempotent derivative collections. Add synthetic boundary tests. Interface: `new CardTools(store)`; `execute(user, name, args, {scope, budget, key, runId})`; exports `cardToolDefinitions` and `CARD_TOOL_NAMES`. Scope `{kind:'library'}` or `{kind:'selected',refs:[{record_id,version}]}`. Defaults deny. Results JSON <= budget default 4000. Store changes isolated to new module/new tables or tightly scoped query helper.
2. Structured mentions: authored composer picker and frozen validated routing metadata; pure mention helper shared browser/server, Markdown/IME/paste guards, independent recipients and same-source Agent thread routing. Add focused tests. Root integrates server admission.
3. Adapters and authority: service HTTP/MCP wrap the same core; first-party cloud registry/policy; Mac Library first-party cards connection, frozen/live tool scopes and run-bound local broker. Card research instruction Skill. No general credential to Pi. Source/collection inspection and explicit save in quiet UI.
4. Verification and delivery: run focused and full suites, native build/package; synthetic Mac flow and real local Pi if available; fresh whole-change review, fix concrete findings, document actual evidence and remaining limits, commit.

## Verification

Test owner isolation, deletion/revocation, historic versions after edits, IANA timezone/DST half-open dates, Unicode offsets, cursor accuracy after structural shrinking, no fabricated semantic coverage, conflicting originals remain distinct, grouping validation, context budgets and collection retry/revision conflicts. Mention selection is explicit and sends only on action. No text parsing from imported notes or Agent results.
