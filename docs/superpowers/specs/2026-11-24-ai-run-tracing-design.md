# AI run tracing with Langfuse

## Outcome

An operator can follow a Tormie run across model generations, tool discovery, review, dispatch, and confirmation. Langfuse Cloud Japan is the private engineering console. Tormie continues to own permissions, authoritative run state and tool receipts.

## Boundaries

- Export is disabled until both project credentials are configured. The destination is the Japan ingestion endpoint.
- Runtime export uses an allowlist of workflow stages, pseudonymous run and call identifiers, model configuration, counts, durations, token usage and fixed error classifications. Prompts, model replies, arguments, results, source identifiers, personal identifiers and credentials are excluded.
- Exact request and response content is verified in a standalone synthetic acceptance with task-authored fixtures. Real content capture requires a separate permissions, retention and deletion design before activation.
- Use an in-process bounded exporter with a request deadline. An unreachable destination must not stop a run or delay approval. A trace can be incomplete after process or export failure. Tormie's durable receipts remain authoritative.
- Instrument the shared RunService first, including chat, capture feedback and scheduled runs that execute there. External runtimes can report only what their structured event interfaces expose.

## Correlation and reading

Derive a stable trace ID from the run UUID and preserve it across worker claims and approvals. Emit a separate generation for each provider request. Group tool status changes by opaque call ID, distinguish real dispatch from proposals, and treat an uncertain outcome as an explicit state. Calls to discover available tools are distinct from calls that execute an operation. An explicit user retry that creates a successor run has its own trace.

Use the native Langfuse OTLP JSON API so the service can project only allowlisted fields before export. The adapter stays separate from model transport and tool authorization. Enable production metadata only after an isolated readback, independent review and repository gates.

## Subsequent coverage

Map Mac-host events and provider-specific CLI events into the same model with opaque IDs and explicit coverage. Evaluate separate private content storage and the in-product run detail view once the data owner can control access and delete snapshots.

## Runtime coverage and acceptance

| Surface | Evidence | Acceptance |
| --- | --- | --- |
| Shared server worker | Ordered generations keyed by attempt and round. A root observation anchors the tree. Tool phases use a common opaque call identifier. | One synthetic discovery and approval, one external dispatch, three exact model payloads, and restart reconciliation with an uncertain result. |
| Other server AI entry points | Setup suggestions have a separate model transport. Identify it as its own workflow and reuse the same metadata projection. | Confirm success, provider error and an interrupted request produce the expected observations. |
| Mac delegated work | Link the server queue, host lease claim, task outcome and result acknowledgement using the originating run identity. Report observer availability and omit host and account identifiers. | Claim and settle across a reconnect. Verify the same trace contains both sides and one result acknowledgement. |
| Mac local Pi, Codex and Claude | Adapt each structured stream and the Tormie tool bridge. Preserve the incoming prompt envelope where locally available. Label provider-internal prompt assembly, compaction and opaque calls as unavailable when the runtime does not expose them. | For each runtime, use generated inputs to check one visible model step and one harmless tool call. Verify bridge receipts are emitted once and stdout/stderr never enter the exporter verbatim. |

## Content lifecycle and rollback

The cloud project for this rollout holds task-authored fixtures. A later content workflow should use an account-private, encrypted snapshot store keyed to the exact generation or tool phase, with opt-in before the run, no credential fields, and a short expiry. It should enforce account and source access at read time and remove snapshot copies when the run, account or retained source is removed. Gate rollout on cross-account denial, expiry verification, revocation during a run, and deletion from every applicable store and backup within its published retention window. Show absent runtime data, an intentional omission, expiry and a failed export as distinct states.

Keep the exporter behind independently supplied process credentials. Before production activation, use a separate production project credential and verify that the project, region, and outbound payload match the approved allowlist. Remove the process credentials and restart through the ordinary deployment workflow to stop export. Confirm a fresh synthetic run still completes and produces no external observation. Product traces after restart are best-effort telemetry, and operators should resolve disputed tool outcomes against Tormie's persisted receipts.
