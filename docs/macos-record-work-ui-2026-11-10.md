# macOS record work UI — November 10, 2026

Implemented on the newer Mac baseline `8535bbe`, in `codex/macos-quiet-ui-20261110`. This changes `apps/macos-prototype`, the AppKit/WKWebView client. The earlier Web redesign remains isolated and is not part of this change. See the [design](superpowers/specs/2026-11-10-macos-record-work-ui.md) and [implementation plan](superpowers/plans/2026-11-10-macos-record-work-ui.md).

## Result

The capture surface keeps one Save action, its existing optional receiving choice, live Markdown editor and native window behavior. Formatting tools, receiving choices, dates, synchronization and Agent identity have clearer contrast and type sizes. The normal empty Save state remains disabled.

Processed notes group the latest relevant work for every Agent beneath their source. Current-version work is preferred; active older-version work remains visible and is labeled. Recency follows runs across reused threads. Plain notes have no Agent area. Status, activity, partial output and next actions use existing evidence and permissions.

Long outputs gain Read result, an independent full reader with Inspect source and Continue discussion. The frozen source version remains separate from the interpretation. New threads retain source-layer provenance, including supported legacy iOS audio transcripts. Historical unknown layers use Source text. Forwarding an earlier source preserves its thread's coordinate rather than inferring it from the current note.

Opening or inspecting does not send a message, dispatch work or change the writing draft. Background edits retain an unchanged result reader's DOM, focus and scroll. Escape restores focus to the result entrance. Discussion, retries and tool approvals keep their existing explicit actions.

## Verification

- Mac prototype suite: 162 passed, zero failures. Includes Chromium and WebKit interaction checks, latest Agent work, active older sources, transcript provenance, editor retention, synchronization during reading and 380×280 capture controls.
- Repository checks: `npm run check` passed; `npm test` passed 511 checks, with one existing owner-private resident-overlay check skipped.
- Native AppKit/WebKit bundle and Keychain helper compiled with `build.sh`; ad-hoc signature verified with `codesign --verify --deep --strict`.
- Focused independent review identified three P2 issues. Latest-run selection, reader continuity and legacy transcript provenance were corrected and re-reviewed with no remaining actionable findings.
- Actual native window inspection confirmed the note surface, multiple Agent results, full reader and exact source in an independent synthetic workspace. Final packaged-window and Quick note checks are pending a Mac unlock.

The separate UI preview contains explicitly synthetic notes and a local simulated Pi fixture. It uses a separate bundle identifier and data directory. It does not sign in, call a model or alter the existing installed App. Provider behavior and live account synchronization were not revalidated by this visual change. No shared API/database, iPhone client, DNS or deployment changes are included.
