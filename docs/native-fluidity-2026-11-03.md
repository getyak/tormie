# Native workspace fluidity and Agent space

Date: November 3, 2026, Asia/Singapore. Initial source baseline: remote main `f4890ad` (internal 0.1.7). Final verification also incorporated `ae1da29` / PR #12, retaining its newer card-button and actual row-swipe-state fixes. This change restores the owner's selected Agent configuration design and addresses reading/paging/network costs. Code, simulator checks, live-service observations and distribution remain separate evidence.

## Interaction changes

The initially inspected record-row pan recognizer accepted an unrevealed left drag, blocked native paging and changed pages only after release. Final integration retains main's corrected immediate handoff and UIKit's actual swiped-state observation. UIKit owns interactive movement, cancellation and settling; native right-swipe record actions retain their own opening and closing gesture. See [the overlapping interaction audit](ios-interaction-audit-2026-11-03.md) for its direct-button, close-then-page and in-drag evidence.

Chrome state is observed by the floating header and capture dock only. Scroll-phase and offset bookkeeping stays unobserved. Collapsing either surface cannot subscribe the containing workspace or rebuild its list/page tree through that state. The dock has a stable outer footprint, and the header remains an overlay. VoiceOver keeps the controls available; reduced motion avoids animated collapse, and navigation retains recording recovery.

The general REST/original-byte client now reuses an ephemeral URLSession instead of creating and invalidating one for every request. The pool has no Cookie storage, URL credential storage or response cache; bearer credentials and expected account context remain request-local. Redirects are rejected. Streaming image previews retain their independent bounded/cancellable transport, so stopping a preview cannot cancel unrelated account requests.

## Agent configuration

The top Tormie title opens its owned Agent space. Account settings remain in the left menu. Overview, Connections and Activity provide versioned Soul, Prompt, curated Memory, instruction Skills, safe explicit links, independent Agent selection and paused-by-default schedules. Skills remain instruction text. Runtime copy reflects the service's actual external-tool capability without granting tool execution or introducing a new MCP configuration flow.

This restores the October 31 design described in ADR 0002; it does not import unrelated onboarding, tag-navigation or operational files from the dirty original checkout. The current main feedback pipeline and synchronization behavior are preserved.

Review also closed default-conversation reassignment and unsaved-space task-result scope gaps. A secondary conversation cannot become Tormie's default. Task outputs and run cancellation retain message/space/source read gates even at space version zero.

Curated Memory provenance used by AI is returned separately as `memory_sources`; user-selected originals remain `sources`. Only Memory admitted to the model context is attributed. Native reply menus and task results can inspect the exact cited original version. Narrow API readers receive redacted provenance instead of gaining source access. Older message/cache payloads remain decodable.

## Live account performance observations

The assistant used only the dedicated testing identity after freshly confirming that its UUID matched the sealed post-split test identity and differed from the private account. Private login and private records were not used. All record processing stayed in memory; evidence retains only aggregates. Temporary sessions were revoked. No original content was written into test fixtures, screenshots, logs or model/ASR requests.

| Probe | Observed result |
| --- | --- |
| Existing workspace | 5,012 unique records; 3.51 MB of original UTF-8 text; largest original about 11.6 KB |
| Actual native first 60 records, original client | Median 249.69 ms, 5 samples |
| Actual native first 60 records, pooled client | Median 61.18 ms, 8 samples; min 40.90 ms, max 340.29 ms |
| Actual pooled native full listing | 51 pages, 5,012 records, 5.006 s |
| Actual pooled native full synchronization | 51 pages, 5,013 changes, 5.162 s; exact record equality and strictly increasing sequences |
| Actual pooled native caught-up sync | Median 35.24 ms |
| Native cold feed preparation, existing data | 48.6 ms; unchanged replay median 6.17 ms |
| Whole-library native DTO decoding | Median 302 ms; this is not work performed on each animation frame |

First-page medians were collected sequentially in the same tailnet environment, so the approximately 75.5% reduction is an observation, not a guaranteed percentile or a controlled hardware benchmark. An additional eight-pair alternating equal-payload comparison of the original client and a reference reusable transport measured medians of 429.54 and 175.68 ms, with a 1.5 s outlier in the reusable path. Fresh TLS connections, server variability and local load all affect results.

All tested record/search/concurrent-read routes returned expected successful statuses. Complete listing, detail comparison and synchronization were checked without exporting original content. The live Agent routes and aliases returned 200, and native list/space/task DTO decoding passed. The live test account had no scheduled tasks; populated task execution was verified separately with synthetic fixtures.

## Verification and limits

The UIKit recognizer regression fails on the original source and passes after the fix. Observation tests verify that chrome publication invalidates only the changed leaf and that 1,000 unchanged updates publish nothing. Real HTTP regressions check connection reuse, account-local headers, cookie suppression, cache isolation and cancellation alongside the existing original/media/auth boundaries.

Final integrated checks passed 306 Node tests, 358 Swift assertions, three Python fixture helpers, six UIKit delegate checks, four audit-runner host tests, three distribution checks and the standard arm64 Simulator build. Two expanded XCTest cases passed against a separate loopback service with 5,000 synthetic mixed-length records and AI disabled. They verify Soul save/reopen, instruction Skill and safe-link creation, paused tasks, persistent space reopening, separate App settings, chrome hide/restore, slow short-drag cancellation, bidirectional settling and rapid reading reversals.

The final merged-source scrolling samples were 3.042794, 0.850880, 0.850991, 0.850022 and 0.849242 s. The first/cold iteration remained an outlier; four later samples were close to 0.85 s. Apple scrolling signposts report animation intervals and do not establish physical-device frame rate, zero dropped frames or the cause of every cold delay. Earlier warm-only samples do not erase this final variation. UI screenshots contain synthetic records only.

Reproduce functional acceptance with `bash apps/ios/test-ui.sh <booted-simulator-UDID>` and scrolling sampling with the additional `--performance` flag. The inherited optimized audit's source-selection and artifact-boundary host regressions also passed. Its external coordinator utilities were unavailable on this host, so its full runtime suite was not re-executed here; no guard was bypassed.

Final repository/native/build/UI checks and merge evidence are recorded in the accompanying implementation plan. No public deployment, DNS/email change, TestFlight upload or physical-device acceptance is implied by merging this source change. The owner explicitly selected simulator acceptance for this task.

## References

- [Apple: Demystify SwiftUI performance](https://developer.apple.com/videos/play/wwdc2023/10160/)
- [Apple: Optimize SwiftUI performance with Instruments](https://developer.apple.com/videos/play/wwdc2025/306/)
- [Apple: URLSessionConfiguration](https://developer.apple.com/documentation/foundation/urlsessionconfiguration)
- [Shared Agent module decision](adr/0002-shared-agent-module.md)
