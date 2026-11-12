# Cross-platform capability, identity and continuity

The owner requested implementation of the audited iOS/macOS/Web gaps, consistent image-card sharing and Web/Mac behavior, aligned authentication and data synchronization, and long-lived login. This request authorizes proceeding through implementation and verification without another design approval round.

## Approach

Keep the current SwiftUI iPhone client, AppKit/WKWebView Mac shell/local Pi host and framework-free Web client. Share browser-capable composition, capture and account-workspace modules between Web and Mac. Use the existing account API and UUID/origin boundaries; native iOS follows the same contract through its existing service client. Avoid copying the old Web application's limitations into the Mac client or replacing its local Agent capabilities.

Alternatives considered: separate implementations would perpetuate drift; replacing the Mac UI with the older Web workspace would discard accepted Mac record/local-Agent flows. Shared modules with thin host adapters preserve both and are the implementation choice for this request.

## Required outcomes

1. Notes, individual messages and explicitly selected conversations support the same six share styles, 4:5/1:1/9:16 formats, text size, optional date/signature, full pagination, exact original text, and PNG/text export on all clients. Web and Mac use one implementation. Native sharing uses the system sheet/save behavior where appropriate.
2. Web and Mac gain durable original photo/file/video inputs, voice capture/recovery, live-text capability where configured, explicit saved-audio retranscription, and location insertion. Preserve originals before network/model work, never automatically process imported history, and distinguish saves from model failures.
3. A common account conversation surface loads the existing conversation, pages history, sends text/media and exact-version references, progressively presents partial replies, supports message replies, reactions, emoji entry, explicit selection/copy/sharing and source inspection. Keep record-bound local Agent discussions available separately on Mac.
4. Both desktop/browser clients can inspect and edit shared Agent identity, Soul, Prompt, curated Memory/sources, instruction Skills, shared Agent selection and space versions, with version-conflict recovery. Include scheduled-task creation, edit, enable/pause, run-now, cancellation and history using existing service contracts. Local Pi Skills/connections remain distinct from shared account configuration.
5. Complete tag-scoped search, durable account-bound unsent drafts, full record-version/source inspection, record reminders, matching-email sign-in linking, password management and the existing getting-started guide. Share reusable UI/logic instead of separate Mac/Web copies. Retain iOS-only system widgets/Watch interfaces as platform-specific entry points; browser limitations must describe actual behavior without claiming background execution after a tab closes.
6. Align account identity and session behavior. Existing interactive sessions use 400-day sliding expiry with daily-bounded renewal. Native tokens stay in Keychain; Web credentials remain HTTP-only cookies. Restore verified unexpired native account caches promptly during network loss; temporary outages are not sign-out. Auth failures, explicit logout, revocation and verified-account mismatch clear active authority without deleting independent pending originals.
7. Originals, revisions, account chat, Agent setup/tasks and supported shared metadata round-trip through the same account API across all clients. Local Pi execution/files remain explicitly local. Never imply that local Pi data has synchronized when it has not.

## Global constraints

- Product-facing text and maintained documents are English-first. Preserve Tormie's current visual systems and note-first hierarchy.
- No new framework, database, host or paid dependency/CI service. Existing GitHub Actions spending remains USD 0/month.
- Origin plus canonical account UUID owns every cache, draft, pending request and tool decision. Switching account/origin invalidates delayed requests, UI callbacks, microphone authority and local output access.
- Raw originals, transcripts, curated Memory and derived replies remain separate. Read/inspect/share selection never sends a chat message or invokes AI. Dates/sources must be accurate.
- Stable caller-owned idempotency identities survive uncertain outcomes. No silent write retry with a new identity, no silent original replacement, and no historical model processing.
- Use synthetic content and dedicated isolated accounts for tests. Do not read owner-private content or print credentials. Tests must exercise real behavior rather than source strings.

## Verification

Use focused behavioral tests for each change, complete Node/Web/server checks, Mac suite and native bundle build, iOS tests/simulator build for touched native code, shared share-card contract fixtures, and browser UI checks. Test account transition races, lost acknowledgments, offline relaunch, expiry renewal, revoked sessions, original-byte retention and cross-client exact-version read-back. Distinguish synthetic transport, actual service, native window/simulator and physical-device evidence. Keep a requirement/evidence matrix; incomplete or blocked gates remain explicit.
