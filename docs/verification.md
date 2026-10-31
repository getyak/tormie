# Foundation verification

Date: October 30, 2026 (Asia/Singapore). Scope: the local repository migration, not production release acceptance.

## Fresh checks

| Check | Current evidence |
| --- | --- |
| Preview-server boundaries | 2 Node tests passed: allowlisted files only, no repository file serving, read-only methods and service-worker headers |
| Final browser and tooling suite | `npm test`: 11/11 passed (9 Chromium interaction tests plus 2 preview-server tests), including the final original-whitespace regression |
| Original whitespace regression | Failed against inherited trimming, then passed after preserving original capture/edit values and the edit field's leading newline |
| Native core after independent review | 16 checks passed, including Unicode/English reply splitting, queue persistence, follow-scroll, capture controls, original whitespace and cited-snapshot selection |
| Native simulator after independent review | Built with iOS SDK 26.4 for arm64 from the migrated source directory; ad hoc signature verified |
| Proposed contracts | 5 offline schema/example consistency checks passed; no API, database or authorization execution |
| Brand generation | `npm run design` generated the external specimen from tracked source and shared tokens |
| Brand specimen behavior | 1512px, 390px and 320px fit; correction retains original text and returns focus, draft preview neither sends nor writes storage, dark swatches update, reduced-motion transitions stop; no external requests or console errors observed |

Earlier design handoff counts are not treated as current verification. Native checks cover the Foundation core and compilation; the revised SwiftUI inspection view has not been launched or gesture-tested during this migration.

## Observed visual output

Fresh Chromium screenshots cover 1512px and 1920px desktop layouts and 390px and 320px narrow layouts. The typography and metadata use the shared baseline. A 320px header overflow introduced by the larger readable metadata was reproduced, then corrected by reducing header spacing while keeping the text size. The browser layout regression passed after that change.

Desktop and narrow-screen output, source-version inspection and the distinction between originals and simulated replies were inspected visually. Browser screenshots and disposable test files are kept in ignored `.local/web-tests/`, not in Git. The brand specimen uses synthetic content; its dark palette is exploratory and does not mean the application supports dark mode.

## Independent review

An independent read-only review checked migration paths, storage namespaces, source-version behavior, native portability, privacy boundaries and claim accuracy. It identified original-text trimming, native cited-snapshot navigation and missing action names on native primary controls. All three were addressed: the Web regression checks original whitespace and version history, the native regression checks snapshot selection, and the three native controls have explicit English action names. The review also confirmed that the tracked brand generator addresses specimen portability.

## Remaining limits

No product deployment, push, DNS/email change, organization membership change, real account import or external Agent connection was performed. No real user records or runtime exports were copied.

AI, voice, upload and device-continuation behavior remain simulations. Browser-local and native-local persistence are prototype implementations, without production encryption, synchronization, recovery or storage-failure guarantees. The Web file round-trip uses synthetic test files. Native compilation and Foundation tests do not verify the live SwiftUI layout or gestures.

Safari, Firefox, physical iPhones, VoiceOver speech, native keyboard states, Dynamic Type, long-term storage durability, eviction/quota failure, permissions and multi-device conflicts remain unverified. The native prototype still uses inherited fixed-size system fonts. Proposed contracts do not establish database transactions, authorization, deletion or sync behavior.
