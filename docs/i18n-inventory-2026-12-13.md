# Interface copy inventory

Date: 2026-12-13. Baseline: `main` at `7a5582ee`. Run `npm run i18n:inventory` on this revision (including the inventory regression test) (`scripts/i18n-inventory.mjs`; `--json` for machine output, `--top N` for more files).

This inventory supports [the interface i18n design](superpowers/specs/2026-12-13-interface-i18n-design.md). It is a triage aid, not a gate result.

## How to read the numbers

The scanner counts quoted literals in product source that look like interface copy: literals containing CJK characters, literals containing two or more Latin words, and short capitalized labels. It skips imports and obvious paths, URLs and dotted identifiers, and it excludes test files from product surfaces.

The counts are **heuristic estimates**. They include model prompts, SQL fragments, fixture text, CSS-like tokens and identifiers that a person would never see. They also miss plain HTML and JSX text, multiline literals and computed strings. A zero count cannot establish R2. Counts use tracked files with their working-tree contents.

## Product surfaces

| Surface | Files | Lines | CJK | Sentence-like | Short labels | Total |
| --- | --- | --- | --- | --- | --- | --- |
| Web | 97 | 25,064 | 60 | 3,107 | 795 | 3,962 |
| Mac prototype | 118 | 14,423 | 6 | 2,099 | 652 | 2,757 |
| iPhone | 98 | 33,658 | 18 | 2,072 | 736 | 2,826 |
| Apple Watch | 9 | 1,721 | 1 | 90 | 25 | 116 |
| Windows | 54 | 12,840 | 3 | 744 | 619 | 1,366 |
| Website | 35 | 3,436 | 15 | 346 | 60 | 421 |
| Service | 103 | 20,079 | 115 | 2,868 | 494 | 3,477 |
| Packages | 47 | 13,622 | 24 | 563 | 80 | 667 |

## Test suites

| Suite | Files | Lines | Total |
| --- | --- | --- | --- |
| `tests/` | 267 | 48,397 | 14,474 |
| Mac tests | 141 | 14,153 | 4,224 |
| iOS tests | 76 | 15,427 | 4,019 |
| Watch tests | 6 | 638 | 86 |
| Website tests | 9 | 1,066 | 166 |
| Windows tests | 9 | 1,974 | 106 |

Test literals are fixtures and assertions, not interface copy, but they show how much of the suite selects English text: `tests/` and the Mac tests contain 833 `getByText(` usages across 96 files, and iOS tests contain 1,045 `XCTAssert` calls.

## Service faults

The scanner finds 1,299 matches with 546 distinct codes in `server/` for numeric statuses and single-quoted literal codes. This excludes computed statuses such as the one in `server/link-import.mjs` and dynamic codes. Each code is a candidate localization key; the wire contract already returns `{ error: { code, message, retryable } }`.

## Largest files per surface

| Surface | File | Candidates |
| --- | --- | --- |
| Web | `apps/web/workspace.mjs` | 302 |
| Web | `apps/web/account-conversation.mjs` | 286 |
| Web | `apps/web/workspace-conversations.mjs` | 233 |
| Mac | `apps/macos-prototype/web/app.mjs` | 734 |
| Mac | `apps/macos-prototype/server.mjs` | 347 |
| iPhone | `apps/ios/Tormie.swift` | 174 |
| iPhone | `apps/ios/LiveSheets.swift` | 179 |
| iPhone | `apps/ios/LiveWorkspace.swift` | 146 |
| Windows | `apps/windows/src/Tormie.Windows.App/Views/NotesPage.xaml` | 233 |
| Windows | `apps/windows/src/Tormie.Windows.App/App.xaml` | 185 |
| Website | `apps/website/src/playground/sample-replies.mjs` | 44 |
| Service | `server/connections.mjs` | 253 |
| Service | `server/http.mjs` | 252 |
| Packages | `packages/cli-rs/src/cli.rs` | 75 |

## What the scanner does not cover

- Strings assembled at runtime from fragments, including server prompts and tool descriptions.
- Copy inside images, share-card templates rendered as graphics, and App Store or Microsoft Store listings.
- Permission strings in `Info.plist` files, which are not source literals.
- Dynamic text produced by the service, such as fault messages built from variables.

## Triage rules for the migration

1. A literal is interface copy when a person can see it in a client surface.
2. Prompts, tool descriptions and model instructions stay English and are excluded explicitly.
3. Test fixtures and assertions are excluded from product baselines but must pin `en` unless a test targets another locale.
4. Anything ambiguous is triaged by a person, not by the scanner.
