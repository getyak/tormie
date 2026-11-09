# macOS account and original-record synchronization acceptance

Status: runnable owner-requested Mac preview, verified November 9, 2026. This is not a public/notarized distribution or a deployment of a new shared service.

## Implemented

The Mac preview uses the existing iOS service configuration and native authentication contract. It supports email login and registration, provider availability from the service, one-use Apple/Google native callbacks, Keychain-only bearer storage, verified account restoration and durable sign-out. Apple/Google system consent was not exercised with a human provider account.

Each origin/account UUID has separate cached originals, sync cursor, durable uploads, Pi contacts, threads and outputs. Recent cards open before older synchronization completes. Search, expanded history and selected cards refresh with record revisions; invitation/edit requests verify the visible version. Stale windows, delayed bodies, native callbacks and asynchronous search responses cannot cross an account/session generation.

New cards use stable idempotent upload identities. Conflicting edits retain separate drafts. Permanently rejected originals do not block other records and can be explicitly recovered as new cards while retaining the earlier original and frozen request. A remotely removed record is not silently resurrected. Recovery never dispatches Pi. Original attachment access is authenticated and on demand; ordinary synchronization retains playing media.

Historical synchronization, remote captures and account restoration never invoke Pi, capture feedback or ASR. This Mac’s explicit invitations and later capture rules retain their existing authority. Pi replies and verified files remain local; phone-driven local Agent execution and reply/file synchronization are not implemented by this slice. The existing Web/iPhone code and shared API/database are unchanged.

## Live service and native evidence

A fresh metadata-only audit established one dedicated test identity and separation from other accounts before data operations. The initial 5,012 current originals were synchronized. A content-free digest over sorted IDs, versions, text hashes, capture times and kinds matched between the authoritative service database and the owned local cache. No archive text was printed or used as a model input.

A newly authored synthetic card saved through the native Mac UI reached the shared service and was read through a separate authenticated client. A second synthetic card saved by that independent client appeared in the Mac cache without a reload or Pi dispatch. The independent verification session was revoked afterward. Native relaunch restored the owned account from Keychain without another password.

A Pi contact was then created through the signed-in native UI, using the already configured Pi sign-in and DeepSeek Flash model. An explicit Try a record action authored a new fixed synthetic reading card, synchronized it, and dispatched only that card. Pi completed a real reply and `quiet-reading-plan.md`. A human-authored follow-up in the same persisted Pi session completed `quiet-reading-45-minute-plan.md`. Both disk files matched their immutable preview hashes, the first file remained unchanged, and the source record remained version 1. All prototype thread sources in that account were verified synthetic. The resulting cache contained 5,015 cards: the original 5,012 plus these three synthetic acceptance cards.

Screenshots and the local bundle stay outside Git. Screenshots use a synthetic-only search; original archive contents, credentials, account UUIDs and access-bearing links are excluded.

## Fixture and repository checks

- All 12 focused prototype/account tests passed, including late auth callbacks, same-owner relogin, delayed request bodies, old readers, immutable sources, cancellation, outbox acknowledgement loss, account separation, explicit conflict/recovery and remote deletion.
- The synthetic browser fixture confirmed ongoing audio playback after a new remote card arrived and confirmed an older searched card changed to the new version without reloading (one current result, zero stale results).
- `npm run check` passed.
- The native Swift app and Security helper compiled; the ad-hoc local bundle passed deep/strict signature verification.
- The complete repository `npm test` finished: 468 passed, three existing failures in `tests/tooling/zod-collection-bounds.test.mjs`, one skipped. These collection-bound failures were previously reproduced on the unchanged base with the installed dependencies; the full suite is not reported as passing.
- A separate source review found no remaining P1/P2 in this change after fixes. It did not access account caches or duplicate the live-service verification.

Service, native window, fixture and real Pi evidence above are separate. No physical iPhone, production Web redesign, external provider consent, notarization, App Store release or phone-visible Pi result was accepted by these checks.
