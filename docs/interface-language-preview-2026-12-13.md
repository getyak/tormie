# Interface languages · development preview

This is a partial implementation of the [language proposal](superpowers/specs/2026-12-13-interface-i18n-v2.md). The source exposes unfinished languages and follows system preferences by default. Keep this build internal until release gating and complete journeys are verified.

## Try it

In a synthetic workspace, open Settings → General → Interface language on Web or Mac. Choose 日本語, reopen settings and use the previous-language button to undo. On iPhone use Settings → Personal → Interface language. The change is local to the device and active workspace. The Agent reply preference remains independent. Verify that an open draft, original note and quoted text stay unchanged. A switch should never request a translation.

## Coverage

| Surface | Implemented in this checkout | Evidence and gaps |
| --- | --- | --- |
| Shared Web and Mac | Language selection, sign-in labels, navigation, selected Notes, capture, search, chat and sharing controls | Browser and component tests cover switching, reload, denied storage and draft preservation. Packaged Mac and offline end-to-end recovery still need testing. |
| iPhone | Picker, main settings list, tabs and selected sign-in controls | Swift language and search tests, simulator build. No interactive or device acceptance. |
| Watch | System language for selected controls | Device SDK type check only. |
| Windows | System language for selected startup and navigation labels | Static checks only. A Windows build and runtime checks are pending. |
| Website | Simplified Chinese, Traditional Chinese and Japanese introductions with synthetic examples | Built pages tested in Chromium and WebKit. Full story, help and policy pages remain English. |

## Maintenance and release

Edit packages/i18n/catalog.json in English, Simplified Chinese, Traditional Chinese and Japanese column order. Run `npm run i18n:codegen` and `npm run check`. Review the generated Web, Swift and Windows changes together. Keep user data in named parameters and never use a translated label as an action identifier.

Clients use the verbatim_note_research capability for scoped keyword requests on compatible service paths. Older services retain their existing query behavior. No search index migration or provider validation was performed.

Before release, finish editor menus, permission and approval flows, error recovery, accessibility and remaining settings. Run the proposal's offline capture, reconnect, citation and approval journey with identical source IDs and action payloads in each locale. Check input method composition, account changes and upgrade behavior on packaged clients. Catalog completeness alone cannot establish coverage.
