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
- Actual native inspection of the final packaged App confirmed readable capture controls, both Agent results beside one note, the full result reader, exact source text/version and return to the same discussion. The unsent writing draft survived each transition.
- Native Quick note switched to 420×340 with the same draft. Selecting Save only and pressing Command-Return saved one ordinary note, cleared the editor and retained input focus. Command-1 restored the normal window with the saved note visible and no Agent work attached. The preview remains open. Screenshots were saved outside Git as `native-after.png`, `native-result.png` and `native-quick-note.png` in the chat's `macos-ui` artifact directory.

The separate UI preview contains explicitly synthetic notes and a local simulated Pi fixture. It uses a separate bundle identifier and data directory. It does not sign in, call a model or alter the existing installed App. Provider behavior and live account synchronization were not revalidated by this visual change. No shared API/database, iPhone client, DNS or deployment changes are included.

## Follow-up: capture remains reachable while reading

The owner reported that scrolling hid the editor and tools, and supplied a flomo screenshot as a detail reference. Native reproduction confirmed that the entire record pane scrolled, including capture and search. Its private note content was not reused. The [follow-up design](superpowers/specs/2026-11-10-macos-capture-scroll-design.md) separates a stable capture area from the saved-note scroll region, tightens the empty editor, aligns the column and adds the existing Command-K shortcut to search.

Long drafts scroll internally; tools and Save remain visible. Background progress and incoming notes retain the visible note's offset, the writing draft and keyboard reading focus. Markdown source mode now also retains its own scroll and caret. Search and account changes cannot inherit an unrelated reading position. Hidden-list state is suspended during Quick note; restoration runs after viewport layout so native resizing cannot replace the saved anchor with zero.

The seven focused Chromium/WebKit interactions cover scroll reachability, incoming-note anchors, keyboard focus, source/live long drafts, search resets and native-like Quick note timing at 1200×820, 900×500, 420×340 and 380×280. Both the original disappearing capture and asynchronous Expand timing failed before their respective fixes. Independent review verified the focus, source and timing fixes with no remaining actionable findings.

Final verification: all 166 Mac tests passed; repository `npm run check` passed and `npm test` passed 511 checks with one existing owner-private check skipped. The native bundle was rebuilt and its ad-hoc signature verified. In the actual AppKit/WKWebView window, a two-paragraph synthetic draft stayed visible during two-page note scrolling; formatting remained available. Command-Shift-N retained the draft, and Command-1 returned to the same scrolled note position after the timing fix. Screenshots outside Git: `native-scroll-before.png`, `native-scroll-after.png` and `native-scroll-restored.png`. The independent synthetic preview remains open; this follow-up sent no model request and saved no additional note.
