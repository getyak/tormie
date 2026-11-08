# iOS login and shell polish

> Historical record, recovered November 8, 2026. This document preserves its original dated plan or delivery claims. Tasks, architecture assumptions and verification counts below describe that earlier iteration; the [current decisions](../../decisions.md) and current implementation take precedence.

Status: implementation plan for the owner's detailed October 30 request. No new product capability or provider configuration is included.

Keep the current SwiftUI client and server-mediated OAuth flow. Use Apple's system-provided `ASAuthorizationAppleIDButton` for the existing Apple flow, render only configured providers, and make email a secondary disclosure. Remove service configuration and identity-linking explanations from the login surface. Keep account-linking help inside an intentional help disclosure.

- [x] Capture the current login and shell in an isolated simulator identity using synthetic HTTP responses.
- [x] Refine `LiveWorkspace.swift`: semantic typography, bounded spring entrance (0 / 100 / 200 ms delays, 240 ms perceived duration, 400 ms computed settling duration), press feedback, reduced-motion fallbacks, and a short blur handoff into the existing system TabView.
- [x] Reuse one empty/loading/error component across the connected views. Preserve visible originals during refresh; distinguish initial loading from empty results.
- [x] Refine `LiveSheets.swift` settings and state presentation without changing capture, source, storage or account behavior.
- [x] Run native tests and a simulator build; inspect normal, expanded-email, configured-provider, empty/loading/error and accessibility-size states with synthetic data. Record screenshots and timing limits; do not claim real provider, haptic or physical-device acceptance.

Validation prioritizes observable UI states over source-text assertions. Existing uncommitted work stays in place. Screenshots and temporary fixture files stay outside Git. The historical `-demo` entry point is outside this polish scope.

## Owner correction: Mori iOS v8 layout

The owner rejected the generic records-plus-bottom-tabs composition and confirmed Mori iOS v8 as the reference. Preserve the completed login rules while adapting the connected shell to the original spatial model.

- [x] Restore the unified header and system horizontal page container; keep existing account/search/refresh actions available in the menu.
- [x] Restore date-grouped compact cards, tap-to-reference and system context-menu original inspection. Retain exact originals and live pagination.
- [x] Restore the floating text/voice/attachment dock with the existing tested scroll policy; connect every control to its existing real operation.
- [x] Retain the real conversation, separate unsent references and its floating input, without importing simulation-only abilities.
- [x] Compare the running connected shell with a frame from the confirmed v8 video using synthetic content. Repeat native tests/build and inspect interaction and large-text/keyboard states.
