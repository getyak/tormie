# Seven-day note Trash — November 11, 2026

The owner requested immediate deletion without confirmation, a brief bottom Undo action, and recoverable Trash on Web, Mac and iOS/iPadOS. Each deletion remains recoverable for seven days from that deletion. The owner also explicitly approved publication to the existing Private Preview TestFlight group.

## Delivered behavior

Delete moves a saved note into Trash after the service acknowledges the operation. A six-second bottom notification says “Deleted. Recover from Trash within 7 days.” and offers Undo. Normal navigation exposes Trash and Restore. The latest deletion owns the notification; earlier deleted notes remain accessible in Trash.

Restore retains the note ID, capture date, original files, tags and revision history. Stable receipts identify the exact deletion cycle, so an old Undo or delayed retry cannot reverse a later deletion. Account and per-record sequence barriers prevent older list pages, sync events and readbacks from hiding a restored note or overwriting a newer edit. Pending original captures and unsent drafts remain independent.

The service owns the deadline and runs cleanup without requiring an open client. At the seven-day boundary Restore expires; the owned worker removes admitted expired note content, revisions and unshared original files. Files still referenced by other notes or independent messages are preserved. Old historical tombstones are not backfilled into the new ledger or bulk-purged during deployment. Backups and separately sent message copies have their existing retention; this feature makes no secure-erasure claim.

The previously delivered automatic continuation of earlier notes remains in place, including tag-scoped reading. No additional “Earlier notes” click is required during normal continuation.

## Service release and actual acceptance

Release source: `7f5fa9b41990cbda04db277b6f967a815ade8532`. The existing private service was updated in place using its existing configuration. A fresh online backup was independently restored and verified. The original records, revisions and assets had identical row counts and SHA-256 digests immediately before and after activation. The live service advertised Trash and seven-day retention, and the served shared Trash asset matched the accepted source manifest.

Two authenticated sessions in the dedicated assistant test account exercised the existing HTTPS service with two synthetic notes and one synthetic original attachment. Identity metadata was checked against the other account owners before data operations. The acceptance verified ordinary-feed removal, seven-day receipt deadlines, Trash listing, Restore/Undo identity and history preservation, original attachment bytes, incremental peer sync, a later peer edit on a replayed Restore, and rejection of old deletion-cycle receipts. Both synthetic notes were moved into Trash afterward and both temporary sessions were revoked. No private originals, AI requests or transcription requests were used. The real seven-day wall-clock period has not elapsed; exact deadlines and unattended cleanup were verified with isolated clock-controlled tests.

The first switch attempt encountered a transient database lock. A subsequent startup gate failed before acceptance and was rolled back. The final switch waited for full process exit and the advertised capability before acceptance. These failed attempts are retained separately from the successful activation receipt.

## Verification evidence and limits

- Repository source checks passed locally and on the final remote source.
- The complete remote Node suite executed 861 tests: 850 passed, two failed, nine skipped. The failures were voice integration completion checks on a host where the test's default decoder path was absent. With the service's actual decoder configured, both browser voice integration cases passed; that focused run had three passes and seven optional audio-fixture skips. A separate quiet-settings recheck passed seven checks.
- The final pinned Node environment passed 43 focused checks with no skips, covering the service Trash lifecycle, shared Web, actual Mac helper routes, sequence barriers and current native client parity. Earlier focused service, identity and voice regressions passed 37 checks; store/sequence regressions passed 31.
- Native assertions passed: 82 Trash, 22 Feed, 59 Sync drain and 17 TagScope. The complete Simulator app compiled and was ad-hoc signed. Rendered Simulator UI, VoiceOver, Dynamic Type and physical-device touch were not accepted by these source/assertion/build checks.
- The initial local whole-suite run had transient failures during concurrent test development and a peer-polling timeout under heavy host load; it is not represented as a clean full run. The affected peer check and new focused checks subsequently passed. The remote decoder failures and optional skips remain explicit above.

Service, Mac installation and Apple distribution receipts are private evidence outside Git. Credentials, account IDs, private records, exports, signing material and administration URLs are not included here.

## Client distribution

The existing Mac Preview application was backed up, updated with the exact accepted Mac modules and shared resources, re-signed and reopened. The original native payload, runtime, settings and account vault were preserved. An orphan helper was stopped, and the app was replaced only after both old helpers had exited. After relaunch, a single helper served matching source hashes, the dedicated test owner and the live seven-day capability.

A uniquely tagged synthetic note exercised the installed helper’s actual shared UI: Delete without confirmation, bottom Undo restoring the same ID/version, another Delete, normal Trash navigation and Restore. The note was moved into Trash afterward. No historical-feed originals or screenshots, AI, conversation or transcription dispatch were used. This establishes the installed helper/shared UI path; a separate physical native-window or assistive-technology acceptance is not claimed.

After the first successful Mac canary, that new app/helper instance had exited without an observed quit request or a new crash report. A focused macOS process-log readback reported normal termination `(0, 0, 0)` for the native process; the trigger was not established. A second open restored the same identity and correct source and remained running through follow-up observations. This is recorded as an unresolved operational observation rather than evidence of long-term stability.

iOS/iPadOS **0.1.23 (1024)** was signed with the existing identity, independently inspected, validated by Apple and uploaded once. Independent Apple readback at **2026-11-11T09:24:40.731Z** confirmed `VALID`, `INTERNAL_ONLY`, unexpired, membership in the existing automatic **Private Preview** group and `IN_BETA_TESTING`; the English testing notes matched the committed source. No public link, new tester, external beta review or App Store submission was added. No paid runner or GitHub Actions execution was used. Signing keychain state, search list and original file mode were restored and verified.

The publication approval bound the exact signed IPA and publisher helpers to the actual service activation and HTTPS canary evidence. TestFlight availability does not establish physical-device installation, actual native Trash touch interaction, VoiceOver, Dynamic Type or hardware performance acceptance. Testers must update through TestFlight to receive this binary.
