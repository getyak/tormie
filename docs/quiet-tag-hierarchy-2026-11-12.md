# Quiet tag counts and hierarchy

The owner supplied flomo screenshots and requested hidden default counts, hover disclosure and a more elegant second level. This small refinement extends the existing shared Web/Mac tag directory rather than introducing another navigation surface.

Each row keeps a quiet hash and one line of text. Hover reveals only that row's note count and, for a parent, replaces its hash with the existing expand/collapse arrow. Keyboard focus also reveals these controls; a mouse click does not leave a count permanently visible after the pointer leaves. Count space is reserved so names do not shift. Selected rows keep the existing sage treatment.

Expanded children show only their final path segment, with 18px indentation per level and a subtle vertical guide. Indentation stops growing after four levels, preserving the previous bounded-depth layout. Long names use an ellipsis and retain their complete path in the tooltip and accessible label. Search presents full paths without hierarchy guides. Touch devices retain a visible disclosure arrow, and reduced-motion settings remove reveal transitions.

The supplied screenshots determine the interaction reference; Tormie's existing typography, palette, service-backed filtering and draft ownership remain authoritative. Always-visible counts would conflict with the requested quiet default. Flat full-path labels remain appropriate for search, where their ancestry is needed without surrounding rows. No tag-management service or record mutation is added.

## Verification

`npm run check` passed. The existing tag controller and Chromium/WebKit navigation suites passed all 19 cases, including hierarchy, pagination, search, retry, stale responses, scope clearing, retained drafts and narrow layouts.

Temporary synthetic visual checks passed in Chromium and WebKit, rendering the actual client at 1200×820 and 390×700. It checks hidden/resting and hovered counts, unchanged label geometry, keyboard disclosure, nested levels, long names, full-path search, collapse, retained unsent text and no horizontal overflow. Evidence and temporary scripts live outside Git under `~/.codex/outputs/tormie-tags-20261112/`. No private-account records or provider calls are used.

The two tag assets were backed up and patched into the installed local Tormie bundle after confirming both installed files matched the repository baseline. The application signature was renewed and verified; runtime configuration and the secure session helper remained byte-for-byte unchanged. The running app was not restarted. Browser/WebKit evidence does not establish a separate native AppKit interaction or physical-device check. Hosted deployment and iOS distribution are outside this change.

The complete `npm test` run exited 1: **970 passed, 6 failed, 1 skipped** (977 total). The failures were page/control timeouts in these existing checks:

- Account settings: the Advanced button was not found.
- Composer: the optional AI-unavailable preference and selected-file Save checks timed out waiting for the record list.
- Conversation tool approval: page navigation timed out.
- Connection detection/network failure: the record list did not become visible in time.
- Late capability recovery: page navigation timed out.

These failures are reported separately from the passing tag checks; this change does not establish an entirely green repository baseline. The settings case uses a standalone settings/records fixture without the desktop tag assets. Other failures are not diagnosed here. The complete log is outside Git at `~/.codex/outputs/tormie-tags-20261112/npm-test.log`.
