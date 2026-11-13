# Tormie feed title and filter

The owner's latest correction supersedes the sidebar wordmark placement: replace the main All notes heading with **Tormie**, make it an actual filter control, and remove the standalone sidebar/titlebar branding in the signed-in workspace.

Implemented locally in `apps/macos-prototype/web/app.mjs` and `work-ui.css`. The rounded wordmark now belongs to the feed title button, with a small chevron and anchored menu. The current scope appears beside the title only when filtered or searching. Quick capture keeps its existing compact layout; signed-out entry retains its product identity.

The menu uses two existing, real scopes: All notes and Needs review (sync/edit conflicts). It reuses the account-bound `records/view` read endpoint and does not add a backend filter, Agent permission or model request. Review pagination stays within the review scope; switching back to All notes invalidates an older read. Read errors have an explicit retry rather than presenting an unverified empty state.

Keyboard behavior includes Enter/Space activation, arrow/Home/End navigation, Escape dismissal with focus restoration, and dismissal when moving outside. The popup sits below sidebar/inspector overlays and above ordinary capture content. Capture drafts and the mounted editor survive filtering and window transitions.

Verification: failing regressions were observed before implementation. Chromium and WebKit cover the title placement, sidebar/window transitions, menu selection and preserved draft. Additional coverage exercises a delayed response after scope change, failed read/retry and 70 review notes across the 60-note initial page. Repository syntax/resource checks and the focused capture/record-work suite are recorded in this change's output evidence. No service/Web source, native Swift source or provider configuration changed; no deployment or installed-app replacement was performed.

Synthetic screenshots are retained outside Git under `~/.codex/outputs/tormie-note-filter-20261111/`. The existing isolated synthetic Mac preview is refreshed separately.

Executed checks: `npm run check` passed; capture UI unit suite passed 25/25; scope-race/read-error/pagination regression passed. The combined 45-case UI run had 41 passes and four fixture navigation timeouts at the old six-second startup wait. Navigation now has a separate 30-second allowance while interaction waits remain six seconds; the affected scenarios passed on rerun in both engines (6/6). Final review found no important issues. The main server/Web suite was not repeated for this Mac-only correction; its previous verification limits remain in the earlier wordmark record.
