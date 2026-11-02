# Unified project feedback

Status: implementation design for the owner's November 2 request. Scope is Tormie only; other repositories are unchanged.

One `tormie_feedback` MCP tool and one authenticated `POST /api/v1/feedback` route share the actions `feedback_draft`, `feedback_file`, `feedback_check`. They use kind, subject slug, a one-line public summary and an optional owned local record-version reference. Runtime supplies version and surface. No source text, account identifiers, context reference or original record goes to Linear.

Agent filing requires a durable owned draft plus an exact `confirmed_summary` after the user approves those words. Interactive sessions can submit the same visible summary directly without a draft. Both paths require a stable idempotency key and share persistent rate limits, subject dedupe and delivery recovery. No model call extracts or sanitizes private data automatically.

Owner-confirmed defaults: threshold 1; four kinds are broken-behavior, missing-capability, missing-integration, positive-feedback. The first maps to Bug, the two missing kinds to Feature. The owner confirmed that improvements use missing-capability and the existing Feature label.

Project and team are server configuration, never caller input. Verify their association before external writes. The supplied API key belongs to DayPage, which has no Tormie project: it must never be configured as Tormie's destination. Existing GetYak OAuth may be used for task tracking if its identity is verified; it is not copied into the product's runtime credentials.

A project/subject has one durable Linear issue mapping. Use deterministic issue/comment IDs and recover the existing issue by exact title/project before creation. Persist reports before network calls and retry the same delivery after an ambiguous acknowledgement. Serialize project feedback deliveries. Count intentional accepted submissions; retries reuse the same key or draft. Persistent per-account limits bound fresh-key spam without discarding a newly confirmed regression from its original reporter. Do not expose other reporters or summaries through check.

Work issues use `[FB:<subject>] <summary>`, Feedback and the existing mapped kind label. Additional reports append `+1, n=<count>` with their public summary. Threshold routing adds AI Ready only for open work and removes it when Needs Human is present. Missing/ambiguous routing configuration fails closed. Completed bugs reopen; completed features retain their state. Positive feedback appends to one non-work praise log per project, which is favorited by the configured Linear actor where supported.

`feedback_check` pulls current state on demand. It does not mutate Linear or send notifications. Unknown/unavailable and open/fixed remain distinguishable. Tormie was initially absent from Symphony and has now been registered with validated mappings; existing explicit-resume pause markers remain, while Symphony whose existing registry uses Todo rather than AI Ready. Eligible backlog feedback moves to Todo alongside AI Ready to fit that queue; observing resumed pickup remains a deployment gate. The current request authorized restoring AI Ready and creating the Feedback team label, both read back in GetYak. No unrelated Symphony configuration changes are included.

Approach: extend the current Node/SQLite service and scoped MCP, reuse the Web account dialog and existing API client. A separate hosted ingestion service would add identity and deployment boundaries without serving this scoped delivery. Native UI is not changed; the same endpoint is available to it.
