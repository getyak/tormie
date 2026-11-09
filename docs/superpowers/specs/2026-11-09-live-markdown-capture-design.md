# Live Markdown capture and input comparison

Status: owner-requested research and local implementation. The owner wants the icon's original green tile restored, a Typora-like live Markdown composer and a hands-on flomo/Tormie input comparison. Preserve the current capture-first layout, account isolation and Pi authority. Only synthetic drafts may be used in comparison screenshots.

## Editor choice

Vditor 4.0.0 is the first integration candidate: its Instant Rendering mode explicitly targets the Typora experience and supports the current native-JavaScript surface. Milkdown/Crepe is a strong configurable rich editor but would require a broader document-model integration. CodeMirror provides a source-preserving editor foundation, but a complete active-line Markdown preview requires substantial custom editing work. Muya's original repository has moved into MarkText and describes APIs as still under development. These are research findings and an integration choice for this local preview, not a public production-readiness claim.

## Interaction

Keep one writing surface, default to live Markdown, and provide a quiet source toggle. Headings, bold, lists, quotes, code and tables should render within the editor. Keep the existing Save/receiving controls and keyboard save. Ordinary writing must not choose an Agent or invoke a model. An explicit save freezes the editor's current Markdown as a new original; existing historical records are not passed through the editor or rewritten.

Keep the editor instance, undo history, draft, selection and scroll across ordinary application renders and native window changes. Bind it to workspace key and generation. Account replacement immediately destroys and hides the previous editor and rejects late callbacks. Do not let third-party editor cache restore content across owners. Input composition must settle before an ordinary re-render and must not delay account redaction. Plain-source editing remains usable if the live editor fails to load.

Serve the pinned editor scripts, CSS, parser and language data locally. Disable library caching, uploads, remote image conversion, analytics, automatic typography changes and optional chart/math integrations. Keep the existing strict script/content policy. No CDN or remote rendering service is introduced. Retain third-party license notices with the bundle.

## Comparison

Exercise actual input, formatting, multiline behavior, keyboard save and return-to-writing. flomo's own documentation explicitly avoids full Markdown, so compare its capture workflow rather than claim it is a Typora implementation. Record direct observations separately from official documentation and proposed improvements. The owner explicitly permitted opening the private flomo list for this comparison. Inspect only the interface needed for the task; do not reproduce private memo bodies in reports, Git or deliverable screenshots. Label incomplete interactions as unverified rather than replacing hands-on evidence with documentation.

## Acceptance

Use local fixtures and new synthetic notes. Verify live rendering before save, raw Markdown capture after save, source/live switching, undo, Chinese input, keyboard save exactly once, window resizing, ordinary sync, account replacement and stale callbacks. Rebuild the native bundle with local editor resources and the green icon. Report native, browser, fixture and live-service evidence separately.

## Supported-format continuation

The owner asked for stronger Markdown support than flomo. Use pinned markdown-it 15.0.3 for saved-note and Agent presentation, with raw HTML disabled and no automatic remote image loading. Support nested lists, read-only tasks, strike-through, links, escaped table cells and fenced code. Keep the existing lightweight composer and reveal Heading/Bold/List/To-do/Quote/Code/Table only inside the formatting menu. Saved task markers must not mutate original records.
