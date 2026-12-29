# Explore connected notes

The owner asked for a fluid way to keep following connections, starting from one card. The following interaction and data choices describe the desktop implementation in this checkout. Publication, native iOS and broader graph editing are separate decisions.

## A continuous space

The earlier one-hop design exchanged the surrounding cards on every selection. The owner reported that this felt like refreshing a page. The new interaction keeps places recognizable as the reader moves. Every version has a position and a card for the life of the map. A second path to that version joins the existing card. Only new arrivals find an empty spot. A branch left unexplored is still there when the reader pans back. Filtering or removing a connection can hide unreachable cards.

Open Explore connections from the shared Notes card or the related-notes reader. The feed, search and writing surface stay mounted. Select a card or the line leading to it. The camera follows the connection, easing out on longer journeys to show the surroundings before settling on the destination. A moving dot traces the actual curve. A click or drag can interrupt that move at its current position. Selecting the focused card opens the text and an option to inspect the exact original. Reduced motion skips the camera animation and animated highlights.

The first batch reveals up to eight neighbors. More adds to the existing map. When the service supports connections, two background workers look one turn ahead through saved relationships. Each unopened neighbor can reveal up to two new directions plus existing cross-links. This read-ahead skips the similarity search and full version fetch. Visiting a note fetches its actual neighbors and exact content. Slow requests show progress, navigation cancels pending reads, and background results never move the camera. Preview errors leave the existing map usable.

## Moving and returning

- Drag empty space to pan. Drag a card to rearrange it and watch the connected lines follow. A small movement threshold protects ordinary clicks. The overview supports dragging and jumping to a different area.
- Wheel or pinch to zoom at the pointer or gesture center. Horizontal scroll and Shift-wheel pan. Double-click empty space to zoom in. Plus and minus zoom about the center. Press 0 or use the corners control to fit the discovered graph. Press 1 or click the percentage to return to reading scale at the current card. Narrow Web screens use the same canvas.
- Step numbers and darker connections mark the current route. A jump across open space records a visit without inventing a link. Left and Right revisit previous and next stops. Home returns to the first stop. The clock shows excerpts, dates, the kind of step and the current position.
- Each visit remembers the viewport and filter. Taking another branch after going back replaces the forward history and leaves discovered cards in place. Dragging a card invalidates older views centered on its previous location. Layout and route are temporary. Escape closes a sheet first, then closes the map and returns focus to its opener.

## What a line means

- Solid lines represent manual links, saved follow-ups and pasted references. The caption gives the direction. A manual link may be removed with confirmation. Independent evidence between the same two notes can then reappear.
- Dashed lines show candidates from existing shared-word and tag matching. The visible terms explain the suggestion. A read or a match never creates a saved relationship.
- If the source was edited after linking, its anchor version stays visible. The other endpoint resolves to its saved version. New incoming references are evaluated on the citing note's current text. Transcripts are labeled and do not silently create authored citations. Excluded, deleted, inaccessible and unknown revisions cannot be linked.

## Service and compatibility

A session can use the `note_connections` capability. `GET /api/v1/records/{id}/links?version=N` looks up exact, owner-visible previews, including source links outside the loaded Notes page. The record-link module accepts a versioned device address or a rendered root record URL at this installation. It ignores inline code, code blocks, images and foreign domains. Candidate lookup still scans the owner's current records. Test large libraries before making latency guarantees. Matching words use the existing related endpoint independently.

`PUT /api/v1/records/{id}/links` accepts `version`, `record_id` and `other_version`. Add `remove` with the connection UUID for a conditional unlink. A pair is unique per owner, repeated writes reuse it and a delayed unlink cannot remove a later connection. Linking preserves the records, their versions and Agent permissions. Browsing makes no model requests. The local Mac archive can follow copied addresses to known older revisions. Its map uses loaded records. Manual links need a connected service with the capability. A standalone design sample uses synthetic notes and volatile changes.

## Design references

[Trilium's note map](https://docs.triliumnotes.org/user-guide/note-types/note-map) and [backlinks](https://docs.triliumnotes.org/user-guide/note-types/text/links/backlinks) informed the choice of a local view and a visible way back. We retained actual excerpts instead of labels because a diary entry can lack a title. [Joplin's note picker](https://joplinapp.org/help/apps/link_to_note/) informed the searchable link action. Tormie stores a separate relation so the author can leave the original unchanged. [React Flow's expand and collapse example](https://reactflow.dev/examples/pro-examples) illustrates limiting what is drawn. The layout uses native DOM and SVG.

[Cytoscape.js positions](https://js.cytoscape.org/#position) informed the separation of model coordinates from screen coordinates. We keep discovered positions fixed because a new force layout would move the landmarks the reader is using. [D3 zoom interpolation](https://d3js.org/d3-interpolate/zoom) illustrates the value of backing out as the distance grows. Here a short custom camera path bends in the direction of the link and leaves the cards in place. [React Flow viewport controls](https://reactflow.dev/api-reference/types/react-flow-instance) informed the distinction between centering one card and fitting all discovered bounds. Only the explicit overview command should reframe the whole graph during ordinary exploration. The WebKit trackpad handler uses [relative gesture scale](https://developer.apple.com/documentation/webkitjs/gestureevent/1632653-scale) separately from direct touch.

## Regression checks

See [relationship tests](../tests/server/note-links.test.mjs), [browser interaction](../tests/web/note-map.test.cjs), [local Mac reader](../apps/macos-prototype/tests/note-map.test.mjs) and [signed-in helper](../apps/macos-prototype/tests/card-menu-integration.test.mjs). Use synthetic notes. Keep a physical device, a packaged build and deployment as separate verification targets.
