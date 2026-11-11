# Quiet iOS record replies

The owner approved the top-right metadata-row symbol on November 11, 2026. Implementation and local verification continued on November 12. This record does not claim service deployment or TestFlight publication.

## Behavior

The current record card retains its original text, timestamp and height. A completed reply adds an outlined conversation symbol before More. One reply has no number; multiple replies add a count, capped visually at 99+. A small dot indicates a newly completed reply. Cards without replies have no extra entrance, preview, footer, Agent avatar or explanatory label.

The native sheet reads actual saved replies with explicit authorship. Source opens the immutable cited version, including its retained attachment descriptors after the original has been edited. Continue locates the actual saved message in the existing primary Tormie conversation and preserves unsent text, references and attachments. Copy and an explicit correction draft are secondary reply actions. Opening, reading and continuing never send a message, dispatch a model, transcribe media or edit an original.

Historical summaries and paginated reads do not depend on the latest 60-message chat page. Counts exclude incomplete runs, user references, other Agent conversations and separately stored Memory citations. This change preserves the existing native primary-conversation boundary rather than introducing Agent switching.

## Consistency and recovery

- A page with an older completed-reply count or watermark cannot replace a newer summary. Known completed messages after a server watermark contribute immediately, without double counting.
- Fetched replies join the account/origin-bound cache, contribute to unread identity before sync, and are displayed before a fresh request. A failed request preserves cached content and exposes retry. Each original retains up to 200 most recent fetched replies.
- Cached and fetched pages merge by message identity and sort by descending reply creation time and identity, so new replies precede older cached pages.
- Only the newest reply actually displayed can clear its new-reply dot. A stale sheet, different account/origin or same-account relogin cannot write a read receipt or reopen an old context.
- Deleted originals are removed from dirty IDs and reply caches. An unavailable original cannot poison a batch that refreshes other indicators.
- Source and message readers retain both required read scopes and normal Memory-provenance redaction. Plain record pages do not gain reply data unless explicitly requested.

## Executed verification

- `npm run check`: passed, including JavaScript syntax, local resources and document links.
- Focused real HTTP reply tests: 4 passed. These exercise historical summaries, equal-time cursor paging, repeated source deduplication, original version retention, complete/primary filtering, both read scopes, foreign/deleted originals, and mixed deletion-refresh batches.
- Native record-feed executable: 25 checks passed.
- Native reply executable against a separate loopback synthetic service: 20 checks passed. This includes account-bound read persistence, draft-preserving continuation, older-snapshot rejection, cached-page ordering, deduplication, immediate fetched-reply unread identity, and an actual delayed HTTP response crossing logout into another owner. The fixture recorded zero message writes and zero AI runs.
- The complete `npm test -- --test-concurrency=2` invocation executed 476 cases: 466 passed, 8 failed, 1 cancelled and 1 skipped. Failures were subprocess/browser timeout cases. All seven affected files were rerun serially: 76 passed, zero failed or cancelled. The initial full-suite invocation must not be described as continuously green.
- The complete Simulator application built successfully using the existing `apps/ios/build.sh` recipe with whole-module compilation and `-Onone` retained; its ad-hoc signature passed `codesign --verify --deep`.
- The dedicated XCTest UI runner compiled successfully, including the final test source. Actual interaction acceptance remains blocked: the normal QA entry timed out in `xcrun`; fresh/current devices could report Booted while lacking a default display port, and application installation did not finish within a bounded 45-second attempt. No native screenshot or successful UI interaction is claimed. No Simulator data was erased and the existing dedicated Agent QA device was left untouched.

The focused deletion and late-summary regressions were observed failing before their fixes. A fresh-context review found six correctness issues in source assets, stale/deleted summaries, offline content, cache ordering and newly displayed unread identity; all were addressed, and the reviewer confirmed the final two fixes without running tests.

## Delivery boundary

The additive service and native source changes belong together. An older service continues to support locally cached explicit-source replies, but complete historical indicators require the new service reads. No private-service deployment, Apple upload, TestFlight release, physical-device verification or provider call was performed.
