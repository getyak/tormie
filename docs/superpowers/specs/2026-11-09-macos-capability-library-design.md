# Mac capability library and per-Agent abilities

Status: implementation of the owner's requested November 9 multi-Agent design. The owner explicitly asked to implement the discussed design in the existing runnable Mac prototype. Continue without another design approval gate. This is a local Mac slice, not a shared-service deployment or mobile dispatch release.

## Experience and choices

Keep capture primary. Add a quiet Library entry, with Skills and Connections tabs; place an Abilities tab on each Agent profile. The library stores reusable resources; each Agent selects immutable Skill versions and specific connection tools. Saving or discovering resources never enables automatic record reception or dispatches a model. Ordinary capture inherits the selected Agent configuration.

The alternative of copying every Skill/connection into every Agent repeats setup and hides updates. Automatically enabling a global collection changes too much at once. Use shared resources plus explicit per-Agent bindings, matching the approved discussion. Existing Pi instructions/workspaces and exact-source conversations remain intact.

Visual tokens remain paper #fff, sidebar #f7f7f5, ink #292929, secondary #73736f, line #e9e9e7 and the existing restrained sage accent. Use system type, aligned list rows rather than a grid of identical decorative boxes, 12px surfaces only for actual previews/forms, clear keyboard focus, reduced motion and usable narrow layouts. English-first product copy.

## Data contract

Each account-bound LocalStore owns its own `capabilityLibrary` and Agent bindings. No cross-account or demo/account sharing. Public state exposes `library: {skills,connections}`. Skill items contain id/name/description/version/instructions/requires/updatedAt/usedBy; immutable versions are stored privately. Connections contain id/name/kind (`workspace` or `mcp`), url, location (`local` or `remote`), authType (`none` or `bearer`), status/tools/checkedAt/error/usedBy. Tools expose name/description/inputSchema/schemaHash. Credentials never enter state, prompts, JSON store, diagnostics or URLs.

Agents have `capabilities: {skills:[{id,version,enabled}],connections:[{id,tools:[name],autoApprovedTools:[name]}]}`. Derived public `abilities` include resolved Skill details, dependency readiness, connection grants and `appliedRevision` for this local helper. Edits check expected Agent revision. Skill edits create versions; no Agent updates implicitly. Existing profiles migrate their selected local Skill files as immutable local library versions without reading unrelated Pi folders. File-tool grants migrate from their current selected tools. New profiles receive only their explicitly chosen abilities.

A built-in Workspace files connection represents real selected read/write/edit tools scoped to each Agent's folder. It is available on this Mac; a library presence is not a grant. The shared library offers an instruction Skill such as Quiet planning, but does not silently install scripts or change global Harness configuration. Imported SKILL.md instructions are copied/versioned; arbitrary scripts/extensions are not imported.

## APIs

All routes use existing cookie/origin/workspace/epoch protections and return the updated snapshot.

- `POST /api/library/skills`, `PATCH /api/library/skills/:id` (expectedVersion); inputs name/description/instructions/requires (connection IDs).
- `POST /api/library/skills/import` with a selected SKILL.md path.
- `POST /api/library/connections` with name/url/location/authType/token?; actual MCP discovery, no automatic tool call. Bearer token write-only, in macOS Keychain.
- `PATCH /api/library/connections/:id` updates an existing bearer token with expectedGeneration and the same endpoint; resets automatic approvals.
- `POST /api/library/connections/:id/check`; `DELETE /api/library/connections/:id` disconnects and revokes live use.
- `PATCH /api/agents/:id/capabilities` with expectedRevision and the bindings above.
- `POST /api/runs/:run/tools/:request/decision` with approved boolean, immutable request identity; approval resumes exactly the displayed call.

MCP supports actual Streamable HTTP discovery and calls using the existing SDK. Remote URLs require public HTTPS, pinned DNS, no redirects/credential-bearing URLs. Local URLs are explicitly selected literal loopback HTTP/HTTPS endpoints, with exact-origin enforcement. No arbitrary stdio process import. Unsupported authentication is not advertised as connected. The connection client has a bounded timeout/body/tool catalog and redacts reflected secrets. Tools are individually selected; Ask each time is default, with explicit per-tool standing grants optional. Schema changes invalidate grants.

## Execution and authority

At admission, freeze Agent revision, exact record version, Skill versions and tool grants. Materialize selected Skill versions for the isolated Pi process; keep old threads frozen. Missing declared dependency is visible and blocks dispatch with a useful error while preserving capture. Local files remain path-guarded. MCP calls cross a run-bound loopback broker: no external credential reaches Pi. Broker checks active account lease, frozen and current grants, connection generation/schema and explicit approval. Persist request identity before dispatch; duplicate requests and uncertain effects never retry silently. Removing a grant or connection prevents subsequent calls, including from existing sessions.

`awaiting_approval` is active but inspectable/cancellable. UI shows service/tool/exact arguments and Allow once/Decline; decision does not become a fake human message. Built-in file operations retain their explicit workspace/tool grant. Local configuration says Applied on this Mac only after accepted by this helper; do not claim phone sync.

## Acceptance

Create/edit/import a reusable Skill, enable it only on Agent A, prove B unchanged, update the library and show A retaining its chosen version until explicit update. Configure one shared MCP connection, different per-Agent tools, actual discover/call/approval, disconnect/revocation and no secret leaks. Run one explicit synthetic card through real Pi with the chosen Skill and a verified file; originals remain unchanged. Exercise account switch/late responses, stale revisions, dependency failure, relaunch and narrow UI. Update and open the Mac bundle, capture synthetic-only screenshots, run prototype and repository checks, and obtain a fresh code review. OAuth, arbitrary executable Skill packages, Codex/Claude adapters and mobile dispatch are separate work.
