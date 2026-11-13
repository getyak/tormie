# Unified capability service integration audit

Date: November 13, 2026. Source implementation and synthetic service verification only. No private-service deployment or device acceptance is implied.

## Host-local metadata

Host registration and heartbeat accept an optional `capability_catalog`:

```json
{
  "revision": 1,
  "hash": "64 lowercase hexadecimal characters",
  "connections": [{
    "id": "host-local-id",
    "name": "Safe display name",
    "catalogHash": "64 lowercase hexadecimal characters",
    "status": "connected",
    "tools": [{
      "name": "search",
      "schemaHash": "64 lowercase hexadecimal characters",
      "requiresConfirmation": false
    }]
  }]
}
```

The authenticated host deliberately publishes these names and hashes. The service rejects unknown configuration fields, paths/URLs in display names, duplicate identities, excessive catalogs and conflicting revisions. Catalogs contain no URLs, commands, credentials, complete input schemas or local Skill packages. A new sign-in does not inherit another host session's unpublished catalog.

The account library exposes an opaque connection ID derived from the owning account, installation and local connection identity. Metadata includes `kind: "host-local"`, `location: "host"`, `installation_id`, `localConnectionId`, `hostStatus`, `catalogStatus`, catalog hashes and `metadataOnly: true`. Host availability uses the existing authenticated heartbeat/session rules. Two installations retain separate catalog identities.

Host publication is metadata-only at the account catalog level. Selecting host-local execution requires an explicit binding:

```json
{
  "id": "opaque account host connection ID",
  "tools": ["search"],
  "schemaHashes": {"search": "exact reviewed schema hash"},
  "autoApprovedTools": [],
  "allowHostLocal": true,
  "catalogHash": "exact reviewed connection catalog hash",
  "hostCatalogHash": "exact reviewed published host catalog hash",
  "hostCatalogRevision": 1
}
```

The resolver returns `executionReady: true`, `metadataOnly: false`, `status: "connected"` and selected tool metadata only when the canonical contact belongs to the same installation and current host binding, the host is online, the local connection is connected, and all reviewed schema/catalog ceilings still match. A service/cloud Agent or another Mac receives `tools: []` with `requires_mac`; disabled, stale or offline bindings remain explicitly unavailable. Host-dependent Skills are ready only in the matching authorized Mac manifest. Turning access off deletes the binding, or clears its tools/schema map and sets `allowHostLocal: false`; revocation does not require approving a newer catalog.

The Mac publisher deliberately emits sanitized local MCP metadata. The Mac adapter fills actual schemas from its private current catalog and intersects account selections with the independently retained local Agent grant ceiling. The service never creates account `connection_grants` for these host capabilities and never invokes them through the account credential broker.

Remote host-local actions reuse the authenticated task, lease and live runtime. The first supported path requires exact human review for every action, a single-use dispatch phase and truthful outcome reporting. Revoked/expired/replaced contexts cannot obtain dispatch authority or mint a confirmed result. Account prepared calls used by remote tasks are also bound to that exact task/host/lease/runtime; ordinary HTTP decisions cannot bypass the remote lifecycle. Trusted close/decline invalidates only prepared calls, preserving already dispatched outcomes.

`assertHostTool` checks the frozen and live manifests plus the actual host binding before a remote broker may use the selected descriptor. This is a service authorization contract; actual provider, CLI, simulator and physical-device acceptance remains separately recorded by the parent feature verification.

## Legacy Agent Space migration

`GET /capability-library` includes `library.migration`; `GET /capability-migrations` returns the same inventory. It contains Skill/source identity, Agent Space version, display metadata, an exact content hash, byte count, referenced package paths and import status. It does not return instruction bodies automatically. Obvious local account paths or credentials make an instruction ineligible; invalid credential-bearing reference URLs are omitted from link inventory.

An interactive owner can explicitly call:

- `POST /capability-migrations/skills` with `{agentId, spaceVersion, skillId, hash, name?}`.
- `POST /capability-migrations/links` with `{agentId, spaceVersion, id, hash}`.

Both require an `Idempotency-Key`. The service verifies current owned source identity/version/hash, commits an immutable target and provenance mapping with its retry receipt, and grants or selects nothing. References are never fetched. Missing referenced files remain missing dependencies instead of being dropped under a ready label.

Import is a copy with provenance, not a prompt switch. Responses say `selected: false` and `legacyUnchanged: true`. Current and historical Agent Space versions remain intact. Choosing the imported Skill and retiring the current inline instruction are deliberate subsequent owner actions; old pinned conversation versions remain inspectable. The settings UI must not describe an imported copy as a completed execution migration.

## Reference links and validation

Portable references reject credential-style query and fragment parameters, including encoded token keys and common signed-URL parameters. Userinfo and non-HTTPS URLs are rejected. Import and setup saving share this validator and perform no fetch.

Unified writes require `schemaHashes` for every nonempty tool selection and reject a changed reviewed schema. Explicit inheritance also requires `expected_workspace_revision`, checked in the same transaction as the Agent revision and grant projection. Both workspace and Agent PATCH routes require a payload-bound `Idempotency-Key`, so a lost successful acknowledgment can be retried without a second grant mutation.

Legacy policy endpoints use a separate internal path: they identify the exact edited binding and update that binding only. Other reviewed tuples, schema hashes, Skills and reference links are preserved, including unavailable selections. A removed tool cannot block an unrelated legacy revocation, and a newly discovered or changed schema is not silently re-granted by a note/history/other-connection edit. Unavailable legacy hashes are omitted from the string-valued hash map; their selected names remain inspectable and denied until review.

Metadata note totals query authorized exact-revision metadata, count distinct current non-Trash record IDs, and apply the discussion's exact-version exclusions inside the count. Later tags/kinds/dates cannot be inferred through an older selected version, and a source-free count result cannot bypass context exclusions. Conversation-only mode advertises no service discovery or connected tools and denies forged built-in Agent/Web calls.

## Confirmed actions and revoked result admission

The private connection executor accepts an application-owned `on_confirmed` callback. A sanitized, inspectable upstream response is persisted before the subsequent session, grant and source checks decide whether it may enter model context. Prepared MCP/Gmail calls retain a completed receipt when those later checks revoke admission. Automatic service/remote calls retain a private confirmed result and publish a completed receipt with `evidence_withheld`, without exposing that result to the next provider request. The callback is not an HTTP or model argument and grants no execution permission.

Initial invocation checks and single-use email dispatch claims remain mandatory. Failed transport or invalid response identities remain uncertain, with no automatic external-write replay. An interrupted confirmed service result cannot silently resume a new provider request or execute again. Service authority/validation errors remain terminal instead of becoming a retryable provider outage.

## Verification

The synthetic audit tests exercise safe host catalogs, offline states, distinct installations, session/revision rejection, metadata-only manifests, absence of account-executor grants, legacy metadata inventory, immutable provenance/retry behavior, unchanged grants/prompts, missing resource dependencies and token-bearing link rejection. The parent feature verification record contains the final combined check totals and platform acceptance boundaries.
