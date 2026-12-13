# Interface internationalization for Japanese, Simplified Chinese and Traditional Chinese

Status: proposed design, 2026-12-13. Not owner-approved and not implemented. Evidence was collected from `main` at `7a5582ee` and is reproducible with [the inventory](../../i18n-inventory-2026-12-13.md). [The implementation plan](../plans/2026-12-13-interface-i18n.md) is separate. Nothing here changes product behavior until the owner accepts the open decisions in this document.

For an alternative interaction model, code review findings and revised rollout, see the [second proposal](2026-12-13-interface-i18n-v2.md). Both remain proposals.

## Outcome

A person can use Tormie entirely in Japanese, Simplified Chinese or Traditional Chinese on Web, Mac, iPhone, Apple Watch, Windows and the website. Every app-controlled label, menu, setting, status, error, date, number and share card follows the chosen language, with no English fallback and no mixed-language surfaces. English stays the source language. The person's own notes, tags, Agent replies, citations and file names are never translated by the interface.

Interface language is independent of [Agent reply language](../../macos-analysis-language-2026-11-10.md). Choosing Japanese for the interface does not change the language an Agent replies in, and a reply-language change never rewrites the interface. That separation is an existing decision and this design preserves it.

## What complete support means

The work is finished only when every requirement below holds, with the named evidence. A locale that passes a subset of these is not "supported".

| # | Requirement | Evidence that would prove it |
| --- | --- | --- |
| R1 | Every interface string comes from a catalog, and every key exists in `en`, `ja`, `zh-Hans` and `zh-Hant`. | Catalog parity check fails `npm run check` on any missing key. |
| R2 | No hardcoded interface copy remains in product source, and no new copy can be added outside a catalog. | Triaged findings reach zero. Source checks and rendered UI review cover the gaps in the inventory. |
| R3 | A release build never falls back to English for an interface string. | A per-locale run reports zero fallback events, and missing keys fail the build rather than the runtime. |
| R4 | Interface language is a working, persisted setting on every client, defaulting to the system language, isolated per account workspace. | Setting saves, survives restart, does not leak across accounts, and does not disturb drafts or running work. |
| R5 | Dates, times, relative times, numbers, durations, byte sizes and plurals use the resolved locale, with no hardcoded locale in product code. | Search for hardcoded `'en'`/`en-GB`/`en-CA` locale arguments in product source returns no interface formatting. |
| R6 | Typography is correct for each locale at every supported size: no clipping, overlap or broken line rules at 320 px, desktop widths, Dynamic Type and Watch sizes. | Fresh per-locale screenshots at 1512/390/320 px plus simulator and Windows captures, reviewed against the rules below. |
| R7 | Input behaves: IME composition, selection, copy, undo and drafts survive a language switch, and search works during composition. | Composition tests in each locale; switching language with an unsaved draft keeps the draft and caret. |
| R8 | Search finds the same notes in every language: kana folding, locale-aware segmentation, per-language stopwords, and the accepted Chinese-variant behavior. | Query tests for kana variants, half-width forms, Traditional/Simplified pairs and 2-character terms. |
| R9 | Every service error a person can see is displayed in the interface language, or through a localized generic message when the code is unknown. | Exercise all statically identified codes plus unknown, computed and missing codes through the client adapters. |
| R10 | Server-rendered pages in the login, connection and review flows render in the requested language with a correct `lang` attribute. | Browser checks for each locale with a matching `Accept-Language`. |
| R11 | Platform metadata is localized: iOS/watchOS permission strings and app name, App Store listing, Windows manifest, website locale routes and `hreflang`. | Bundle inspection for each locale, store listing review, and website crawl. |
| R12 | Accessibility follows the interface language: accessible names, `lang`, screen-reader announcements and VoiceOver language. | Accessible-name audit per locale; VoiceOver language check on a simulator. |
| R13 | Content that must stay as authored is never translated: notes, tags, Agent replies, citations, file names, code, logs and API identifiers. | Explicit untranslated list in the catalog plus tests that assert original text survives a locale change. |
| R14 | Acceptance is recorded per locale and per client, with physical devices reported separately from simulators and browsers. | A delivery record that names each locale, client, check and remaining gap. |

## Current state

The repository has no localization infrastructure. There are no `.strings`, `.xcstrings`, `.resw` or `.resx` files anywhere, and `apps/ios/project.yml` declares no regions. Interface copy is written inline in every client.

| Surface | Product files | Lines | Candidate literals | Largest sources |
| --- | --- | --- | --- | --- |
| Web | 97 | 25,064 | 3,962 | `workspace.mjs`, `account-conversation.mjs`, `workspace-conversations.mjs` |
| Mac prototype | 118 | 14,423 | 2,757 | `web/app.mjs`, `server.mjs`, `account-api.mjs` |
| iPhone | 98 | 33,658 | 2,826 | `Tormie.swift`, `LiveSheets.swift`, `LiveWorkspace.swift` |
| Apple Watch | 9 | 1,721 | 116 | `WatchComponents.swift`, `WatchViews.swift` |
| Windows | 54 | 12,840 | 1,366 | `NotesPage.xaml`, `App.xaml`, `ChatPage.xaml` |
| Website | 35 | 3,436 | 421 | `playground/sample-replies.mjs`, `index.html` |
| Service | 103 | 20,079 | 3,477 | `connections.mjs`, `http.mjs`, `store.mjs` |
| Packages (CLI, MCP, importer) | 47 | 13,622 | 667 | `cli-rs/src/cli.rs`, `mcp/index.mjs` |

Counts are heuristic estimates from `scripts/i18n-inventory.mjs`: they include prompts, SQL, fixtures and identifiers, so triage decides the real number. See [the inventory](../../i18n-inventory-2026-12-13.md).

Facts that shape the design:

- **The setting already exists as a placeholder.** Web shows a static row `Interface language: English` in `apps/web/account-settings-view.mjs`, and Mac shows a disabled select marked *Coming later* in `apps/macos-prototype/web/account-ui.mjs`. A test asserts that it stays disabled (`apps/macos-prototype/tests/mentions-browser.test.mjs`), so enabling it is a deliberate behavior change.
- **Reply language is the only working language control.** `apps/macos-prototype/web/preferences.mjs` holds a ten-language catalog; the preference is Mac-local and unsynchronized, and the shared service has no reply-language field.
- **Search is partly CJK-aware already.** `server/note-index.mjs` uses an FTS5 trigram index plus a Han bigram column, and `apps/web/note-filter-terms.mjs` folds with NFKC and lowercasing and segments with `Intl.Segmenter('zh')`. Spelling tolerance is Latin-only (`server/card-search.mjs`), and OpenCC is used only by `server/place-search.mjs`.
- **Bundled fonts do not cover the target locales.** `design/fonts/manifest.json` lists Tormie Book (Noto Serif SC), Tormie Letter (LXGW WenKai Lite) and Tormie Cursive (Caveat, Latin only). Share cards and reading surfaces use them in `apps/web/share-core.mjs`. Verify kana coverage and regional glyph shapes in rendered cards before selecting assets.
- **iPhone has two build paths.** Release targets come from `apps/ios/project.yml` (app, watch, widgets, share), while `apps/ios/build.sh` and the `test-*.sh` scripts compile sources directly with `swiftc` and copy resources by hand. A bundle-only localization approach would silently disappear from the second path.
- **Windows has no resource system in use.** The WinUI 3 app has no `x:Uid` and no `.resw`; text sits in XAML and ViewModels. `Tormie.Windows.Core` already sets `InvariantGlobalization` to `false`.
- **The editor ships the packs we need.** `node_modules/vditor/dist/js/i18n` contains `ja_JP`, `zh_CN` and `zh_TW`, but `apps/macos-prototype/web/index.html` loads only `en_US`.
- **Service errors are already code-addressable.** `fail(status, code, message)` produces `{ error: { code, message, retryable } }`; the scanner finds 546 distinct codes in 1,299 static matches, excluding computed expressions. Clients currently display `error.message` directly, for example in `apps/web/account-records.mjs`.
- **The service renders English HTML.** Connection completion, connection management and external note review pages are English-only (`server/connections.mjs`, `server/connection-management-page.mjs`, `server/external-note-review-page.mjs`). `server/config.mjs` defines an `email` block, but no mail is sent today.
- **Tests are coupled to English copy.** `tests/` and the Mac tests contain 833 `getByText(` usages across 96 files that select text; iOS tests contain 1,045 `XCTAssert` calls.

## Locale model

Supported locales are `en` (source), `ja`, `zh-Hans` and `zh-Hant`, identified by BCP-47 tags. No region variants ship in the first release: `zh-Hant` serves Taiwan and Hong Kong readers, and `ja` serves all Japanese readers. Region variants remain an explicit later option.

Resolution order, evaluated once at start and again when the system language changes:

1. An explicit interface-language choice stored on this device.
2. The operating system or browser language, mapped to a supported locale. `zh-TW`, `zh-HK` and `zh-MO` map to `zh-Hant`; `zh`, `zh-CN`, `zh-SG` and `zh-MY` map to `zh-Hans`; `ja` maps to `ja`.
3. `en`.

Standalone server pages use the browser’s weighted `Accept-Language` list independently of app overrides. Ignore zero-weight entries and try the next supported language before defaulting to English. Explicit script subtags take precedence over region (for example, `zh-Hans-TW` stays Simplified).

An unsupported list resolves to `en` and never to a partially supported locale. A language switch takes effect immediately for chrome and re-renders mounted surfaces; it never reloads the page, discards a draft, cancels a run, or rewrites saved content.

## Preference ownership

Interface language is a device preference, stored locally by each client in its local settings store, keyed by service origin and authenticated account UUID. Before authentication use system defaults. Clear the active override on logout and resolve again on workspace changes. It is not sent to the service and requires no schema migration.

This follows the existing boundary: reply language is Mac-local, and cross-device preference synchronization is explicitly not implemented. A later account-level preference can be added behind the same resolution order, but the first release does not depend on it. Demo and other accounts stay isolated exactly as they are today.

## One catalog, four renderers

| Approach | Tradeoff |
| --- | --- |
| One canonical catalog in the repository, compiled into each platform | Selected. Four clients and two iPhone build paths stay consistent, translation review happens in one place, and drift is checkable. Cost: native localization tooling (String Catalog editing, `.resw` designers) is not used. |
| Platform-native catalogs per client | Uses each platform's conventions, but the same sentence is then stored four times, drift is invisible, and the `swiftc` test and simulator paths lose bundle resources. |
| A runtime translation service | No repository drift, but it adds a network dependency, a privacy question for interface text, and no offline behavior. Rejected. |

### Catalog source

Catalogs live in `packages/i18n/catalog/` as `en.mjs`, `ja.mjs`, `zh-Hans.mjs` and `zh-Hant.mjs`, each exporting one flat object of key to template. Module form avoids import attributes in browsers and Node, and the code generator imports the same files.

Key rules:

- Keys are stable identifiers in `area.surface.element` form, for example `notes.capture.save` or `settings.language.interface`. English text is never a key.
- Values are whole sentences or labels. Sentence assembly by concatenation is forbidden; use named placeholders such as `{count}` or `{name}`.
- Plurals use `{count, plural, one {...} other {...}}` resolved with `Intl.PluralRules`. Japanese and Chinese catalogs may supply only `other`.
- Values contain no HTML. Interpolated names and other untrusted values must remain text, with escaping at the rendering boundary. Rich text is composed from elements in code.
- Each entry carries an optional `maxLength` note used by the layout review, not by the runtime.

The untranslated list is part of the catalog contract and is enforced by tests: user notes and edits, tags, Agent replies and run activity, citations and source labels, file names and paths, code blocks, the product name Tormie, Agent display names, log and diagnostic text, and API, CLI and MCP identifiers.

### Runtime contract for JavaScript clients

`packages/i18n/index.mjs` exports `t(key, params)`, `setLocale(code)`, `resolveLocale(candidates)`, `onLocaleChange(listener)`, and formatters `formatDate`, `formatTime`, `formatDateTime`, `formatRelative`, `formatNumber`, `formatBytes` and `formatDuration`. Web, the Mac prototype and shared modules use only this module for interface copy. Server rendering uses a request-scoped translator and never mutates a global locale. On the client, setting a locale updates `document.documentElement.lang` and notifies subscribers; mounted surfaces re-render from their existing state.

Missing keys are a build error. At runtime an unknown key renders the key and increments a fallback counter that the acceptance run asserts is zero, so a silent English fallback cannot ship.

### Generated native accessors

`scripts/i18n-codegen.mjs` reads the catalogs and emits `apps/ios/Generated/L10n.swift` and `apps/windows/src/Tormie.Windows.App/Generated/L10n.g.cs`. Generated output is committed, and `npm run check` fails when it differs from the catalogs, so drift is visible in review.

### iPhone and Watch

The generated Swift table is compiled into every target, which keeps the Xcode targets and the direct `swiftc` builds identical and removes any dependence on bundle resources for interface copy. The interface locale is an app-level value applied through `.environment(\.locale, …)` and read by `L10n`; formatting uses `Date.FormatStyle` and `FormatStyle` with that locale rather than `Locale.current`.

Permission and app-name strings cannot come from a compiled table, so `apps/ios/Resources/{en,ja,zh-Hans,zh-Hant}.lproj/InfoPlist.strings` is added for the app, watch, widget and share targets in `project.yml`, and `build.sh` copies the same files into the simulator bundle. System prompts and app names follow the OS-selected app language. Verify them separately from the in-app workspace override.

### Windows

ViewModels expose localized properties, and XAML literals become bindings to a generated `L10n` wrapper that raises change notifications on a locale switch. Dates and numbers use `Windows.Globalization` formatters with the selected language. The app manifest declares the supported languages.

### Website

The site gains locale routes `/ja/`, `/zh-hans/` and `/zh-hant/` generated at build time, with `hreflang`, canonical URLs and per-locale sitemap entries. `apps/website/worker/index.mjs` negotiates `Accept-Language` for the root request only, never for explicit locale URLs. Provide a stable English URL and vary negotiated redirects by `Accept-Language`. Privacy, support and app-privacy pages are legal text: machine translation is not acceptable for them, and they are a release gate. An English-only notice leaves the locale incomplete.

### Service

The wire contract does not change. `message` stays English for logs, API consumers and the CLI. Clients map `error.code` to a catalog entry under `error.<code>` and fall back to a localized generic sentence without raw detail when a code is unknown. Preserve the structured code through every adapter. Inventory literal codes, review computed codes separately and test that raw messages never reach the UI, including when the code is absent.

Server-rendered pages read `Accept-Language`, resolve a supported locale, render localized copy and set `lang`. If outbound mail is ever added on top of the unused `config.email` block, its templates are localized by recipient language and that becomes part of this design.

## Formatting and typography

Formatting rules:

- All interface dates, times, numbers and durations go through the locale-aware formatters. Existing timezone choices stay unchanged; only the locale changes.
- No product code passes a hardcoded locale such as `'en'`, `en-GB` or `en-CA` to `Intl` or `toLocaleString`. Demo data that intentionally shows a fixed timezone keeps the timezone and loses the locale literal.
- Plurals and counts use `Intl.PluralRules`; Japanese and Chinese use the `other` form.
- Use `Intl.Collator` for display-only alphabetical lists. Preserve server ranking, pagination and cursor order for search results.

Typography rules:

- `lang` is set on the document and on any surface with a different language, including quoted originals.
- CJK body text uses a line height of at least 1.7; existing 1.85 values stay. No positive letter spacing is applied to CJK text, and no italics are used for CJK emphasis.
- Japanese uses `line-break: strict`; `word-break: break-all` is not used for CJK. Long unbroken tokens keep the existing `overflow-wrap` behavior.
- Font stacks are per locale and system-first: Hiragino Sans, Yu Gothic UI and Noto Sans JP for Japanese; PingFang SC, Noto Sans SC and Microsoft YaHei UI for Simplified Chinese; PingFang TC, Noto Sans TC and Microsoft JhengHei UI for Traditional Chinese.
- Punctuation follows the locale: Japanese and Traditional Chinese use corner brackets where quotes are needed, Simplified Chinese uses full-width double quotes, and Japanese avoids ASCII-only ellipsis.
- The reading and share-card fonts are a known gap. Tormie Book and Tormie Letter are Simplified Chinese fonts and Tormie Cursive is Latin-only, so test for mid-card fallback and incorrect regional glyphs. Either locale-specific assets with OFL licenses are added, or share cards use system fonts for `ja` and `zh-Hant`; this is an owner decision because of bundle size.

## Search and retrieval

Complete language support includes finding notes in that language.

- **Segmentation.** `Intl.Segmenter` uses the query's language rather than a fixed `zh`: `ja` for Japanese, `zh-Hans` or `zh-Hant` for Chinese, with the existing `zh` behavior kept for mixed input.
- **Kana folding.** Folding adds hiragana to katakana normalization and long-vowel handling on top of the existing NFKC step, so half-width, full-width and kana variants of the same word match. Index and query must use the same folding.
- **Short terms.** The trigram index cannot serve 2-character terms; Han bigrams have a dedicated column and kana bigrams need the equivalent, or a verified bounded scan. This must be measured, not assumed.
- **Stopwords.** The current stopword sets mix Chinese and English navigation words. Japanese and Traditional Chinese sets are added, and no language's stopwords may remove a term a person typed deliberately.
- **Spelling tolerance** stays Latin-only; it is not extended to kana or Han.
- **Chinese variants.** Matching a Traditional query against Simplified notes (and the reverse) requires an index change: OpenCC is already a dependency, so converted forms can be indexed in a separate column. This is a schema migration of `note_fulltext` that must preserve the pending-queue triggers and rollback safety, so it is an owner decision rather than an implicit change.
- **Interface language does not change retrieval.** Search scope, ranking and the Ask AI handoff behave identically in every locale.

## Testing and gates

- **Parity gate.** A check in `npm run check` fails when a key is missing from any locale, when a value is empty, a referenced key is undefined, placeholders differ or required plural forms are missing, or when generated native accessors differ from the catalogs.
- **Copy gate.** Use per-site findings, never aggregate counts. Check visible text and attributes in HTML, JSX, templates, Swift and XAML with language-aware rules. Include native Mac and assistant-ui. Reject new findings even if another disappears. Review computed text and rendered surfaces separately.
- **Locale runs.** Existing suites keep `en` as the source locale, so the 833 text selectors and 1,045 iOS assertions stay valid. A bounded per-locale smoke suite covers sign-in, capture, reading, search, settings, chat and share in each locale, and brittle text selectors are replaced by role or test-id selectors as each surface is migrated.
- **Formatting and layout.** Per-locale browser checks at 1512, 390 and 320 px, plus iPhone simulator and Windows captures, reviewed against the typography rules.
- **Fallback assertion.** Every locale run asserts zero fallback events.
- **Platform metadata.** Bundle inspection for permission strings, store listing review, and a website crawl for `hreflang` and locale routes.
- **Honest reporting.** Browser and simulator evidence is not physical-device evidence, and each locale's unverified items are named in the delivery record.

## Risks

- **Translation quality and ownership.** No translator is named. Machine translation of interface copy, legal pages and error text is a product risk, not only a wording risk.
- **Font bundle size.** Each bundled CJK font is roughly 14 MB as TTF and 5 MB as WOFF2 today; adding Japanese and Traditional assets affects every client download.
- **Test coupling.** Migrating copy will break text-based assertions unless the locale is pinned in tests.
- **Long tail.** Service prompts, tool descriptions and model instructions are English by design; they must be explicitly excluded rather than translated by a sweep.
- **IME regressions.** Re-rendering on locale change can break composition in editors; this is the most likely functional regression.
- **Store review.** Localized permission strings and listings are reviewed by Apple and Microsoft; untranslated or misleading strings can block a release.

## Decisions that need the owner

| Decision | Options | Recommendation |
| --- | --- | --- |
| Translation source | Machine translation with review; human translation; owner-authored | Human review of every catalog entry before a locale ships; legal pages reviewed separately |
| Share-card and reading fonts | Add Japanese and Traditional assets; use system fonts for those locales | Use system fonts first, add assets only if a visual review requires them |
| CLI, MCP and importer output | Localize; keep English | Keep English and document it as a developer surface |
| Cross-device interface language | Device-only; account-level sync | Device-only for the first release |
| Traditional Chinese regions | Single `zh-Hant`; add `zh-Hant-HK` | Single `zh-Hant` |
| Cross-variant Chinese search | Index converted forms; exact-script only | Index converted forms, with a migration reviewed on its own |
| Website legal pages | Translate now; keep English with a localized notice | Keep English until a human legal review exists |
