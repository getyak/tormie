# iOS record reading and scrolling

The owner requested smoother reading in the large Apple-linked workspace and supplied a flomo card reference. This changes the native reading interaction, not authentication, account linking or original data. All measurements and screenshots use synthetic records; no owner originals were exported or sent to a model.

## Resulting interaction

- Short cards are passive. Long text initially occupies six lines; tapping the body or Show More expands it in place, with Collapse available afterward.
- A rightward card swipe reveals the native green Reference action. Full-swipe activation is disabled. Only pressing the action selects an unsent exact-version reference and enters the conversation.
- The small top-right ellipsis retains a 44-point target. It and long press use the same existing actions: original/versions, reference and copy. Copying and referencing always use the complete original, never the shortened preview.
- Vertical reading stays native. A closing swipe belongs to an exposed card action; a deliberate left swipe on a closed card can enter the adjacent conversation through the existing page transition. Gesture priority is scoped to the active page and recycled cell lifetime.

## Performance changes and evidence

The previous view parsed and grouped the full retained collection in `body`. The former merge also parsed/sorted all retained records when the incoming array was empty. CachedWorkspace cursor writes invalidated its computed record collection on unchanged polling. These are code-backed causes; no provider-specific Apple authentication bottleneck is established.

The live feed now publishes prepared sections, dates and bounded previews from a background actor. Native List rows are recyclable; the reading view does no full-library parsing/grouping. Duplicate/empty merges reuse the ordered collection, unchanged sync avoids cache/cursor writes, and small status/outbox views observe their own state. Only actual record/calendar changes publish a new feed. Concurrent processing rechecks the collection, calendar and account generation before applying results.

| Operation | Before | After | Scope |
| --- | --- | --- | --- |
| Empty merge, 4,515 retained records | Median 437.32 ms | Below 0.01 ms at this clock resolution | Six optimized native operation samples on the same host |
| Full-library date grouping on a view update | Median 431.46 ms | Removed from `body` | Six baseline samples; no claim about physical-device frame rate |
| Initial complete feed preparation | Main-thread grouping above | 31.82 ms on a background actor | One synthetic 4,515-record preparation, including preview/section construction |
| Reusing the prepared feed | Recomputed grouping | Median 0.009 ms | Six actor-call samples with unchanged inputs |

These are operation timings, not a scroll FPS benchmark. Exploratory display-link intervals are excluded from acceptance because concurrent builds and shared simulator activity made them incomparable. The original shared simulator was later closed externally; final gesture acceptance uses a separate Tormie Reading QA simulator.

## Motion

| Interaction | Timing / behavior | Reduce Motion |
| --- | --- | --- |
| Expand / collapse | Spring, 280 ms, zero bounce; local card layout only | Immediate layout |
| Show More press | 0.98 scale, 180 ms spring, light haptic | Opacity and haptic; no scale |
| Swipe reveal / close | Native List swipe-action animation | System behavior |
| Records / conversation | Existing native page transition | Existing reduced-motion page policy |
| Background synchronization | No list-wide animation; no decorative loop | Same |

## Changed native files

- `LiveWorkspace.swift`: recyclable date sections, narrow status observers, calendar updates and page routing.
- `LiveRecordCard.swift`: passive card body, bounded six-line preview, expansion and shared menus.
- `RecordSwipePriority.swift`: public UIKit direction/active-page arbitration, cooperating with native row actions and the existing page transition.
- `RecordFeed.swift`: background preparation, bounded presentation memoization and immutable source values.
- `WorkspaceStore.swift`: generation-checked publication, no-op polling and clearing the old presentation before account replacement.
- `LiveCore.swift`, `ServiceClient.swift`, `InteractionCore.swift`: fast offset-aware timestamps, meaningful merge equality and the small tested direction policy.

The project, native test runner and release testing notes include these changes. Temporary QA entry points, frame samplers, local HTTP allowances and screenshots remain outside the release target and Git.

## Verification boundary

Native checks cover no-op observation, cache-failure cursor safety, version ordering, time zones, Unicode preview bounds, deletion, exact reference text, account replacement and swipe direction sequences. The release simulator target is built separately from the temporary synthetic QA host. Real taps and swipes are checked through the simulator mirror, rather than programmatically setting the page/expansion state.

Physical owner-account scrolling, hardware haptics and VoiceOver speech still need device acceptance. A successful internal TestFlight release is recorded separately from those limits.


Final local verification: **180 native checks passed**, source/document checks passed, and the current Release simulator target built successfully. Isolated-device touch checks passed for short-card inactivity, body expansion/collapse, more menu, native leading action, explicit unsent reference, closing an action, closed-card left navigation, conversation return, vertical reading and opening a second row before navigating from the first. The shared reveal owner is scoped to a weakly keyed list, with weak cell ownership. No private hierarchy names or authentication changes are involved.


Internal release: `v0.1.1` / build `1002` completed cloud native checks, archive, export and upload. Apple processing reached `VALID`; Private Preview contains the build and reports `IN_BETA_TESTING`. The first distribution check encountered Apple's transient internal-group 422 while membership caught up. The retry reused the existing build and passed. Future tags use the GET-only automatic-group waiter, covered by three release tests and checked against the actual installable build. Tester membership and public access remain unchanged.

The additional full working-tree Node run after the release-script change passed 218 of 220 tests. Two tests in the separate uncommitted Web workspace failed around compact/sidebar navigation (`card-workspace.test.cjs` and `layout-polish.test.cjs`). Web sources are outside this native change. These results do not invalidate the passing native build/checks, and are not claimed as an all-platform pass.
