import Foundation

@main @MainActor struct RecordTrashTests {
  static func main() async throws {
    var checks = 0
    func check(_ value: Bool, _ label: String) {
      checks += 1
      guard value else { print("FAIL \(label)"); exit(1) }
    }
    let url = URL(string: CommandLine.arguments[1])!
    let markers = URL(fileURLWithPath: CommandLine.arguments[2])
    let root = FileManager.default.temporaryDirectory.appendingPathComponent("tormie-trash-" + UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: root) }
    let user = ServiceUser(id: UUID(), email: "synthetic-trash@example.test")
    let owner = try WorkspaceIdentity(baseURL: url, userID: user.id)
    let session = ServiceSession(user: user, accessToken: "synthetic-trash")
    let store = WorkspaceStore(cache: WorkspaceDisk(cache: WorkspaceCache(root: root)))
    store.serverAddress = url.absoluteString
    store.session = session
    let first = ServiceRecord(id: "synthetic-a", text: "SYNTHETIC original A", kind: "text", capturedAt: "2026-11-11T00:00:00Z", version: 3)
    let second = ServiceRecord(id: "synthetic-b", text: "SYNTHETIC original B", kind: "text", capturedAt: "2026-11-11T00:00:01Z", version: 1)
    let delayed = ServiceRecord(id: "synthetic-delayed", text: "SYNTHETIC delayed", kind: "text", capturedAt: first.capturedAt, version: 1)
    store.state = CachedWorkspace(identity: owner, records: [first, second])
    store.recordDraft = "SYNTHETIC unsaved writing"
    var pending = QueuedCapture(text: "SYNTHETIC pending original", createdAt: first.capturedAt)
    pending.syncBlocked = true
    store.state?.pending.enqueue(pending)
    check(!store.supportsRecordTrash, "Absent capability disables Trash")
    check(!(await store.deleteRecord(first, owner: owner)), "Older services never receive fake local deletes")
    store.config = try await store.client!.config()
    store.recordTagScope.bind(owner: owner, client: store.client)
    await store.recordTagScope.select("synthetic/trash")
    check(!store.recordTagScope.cachedOnly && store.recordTagScope.snapshot.count == 3, "Tag fixture uses authoritative results")
    check(store.supportsRecordTrash, "Actual record_trash config enables controls")
    check(!(await store.deleteRecord(first, owner: owner)), "Lost delete acknowledgment is an error")
    check(store.records.contains(first) && store.recordTrashNotice == nil && store.recordTrashError != nil,
      "Unacknowledged delete preserves saved feed and shows an error")
    check(await store.deleteRecord(first, owner: owner), "Retry acknowledges exact deletion")
    check(!store.recordTagScope.snapshot.rows.contains(where: { $0.id == first.id }), "Acknowledged delete also removes selected tag result")
    let receiptA = store.recordTrashNotice!
    check(receiptA.receipt.recordID == first.id && receiptA.receipt.version == first.version,
      "Undo receipt identifies exact saved version")
    check(!store.records.contains(where: { $0.id == first.id }) && store.recordDraft == "SYNTHETIC unsaved writing",
      "Acknowledged deletion removes only saved record and preserves draft")
    check(store.pending.first?.id == pending.id && store.pending.first?.text == pending.text, "Saved-note delete preserves pending original capture")
    store.nextRecordCursor = "stale"
    await store.loadMoreRecords()
    check(!store.records.contains(where: { $0.id == first.id }), "Late ordinary record pages cannot resurrect an acknowledged delete")
    let until = receiptA.shownAt.addingTimeInterval(6)
    store.expireRecordTrashNotice(receiptA.id, now: until.addingTimeInterval(-0.001))
    check(store.recordTrashNotice?.id == receiptA.id, "Undo remains available before six seconds")
    check(await store.deleteRecord(second, owner: owner), "Second deletion has independent receipt")
    let receiptB = store.recordTrashNotice!
    store.expireRecordTrashNotice(receiptA.id, now: until)
    check(store.recordTrashNotice?.id == receiptB.id, "Prior notification expiry cannot dismiss a newer deletion")
    await store.loadRecordTrash()
    check(store.trashRecords.count == 2 && store.nextTrashCursor != nil, "Trash reads first page and keeps cursor")
    await store.loadRecordTrash(more: true)
    check(store.trashRecords.count == 3 && store.nextTrashCursor == nil, "Trash pagination retains originals")
    try Data().write(to: markers.appendingPathComponent("fail-trash"))
    await store.loadRecordTrash()
    check(store.trashRecords.count == 3 && store.recordTrashError != nil, "Failed Trash refresh retains loaded originals and recovery error")
    try FileManager.default.removeItem(at: markers.appendingPathComponent("fail-trash"))
    check(!(await store.restoreRecord(receiptA.receipt, owner: owner)), "Lost restore acknowledgment remains recoverable")
    check(store.trashRecords.contains(where: { $0.id == first.id }) && store.recordTrashError != nil,
      "Failed restore retains Trash item and exposes recovery")
    check(await store.restoreRecord(receiptA.receipt, owner: owner), "Restore retries stable exact-cycle operation")
    check(store.recordTagScope.snapshot.rows.contains(where: { $0.id == first.id }), "Same-version restore rejoins selected tag result")
    check(store.records.contains(where: { $0.id == first.id && $0.version == first.version && $0.text == first.text }) && !store.trashRecords.contains(where: { $0.id == first.id }),
      "Same identity and version return to normal feed without new AI work")
    check(store.recordTrashNotice?.id == receiptB.id, "Restoring an earlier deletion never clears a later Undo")
    check(await store.deleteRecord(first, owner: owner), "A new deletion uses a fresh operation identity after restore")
    check(!(await store.restoreRecord(receiptA.receipt, owner: owner)), "Old cycle cannot restore later deletion")
    check(store.recordTrashError != nil && !store.records.contains(where: { $0.id == first.id }),
      "Stale-cycle restore keeps feed unchanged")
    await store.loadRecordTrash(more: true)
    let expired = store.trashRecords.first(where: { $0.id == "synthetic-expired" })!
    check(!(await store.restoreRecord(expired.receipt, owner: owner)), "Expired item cannot restore")
    check(store.recordTrashError != nil, "Expiry failure stays visible")
    store.expireRecordTrashNotice(store.recordTrashNotice!.id, now: store.recordTrashNotice!.shownAt.addingTimeInterval(6))
    check(store.recordTrashNotice == nil, "Notification expires at six seconds")
    check(!store.records.contains(where: { $0.id == delayed.id })
      && store.recordTagScope.snapshot.rows.contains(where: { $0.id == delayed.id }),
      "A saved tag-only note can be managed without joining the main cache")
    let work = Task { await store.deleteRecord(delayed, owner: owner) }
    for _ in 0..<300 {
      if FileManager.default.fileExists(atPath: markers.appendingPathComponent("delete-started").path) { break }
      try await Task.sleep(for: .milliseconds(10))
    }
    check(FileManager.default.fileExists(atPath: markers.appendingPathComponent("delete-started").path), "Delayed delete reached fixture")
    let other = ServiceUser(id: UUID(), email: "synthetic-other@example.test")
    try await store.activate(ServiceSession(user: other, accessToken: "synthetic-other"))
    try Data().write(to: markers.appendingPathComponent("delete-release"))
    check(!(await work.value), "Old account completion has no authority")
    check(store.recordTrashNotice == nil && store.trashRecords.isEmpty && store.recordTrashError == nil,
      "Account change clears old receipts, Trash contents and errors")
    check(!(await store.restoreRecord(receiptB.receipt, owner: owner)), "Retained old-owner Undo cannot act after account switch")
    try await store.activate(session)
    let restore = Task { await store.restoreRecord(receiptB.receipt, owner: owner) }
    for _ in 0..<300 {
      if FileManager.default.fileExists(atPath: markers.appendingPathComponent("restore-started").path) { break }
      try await Task.sleep(for: .milliseconds(10))
    }
    check(FileManager.default.fileExists(atPath: markers.appendingPathComponent("restore-started").path), "Delayed Restore reached fixture")
    try await store.activate(ServiceSession(user: other, accessToken: "synthetic-other"))
    try Data().write(to: markers.appendingPathComponent("restore-release"))
    check(!(await restore.value) && store.records.isEmpty && store.trashRecords.isEmpty,
      "Old-owner Restore completion cannot enter a new account feed or Trash")
    // Normal sync must admit a same-version restore after a tombstone.
    store.session = session
    store.state = CachedWorkspace(identity: owner, records: [first])
    store.recordTagScope.bind(owner: owner, client: store.client)
    await store.recordTagScope.select("synthetic/trash")
    store.selectedRecord = first
    store.inspectedRecord = RecordResponse(record: first)
    await store.rememberSearch(openedID: first.id, epoch: store.connectionOwnerEpoch)
    await store.synchronize()
    check(store.selectedRecord == nil && store.inspectedRecord == nil && !store.searchHistory.openedIDs.contains(first.id),
      "Q-07 a remote deletion closes the old inspector even if the same version is subsequently restored")
    check(store.records.contains(where: { $0.id == first.id && $0.version == first.version }) && store.recordFeed.rows.contains(where: { $0.id == first.id }),
      "Separate sync pages delete then restore the same version in normal feed")
    check(store.recordTagScope.snapshot.rows.contains(where: { $0.id == first.id }),
      "Same-version remote restore rejoins an open selected tag through sync")
    let audit: [String: String] = try await store.client!.request("trash-audit")
    check(audit["delete_retry_stable"] == "true" && audit["restore_retry_stable"] == "true",
      "HTTP retries retain operation keys after lost acknowledgments")
    check(audit["delete_cycle_new"] == "true" && audit["expected_cycle_exact"] == "true",
      "New deletion rotates key and restore sends unmodified expected_deleted_at")
    let _: EmptyResponse = try await store.client!.request("trash-scenario")
    let staleDelete = ServiceRecord(id: "synthetic-stale-delete", text: "SYNTHETIC restored on another device", kind: "text", capturedAt: first.capturedAt, version: 1)
    store.state?.records.append(staleDelete)
    check(!(await store.deleteRecord(staleDelete, owner: owner)), "Lost delete ack remains uncertain after another device restores")
    check(!(await store.deleteRecord(staleDelete, owner: owner)), "Retrying invalidated old key reports stale_deletion")
    let staleAudit: [String: String] = try await store.client!.request("trash-audit")
    check(staleAudit["stale_delete_attempts"] == "2" && store.recordTrashError != nil,
      "A proved stale deletion does not automatically issue a fresh Delete")
    check(await store.deleteRecord(staleDelete, owner: owner), "A later independent Delete can start a new operation after proved stale_deletion")
    let freshAudit: [String: String] = try await store.client!.request("trash-audit")
    check(freshAudit["stale_delete_new"] == "true", "Only the new independent Delete rotates the invalidated key")
    let older = ServiceRecord(id: "synthetic-new-version", text: "SYNTHETIC older version", kind: "text", capturedAt: first.capturedAt, version: 1)
    store.state?.records.append(older)
    check(!(await store.deleteRecord(older, owner: owner)), "A changed source version reports its conflict")
    check(store.records.first(where: { $0.id == older.id })?.version == 2 && store.recordTrashError != nil,
      "Conflict refresh reconciles the current saved version while preserving its error")
    let latest = store.records.first(where: { $0.id == older.id })!
    check(await store.deleteRecord(latest, owner: owner), "A later Delete of the latest source version has an independent attempt")
    func raceStore(_ action: String, files: ChatMediaStore? = nil) async throws -> WorkspaceStore {
      let result = WorkspaceStore(cache: WorkspaceDisk(cache: WorkspaceCache(root: root.appendingPathComponent(action))), chatFiles: files)
      result.serverAddress = url.absoluteString
      result.session = ServiceSession(user: user, accessToken: "synthetic-hold-" + action)
      result.config = store.config
      result.state = CachedWorkspace(identity: owner)
      return result
    }
    func waitFor(_ marker: String) async throws {
      for _ in 0..<500 {
        if FileManager.default.fileExists(atPath: markers.appendingPathComponent(marker).path) { return }
        try await Task.sleep(for: .milliseconds(10))
      }
      check(false, "Fixture reached " + marker)
    }
    // A signed-in, per-record read can revoke a cached result. A network
    // outage, a captive portal or a different note cannot authorize removal.
    func checkRecordAccess() async throws {
      func item(_ suffix: String, version: Int = 1) -> ServiceRecord {
        ServiceRecord(id: "synthetic-access-" + suffix, text: "SYNTHETIC " + suffix,
          kind: "text", capturedAt: first.capturedAt, version: version)
      }
      for suffix in ["denied", "missing", "gone", "outage", "proxy", "mismatch"] {
        let restricted = item(suffix)
        let folder = "display-" + suffix
        let reader = try await raceStore(folder)
        reader.state?.records = [restricted, second]
        reader.state?.pending.enqueue(pending)
        reader.recordDraft = "SYNTHETIC private words"
        let epoch = reader.connectionOwnerEpoch
        await reader.rememberSearch(query: "synthetic", openedID: restricted.id, epoch: epoch)
        await reader.open(restricted)
        if ["outage", "proxy", "mismatch"].contains(suffix) {
          check(reader.selectedRecord == restricted && reader.inspectedRecord == nil && reader.detailError != nil,
            "Transient or untrusted replies never replace the cached note: " + suffix)
          check(reader.records.contains(restricted) && !reader.searchDeletedRecordIDs.contains(restricted.id),
            "Transient failures preserve offline reading: " + suffix)
          continue
        }
        check(reader.selectedRecord == nil && reader.inspectedRecord == nil && !reader.detailLoading,
          "A revoked note cannot remain open: " + suffix)
        check(reader.searchDeletedRecordIDs.contains(restricted.id) && !reader.records.contains(restricted)
          && reader.records.contains(second) && !reader.searchHistory.openedIDs.contains(restricted.id),
          "Old search, history and feed results retire only the unavailable note: " + suffix)
        let disk = WorkspaceDisk(cache: WorkspaceCache(root: root.appendingPathComponent(folder)))
        let persisted = try await disk.load(identity: owner)
        check(persisted?.records == [second] && persisted?.pending.items.contains(pending) == true
          && reader.recordDraft == "SYNTHETIC private words",
          "Cold recovery retains the owner's pending originals without a denied cache entry: " + suffix)
        await reader.open(restricted)
        check(reader.selectedRecord == nil && reader.recordTrashNotice == nil,
          "A stale tap cannot reopen the snapshot or manufacture an Undo: " + suffix)
      }
      for order in ["deny", "old", "allowed"] {
        let reader = try await raceStore("access-ordered-" + order)
        let previous = item("ordered-" + order)
        reader.state?.records = [previous, second]
        let firstRead = Task { await reader.open(previous) }
        try await waitFor(previous.id + "-started")
        await reader.refreshDisplayedRecord(previous.id, epoch: reader.writingSessionID)
        try Data().write(to: markers.appendingPathComponent(previous.id + "-release"))
        await firstRead.value
        if order == "deny" {
          check(reader.selectedRecord == nil && reader.records == [second] && reader.searchDeletedRecordIDs.contains(previous.id),
            "Q-07 a later outage cannot mask the first explicit denial")
        } else {
          check(reader.selectedRecord == previous && reader.inspectedRecord?.record.version == 2 &&
            reader.detailError == nil && !reader.detailLoading && !reader.searchDeletedRecordIDs.contains(previous.id),
            "Q-07 a fresh success supersedes a late older response: " + order)
        }
      }
      let delayedReader = try await raceStore("access-race")
      let stale = item("delayed"), replacement = item("delayed", version: 2)
      delayedReader.state?.records = [stale]
      let loading = Task { await delayedReader.open(stale) }
      try await waitFor("access-started")
      delayedReader.state?.records = [replacement]
      let next = item("outage")
      await delayedReader.open(next)
      try Data().write(to: markers.appendingPathComponent("access-release"))
      await loading.value
      check(delayedReader.records.contains(replacement) && delayedReader.selectedRecord == next
        && !delayedReader.searchDeletedRecordIDs.contains(stale.id),
        "An old failure cannot revoke a newer revision or dismiss a different selection")
    }
    try await checkRecordAccess()
    let deleting = try await raceStore("delete")
    let raceDelete = ServiceRecord(id: "synthetic-race-delete", text: "SYNTHETIC race-delete", kind: "text", capturedAt: first.capturedAt, version: 1)
    deleting.state?.records = [raceDelete]
    let oldUpsert = Task { await deleting.synchronize() }
    try await waitFor("sync-delete-started")
    check(await deleting.deleteRecord(raceDelete, owner: owner), "Delete acknowledges while a previous sync upsert is held")
    let deleteNotice = deleting.recordTrashNotice!.id
    try Data().write(to: markers.appendingPathComponent("sync-delete-release"))
    await oldUpsert.value
    check(deleting.records.isEmpty && deleting.recordTrashNotice?.id == deleteNotice,
      "Pre-delete sync upsert cannot resurrect the note or clear its Undo")
    check(deleting.state?.syncCursor == "1", "Invalidated sync refetches from original cursor and commits the current tombstone")
    let restoring = try await raceStore("restore")
    let raceRestore = ServiceRecord(id: "synthetic-race-restore", text: "SYNTHETIC race-restore", kind: "text", capturedAt: first.capturedAt, version: 1)
    restoring.state?.records = [raceRestore]
    check(await restoring.deleteRecord(raceRestore, owner: owner), "Restore race starts with an acknowledged deletion")
    let restoreReceipt = restoring.recordTrashNotice!.receipt
    let oldDelete = Task { await restoring.synchronize() }
    try await waitFor("sync-restore-started")
    check(await restoring.restoreRecord(restoreReceipt, owner: owner), "Restore acknowledges while an earlier sync delete is held")
    try Data().write(to: markers.appendingPathComponent("sync-restore-release"))
    await oldDelete.value
    check(restoring.records.contains(where: { $0.id == raceRestore.id && $0.version == 1 }),
      "Pre-restore sync delete cannot hide the restored original")
    check(restoring.state?.syncCursor == "2", "Invalidated deletion page does not commit its cursor before current restore refetch")
    let replay = ServiceRecord(id: "synthetic-replay-edit", text: "SYNTHETIC replay-edit", kind: "text", capturedAt: first.capturedAt, version: 1)
    store.state?.records.append(replay)
    check(await store.deleteRecord(replay, owner: owner), "Replay-edit scenario starts in Trash")
    let replayReceipt = store.recordTrashNotice!.receipt
    check(!(await store.restoreRecord(replayReceipt, owner: owner)), "Lost restore acknowledgment stays recoverable before remote edit")
    check(await store.restoreRecord(replayReceipt, owner: owner), "Stable restore replay accepts the same record at a newer current version")
    check(store.records.first(where: { $0.id == replay.id })?.version == 2
      && store.records.first(where: { $0.id == replay.id })?.text == "SYNTHETIC edited after lost restore acknowledgment",
      "Restore replay merges the latest edited source without rewriting its version")
    let seqDelete = try await raceStore("seq-delete")
    seqDelete.session = ServiceSession(user: user, accessToken: "synthetic-seq-delete")
    let seqDeleted = ServiceRecord(id: "synthetic-seq-delete", text: "SYNTHETIC seq-delete", kind: "text", capturedAt: first.capturedAt, version: 1)
    seqDelete.state?.records = [seqDeleted]
    check(await seqDelete.deleteRecord(seqDeleted, owner: owner), "Sequenced delete acknowledges its authoritative boundary")
    check(seqDelete.state?.recordTrashSyncBarriers?[seqDeleted.id] == 10, "Delete stores per-record sync sequence barrier")
    let restarted = WorkspaceStore(cache: WorkspaceDisk(cache: WorkspaceCache(root: root.appendingPathComponent("seq-delete"))))
    restarted.serverAddress = url.absoluteString; restarted.config = store.config
    try await restarted.activate(ServiceSession(user: user, accessToken: "synthetic-seq-delete"))
    check(restarted.state?.recordTrashSyncBarriers?[seqDeleted.id] == 10, "Owner cache restores the mutation barrier across process-style reactivation")
    let historyDelete = Task { await restarted.synchronize() }
    try await waitFor("seq-delete-second-started")
    check(!restarted.records.contains(where: { $0.id == seqDeleted.id })
      && restarted.records.contains(where: { $0.id == "synthetic-seq-other" }),
      "Freshly fetched backlog cannot resurrect acknowledged delete while unrelated page changes still apply")
    try Data().write(to: markers.appendingPathComponent("seq-delete-second-release"))
    await historyDelete.value
    check(restarted.state?.syncCursor == "10" && !restarted.records.contains(where: { $0.id == seqDeleted.id }),
      "Filtered old record events still advance the shared sync cursor")
    let seqRestore = try await raceStore("seq-restore")
    seqRestore.session = ServiceSession(user: user, accessToken: "synthetic-seq-restore")
    let seqRestored = ServiceRecord(id: "synthetic-seq-restore", text: "SYNTHETIC seq-restore", kind: "text", capturedAt: first.capturedAt, version: 1)
    seqRestore.state?.records = [seqRestored]
    check(await seqRestore.deleteRecord(seqRestored, owner: owner), "Sequenced restore scenario begins in Trash")
    let seqReceipt = seqRestore.recordTrashNotice!.receipt
    check(await seqRestore.restoreRecord(seqReceipt, owner: owner), "Sequenced restore acknowledges current upsert boundary")
    check(seqRestore.state?.recordTrashSyncBarriers?[seqRestored.id] == 20, "Restore advances the persisted per-record barrier")
    let historyRestore = Task { await seqRestore.synchronize() }
    try await waitFor("seq-restore-second-started")
    check(seqRestore.records.contains(where: { $0.id == seqRestored.id }),
      "Historical deletion on a separate page cannot hide a newer acknowledged Restore")
    try Data().write(to: markers.appendingPathComponent("seq-restore-second-release"))
    await historyRestore.value
    check(seqRestore.state?.syncCursor == "20" && seqRestore.records.contains(where: { $0.id == seqRestored.id }),
      "Restore barrier admits cursor progress without regressing current original")
    let loadingTrash = try await raceStore("trash-load")
    loadingTrash.session = ServiceSession(user: user, accessToken: "synthetic-trash-load")
    try Data().write(to: markers.appendingPathComponent("hold-trash-once"))
    let firstTrashLoad = Task { await loadingTrash.loadRecordTrash() }
    try await waitFor("trash-first-held")
    await loadingTrash.synchronize()
    for _ in 0..<500 {
      if loadingTrash.hasLoadedRecordTrash && !loadingTrash.loadingRecordTrash { break }
      try await Task.sleep(for: .milliseconds(10))
    }
    try Data().write(to: markers.appendingPathComponent("trash-first-release"))
    await firstTrashLoad.value
    check(loadingTrash.hasLoadedRecordTrash && !loadingTrash.loadingRecordTrash && !loadingTrash.trashRecords.isEmpty,
      "Sync-invalidated first Trash read automatically reloads instead of remaining blank")
    let ackDelete = try await raceStore("ack-delete")
    ackDelete.session = ServiceSession(user: user, accessToken: "synthetic-ack-delete")
    let oldDeleteRecord = ServiceRecord(id: "synthetic-ack-delete", text: "SYNTHETIC ack-delete", kind: "text", capturedAt: first.capturedAt, version: 1)
    ackDelete.state?.records = [oldDeleteRecord]
    let delayedDeleteAck = Task { await ackDelete.deleteRecord(oldDeleteRecord, owner: owner) }
    try await waitFor("ack-delete-started")
    await ackDelete.synchronize()
    check(ackDelete.state?.recordTrashSyncBarriers?[oldDeleteRecord.id] == 11, "Published remote restore records its known sequence before local acknowledgment")
    try Data().write(to: markers.appendingPathComponent("ack-delete-release"))
    check(!(await delayedDeleteAck.value), "Older Delete acknowledgment is retired after newer remote Restore")
    check(ackDelete.records.contains(where: { $0.id == oldDeleteRecord.id }) && ackDelete.recordTrashNotice == nil,
      "Old Delete ack cannot hide a newer observed restore or advertise stale Undo")
    let ackRestore = try await raceStore("ack-restore")
    ackRestore.session = ServiceSession(user: user, accessToken: "synthetic-ack-restore")
    let oldRestoreRecord = ServiceRecord(id: "synthetic-ack-restore", text: "SYNTHETIC ack-restore", kind: "text", capturedAt: first.capturedAt, version: 1)
    ackRestore.state?.records = [oldRestoreRecord]
    check(await ackRestore.deleteRecord(oldRestoreRecord, owner: owner), "Delayed Restore-ack scenario begins with a sequenced delete")
    let oldRestoreReceipt = ackRestore.recordTrashNotice!.receipt
    let delayedRestoreAck = Task { await ackRestore.restoreRecord(oldRestoreReceipt, owner: owner) }
    try await waitFor("ack-restore-started")
    await ackRestore.synchronize()
    check(ackRestore.state?.recordTrashSyncBarriers?[oldRestoreRecord.id] == 21, "Published remote delete advances known sequence before old Restore acknowledgment")
    try Data().write(to: markers.appendingPathComponent("ack-restore-release"))
    check(!(await delayedRestoreAck.value), "Older Restore acknowledgment is retired after newer remote deletion")
    check(!ackRestore.records.contains(where: { $0.id == oldRestoreRecord.id }) && ackRestore.recordTrashNotice == nil,
      "Old Restore ack cannot resurrect a newly deleted record or retain obsolete Undo")
    let readbackActive = try await raceStore("readback-active")
    readbackActive.session = ServiceSession(user: user, accessToken: "synthetic-readback-active")
    let readbackActiveRecord = ServiceRecord(id: "synthetic-readback-active", text: "SYNTHETIC readback-active", kind: "text", capturedAt: first.capturedAt, version: 1)
    readbackActive.state?.records = [readbackActiveRecord]
    let activeRead = Task { await readbackActive.deleteRecord(readbackActiveRecord, owner: owner) }
    try await waitFor("readback-active-started")
    await readbackActive.synchronize()
    try Data().write(to: markers.appendingPathComponent("readback-active-release"))
    check(!(await activeRead.value), "Held active readback retains the original operation conflict")
    check(readbackActive.records.isEmpty && readbackActive.state?.recordTrashSyncBarriers?[readbackActiveRecord.id] == 12,
      "A late active canonical GET cannot resurrect a newer observed deletion")
    let readbackMissing = try await raceStore("readback-missing")
    readbackMissing.session = ServiceSession(user: user, accessToken: "synthetic-readback-missing")
    let readbackMissingRecord = ServiceRecord(id: "synthetic-readback-missing", text: "SYNTHETIC readback-missing", kind: "text", capturedAt: first.capturedAt, version: 1)
    readbackMissing.state?.records = [readbackMissingRecord]
    let missingRead = Task { await readbackMissing.deleteRecord(readbackMissingRecord, owner: owner) }
    try await waitFor("readback-missing-started")
    await readbackMissing.synchronize()
    try Data().write(to: markers.appendingPathComponent("readback-missing-release"))
    check(!(await missingRead.value), "Held missing readback retains the stale-operation error")
    check(readbackMissing.records.contains(where: { $0.id == readbackMissingRecord.id })
      && readbackMissing.state?.recordTrashSyncBarriers?[readbackMissingRecord.id] == 13,
      "A late canonical 404 cannot hide a newer observed restoration")
    do {
      let files = ChatMediaStore(root: root.appendingPathComponent("imported-audio"))
      let phone = try await raceStore("voice", files: files)
      let job = VoiceProcessing(id: "def00000-0000-4000-8000-000000000111", recordID: "synthetic-voice",
        assetID: "test-wav", expectedVersion: 1, status: "processing", attempt: 1, updatedAt: first.capturedAt)
      var recording = ServiceRecord(id: job.recordID, text: "Synthetic caption", kind: "audio",
        capturedAt: first.capturedAt, version: 1, assets: [ServiceAsset(id: job.assetID, mimeType: "audio/wav")],
        voiceProcessing: job)
      check(recording.voiceJobToRetire == job.id, "T-10 delete pins the exact active transcript")
      recording.voiceProcessing?.reviewOnly = true
      check(recording.voiceJobToRetire == nil, "T-10 never retire a review from another surface")
      recording.voiceProcessing = job
      recording.voiceProcessing?.expectedVersion = 2
      check(recording.voiceJobToRetire == nil, "T-10 never cancel an unobserved newer job")
      recording.voiceProcessing = job
      recording.updatedAt = "2026-11-11T00:01:59.999Z"
      let audio = root.appendingPathComponent("synthetic-import.wav")
      try Data("Synthetic imported recording".utf8).write(to: audio)
      var staged = try await files.stage(audio, owner: owner, mime: "audio/wav")
      var asset = staged.previewAsset
      asset.id = job.assetID
      staged.asset = asset
      recording.assets = [asset]
      phone.state?.records = [recording]
      phone.state?.savedNoteAudio = [job.recordID: SavedNoteAudioLocation(media: staged, asset: asset, owner: owner)!]
      let epoch = phone.writingSessionID
      check(await phone.savedAudioPreview(recordID: job.recordID, asset: asset, owner: owner, session: epoch) != nil,
        "S-07 imported audio has a verified copy before deletion")
      let unrelated = QueuedVoiceTranscription(id: UUID(), recordID: "synthetic-other", expectedVersion: 1, blocked: true)
      phone.state?.pendingTranscriptions = [.init(id: UUID(), recordID: job.recordID, expectedVersion: 1), unrelated]
      phone.state?.pendingVoiceFeedback = [.init(id: UUID(), recordID: job.recordID, expectedVersion: 1, jobID: job.id)]
      check(await phone.deleteRecord(recording, owner: owner), "T-10 a matching voice job can move to Trash")
      check(await phone.savedAudioPreview(recordID: job.recordID, asset: asset, owner: owner, session: epoch) == nil,
        "S-07 even an exact reference cannot reopen a recording in Trash")
      check(phone.records.isEmpty && phone.searchDeletedRecordIDs.contains(job.recordID) &&
        phone.trashRecords.first?.record.voiceProcessing == nil, "T-10 both Notes and Search hide the running job")
      let disk = WorkspaceDisk(cache: WorkspaceCache(root: root.appendingPathComponent("voice")))
      let persisted = try await disk.load(identity: owner)
      check(persisted?.pendingTranscriptions == [unrelated] && persisted?.pendingVoiceFeedback?.isEmpty == true,
        "T-10 delete retires just this record's feedback and speech work across launch")
      if let receipt = phone.recordTrashNotice?.receipt {
        check(await phone.restoreRecord(receipt, owner: owner), "T-10 Undo restores the original")
        check(await phone.savedAudioPreview(recordID: job.recordID, asset: asset, owner: owner, session: epoch) != nil,
          "S-07 Undo recovers the same verified import without an AudioDraft manifest")
        check(phone.records.first?.text == recording.text && phone.records.first?.voiceProcessing == nil &&
          phone.state?.pendingTranscriptions == [unrelated], "T-10 Undo cannot enroll a new speech request")
      } else { check(false, "T-10 a successful move to Trash offers Undo") }
      let peer = try await raceStore("voice-undo")
      peer.state?.records = [recording]
      peer.state?.pendingTranscriptions = [.init(id: UUID(), recordID: job.recordID, expectedVersion: 1, blocked: true,
        expectedUpdatedAt: recording.updatedAt), unrelated]
      peer.state?.pendingVoiceFeedback = [.init(id: UUID(), recordID: job.recordID, expectedVersion: 1, jobID: job.id)]
      peer.state?.recordFeedbackQueue = [job.recordID: .init(id: UUID(), recordID: job.recordID, version: 1,
        includeTranscript: true, expectedUpdatedAt: recording.updatedAt)]
      await peer.synchronize()
      let restoredStamp = "2026-11-11T00:02:00.001Z"
      check(peer.records.first?.updatedAt == restoredStamp && peer.records.first?.voiceProcessing == nil,
        "T-10 a delete followed by Undo on the same page restores the original without its old spinner")
      check(peer.state?.pendingTranscriptions == [unrelated] && peer.state?.pendingVoiceFeedback?.isEmpty == true,
        "T-10 coalescing visibility does not erase the retirement boundary")
      check(RecordMerge.apply(existing: peer.records, incoming: [recording]) == peer.records,
        "T-10 a delayed old read cannot reactivate the previous task")
      let saved = try await WorkspaceDisk(cache: WorkspaceCache(root: root.appendingPathComponent("voice-undo"))).load(identity: owner)
      check(saved?.pendingTranscriptions == [unrelated] && saved?.pendingVoiceFeedback?.isEmpty == true &&
        saved?.recordFeedbackQueue?[job.recordID] == nil,
        "T-10 same-page retirement persists before the cursor advances")
      let fresh = try await raceStore("voice-fresh")
      fresh.state?.records = peer.records
      guard let restored = peer.records.first, let postRestore = DeferredRecordDeletion(restored) else {
        throw WorkspaceError.invalidResponse
      }
      fresh.networkPathChanged(available: false, epoch: fresh.writingSessionID)
      fresh.state?.deferredDeletions = [postRestore]
      let choice = QueuedVoiceTranscription(id: UUID(), recordID: job.recordID, expectedVersion: 1,
        blocked: true, expectedUpdatedAt: restoredStamp)
      fresh.state?.pendingTranscriptions = [choice]
      let feedback = QueuedRecordFeedback(id: UUID(), recordID: job.recordID, version: 1, expectedUpdatedAt: restoredStamp)
      fresh.state?.recordFeedbackQueue = [job.recordID: feedback]
      await fresh.synchronize()
      check(fresh.deferredDeletions == [postRestore],
        "D-03 an old sync page never retires a deletion authorized on the already restored version")
      check(fresh.state?.pendingTranscriptions == [choice] && fresh.state?.recordFeedbackQueue?[job.recordID] == feedback,
        "T-10 keep an explicit choice already made after Undo")
      let split = try await raceStore("voice-split")
      split.state?.records = peer.records
      split.state?.pendingTranscriptions = [choice]
      split.state?.pendingVoiceFeedback = [.init(id: UUID(), recordID: job.recordID, expectedVersion: 1)]
      split.state?.recordFeedbackQueue = [job.recordID: feedback]
      await split.synchronize()
      let splitDisk = try await WorkspaceDisk(cache: WorkspaceCache(root: root.appendingPathComponent("voice-split"))).load(identity: owner)
      check(split.state?.syncCursor == "15" && split.state?.pendingTranscriptions == [choice] &&
        splitDisk?.pendingTranscriptions == [choice] && splitDisk?.recordFeedbackQueue?[job.recordID] == feedback &&
        splitDisk?.pendingVoiceFeedback?.isEmpty == true,
        "T-10 when delete and restore straddle pages preserve work explicitly saved after the restore")
      let active = try await raceStore("voice-live")
      var current = peer.records[0]
      let newer = VoiceProcessing(id: "def00000-0000-4000-8000-000000000222", recordID: job.recordID,
        assetID: job.assetID, expectedVersion: 1, status: "processing", attempt: 1,
        updatedAt: "2026-11-11T00:02:01.000Z")
      current.voiceProcessing = newer
      active.state?.records = [current]
      await active.synchronize()
      check(active.state?.syncCursor == "15" && active.records.first?.voiceProcessing?.id == newer.id,
        "T-10 an active job observed after restore stays visible through a late deletion page")
      let flight = try await raceStore("voice-flight")
      flight.state?.records = [recording]
      let delayedPage = Task { await flight.synchronize() }
      try await waitFor("flight-held")
      flight.state?.records = peer.records
      flight.state?.pendingTranscriptions = [choice]
      try Data().write(to: markers.appendingPathComponent("flight-release"))
      await delayedPage.value
      check(FileManager.default.fileExists(atPath: markers.appendingPathComponent("flight-refetched").path) &&
        flight.state?.syncCursor == "15" && flight.state?.pendingTranscriptions == [choice],
        "T-10 re-read a deletion page issued before this phone first saw the restored recording")
      let older = try await raceStore("voice-older")
      older.state?.records = [recording]
      older.state?.pendingTranscriptions = [.init(id: UUID(), recordID: job.recordID, expectedVersion: 1,
        blocked: true, expectedUpdatedAt: recording.updatedAt)]
      await older.synchronize()
      check(older.state?.syncCursor == "15" && older.state?.pendingTranscriptions?.isEmpty == true &&
        older.records.first?.updatedAt == restoredStamp && older.records.first?.voiceProcessing == nil,
        "T-10 a hint of a later restore cannot preserve a pre-delete request")
    }
    @MainActor func checkRestoration(_ action: String) async throws {
      let name = "synthetic-history-" + action
      let phone = try await raceStore(name)
      defer { phone.pause() }
      let epoch = phone.writingSessionID
      let seed = try await phone.client!.record(name).record
      phone.state?.records = [seed]
      await phone.open(seed)
      guard let detail = phone.inspectedRecord, let first = detail.versions?.first,
        let text = WordRestoration(.text, current: seed, source: first),
        let speech = WordRestoration(.transcript, current: seed, source: first) else {
        check(false, "D-05/06 both layers can be inspected from the selected version")
        return
      }
      check(text.current == "Current words" && text.previous == "Earlier words\n港口 " &&
        speech.current == "Gate 10" && speech.previous == "Gate 12", "D-05 compare only the selected layer")
      var other = first
      other.recordID = "other"
      check(WordRestoration(.text, current: seed, source: other) == nil, "D-05 reject a different note")
      other = first
      other.meta?.transcript?.originalAssetID = UUID().uuidString
      check(WordRestoration(.transcript, current: seed, source: other) == nil, "D-06 ignore a different recording")
      other = first
      other.assets?.append(ServiceAsset(id: UUID().uuidString, mimeType: "audio/mp4"))
      check(WordRestoration(.transcript, current: seed, source: other) == nil, "D-06 ambiguous recording stays read-only")
      check(await phone.restoreWords(text, owner: owner, epoch: UUID()) == .unavailable,
        "D-05 an old workspace cannot request a restoration")
      if action == "offline" {
        phone.networkPathChanged(available: false, epoch: epoch)
        check(await phone.restoreWords(text, owner: owner, epoch: epoch) == .offline, "D-05 never silently schedule a restoration")
        check(phone.records == [seed] && phone.pending.isEmpty, "D-05 offline keeps the current version")
        return
      }
      if action == "draft" {
        let slot = RecordEditDraft.Slot(owner: owner, recordID: name, field: .transcript)
        let draft = RecordEditDraft(slot: slot, base: seed, text: "Synthetic local correction", operation: UUID())
        let disk = WorkspaceCache(root: root.appendingPathComponent(name))
        try disk.writeEditorDraft(draft, in: slot)
        check(await phone.restoreWords(text, owner: owner, epoch: epoch) == .localWork, "D-08 protect the other layer's draft")
        check(try disk.editorDraft(slot)?.text == draft.text && phone.records == [seed], "D-08 retain both versions")
        return
      }
      if action == "changed" {
        check(await phone.restoreWords(text, owner: owner, epoch: epoch) == .reviewLatest,
          "D-05 a remote change needs another review")
        check(phone.inspectedRecord?.record.text == "Other device", "D-05 refresh the latest words")
        return
      }
      if action == "lost" || action == "forged" {
        check(await phone.restoreWords(speech, owner: owner, epoch: epoch) == .unconfirmed && phone.records == [seed],
          "D-06 a missing or mismatched receipt does not claim success")
        if action == "forged" { return }
      }
      check(await phone.restoreWords(speech, owner: owner, epoch: epoch) == .applied, "D-06 same request resolves to one speech revision")
      guard let third = phone.records.first, let useText = WordRestoration(.text, current: third, source: first)
        else { throw WorkspaceError.invalidResponse }
      check(third.version == 3 && speech.confirms(third) && third.editableTranscript == "Gate 12"
        && third.text == seed.text && third.assets == seed.assets, "D-06 restore speech while retaining the caption and originals")
      check(await phone.restoreWords(text, owner: owner, epoch: epoch) == .reviewLatest,
        "D-05 stale compare cannot update a newer version")
      check(await phone.restoreWords(useText, owner: owner, epoch: epoch) == .applied, "D-05 restore after reviewing the current words")
      let stored = try WorkspaceCache(root: root.appendingPathComponent(name)).load(identity: owner)
      let current = stored?.records.first
      check(current?.version == 4 && current?.text == text.previous && current?.editableTranscript == speech.previous
        && current?.assets == seed.assets && phone.inspectedRecord?.versions?.count == 4,
        "D-05 new version and full history survive readback without reprocessing")
    }
    for scenario in ["offline", "draft", "changed", "forged", "lost", "normal"] {
      try await checkRestoration(scenario)
    }
    @MainActor func checkDeferred(_ path: String) async throws {
      let name = "synthetic-deferred-" + path
      let cache = WorkspaceCache(root: root.appendingPathComponent(name))
      let phone = try await raceStore(name)
      let note = ServiceRecord(id: name, text: "Synthetic original", kind: "text", capturedAt: first.capturedAt,
        updatedAt: "2026-11-11T00:01:00Z", version: 1)
      phone.state?.records = [note]
      phone.state?.lastVerifiedTrash = true
      phone.config = nil
      phone.networkPathChanged(available: false, epoch: phone.writingSessionID)
      let marker = markers.appendingPathComponent(name + "-request")
      func didSend() -> Bool { FileManager.default.fileExists(atPath: marker.path) }
      if path == "draft" {
        let slot = RecordEditDraft.Slot(owner: owner, recordID: name, field: .body)
        let checkpoint = RecordEditDraft(slot: slot, base: note, text: "Synthetic unsaved local text", operation: UUID())
        try cache.writeEditorDraft(checkpoint, in: slot)
        check(!(await phone.deleteRecord(note, owner: owner)), "D-08 protect an unconfirmed editor checkpoint")
        check(try cache.editorDraft(slot)?.text == checkpoint.text && !didSend() && phone.deferredDeletions.isEmpty,
          "D-08 a protected draft and its original remain independent")
        return
      }
      if path == "close" {
        for field in [RecordEditDraft.Field.body, .transcript] {
          let slot = RecordEditDraft.Slot(owner: owner, recordID: name, field: field)
          let old = UUID(), editor = UUID(), epoch = phone.writingSessionID
          _ = try await phone.openEditorDraft(in: slot, editor: old, sessionID: epoch)
          _ = try await phone.openEditorDraft(in: slot, editor: editor, sessionID: epoch)
          phone.closeEditorSession(in: slot, editor: old, sessionID: epoch)
          check(!(await phone.deleteRecord(note, owner: owner)), "D-08 a prior sheet cannot retire a later editor")
          phone.closeEditorSession(in: slot, editor: editor, sessionID: epoch)
        }
      }
      check(await phone.deleteRecord(note, owner: owner), "D-03 persist a deletion request offline (\(path))")
      check(phone.records == [note] && phone.recordTrashNotice == nil && phone.trashRecords.isEmpty && !didSend(),
        "D-03 retain the note until the service confirms deletion")
      guard let intent = phone.deferredDeletions.first else { throw WorkspaceError.invalidResponse }
      check(intent.phase == .waiting && intent.matches(note), "D-03 hold the exact version")
      check(!(await phone.deleteRecord(note, owner: owner)), "D-03 repeated taps do not enqueue another request")
      phone.pause()
      let next = try await raceStore(name)
      next.state = try cache.load(identity: owner)
      next.config = try await next.client!.config()
      check(next.deferredDeletions == [intent] && next.records == [note], "D-03 reopening keeps the same request and note")
      if path == "proxy" {
        await next.reconcileDeferredDeletions()
        await next.reconcileDeferredDeletions()
        check(next.deferredDeletions == [intent] && next.records == [note] && !didSend(),
          "D-03 an intermediary's empty 404 cannot remove the original, request or access")
      } else if path == "disk" {
        let base = cache.root.appendingPathComponent(owner.storageKey + ".json")
        let backup = cache.root.appendingPathComponent("before-submit")
        try FileManager.default.moveItem(at: base, to: backup)
        try FileManager.default.createDirectory(at: base, withIntermediateDirectories: false)
        await next.reconcileDeferredDeletions()
        await next.reconcileDeferredDeletions()
        check(next.deferredDeletions == [intent] && next.records == [note] && !didSend(),
          "D-03 retry cannot dispatch an uncommitted submission marker")
        try FileManager.default.removeItem(at: base)
        try FileManager.default.moveItem(at: backup, to: base)
        check(try cache.load(identity: owner)?.deferredDeletions == [intent],
          "D-03 the persisted queue remains cancellable")
        check(await next.keepDeferredRecord(intent, owner: owner), "D-04 keep the original after a failed submission")
      } else if path == "undo" || path == "close" {
        next.networkPathChanged(available: false, epoch: next.writingSessionID)
        check(await next.keepDeferredRecord(intent, owner: owner), "D-04 undo the unsent operation")
        next.networkPathChanged(available: true, epoch: next.writingSessionID)
        await next.reconcileDeferredDeletions()
        let disk = try cache.load(identity: owner)
        check(next.records == [note] && disk?.deferredDeletions?.isEmpty == true && !didSend(),
          "D-04 reconnect cannot reissue an undone deletion")
      } else if path == "slow" {
        let checkInFlight = Task { await next.reconcileDeferredDeletions() }
        try await waitFor("preflight-started")
        check(await next.keepDeferredRecord(intent, owner: owner), "D-04 undo while verifying the remote version")
        try Data().write(to: markers.appendingPathComponent("preflight-release"))
        await checkInFlight.value
        check(next.records == [note] && !didSend() && next.deferredDeletions.isEmpty,
          "D-04 a late version read cannot reactivate the old request")
      } else if path == "changed" || path == "restored" || path == "late" || path == "edit" {
        if path == "edit" {
          let slot = RecordEditDraft.Slot(owner: owner, recordID: name, field: .body)
          let draft = RecordEditDraft(slot: slot, base: note, text: "Synthetic local edit", operation: UUID())
          try cache.writeEditorDraft(draft, in: slot)
        }
        await next.reconcileDeferredDeletions()
        await next.reconcileDeferredDeletions()
        guard let stopped = next.deferredDeletions.first else { throw WorkspaceError.invalidResponse }
        check(stopped.phase == .review && next.records.first?.id == note.id && didSend() == (path == "late"),
          "C-04 refuse a different version, restore cycle or new draft (\(path))")
        check(await next.keepDeferredRecord(stopped, owner: owner), "C-04 keep the note without another Delete")
        check(next.deferredDeletions.isEmpty && next.recordTrashNotice == nil, "C-04 review never creates a deletion receipt")
      } else {
        if path == "lost" || path == "committed" {
          await next.reconcileDeferredDeletions()
          check(next.deferredDeletions.first?.phase == .submitted && next.records == [note],
            "D-03 a missing receipt cannot return to a cancellable waiting state")
          check(!(await next.keepDeferredRecord(intent, owner: owner)), "D-03 stale Undo cannot hide a possibly sent request")
          if path == "committed" {
            let replay = Task { await next.reconcileDeferredDeletions() }
            try await waitFor("receipt-retry")
            guard let submitted = next.deferredDeletions.first else { throw WorkspaceError.invalidResponse }
            check(submitted.phase == .submitted, "D-03 committed deletion stays non-cancellable while fetching receipt")
            check(!(await next.keepDeferredRecord(submitted, owner: owner)), "D-03 cannot claim an already deleted note was kept")
            try Data().write(to: markers.appendingPathComponent("receipt-release"))
            await replay.value
          }
        }
        next.networkPathChanged(available: false, epoch: next.writingSessionID)
        next.networkPathChanged(available: true, epoch: next.writingSessionID)
        for _ in 0..<500 {
          if next.recordTrashNotice != nil && !next.recordTrashBusy.contains(name) { break }
          try await Task.sleep(for: .milliseconds(10))
        }
        check(next.records.isEmpty && next.deferredDeletions.isEmpty && next.recordTrashNotice?.receipt.recordID == name,
          "D-03 network recovery alone delivers the deletion and actual Undo receipt")
        check(try String(contentsOf: marker, encoding: .utf8) == intent.id.uuidString.lowercased(),
          "D-03 retry uses the persisted request ID")
        let saved = try cache.load(identity: owner)
        check(saved?.records.isEmpty == true && saved?.deferredDeletions?.isEmpty == true,
          "D-03 acknowledgment retires the pending request and original in one snapshot")
      }
      next.pause()
    }
    for scenario in ["draft", "close", "undo", "slow", "proxy", "disk", "changed", "restored", "edit", "late", "lost", "committed", "go"] {
      try await checkDeferred(scenario)
    }
    print("\(checks) native Trash checks, 0 failures")
  }
}
