# Account isolation implementation plan

The [design](../specs/2026-11-01-account-isolation-design.md) specifies the independent identity and recovery boundaries.

1. Exercise provider linking against separate synthetic accounts. Check that a verified matching email can link through the active account, that a different verified email fails, and that a new provider sign-in does not merge accounts.
2. Exercise browser data, asset and provider-link requests after swapping sessions. Verify that the expected-account guard requires reauthentication and that pending captures remain with their original account.
3. Exercise native cache, session and outbox isolation. Verify that operations from a stale account generation cannot write to the active workspace.
4. Rehearse a legacy mixed-account repair offline. Verify stored bindings, unchanged originals, revoked sessions, test-workspace isolation, and idempotent recovery. Cover the startup refusal against an unrepaired database.
5. Read back the deployed account boundary using synthetic content. Keep device, provider and infrastructure acceptance evidence separate.

See the [recovery guide](../../account-isolation-2026-11-01.md) and [service operations](../../operations.md).
