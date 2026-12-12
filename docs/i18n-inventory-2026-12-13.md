# Interface copy inventory

Date: 2026-12-13. Baseline: `main` at `4acc204a`. Reproduce with `npm run i18n:inventory` (`scripts/i18n-inventory.mjs`; `--json` for machine output, `--top N` for more files).

This inventory supports [the interface i18n design](superpowers/specs/2026-12-13-interface-i18n-design.md). It is a triage aid, not a gate result.

## How to read the numbers

The scanner counts quoted literals in product source that look like interface copy: literals containing CJK characters, literals containing two or more Latin words, and short capitalized labels. It skips imports and obvious paths, URLs and dotted identifiers, and it excludes test files from product surfaces.

The counts are **heuristic upper bounds**. They include model prompts, SQL fragments, fixture text, CSS-like tokens and identifiers that a person would never see. Triage decides the real number per surface; the design's requirement R2 is met only when the triaged baseline reaches zero.

## Product surfaces

| Surface | Files | Lines | CJK | Sentence-like | Short labels | Total |
| --- | --- | --- | --- | --- | --- | --- |
| Web | 90 | 24,148 | 29 | 2,993 | 742 | 3,764 |
| Mac prototype | 101 | 11,183 | 6 | 1,883 | 568 | 2,457 |
| iPhone | 98 | 33,479 | 12 | 2,063 | 734 | 2,809 |
| Apple Watch | 9 | 1,721 | 1 | 90 | 25 | 116 |
| Windows | 63 | 14,792 | 23 | 801 | 647 | 1,471 |
| Website | 37 | 4,258 | 15 | 363 | 62 | 440 |
| Service | 103 | 19,969 | 112 | 2,869 | 509 | 3,490 |
| Packages | 47 | 13,622 | 24 | 563 | 80 | 667 |

## Test suites

| Suite | Files | Lines | Total |
| --- | --- | --- | --- |
| `tests/` | 266 | 47,908 | 14,343 |
| Mac tests | 136 | 13,601 | 4,172 |
| iOS tests | 76 | 15,413 | 4,003 |
| Windows tests | 9 | 1,974 | 106 |

Test literals are fixtures and assertions, not interface copy, but they show how much of the suite selects English text: `tests/` and the Mac tests contain 820 `getByText(` usages across 114 files, and iOS tests contain 1,042 `XCTAssert` calls.

## Service faults

`fail(status, code, message)` appears at 1,292 call sites with 545 distinct codes across 68 files in `server/`. Each code is a candidate localization key; the wire contract already returns `{ error: { code, message, retryable } }`.

## Largest files per surface

| Surface | File | Candidates |
| --- | --- | --- |
| Web | `apps/web/workspace.mjs` | 302 |
| Web | `apps/web/account-conversation.mjs` | 259 |
| Web | `apps/web/workspace-conversations.mjs` | 233 |
| Mac | `apps/macos-prototype/web/app.mjs` | 734 |
| Mac | `apps/macos-prototype/server.mjs` | 345 |
| iPhone | `apps/ios/Tormie.swift` | 174 |
| iPhone | `apps/ios/LiveSheets.swift` | 168 |
| iPhone | `apps/ios/LiveWorkspace.swift` | 146 |
| Windows | `apps/windows/src/Tormie.Windows.App/Views/NotesPage.xaml` | 233 |
| Windows | `apps/windows/src/Tormie.Windows.App/App.xaml` | 185 |
| Website | `apps/website/src/playground/sample-replies.mjs` | 44 |
| Service | `server/connections.mjs` | 253 |
| Service | `server/http.mjs` | 250 |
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
