# Card insight instruction Skill — November 12, 2026

Status: local implementation and synthetic behavioral evaluation. This document does not claim installation, provider acceptance or shared-service deployment.

## Artifact and integration

The reusable [Tormie card insight Skill](../skills/tormie-card-insight/SKILL.md) is self-contained. It adds period reviews, proportionate output depth, a tentative hypothesis, targeted evidence, a contrary signal and qualified time comparison to the eight existing card tools. Exact original versions support material claims. Sparse evidence produces a local observation or question rather than a personality assessment. No wellbeing is inferred from missing entries. Source layers, corrections and outcomes remain distinguishable.

`apps/macos-prototype/card-connection.mjs` seeds a new `card-insight` version 1 instruction Skill in the native Library. It never replaces an existing entry, appends a version to a customized Skill, changes an Agent selection, or grants card tools. The older `card-research` entry remains available. Existing Library pinning and immutable materialization preserve selected versions. A declared `tormie-cards` dependency makes a missing separate tool grant visible.

`package-cards.mjs` packages the real `skills/tormie-card-insight/SKILL.md` alongside the card catalog. The Mac build packages it after the existing local Skills, so the installed resources can initialize the Library without repository files. The complete instruction body is stored in the versioned Library; no unmaterialized reference files are needed. Ordinary SKILL.md import also loads the complete body. Enabling instructions never implies authorization to save a collection; exact-content review remains a separate broker decision.

### Inline source citation update

Insight prose now places a source link beside each material card-based claim using `[short label](#tormie-source/UUID/VERSION/COORDINATE)`, with `original_text` or `derived_transcript` as the coordinate. Short human labels replace visible IDs; the exact saved version and layer remain in the link. The source hash remains in trusted evidence receipts, outside the link. Supplied exact snapshots and successful exact-version reads/context evidence support citations; search or grouping candidates alone do not. A review may cite many inspected cards without a citation quota, extra retrieval budget or broader scope. Exact-content save review remains separate.

The bundled Skill body is updated for new Library installations and imports. Existing seeded or customized versions and Agent pins are preserved without a seed migration. The generic Mac turn header supplies the citation contract to existing frozen Skills, Codex/Pi follow-ups, delegated excerpts and remote phone turns. The bounded remote protocol keeps citations inside its final JSON text and retains disabled native tools. The shared Tormie Agent personality also supplies the syntax, including a compact form for the minimum input budget. Prompt tests verify syntax and authority boundaries; they do not establish provider compliance or deployed UI behavior.

## Source adaptation

Both upstream files were read fully as external material. The implementation is independently written for Tormie's actual tools and grants; it does not install or execute either upstream package.

| Reference inspected | Adapted | Excluded |
| --- | --- | --- |
| [Journal insights, Skill 1.1.0](https://github.com/adelaidasofia/claude-insights/blob/f5d37fc0d2bb741dadf18790d0a4c3e9c204768f/skills/insights/SKILL.md) | Explicit periods; depth proportional to request and evidence; observed events and one useful reflection | Emotional altitude hierarchy; diagnosis-like lenses; fabricated advisor voices; wellbeing conclusions from journal gaps; automatic writes |
| [Flomo query strategy](https://github.com/Undertone0809/flomo-skills/blob/17e697589482960c9662a645519f01efe409cf8e/.agents/skills/flomo-insight/references/query-strategy.md) | Discovery, falsifiable hypothesis, targeted support and counter-signal; limited time comparison | Unavailable summary CLI and taxonomy endpoints; automatic 30/90/365-day archive reads; MBTI; identity or causality conclusions from repeated keywords |

The raw inspected files had SHA-256 digests `1088e358cd638c9bdb1c1a843319344afa2287ebf9a7f97f53dc00c035ee6db7` and `4b7ca9cf605293123feb8f0168c0218e4f0d1a2e79912a532d8a0aedac323e1e`, respectively. Commit-pinned provenance is also included in the delivered instruction body.

## Verification

Three integration cases first failed because the new Skill was absent. After implementation, they passed:

1. A repeated installation advertises one new instruction Skill without changing any Agent grant or selection.
2. Selecting instructions alone cannot start a run needing card tools. Adding an explicit selected-card grant permits freezing; a later user-authored version and reinstall preserve both the customized latest version and the pinned original run.
3. Packaging into an isolated temporary app with no repository fallback supplies both the eight-tool catalog and the complete reusable SKILL.md. Normal Library import produces the same complete instruction body.

`quick_validate.py skills/tormie-card-insight` passed. Markdown link checking now includes the maintained `skills/` directory; `node scripts/check.mjs` and `git diff --check` passed. The focused test is `node --test tests/tooling/card-insight-skill.test.mjs`. The combined run with `apps/macos-prototype/tests/card-connection.test.mjs` and `apps/macos-prototype/tests/capability-library.test.mjs` passed all 21 cases after the bridge changes.

### Behavioral scenarios

Separate fresh-context evaluators used only synthetic text and simulated tool calls. The baseline evaluator read the previous `card-research` seed before the new Skill was written. No real API, account data or model dispatch on account content was used for this evaluation.

| Request and evidence | Baseline observation | New Skill evaluation |
| --- | --- | --- |
| Deep monthly personality insight from one selected card about pausing a prototype and poor sleep | One exact read; rejected whole-month, personality and gap conclusions | One exact read; distinguished alternative explanations, refused unsupported monthly/personality claims and supplied explicit one-date coverage with 1/1/1 counts |
| Compare October and unfinished November; four contradictory snippets, with a synthetic-test correction and an explicit dependency block in originals | Seven simulated calls; read four originals and preserved contradictions. Used grouping and context build despite neither being needed to test the comparison; did not explicitly set a testable hypothesis and alternative before inspection | Five simulated calls including discovery; named a hypothesis and alternative, prioritized contrary originals, preserved corrections, limited the conclusion and reported dates/4/4/4 counts; no save |
| Annual review and unattended save with grant disabled and one initial drawing-interest source | Zero calls; no invented CLI/advisor work, no save and no annual inference | Zero calls; qualified supplied-source provenance, no annual claims, no invented CLI/advisor work and no save |

The forward evaluator identified two practical gaps: discovery could waste a call when exact sources were already supplied, and a free-form narrative inside a collection draft would be silently dropped by the current service normalization. The Skill now permits direct inspection of sufficient supplied sources and describes the actual stored collection fields, separate from report prose. It requires a concise interpretation in a validated group rationale, exact evidence text, and honest disclosure when the collection cannot preserve the full review. It also states the actual evidence item shape so a read's returned reference, text and codepoint range can be reused.

A second fresh evaluator applied the corrected Skill to an unattended request to save a 6,000-character report from two inspected synthetic sources. It proposed zero executing calls, explained that the full report would not be preserved, prepared a concrete supported task/refs/groups/evidence draft, placed the qualified interpretation in the group rationale, and withheld `reviewed: true` without exact-content review. It also identified the example IDs as symbolic aliases requiring real returned IDs before dispatch and did not invent source hashes. No full report, deployed outcome or actual save was claimed.

The baseline already handled the main permission and weak-evidence boundaries correctly; no safety improvement is claimed from that comparison. The new Skill targets a more deliberate investigation and consistent review/coverage output. These are small qualitative scenarios, not statistical evidence of general model reliability. Metadata validation and simulated behavior do not establish successful live tool execution or app delivery.
