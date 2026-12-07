# Tormie AI Run Tracing Implementation Plan

> Implement in order with Superpowers executing-plans and verification-before-completion.

**Goal** Follow model requests and tool state changes in the Japan Langfuse project.

**Architecture** Use Tormie's existing run state and a bounded OTLP/HTTP exporter. Synthetic acceptance checks complete payloads in a separate client. Production runtime export contains allowlisted metadata.

**Spec** [AI run tracing design](../specs/2026-11-24-ai-run-tracing-design.md)

1. [x] Confirm the organization and create a dedicated project. Keep its credentials out of Git and reports.
2. [x] Add an opt-in Japan exporter in `server/ai-tracing.mjs`. Test the destination, payload schema, separation of trace and provider credentials, and failure isolation.
3. [x] Instrument `server/runs.mjs` and `server/run-tools.mjs`. Test generation boundaries and persisted tool state transitions, including an approval across a worker continuation and uncertainty.
4. [x] Run synthetic cloud acceptance with exact text inputs and tool input/output. Verify the resulting tree and project ownership by reading it back.
5. [ ] Run targeted and repository checks, obtain independent review, and deliver the PR linked to Linear. Check deployment capacity and enable the metadata exporter only after acceptance. Record any remaining gate in Linear.
6. [ ] Extend coverage to delegated Mac execution and observable Pi, Codex and Claude runtime events. Define the access, retention and removal rules for any later capture of real content.

Review pre-dispatch validation, interrupted external actions, missing provider token counts, exporter outage and accidental private fields. Start with the server worker, then extend the same trace contract to the Mac boundary.

## Operator verification

Run `node --env-file=/path/to/secret-provider-export scripts/ops/verify-langfuse-tracing.mjs` using a project pair named `TORMIE_LANGFUSE_PUBLIC_KEY` and `TORMIE_LANGFUSE_SECRET_KEY`. The command creates and cleans up its isolated workspace, exercises the approval flow, and prints the trace ID only after cloud readback verifies exact model inputs and outputs plus the synthetic tool input and result.

A normal service process reads both names from its process environment. Leave them unset to disable export. Keep the synthetic credentials out of production and inject deployment credentials through the service's protected configuration. The exporter only makes HTTPS requests to Japan and drops failed batches with rate-limited diagnostics. Check `ai_trace_export` diagnostics, finished generations and queued-to-terminal workflow states during rollout.
