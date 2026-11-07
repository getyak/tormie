# Continuous native reading

> Historical November 3 branch record. The November 7 reconciliation retains bounded paging and its host tests but excludes the old viewport/presentation implementation and its obsolete performance runner. Earlier acceptance below applies only to that historical source, not current mainline or this PR's final tree. See [current reconciliation](../../native-reading-pr50-2026-11-07.md).


Status: implementation authorized in chat on November 3, 2026. The owner accepted the proposed continuity-first approach and asked whether thirty records is appropriate. The agent interprets thirty as the data page/prefetch batch, not thirty eagerly rendered cards. No further design approval is required by the current instruction to proceed.

Preserve the existing SwiftUI/UIKit, card timestamps, typography, native swipe/settling, exact originals, account isolation, and retained record/chat drafts. Keep reading usable during asynchronous work. The confirmed 0.1.8 bottleneck is whole-library card body calculation on page selection, caused by an unsectioned nested ForEach. Flatten the precomputed feed for a constant single-row ForEach without restoring unwanted date headings.

Use thirty records per feed request and prefetch when entering the last thirty loaded records. Deduplicate by cursor and owner, do not run while the page is inactive, and suppress automatic retry loops after failure; retain explicit retry. Complete account synchronization remains authoritative and separate from presentation pagination. Existing cached records are immediately available. An automatic page failure must not replace existing content with a full error state.

Retain stable record identities and native List viewport behavior across prepend/append updates and page returns. Verify expanded text, unsent chat drafts and reading anchors. Keep image previews account/version scoped and bounded, with decode off the UI actor. Inspect whether opportunistic image preparation can safely use the existing cache without delaying visible requests; never download all originals or add model/ASR processing.

Approaches considered: explicit Section fixes the measured cost but risks visual day spacing; precomputed flat items preserve the owner's ungrouped appearance and constant row count, selected by the agent. A fixed thirty-view window would evict reading state and complicate scrolling, rejected. Data paging and view creation remain independent.

Acceptance: native host tests, arm64 Simulator build, real UIKit delegate checks, and an optimized synthetic runtime regression with 60/5,000/15,000 multi-day records. Page changes must calculate fewer than 100 card bodies regardless of library size; this is a regression ceiling, not a desired visible count. Include boundary/cancellation/account-switch cases for prefetch, stable anchors and drafts. No private account/data, remote model calls, service changes, deployment or TestFlight release. Simulator checks do not establish physical finger feel or hardware FPS.
