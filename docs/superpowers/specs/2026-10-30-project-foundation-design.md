# Tormie project foundation and prototype migration

> Historical record, recovered November 8, 2026. This document preserves its original dated plan or delivery claims. Tasks, architecture assumptions and verification counts below describe that earlier iteration; the [current decisions](../../decisions.md) and current implementation take precedence.

Status: implementation brief for the owner's initialization and migration request. Layout, tooling and visual details below are agent-selected working defaults; they are not claims of separate owner approval.

## Intent and constraints

Bring the latest local Web and iOS explorations into the Tormie repository, make them reproducible, and give future work a clear brand and collaboration baseline. Preserve source records, versions and reference context. Keep prototype behavior visibly separate from real AI, recording, upload and sync.

The product name, domain and English-speaking audience are confirmed in `docs/decisions.md`. The character, production framework, storage, hosting and application license remain open. Do not import browser data, simulator data, credentials, private exports, generated build products or historical validation reports as current evidence.

## Approaches

1. **Selected: migrate the latest prototypes with a lightweight multi-platform layout.** Retain plain browser code and native SwiftUI; add development commands, portable tests, shared design tokens and source provenance. This preserves useful interaction work without choosing production infrastructure.
2. Adopt a full-stack starter now. This would add application, persistence and hosting decisions before their requirements are resolved. Defer it.
3. Copy every historical exploration into the repository. This would mix obsolete names, duplicated code and private work artifacts with the current baseline. Keep historical work at its source instead.

## Project and design template

Use `apps/web/`, `apps/ios/`, `design/`, `contracts/`, `scripts/` and `docs/`. Only create directories that contain useful source. `AGENTS.md` remains the shared instruction source; `CLAUDE.md` points to it and records actual development commands. `DESIGN.md` follows the design-consultation structure, adapted to a personal record workspace rather than a business dashboard.

The selected visual direction is a quiet, white, typographic workspace: dense original records, gray surfaces, dark text, subdued green focus and a nearby conversation. A more expressive character-led direction was considered, but would resolve the currently open character decision and compete with the records. Typography follows the existing platform conventions; any new font or mark is a proposal until embodied and checked. Brand copy is brief and concrete. Capture and conversation remain separate actions.

## Migration scope

- Web: the final `01-web/v3` runtime files only, with current Tormie naming, English interface copy and synthetic examples. Preserve source identity, version history, reference behavior, browser-local file storage and offline cache behavior. Use a fresh Tormie storage namespace; copying code does not copy browser records.
- iOS: `03-ios/native-v8` Swift sources, tests, build scripts and reviewed synthetic resources only. Use Tormie naming and a separate prototype application identity. Do not import simulator state or signing settings.
- Architecture: schema and synthetic event examples may live under `contracts/` as proposals, with a validator and an explicit status. They are not an API server or database migration.
- Brand: source-controlled tokens and guidance, plus a locally viewable brand specimen. No final animal mascot, domain administration or publishing.

## Acceptance

Run migrated core tests, browser interaction checks and available simulator builds from the new paths. Check record capture versus conversation sending, reference reuse, source versions, file round-trip, narrow layout and honest simulation labels. Report new evidence separately from historical handoff claims. Fresh screenshots are local review artifacts. Document all skipped checks and remaining prototype limitations.
