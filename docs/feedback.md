# Product feedback

Status: implemented in source for Tormie. Runtime credentials, live Linear acceptance and Symphony pickup are separate deployment gates. The local behavioral suite uses synthetic accounts and a simulated Linear transport; read-only API schema validation does not establish a successful production write.

## Shared contract

One MCP tool, `tormie_feedback`, forwards to `POST /api/v1/feedback`.

| Action | Input | Effect |
| --- | --- | --- |
| `feedback_draft` | `kind`, `subject`, `summary`, optional `context_ref` | Saves an account-owned local draft and returns its ID and exact public summary. No Linear request. |
| `feedback_file` | `draft_id`, `confirmed_summary` | Files the exact owned draft after user confirmation. |
| `feedback_file` (interactive session only) | `kind`, `subject`, `summary`, identical `confirmed_summary`, optional `context_ref` | Direct submission of the visible public text; no agent draft required. |
| `feedback_check` | `subject` | Reads current Linear status and local accepted-report count when explicitly requested. No Linear mutation or notification. |

Kinds are `broken-behavior`, `missing-capability`, `missing-integration`, `positive-feedback`. The owner confirmed that improvements use `missing-capability` and Feature. Subject is a lowercase hyphenated slug, at most 64 characters. Summary is one public line of 5–240 characters. Email/contact, obvious token, link, multiline and common phone patterns are rejected. This validation is not a general personal-information classifier: the agent must show the exact sentence and the user must review it before filing.

A source reference has the form `tormie:record:<UUID>:v<version>`. The service checks ownership and the exact retained version in its local database. Neither the reference nor source content goes to Linear. There is no automatic model, transcription, note scraping or telemetry collection. Version and surface are supplied by the runtime, outside the caller schema.

`Idempotency-Key` is mandatory for writes; MCP exposes it as `idempotency_key`. Reuse it only for retries of an unchanged action. The same draft cannot create another report by changing the key. A new intentional submission with a new key can add another report, including a regression from its original reporter. Limits persist across restarts: 20 draft/file writes, at most five newly filed reports, and 60 checks per signed-in account per UTC hour. The same limits apply to Web and MCP. Counts measure accepted intentional reports, not unique people. Reports awaiting external delivery remain local and pending.

Agent tokens need `feedback:write` for draft/file and `feedback:read` for check. Existing record/agent scopes do not grant feedback access. Source-linked drafts and their filing additionally require `records:read` in the token and MCP local allowlist. Interactive direct filing is unavailable to API tokens. Reads/checks return no other reporters, private context or summary variants.

The Web account dialog has **Send feedback**. It sends the visible sentence directly, preserves failed/pending input in the current tab under its account, and reuses its key on retry. It attaches no record or conversation automatically. Native clients can use the same API; no native UI or TestFlight release is included in this change.

## Linear behavior

The server owns the destination; callers cannot choose a project or team. It verifies the workspace ID, Tormie project and team membership before a mutation.

- One work issue per project/subject: `[FB:<subject>] <summary>`, with Feedback and Bug or Feature.
- Every accepted report has one comment: `+1, n=<count>`, its public sentence, kind and automatically supplied version/surface. The first report also has a count comment.
- Issue and comment IDs are durable, so an ambiguous network acknowledgement can be recovered without a second create. Existing exact subject titles are reused; multiple remote matches stop that subject for human reconciliation. Failure of one subject does not block others.
- Threshold defaults to **1**, as confirmed by the owner. Active eligible work receives AI Ready; eligible Backlog work moves to Todo to match the existing Symphony queue. Started work keeps its state. Existing Needs Human, a configured human-judgment subject or conflicting Bug/Feature classification receives Needs Human and loses AI Ready. Different kinds mapping to Feature continue on the same issue.
- A new report for a Done Bug reopens it. Done features receive the comment while retaining Done. An acknowledgement retry cannot reopen a report already delivered before it was subsequently completed.
- Positive feedback shares one completed `[Praise] Tormie feedback` issue per project and favorites it for the API actor. A favorite is an actor's sidebar entry, not a team-wide pinned view. Praise never gets Bug/Feature or AI Ready. Positive and work feedback need distinct subject slugs.

If AI Ready is absent/retired, eligible work receives Needs Human; the service does not silently restore a global label. `feedback_check` reports `availability: current|unavailable`, `status: open|fixed|closed|logged|unknown`, accepted count, pending/filed counts and delivery state. Completed praise is logged, not described as a fix. Unavailable is not fixed. Local drafts work with delivery disabled; filing returns a clear 503 and preserves the draft.

No status webhook, notification subscription, timer or background delivery worker is installed. Explicit file/retry attempts deliver the pending reports for that subject in order. Check only reads.

## Runtime configuration

Set these values in the service's private environment, outside Git. A blank key keeps filing disabled.

```dotenv
TORMIE_FEEDBACK_LINEAR_API_KEY=
TORMIE_FEEDBACK_LINEAR_WORKSPACE_ID=
TORMIE_FEEDBACK_LINEAR_TEAM_ID=
TORMIE_FEEDBACK_LINEAR_PROJECT_ID=
TORMIE_FEEDBACK_THRESHOLD=1
TORMIE_FEEDBACK_HUMAN_SUBJECTS=account-migration
```

The API key must belong to the workspace containing Tormie. The supplied DayPage key was checked and excluded from this destination. Task delivery used the existing verified GetYak OAuth MCP connection; those OAuth tokens are not copied into the product.

For local setup, the owner can place the correct key in `/Users/cubxxw/.config/tormie/feedback.env`; this private file is a preparation artifact, not automatically loaded by the resident service. Install its values in the existing service environment only as part of a verified release.

On November 2 the current Symphony registry does not include Tormie. It consumes registered Todo issues and has no AI Ready requirement. For this request the existing AI Ready label was restored and the Feedback team label created through verified GetYak OAuth, then read back. This source change does not register Tormie or change other projects. Register Tormie and verify pickup before claiming automatic execution. Label assignment alone is not pickup evidence.

See [the API](api-v1.md), [operations](operations.md) and [MCP](../packages/mcp/README.md). The adapter uses Linear's [official GraphQL API](https://linear.app/developers/graphql); current read-query shapes were checked against that API without writing test feedback into a real project.
