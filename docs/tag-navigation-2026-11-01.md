# Clickable tags and lightweight record scopes

The later Mac directory iteration is recorded in [quiet Tags](quiet-tags-2026-11-11.md); the evidence below remains dated historical evidence.

> Historical report recovered during the November 7 source integration. Its results describe the dated source and observed environment; fresh combined-source checks are recorded separately in `source-sync-2026-11-07.md`.
Date: November 1, 2026, Asia/Singapore. Status: local implementation; no private-service activation, TestFlight upload or archive import.

## Behavior

Record hashtags are quiet inline links in Web and SwiftUI. Activating a tag opens the existing reading surface with an explicit full-path scope and Clear/Back. Text search intersects that scope. Parent paths include slash descendants, while similarly named sibling paths remain separate. Filtering uses server pagination rather than only the currently cached page.

Web scoped reading hides the large capture card while preserving its draft node. Clearing restores the prior query, page and scroll position. Native scoped results remain separate from the accumulated account cache; offline/unsupported-service fallback is explicitly labeled cached-only. Tag actions do not invoke the card's expand/edit action.

Create/edit maintains tag membership without changing source words. Imported HTML and original tags remain preserved in their source snapshots. A rebuildable, account-owned navigation index includes older records without modifying those originals or revision hashes. URL fragments and incomplete preview tag fragments are not labels. No taxonomy history is consulted during a write-only capture.

## Verification evidence

- Initial service baseline: 20/20 Store and HTTP tests.
- Focused service checks after independent review: 33/33. Regression cases include scope case/slash boundaries, literal wildcard characters, legacy edit payloads, metadata-only edits, history isolation, index backfill/empty markers and source-space parent round trips.
- First complete Node/browser/server/tooling/importer/MCP suite: 346/346. Final post-review complete run passed **351/351**. `npm run check` and `git diff --check` also passed.
- Focused Chromium Web regressions: 36/36; WebKit tag regressions: 14/14.
- A real isolated local API and Chromium flow used 58 synthetic records: `#Work` scope 56 results over 50+6 pages; a keyword narrowed it to 28; Clear restored 58. Editing one record from `#Work` to `#Life` changed the old scope to 55 and the new scope to 1. Original version text/tags remained unchanged. Zero model runs and external requests were observed.
- Independent review found and led to regressions for stale Web pagination after Clear, pending search debounce, and old-session pagination. Five backend review issues were corrected before the final suite.
- Final native suite passed **413/413 Swift assertions across 23 groups plus 3/3 Python helper checks**. Final simulator build exited successfully. Dedicated tag checks include 13 parser and 17 scope assertions; native independent review fixes cover clipped preview tags, UTF-8 exact paths, cancellation cleanup and scope-only sync deletion.
- Synthetic screenshots were inspected at desktop and 320-pixel width. Long Unicode tag paths wrap; scope mode removes the capture card and keeps a clear return action.

## Known boundaries

A pre-existing WebKit compact-navigation test failed after rapid 1280-to-390 resize cycles. The same test was reproduced with the repository HEAD version of the navigation module, without modifying the working tree; tag-specific WebKit cases passed. This unrelated navigation behavior was preserved.

Native simulator interaction with synthetic data confirmed selecting `#Work/Project` returned 65 records without entering Edit or expanding the long card. Subsequent safe-area layout changes were built, but the last interactive visual recheck was blocked by the Mac lock screen. A CoreSimulator screenshot of the earlier process state was retained only as earlier evidence, not final layout acceptance. No unlock bypass was attempted.

Physical iPhone gestures, VoiceOver speech and production/private-service behavior of this new feature are not established by local browser, Foundation or simulator checks. Full tag rename/delete/merge and the three unused taxonomy entries in the supplied archive remain separate scope. The new archive was not imported.

## Design and implementation

[Design](superpowers/specs/2026-11-01-clickable-record-tags-design.md), [plan](superpowers/plans/2026-11-01-clickable-record-tags.md), and [API](api-v1.md).
