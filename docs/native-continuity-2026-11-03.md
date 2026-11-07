# Continuous native reading

> Historical November 3 branch record. The November 7 reconciliation retains bounded paging and its host tests but excludes the old viewport/presentation implementation and its obsolete performance runner. Earlier acceptance below applies only to that historical source, not current mainline or this PR's final tree. See [current reconciliation](native-reading-pr50-2026-11-07.md).


Date: November 3, 2026, Asia/Singapore. Status: local implementation and acceptance completed; not published. Source baseline is released main `39ff98c` / 0.1.8. The owner authorized implementation after the source investigation and requested thirty as the starting batch size. This means thirty records per data request/read-ahead threshold, not thirty eagerly rendered cards.

## Behavior

The feed builder precomputes a flat stable-ID list and constant-time record positions on its actor. The native List consumes one row per item. It retains the selected ungrouped card appearance and full local timestamps; no day headings or visual redesign are introduced. The original nested ForEach evaluated all loaded record card bodies when the selected page changed.

Native record requests use thirty-record batches. Rows entering the final thirty cached records can request the next page while the Records page is active. Concurrent triggers share one in-flight request. A complete sync-filled cache does not download duplicate pages. Failed automatic cursor attempts do not loop; explicit retry remains available. Cancellation permits a later attempt. Owner/generation/query/cursor guards prevent late results from advancing another request context, and account activation clears paging state.

Page errors stay by the history boundary, preserving already-readable originals. Record, outbox, visible status and footer inputs publish as one list presentation. While the user is touching or decelerating, layout-affecting replacements wait for idle; unchanged-prefix history appends can continue. Canonical account synchronization and original persistence continue independently.

The viewport tracks the first surviving visible original by stable record ID and its exact viewport coordinate. It resolves current native cell/section positions during layout, including self-sizing and outbox section changes, rather than retaining an old numeric section or row count. Restoring an anchor never runs while native touch/drag/deceleration is active. Normal top-of-feed updates remain available; empty/deleted-end geometry is clamped to native bounds.

Existing native page state, long expansion, record drafts and unsent chat drafts are retained. Existing image transport remains account/version scoped and bounded; ImageIO preparation and UIImage display preparation remain off the UI actor. No speculative original-image downloads were added: the current thumbnail cache serializes reads, so an unqualified ahead-of-time fetch could queue ahead of visible content. This work does not claim that every uncached remote image appears instantly.

## Evidence

The original optimized release-source investigation measured 60/5,000/15,000 card body evaluations per page change for those library sizes. A Section-only experiment reduced this to nearby cards. The implementation uses precomputed flat items instead to preserve ungrouped styling.

The first full AccountWorkspace regression after flattening evaluated about four nearby card bodies per warm page change across all three multi-day Unicode datasets. Long expansion and both drafts survived. The first anchor probe exposed an actual prepend movement from viewport y=56 to y=219.33. After viewport protection, simple prepend retained y=56 at all three sizes.

Independent review identified unsafe native section/count assumptions around pending/status/footer transitions. Idle outbox/connection probes did not reproduce a jump in that earlier helper, so those green observations are retained as limited results. The review concern was addressed with stable-ID/current-section restoration and coherent list publication. Host regressions for pending/status deferral were observed missing before the presentation policy was added and pass afterward. Final combined acknowledgement, footer-removal and thirty-one-record prepend checks pass at all three library sizes. The copied host and all instrumented source hashes were checked against the final source tree.

The cancellation fixture initially logged a BrokenPipeError after the native client correctly cancelled its delayed response. That expected synthetic-route close is now handled explicitly; the earlier log is retained and the complete native suite was rerun.

All fixtures are generated in isolated app/cache namespaces. No private account, supplied archive, remote model/ASR or live-service mutation is used. Temporary optimized apps are removed after evidence capture. The standard Simulator app is built separately, without replacing the installed product or publishing an update.

## Acceptance record

| Check | Actual result |
| --- | --- |
| Full native host suite | Passed; 373 reported Swift checks, reading-chrome assertions and three Python fixture helpers |
| Optimized full AccountWorkspace | 18/18 page transitions below the 100-body regression ceiling; 5,000 and 15,000 record runs calculated four card bodies for every selection |
| Continuity | 33/33 passed across 60/5,000/15,000 multi-day records; drafts, expansion, page return, prepend, pending enqueue/combined acknowledgement, status arrival/removal, footer removal and thirty-one-record prepend |
| Viewport coordinates | Simple insertion retained y=56 instead of the earlier y=219.33; other continuity checks require less than two points of movement |
| UIKit delegate checks | 6/6 passed on corrected source |
| Standard arm64 Simulator build | Passed after the review correction |
| New runner host checks | 4/4 passed; missing samples/required checks and whole-library calculation are rejected |
| Repository | `npm run check` passed; full 306-test Node/Web/server suite passed; `git diff --check` passed |
| Independent review | One Important section/count/presentation finding addressed in one correction pass; no Critical, deferred Minor or declined-scope findings |

Final runtime evidence is retained outside Git at `/tmp/tormie-native-continuity-20261103-verified/`, including copied source, host, hashes and synthetic aggregate results. Prior attempts remain at distinct paths. The initially alleged auxiliary transition failure was not reproduced by idle checks on the earlier helper; it is not reported as a failing runtime regression. The original whole-library and simple-prepend failures, missing policy checks, and final passing evidence retain their separate meanings.

Reproduce the optimized component check with:

```sh
python3 apps/ios/Tests/ReadingPerformance/run.py --device <already-booted-UDID> --output /tmp/tormie-reading-unique-run
python3 -m unittest discover -s apps/ios/Tests/ReadingPerformance -p test_runner.py
bash apps/ios/test.sh
bash apps/ios/build.sh
bash apps/ios/test-gestures.sh <already-booted-UDID>
```

Source hashes, the copied test host, generated source and aggregate synthetic results remain in the selected external evidence directory. The runner rejects missing required checks and whole-library body evaluation. Runtime counters and programmatic layout checks are not FPS, touch-to-photon or physical finger evidence. Actual iPhone gestures, high-refresh frame delivery, keyboard/IME, VoiceOver speech, cold remote-image arrival and memory-pressure recovery remain separate device acceptance. No service deployment, TestFlight upload, DNS or email operation was performed.
