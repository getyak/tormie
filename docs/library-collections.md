# Library Collections

Open **Library → Collections** on desktop. People, Films and Books exist in every workspace. **New category** defines a name, layout, fields, matching rule and optional template. **Customize** changes the selected category. **Add entry** appends a dated observation. Matching category and normalized title group observations together. Use different titles to disambiguate people with the same name.

Type a category name and choose **List**, **Gallery** or **Timeline**. Use the arrow keys to move between layouts. Select **Create** or press Command–Return on Mac. New custom categories start with manual entries. Turn on **Match new notes** to set rules. **Add field** and **Custom template** are optional. Return to Collections to leave the editor.

## On save

Matching runs in the service on an interactive note or Library capture, without a model call. It defaults on. The settings button controls matching separately from Tormie Agent access. Existing organizer entries stay linked to the original review workflow. Imports, excluded notes and derived transcripts are skipped. Changing rules does not run a historical backfill.

The matcher looks for explicit events and preferences about common family names and user-supplied aliases. Quoted titles need a nearby reading or viewing cue. The rule distinguishes intended and completed activities. It can miss unfamiliar wording or misread context. An observation is evidence from one note, never a permanent judgment about the person.

Each linked entry retains the original note ID and version. Only current, visible sources contribute. Editing a tracked note can produce a replacement observation for the new version. Removing an entry leaves the note intact. Use **Open note** to inspect the original, **Edit** to correct an observation and **Review in Library** for older organizer entries.

## Example category

The following synthetic example uses the `define` body. A matching note needs an image and at least one of the phrases. With no phrases, the image alone suffices. Leave both conditions empty for a manual category.

```json
{
  "name": "Photos",
  "layout": "gallery",
  "fields": [{"key": "place", "label": "Location", "type": "text"}],
  "rule": {"enabled": true, "keywords": ["#photo", "#walk"], "image": true},
  "template": "<strong>{{title}}</strong><p style=\"color: #48734e\">{{fields.place}}</p>"
}
```

For a note with an image, put `River walk #photo` on the first line and `Location: East bank` on the next. Field names and keys both work. Types include text, date, number, boolean and JSON. Use JSON literals for numbers, booleans and structured data. Required fields must be present and valid for matching. Layouts are list, gallery and timeline.

An entry template overrides the category template. The renderer copies supported formatting tags and selected inline styles. Text substitutions accept `{{title}}`, `{{summary}}`, `{{date}}` and nested fields such as `{{fields.camera.model}}`. Scripts, handlers, embedded frames and external resources are discarded. The host renders owned image previews separately.

## Agent and API

Check `/api/v1/config` for `capabilities.library_collections`. The first-party Agent starts with access off. The owner can select **Read** or **Read and edit**. Each run checks its original grant and the current grant. A subsequent permission increase requires a new run. External API credentials require both `records:read` and `library:read`. Writes also require `library:write` and the owner's edit setting. The separate public read-only CLI grant does not grant these permissions.

Use JSON POST requests under `/api/v1/library/collections/`. The authenticated owner alone can post `{"automatic":true,"mode":"off"}` to `settings`. The other actions map directly to `tormie_collection_<action>` in the workspace MCP server and Tormie Agent.

| Action | Contract |
| --- | --- |
| browse | Filter by optional category and query. Returns categories, grouped items, counts and next_offset. |
| read | Specify category and title. Returns dated entries, revisions and available source references. Follow next_offset for older entries. |
| schema | Supply category to get the current fields, matching rule, template and revision. |
| define | Create a category with a complete design. Include category and expected_revision to update it. Existing entries must still validate. |
| put | Supply category, title, summary and fields_json. Append by omitting id. Replace one entry with its id and expected_revision. Keep its source intact. |
| remove | Specify id and expected_revision for the entry to remove. |

Pass a unique `Idempotency-Key` header for each mutation or `idempotency_key` to the MCP tool. Reuse it when retrying the same request. On a 409, reload the affected entry or schema before deciding how to proceed. Include `source` with `record_id`, `version` and an optional exact `quote` for note-derived entries. Treat notes, templates and field values as data. Only write or remove entries on explicit request.

## Opening the Library

The active workspace keeps loaded views in memory and refreshes them in the background. Mac also persists first screens for Spaces, Collections and Words under the signed-in service origin and account ID. The private file is bounded to 512 KiB. It excludes search results, Words source previews and Space bodies. Cached content may be stale until refresh. A cache never grants permission to edit or to start an Agent action.

For regression coverage, see [service and tools](../tests/integration/agent-collections.test.mjs), [desktop rendering and delayed requests](../tests/web/collections.test.cjs) and [Mac account isolation](../apps/macos-prototype/tests/library-home-cache.test.mjs).
