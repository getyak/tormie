# Interface i18n implementation plan

**Goal:** Make Japanese, Simplified Chinese and Traditional Chinese complete interface languages on Web, Mac, iPhone, Watch, Windows, the website and the service's visible surfaces, with no English fallback.

**Architecture:** One canonical catalog in `packages/i18n/catalog/`, a zero-dependency runtime for JavaScript clients, generated Swift and C# accessors for native clients, and gates in `npm run check` that detect missing keys and flag untranslated copy for review. Interface language is a device preference and is independent of Agent reply language.

**Baseline:** `7a5582ee` on `main`. Evidence: [the design](../specs/2026-12-13-interface-i18n-design.md) and [the inventory](../../i18n-inventory-2026-12-13.md).

**Status:** proposed. No phase below has started, and each open decision blocks its dependent work, including preference scope in phase 1, legal review in phase 6 and any index migration in phase 7.

## Work order

1. **Foundation.** Create `packages/i18n/` with the four catalogs, the runtime module and its tests. Add `scripts/i18n-codegen.mjs`, language-aware per-site baselines and the parity, drift and copy gates in `scripts/check.mjs`. Retain the existing inventory command for triage only. Add `npm run i18n:codegen`.
   - Interfaces: `t(key, params)`, `setLocale`, `resolveLocale`, `onLocaleChange`, `formatDate`, `formatTime`, `formatDateTime`, `formatRelative`, `formatNumber`, `formatBytes`, `formatDuration`.
   - Tests: locale resolution including Chinese script mapping, plural selection, formatter output per locale, missing-key failure, placeholder mismatch, fallback counter, and replacing one legacy literal with a new one at equal count.
   - Acceptance: gates fail on a deliberately broken catalog and pass on the real one; no user-visible change yet.

2. **Web and Mac.** Replace inline copy in `apps/web` and `apps/macos-prototype/web` with catalog calls, largest files first (including `assistant-ui` and native Mac Swift). Bundle browser-compatible catalog modules under `apps/web`, list them in `desktop-assets.json`, and verify Web serving, offline caching and packaged Mac imports without repository access. Turn the placeholder interface-language row into a working, persisted setting in `account-settings-view.mjs` and `account-ui.mjs`, and update the test that asserts it is disabled. Load the matching Vditor pack instead of only `en_US`. Remove hardcoded locales from formatting.
   - Tests: per-locale smoke for sign-in, capture, reading, search, settings, chat and share; draft and caret survive a language switch; account isolation of the preference.
   - Acceptance: zero untranslated literals in both surfaces, zero fallback events, layout reviewed at 1512/390/320 px in all four locales.

3. **iPhone and Watch.** Generate `apps/ios/Generated/L10n.swift`, migrate SwiftUI copy starting with `Tormie.swift`, `LiveSheets.swift`, `LiveWorkspace.swift` and `WorkspaceStore.swift`, then the watch sources. Apply the interface locale through the environment, add localized `InfoPlist.strings` for the app, watch, widget and share targets in `project.yml`, and copy them in `build.sh`. Include the generated source in each applicable Xcode target and explicit `swiftc` source list, including tests. Add the setting to iPhone and Watch.
   - Tests: `npm run test:ios` stays green with `en`; add locale cases for formatting, composition and settings persistence.
   - Acceptance: both build paths show identical localized copy; bundle inspection shows localized permission strings; simulator screenshots per locale.

4. **Windows.** Generate `Tormie.Windows.App/Generated/L10n.g.cs`, move XAML literals in `NotesPage.xaml`, `App.xaml`, `ChatPage.xaml`, `SettingsPage.xaml`, `MainWindow.xaml` and `SignInWindow.xaml` to bindings, and localize ViewModel text. Declare supported languages in the manifest.
   - Tests: existing `Tormie.Windows.Tests` stay green; add locale and formatting cases.
   - Acceptance: `windows-desktop.yml` passes and a Windows capture shows each locale without clipping.

5. **Service-visible surfaces.** Build the `error.<code>` catalog starting with the 546 statically detected codes and reviewing computed codes separately, map them in each client with a localized unknown-code fallback, and localize the server-rendered connection, management and review pages with `Accept-Language` and `lang`. Keep `message` English on the wire.
   - Tests: a sample of codes per surface renders localized text; unknown and absent codes show only localized generic text, concurrent requests in different languages stay isolated; server pages render per `Accept-Language`.
   - Acceptance: no user-visible English error remains in any locale run, and API consumers still receive the unchanged contract.

6. **Website.** Add `/ja/`, `/zh-hans/` and `/zh-hant/` routes with `hreflang`, canonical URLs and sitemap entries; negotiate `Accept-Language` in `apps/website/worker/index.mjs`; translate marketing and playground copy. Legal pages wait for the owner decision.
   - Tests: worker negotiation, route generation and existing website tests.
   - Acceptance: crawl shows complete locale coverage and no mixed-language page.

7. **Retrieval and fonts.** Implement locale-aware segmentation, kana folding, per-language stopwords and the accepted Chinese-variant indexing with its `note_fulltext` migration; apply the accepted share-card and reading font decision.
   - Tests: kana and half-width variants, 2-character terms, Traditional/Simplified pairs, index rebuild and rollback.
   - Acceptance: the same query returns identical ranked IDs across interface languages. Test kana equivalents and approved script variants separately and measure query cost. Cross-language translation is out of scope.

8. **Acceptance and release.** Run the per-locale matrix across browser, Mac, iPhone simulator, Watch, Windows and website; assert zero fallback events; record store metadata status; write the delivery record that separates verified, unverified and physical-device gaps.

## Review focus

- Interface language never changes Agent reply language, saved content, tags, citations or running work.
- A missing key fails the build; a runtime English fallback cannot ship silently.
- Both iPhone build paths behave identically after localization.
- The service contract is unchanged: `message` stays English, clients localize by `code`.
- Chinese-variant search migration keeps the pending-queue triggers and rollback path intact.
- Tests pin `en` as the source locale unless a test explicitly exercises another one.
- Every phase reports what was actually run and what remains unverified, including physical devices.
