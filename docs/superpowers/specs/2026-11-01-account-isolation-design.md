# Account isolation design

A canonical account UUID scoped to a service origin owns records, originals, messages, settings and processing permissions. Separate email addresses require separate accounts. For example, the workspaces for `reader@example.com` and `qa@example.com` never share account authority.

## Authentication and request context

Provider linking requires an active authenticated account and a verified matching email. Signing in with an unlinked provider does not merge accounts automatically. Existing bindings must pass the same account consistency checks before the service and workers can start.

Browser requests bind to an expected account, including data, media and provider-link requests. The client stops when the live session changes to a different account. Native credentials, caches and pending originals remain partitioned by origin and UUID. Queues only replay under the original account after authentication.

## Legacy recovery

A legacy mixed database needs offline correction with an independently verified backup. Preserve the existing private account and its originals; create the synthetic test workspace separately. Revoke affected sessions and inspect the isolated repair for ownership, original checksums and safe replay before it can serve requests. Nearby workspaces and device-local originals retain their original ownership.

See the [account recovery guide](../../account-isolation-2026-11-01.md) and [implementation plan](../plans/2026-11-01-account-isolation.md).
