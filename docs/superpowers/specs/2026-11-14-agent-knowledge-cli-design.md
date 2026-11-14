# Agent-native knowledge CLI

Status: owner requested implementation on November 14; detailed defaults below are engineering choices under the owner's autonomous-work instruction. Tracked by GET-541.

## Intent and approaches

Make existing knowledge usable by Tormie's terminal-capable Agents and third-party Agents without a foreground app. Compared options: (1) CLI-only independent retrieval duplicates policy and indexing; (2) MCP-only excludes shell workflows; (3) thin CLI plus existing shared tool contracts serves both. Choose (3), retaining MCP and first-party service authority.

Independently adapt Obsidian's focused command help, search-context and versioned reads, and Notion's progressive disclosure, actionable errors and separation of data from diagnostics. No upstream source code is copied.

References: [Obsidian CLI](https://obsidian.md/help/cli), [Notion CLI](https://www.notion.com/en-gb/help/use-notion-from-your-terminal-with-notion-cli), [Notion's CLI design presentation](https://www.youtube.com/watch?v=k-6ldiWIDsg).

## Interface

- Offline `help [command]`, `help --json`, `schema [command]`, and `agent guide` expose workflow, permissions, exact input schemas, effects, continuation and examples. Root help stays small. Help performs no authentication/network operation.
- Top-level `search`, `read`, `related`, `on-date`, `terms`, `stats`, `context build`, and `notes browse` adapt the existing card tools. JSON via `--input` / `--input-stdin` permits exact batches and nested filters; ergonomic flags cover common searches and reads. Unknown, conflicting and misspelled inputs fail before network access.
- `context get --query ...` searches one bounded page and builds a transient, exact-source pack; returns candidate coverage/cursor and omissions. Optional `--include-memory` explicitly includes eligible curated Memory. No hidden archive-wide pagination or model call. The existing service's context-result cap remains authoritative.
- `memory list|search|read` projects the existing selected Agent Space, exposing only enabled Memory with available sources. Memory is derived, not original input. Entries carry Agent, space version, content revision and exact source snapshots. Exact reads require the returned revision and support Unicode offsets. Cursors bind account, Agent, live space snapshot and query. Disabled, changed or unavailable items cannot be silently reused. No Memory writes or new autonomous compilation.
- New knowledge commands verify session, pin account UUID on all data calls and enforce configured expected UUID/email. `--agent` selects the saved first-party Agent policy for card reads; scoped API tokens use their own reviewed account scopes and cannot impersonate first-party Agent policy. Default API-token retrieval uses the existing direct route.
- Stable JSON stdout, diagnostics/errors on stderr, nonzero exit status, redacted error code/retry guidance; no spinner, prompt or TUI. Preserve existing commands and output shapes. New context/Memory results are structurally bounded; never slice serialized JSON. No credentials in argv or files.
- Install links locally with explicit target directory and refuses to overwrite unrelated commands. A portable in-repo Agent Skill teaches search, inspect, build context and cite; first-party cloud Agents retain the same service tools, since they have no terminal.

## Boundaries and verification

Existing lexical/fuzzy retrieval remains honest about unavailable semantics. No new model, database, index, dependency, public endpoint, data migration or provider dispatch. Original text, transcript, Memory and inference remain distinct. Scope/ownership enforcement stays in the service. CLI knowledge reads use scoped API tokens or already authorized interactive sessions; installing the CLI grants no account access.

Synthetic real-service integration plus subprocess checks must cover: zero-network discovery; misspelled flags and malformed JSON; filtering and exact reads; source hashes/versions, cross-owner denial, live revocation; context omissions; Memory enablement/source deletion/revision/cursor staleness; Unicode chunk continuation; no model calls; clean stdout/stderr. Run repository check and full tests; obtain independent review. A local CLI installation is separate from deployed backend and actual third-party product acceptance.
