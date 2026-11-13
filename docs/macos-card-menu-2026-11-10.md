# macOS card actions acceptance

Date: November 10, 2026. Scope: the card ellipsis in the current private Mac preview, its common Web workspace components and the owning deletion contract. This iteration does not publish an iOS build, deploy a shared service or claim public production readiness.

## Implemented

The ellipsis is a real grouped menu with Share, Edit, conversation reference, explicit Agent choice, independent/floating native windows, local pinning, cached related notes, new source-linked annotations, a versioned deep link, original/history, reminders, exact text/Markdown export and guarded deletion. Menu choices retain their selected original version across background updates, newer selections win over delayed lookups, and retired account contexts cannot perform actions.

Annotations use independent durable drafts and preserve `meta.annotation_source`; identical annotation and quick-note words cannot clear the unsent quick note. Historical source selection never silently edits the latest version. Native readers label derived transcripts and retain access to exact-version original media. Native callbacks return only to their originating current window. A child queries its actual floating level after its module listeners are ready, so a missed WebKit load event cannot mislabel the control.

Deletion preserves immutable server revisions, media and existing citations. It rejects competing versions, pending uploads, common editing drafts and active work including in-flight transcription. Lost confirmation keeps one durable receipt and explicitly reports uncertainty. The configured existing service does not advertise deletion; its local menu honestly disables that action. No shared deployment was performed.

## Verification

All automated evidence uses synthetic temporary accounts, SQLite stores, files and windows. No imported or private text is used in fixtures, logs, screenshots or model requests. Provider substitutes are synthetic; menu inspection, local related-note matching and annotation saving produce no model runs.

Final candidate results:

- Repository syntax/resources/document check passed.
- Complete `npm test`: 672 passed, zero failed, one existing owner-private overlay skipped because its exact resident source is unavailable.
- Complete Mac suite, serialized: 231 passed, zero failed or skipped, including real native AppKit/WKWebView compilation and lifecycle/bridge checks. An earlier parallel run hit five load-sensitive existing cases (four failures and one timeout cancellation); their owning 42-case rerun and the subsequent full serial run passed.
- Shared capture/records/desktop focused suites passed 38/38 in Chromium and 38/38 in WebKit. Exact reader media/ownership tests passed 10/10, and real-helper complete menu flows passed in both engines.
- Fresh independent review rechecked all seven reported corrections without new P1/P2 findings. The reviewer independently ran eight owning service/helper tests and both full-menu browser cases successfully.
- The optimized native bundle and signature verified. Actual AppKit/WKWebView with isolated synthetic data showed the complete menu, More, original/history and source-bound independent window; the actual floating control initialized on and switched off correctly.
- The previous local preview was backed up and replaced after the user authorized restart. Its runtime bytes and data directory were preserved. The dedicated test identity was verified against the intended service and registered canonical UUID. The rebuilt installed helper restored the real Keychain session and completed synchronization; the running menu/reader match the verified source. The observed interactive session has approximately 400 days remaining. No live note content was created, edited, exported, sent to a model or deleted for this installed-preview acceptance.

Earlier cross-platform session/sharing acceptance remains documented in [the parity report](cross-platform-parity-2026-11-10.md). Physical-device, production service and distribution evidence remain separate.
