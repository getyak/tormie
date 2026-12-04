# Account isolation and recovery

An early deployment allowed two sign-in addresses to resolve to the same workspace. The November 2026 correction introduced distinct account ownership and revoked sessions issued under the mixed binding. The recovery preserved original ownership and kept the dedicated test workspace separate.

## Correct account boundary

- A workspace is bound to a service origin and canonical account UUID. For example, `reader@example.com` and `qa@example.com` belong to separate workspaces with separate canonical IDs.
- A provider may link to the current account through the explicit linking flow after verification of the matching email. Matching email at sign-in alone does not grant access to another provider's account.
- Browser data, media and provider-link requests carry the expected account context. If the browser session changes to another account, reauthenticate before retrying. Native credentials, cached data and pending uploads are origin- and account-bound.
- Use a verified test identity and synthetic data for routine QA.

## Migrating legacy data

Work against a verified offline backup, confirm ownership before modifying any rows, and validate the result in an isolated restore before activation. Check for mismatched provider bindings, stale sessions, contamination of the test workspace, and any altered IDs or original checksums. Repeat the recovery against the same isolated copy to verify it is safe to retry. Reapply data changes and revocation before placing the recovered service online. App and worker startup reject a database with unresolved mixed-email bindings.

Session revocation ends server authorization. Already downloaded or pending local originals remain with their original workspace. Recovery requires fresh authentication before resuming synchronization.

See the [design](superpowers/specs/2026-11-01-account-isolation-design.md), [implementation plan](superpowers/plans/2026-11-01-account-isolation.md) and [service setup](operations.md).
