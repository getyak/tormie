# Codex card tools and evidence-based insight

Status: implementation design for the owner's November 12 request. Local implementation and provider acceptance must be reported separately from installation or deployment.

## Intent and authorization

The owner requested the existing eight card tools in the Tormie Codex Agent, preserving selected-card/library scope and reviewed collection saves, followed by real insight verification. They also requested a reusable insight instruction Skill informed by the two sources below. Routine account work uses the verified dedicated test account and new synthetic records only. No private imported archive is admitted to models.

## Current behavior

The installed Mac's test account advertises card tools but Tormie's saved grant is disabled (generation zero). Its two completed local card runs have no tool receipts. Codex is a conversation-only isolated CLI adapter and rejects tool grants. Pi uses the native run-bound capability broker, frozen/current grant intersection, source validation and persisted exact-call approvals.

## Approach

Use an isolated Codex MCP stdio adapter to the same native capability broker. Expose only the selected tools from the built-in card connection. The broker remains the single executor and approval owner. Do not pass an account credential to Codex or reuse global Codex MCP configuration. This preserves the existing app and avoids duplicating card authorization in the general external-token MCP entry point. Enabling unrelated external services or file tools for Codex is outside this slice.

The alternate external-token MCP server already exposes card tools but would create a second credential and approval path; it is not selected. A new Codex-specific card executor would duplicate scope and save policy and is not selected.

## Runtime contract

- A fresh isolated CLI invocation receives this thread's explicit source snapshot, configured instructions and selected instruction Skills.
- An ephemeral MCP server advertises only selected tools among the eight card definitions, after broker validation. No global configuration, shell, file writes, apps, web search or unrelated MCP tools are enabled.
- Each request routes to CapabilityRuntime and CardConnection, retaining frozen/live scope intersection, exact versions, schema checks, account epoch, duplicate-call handling and service receipts.
- Validate admitted source context before model admission, before a tool dispatch and before returning evidence. Account changes, source deletion, revoked grants and stopped runs must prevent further calls and evidence reuse. Cancellation must stop the child and pending approvals; cleanup removes temporary runtime material.
- Read tools follow existing per-Agent automatic approvals. `tormie_collection_save` always waits for the exact existing UI review; model-supplied approval flags never create authority.
- Surface calls and outcomes through existing work-card receipts. A completed assistant answer alone does not establish tool use.
- Existing Codex Agents remain usable with their existing empty grants. Claude's conversation-only boundary is unchanged.

## Insight Skill

Create a versioned instruction Skill available in the existing Library and reusable as a normal SKILL.md artifact. Enabling instructions grants no tools. Do not overwrite user-authored or previously pinned Skill versions.

Use bounded discovery, a tentative hypothesis, targeted evidence and a deliberate counter-signal. Compare time windows only when dates and available coverage support the comparison. Distinguish retrieval candidates, inspected originals and cited evidence. Exact original versions must support material claims. Label interpretations and competing explanations, preserve disagreements and offer a small optional next step when useful. A single card supports a local reflection, not a claim about a person's long-term character.

The referenced daily-journal Skill supplies period review and proportionate output depth; its emotional ranking, diagnosis-like interpretation, invented personal-advisor voices and inference from missing entries are not adopted. The query strategy supplies hypothesis-led retrieval and counter-evidence; its unavailable summary CLI and automatic year-wide archive access are not adopted. Keep the instructions in English, with output following the user's language.

## Acceptance

1. Fresh metadata read confirms live test identity, current grant, and historical tool receipt names without exporting note bodies.
2. A real process boundary lists/calls selected card tools through Codex's configured MCP transport; unselected tools are absent and cross-card reads fail in selected scope.
3. The same read succeeds with an explicit library grant; source deletion and revocation prevent reuse.
4. Collection save waits for review; decline writes nothing; explicit approval saves the reviewed derived collection exactly once.
5. A real installed Codex analyzes only new synthetic evidence, emits actual tool receipts and cites exact sources. Provider errors are reported as blocked acceptance, never replaced by fake success.
6. Skill behavior is checked on weak evidence, contradictory notes and limited coverage; metadata validation alone is insufficient.
7. Run repository checks, shared tests and affected Mac tests. Preserve unrelated edits and do not claim installed delivery without a separate actual installation and readback.

## Sources

- https://github.com/adelaidasofia/claude-insights/blob/main/skills/insights/SKILL.md
- https://github.com/Undertone0809/flomo-skills/blob/main/.agents/skills/flomo-insight/references/query-strategy.md
- Codex CLI 0.161.0 local help and the official OpenAI Codex MCP/configuration documentation (record exact links with implementation).
