# Nango customer connections and Agent setup

Owner-authorized implementation, GET-537. The owner selected the existing self-hosted Nango service and requested a working connection-to-tool flow for Tormie and third-party Agents. Implementation details below are engineering choices under that authorization.

## Approach

Keep Tormie's account connection library, reviewed per-Agent grants and durable exact-call approvals. Add Nango as an optional OAuth credential broker for new remote OAuth MCP connections. Existing direct connections remain usable. Nango's current pinned local Auth/Proxy service is the compatibility target; do not assume its newer cloud Agent Sessions API exists or upgrade the shared service as a side effect.

A wholesale replacement with Nango Agent Sessions would require a separate upgrade and would bypass existing review semantics. Continuing direct OAuth alone would not deliver the requested Nango integration. The adapter is the bounded choice.

## Behavior and boundaries

- Agents can discover the integration catalog, inspect their account's existing connections, and propose a new connection. Proposing is not authorizing: browser sign-in and an explicit human action own connection creation and OAuth consent. Connection credentials and Connect session tokens never enter model results.
- Once connected, the same account library and independent per-Agent tool grants feed Tormie, Pi, Codex and Claude through existing capability bridges. New connections do not automatically add tools to an Agent or widen workspace defaults.
- External MCP clients receive explicit connection-discovery/setup capabilities under dedicated API scopes. Their setup request produces a Tormie review entrance and a durable status receipt. They may use selected existing tools only with the current account/Agent grant and a real interactive approval (or an exact prior automatic tool grant); an API key is not human consent.
- New Nango OAuth Connect sessions freeze product, user, connection, generation, request identity, provider and exact approved endpoint in server-generated tags/configuration. Polling verifies these metadata before accepting a Nango connection. MCP initialize and tools/list must succeed before Connected is shown.
- OAuth credentials are persisted only in Nango. Only encrypted Nango connection/session references are retained by Tormie. After exact metadata verification, Tormie's backend transiently reads the current access token into invocation memory; it never stores it or exposes it to a model/client. The existing guarded transport calls only the frozen public HTTPS MCP endpoint, pins validated DNS, disables retries, bounds response bytes and never follows redirects. A lost external action outcome remains uncertain. This avoids the shared Nango proxy's upstream redirect policy without changing Talent Signal infrastructure.
- Disconnect invalidates local grants immediately and durably records Nango credential/session cleanup. Failed or racing cleanup must stay visible and retry safely; late grants cannot resurrect a disconnected connection. Talent Signal connections/configuration stay separate.
- Deployment configuration provides Tormie's own service key and integration namespace. No shared dashboard/admin key goes into Tormie or a model. Private Nango reachability is distinct from public Tormie deployment.

## Verification

Use synthetic test users/content and a real SDK MCP server for behavior tests. Exercise tenant isolation, stale generations, session/token revocation, idempotency, authorization cancellation/expiry, schema re-review, disconnect and unknown outcomes. Verify the actual installed Nango Connect/proxy API and a real third-party public tool. Run repository check/test commands and an independent whole-change review. Report provider OAuth, local runtime, production and client distribution separately.
