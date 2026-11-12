# Reading-led sharing — November 12, 2026

This records the earlier pass. The owner’s subsequent long-card, integrated-code and template directions are implemented in [the follow-up record](sharing-templates-2026-11-12.md).

The owner requested an autonomous redesign of Chinese sharing, elegant attached-photo composition, and a compact download QR with the Tormie companion. This updates the existing local Web/Mac studio and UIKit renderer; it does not publish content or change saved records.

## Result

The default card starts with the words. Remove the old top title, decorative quotation mark, frames and vertical centering. Automatic type uses 64px for short selections, 56px for medium selections and 48px for long selections, with 1.65 leading and content-fitted height. Fixed square, portrait and story formats remain. Chinese wrapping avoids leading punctuation and short dangling tails; intentional newlines and complete original copy remain intact. English and Chinese serif faces are explicitly selected in the optional Editorial style. Marker adds a quiet highlight behind text; the other palettes remain optional.

Selected record photos load through the bound account's existing asset route. They retain aspect ratio and order; multiple photos and long text paginate without crop or rewrite. The visible Include photos control can exclude them. Loading errors disable image export until retry succeeds or photos are explicitly excluded. Only a selected record's own image attachments enter the document. Conversation references and hidden source snapshots do not.

The existing folded-paper companion and signature sit at bottom left. The independently optional QR points to https://tormie.com/download/, verified as the existing public platform/beta page (HTTP 200), rather than a private record. It uses correction M, 29 content modules, four quiet modules per edge and five integer pixels per module: 185px at 1080px export width, about 62px at 360px display width. A smaller 148px trial failed decoding on one reduced sample and was rejected. No logo overlays the code.

## Evidence

Synthetic Chinese short, paragraph, mixed-script/emoji, marker, photo and long selections were rendered and exported. Full-size PNGs, 360px reductions, a gallery, a before image and decoding receipts are outside Git at `/Users/xiongxinwei/.codex/outputs/tormie-sharing-20261112/`. Demonstration text is synthetic; the photographic sample is an existing public website demo asset. No private account data or model calls are involved.

- Sharing + actual shared Web/Mac integration acceptance: 28 passed, zero failed. Includes real Save image PNG bytes matching preview, owner-bound image requests, photo-only records, image failure/exclusion, style/format changes, system-share cancellation/failure, draft retention and identity teardown.
- QR decoding using Apple Vision: all six exported 360px samples resolve to the intended download URL.
- Account-context regression rerun: 9 passed, zero failed.
- Simulator-SDK type checking of the actual sharing sources: passed.
- `npm run check`: passed, including final documentation and resource links.

- Full repository command `npm test -- --test-concurrency=1`: 976 passed, four browser-load timeouts, one optional skip. The failed cases are in account settings, composer and Gmail connection screens; all failures are page-load/record-list waits, without sharing assertions. All three affected files were rerun in isolation: 34 passed, zero failed, including all four timed-out cases. An earlier concurrent run also encountered load timeouts and was stopped after progress stalled; the independent account-context rerun passed all nine.
- Native sharing selection/contract host tests: passed, including original text, filtered photo attachments, image-only eligibility and automatic-size defaults. The broader `test:ios` run was stopped after additional passing host checks; it is not reported as a full native-suite pass.
- The actual UIKit renderer ran in a separate synthetic Simulator app: Chinese short/paragraph/marker/mixed text, five-page long text, photo and photo-only cases produced eleven full-size PNGs. Exact text-range coverage and full photo aspect ratio assertions passed. Apple Vision decoded all eleven native PNGs to the intended download URL. The actual SwiftUI studio was also shown and captured. The session shut down only the Simulator it had booted.

- Final native render replay: seven synthetic cases, eleven full-size PNGs and eleven 360px reductions; all 22 QR decodes passed. The empty-line marker artifact found during review was removed and the replay visually inspected. The focused SwiftUI studio screenshot uses the actual product accent.
- `npm run build:ios`: passed for the complete Simulator app after final source changes. This is an app build, not a claim about Apple distribution or physical-device acceptance.
- The actual browser Save image flow matches preview bytes; the native probe exercises UIKit rendering and the SwiftUI studio, not UIActivityViewController cancellation or a real social target in this session.

## Sources and boundaries

[Instapaper's design process](https://bthdonohue.com/2015/03/27/instapaper-tweetshots.html) informed checking short, medium and long typography at feed width. [Readwise's Quoteshots explanation](https://wiseup.readwise.io/wiseup-vol-15-beautify-your-reading-with-quoteshots-epub-covers-and-more/) informed the optional marker treatment. No competitor source or artwork was imported. Other linked examples were treated as supplied design context, without claiming live verification of their current UI or licenses.

Local output, browser integration, native host checks and Simulator rendering are distinct evidence. Physical-device Photos/system-target behavior, compression by external social apps, merge, service deployment and TestFlight publication remain separate. No messages were sent externally.

Reproduce the synthetic native renderer proof on an allowlisted Simulator with:

```sh
dev-ios-session run -- sh apps/ios/test-share-render.sh /absolute/fresh/artifact-directory
```

The script compiles the real share sources, generates original/360px PNGs, captures the studio and removes only its own test app. It does not sign in to a service or call a provider.
