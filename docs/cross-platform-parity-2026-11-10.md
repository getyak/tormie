# Cross-platform parity — November 10, 2026

Review draft: [PR #57](https://github.com/getyak/tormie/pull/57).

Implementation combines the accepted note-first Mac client and account Agent interface in `codex/cross-platform-parity-20261110`. Web and Mac retain their existing shells and consume the same account workspace modules. iOS continues to use SwiftUI and the same authoritative account API. This document describes source behavior, not an App Store, TestFlight or production-service release.

## Capability and ownership

| Capability | iOS | Web and macOS |
| --- | --- | --- |
| Share notes and selected messages | Native rendering of the shared contract | One share document/studio implementation; Mac uses system sharing and Save panels |
| Image options | Six styles, three aspect ratios, text size, date/signature, pagination | Same choices, exact selected words, PNG/text output |
| Original capture | Existing native photo/file/audio/video capture | Common rich/source Markdown writer, original pickers, voice/video recording and explicit location insertion |
| Local drafts and interrupted capture | Existing account-scoped native storage | IndexedDB on Web; account-scoped helper files on Mac, independent of its changing local port |
| Transcription and live text | Existing explicit native actions | Common explicit transcription/retranscription; configured authenticated live text sends bounded PCM; previews remain derived |
| Conversation | Shared account conversation API | Common full history, exact-version references, replies, reactions, emoji, copy/share selection and progressive replies |
| External tools | Existing explicit native approval | Common exact-argument Allow once/Decline, stable uncertain-decision identities, separate results and exact source inspection |
| Agent configuration | Existing Agent space UI | Common identity, Soul, Prompt, curated Memory and sources, instruction Skills, links, versions and conflict recovery |
| Scheduled tasks | Shared account task API | Common create/edit/pause/enable/run/cancel/history controls |
| Records and tags | Existing version/tag API | Authoritative full originals and versions, explicit media inspection/export, tag-scoped search and conflict-aware edits |
| Account | Existing native account UI plus matching-email identity linking | Common identity, session information, password and provider linking, and versioned getting-started progress |
| Login continuity | Keychain-backed existing interactive session | Mac Keychain; Web HTTP-only cookie. Interactive sessions have 400-day sliding expiry and daily-bounded renewal |

Originals, saved versions, account messages, reactions, Agent space and scheduled tasks use the same canonical account UUID and service. A temporary connection failure retains verified unexpired native authority/cache; explicit logout, expiry, revocation or an identity mismatch removes active authority. None deletes the independent original-delivery obligation.

Local Pi discussions, folders, tools and output files remain on the Mac. Device reminders and device preferences remain local; Mac can schedule OS notifications, while Web checks reminders only while its tab exists and reports overdue intents on return. iPhone widgets, Watch, App Shortcuts and other system entry points remain native. These boundaries are intentional and are not presented as synchronized cloud data.

## Important continuity boundaries

- An original is retained locally before upload or model work. Selecting, restoring, inspecting or referencing it never authorizes transcription, a model call or a tool call.
- Every asynchronous operation captures the service origin, canonical account and generation. Account changes retire prior content, permission callbacks, share previews and network authority.
- An interrupted Mac recording can finish a bounded local write to its original account. Its short-lived capability has no read, service, account or model authority. Immutable baselines prevent an old completion from replacing a newer draft; only verified new original attachments can merge.
- Capture explicitly prepares that baseline before asking for microphone access. Ordinary text autosaves reuse the existing grant rather than consuming a new grant on each keystroke.
- Closing a note waits for available recording bytes and local draft writes. An unconfirmed local original keeps the editor visible with recovery actions. Normal navigation does not cancel account-owned reminder delivery.
- Uncertain uploads, record saves, transcription and tool decisions retain their request identities. Definitive version conflicts require inspecting the latest version and a new explicit action.
- Native identity linking redeems a one-use completion under the initiating interactive session. It cannot become a new sign-in after that session ends and does not replace the existing native bearer.

## Verification and release boundary

Independent actual-service acceptance uses disposable SQLite services, synthetic accounts and original bytes, the shipping Web entry point, the real Mac helper and persistent browser profiles. It verifies exact text/media, edits and full versions, unsent exact-version references, reactions, Agent/task writes, session renewal, account isolation, repeated helper restarts and draft recovery before and after restart. No owner-private archive or external AI provider is used.

Final local verification on November 10:

| Check | Observed result |
| --- | --- |
| `npm run check` | Passed syntax, resources, JSON and maintained-document links |
| `npm test` | 667 passed, zero failures; one existing owner-private overlay check skipped because its exact resident source is unavailable |
| `node --test --test-concurrency=2 apps/macos-prototype/tests/*.test.mjs` | 206 passed, zero failures |
| Focused shared WebKit regression | 50 passed, zero skipped; includes actual Web/Mac entry points, sharing layout, capture, media, desktop lifecycle and export |
| `npm run test:ios` | Full native suite passed, including source/selection, HTTP, sync, ownership, media, onboarding, tags and identity-link checks |
| `bash apps/ios/test.sh --cross-client-parity` | Actual Swift ServiceClient, browser TormieAPI and Mac AccountSync/API bridge passed one shared-service scenario with 16 native assertions |
| iOS Simulator build | Passed with linked Simulator Keychain identity; dedicated QA installation accepted |
| iOS real QA login | Intended server/native account identity verified; password login, warm reuse and explicit app termination/relaunch passed |
| Mac build and native window | AppKit/WKWebView bundle built; actual Keychain-backed password login, same-account quit/relaunch and original restoration observed |
| Native Mac image export | System Save produced a valid 1080 × 1350 PNG; system share picker opened and cancellation restored controls; styled common studio visually verified |
| Independent review | All confirmed P1/P2 findings resolved, including a final retained-page synchronization race |

The third-client scenario byte-compares Web-origin originals, Mac edits and both complete versions in the real iOS ServiceClient. Native-created originals, edits, exact version-1 references, messages and reactions are then read back through Web and Mac. It runs only against a disposable loopback service, passes synthetic authority through stdin, and asserts that no model run was created.

Late service discovery attaches capabilities without replacing mounted drafts or rebinding the account. A temporary onboarding failure preserves existing work; its retry invalidates detached-page reads and reconciles records, messages and tool history. The offline shell caches the complete public module graph, never authenticated API responses or originals.

Real Apple/Google consent, physical-device capture/notification behavior, production deployment and TestFlight/App Store distribution are separate acceptance/release stages. Local compilation, simulator acceptance and synthetic provider tests do not establish those stages.
