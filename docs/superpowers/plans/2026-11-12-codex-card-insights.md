# Codex Card Insights Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Connect the eight existing card tools to Codex under existing grants and review, and supply an evidence-based insight Skill.

**Architecture:** An ephemeral MCP process forwards selected card tool calls to the native run-bound broker. Existing service execution, saved approvals and exact-source validation remain authoritative. A versioned Library instruction Skill guides bounded research without expanding permission.

**Tech Stack:** Node 22+, existing MCP SDK 1.32.2, installed Codex CLI 0.161.0, existing Mac helper and shared API.

**Spec:** ../specs/2026-11-12-codex-card-insights-design.md

## Global Constraints

- Only the existing eight card tools may be enabled for Codex in this slice.
- Preserve selected/library scope, original versions, account identity and exact-call save review.
- Credentials and raw/private data stay outside Git and output logs. Provider tests use new synthetic data.
- Preserve unrelated checkout changes; all implementation uses the dedicated worktree.

## Review Focus

- A denied or revoked grant cannot become an exposed callable tool.
- A model-supplied reviewed/approved field cannot bypass the UI's save decision.
- Cancellation, timeout and account switching cannot leave an executable child or pending authority.
- Evidence must remain valid when the result is returned, including historical references from prior turns.
- Installing a new Skill version must not replace customized or pinned old instructions.

### Task 1: Codex MCP bridge and grants

**Files:** `apps/macos-prototype/cli-harness.mjs`, a focused Codex bridge module, `server.mjs`, `capability-library.mjs`, relevant capability UI, packaging and process integration tests.

**Interfaces:** Consume the existing `{operation,runId,connectionId,name,arguments,callId}` broker protocol and return normal MCP tool results. Preserve the existing CLIHarness message events. Advertise only the frozen/current selected card definitions.

- [x] Add failing process and permission tests for discovery, actual broker calls, selected scope, revocation, save approval and cancellation.
- [x] Implement isolated MCP startup/configuration and Codex-only card grants; retain Claude limitations.
- [x] Run focused tests and package-resource checks; document official protocol references.

### Task 2: Insight instruction Skill

**Files:** A discoverable `skills/tormie-card-insight/SKILL.md` with focused references as needed; versioned Library installation/packaging; meaningful Skill behavior evidence.

**Interfaces:** Reuse Library instruction Skills and selectedSkillInstructions, without granting tools or rewriting user versions.

- [x] Read both owner-provided sources and exercise baseline weak/contradictory-evidence scenarios.
- [x] Write the Tormie-specific instruction Skill and safe versioned Library exposure.
- [x] Validate discovery metadata and independently exercise the same scenarios with instructions.

### Task 3: Live acceptance and review

**Files:** Dated verification record in `docs/`; synthetic runtime evidence outside Git.

- [x] Finish metadata-only current Tormie grant/receipt audit.
- [x] Verify real Codex insight through the same broker against synthetic notes on the actual intended service, retaining explicit narrow scope.
- [x] Verify decline/approve and scope failure with meaningful process tests; do not silently grant a full imported library.
- [x] Run `npm run check`, `npm test`, Mac suite and independent review. Record actual results and unresolved distribution limits.
- [x] Commit only in-scope implementation and evidence documentation.
