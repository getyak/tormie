# Agent collaboration and web research

Status: owner-requested implementation, November 11, 2026. Service deployment and app distribution are separate acceptance steps.

## Intent

The owner requested that Tormie inspect other Agents' actual availability, delegate work and receive its confirmed outcome. They also requested DeepSeek Harness search and web access, and an assessment of other missing tools. The implementation reuses the account-owned service, original versions, existing tool discovery and exact-argument approvals. No new framework or provider account is selected.

## Approach

Keep Agent identity separate from its executor. Use built-in adapters in the existing `search_tools` pipeline rather than exposing a second MCP listener. Mac Agents register through outbound, account-bound requests and pull durable delegated tasks; this works without a public Mac port. A cloud delegate has a separate `delegation` run, with no fabricated human message. Both release the parent's worker while it waits and return a typed, inspectable result before its continuation.

Direct model-to-model calls would lose task ownership and recovery. Waiting synchronously inside a model tool would deadlock the single-worker service or Mac queue. Full DSH execution is unnecessary for web research: use its official DeepSeek Search/Fetch APIs with the existing server-only DeepSeek credential and a separate explicit feature switch. Search queries and fetch URLs pass through the same visible exact-argument approval as connected tools.

## Boundaries

- Originals and derived results remain separate. Delegation shares only explicitly selected exact-version sources admitted to its parent, never an implicit archive, conversation dump or credential.
- Agent discovery is same-account and returns safe identity, location, configuration and recent availability. Installation or an old successful request is not live presence. Mac presence expires after 45 seconds without a heartbeat.
- Delegation is one level, has bounded concurrency and duration, and requires approval of target, task and selected sources. Target configuration and account authority are checked again at dispatch and result admission.
- Local execution reuses Pi's existing selected workspace, Skills and grants. It receives no account credential. Local artifacts return metadata and hashes; files are not automatically uploaded.
- Stable task/run identities make retries safe. Lost execution confirmation becomes uncertain rather than causing another potentially destructive execution. Cancellation distinguishes a request from confirmed stopping.
- The Mac's cloud polling cannot block its Pi queue. Suspended service parents own no execution worker. Waiting work retains an account-bound durable record through restart.
- Web tools use a fixed official provider endpoint. Only reviewed queries/URLs leave the service; omit DSH's optional original-question enrichment. Public-source URLs and retrieval times stay with results. Private/local targets and credentials in URLs are rejected.
- Tests use synthetic accounts, sources and providers. Private archives, historical automatic processing, DNS, production deployment, new billing plans and Apple distribution are outside this change.

## Delivery

Build and verify service collaboration and web tools independently, then connect the Mac host and existing approval/result surfaces. Record actual local checks separately from provider, deployed-service, Simulator and physical-device evidence. The tool assessment distinguishes existing API capabilities from tools actually available to Tormie's model.
