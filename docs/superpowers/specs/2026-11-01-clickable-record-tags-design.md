# Clickable hierarchical record tags

Date: November 1, 2026. Status: owner-requested design and local implementation scope.

## Intent

The owner requested flomo-like clickable tags that open a lightweight filtered version of Records. Keep the existing reading surface and original inputs. The owner explicitly asked to design and implement directly; implementation choices below are the agent's defaults, not separately approved product decisions.

## Interaction

Use quiet sage inline text links for hashtags, retaining exact visible source text. Clicking a tag filters Records without opening a separate workspace. A compact scope row shows the full tag path and a clear/back action. Search narrows that scope. Clearing the tag returns to the prior unfiltered search/reading state. The record text, version and source remain unchanged by filtering.

`#Work/Project` is one full tag. Selecting `#Work` includes it and descendants separated by `/`, but excludes `#Workbook`. Parent navigation does not add parent labels to an original record. Tag matching is case-sensitive and account-owned. Real note count and pagination must come from the filtered server result, never the current client page alone.

Tags are keyboard/screen-reader accessible controls. Their click does not expand or edit the containing card. Long Unicode paths wrap on narrow screens. Loading, no matches, request failure and cached-only offline results remain explicit. Switching accounts clears the filter and prevents delayed responses from restoring old results.

## Data and parser contract

Canonical filter values include one leading `#`; `/` separates nonempty levels. Retain case, Unicode, emoji, plus signs, underscores and literal percent signs. Tag length is at most 200 UTF-16 code units, at most 200 per record. Canonical paths already starting with `#` preserve meaningful source spaces, including a virtual parent ending in a space. Recognize hashtags at the start or after whitespace/source punctuation. Whitespace, punctuation and another hash terminate an unknown tag. Longest known tag wins, preserving imported taxonomy labels that contain punctuation/spaces. Do not parse URL fragments, Markdown heading markers, or hashtags joined directly to a word. Preserve raw text and imported HTML byte-for-byte.

The source delimiter set is ` \t\r\n#.,;:!?，。、；：！？…()（）【】[]{}<>《》「」“”"'`. An incomplete slash path is not a complete tag. Clients use the record's tag list as their known catalog when finding inline spans.

Creation derives inline tags and retains explicit metadata-only labels. Editing text replaces its previous inline labels with labels extracted from the new text, while retaining metadata-only labels. Legacy clients may send the unchanged old tags array; that must not resurrect a removed inline tag. A tags-only PATCH explicitly replaces metadata tags. Imports retain their supplied original tags and provenance. Historical record snapshots are immutable.

A separate rebuildable record-tag index supports old records and exact filtering without mutating historical originals. Existing imported labels remain source-authoritative; non-imported text can contribute derived searchable labels. Index creation/backfill is local database processing and never requests AI/ASR.

## API

`GET /records?tag=%23Work&q=...&limit=...&cursor=...` adds a hierarchical scope to existing server pagination/search. Responses include an exact `tag_scope` echo (or null without a filter); clients reject scoped pages without a matching echo. `/config.capabilities.record_tags` advertises support. Empty tag means no tag filter. Invalid nonempty paths return `400 invalid_tag`. Ownership and `records:read` remain mandatory.

`GET /tags` returns `{tags:[{path,name,parent,count,direct_count,implicit}],total,server_time}`. Paths include `#`; parent is a full path or null; count deduplicates records across descendants; implicit parents are navigation only. This additive endpoint is not required to click a visible tag.

## Approach and boundaries

Chosen: explicit tag filtering on the shared service, with small client additions and a rebuildable index. Reusing free-text `q` alone would produce substring mistakes; filtering only the loaded page would hide valid notes. A separate full tag-management application would add navigation beyond this request. Rename/delete/merge tools, ZIP import activation and public deployment are separate work. The three unused export taxonomy labels remain an acknowledged future catalog-import gap.

## Visual judgment and validation

Apply functional reduction: one scope row and subdued inline links; no colored badges or repeated tag footer. Review real synthetic screenshots at desktop and narrow widths and native simulator output. Check exact hierarchy, punctuation/Unicode/URL boundaries, create/edit consistency, account isolation, cursor behavior, race cancellation, offline honesty and card gesture arbitration.

Reference: [flomo hierarchical-tag behavior](https://help.flomoapp.com/community/user-story/classfication-and-tag.html).
