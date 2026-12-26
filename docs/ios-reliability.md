# iPhone storage and delivery reliability

Status · Implemented in the native client and its synthetic test harness. No production account migration or service protocol change.

## Run and interpret the gates

On the Mac mini with Xcode, Node and Python 3, check out the exact source including local edits. Keep the checkout unchanged until the compilers exit. Run from the repository root.

```sh
npm run --silent eval:ios > /tmp/tormie-ios-eval.json
npm run --silent eval:ios -- --suite storage --suite account-deletion
bash apps/ios/test.sh
bash apps/ios/build.sh
```

The first command compiles six test programs against the production Swift code. It uses disposable directories, simulated inputs and independent IPv4 loopback services. No provider, microphone, real sign-in or customer workspace is required. The suite targets macOS Swift. The separate simulator build checks the UI and app composition. Neither command establishes real-device performance or validates deletion by a hosted service.

A full result requires exit status zero, `complete: true`, `pass: true` and every required case exactly once. Missing cases, duplicate cases, unexpected case IDs, failed assertions, missing measurements and failed processes fail the gate. A filtered run reports `complete: false`. The cases are behavioral contracts, not an assertion total. Extra checks in each selected binary also have to pass. The [runner tests](../apps/ios/Tests/reliability_eval_tests.py) inject incomplete and misleading receipts.

## Regression inventory

| Case IDs | Failure or interruption | Required evidence |
| --- | --- | --- |
| [RESTORE-01…05](../apps/ios/Tests/StorageReliabilityTests.swift) | A sync barrier has the wrong type during verified offline startup. A base is missing or a record ID repeats. | Show recovery, fence writes and preserve the exact file. A repaired fixture reopens the original text, queue ID and barrier. Duplicate IDs cannot reach the merge. |
| [DRAFT-01…08](../apps/ios/Tests/StorageReliabilityTests.swift) | Upgrade an old snapshot. Clear text. Reopen immediately after enqueue. Leave a stale checkpoint, block its replacement or reorder commits. | Exact clear and restore semantics. A consumed draft stays retired. A failed checkpoint keeps input visible. A newer draft cannot hide an older full commit. |
| OWNER-01…02 | Swap two owners' draft files or replay an old save after deletion. | Reject the wrong owner and prevent recreation. |
| MEDIA-01…03 | Edit or remove the journal video after staging. Remove an external input. | Every accepted queued original still returns its original bytes. |
| SCALE-0, SCALE-5092, SCALE-10000 | Write two characters seven times per corpus. Each synthetic note includes original HTML. | Every warm checkpoint is at most 1 KiB. The base inode and bytes are unchanged. Reopen the last draft, all records and the original HTML. Record median latency as a diagnostic only. |
| [DELETE-01…07](../apps/ios/Tests/AccountDeletionStoreTests.swift) | Delay service confirmation until a peer takes over. Block cache removal. Restart and repeat. Deliver a late recorder callback. | The deleted owner loses system audio, share journal, reminders, agent drafts and Watch authority. The peer retains files and access. Retry only outstanding work without resurrecting the workspace. |
| [PREVIEW-01…02](../apps/ios/Tests/MediaPreviewTests.swift) | Read a large legacy JSON preview offline and purge the old directory. | Binary storage is smaller, promotion preserves decoded bytes, and a new cache instance works offline. |
| [RECEIPT-01…03](../apps/ios/Tests/CaptureDeliveryTests.swift) | Two admissions share a failed write. Autosave overlaps submission. Identical words are typed again. | Never return optimistic success. Reopen with one outbox item and no consumed draft. Preserve the new revision. |
| [LANE-01…03](../apps/ios/Tests/CaptureDeliveryTests.swift) | A held note returns 503 while unrelated chat, sync and a citation compete. A late create arrives after a newer edit. | Free independent work, block dependent citations, keep frozen bytes and protect the later version. |
| [CHAT-01…05](../apps/ios/Tests/ChatSendTests.swift) | Type during upload. Lose a message acknowledgment. Rewrite a protected queue with an older client. Switch accounts during admission. | Retain newer words and media. Deduplicate retries. Keep message-only content off ordinary routes. Prevent cross-account promotion. |
| [OFFLINE-01…03](../apps/ios/Tests/OfflineCaptureTests.swift) | A frozen-request write fails, an acknowledgment is lost or initial refresh is offline. | Never send uncommitted bytes. Retry exactly the durable body. Resume automatically. |

## Commit protocol

[WorkspaceDisk](../apps/ios/LiveCore.swift) serializes the main app's writes. Each account is identified by normalized origin and UUID. Existing JSON and the protected message-only companion remain readable. The first save of a legacy file establishes an epoch. Autosaves then atomically replace an owner-bound writing checkpoint, including explicit clears. Full commits embed the latest draft and a fresh epoch in the snapshot alongside the queue and sync cursor. The replace is the commit point. Unlinking the superseded checkpoint is only housekeeping. A crash before replace keeps the previous pair valid. A crash after replace leaves an obsolete epoch that cannot revive consumed input.

Full and draft revisions advance independently. If the actor sees a newer draft before an earlier full commit, it carries that draft into the commit and still accepts its queue changes. Autosave optimization does not apply to full sync, explicit admission or lifecycle snapshots. An older binary cannot see a newer checkpoint. Flush a full snapshot with the current writer before a planned downgrade. An unrecognized pairing must be preserved for recovery.

The client refuses to reinterpret malformed ordering metadata as an empty barrier map. That could admit events which should remain suppressed. A failed load fences that owner's saves until a successful read. The recovery view offers retry or sign-out. A permanently damaged file still requires repair. The tests repair only the synthetic copy.

## Owner retirement

After the service confirms deletion, [WorkspaceCleanup](../apps/ios/WorkspaceCleanup.swift) stores a protected, backup-excluded retry receipt outside the workspace directory. It carries the owner and no session token. [DeviceAccountStores](../apps/ios/DeviceAccountStores.swift) supplies the iOS-only stores. Each independent operation gets an attempt even when another fails. The next configure retries confirmed local cleanup without issuing a second server request. Identity and filename must match. Successful stores tolerate repeated cleanup. A failed receipt write or a crash before that first write cannot guarantee automatic replay.

The extension journal serializes removal against admission. Phone-side Watch files require a verified account manifest. Unreadable obligations are preserved and reported for retry. This does not erase a separate watch, service backups or exported copies. Logout and Trash do not initiate permanent deletion.

## Media and alternatives

App-owned audio and video staging attempts a copy-on-write file clone and verifies the staged bytes. Other inputs and unsupported filesystems use an independent copy. A clone permits later edits without modifying the queued original. File sizes cannot establish physical savings. Existing originals, canceled recordings and history are never swept as a side effect of this upgrade.

[MediaPreviewCache](../apps/ios/MediaPreviewCore.swift) retains its owner partition, decode validation and budget. Binary property lists avoid JSON Base64 expansion. The old file is removed only after successful promotion. The [Nuke disk cache](https://github.com/kean/Nuke/blob/main/Sources/Nuke/Caching/DataCache.swift) illustrates budgeted eviction for reproducible images. That policy is unsafe for original recordings.

[SQLite atomic commit](https://www.sqlite.org/atomiccommit.html) and [GRDB transactions](https://github.com/groue/GRDB.swift#transactions-and-savepoints) are suitable for a future multi-table writer. The current solution keeps the legacy queue, lets the app retain a single atomic admission point and avoids a second authoritative store. Replacing full-history saves still needs a verified migration and rollback drill covering post-cutover writes, original bytes, versions, source quotes, asset hashes, pending operations, transcription intent, cursors and barriers.

## Separate physical-device acceptance

Use a development signing identity and wildcard profile as described in [the device build script](../apps/ios/build-device.sh). The isolated entry point has no workspace UI or service login. Confirm the test identifier is free before first install. Keep the ordinary app installed. Set `DEVICE` to the authorized test phone identifier.

```sh
export TORMIE_BUNDLE_IDENTIFIER=com.tormie.qa.storageeval
TORMIE_DEVICE_EVAL=storage bash apps/ios/build-device.sh
xcrun devicectl device install app --device "$DEVICE" apps/ios/build/storage-eval/Tormie.app
xcrun devicectl device process launch --device "$DEVICE" --terminate-existing "$TORMIE_BUNDLE_IDENTIFIER"
```

Wait for **Storage checks passed**, then copy the fresh aggregate results into a new temporary directory. The verifier checks the artifact content. It does not attest the device, signing identity or run time. An imported report covers only the storage suite.

```sh
evidence="$(mktemp -d)"
xcrun devicectl device copy from --device "$DEVICE" --domain-type appDataContainer \
  --domain-identifier "$TORMIE_BUNDLE_IDENTIFIER" --source Library/Caches/results.json \
  --destination "$evidence/results.json"
npm run --silent eval:ios -- --device-report "$evidence/results.json"
```

Reported bytes are logical checkpoint size. Timings include the wait for a local save receipt. They do not measure UI frame time, power use or physical flash writes.
