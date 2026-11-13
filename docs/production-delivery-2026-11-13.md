# Fresh Singapore production and App Store candidate

Status: production service enabled; 1.0.0 (1030) formally submitted on November 13, 2026 at 23:17 Singapore time. Apple's interface and independent API readback both report `WAITING_FOR_REVIEW`, with build 1030 and `AFTER_APPROVAL`. It supersedes the unsubmitted 1029 candidate and remains available in the existing internal TestFlight group. Apple approval and effective public availability have not been established.

## Data and release boundaries

The fresh initialization below is historical. The owner subsequently requested a verified transfer of only their private Mac workspace on November 14; see [the completed scoped migration](production-owner-migration-2026-11-14.md). Existing production assistant/reviewer accounts and the submitted binary were retained.

The owner authorized the existing Singapore server for production and then explicitly selected a new database. The public service is `https://api.tormie.com`. No legacy account, record, session, media or per-user encryption key initialized production. The original Mac database and its recovery archives remain separate. Fresh assistant and reviewer workspaces have distinct canonical identities and contain only synthetic examples.

The iPhone release uses the public origin by default. Its one-time upgrade changes only the exact legacy default address, explains the new workspace and requires fresh sign-in; it preserves custom origins and origin-bound credentials, caches and queues. Development can select its own service explicitly. A new production database must never be replaced with a legacy preview database after it accepts writes.

An App Store eligible candidate can be tested through the existing internal TestFlight group, then submitted as that same binary. The normal tag workflow retains its internal-only default. An operator must explicitly set `TORMIE_DISTRIBUTION=app-store` for a formally eligible export; an already uploaded internal-only binary cannot become the formal candidate by changing its listing. No public TestFlight link or additional tester audience was created.

## Service and processing

The dedicated service has one SQLite WAL writer, private original-file storage, a dedicated service user, a loopback listener and a Cloudflare connector for the API hostname. Existing website routing and unrelated services retain their own configuration. The website's application privacy and support pages are public and separate from its signup privacy policy.

Both account-level cloud-processing permissions default off. Named disclosures, independent audio/AI grants, current-disclosure admission checks, cancellation, encrypted Apple revocation credentials and permanent account deletion are implemented. The current production providers were exercised only with generated examples. See [the public API acceptance](production-public-acceptance-2026-11-13.md) and [permission/deletion behavior](privacy-production-2026-11-13.md).

The production snapshot job verifies SQLite, original bytes and required encryption keys. Recognized complete and interrupted new production snapshots expire through a daily 28-day cleanup, inside the disclosed 30-day ceiling. Cleanup precedes the next backup so a failed new backup cannot defer expiration. Unknown historical directories and symbolic links are preserved. Restore operators must reapply the current deletion ledger before restored data is opened.

## Actual acceptance

- Final complete service/Web/tooling check: `npm run check` and `npm test`, 1,277 passes, one existing conditional private-overlay skip, no failures.
- Complete iOS host suite passed before the final two-file Watch receipt correction. The final change passed 153 Watch assertions, 17 real WorkspaceStore binding assertions and the related iOS/Watch SDK checks. The source fingerprints and test-stage distinction are recorded in [Watch permission acceptance](watch-audio-consent-2026-11-13.md).
- The final full iPhone/Widget/Share/Watch Simulator build passed. Dedicated native QA verified the new public account through real email/password entry, account readback, warm reuse and app relaunch. The paired Watch followed the iPhone's actual audio off/on/off transition without using the microphone; AI remained off. The task-created Watch was unpaired and removed afterward, restoring the previous unpaired state while preserving phone data. No physical iPhone or Watch acceptance is claimed.
- Public synthetic API/provider acceptance passed 61 checks, including exact original text/binary readback, separate accounts, default-off/current grants, a real source-cited DeepSeek reply, WAV and native-like M4A transcription through server FFmpeg/Doubao, revocation and permanent account deletion. Every disposable account was removed.
- The source payload records 238 regular source files with SHA-256. The dependency graph and transported source equality were independently checked; dependency installation remains locked and separate. Only task-owned transport metadata was removed before activation.
- Version **1.0.0 (1030)** archived and exported with four matching App Store profiles using the existing distribution identity. The signed App, Widget, Share and Watch identities, versions, embedded layout, privacy manifest and 263 native source-input hashes passed independent inspection. The iPhone-only target has `UIDeviceFamily=[1]`. Its source matches main commit `18a054c8e10286ae254a588b8dde6f996e877bf5`; the 238-file service payload remains unchanged and also matches that tree.
- IPA SHA-256: `62a181b4cd6ee402f671ce1e4e810c8b1eebdf1d377cacbd443f1b4f94d49c23`; 35,877,979 bytes. Apple validation and upload both completed with no errors. Export explicitly set `testFlightInternalTestingOnly=false`; Apple subsequently reported processing `VALID`, and the unchanged internal group reached `IN_BETA_TESTING`. Apple explicitly reported `APP_STORE_ELIGIBLE`; the later formal submission is independently recorded below.

Hosted Actions were not used as evidence for these local results. Credentials, review phone/password, account UUIDs, tunnel credentials, signing profiles, private configuration and detailed operational receipts remain outside Git.

## Store preparation and remaining publication gates

The Google and Apple production callbacks were saved while retaining the old Mac registrations. Google's Audience is `In production`; both anonymous provider entries now identify Tormie without their earlier entry/configuration problems. Real native account completion remains separate from this entry verification.

App Privacy was published after the owner's explicit declaration confirmation. Price is free, with 174 countries/regions outside mainland China and future countries enabled, matching the actual DayPage reference. The app-specific ICP filing is empty; another app's filing was not reused. The age override is 18+, content rights are declared, and the existing active DSA non-trader status was preserved. Private review contact, credentials and notes were saved. Two iPhone screenshots and one final Watch screenshot were independently read back as complete. Only Apple's actual review state can establish formal submission, approval or public availability.

The first Add for Review attempt was refused with `Agreement Update`: "Your paid application agreement is outdated. For more information, go to Business." After the owner's separate explicit authorization and restored Apple browser sign-in, the same account-level Paid Apps Agreement covering Schedule 2 and Schedule 3 was accepted. Its state is `PendingUserInfo`, while the Free Apps Agreement remains `Active`. No payment, tax form or banking operation was initiated. The pending paid-business information did not prevent this free application's subsequent submission.

Apple's final receipt showed one submitted item: iOS 1.0.0, build 1030, `Waiting for Review`, submitted November 13, 2026 at 23:17 Singapore time. Independent official API readback confirmed `WAITING_FOR_REVIEW`, selected build 1030, `APP_STORE_ELIGIBLE`, and `AFTER_APPROVAL`. Review contact, demo credentials and notes remained present, and all three screenshots were complete. Price remains free for 174 countries/regions outside mainland China, with future regions enabled. Approval will trigger the configured automatic release; neither approval nor public availability is claimed at submission time.
