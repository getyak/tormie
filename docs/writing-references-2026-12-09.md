# Adding from a link and finding references while writing — implementation and verification

Date: December 9, 2026. Branch `codex/find-references-20261209`. This record separates implementation, executed local evidence, real-service evidence and what is still unverified. It does not claim production deployment, an installed App replacement, TestFlight or physical-device acceptance.

## Delivered behavior

One "Add from link" entry classifies a pasted link and previews it before anything is stored. A previewed `SKILL.md` is read with its YAML front matter, including folded and literal block scalars, so a multi-line description previews as its text. An ordinary page becomes a passive reference link. A public GitHub `SKILL.md` shows the exact text that would be saved, the source commit, the content hash and every dependency the single-file import does not include; importing re-reads the pinned commit and refuses a changed hash. An MCP address shows the tools the service actually exposes, discovered without a credential and without creating a connection; saving it uses the existing connection route, and the tools are still chosen per Agent through the existing reviewed checkboxes.

"Find references" is one entry under the writer in the Notes column, and the panel opens below the composer without changing the composer's own geometry. The repository field accepts `owner/name` or that repository's own GitHub link, including a `.git` suffix, an SSH address and a link into a branch or file; a link to another host is refused before any request. It starts only from the user's click, resolves the Agent's live capability manifest, and calls at most one external tool. With a granted repository documentation tool it sends only the confirmed `owner/repo`; the draft never leaves this service for an external tool. The returned material, the current draft and the selected Skill instructions are combined by the account's configured model into two or three leads. A lead carries a link only when the service itself produced that link. The panel also lists the Skills that took part and, separately, every selected Skill that could not run with the dependency it is missing. One search reads at most three ready Skills; any further selected Skill is named in its own "Skills not read" section rather than being left out silently.

The same entry can be backed by a named query instead: `list_project_references(project, limit)` runs a fixed parameterized `SELECT` against a separate SQLite file opened read-only, and the Agent passes only a project name and a count. Remote and SQL calls keep the same `connection_calls` receipts. A supplied `connection_id` narrows the choice to that one connection. A source that cannot serve a read-only query says why: the file is no longer at its saved path, it is not a SQLite database, it is locked by another process, or it uses WAL in a folder this service cannot write beside it.

Skill versions imported from a link record `source_url`, `source_commit` and `source_content_hash`; a hand-edited version carries no source.

## Executed evidence

| Path | Evidence |
| --- | --- |
| Real DeepWiki call from the existing Chat | Only `read_wiki_structure` granted to the Agent; the chat run requested it, the owner approved it, the run completed and the chat receipt shows connection, tool and exact arguments. |
| Real DeepWiki call from "Find references" | Three leads, each with a link the service produced; the receipt opens through `GET /agents/:id/connections/:id/calls/:callId` with status `complete`. |
| Real GitHub `SKILL.md` import | `anthropics/skills` `skills/doc-coauthoring/SKILL.md` previewed with its commit and content hash and no missing dependency, imported with provenance, and listed in `skills` as having taken part in the same call. `skills/pdf/SKILL.md` previewed with one `runner_unavailable` dependency, imported with provenance, and reported in `skills_unavailable` rather than used; a tampered hash is refused. |
| Configuration boundaries | The saved selection is restored after reopening; after revoking the grant the same call fails with `reference_tool_unavailable` and no external request is made; a second account sees no connection and cannot call. |
| SQL source | A separate synthetic SQLite file answered the same entry with `source_kind: "sql"`; rows of another project did not appear; the service's own store, relative paths and an ungranted source were refused. A named `connection_id` selected the source that ran, and a replaced file, a file that is not a database, a database without the named table and a WAL database in a folder this service cannot write beside it each reported their own reason. |
| Automated tests | `tests/server/link-import.test.mjs` and `tests/server/writing-references.test.mjs` cover preview, import, provenance, receipts, revocation, account isolation, argument narrowing and the SQL path. `tests/web/writing-references.test.cjs` covers the panel: the leads, the source link and the opened receipt, a pasted GitHub link read as `owner/name`, a refused search naming what actually went wrong — a note too long to read, or a read-only source reporting its own reason instead of tool advice — a search with nothing to show closing the panel while the reason stays visible, and a bounded search naming the selected Skill it did not read. `tests/web/capability-settings.test.cjs` covers the "Add from link" entry itself: a preview stores nothing, a saved MCP connection offers its tools to tick and the choice reaches the saved setup, an import sends only the previewed URL, commit and content hash, an ordinary page becomes a reference that only the saved setup keeps, and a link that is not a plain HTTPS address is refused before any request. |

All fixtures use synthetic content in temporary data directories. The real-service run used the public DeepWiki MCP service and the account's own configured model provider from a local `.env`; no credential, private record or account-specific link is part of this repository.

## Not verified

- No physical device, simulator or installed App was used. The iPhone and Mac clients were not changed.
- The "Find references" panel and the "Add from link" entry were exercised in a browser only, at 1440 and 320 CSS pixels with the panel closed, open and with a receipt opened. The Mac composer path was rendered from the shared web bundle with the Mac stylesheet and a `source: "macos"` host, which is a browser rendering and not the installed Mac app; the quick-note window itself was not opened.
- The GitHub commit resolution prefers the repository's public ref advertisement and falls back to the commits API. A repository whose advertisement exceeds the response limit, or a ref the advertisement does not list while the API is rate limited, returns an explicit unavailable state rather than a guessed commit.
- A SQL source is a local file path. Nothing in this change serves a database over the network.

## Reproduce

```
node scripts/demo-find-references.mjs --env .env
```

The script starts a real account service on loopback, uses two synthetic accounts, makes real calls to the public MCP service and prints every step: link preview, saved connection, granted tool, the chat call and its receipt, the leads, the opened receipt, the revocation and account-isolation checks, the same entry backed by a synthetic read-only SQLite source, and two imported Skills in one call — one that takes part and one that cannot run. `--ready-skill` and `--skill` choose those two links. It sets `NODE_TEST_CONTEXT` so the loopback origin is accepted; production still requires an HTTPS service origin.
