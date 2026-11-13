# Fluid Mac Writing and Sidebar Implementation Plan

> For agentic workers: execute with superpowers:subagent-driven-development, serial implementer dispatches and focused reviews.

**Goal:** Give the Mac preview content-sized writing and cards, clear focus feedback, and a manually resizable/collapsible/hovering sidebar with distinct Agent identities.
**Architecture:** New small Mac-only layout controllers observe existing DOM; the authoring engine and service contracts stay unchanged. Root integrates controllers into the current shell and updates reading anchors for the outer note-pane scroller.
**Tech Stack:** Existing ES modules, CSS, native host and Playwright. No dependency.
**Spec:** docs/superpowers/specs/2026-11-10-macos-fluid-writing-sidebar.md

## Global Constraints

Preserve exact authored Markdown, IME, selection, independent drafts, source versions and account generations. Layout observes the existing editor; do not replace its document during input, drag, hover or resizing. Test only synthetic data; no providers or real private records. No auth/service/shared-writing-engine changes. Only root installs or pushes; workers commit only their named files and never spawn agents.

## Review Focus

- A long pasted draft grows/shrinks intrinsically in live and raw modes, with a reachable toolbar/caret and unchanged text.
- Drag/cancel/keyboard/owner-switch cannot leave selection locked, lose the draft or commit stale geometry.
- Hover/focus preview holds a stable reading column and does not flicker while moving into the expanded panel.
- Preference corruption, narrow/short windows, Quick note and reduced motion keep controls usable.
- Current-account text, refs and exact-version menu actions remain outside decorative/persistent geometry data.

### Task 1: Intrinsic capture layout

**Own:** new apps/macos-prototype/web/capture-layout.mjs, new apps/macos-prototype/web/fluid-writing.css, new apps/macos-prototype/tests/capture-layout.test.mjs.
**Interface:** export createCaptureLayout({getIdentity}) returning attach(shell), refresh(), reset(), dispose(). getIdentity returns a stable string for workspace+generation. attach follows each shell render after the retained editor is mounted; reset cancels observers/frames at workspace replacement. No app.mjs, shared writer, other CSS or server edits.

- [x] Reproduce old bounded writing with a synthetic actual Vditor fixture. Implement normal and raw textarea intrinsic growth and shrink, with no maximum content height or nested editor scrollbar. Use a minimum empty area about88px; keep the existing16px writing scale. Observe only the active capture, avoiding observer feedback loops and stale-owner work.
- [x] CSS makes .records-pane the scrolling viewport, .feed-column natural-height and full-width, and .record-scroll a natural-height region. Scope styles to the attached shell using data-capture-layout=fluid. Root removes legacy !important compact hiding and adapts reading-position code. Quick note may hide saved notes but its writing still grows naturally and Save remains reachable.
- [x] Use a crisp focus boundary (#279757), subtle focus shadow and a reachable sticky writing toolbar for long drafts. Minimize motion; never animate keystroke-driven height. Do not alter save/receiving semantics.
- [x] Verify live/raw growth and shrink, whitespace/Unicode/IME, caret and toolbar at short/narrow sizes, resize, retained editor identity/selection and owner retirement. Serve a self-contained synthetic fixture from actual source so unfinished root integration cannot invalidate the tests.
- [x] Run focused Chromium/WebKit tests, commit only owned files, report in the matching task report.

### Task 2: Drag, rail and hover sidebar

**Own:** new apps/macos-prototype/web/sidebar-layout.mjs, new apps/macos-prototype/web/sidebar-layout.css, new apps/macos-prototype/tests/sidebar-layout.test.mjs.
**Interface:** export createSidebarLayout({getIdentity}) returning attach(shell), toggle(), dismiss(), reset(), dispose(). Root provides .sidebar, .sidebar-scroll, .sidebar-bottom, an always-mounted .sidebar-scrim button, and a focusable [data-sidebar-resize] vertical separator. Root invokes toggle for the existing toolbar action, dismiss on route/Quick note entry, reset on owner replacement. Root removes old .shell:not(.sidebar-hidden):not(.quick-note) geometry overrides. Existing sidebar-open class may be toggled for drawer compatibility; do not depend on app.sidebarOpen state.

- [x] Implement expanded180–360px (default252), collapse threshold168px and rail60px. Persist only {width,collapsed} in localStorage key tormie.macos.sidebar.v1; reject corrupt/out-of-range data and storage failures gracefully.
- [x] Pointer-captured drag retains authoring focus/selection, updates without app rerender, and commits only on valid same-owner pointerup. pointercancel/Escape/account switch resets transient state and body selection styles. Separator supports ArrowLeft/Right10px, Shift+Arrow1px, Home collapse and End maximum; expose current geometry via ARIA.
- [x] Below700px use an explicit drawer, Quick note hides sidebar. Desktop rail hover140ms or focus reveals a floating panel at the remembered expanded width; leaving220ms closes if keyboard focus is elsewhere. Preview never moves content. Escape closes only relevant preview/drawer and respects active dialogs/mention popovers. Dragging disables preview transitions. Reduced motion removes decorative motion.
- [x] CSS owns expanded/rail/peek/drawer states and clipping/labels; retain a reachable account footer and independent navigation scroll. Rail buttons keep usable accessible names even when names are visually hidden.
- [x] Verify actual pointer drag/cancel, keyboard, corrupted prefs, owner replacement, hover/focus timing, stable main-pane bounds, resize across modes and Quick note. Use a self-contained real DOM fixture and both engines. Commit only owned files and report.

### Task 3: Identity and shipping integration

**Own by root:** app.mjs, mentions.mjs/CSS, icons.mjs, index.html, work-ui.css/styles.css, server static allowlist, integration tests, docs.

- [x] Integrate attach/reset lifecycle without changing draft or source ownership. Use outer-pane reading anchors, natural-width content and default fully expanded saved notes with optional manual collapse. Preserve read position, search, Quick note and repeated account replacement.
- [x] Refine save/tool icons and original stable personal-Agent SVG identities, keep Tormie artwork, truthful captions and reduced motion. Full labels remain accessible in collapsed state. No invented activity or third-party mascot copy.
- [x] Replace superseded fixed-capture/820px reading tests with meaningful intrinsic-growth, selection/draft preservation, reachable tools and navigation/read-anchor checks; retain all account/source regression coverage.
- [x] Run whole Mac suite and repository check, capture synthetic wide/long/rail/peek/narrow evidence and actual native acceptance. Fresh whole-change review before updating the installed bundle. Preserve runtime/secure helper/data/login, update existing PR and document actual boundaries.

Acceptance: see [the dated evidence record](../../macos-fluid-writing-2026-11-10.md). Native window appearance was inspected; fresh native pointer/keyboard and physical IME acceptance remain unverified due to the tool limitation documented there.
