# Mac fluid writing and navigation acceptance

This iteration follows the owner's flomo writing and Grok Bot navigation references. It changes Mac presentation and interaction; shared source, account, receiving rules and provider authority retain their existing contracts. See the [design](superpowers/specs/2026-11-10-macos-fluid-writing-sidebar.md) and [implementation plan](superpowers/plans/2026-11-10-macos-fluid-writing-sidebar.md).

## Result

The note pane uses the available window width. The retained live Markdown editor and raw source expand and shrink with their content, without a maximum writing height. The whole pane scrolls and the writing tools remain reachable at its lower edge. Focus has a crisp green boundary; Save is an arrow with an accessible name describing the actual receiving mode. Long originals open completely by default and can still be collapsed deliberately. Reading anchors survive synchronized additions. Returning from Quick note to a previously scrolled feed restores reading focus.

The desktop sidebar can be dragged from 180 to 360 pixels. Dragging below 168 pixels stores a 60-pixel icon rail; the last expanded width is retained. Hover or keyboard focus reveals an overlay at that width without shifting the content. Below 700 pixels, navigation uses an explicit drawer. The account footer remains outside the navigation scroller. Local storage contains only the width and collapsed preference, with malformed values rejected. Interrupted drags and ownership changes cannot commit retired geometry.

Tormie's existing artwork remains. Personal Agents use original, stable SVG shapes rather than name initials. Names, truthful account/local context and real work status remain readable. Hover motion is brief and disabled by reduced-motion preferences; no animation implies work is occurring.

## Evidence and limits

- `npm run check` passed. `npm test`: 672 passed, zero failures; one existing private-overlay test skipped because its exact resident source is unavailable.
- Complete serialized Mac suite: 267 passed, zero failures or skips. It includes native source-window lifecycle and export tests.
- Actual application/Vditor integration: 23 passed across Chromium and WebKit, covering natural live/raw growth, backward selection, retained editor through drag and sync, full-width resizing, full saved originals, deliberate collapse, reading anchors, Quick note, and short/narrow navigation/footer behavior.
- Final integration-fix regression: 68 passed initially and 57 related checks passed after completing the remaining sidebar focus controls, with both engines. Separate focus checks passed 2/2. Earlier isolated startup attempts intermittently failed before those control steps; the final regression waits for initial resources. This verifies updates after startup and does not claim a separate startup-focus fix.
- Focused capture-layout suite: 7 passed. Focused sidebar suite: 14 passed, including same-owner replacement while a drawer or preview is open, retained leave deadlines, pointer cancellation, keyboard controls, ownership retirement and corrupt preferences.
- Synthetic screenshots were inspected for wide, long-writing, icon-rail, hover-preview, short and drawer layouts in both engines. A separate synthetic AppKit/WKWebView window was also inspected visually. Native click/paste automation returned `noWindowsAvailable` despite a readable window screenshot, so this iteration does not claim a fresh native mouse/keyboard acceptance or physical IME acceptance. Browser IME checks use synthetic composition events.

All acceptance records and screenshots are synthetic. This iteration sends no model requests, changes no shared-service deployment, and makes no new iOS/TestFlight or production-release claim. Earlier sharing, account-session and native acceptance boundaries remain in the [parity record](cross-platform-parity-2026-11-10.md) and [shell record](macos-shell-polish-2026-11-10.md).

Final integration review also covers drawer dismissal, Escape ownership, keyboard navigation/resize focus across background renders, and visually distinct stable Agent identities. These checks operate on the actual app entry point with synthetic data.

## Local installation

The existing local Mac preview was backed up, updated and reopened. Its runtime configuration and secure Keychain helper were verified byte-for-byte against the backup; the existing data directory was retained. The same canonical dedicated test identity restored automatically and reported synchronized. All 13 changed frontend resources were compared against the running authenticated helper, including the root HTML entry, and the installed static helper source matched the reviewed tree. The bundle signature passed strict nested verification. The initial resource verifier incorrectly requested `/index.html` instead of the actual root `/`; corrected verification then passed without another app replacement. No credentials or account records were logged.

All four confirmed final-review findings were closed: single-owner scrim dismissal, layered Escape, sidebar focus/opener restoration across background renders, and the reported avatar collision. No new P1/P2 finding remains open.
