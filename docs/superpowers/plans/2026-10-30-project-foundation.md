# Tormie Foundation Implementation Plan

> Historical record, recovered November 8, 2026. This document preserves its original dated plan or delivery claims. Tasks, architecture assumptions and verification counts below describe that earlier iteration; the [current decisions](../../decisions.md) and current implementation take precedence.

> **For agentic workers:** Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task by task. Scope follows the owner's direct initialization and migration request.

**Goal:** Make Tormie's latest local prototypes runnable from an organized repository with a coherent brand and clear implementation boundaries.

**Architecture:** Keep browser and SwiftUI prototypes independent under `apps/`. Share design rules and proposed contracts as files, with no backend or deployment commitment.

**Tech stack:** Existing HTML, CSS, JavaScript and SwiftUI; Node built-ins for local development tooling; pinned Playwright for browser checks and Python jsonschema for proposal validation only.

**Spec:** `docs/superpowers/specs/2026-10-30-project-foundation-design.md`.

## Global constraints

- English-first product and repository copy; preserved source quotes may remain in their original language when identified.
- Preserve records, versions and reference context; references do not send messages.
- Synthetic demo data only; no browser/simulator data, credentials or private exports.
- Framework, database, hosting, license and final character remain open.
- Every completion claim needs checks from the migrated paths.

## Review focus

- Relative assets, service-worker scope and test paths after relocation.
- An old storage namespace must not read unrelated earlier prototype records.
- English text expansion at narrow widths and accessible control names.
- A reference to an older version must still show that version after an edit.
- Native builds must not require the original visualization directory or copied binaries.

## Task 1: Migrate runnable prototypes and proposed contracts

Files: `apps/web/*`, `apps/ios/*`, `contracts/*`, `docs/migration.md`.

- [x] Inventory and allowlist the latest source files; record source checksums outside private source paths.
- [x] Migrate the Web v3 runtime, use Tormie naming, English UI and isolated storage; adapt meaningful interaction checks.
- [x] Migrate native v8 source, tests and portable build commands, with a separate Tormie prototype identity.
- [x] Copy only reviewed synthetic assets and proposal contracts; retain provenance and implementation caveats.
- [x] Run browser checks, native core tests, contract checks and an available simulator build from the destination.

## Task 2: Make the foundation usable for future work

Files: `DESIGN.md`, `CLAUDE.md`, `design/*`, `package.json`, `scripts/*`, repository documents.

- [x] Write the brand and design system using the design-consultation template and actual prototype evidence.
- [x] Add shared tokens, a brand specimen and concise guidance for future work.
- [x] Add local startup, source checks and meaningful test commands without runtime dependencies.
- [x] Update README, setup, product status and decisions to distinguish prototypes, proposals and production gaps.
- [x] Review fresh desktop and narrow-screen output; run independent review and correct actionable findings.

## Completion evidence

See `docs/verification.md` for fresh checks and remaining limits. Independent review findings were corrected with original-whitespace and cited-snapshot regressions. Changes remain local and uncommitted; no external workspace or deployment operation was requested as part of the source migration.
