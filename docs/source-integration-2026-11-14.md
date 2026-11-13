# Source integration — November 14, 2026

Status: source integration and local verification. Service deployment, replacing the installed Mac application, provider acceptance and Apple distribution are separate operations.

## Scope and historical coverage

The owner requested that all local Tormie work be preserved remotely and incorporated into main. The initial inventory covered 35 worktrees and 76 local branches. Every worktree was clean. Initial heads are also retained locally under `refs/codex-preserved/integration-20261114/`.

The outstanding source is the nine commits through `e5f57db`: account-wide Connections & Skills, isolated Agent capability delivery, Mac installation/reinstallation and the associated verification records. They are composed with published main `5058f65`, retaining its production endpoint, default-off AI/audio permissions, account deletion and Watch consent boundaries.

Older branch ancestry is not evidence of missing source because this repository permits squash merges only. The audit compared local trees with merged PR trees and followed original commits through their composed successors:

- `191c370` exactly matches merged PR #69 (`c4db295`); its [source consolidation record](source-consolidation-2026-11-12.md) covers retrieval, sharing, card sessions, citation evidence, quiet navigation and preceding integrations. The earlier integration `fcdfe1f` also exactly matches merged PR #59 (`fb0bf8b`).
- Subsequent local feature/release heads match the published trees for PRs #60–78, including device delivery, phone Agents, source previews, clipboard originals, privacy and production delivery.
- Device source `3e60579` matches merged PR #61 on all 35 files changed by that feature. Its original `6730a48` feature was reapplied to the newer integrated base; later source is retained.
- All 17 files changed by account isolation `45d624d` match merged PR #7. All 21 files changed by the final native read-ahead feature match merged PR #50 at local head `1603944`.
- The earlier recording implementation is covered by the later recording-module PR #17 and subsequent native work. Its final 0.1.9 delivery document at `2f74b29` remains byte-identical; the cumulative TestFlight record intentionally contains later releases.

The [remote history archive](https://github.com/getyak/tormie/tree/codex/local-history-20261114) preserves the original 76 local heads and their 423 reachable commits. Its archive-only merge parents retain history without restoring superseded trees. The source PR is merged separately under the repository's squash-only setting. Existing worktrees and feature branches are retained. All 25 local version tags were checked against GitHub. Twenty-three tag objects already match remotely; the two missing tag names (`v0.1.25` and `v0.1.26`) already resolve to commits on main. Their original annotated objects are retained under the non-release `codex-archive/20261114/` tag namespace without publishing a `v*` tag or triggering TestFlight.

## Composition and review

The merge retains both native settings destinations, both sets of public capability flags and the exact processing disclosure. Remote Agent sends carry both their privacy disclosure version and immutable capability manifest. Mac packaging and serving include both the privacy module and unified capability UI. The Web cache version changes so clients receive the composed assets.

Synthetic integration fixtures explicitly opt into the exact current processing disclosure. The end-to-end account tool/Skill workflow first verifies rejection with no consent and zero provider/tool calls, then grants AI processing through the actual HTTP endpoint and completes the workflow. Changing the synthetic provider model also renews that fixture's disclosure consent. Production enforcement is unchanged. The configuration regression verifies that unified capabilities and privacy/account deletion are advertised together while processing remains default-off.

## Verification

Local logs and the isolated verification bundles are retained outside Git in `/Users/xiongxinwei/.codex/outputs/tormie-integrate-20261114/`. Fixtures use synthetic data; no private account, live provider, email send or release submission is part of these checks.

| Check | Observed result |
| --- | --- |
| Repository syntax, TypeScript, resources and document links | Passed |
| Full repository suite, Node 22.22.0 and normal concurrency of two | 1,369 total: 1,367 passed, one browser polling timeout, one existing unavailable-private-source skip |
| Full Mac suite, Node 22.22.0 and concurrency of two | 723 total: 722 passed, one browser double-click timeout, zero skips |
| Serial rerun of both affected browser files, unchanged deadlines | 25 passed, zero failures; automatic peer visibility measured 793, 1,307 and 1,801 ms |
| Privacy/capability HTTP and actual broker-loop integration | 18 passed, zero failures |
| Distribution-layout runtime packaging recheck | 3 passed, including execution with an empty PATH |
| Native capability HTTP/model checks | 46 passed, zero failures |
| Native privacy, deletion and session checks | Passed |
| Watch permission/store binding | 17 assertions passed |
| Complete Watch host script | 54 core, 49 phone intake, 24 relay and 26 privacy assertions passed |
| iOS Simulator application build | Passed; build only, no physical-device acceptance |
| Mac application build and strict nested signature verification | Passed; isolated output bundle, no installed application replacement |
| Mac release utility tests | 5 passed; Apple responses mocked |
| Optional frozen proposal validator | 5 passed |
| Runner guard, native summary and iOS signing utility checks | 6, 3 and 5 passed |

The first full repository invocation exposed six synthetic fixtures missing explicit processing consent after composition. Their real affected workflows passed the 18-check recheck above. The initial Mac invocation also exposed a test environment mismatch: the installed application's runtime has its license beside the binary, while the distribution packaging test requires the original `bin/node` plus parent `LICENSE` layout. Verification uses an isolated copy of the same self-contained Node 22.22.0 binary and its license in that distribution layout. No machine-wide runtime or production permission bypass was changed.

The two later full invocations above each encountered one browser timing failure: the unchanged Web service polling test exceeded its three-second visibility window, and the unchanged Chromium inline-card test exceeded its six-second double-click window. Both cases passed in the earlier serial invocations. Both entire affected files then passed a separate 25-test serial rerun, including the original three-second polling assertion. No deadline or test assertion was relaxed. Full invocation counts remain separate from any passing affected-file rerun; the complete invocations are not represented as wholly green.

GitHub-hosted checks use the existing `[skip ci]` convention to retain the owner's USD 0/month Actions constraint. Hosted success is not substituted for local evidence. Billing, protection and runner settings are unchanged. No release tag is created.
