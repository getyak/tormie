# Shared sign-in entrance implementation plan

> Historical record, recovered November 8, 2026. This document preserves its original dated plan or delivery claims. Tasks, architecture assumptions and verification counts below describe that earlier iteration; the [current decisions](../../decisions.md) and current implementation take precedence.

**Goal:** Make Google and Apple reachable from the local Web sign-in screen through the existing configured shared workspace.

**Design:** Keep each service's identity and records separate. A local-only configuration may name an HTTPS shared service. Read only its public provider configuration, and show working provider entrances with an explicit shared-workspace destination. The browser completes OAuth on that service's registered HTTPS origin. Do not copy credentials, issue cross-origin sessions, merge identities or change provider callbacks. Account linking remains same-service only.

**Implementation:** `server/config.mjs` validates the optional origin; a bounded, cached public-config reader supplies `auth.shared_sign_in`; `apps/web/workspace.mjs` renders and binds the separate destination. The existing private service needs no deployment. Keep failures from advertising unverified provider availability; retain a direct shared-workspace link when discovery fails.

- [x] Add synthetic server tests for origin validation, safe discovery, timeout, caching and config integration; confirm the new behavior is absent.
- [x] Implement server discovery without forwarding user cookies, credentials, payloads or redirects.
- [x] Add Web tests for Google/Apple destinations, explicit local/shared copy and same-service linking.
- [x] Implement the local entrance, configure this checkout outside Git and restart its existing server.
- [x] Run `npm run check`, `npm test`, targeted WebKit checks and read-only real provider redirects. Report current checks separately from earlier real owner-login acceptance.

## Acceptance

`npm run check` passed. `npm test -- --test-concurrency=2` passed **220/220**. Auth and layout WebKit checks passed **24/24**. The real local screen exposed both enabled entrances without horizontal overflow at 390 px; both shared-service authorization redirects returned 302 with the registered HTTPS callback, state and nonce, Google S256 PKCE and Apple `form_post`. No real owner sign-in ceremony or physical-device OAuth was repeated. An independent review found no blocking correctness, security or identity-boundary issue; its server checks passed 13/13.

Ruling: use an eight-second discovery deadline and startup warming after real tailnet cold requests measured about four to five seconds. The local boot still retains its existing 20-second cancellation/deadline handling.

Regression: an unrestricted full run exposed a duplicate resize notification closing a newly opened phone navigation drawer. A deterministic test failed before the viewport-signature guard and passed afterward. Opening now reconciles the account-button placement before recording the viewport signature. A later unrestricted run hit an eight-second animation-stability timeout in an unchanged demo Memory test; that test passed independently. The final complete suite passed with bounded concurrency; default unlimited parallel reliability is not claimed.
