# Agent-native knowledge CLI implementation plan

> **For agentic workers:** Use superpowers:executing-plans; implement in this session and obtain one independent whole-branch review.

**Goal:** Let terminal-capable Agents discover and retrieve exact Tormie knowledge, transient context and eligible curated Memory.

**Architecture:** Adapt existing shared card tools and Agent Space reads through the existing scoped HTTP client. Share dependency-free card schemas with the server; keep command discovery offline and project Memory separately.

**Tech Stack:** Existing Node 22 ESM, JSON Schema and node:test; no new dependencies.

**Spec:** [Design](../specs/2026-11-14-agent-knowledge-cli-design.md).

## Global constraints

- English-first product text; original records remain intact.
- No automatic model/ASR, permissions expansion, credential files or public deployment.
- Preserve existing CLI compatibility and server tool schemas.
- Use synthetic isolated accounts and managed external artifacts.

## Review focus

- Unknown or conflicting arguments must fail before effects.
- Account expectations, tokens, service origin and Agent grant must not silently change targets.
- Memory revocation and deleted sources must not remain usable through cursors or exact reads.
- Unicode and output-size limits must retain executable continuation metadata.
- Unsupported deployment capabilities must fail honestly rather than silently fall back.

## Task 1: Discovery and shared schemas

Files: `packages/knowledge/card-schema.mjs`, `server/card-tools.mjs`, `packages/cli/catalog.mjs`, `packages/cli/index.mjs`, `tests/integration/agent-knowledge-cli.test.mjs`.

- [ ] Write and run failing offline help/schema and invalid-argument subprocess tests.
- [ ] Move existing card definitions unchanged into dependency-free shared schema exports; add command discovery and safe parser.
- [ ] Verify help stays offline and existing CLI contracts pass.

## Task 2: Knowledge and context

Files: `packages/cli/knowledge.mjs`, `packages/cli/client.mjs`, integration tests.

- [ ] Write failing synthetic HTTP tests for rich search, exact read, scope/owner rejection and bounded context.
- [ ] Add schema-validated adapters and explicit identity pinning; build context through existing tools.
- [ ] Verify returned references and continuations against actual originals, not fixture-generated answers.

## Task 3: Curated Memory

Files: `packages/cli/memory.mjs`, catalog, integration tests.

- [ ] Write failing tests for enabled/source-valid Memory, revision mismatch, cursor staleness and Unicode continuation.
- [ ] Add read-only projection and bounded results with exact source/provenance metadata; optionally compose into context.
- [ ] Verify revoked/missing scopes and deleted sources cannot return stale Memory.

## Task 4: Installation, guidance and delivery

Files: `scripts/install-cli.mjs`, `package.json`, CLI README, `skills/tormie-cli/SKILL.md`, delivery evidence.

- [ ] Test installation in an isolated directory, existing-target protection and executable invocation outside the repository.
- [ ] Document scope setup, protected environment use, concrete workflows and actual capability limits.
- [ ] Run `npm run check`, `npm test`, independent review, applicable CI; create linked PR and merge after gates.
- [ ] Install reviewed CLI locally, verify offline discovery and synthetic end-to-end use, update/read back GET-541.

Ruling: implement within the owner's existing autonomous-work authorization rather than adding another design approval round. The prior recommendation was accepted; all detailed interface choices remain identified as engineering defaults.
