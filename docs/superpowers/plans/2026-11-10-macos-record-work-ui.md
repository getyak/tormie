# macOS record work implementation

1. Inspect the latest Mac implementation and capture a synthetic native baseline.
2. Refine existing control typography and contrast; retain the current editor, routing and window behavior.
3. Group source-linked work by Agent, preserve old-version references, and add a full result reader that reuses the existing discussion and source snapshots.
4. Add focused state and interaction acceptance. Run the Mac prototype and repository checks.
5. Build/sign the native preview, verify actual WKWebView interactions and Quick note continuity, then deliver the Mac result with exact verification boundaries.

## Follow-up: stable capture while reading

See the [capture scroll design](../specs/2026-11-10-macos-capture-scroll-design.md). Reproduce the disappearing capture in the existing native preview. Add failing Chromium/WebKit interactions, then separate the stable capture area from the note-list scroll in `web/app.mjs` and `web/work-ui.css`. Preserve note anchors, source-text scroll, keyboard focus, search boundaries and asynchronous native window resizing. Re-run the focused and full Mac suites, repository checks and native build; inspect actual scrolling and Quick note return before committing. Keep screenshots and the simulated preview outside Git.
