# Spaces and private Library pages

Library opens on **Spaces** when the service supports private pages. Collections sits beside Spaces. A space belongs to one account. Saving one does not create a Note, overwrite an original, call a model or publish a URL.

Open Library with `?view=library` or `?view=space` and a specific space with `?view=space&id=<uuid>`. Existing `?view=library&pages=1` and `?view=library&pages=<uuid>` links still work. The older `?view=spaces` route opens the Library gallery. Web and Mac no longer expose project boards. Existing board data remains available through the legacy service API. A recipient needs the owning session.

All spaces stay in Library. Create a space from the Library header. The sidebar shows only pinned shortcuts below a divider. Unpinning the last shortcut removes the divider. Pin from a gallery card or the reader. Unpin from the same control or the sidebar. Pinning changes the shared page revision. Creating text and checklists uses the existing blocks format. HTML and JSON imports keep their own content.

The sidebar requests metadata only. Visible Library cards load the matching revision into isolated, non-interactive previews. Blocks and unreviewed HTML use a static projection. Only explicitly reviewed HTML can run scripts. It receives its own state with `readOnly: true`. Only the active reader frame can request saves. If a preview cannot load, the card keeps a local illustration.

The divider and thumbnail cards follow the [Muse Spaces example](https://about.fb.com/news/2026/11/introducing-spaces-customize-muse-app/). [Open WebUI](https://github.com/open-webui/open-webui/blob/main/src/lib/components/layout/Sidebar.svelte) separates pinned shortcuts from the ordinary list. [shadcn/ui](https://ui.shadcn.com/docs/components/sidebar) separates menu actions from navigation targets. The existing desktop shell can provide both behaviors with native buttons, without adding a second sidebar framework.

## From Chat to a saved Space

A standalone document, checklist, chart or HTML page created in Chat is already a Space. A short conversational answer stays in Chat. To save an answer without exposing existing documents, choose **Library → Spaces → More options → Agent access → Create only** for the Agent you are using. This setting is off by default. Filtered Notes search and message-only turns keep their existing scopes.

A completed assistant message can carry several cards. The server attaches the last saved revision of each Space written during the turn. Chat previews that revision with scripts disabled. Opening the card goes to the latest version. **Reply** selects one Space even if the message contains two pages with similar titles. The next turn can read the latest version before editing it. Pinning is independent of saving and scheduling.

The desktop gallery shows each Space once. Pinned Spaces come first, before pagination. Within each group, sort by the last owner open, falling back to creation for an unopened Space. Preview loads, Agent reads, background refresh, edits and pin changes leave the view timestamp alone. Unpinning returns the Space to its place in the recent list. The sidebar still lists all pinned Spaces.

Words leads the first screen unless saved Spaces are pinned ahead of it. Pin Words from the card or Words toolbar to keep it first and add a sidebar shortcut. The shortcut uses the current account’s navigation preferences on this device. It never writes a page or stores vocabulary. Every active Space uses the same [card, pin and menu](../apps/web/desktop-space-view.mjs). At rest, only the preview and title appear, even on pinned cards. Hover the title for details. Hover the card or tab into it to reveal the pin and menu. An open menu stays visible until dismissed. Touch users can open the Space to reach the same actions. Words opens directly in Recurring, Frequent or Rising order. Saved Spaces offer editing, version history and moving to Trash from the card and the reader. Both entry points ask for confirmation before moving a Space to Trash. Escape closes the menu and returns focus to its trigger.

For monthly updates, the Agent can propose a paused task using the Chat-only tool `tormie_page_monthly`. **Review monthly updates** opens Tasks. Check the target, prompt, local clock and time zone before enabling. The task shares the current Space and eligible new Web and Mac text notes with the AI provider. Imports, attachments and historical backfills are excluded. No eligible captures means no model call. A quiet result leaves the Space unchanged. A sourced update and its Chat receipt commit together. A changed revision blocks replacement. Moving the Space to Trash or revoking edit access pauses its tasks. The existing Proactive Mode and missed schedule policies apply.

See the [synthetic walkthroughs](qa/chat-spaces-20261216.md).

## API and tools

[Words](word-space.md) is a live view in every supported workspace. Open it in the gallery or from the toolbar of any active Space. The page list API enumerates saved pages only. Words follows the owner's Notes access and stays outside page read, revision, sharing and mutation APIs.

Check the service origin and authenticated user, then check the `library_pages` capability. All actions use POST to `/api/v1/library/pages/<action>`. The CLI action is `tormie library pages <action>`. MCP and the interactive Tormie Agent share the `tormie_page_<action>` names and schemas in [page-tools.mjs](../packages/knowledge/page-tools.mjs).

| Action | JSON fields | Result |
| --- | --- | --- |
| list | Optional query, trash, offset, limit | Owner gallery by pin then recent view, with created_at and viewed_at. Sidebar with ?pins=1 and external tools keep pin-first order. Follow next_offset |
| read | id, optional revision, offset, length | Unicode content chunk and next_offset. Current reads include state_json and state_revision |
| history | id, optional offset and limit | Newest revisions first, with actor metadata |
| create | title, format, content | New private page at revision 1 |
| update | id, expected_revision and selected changes | Rename, change pinned, replace content, or replace one unique literal using find and replacement |
| state | id, expected_revision, expected_state_revision, state_json | Replace one JSON object of up to 2 KiB independently of layout history |
| delete | id, expected_revision | Recoverable Trash |
| restore | id, expected_revision | Active page |
| rollback | id, expected_revision, revision | Copy historical layout and title to a new revision, keeping current data and pin |

Use an interactive session or a matched API credential with records:read, library:read and pages:read. Writes also require pages:write. Include these grants in TORMIE_MCP_SCOPES for MCP. A terminal grant for reading Notes alone cannot access Pages. For mutations, send an Idempotency-Key header, MCP idempotency_key field or CLI --key. Repeat unchanged requests with the same key after interrupted delivery. A stale revision returns HTTP 409. Read the new version before reconciling.

Set access separately for Tormie, custom account Agents and registered Mac Agents in signed-in Chat. An Agent never inherits another Agent's grant.

| Setting | What the Agent can do |
| --- | --- |
| Off | No Space tools |
| Create only | Create private documents and return delivery cards without listing or opening existing documents |
| Read only | List and read the entire private library and its version history |
| Read, create and edit | Also create, rename, pin, update content or state, restore from Trash and copy a prior revision to the current version |
| Read, edit and move to Trash | All of the above plus moving a document to recoverable Trash |

Changing access invalidates the previous turn's grant even if the owner switches it back. Start a new turn to use the new setting. A reply to a card still requires current read access. Only the built-in Agent can propose monthly updates. No Agent can permanently erase a Space through these tools.

This setting is separate from external token grants. It requires a tool-enabled, signed-in conversation and a permitted AI provider. Access is captured on run creation and checked again on each call. Filtered Notes research, message-only and terminal read sessions do not grant these tools. Page content is untrusted data.

### Terminal and Agent workflows

Use `tormie space` or `tormie library pages` for the same private actions. The short form works with all nine actions. Run `tormie agent guide --compact` to find available command names, effects and required scopes offline. Check `tormie schema space update` for the input object, accepted flags and required key before a write. The command list describes this CLI. Check the actual workspace, grants and service capabilities separately with `tormie agent status`.

### Synthetic example

```sh
tormie space create --title 'Walks' --key walks-1 --file ./walks.html
tormie space list --query 'Walks' --limit 5
tormie space read --id "$id" --length 0
tormie space update --id "$id" --expected-revision "$revision" --key walks-2 \
  --find 'Monday' --replacement 'Tuesday'
tormie space history --id "$id"
```

Use the exact `id` returned by create or list and the latest `revision` from read. A read with `--length 0` returns metadata and current state. To retry an unchanged write after an interrupted connection, reuse its original key. If the service reports a stale revision, read the new head, compare changes and choose a new key for the revised request. Do not silently retry against a later revision.

The same update accepts JSON. Supply each field once, either in the object or as a flag. Use just one of these equivalent commands per request.

```sh
tormie library pages update --key walks-2 --input-stdin < update.json
```

```json
{"id":"3386f95c-1935-44a8-9681-e4448c49622d","expected_revision":1,"find":"Monday","replacement":"Tuesday"}
```

The CLI also accepts a static Space folder with a space.json manifest, index.html and assets/. Set runtime to static or space-static and provide title, name or slug, or pass --title. The importer packs directly referenced stylesheet links and PNG, JPEG, GIF or WebP image sources under assets/ into the HTML snapshot. It reads only those references, rejects file paths that leave the folder and never executes a build. Inline styles are the most portable option. Nested CSS resources, application servers and package installation are unsupported.

For scripted writes, pass a JSON object via --input-stdin. Never put private page bodies in shell history. The CLI treats .json files as blocks. Use a string containing a JSON array for content in blocks mode.

```json
[
  {"type":"heading","text":"Synthetic walks"},
  {"type":"bar","text":"Monday · km","value":2.1},
  {"type":"detail","label":"Route","text":"By the old bridge"},
  {"type":"check","text":"Pack water","checked":false}
]
```

## Rendering and isolation

Unreviewed HTML is kept verbatim in private storage. The reader renders a restricted static projection in a sandboxed iframe. Prefer embedded images, inlined style sheets and native details elements. No raw imported markup enters the app DOM. For an audited standalone application, an operator can supply comma-separated exact SHA-256 digests in TORMIE_PAGE_SCRIPT_HASHES. Changing a byte removes script access until reviewed again. Review all code, including bundled dependencies and navigation. Never accept hashes from a page or tool argument. Private assets and the allowlist belong outside source control.

Reviewed frames use an opaque origin without same-origin access. They receive only their own data through a tormie.page.state message containing revision and data. They can send tormie.page.save with revision and data. The host verifies the window and supplies the page identity, owner and current revision. State is independent of page rollback. Imported HTML has no general access to Notes, credentials or external actions.

Visible views check saved changes every four seconds. Blocks refresh while preserving expanded details. A new HTML revision offers a reload instead of interrupting active interaction. This is committed-version refresh. Incremental model output, arbitrary server actions, full React bundles, native iPhone rendering and automatic live Notes bindings are outside this implementation.
