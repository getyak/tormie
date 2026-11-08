# Resident source synchronization — November 8, 2026

Status: independently reviewed source candidate with local synthetic acceptance. Live activation, exact-head CI and TestFlight publication remain separate gates. The owner requested merging PR #53, updating the Mac mini deployment and publishing another internal preview.

## Source and retained behavior

The active baseline is `20261107-web-session-recovery-68a11dc-overlay`. All 238 source files matched its existing manifest, SHA-256 `eed92da8fd8aff97e7d48d07688c71057702fa305cdb8d2742d554e62deb941b`. Configuration, dependencies, database, originals and the connection key are separate and excluded from the source-only package.

Canonical main recovered tags, sharing and tool/queue fixes, but still differs from accepted resident login/late-guide and terminal-reaction behavior. Replacing the complete resident directory with canonical source would discard those fixes. The [reviewed patch](../ops/private-service/releases/20261108-resident-main-source-sync.patch) updates 18 existing files and adds 10 paths, including six regression files. The candidate has 248 files; 220 baseline files remain byte-identical and none is deleted. Its [descriptor](../ops/private-service/releases/20261108-resident-main-source-sync.json) binds every before/after hash and the exact compact candidate manifest.

The update adds derived tag navigation, local composed sharing, active-approval recovery beyond terminal history, bounded external-tool reasoning across approval/restart, valid empty tool-call arrays and local queue progress independent of an earlier network acknowledgement. It retains the resident independent session/configuration boot, late optional guide hydration without focus/draft loss, owner/epoch guards, exact source checks, 12-turn tool limit, reserved final reaction continuation, alias-collision checks and atomic final reply/reaction publication.

The [dependency security amendment](dependency-security-2026-11-08.md) pins the existing validation library to patched Zod 4.6.6. It adds package/lock changes without changing providers or storage. The running dependency tree stays intact; the new release uses a separately installed locked dependency tree and retains the previous source/dependencies for rollback. Both the prior dependency evidence and fresh amended-package checks remain retained separately.

Independent review found two P2 defects shared with canonical code: explicit transcription did not refresh the tag index, and navigation normalization discarded accepted opaque metadata labels. Four provider-free regressions first failed. Transcription now indexes within its existing receipt transaction, before version/event publication; unsupported navigation labels remain exact metadata. Supported equivalent paths still deduplicate and retain the first spelling. Tag tests passed 16/16; Store plus tag tests passed 30/30 in both canonical and candidate source. Independent re-review found no remaining actionable issue in those fixes.

## Executed local acceptance

- Complete candidate host/importer/Agent/backup/sharing suite: **275 cases, 274 passed, one optional local-FFmpeg skip, zero failures**.
- Complete resident browser suite: **209 passed, zero failures or skips**, including retained session/late-guide and new tags/sharing/queue cases.
- [Synthetic migration and backup drill](../scripts/ops/verify-resident-migration.mjs): old source → candidate → exact old source with a new write/edit → candidate catch-up → idempotent candidate restart, all passed.

The full 275-case host suite, 209-case browser suite and synthetic migration were repeated successfully with a fresh isolated Zod 4.6.6 installation. The complete canonical suite passed 470/472 with two explicit skips, the three new bounded-collection regressions passed and official-registry audit reported zero vulnerabilities. Those results establish local source/dependency acceptance, not actual CI, live activation or an Apple upload.

The drill uses two synthetic accounts, three records, five revisions and one media asset. It compares the populated original storage tables, exact imported text/HTML/tags, revision hashes, media bytes/metadata, identities, session/API expiry and reaction history. A record written/edited under the old source becomes correctly indexed on the next candidate startup. A second startup performs zero derived-index writes.

The synthetic online backup runs while SQLite remains open in WAL mode. Restore validation uses a third directory after the source and backup media directories are made unavailable. Copied originals resolve within the restored directory; the 32-byte connection key and private mode survive, and a missing key is rejected. Source inventories remain unchanged. No real account, private record, provider, ASR or connected-tool call is used by these checks.

The existing private-overlay CI harness explicitly allowlists this release, reconstructs all 248 exact files from the 238-file source-only baseline, runs the migration before attaching checkout dependencies, then requires the frozen 275 host / 209 browser totals. Earlier November 7 release totals and assertions remain unchanged. A generic worker's unavailable-private-source skip does not establish this acceptance; release CI must execute the exact private-source step and expose its matching hash/count receipt.

## Activation and recovery boundaries

Before activation, repeat source/configuration/dependency identity checks, confirm no active provider/capture/tool work will be interrupted, create an online private backup and independently verify its copied originals/key. Freeze a new immutable source directory, attach only the existing configuration/dependency references, switch the owned `current` symlink atomically and gracefully restart only `com.getyak.tormie`.

Read back the actual process/source, all source hashes, loopback/HTTPS health and retained capabilities plus `record_tags`. Keep the independent MCP service, Tailscale routes, shared storage and credentials unchanged. Dedicated test-account identity must be verified before synthetic-only live acceptance; remove only exact test resources and temporary credentials. Preserve an old-worker/draft upgrade check separately from a fresh-page check.

Rollback restores the previous source symlink and restarts only this API process. The synthetic drill establishes old-source compatibility with the additive tag index; do not replace the live database with an older backup, which could lose later writes or cross the historical account-isolation boundary. Actual activation and recovery receipts will be recorded after execution.
