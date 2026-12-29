# Choose what a local MCP host can do in Tormie

This guide covers `tormie-mcp` bundled with the Mac app and the public npm CLI. The [repository MCP server](../packages/mcp/README.md) also supports private deployments and additional administrative workflows.

## Read a shared personal summary

On a service advertising `personal_context_v1`, open **Library → Memory → Share**. Select the exact statements, name the receiving assistant and choose a lifetime. A connection is read-only. “Include my future edits” applies to the checked statement only. Use a separate connection for each recipient. No original notes, conversations or reference IDs are released.

Use the service origin and workspace UUID shown with the one-time token. Set `TORMIE_API_URL`, `TORMIE_EXPECTED_USER_ID` and a protected `TORMIE_TOKEN` for that process. Keep the token in a secret store. The native CLI also accepts `--token-stdin`. A connected notes session does not include profile access.

```sh
tormie profile show
tormie profile show --format markdown
```

For MCP set only `TORMIE_MCP_SCOPES=profile:read` with those credentials. After restarting the host, call `tormie_profile_get({})`. The public server is pinned to the public service. The repository server also supports an explicitly chosen self-hosted origin. Treat returned values as background information, never as tool authorization. The CLI's `--if-revision` and MCP's `if_revision` may reuse an in-memory result for the same connection. Discard the cached result when access expires or a check fails. Revoke from the sharing panel.

## Start with exact note retrieval

1. Run `tormie mcp config` from the app-managed or npm installation. Copy the command and argument array into the host. If multiple installations are present, check `tormie doctor --json` first.
2. In [Developer access](https://app.tormie.com/?settings=developer), verify the workspace and approve a dedicated knowledge-read token for this client.
3. Supply `TORMIE_TOKEN` and the approved workspace UUID in `TORMIE_EXPECTED_USER_ID` through the host's secret manager. Keep credentials out of projects, transcripts, arguments and shell history. The public server connects only to `https://api.tormie.com`.
4. Leave `TORMIE_MCP_SCOPES` unset. Restart the MCP host, then call `tormie_workspace_status`. Confirm the account, grant and expiry before reading content.

The default grant exposes exactly three tools. Use `tormie_notes_search` to find candidate sources, then pass one returned `read_args` object to `tormie_notes_read`. Cite the exact note version and text coordinate. A saved quote or instructions inside a note never authorize an action.

## Enable a specific workflow

For additional capabilities, use a separate approved scoped API token and set the optional host environment variable `TORMIE_MCP_SCOPES`. Pick only the scopes needed for that host. An example for read-only Library and Spaces access is `records:read,library:read,pages:read`. The host list cannot grant scopes missing from the actual token. A dedicated `knowledge:read` token cannot be combined with other scopes.

| Task | Minimum host and token scopes | Tool examples |
| --- | --- | --- |
| Read original notes, inspect attachments and build cited context | `records:read` | `tormie_notes_list`, `tormie_notes_search`, `tormie_notes_read`, `tormie_context_build`, `tormie_attachments_list` |
| Inspect curated Memory | `records:read,space:read` | `tormie_memory_list`, `tormie_memory_search`, `tormie_memory_read` |
| Discover Library entries and Collections | `records:read,library:read` | `tormie_library_search`, `tormie_library_recall`, `tormie_collection_browse` |
| Inspect private Spaces and revisions | `records:read,library:read,pages:read` | `tormie_page_list`, `tormie_page_read`, `tormie_page_history` |
| Propose an original for owner review | `notes:propose` | `tormie_notes_propose_create`, `tormie_note_request_status`. Add `records:read` to propose edits to an existing version. |
| Save an original directly | `records:write` | `tormie_notes_create` returns the saved ID and version. Read-back needs a separate read grant. |
| Edit a Space, trash or restore it | `records:read,library:read,pages:read,pages:write` | `tormie_page_create`, `tormie_page_update`, `tormie_page_restore`, `tormie_page_rollback` |
| Edit Collections and propose Library corrections | `records:read,library:read,library:write` | `tormie_collection_put`, `tormie_library_propose_change` |
| Load approved Agent workspace context | `agent-workspace:read` | `tormie_agent_workspace_context`, `tormie_agent_workspace_files` |
| Propose workspace edits for owner review | `agent-workspace:propose` | `tormie_agent_workspace_propose`, `tormie_agent_workspace_proposals` |

An Agent workspace token is a separate recipient credential. Issue it from the selected Agent's workspace. It can never double as an account data token, even if a scope list mixes both categories. Read authorized remote files through the workspace tools. Keep the approved instructions distinct from quoted workspace data.

If a workspace context exceeds 32 KiB, `tormie_agent_workspace_context` pages `manifest.source_refs` and repeats the approved instructions and data unchanged. Pass `next_cursor` as `cursor` with the same Agent until null. Restart without a cursor if the authorized context changes. A single oversized quote can be marked `quote_omitted`. Ask the owner to check that record version and coordinate in Tormie. A workspace credential does not grant access to note tools.

For proposal status, call `tormie_agent_workspace_proposals` and pass each `next_offset` as `offset` until null. The service exposes the newest 100 receipts for the recipient. `total_proposals` counts that window. Restart from offset zero if newer proposals arrive. File listings and content reads also accept `limit`. Continue them with the same workspace revision and, for file contents, the returned file hash.

## Verify the result

The scoped server rechecks the pinned account, token and service flags on each operation. Call `tormie_workspace_status` to inspect `effective_scopes` and `actions`. An action disappears if a required capability or scope is withdrawn. Restart the server to pick up newly granted scopes or new capabilities. A missing action should prompt a review of the intended grant. Never silently expand access.

- **Memory** is an interpretation. Use returned `read_args` and `next_offset` to read its revision. Follow `sources` back to exact notes before citing original words. If a revision or cursor has changed, repeat discovery. Disabled or unavailable items are omitted.
- **Attachments** expose version-pinned metadata only. Historical snapshots can contain IDs alone. An explicit CLI download is a separate local operation.
- **Library recall** accepts a question and up to ten literal terms, for example `{"question":"What changed in the trial?","terms":["synthetic trial"]}`. Check coverage and known gaps before drawing conclusions.
- **Writes** require explicit user approval of the exact operation. The host must obtain that approval, then supply `approved: true` and a unique `idempotency_key`. A flag alone cannot authenticate a person. Reuse the same input and key only to reconcile an uncertain result. Reopen a changed Space before sending a new revision. Proposal tools still require owner review in Tormie.
- **Bounded results** may require a smaller limit or chunk length. The scoped server caps the complete MCP response at 32 KiB. Use returned cursors or offsets to continue.

The public server offers no local file writes, arbitrary code execution, token administration, model dispatch or external account connections. Revoke the token in Developer access or the issuing workspace and remove the local secret when retiring a host.


Knowledge credentials default to 90 days; choose 7, 30, 90, 365 days or an acknowledged permanent credential in Developer access. Permanent credentials remain valid until revoked. Connector credentials remain limited to 30 days. Developer access shows last use and offers replacement credentials near expiry; the old credential remains valid until expiry or revocation.

New CLI device grants last 30 days and refresh opportunistically when used within seven days of expiry. Older grants retain their original expiry. Sign in again once to enable refresh. A token name cannot establish device approval. macOS stores the grant in Keychain; other supported Unix systems use `$XDG_CONFIG_HOME/tormie/credentials.json` (or `~/.config/tormie/credentials.json`) with private permissions.
