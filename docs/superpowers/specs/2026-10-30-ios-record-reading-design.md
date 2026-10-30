# Native record reading refinement

The owner requests smoother scrolling with thousands of records, rightward swipe to reveal an explicit conversation-reference action, tap only to expand long content, and a small top-right more menu matching long press. The supplied flomo image is a layout/interaction reference; none of its private words become fixtures.

Use iOS 26 `List` sections and native leading swipe actions with full-swipe activation disabled. This preserves vertical scrolling and system paging while avoiding a competing custom horizontal drag recognizer. Keep the existing date grouping, brand green, quiet card material and floating capture dock. A custom draggable card would require extra gesture arbitration and is not needed here.

Collapsed text shows six lines with a bounded presentation preview. Measure only visible bounded previews at the actual width and Dynamic Type size. Show More/Collapse and body taps change only that card's expansion. Short card taps do nothing. Preserve the full original for expansion, copying and exact-version references. More and long press expose the existing original/versions, reference and copy actions; do not invent new management features.

Move record merging, date parsing, grouping and preview preparation off the UI actor and out of `body`. Publish a stable feed snapshot only when records or calendar context change. Empty/duplicate sync must not rebuild the feed or rewrite unchanged cache state. Account generations and concurrent data updates must prevent stale processing from overwriting newer records or another account. Keep all existing outbox and source-version boundaries.

Verification uses 4,515 synthetic records, not owner originals. Capture comparable operation timings, native regression checks, a Release simulator build and real UI interaction checks. Algorithm timings are not device frame-rate claims. Update the internal TestFlight build through the established tag pipeline after review; physical owner-account scrolling remains a separate acceptance boundary.
