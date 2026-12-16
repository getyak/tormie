# Spaces and private Library pages

Library opens on **Spaces** when the service supports private pages. Collections sits beside Spaces. A space belongs to one account. Saving one does not create a Note, overwrite an original, call a model or publish a URL.

Open Library with `?view=library` or `?view=space` and a specific space with `?view=space&id=<uuid>`. Existing `?view=library&pages=1` and `?view=library&pages=<uuid>` links still work. The older `?view=spaces` route opens the Library gallery. Web and Mac no longer expose project boards. Existing board data remains available through the legacy service API. A recipient needs the owning session.

All spaces stay in Library. Create a space from the Library header. The sidebar shows only pinned shortcuts below a divider. Unpinning the last shortcut removes the divider. Pin from a gallery card or the reader. Unpin from the same control or the sidebar. Pinning changes the shared page revision. Creating text and checklists uses the existing blocks format. HTML and JSON imports keep their own content.

The sidebar requests metadata only. Visible Library cards load the matching revision into isolated, non-interactive previews. Blocks and unreviewed HTML use a static projection. Only explicitly reviewed HTML can run scripts. It receives its own state with `readOnly: true`. Only the active reader frame can request saves. If a preview cannot load, the card keeps a local illustration.

The divider and thumbnail cards follow the [Muse Spaces example](https://about.fb.com/news/2026/11/introducing-spaces-customize-muse-app/). [Open WebUI](https://github.com/open-webui/open-webui/blob/main/src/lib/components/layout/Sidebar.svelte) separates pinned shortcuts from the ordinary list. [shadcn/ui](https://ui.shadcn.com/docs/components/sidebar) separates menu actions from navigation targets. The existing desktop shell can provide both behaviors with native buttons, without adding a second sidebar framework.

## API and tools

[Words](word-space.md) is a live view in every supported workspace. Open it in the gallery or from the toolbar of any active Space. The page list API enumerates saved pages only. Words follows the owner's Notes access and stays outside page read, revision, sharing and mutation APIs.

Check the service origin and authenticated user, then check the `library_pages` capability. All actions use POST to `/api/v1/library/pages/<action>`. The CLI action is `tormie library pages <action>`. MCP and the interactive Tormie Agent share the `tormie_page_<action>` names and schemas in [page-tools.mjs](../packages/knowledge/page-tools.mjs).

| Action | JSON fields | Result |
| --- | --- | --- |
| list | Optional query, trash, offset, limit | Pinned first, then newest. Follow next_offset |
| read | id, optional revision, offset, length | Unicode content chunk and next_offset. Current reads include state_json and state_revision |
| history | id, optional offset and limit | Newest revisions first, with actor metadata |
| create | title, format, content | New private page at revision 1 |
| update | id, expected_revision and selected changes | Rename, change pinned, replace content, or replace one unique literal using find and replacement |
| state | id, expected_revision, expected_state_revision, state_json | Replace one JSON object of up to 2 KiB independently of layout history |
| delete | id, expected_revision | Recoverable Trash |
| restore | id, expected_revision | Active page |
| rollback | id, expected_revision, revision | Copy historical layout and title to a new revision, keeping current data and pin |

Use an interactive session or a matched API credential with records:read, library:read and pages:read. Writes also require pages:write. Include these grants in TORMIE_MCP_SCOPES for MCP. A terminal grant for reading Notes alone cannot access Pages. For mutations, send an Idempotency-Key header, MCP idempotency_key field or CLI --key. Repeat unchanged requests with the same key after interrupted delivery. A stale revision returns HTTP 409. Read the new version before reconciling.

Choose **Library → Spaces → More options → Agent access** to control access for Tormie Agent. The default is off. Read includes the entire private page collection and history. Edit also allows requested mutations, including moving a page to Trash. This setting is separate from external token grants. It requires a tool-enabled, signed-in conversation and a permitted AI provider. Access is captured on run creation and checked again on each call. Filtered Notes research, message-only and terminal read sessions do not grant these tools. Page content is untrusted data.

### Synthetic example

```sh
tormie library pages create --title 'Walks' --key walks-1 --file ./walks.html
tormie library pages list
tormie library pages update --key walks-2 --input '{"id":"<id>","expected_revision":1,"find":"Monday","replacement":"Tuesday"}'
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
