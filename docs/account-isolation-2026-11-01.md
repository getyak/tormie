# Account isolation and online alignment

> Historical report recovered during the November 7 source integration. Its results describe the dated source and observed environment; fresh combined-source checks are recorded separately in `source-sync-2026-11-07.md`.
Date: November 1, 2026, Asia/Singapore. Status: private service and Web deployed; native0.1.6/build1007 available to the existing internal Private Preview.

## Correct account boundary

The designated assistant testing email and the owner's private email have independent canonical UUIDs and data workspaces. Same-email providers may be explicitly linked; a different verified provider email cannot be linked or silently resolved through a legacy subject binding. The previous shared-UUID arrangement was an incorrect binding, not an approved privacy model.

The original UUID, all records, immutable revisions, original files, conversations, messages and settings remain with the owner-private account. Its two existing Google/Apple subjects and realms remain unchanged. The known testing password was removed from that private identity and retained only on a newly created test UUID. Old mixed sessions and one-use authority were revoked; no unfinished private runs or enabled schedules were present.

The new test workspace was populated solely from the supplied ZIP. It has5012 independently identified records/revisions and193 owned original files. No private conversation, message, setting, summary, model run, task or connection was copied. Full replay added zero records and preserved record/asset/revision counts. The original435-entry taxonomy and its3 unused items remain in the new test owner's private source ledger.

## Deployed behavior

The private service release is `20261101-email-isolation-b4db3a552bb0`, derived from the previous active release with six allowlisted security files. Unreleased tag/Agent/client work was not deployed as a side effect. Production Web, native and CLI/MCP use the same existing shared HTTPS service; localhost remains an explicitly separate development environment.

- Signed and stored provider email must match the canonical account email, including an existing-subject lookup. Rejections are transactional and do not merge identities.
- A legacy mixed-email database cannot start the application or workers. Offline ownership correction is required before serving it.
- Cookie-authenticated owned data requests carry their expected UUID. Media and explicit provider-link navigation carry the matching owner query. A stale browser tab cannot replay its old owner's outbox through another user's cookie.
- Native verifies UUID and email before restoring an unverified legacy cache. Authentication loss hides the old workspace, clears its active session, cancels work and retains originals under their original owner. Explicit sign-out remains effective even if a valid credential survives secure-storage deletion. Concurrent activations and late401s cannot replace a newer owner. Previously verified valid sessions still support offline access.

The first hotfix activation was atomic with the data split: the old LaunchAgent was booted out and its process/port stopped, a final quiescent backup was verified, the transaction was applied, then the guarded source was activated in a fresh process. The context-aware Web was never served against the mixed database. All14 old mixed-session rows were revoked.

## Verification actually performed

- Complete working-source Node/Web/service/tooling/importer/MCP suite:372/372; repository check and whitespace check passed.
- Auth resolver targeted38/38; final context/auth suite44/44. Remote candidate synthetic staging39/39; active-release Web cases Chromium9/9 and WebKit9/9.
- Migration helper10/10 synthetic regressions; sealed real restore-copy rehearsal and idempotent repeat passed. Private row digests remained unchanged across20 preserved tables, with193 original-file hashes intact.
- Actual new-test API acceptance read all5012 records and193 original files, verified fields/hashes/owned paths and disjoint IDs, and confirmed private record/asset/conversation access404. Cookie context omissions and mismatches returned409. No private token was minted or private content used for application testing. Test messages, runs and private settings remained zero; the temporary import token was destroyed.
- Public HTTPS configuration and all three deployed Web module hashes matched the candidate with normal TLS verification. Tailnet verification explicitly bypassed the local HTTP proxy.
- Native released-source checks:314 Swift assertions including21 session-boundary cases,3 Python helper checks,3 internal-distribution checks, real simulator Keychain cases and simulator build passed. Hosted native verification and signed archive/export/upload succeeded. Apple processing reachedVALID and Private Preview reachedIN_BETA_TESTING for0.1.6/build1007.
- Post-split online backup plus independent restore passed:20069 revision digests,395 total-service original files, separate canonical identities, private test-password removal and exact restored test rows. Both owners' source-ledger copies were hash-verified.

## Release references

[Merged native security PR](https://github.com/getyak/tormie/pull/6), [merged server/Web identity PR](https://github.com/getyak/tormie/pull/7), [hosted native verification](https://github.com/getyak/tormie/actions/runs/41271821598), and [internal publication](https://github.com/getyak/tormie/actions/runs/41272758249).

The two source PRs are merged into main. The clean main server/Web port independently passed259 Node/Web checks,9 WebKit cases and repository checks; only generic account policy and synthetic cases were committed. The live active-release patch preserves already-deployed features, while the main port avoids reintroducing the earlier account model in future deployments. The optional external ECC scan did not run because private-repository permissions were unavailable; it is not claimed as an external audit.

## Recovery and evidence limits

Never directly restore a pre-split database into a running service: that would restore the shared password and stale authority. Prefer the verified post-split recovery point. Any older restore must remain offline until the sealed split/revocation is replayed; the startup guard deliberately refuses the legacy mismatch. Use forward fixes for ordinary release failures. Session and synchronization/cache recovery after a disaster remains an explicit operator procedure.

Server revocation cannot remotely erase originals already downloaded by an old device. Update the internal iOS preview, reload Web and sign in again. Owner-bound offline originals are retained rather than moved to test. Physical-device installation, VoiceOver speech and a fresh human Google/Apple sign-in ceremony were not performed by the assistant; provider bindings and verified resolver paths were preserved/checked without using the private account for routine testing.

[Design](superpowers/specs/2026-11-01-account-isolation-design.md) and [plan](superpowers/plans/2026-11-01-account-isolation.md). Private account identifiers, source archives, passwords, tokens, operational plans, backups and content-bearing evidence remain outside Git.
