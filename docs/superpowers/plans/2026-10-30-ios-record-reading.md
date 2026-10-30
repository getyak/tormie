# Native Record Reading Implementation Plan

**Goal:** Smooth large-library reading and deliberate card actions.

**Architecture:** Prepare record sections on a background actor, publish only meaningful feed changes, render recyclable native List rows with leading swipe actions, and keep expansion local to the row. Reuse the existing exact-version reference and menu operations.

**Tech Stack:** SwiftUI / Observation / Foundation, iOS 26, current native tests and tag-driven TestFlight workflow; no new dependency.

**Spec:** `docs/superpowers/specs/2026-10-30-ios-record-reading-design.md`.

## Constraints and review focus

- English product copy; brand green; system motion; Reduce Motion and Dynamic Type.
- Synthetic data only in tests/screenshots/performance artifacts.
- Preserve originals, queue durability, exact reference versions and account isolation.
- Check short/long/multiline text, rapid reversals, paging/vertical swipe arbitration, calendar changes and data updates during processing.

## Tasks

- [x] Pin regression tests for no-op/replayed sync and immutable feed/source behavior. Capture a 4,515-record baseline.
- [x] Add background feed preparation, fast timestamp parsing and no-op merge/persistence guards. Test date ordering, calendar grouping and concurrent/account changes.
- [x] Replace record scroll content with native List sections. Add shared more/long-press actions, explicit leading quote action and six-line expandable text.
- [x] Build the Release simulator target. Verify reading, expand/collapse, right-swipe reference, short-card inactivity and accessibility actions with synthetic content.
- [ ] Review changes, run native/source checks, document timings and limits, then publish the next internal TestFlight version using a tag.
