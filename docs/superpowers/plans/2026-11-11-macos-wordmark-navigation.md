# Mac wordmark and navigation implementation plan

> Execute inline in the existing worktree under the owner's continuing authorization to refine the Mac design. Use the executing-plans workflow; obtain one fresh review at completion.

**Goal:** Give Tormie a clear, confident identity and make Notes feel like a considered writing interface.

**Architecture:** Refine the existing titlebar, sidebar and feed heading. Keep routing, note data, capture and Agent behavior unchanged. No font dependency or remote asset request.

**Stack:** Existing JavaScript/CSS, platform rounded typography and Playwright Chromium/WebKit.

## Design decision

The supplied flomo screenshot is the visual reference. Its concise identity and broad writing surface provide the useful hierarchy; activity counts, heatmap and copied content are not required for this correction. No private screenshot text is reused as product test data.

Three shapes were considered: another small symbol beside the existing titlebar label; a brand heading above every feed; and one wordmark at the top of the workspace navigation. Choose the third. A new symbol would preserve the current crowded identity; branding every feed would duplicate the product name across views.

Remove the document-shaped logo and product name from the expanded window chrome. Replace the sidebar's generic “Your space” label with a substantial Tormie wordmark: platform rounded sans, 26px, 650 weight, tight optical spacing, dark ink. Keep ordinary note text in the existing system sans-serif. The wordmark is a working treatment, not a new final brand asset.

The full sidebar owns identity on a wide window. A compact wordmark takes its place in the titlebar when the sidebar is hidden or the window is narrow. Quick capture retains its purposeful “Quick note” title. Notes uses a small filled stack symbol, a 14px medium-weight label, generous control height and a quiet count. All notes becomes a 16px contextual heading with less visual weight. Keep white/neutral surfaces and a restrained sage selection.

## Work

- [x] Add a responsive browser regression: one visible identity in desktop, collapsed-sidebar and narrow layouts; preserve the draft and reachable navigation through transitions. Capture a synthetic before frame.
- [x] Update `web/app.mjs`, the Notes glyph in `web/icons.mjs`, and focused styles in `web/work-ui.css`.
- [x] Inspect desktop and narrow screenshots, including Quick note; run Mac regressions and repository-required checks. Browser plugin is not available, so use the repository's Playwright workflow.
- [x] Review the final diff, record evidence, and refresh the isolated synthetic Mac preview. No installed app replacement or deployment.

Tradeoff: the expanded titlebar carries fewer identity cues. The single larger sidebar wordmark and responsive fallback preserve recognition, while the writing surface stays free of a decorative logo or mascot.
