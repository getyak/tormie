# Interaction review — 2026-12-31

Working record for the interaction-polish goal on the shared Web/Mac account workspace. The code changes below are already on `main`; this page keeps the before/after evidence and limits readable in the repository. Probe scripts, raw JSON and screenshots stay under the ignored `.local/interaction-review/` folder.

## Scope and method

- Isolated local service (`TORMIE_LOCAL_SERVICE=1`) with an account seeded with 17 synthetic notes. No user data was exported.
- Desktop checks: Chromium 1440 × 960 with mouse, keyboard and text selection.
- Touch checks: Playwright mobile contexts at 390 × 844 and 360 × 780 with `isMobile`, `hasTouch` and `deviceScaleFactor: 2`, so `@media (pointer: coarse)` rules apply.
- Before/after measurements compare the same seeded state; focus, menu and target values come from the live DOM rather than from static CSS.

## Shipped changes

| Commit | Area | Change |
| --- | --- | --- |
| `2fc55f155` | Notes | Move between saved Notes with ↑/↓ in every view, loading the next page when needed; Enter opens the focused note. |
| `8853dedc5` | Notes | Start the next note by typing directly after a save. |
| `3438e5ca3` | Notes | Open Note actions from right-click at the pointer and from the ContextMenu key; Escape returns focus to the trigger. |
| `2241a6355` | Notes | Raise mobile search, top bar, composer and drawer controls to 44px; search expands the title bar out of the way. |
| `488d0de20` | Notes | Raise card quick-action buttons and inline Cancel/Save buttons to 44px. |
| `46c28d603` | Notes | Open the next writer on the first Chinese IME key after saving. |
| `547b3248a` | Notes | Move shared shortcuts out of sequential tab order while keeping them reachable by pointer, touch, screen readers and the card menu. |
| `953c3d54f` | Drawer / Calendar | Widen the touch drawer to `min(352px, calc(100vw - 24px))` and raise its calendar day cells and controls to 44px. |
| `c5e3894b8` | Calendar | Raise navigation and date controls to 44px in Month, Year and Day views. |
| `146173421` | Library / Memory | Raise Library tools, section tabs, collection filters and Memory controls to 44px. |
| `2860e1e8c` | Library / Memory | Raise back buttons, form fields, selects and Memory check rows to 44px. |
| `5e7a39cb4` | Library | Raise entry, People and Space form fields, buttons and the Entry template summary to 44px. |
| `25d2cc229` | Chat | Raise mobile Chat header buttons, composer input and attachment controls to 44px. |
| `5b407f20b` | Chat | Raise history/Sources directory buttons, fields, close button and history rows to 44px. |
| `efee6bae6` | Chat | Raise message action buttons and the discussion View source link to 44px. |
| `1d233b3ad` | Share | Raise the Recipient view selector in the share reader to touch height. |

## Measured before and after

### Keyboard and pointer

- **Notes card navigation.** Reaching the 8th card needed 35 Tab presses (349 ms) before; after, 7 ArrowDown presses focus the 8th card in 225 ms and Enter opens it (9 keys / 591 ms including open). The next-page probe reached 17 notes with `sawLoad: true` and no errors, and focus stayed in the feed after 20 Tabs. Tab order across 12 cards fell from 60 focusable stops (4 per card) to 24 (2 per card), and Tab to the 8th card fell from 35 to 21 presses. The focus ring remains 2px solid `rgb(62, 103, 78)`.
- **Typing after a save.** Before, typing immediately after a save left the next editor without the typed text. After, the next composer opens with the typed text kept (`composerOpen: true`). For Chinese IME input, sending a `Process`/`keyCode 229` keydown and composition events through Chromium CDP opens the writer and receives the composed character; direct `Input.insertText` and Latin typing behave the same.
- **Note actions context menu.** Before, right-click did not open a card menu (`cardMenu: 0`), and Edit needed 7 keys through the Share submenu. After, right-click opens the 11-item menu at the pointer (`846, 290`), Edit takes one selection (465 ms), the keyboard path is 3 keys (Share → Edit, 508 ms), text selection still leaves the browser's native menu (0 card menus), and Escape closes the menu and returns focus to the trigger.

### Touch targets

- **Notes.** At 390px the before scan found 48 controls under 44px in the resting list, 48 in the open composer and 4 in search (including a 40×40 card action row). The scoped after scan at 360 and 390 reports 0 small targets in the resting list and composer with no horizontal overflow. The composer search field keeps a usable width while expanding, and card actions, inline Cancel/Save and drawer controls were raised to at least 44px.
- **Calendar and drawer.** Calendar day cells in the touch drawer were 29 × 34 before. The drawer now uses `min(352px, calc(100vw - 24px))`, and day cells and month controls are at least 44 × 44 in Month, Year and Day views.
- **Library and Memory.** Tools, section tabs, collection filters, back buttons, inputs, selects, text areas, page buttons, Entry template summaries and Memory check rows were raised to at least 44px; focused Playwright scans of the add-entry, add-person, create-space, collections, Memory and learning screens reported no small targets after the changes.
- **Chat.** Header buttons, composer input, attachment controls, history/Sources fields and rows, message actions and the discussion View source link are at least 44px; scoped scans of Chat resting, composer, attachments, emoji, actions, sent message, history, Sources and discussion panes reported 0 small targets.
- **Share studio.** Mode buttons, tool and reader buttons, selects (including Recipient view), the export-options summary and toggles are at least 44px under coarse pointer; scoped 390px scans of the dialog, expanded export options and Recipient view reported 0 small targets.

## Verification and limits

- Regression tests run during the pass: targeted `tests/web/desktop-application.test.cjs` patterns, `tests/web/notes-filters.test.cjs`, `tests/web/notes-shortcut.test.cjs` (7), `tests/web/desktop-calendar.test.cjs` (9), `tests/web/note-map.test.cjs` (2), `tests/web/card-workspace.test.cjs` (8) and `tests/web/sharing-dismiss.test.cjs` (3). `npm run check` passed once at 16:07 after the early changes; later CSS and share touch edits were validated with targeted browser probes and Node test filters, and the full `npm run check` was not rerun after the final edits.
- Playwright touch emulation and CDP IME composition are not physical-device tests. Real iOS and Android touch behaviour, real OS input methods, screen-reader traversal and a rebuilt Mac app or native iOS build remain unverified in this pass.
- Raw JSON, probe scripts and screenshots remain local under the ignored `.local/interaction-review/` folder and are not committed.