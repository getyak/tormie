# Visual language audit — 2026-12-31

Working audit for the ongoing product aesthetics goal. Scope: the shared Web and Mac account workspace in the browser. Native SwiftUI and a fresh Mac app build were not part of this pass. Synthetic notes only; no account data was exported.

## Method

- Isolated local service (`TORMIE_LOCAL_SERVICE=1`) with 17 synthetic notes covering short, long, list, quote, English and Chinese copy.
- Playwright screenshots in light and dark system appearance at 1440 × 960, 1280 × 900, 1024 × 900, 768 × 900, 390 × 844 and 320 × 900.
- Surfaces reviewed: sign-in, Notes (empty draft, saved cards, search, no results, inline edit, card menu, More menu, Customize sidebar), Chat empty state and a synthetic conversation with an approval, Calendar, Library (Spaces, Collections, Memory), Places, Settings (Account, General, Security, Automations, Devices, Privacy, Saved permissions, Library, Developer access, Advanced), Connections & Skills, Agents, Share studio, Trash, and the mobile drawer.
- Evidence stays under the ignored `.local/visual-review/shots/` folder. Before/after screenshots are local review artifacts, not repository files.

## Findings before this pass

1. **No dark appearance in the browser.** Every `prefers-color-scheme: dark` capture was byte-identical to light. The shared Mac host had a partial dark token block, but Web never loaded it; dialogs attached to `body` still inherited light legacy variables.
2. **Palette drift.** Notes used sage neutrals while Chat used a separate blue palette (`#fafbfc`, `#dce4e9`, `#dbebf9`, `#254f70`). The same workspace mixed `#232b25`, `#252a28`, `#29322a`, `#30372c` and `#222327` inks.
3. **Weak display hierarchy.** Only the sidebar wordmark used a serif face; page titles, month titles, settings headings, login and empty states used bold sans at unrelated sizes (15–25px).
4. **Mobile Notes header noise.** At 390px the resting search was a 98px pill showing only a magnifier, next to a separately boxed Ask control. The composer header had two competing rounded containers.
5. **Chat welcome under-designed.** A 64px companion and 21px sans line floated in a large cold-white card; the blue chat palette did not belong to the rest of the product.
6. **Hard-coded light surfaces.** Settings, Trash, Share, Agent space, Connections & Skills, card menu and More menu each mixed light surfaces with dark tokens once appearance changed.
7. **Fragmented shape scale.** Radii ranged from 5–22px within one header; icon buttons were 27, 30, 32 and 40px with different resting opacities.
8. **Low-contrast micro text.** Calendar muted labels landed at 4.66:1 on paper; several 10–12px labels used ad hoc grey values.

## Direction: quiet paper

Working references: Things 3 for calm density and space-before-lines; Bear/Craft for warm paper and reading-first typography; Day One and Apple Journal for a journal-like identity and companion empty states; Linear/Raycast for crisp, consistent control states.

- **Palette.** Warm paper (`#fffefa`), sage canvas (`#f2f4ef`), sidebar (`#f8f8f4`), ink (`#232b25`), secondary (`#59655b`), line (`#e2e6de`), sage action (`#3e6650`) and wash (`#e7efe5`). Dark uses charcoal-green canvas (`#151a16`), paper (`#202821`), sidebar (`#1a201b`), ink (`#eef2ea`), secondary (`#aab6aa`), line (`#343f37`) and sage accent (`#9cc9a8`).
- **Typography.** System sans remains for controls and note body (15.5px / 1.65, unchanged reading measure of 768px). A system display stack — `ui-serif, "New York", "Iowan Old Style", Palatino, Georgia` — is used for the wordmark, page titles, month titles, login title and reflective empty states. Metadata stays 12px with tabular numerals; small muted text meets 4.5:1 on its actual surface.
- **Shape and space.** 10px controls, 14px note cards, 18–20px dialogs and 22px login artwork; 4–8px control gaps; 14–17px card padding; one sage accent per surface.
- **Motion.** Only short 130ms color feedback on repeated controls, disabled under `prefers-reduced-motion`.

## Changes in this pass

- `design/tokens.css` and `apps/web/desktop-surface.css`: one light/dark semantic palette, display font token, refined radii/shadows. Dark tokens are scoped to `.common-desktop-root` and the sign-in screen so legacy compatibility surfaces stay coherent in light.
- `apps/web/desktop-application.css`, `desktop-surface.css`: warm shell, quieter sidebar, serif Notes title, single soft Ask pill, search that collapses to a 44px target only on touch or ≤480px, refined card padding/shadow/icon tone, dark shell variables, light/dark More menu through shared menu tokens.
- `design/workspace-auth.css`: serif sign-in heading, token-driven fields, dark sign-in, dimmed artwork, theme-aware Help & support.
- `apps/web/account-conversation.css`: Chat uses the same warm sage palette, 88px companion and serif welcome statement; desktop bubbles, composer and nested content inherit the conversation palette in both appearances.
- Page-level dark parity: `desktop-calendar.css`, `desktop-library.css`, `desktop-places.css`, `account-settings.css`, `account-devices.css` (through settings tokens), `desktop-workspace.css`, `capability-settings.css`, `agent-workspace.css`, `desktop-card-menu.css`, `record-trash.css`, `design/workspace-sharing.css`, `design/workspace.css`.
- `apps/web/index.html`: theme-color metadata and critical opening-screen dark colors.
- `tests/web/design-theme.test.cjs`: guards light/dark card + canvas colors, title face and contrast, and the compact mobile search target.

## Verification and limits

- New regression test: 2/2 pass.
- Focused browser suites: Notes shortcuts, reading density, quiet workspace, design theme 21/21; layout, records and composer polish pass when run sequentially; `desktop-application.test.cjs` reached 77 passing subtests before the 600s command timeout with no failures observed.
- Responsive audit: no document horizontal overflow at 320, 390, 768, 1024, 1280 and 1440 for sign-in and Notes, or at 390/768 for Chat in light and dark.
- Not covered here: native iOS SwiftUI, a rebuilt Mac app, the manual appearance override (the app follows system appearance), rendered share-image canvas themes, Places map tiles, and first-run onboarding flow in dark appearance. Legacy services without `desktop_application` intentionally keep their existing light layout.

## Follow-up pass: first-run guide, approvals and share compose

A second pass covered the secondary flows left open above.

- **First-run guide.** The onboarding dialog is now a compact 760px paper card that shrinks to its content (642px tall) instead of a full-height form frame, with a 370px rounded card on phones. The header keeps the serif `Tormie` wordmark visible on every width and places Close at the trailing edge. Inside, the guide shows the folded-paper companion at 88px (76px on phones), a 38px serif title, token-driven actions with one filled primary action, the Proactive Mode switch in its own quiet field card, and Skip for now as a quiet text button. At 560px and below, primary and secondary actions stack full width. The note-import preview keeps the full dialog size and its own layout.
- **Approval review.** Exact tool arguments keep their values but read as labeled fact chips instead of raw monospace. Each field pairs a muted 12px system label with a 13px/500 system value on a faint hairline card, in both appearances. This keeps Title, Date, Time and Calendar easy to scan on a 390px phone while preserving exact argument text and all approval choices.
- **Share studio compose.** In dark appearance, the Compose body editor, voice clip inputs, movie action and edition reader now use dark fields with light ink. The exported proof (card canvas and Text tab) keeps its own paper theme. This fixes light text on a white editor field in the dark Compose panel.

### Follow-up verification

- `tests/web/onboarding.test.cjs` 9/9, `tests/web/conversation-tools.test.cjs` 15/15 and `tests/web/design-theme.test.cjs` 2/2 passed individually after the change.
- Onboarding captures at 1440 and 390 px in light/dark: dialog 760 × 642 on desktop and 370 × 661 on mobile, no horizontal overflow, serif heading 38/30px.
- Share studio Compose and Text captures at 1440 dark, plus Chat thread captures at 390 light/dark, were reviewed; no overflow in the Chat thread.
- A combined parallel run of four browser test files showed one timeout under load; each file passed when rerun on its own.

## Third pass: share themes and Places empty state

- **All eight share themes stay visible.** The desktop/tablet theme strip had been forced into a 3-column horizontal scroller with the fourth card clipped; the 4-column base grid was restored so Paper, Book, Letter, Marker, Night, Field notes, Margin and Typewriter appear together in two calm rows (measured 80×91 px cards at 1440 px). The panel no longer hides themes behind horizontal scroll.
- **Places empty state.** With no saved places, the panel was a lone left-aligned row in a wide empty canvas. It now centers a muted map-pin mark, a 27px serif "Saved places" title, the note count, one sentence of guidance, Open Notes and the existing "Notes without a place" row. The styling is driven by the existing Places tokens, so light and dark appearance share it; the selector targets the real `.places-panel-content` wrapper.
- **Merged CI clean-up from pass two.** The compact collapsed search input now covers the full 44×44 hit area, and two legacy colour assertions were updated to the warm paper palette (canvas `#f2f4ef`, capture card `#fffefa`).
- **Narrow-phone share controls.** At 320px the edition picker had collapsed to "Sin..." and the action labels wrapped mid-word. Below 380px the picker now keeps a 112px minimum (measured 174×44 showing "Single sheet"), Recipient view drops to a right-aligned second line, and the footer wraps cleanly into two rows (More ways + Copy image, then Download image) with 0 horizontal overflow and no split labels. All eight themes remain visible in the 4×2 grid at 320px with 59px samples.

## Fourth pass: contrast audit and narrow controls

- **Automated contrast check.** A browser audit of visible text against its effective ancestor background covered 16 desktop page/appearance combinations (sign-in, Notes, Chat, Calendar, Library, Places, Settings and Share, light and dark) and 10 mobile combinations (Notes, Chat, Calendar, Library and Settings, light and dark). Every combination reported 0 text elements below 4.5:1 (or 3:1 for large text) and 0 horizontal document overflow. Library tabs and creation forms, plus the 320px Library, Calendar, Settings and Places views, were also reviewed.
- **Mobile Settings tabs.** The horizontal settings tab row now uses proximity scroll snapping, hides its scrollbar and fades the right 22px so partially hidden tabs read as scrollable rather than truncated; trailing padding keeps the final tab fully legible at the end of the scroll.
- **Library cover in dark appearance.** The bright paper cover cards (starting with Words) are dimmed to 90% brightness and 94% saturation in dark appearance, reducing glare while keeping the cover artwork legible.

## Fifth pass: Places basemap appearance

- **Basemap follows the system appearance.** The Places basemap ("Paper"/"Night") now starts on Night when the system appearance is dark and Paper when light, and updates live if the system changes while Places is open. As soon as the reader picks a style by hand, that choice holds for the rest of the session and later system changes no longer override it. The Paper/Night controls reflect the active style through `aria-pressed`.
- **Verification.** `tests/web/design-theme.test.cjs` (4/4) covers the dark default, live system switching and manual stickiness. Local synthetic captures at 1440px show the dark Places view with Night tiles, pins and the paper panel together, plus the light view on Paper with the same panel and pins; live basemap tile loading was only reviewed in the local preview.

## Sixth pass: Places editor and overlay contrast

- **Places edit dialog in dark appearance.** The editor dialog kept hardcoded light tokens and a bright white surface inside dark Places, while the pressed "Known places" scope combined the dark pressed background with the editor's dark ink (measured 1.13:1). The dialog now follows the Places dark tokens (paper `#202821`, ink `#eef2ea`), `Save place` uses dark ink on the light accent while enabled, and the Mac workspace segmented role control uses token surfaces instead of `#efefef`.
- **Remove button sizing.** A global `[data-place-remove]` rule sized the capture picker's 26px round close icon and also shrank the editor's text button to 26px, so "Remove" overflowed outside the dialog. The round rule is now scoped to `.icon-button[data-place-remove]`; the editor button keeps its text width (measured 74×33) inside the dialog padding, and the place label can shrink or wrap.
- **Card menu metadata contrast.** Light card menu footer metadata (11px word count and Updated line) used `#8a8a84` on `#fcfcfb` (3.38:1) and the submenu arrow used `#8b8b85` (3.39:1). Both now use the secondary ink token, matching the dark overrides.
- **Verification.** `tests/web/design-theme.test.cjs` passes 5/5, including a new Places editor test for the dark surface, the Known places scope contrast and the Remove button width/bounds. An overlay contrast pass over the Notes filter panel, card menu, card submenu, sidebar More menu, Customize sidebar and Edit places reported 0 text elements below threshold and 0 horizontal overflow in both light and dark; light and dark 1440px captures were reviewed locally.

## Seventh pass: Settings Developer access and Devices coverage

- **Developer access in dark appearance.** Workspace labels, workspace ID and scope notes used hardcoded `#626b60` (2.73:1) and CLI commands `#37583c` (1.89:1). Dark overrides now use muted and accent tokens for the grant workspace, CLI guide, grant marks, scopes, history summaries, credential dialog and select, capability options, tags, notices and the sticky status strip.
- **Disabled primary action contrast.** The dark disabled primary button drew its label in `#8d9a8d` on `#2a352c` (4.34:1); the label now uses `#a6b3a6` so even disabled permission actions stay readable.
- **Devices regression coverage.** Settings Devices received its dark appearance styling separately in [#467](https://github.com/getyak/tormie/pull/467); this pass adds a Chromium/WebKit dark contrast test for device names, metadata, Refresh, Online and Sign out other devices against dark paper.
- **Verification.** A browser pass over all ten Settings sections (Account, General, Security, Automations, Devices, Privacy, Saved permissions, Library, Developer access, Advanced) in light and dark reports 0 text elements below threshold and 0 horizontal overflow at 1440px. Regression tests were added to `tests/web/account-devices.test.cjs` (Chromium and WebKit) and `tests/web/account-developer.test.cjs`; both files pass 30/30 together. Local 1440px light and dark captures of Devices and Developer access were reviewed.

## Eighth pass: Settings placeholders and dialogs

- **Placeholder contrast.** The CLI verification-code placeholder `XXXX-XXXX` used the browser default grey, measuring 4.19:1 in light appearance and 3.61:1 on dark paper. Settings inputs and textareas now draw placeholders with the muted token at full opacity (`#6d746b` light, `#aab6aa` dark), passing in both appearances including the credential-name field.
- **Interactive dialogs reviewed.** A browser interaction pass opened the Edit profile dialog, password change form, New credential dialog and delete-account confirmation in light and dark. All report 0 text or control contrast issues and 0 horizontal overflow at 1440px; the profile editor, password form and credential dialog follow dark paper and ink tokens.
- **Verification.** `tests/web/account-developer.test.cjs` now also asserts the verification-code placeholder stays opaque and above 4.5:1 in dark appearance; `account-devices` and `account-developer` tests pass together.

## Ninth pass: Trash empty state and Share review

- **Trash empty state.** Trash was the last page with a plain empty view: a small bare grey trash glyph and a 16px sans line inside its dashed box, while Library and Places already share a rounded icon tile and display serif title. Trash now uses a 43px rounded icon tile (light `#eaf0e6`/`#4e6b52`, dark `#26382e`/`#9cc9a8`) and a 24px display serif title above 13.5px guidance; existing copy, filters, restore actions and the dashed surface stay unchanged. The shared `.record-trash-empty` rule also keeps the filter-empty dialog consistent.
- **Share studio expanded states.** The Share dialog's expanded Compose, Privacy, Format, Typography, Information and Read original text sections plus the Text tab were audited at 1440px in light and dark: 0 elements below contrast threshold and 0 horizontal overflow; controls, swatches and captions follow the dialog theme.
- **Verification.** `tests/web/record-trash.test.mjs` and `tests/web/record-trash-workspace.test.cjs` pass 11/11 together, including the added empty-state typography and icon-tile assertions. Local 1440px light and dark Trash captures were reviewed.

## Tenth pass: Notes search empty state

- **Search no-result state.** With a query and no matches, Notes showed a compact 15px sans title, muted guidance and Clear search, while Library, Places and Trash already shared an icon tile and display serif title. The no-match block now includes a 43px search icon tile using `--accent-light`/`--accent` in both themes, a 24px serif title, 13.5px guidance and the unchanged Clear search action. The no-query empty feed text stays untouched.
- **Verification.** The desktop search test now asserts the serif title, 24px size and 43px icon tile; local 1440px light and dark captures report 0 horizontal overflow and were reviewed.

## Eleventh pass: Capture mention picker

- **Picker visibility.** In the pinned Notes composer, typing `@` created the agent picker inside `.capture-document` and `.capture-dock`, which both scroll with the draft and clipped the popover below the composer card, leaving note cards painted on top. While the picker is open, the capture document and pinned dock now release their overflow and lift to `z-index: 20`, so the full option row, heading and keyboard footer float above the feed.
- **Dark appearance.** The picker had no dark rules: option text stayed `#252a28` on the dark highlighted row, and the sticky heading and footer remained near-white `#fffffdf7` bars. Dark overrides now use dark paper for the heading and footer, ink for option titles, secondary ink for descriptions, availability, locations, kbd hints and empty copy, accent for the current selection, and token colors for recipient chips, selected dispatch style and focus rings.
- **Verification.** `design-theme.test.cjs` adds a regression test asserting the picker is the topmost element over the note list and uses the dark heading/footer/ink tokens; local 1440px light and dark captures were reviewed.

## Twelfth pass: Voice player dark gaps

- **Saved voice player.** The saved transport already resolves its waveform, track, quiet and contrast variables through `light-dark()`; the remaining hardcoded light rules were the compact player text, preview bubble and controls, the audio options menu button text, and the transcript editor textarea. Targeted dark overrides now use the existing `--voice-wave-played` light-dark value for play/retry/option actions, secondary and focus tokens for compact copy and rings, dark paper for the preview bubble and transcript field, and leave the upstream light-dark variables intact.
- **Verification.** `tests/web/voice-waveform.test.cjs` adds a dark appearance test for play, time, waveform colors and option actions. Local 1440px captures of the saved player and its open options menu in light and dark were reviewed using the real player markup injected into a synthetic note card, because the preview dataset has no saved audio records.

## Thirteenth pass: Citation and source preview dark appearance

- **Inline citations.** Citation chips kept the light `#eef3ef`/`#375a4b` pair in dark answers; they now use the dark accent wash `#26382e` with `#c0e1c9` text and a calmer underline, and hover/expanded states step to `#2f4437` with focus rings on the shared focus token.
- **Cited-source preview.** The excerpt sheet used a radial light-paper gradient, dark ink, light outline and `#375a4b` open action in every theme. Dark overrides now render the sheet as a dark radial paper (`#232c25` → `#202821` → `#1c231d`), ink excerpt text, secondary provenance/date/excerpt labels, a dark excerpt rule, an accent Open cited version action, error status `#efb0a8` and matching dark shadows.
- **Source preview panels.** `source-preview-trigger`, its panel, dismiss/open/file actions, separators, excerpt border, attachment labels and disabled file copy now follow the same dark surface and accent rules as the citation sheet.
- **Verification.** `tests/web/card-citations.test.mjs` adds a dark appearance test for the inline chip, cited-source preview and source preview panel; local 1440px light and dark captures were reviewed using the real citation markup injected into a synthetic note card.

## Fourteenth pass: Answer view paper surface

- **Paper container and passage cards.** Structured answer views previously floated directly on the chat canvas as loose tinted cards. The view now sits on a warm/dark paper container with a faint accent border, 18px radius, quiet shadow and 16/18px padding; passage cards inside keep their tinted paper but gain a hairline accent border so they read as stacked source cards rather than floating rectangles.
- **Heading hierarchy.** View headings were 1.08em bold sans; they now use the display serif at 1.32em/1.28 with relaxed tracking, matching page and card titles elsewhere in Tormie.
- **Columns and disclosures.** Column groups with three or more children stay single-column until the card content reaches 690px, avoiding orphan 2+1 rows on typical chat widths. Disclosures get a top hairline and a rotating accent chevron beside the summary label (no default expansion change). Reset aligns as a quiet trailing action.
- **Verification.** The answer view fixture was rendered in light and dark at 1440px and 390px (0 horizontal overflow); a synthetic heading, three-column group and open disclosure confirmed the serif heading and single-column fallback at 700px card width with the 690px container threshold. The existing json-render conversation test passes and now asserts the 18px paper radius, 1px border and flex disclosure summary.

## Fifteenth pass: Agents overview and Trash copy

- **Agents overview dark copy.** The web Agent space does not carry the `--agent-*` variables scoped to Mac settings, so its proactive notice (`var(--agent-muted,#65716b)`) and schedule shortcut summary (`var(--agent-muted,#58685d)`) fell back to light greys on dark paper (2.98:1 and 2.56:1). Explicit dark overrides now use secondary ink for both and the dark line token for the schedule shortcut border.
- **Trash light copy.** Muted Trash header, count and empty-hint copy landed at 4.44:1 on the light field surface; a light-only override darkens those lines to `#5f6d63` while dark appearance keeps its tokens.
- **Broader coverage audit.** Agents, Tags, Trash and Connections & Skills were scanned in light and dark at 1440px: all now report 0 low-contrast text and 0 horizontal overflow. Mobile Share studio at 390px and 320px in both themes also passed (0 offenders, 0 inner scroll overflow, dialog 374/304px wide).
- **Verification.** Tests were added to `tests/web/agent-workspace.test.cjs` for the dark notice/schedule colors and to `tests/web/record-trash-workspace.test.cjs` for the light Trash hint color.

## Sixteenth pass: Agents Proactive switch and coverage checks

- **Shared Proactive switch on Agents.** The Agents overview rendered the Proactive Mode control as a native square checkbox because the shared `role="switch"` pill rules lived only in `account-settings.css`, which the Agents page does not load. Matching switch styles now live in `agent-workspace.css`: the label row is flex space-between with a 38×22 pill at the right, off-track `#858d89` in light and `#4a594e` in dark, checked track `#397356` / `#7fb894`, with contrasting knobs and a 16px translate transition. It now matches Settings and the onboarding guide.
- **Additional coverage checks.** Library Spaces/Collections/Memory, Notes inline edit mode, the capture place picker, mobile Agents / Connections & Skills / Trash at 390px and the Calendar date interaction were scanned in light and dark: 0 low-contrast elements and 0 document horizontal overflow. Mobile Settings tab overflow and the Agents draft strip remain intentional horizontal scrollers.
- **Verification.** `tests/web/agent-workspace.test.cjs` now asserts the switch appearance, 38×22 geometry, dark checked track/knob colors and 16px knob translate; local 1440px light and dark Agents captures were reviewed.

## Seventeenth pass: Schedule dialog dark surface

- **Sidebar Schedule dialog.** The calendar Schedule modal (`dialog.tm-agenda`) rendered as a bright white sheet in dark appearance because the later agenda override hardcoded `background:#fff; color:#242824` over the earlier token rule. Dark overrides now give it dark paper `#202821`, ink `#eef2ea`, a dark backdrop and shadow, dark menu buttons, source excerpt and inputs, a dark follow-up separator, and light-accent export/save actions (`#9cc9a8`/`#7fb894` on `#10241a`). Light appearance is unchanged.
- **Coverage checks.** Mobile Settings sections at 390px (Account, General, Security, Automations, Devices, Privacy, Saved permissions, Library, Developer access, Advanced) passed in light and dark with 0 offenders and 0 horizontal overflow. Library Spaces/Collections/Memory, Notes inline edit mode, the capture place picker, mobile Agents/Connections/Trash and the Calendar day interaction were also scanned clean; intentional horizontal scrollers (Settings tabs, Agents draft strip) remain.
- **Verification.** `tests/web/account-onboarding-integration.test.cjs` adds a dark Schedule test asserting the dialog, source excerpt, title field and export/save action colors in the editor state. Local 1440px light and dark captures of the empty dialog and a representative editor state (real markup injected because the synthetic preview has no plans) were reviewed with 0 contrast offenders.

## Eighteenth pass: Places search placeholder

- **Places search placeholder.** The Places header and place-editor search inputs used the browser default placeholder grey `rgb(124,124,119)`, measuring 3.79:1 in light and 3.83:1 in dark. Both now use the Places muted token at full opacity (`#59655b` light on `#f2f4ef`, `#aab6aa` dark on `#1c231d`).
- **Placeholder sweep.** A placeholder-aware contrast pass across Notes (closed and opened composer), Chat, Library, Places and Settings in light and dark now reports 0 inputs below 4.5:1.
- **Verification.** `tests/web/design-theme.test.cjs` asserts the Places editor search placeholder is `rgb(170, 182, 170)` with opacity 1 in dark appearance; the placeholder audit returned empty offender lists in both themes.

## Nineteenth pass: Desktop-wide placeholder token

- **Remaining native placeholders.** Extending the placeholder sweep found three fields still using the browser default grey: Tags "Find a tag" (3.94:1 light, 3.95:1 dark), Share studio "Chapter title" (4.19:1 light, 3.92:1 dark) and Connections & Skills link "https://…" (4.19:1 light, 3.92:1 dark). A single desktop-scoped rule on `:is(input, textarea)::placeholder` now applies `var(--mac-secondary, #59655b)` at full opacity across the app, including dialogs appended outside the desktop root; component rules keep the same token values.
- **Full placeholder sweep.** Notes (closed and opened composer), Chat, Library, Places, Settings, Tags directory, Trash, Share studio, Agents and Connections & Skills now report 0 placeholder fields below 4.5:1 in both appearances.
- **Verification.** `tests/web/design-theme.test.cjs` adds a desktop placeholder test asserting `rgb(89, 101, 91)` light and `rgb(170, 182, 170)` dark with opacity 1.

## Twentieth pass: Memory empty state mark

- **Memory empty states.** The Library Memory empty and search-empty views showed only a centered serif question and one line of guidance, unlike Collections, Places, Trash, Search and Spaces which lead with a rounded icon tile. Both Memory states now include the same 43px rounded mark: an insight sparkle for no memories and a search glyph for no matches, built from `--library-surface` / `--library-accent` tokens (light `#f2f4ef` / `#3e6650`, dark `#26382e` / `#9cc9a8`) with a 14px bottom margin.
- **Trash item audit.** A delete/restore round trip with one synthetic note confirmed populated Trash items and the deletion notice pass contrast and overflow checks in light and dark before restoring the synthetic data.
- **Verification.** `tests/web/personal-memory.test.cjs` now asserts the 43px mark on the empty state; the targeted Library Memory test passes 1/1 and local 1440px light/dark captures were reviewed.

## Twenty-first pass: Agents title parity

- **Agents title across appearances.** The Agents overview h1 was 24px bold sans in light appearance but a 30px/560 display serif only inside the dark media block. The display serif styles (30px, weight 560, line-height 1.16, `letter-spacing:-.02em`) now live in the base rule and the duplicate dark override is removed, so light and dark show the same title.
- **Verification.** `tests/web/agent-workspace.test.cjs` asserts the light heading resolves to the display serif, 30px and weight 560 before switching to dark. Local 1440px light and dark Agents captures were reviewed after the change.

## Twenty-second pass: People card desktop tokens

- **People card surface.** The shared People card relied on CSS system colors (`Canvas`/`CanvasText`), which rendered as neutral `#151615` with pure white ink inside the warm desktop dark theme and as cool white in light. Inside the shared desktop root the card now maps to `color-mix(in srgb, var(--paper) 96%, #558265)` with `var(--ink)`, and its inputs/textareas use `var(--paper)`/`var(--ink)`, matching the warm paper tokens in both appearances. Standalone and legacy contexts keep the system-color fallback.
- **Verification.** `tests/web/design-theme.test.cjs` adds a dark People card test asserting ink `rgb(238, 242, 234)` and input paper `rgb(32, 40, 33)`. Local 1440px light/dark captures of an injected People card were reviewed with 0 contrast offenders.

## Twenty-third pass: Chat MCP review dialog

- **MCP review dialog surface.** `.chat-mcp-review` was appended to `document.body` but used `color: inherit; background: Canvas`, inheriting outside the desktop root and risking a system-colored sheet in dark appearance. It now resolves `--tormie-text`, `--tormie-surface-raised` and `--tormie-line` tokens, with tokenized input/select fields, a stronger dark shadow/backdrop, label line-height 1.5 and 4px spacing before inputs so labels no longer touch the field border.
- **Verification.** `tests/web/design-theme.test.cjs` adds a dark MCP dialog test asserting paper `rgb(32, 40, 33)`, ink `rgb(238, 242, 234)` and field surface `rgb(27, 34, 28)`; local 1440px light/dark captures of the injected dialog were reviewed with 0 contrast offenders.

## Twenty-fourth pass: Answer view arrival

- **Generated UI arrival feedback.** Structured answer view cards appeared with no entrance transition, leaving generated UI feeling abrupt next to the other quiet motion in the product. `.answer-view` now runs a 180ms fade-and-rise (`translateY(4px)` to rest) using the shared ease-out curve, and `prefers-reduced-motion: reduce` disables it.
- **Verification.** The json-render conversation test asserts the computed `animationName` is `answer-view-arrive`; existing interaction checks still pass unchanged.

## Twenty-fifth pass: First-run welcome guide contrast

- **Welcome card muted copy.** On a fresh account the Getting started card sits on the light Notes canvas (`#f2f4ef`). Its intro sentence, Connect Notion control and note, and Skip for now action used `#6d746b` (4.35:1), just under AA for their 13–16px sizes. Inside the light feed only, the guide now maps muted text to secondary ink `#59655b` (5.52:1 on the note canvas); dark appearance keeps its secondary token and the full-page guide on `#fffefa` paper is unchanged.
- **Fresh-account coverage.** New synthetic accounts were registered against the local service to reach the real first-run guide: the welcome card at 1440, 390 and 320px in light and dark, the full Getting started page opened from Settings in both appearances, and the note-import source chooser. All report 0 low-contrast text and 0 horizontal overflow.
- **Verification.** `tests/web/account-onboarding-integration.test.cjs` adds a test asserting the welcome guide copy and Skip action resolve to `rgb(89, 101, 91)` on the light canvas and `rgb(170, 182, 170)` in dark, with contrast above 4.5:1. The full file passes 16/16, `tests/web/onboarding.test.cjs` 9/9 and `tests/web/optional-guide-boot.test.cjs` 10/10; `npm run check` passes. Local 1440px, 390px and 320px captures were reviewed.

## Twenty-sixth pass: Film rating stars

- **Filled star contrast.** Film shelf cards, list rows and the film detail header drew ratings in hardcoded `#b97819`, measuring 3.61:1 on light paper `#fffefa` and 4.16:1 on dark paper `#202821` at 14px. Filled stars now use a deeper amber `#8a5e12` in light appearance (5.64:1) and `#d9a45a` in dark appearance (6.79:1), with one dark override beside the existing `.cl .film-stars` rule.
- **Empty star visibility and shape.** Remaining rating slots shared the filled-star glyph and drew it in `var(--library-rule)` (1.25:1 light, 1.38:1 dark), so the denominator was almost invisible. Empty slots now render as outline stars (`☆`) in the library muted token (`#59655b` light, `#aab6aa` dark; 6.06:1 and 7.20:1), so the rating reads by shape as well as color while the `role="img"` label stays unchanged.
- **Verification.** `tests/web/design-theme.test.cjs` adds a light/dark test asserting the filled and empty star colors and their contrast against the library paper. Local synthetic captures of the film shelf in both themes report 0 contrast offenders and 0 horizontal overflow; the earlier shelf, detail and list scans at 1440px and 390px found only these star colors; `npm run check` passes.

## Twenty-seventh pass: Film entry remove action

- **Danger action contrast.** In the film entry editor, Remove entry drew `#b9604e` directly: 4.29:1 on light paper `#fffefa` and 3.49:1 on dark paper `#202821` at 13px. `.cl button.cl-danger` now uses the shared error token (`--tormie-error`: `#96453e` light, `#efb0a8` dark), matching other destructive actions at roughly 6.5:1 and 8.3:1.
- **Film form coverage.** Add film, Log film and Edit entry forms were scanned at 1440px in light and dark with seven synthetic films: 0 low-contrast text, 0 horizontal overflow, no page errors. Only the Remove entry text had failed before the change.
- **Verification.** The design-theme test now also asserts Remove entry resolves to `rgb(150, 69, 62)` in light and `rgb(239, 176, 168)` in dark with contrast above 4.5:1 alongside the star checks. Local captures of all three forms were reviewed.

## Twenty-eighth pass: Capability dialog first-open styling

- **First-open style flash.** The shared Plugins / Connections & Skills dialog created its dialog element and called `showModal()` before its lazily appended `capability-settings.css` had loaded. On first open in dark appearance (for example from Agents → Tools), the sheet appeared briefly with generic light fallback styling (translucent white background, dark ink, 520px width) before snapping to the final dark 720px surface. `open()` now waits for the capability stylesheet link to load or fail before showing the dialog, and re-checks disposal, identity and open state afterwards.
- **Verification.** A dark-mode timing probe of Agents → Tools sampled the dialog on open: before the fix it showed `rgba(255,255,255,0.94)` / `rgb(41,41,41)` at 520×110 through 700ms, then `rgb(32,40,33)` / `rgb(238,242,234)` at 720×912; after the fix the dialog is absent at 0ms and already the final dark surface at 150ms. `tests/web/capability-settings.test.cjs` adds a regression test that delays the stylesheet response and asserts no dialog is rendered until the sheet is released, after which it opens with the Tormie notes list. Root-mode rendering stays synchronous once the stylesheet is loaded, the full `tests/web/capability-settings.test.cjs` suite passes 45/45, and `npm run check` passes.

## Twenty-ninth pass: Delete account dialog dark actions

- **Disabled bright island.** In dark appearance, the Delete account dialog's disabled submit button kept the light-only `#eee9e6` background and `#776a63` text, so a light pill floated on the dark dialog. The dark theme now uses the same disabled surface as other dark buttons (`#2a352c` with `#a6b3a6`, about 5.9:1).
- **Enabled danger contrast.** Once DELETE was typed, the enabled submit used the dark danger token `#efb0a8` as a fill with inherited white text, measuring roughly 1.8:1. Dark appearance now draws enabled destructive actions with dark ink `#10241a` on the light danger fill (about 9.0:1) and a lighter hover fill `#f5c6bf`.
- **Dialog audit.** Dark-mode settings dialogs for profile, password, credential and delete were scanned for bright surfaces: profile, password and credential were clean (only the intentional account portrait appears), and the delete dialog's disabled button was the only flagged surface before this fix. After the fix, the disabled button resolves to `rgb(42, 53, 44)` / `rgb(166, 179, 166)` and the enabled state to `rgb(239, 176, 168)` / `rgb(16, 36, 26)`.
- **Verification.** `tests/web/settings-refinement.test.cjs` adds a dark test asserting the disabled and enabled button colors and >4.5:1 contrast after typing DELETE. Local dark captures of both states were reviewed with no page errors. The full `tests/web/settings-refinement.test.cjs` file passes 17/17 and `npm run check` passes.

## Thirtieth pass: Delete account disabled label in light

- **Light disabled action contrast.** The light Delete account dialog drew its disabled submit button text in `#776a63` on `#eee9e6` (4.33:1), just under AA. It now uses `#6b5f58` on the same pale rose surface (about 5.1:1), keeping the pending destructive action readable without making it look enabled. The dark disabled surface and both enabled states remain as set in the previous pass.
- **Verification.** The settings-refinement test now asserts light disabled and enabled colors plus dark disabled and enabled colors, all above 4.5:1 contrast. Full `tests/web/settings-refinement.test.cjs` passes 17/17 and `npm run check` passes; local light and dark captures were reviewed.

## Coverage confirmations

Additional browser passes with the shared contrast scanner found no new low-contrast text, missing dark surfaces or horizontal overflow:

- Sign-in at 1440px and 390px in light and dark; the serif welcome heading, fields, primary action and paper scene stay consistent.
- Populated Trash: one synthetic note was created, deleted, reviewed in both themes and restored; item rows, expiry copy, Restore and the deletion notice all passed.
- All six Agents workspace tabs (Overview, Workspace, Tools, Tasks, Connections, Activity) and all five Connections & Skills tabs (Connect Apps, Connections, Skills, Reference links, Preview) in both themes.
- Chat Sources and Chat history panels, the emoji shortcut row and its attachment panel; all follow the current theme surface.
- Library Spaces/Collections/Memory, the Memory add panel, Notes inline edit mode, the capture place picker, mobile Agents / Connections / Trash at 390px and the Calendar day interaction.
- Dark-mode bright-surface heuristic over Notes, Chat, Calendar, Library, Places and Settings: only the intentional light portrait avatar tiles remain.
- Placeholder-aware pass over Notes (closed and opened composer), Chat, Library, Places, Settings, Tags, Trash, Share studio, Agents and Connections & Skills: no placeholder below 4.5:1.
- First-run Getting started guide: fresh synthetic accounts in light and dark at 1440, 390 and 320px, the full guide page opened from Settings, and the note-import source chooser.
- Library Collections Films: seven synthetic films across the gallery shelf, list view and film detail at 1440px and 390px in light and dark; after the star fix the shelf reports no low-contrast text or horizontal overflow.
- Films forms: Add film, Log film and Edit entry at 1440px in light and dark with seven synthetic films; 0 low-contrast text and 0 horizontal overflow, with Remove entry using the shared error token.
- Collections management: New category and Customize category at 1440px in light and dark, plus the Add film form at 390px; 0 low-contrast text and 0 horizontal overflow.
- Onboarding note-import preview: three synthetic Markdown files previewed and the Choose notes list expanded at 1440px and 390px in light and dark; 0 low-contrast text and 0 horizontal overflow.
- Help & support panel at 1440px in light and dark; 0 low-contrast text and 0 horizontal overflow. The desktop panel links to the help guide and email support rather than the legacy feedback form.
- Dark-mode bright-surface heuristic over the secondary surfaces (Tags, Agents overview, Trash, Connections & Skills, Help and Share studio): no unintended light panels; the only bright candidates were Library Space/Word cover art, the account portrait and Share studio's theme swatch samples.
- Dark-mode Settings dialogs (profile, password, credential and delete): profile, password and credential report no unintended bright surfaces; the delete dialog's disabled and enabled danger actions are covered by the twenty-ninth pass.
- Dark-mode note detail and Edit places dialogs at 1440px: 0 unintended bright panels and 0 horizontal overflow; the Places editor shows only the dark paper surface with light ink.
- Settings Automations (`capture`) at 1440px dark and Library Collections/Memory tabs: 0 bright-surface candidates, 0 low-contrast text and 0 horizontal overflow.
- Fresh synthetic account at 1440px (Notes with the Getting started welcome card, empty Trash and empty Places) in light and dark: 0 low-contrast text, 0 horizontal overflow and no dark bright surfaces.
- Open note composer in dark appearance at 1440px (Vditor editor): capture surface and editor reset resolve to `rgb(32, 40, 33)` with light ink; 0 low-contrast text, 0 horizontal overflow and no bright surfaces.
- Library Spaces overview and Words detail at 1440px dark: 0 bright-surface candidates, 0 low-contrast text and 0 horizontal overflow; the Words view keeps the dark paper, light ink and monthly bars.
- Mobile dark bright-surface heuristic at 390px over Notes, Chat, Calendar, Library, Tags, Agents, Trash, Settings and Saved permissions: no unintended light panels and no horizontal overflow.
- 320px secondary pages in light and dark: Notes, Chat, Calendar, Library, Tags, Agents, Trash, Settings and Saved permissions report 0 low-contrast text and 0 horizontal overflow.
- Films at 320px in light and dark: two-column gallery, 288px Add film form and film detail all report 0 low-contrast text and 0 horizontal overflow.

## Wrap-up

- **Scope delivered.** Shared Web/Mac account workspace visual language: semantic light/dark paper and ink tokens, display serif page titles, quiet controls and unified empty states across Notes, Chat, Calendar, Library (including Films, Spaces and Memory), Places, Settings, Agents, Connections & Skills, Share studio, Trash, the first-run guide and dialogs.
- **Evidence.** The thirty passes above record each fix and its regression checks; the coverage confirmations record clean light/dark and multi-width sweeps at 320, 390, 768 and 1440px. Checks run in the final passes include `npm run check`, `tests/web/capability-settings.test.cjs` (45/45) and `tests/web/settings-refinement.test.cjs` (17/17).
- **Documented boundaries.** Native iOS SwiftUI visual verification (no simulator runtime available here), a rebuilt Mac app window pass, a manual appearance override, rendered share-image canvas themes, live Places basemap tiles and legacy non-desktop services keeping their light layout remain outside the verified scope.
