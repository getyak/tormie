# Online Account Isolation Implementation Plan

> **For agentic workers:** Use independent bounded implementation and review; follow test-driven changes.

**Goal:** Separate assistant test and owner-private accounts and make live clients enforce the same boundary.
**Architecture:** Keep the private UUID, create a new test identity, revoke stale authority, and deploy small server/Web and native security patches from released sources.
**Tech Stack:** Existing Node/SQLite, Web and SwiftUI; no new dependencies.
**Spec:** `docs/superpowers/specs/2026-11-01-account-isolation-design.md`

## Global Constraints

Preserve raw private data/versions; do not test through the private account. No public audience or DNS changes. No unrelated dirty changes in release. Sealed rehearsed migration only. Original private content stays outside model/tool output and fixtures.

## Review Focus

- Existing-subject early returns cannot bypass the email guard.
- Stale browser cookies cannot redirect an old outbox or original download.
- A late native401 cannot erase a newer session; an old unverified cache cannot activate.
- Restart cannot replay old authority or schedules; no rollback can restore the shared password.
- Fresh test record and asset IDs/paths never alias private resources.

### Task1: Resolver (auth agent)
- [x] Add failing same/cross-email and legacy-subject tests.
- [x] Implement minimal transactional guard and targeted checks.

### Task2: Client and request context (root/Web/native)
- [x] Add failing cookie-swap/media/outbox tests and server context gate.
- [x] Bind Web identity, invalidate old UI safely and produce active-release-only patch.
- [x] Fix native verification/invalidation, preserve authenticated offline use, and port only security changes to v0.1.5.

### Task3: Migration and deployment (root)
- [x] Write synthetic atomic/idempotency/authority regressions, implement sealed account migration.
- [x] Fresh backup, restore, complete preservation checks and two migration rehearsals.
- [x] Prepare isolated active-service hotfix, synthetic staging and safe source rollback candidate.
- [x] Stop service, fresh final backup, migrate and activate; verify identity/resources without private tests.
- [x] Import authorized ZIP only into new test owner, verify5012/193 and zero duplicate additions; archive source/canonical maps privately.

### Task4: Released native and final verification
- [x] Run complete source tests/checks and native/simulator validation.
- [x] Publish security-only internal preview from isolated worktree, verify Apple processing/distribution.
- [x] Post-split backup/restore, actual shared-service checks, docs and explicit evidence limits.

## Final acceptance

Service/Web active release20261101-email-isolation-b4db3a552bb0; source main contains merged PR6/PR7; native0.1.6/build1007 isVALID andIN_BETA_TESTING. Test workspace has5012 independent records and193 originals with no private messages/settings/runs; complete repeat added0. Private20-table data digests,193 originals and5013 revisions retained. Old14sessions revoked. Complete working-source372/372; clean main259/259; remote staging39/39; WebKit9/9; native314 +3Python +3distribution, Keychain and simulator passed. Safe post-split backup/restore verified20069 revisions and395 total-service files. No physical-device install or human provider-login ceremony is claimed.
