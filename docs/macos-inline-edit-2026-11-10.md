# Mac in-place note editing and pinned capture

Implemented from the owner's flomo reference. The [design](superpowers/specs/2026-11-10-macos-inline-edit-design.md) supersedes whole-pane capture scrolling with a pinned capture viewport and independent note scrolling. The [plan](superpowers/plans/2026-11-10-macos-inline-edit.md) records scope and checks.

Double-clicking ordinary card text or choosing Edit embeds a native textarea in that same card. The card retains its width, timestamp, media and source-linked Agent work. Single-click text selection, links and media retain their normal actions. Cancel and Command-Return are available; editing does not invite an Agent. Save retains expected-version checks and earlier immutable originals. Unchanged keyboard saves are inert. Long edits reflow when the window or sidebar width changes.

The top capture remains reachable while notes scroll below it. Its document grows naturally inside an available-window viewport; long drafts do not displace the whole reading surface. All notes/Saved notes/loaded-count headings are removed. Search remains in the capture toolbar. Quick note restores a stable reading anchor across intermediate compact-to-wide geometry, then resumes normal tracking when the user reads or scrolls.

## Draft and source protection

Unsent signed-in edits reuse the existing canonical account-record-edit draft format, independent of top capture. Restoration is read-only until the canonical value is known, with explicit retry after failure. Cancel while the value is unknown closes the editor without deleting the unseen draft. Save and cancel remove only their own canonical draft key, compared atomically by the local store; another editor's newer draft survives. Older callers can still use unconditional removal.

Beginning IME composition counts as new authoring, including the interval before its first input. A save acknowledgement or storage cleanup cannot remove that composing node. Text written during a delayed save or cleanup remains unsent in its editor. Workspace/generation changes redact the old editor and retire callbacks. If an original disappears, every affected unsent edit retains a recovery entry instead of becoming unreachable. Conflicts retain the draft and require a deliberate new-version action; their source disclosure remains open while editing continues.

## Verification

- `npm run check` passed, including local resource paths and guidance.
- `npm test`: 672 passed, zero failures; one existing private-overlay test skipped because its exact resident source is unavailable.
- Complete Mac suite after the review fix pass: 302 passed, zero failures/skips. A final targeted run after the loading-cancel guard passed 49/49, including both new cancel regressions; an independent repeated delayed Quick note/resize check passed 2/2.
- The initial full Mac run had one reading-position timeout. The transition now retains its return anchor through delayed geometry rather than recording an intermediate compact position. The delayed-resize regression and final full suite passed afterward.
- New actual-entry tests cover double-click/menu edit, exact Unicode/Markdown, independent capture, native undo and backward selection, composition, delayed/failed/conflicting saves, two byte-identical notes with different IDs/versions, draft restoration, account retirement, resize, orphan recovery, and canonical-store concurrency. Review regressions were observed failing before their fixes; atomic conditional removal also has a store/restart regression.
- An isolated real service and helper passed signed-in draft restoration, new-version editing and conditional cleanup against a different canonical writer in Chromium and WebKit. Synthetic wide, inline, long-writing, rail and narrow screenshots were inspected. No model run was created.
- Actual isolated AppKit/WKWebView acceptance verified double-click entry, Cancel, Unicode/multiline input, Command-Return saving in the same card and an independent top-capture draft. The final source was separately reopened and its native edit/save flow verified again. Paste and synthetic composition-event checks do not establish physical IME-candidate behavior across input methods.

Fresh review found three P1 and four P2 issues, all fixed in one verified pass. The two actionable minor findings were also addressed. No finding is parked. The earlier review run is not claimed as a clean initial release.

## Local update and boundaries

The existing local Mac app was backed up, updated and reopened. Its runtime and secure Keychain helper matched the backup byte-for-byte; the data directory was retained. The same verified dedicated identity restored automatically and reported synchronized. Eight changed frontend resources, the static helper and the conditional draft-store implementation matched the delivered source. The nested bundle signature passed strict verification.

All acceptance data is synthetic. No private archive content or credentials entered fixtures, logs or screenshots. No provider permission, account binding, public service deployment, iOS/TestFlight distribution or paid CI change is included. Shared source/version APIs retain their existing semantics; this record does not claim a new Web/iOS presentation release. Hosted checks remain subject to the existing zero-spend Actions budget; local evidence above is independent.
