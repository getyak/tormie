# macOS workspace polish

Date: November 10, 2026. Scope: local Mac presentation. No shared service, identity/session, record schema, iOS distribution or deployed Web change.

## Result

The sidebar uses clearer system type, consistent navigation icons and deliberate group spacing. Its navigation and Agent list scroll independently above a reserved, consolidated account/local-connection footer. Long names and lists cannot push account access outside the window. A narrow explicit drawer remains usable at the native minimum 380×280, and background state updates retain sidebar scroll and keyboard focus.

Capture and note cards use white paper, a soft workspace field and spacing without redundant outlines or the divider below capture. Agent work remains a separately labeled inset. The ellipsis stays visible; other shortcuts recede until hover/focus, while touch surfaces retain visible actions. The footer owns ordinary synchronization status; the feed uses a Saved notes label when fully synchronized and still surfaces loading, offline or review states truthfully.

## Verification

Browser plugin is not available; the existing Playwright fixtures and temporary actual helper/service provide synthetic acceptance. No imported or live note text is used in evidence or sent to a model.

- Reproduced the old clipped footer in both engines with a long synthetic Agent list.
- Verified 1440×900,1100×560,800×600,420×340 and380×280 in Chromium and WebKit: settings remains fully visible, navigation scrolls independently, keyboard opens settings, the drawer closes correctly, and writing survives resizes and background updates.
- Reproduced the newly independent sidebar's background-update scroll reset, then verified scroll and keyboard focus retention after correction.
- Complete Mac suite 233/233 passed. Final relevant UI/keyboard/draft/menu regression 42/42 passed serially after the last presentation/scroll refinements. An earlier parallel browser run hit one six-second initial-navigation timeout before interaction; the final run retained the same deadlines. Repository syntax, resources and document checks passed.
- Actual temporary helper/service screenshots at wide, short and narrow sizes use synthetic originals and account/Agent metadata; no provider runs are created.

Actual AppKit/WKWebView acceptance with an isolated synthetic account verified the typography and paper surfaces, native Medium resizing, narrow drawer and a working bottom-account entry. The installed local preview was then backed up, its five presentation resources updated, its signature verified and the app reopened. Runtime bytes and the secure Keychain helper were preserved exactly; the same registered canonical test identity restored and synchronization completed. The running helper serves the exact reviewed files. No live original was edited, deleted, exported or processed by a model for this acceptance.
