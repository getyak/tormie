# Seven-day record Trash

The owner requested immediate deletion without confirmation, a bottom notification with Undo before it disappears, a recoverable Trash on every platform, and automatic cleanup after seven days. This extends the existing Node/SQLite service, shared Web/Mac UI and SwiftUI client; it does not select another platform or database.

## Behavior

- Delete moves an acknowledged saved note into Trash without a confirmation dialog. The bottom notification lasts six seconds, says `Deleted. Recover from Trash within 7 days.` and offers `Undo`. Undo restores that exact deletion, using the same operation as Trash Restore. Multiple deletions must not undo a different record or owner. A platform may replace the visible footer with the latest deletion to keep reading clear; earlier deletions remain recoverable in Trash.
- Trash is reachable from normal navigation on Web, Mac and iOS/iPadOS. It lists recently deleted notes with an expiry date and a Restore action. Empty, loading and failure states are honest; another device's restore is reconciled. The native Watch and widget capture surfaces have no note-management flow to extend.
- A note is recoverable until exactly seven days after its deletion. Cleanup runs on the shared service at startup and periodically, independently of clients. Restore after the deadline fails even before the periodic cleanup runs. Existing historical tombstones are not newly offered as recoverable notes. No bulk retroactive purge occurs merely by deploying this feature.
- Original text, attachments, tags, captured date and saved versions remain recoverable during retention. Restore returns the original note identity and version and does not request AI/ASR. Deleted originals stay out of ordinary search, tag counts and normal source inspection. Expired original content and its revisions are purged; tombstones prevent replay/resurrection. Independently saved messages, quotations and backups keep their existing retention policy.
- Only successful server acknowledgment earns the deleted notification. Offline, busy, conflict and uncertain outcomes retain honest recovery. Existing active-run/transcription and version checks stay in force. No new deletion outbox is required. Explicitly local Mac example notes implement equivalent local Trash behavior.

## Shared API contract

`GET /api/v1/config` advertises `capabilities.record_trash: true` and `limits.trash_retention_days: 7`.

`DELETE /api/v1/records/:id` retains the current `Idempotency-Key` and `{expected_version}` contract. Success additionally returns `{deleted: true, record_id, version, deleted_at, expires_at, sync_seq}`. A stable key never deletes again after a later restore.

`GET /api/v1/records/trash?limit=60&cursor=opaque` requires `records:read` and returns `{records: [Record & {deleted_at, expires_at}], next_cursor, total, retention_days: 7}`. Order is descending deletion time and ID. Ordinary record/version routes still return 404 for a trashed original.

`POST /api/v1/records/:id/restore` requires `records:write` and `records:read`, an `Idempotency-Key`, and `{expected_deleted_at: ISO-string}` from the deletion receipt or Trash item. It returns `{restored: true, record: Record, sync_seq}`. A stale deletion cycle cannot restore a later deletion. Deadline, source ownership and exact cycle validation happen atomically. Restore publishes a normal record upsert; delete publishes a tombstone. Same-version upserts after deletion must restore the feed on every client.

## Implementation calls

Use the existing `deleted_at` marker plus a distinct recoverable deletion ledger, so previously deleted records remain historical tombstones. The cleanup worker handles only ledger entries admitted under the new policy. Shared browser presentation should be reused between Web and the Mac host. Product copy remains English-first. The six-second notification uses a real action button, keyboard access and accessible status feedback without stealing focus.

## Verification

Synthetic tests cover seven-day boundary times; exact deletion cycles; idempotent delete/restore after lost responses; account isolation; pagination and tag/search counts; shared-asset preservation; sync replay; deleted source access; automatic cleanup; toast expiry/Undo; multiple deletions; account switches; and offline/failed restore. Run repository checks, relevant browser/HTTP tests, native tests and a simulator build. Local installation, shared-service deployment and Apple distribution are separate evidence scopes. Routine data operations use only the verified dedicated test account and synthetic records; credentials and private records stay outside Git.

Delete/Restore acknowledgments carry `sync_seq`, the authoritative per-record mutation boundary in the service change stream. A successful Restore replay returns current content (possibly a newer version) and the latest record sequence. Clients keep owner-bound per-record sequence barriers across cache restoration. Earlier record events cannot overwrite that boundary; an equal-sequence replay must be harmless. The rest of the page still advances normally. This prevents both in-flight pages and historical sync backlog from undoing a newer confirmed local action.

Implementation and actual release evidence: [November 11 delivery record](../../record-trash-2026-11-11.md).
