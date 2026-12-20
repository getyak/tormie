import Foundation

private final class OfflineVault: SessionPersistence {
  let saved: ServiceSession
  init(_ session: ServiceSession) { saved = session }
  func read() throws -> ServiceSession? { saved }
  func save(_ session: ServiceSession) throws {}
  func clear() throws { fatalError("A damaged cache must never revoke the verified session") }
}

#if !os(iOS)
@main
#endif
@MainActor struct StorageReliabilityTests {
  private static func emit(_ message: String) {
    #if os(iOS)
    StorageEvalApp.append(message)
    #else
    print(message)
    #endif
  }

  static func check(_ result: Bool, _ name: String) {
    guard result else { fatalError(name) }
    emit("PASS " + name)
  }

  static func main() async throws {
    let fm = FileManager.default
    let root = fm.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    try fm.createDirectory(at: root, withIntermediateDirectories: true)
    defer { try? fm.removeItem(at: root) }
    let origin = URL(string: "https://" + UUID().uuidString.lowercased() + ".invalid")!
    let user = ServiceUser(id: UUID(), email: "synthetic@example.invalid")
    let session = ServiceSession(user: user, accessToken: "synthetic", verifiedEmail: user.email)
    let owner = try WorkspaceIdentity(baseURL: origin, userID: user.id)
    let peer = try WorkspaceIdentity(baseURL: origin, userID: UUID())
    let cache = WorkspaceCache(root: root)
    let disk = WorkspaceDisk(cache: cache)
    let store = WorkspaceStore(cache: disk, endpointOverride: origin.absoluteString,
      sessionVault: { _ in OfflineVault(session) })
    let url = root.appendingPathComponent(owner.storageKey + ".json")
    let journal = cache.writingURL(owner)
    let original = "  Synthetic cafe\u{301} 中文\n"
    var seed = CachedWorkspace(identity: owner)
    seed.writingDraft = .init(text: original, context: .init())
    let queued = QueuedCapture(text: original, createdAt: "2026-12-20T00:00:00Z")
    seed.pending.enqueue(queued)
    seed.syncCursor = "900"
    seed.recordTrashSyncBarriers = ["synthetic": 899]
    // A v1 file with no writingEpoch. Damage only the ordering metadata.
    let legacy = try JSONEncoder().encode(seed)
    var damaged = try JSONSerialization.jsonObject(with: legacy) as! [String: Any]
    damaged["recordTrashSyncBarriers"] = ["synthetic": "wrong-type"]
    let malformed = try JSONSerialization.data(withJSONObject: damaged)
    try malformed.write(to: url)
    await store.configure()
    check(session.canRestoreOffline && store.storageRecoveryRequired && store.error != nil
      && !store.restoringSession && store.state == nil && store.session == nil,
      "RESTORE-01 Unreadable ordering metadata surfaces a recovery state")
    do {
      try await disk.save(CachedWorkspace(identity: owner), revision: 1)
      fatalError("An empty snapshot replaced an unreadable workspace")
    } catch WorkspaceError.storage {}
    check(try Data(contentsOf: url) == malformed, "RESTORE-02 Damaged bytes remain untouched")
    try legacy.write(to: url, options: .atomic)
    try await store.activate(session)
    check(!store.storageRecoveryRequired && store.recordDraft.utf8.elementsEqual(original.utf8)
      && store.pending.first?.id == queued.id && store.state?.recordTrashSyncBarriers == ["synthetic": 899],
      "RESTORE-03 Retry restores exact original, pending ID and deletion ordering")
    store.recordDraft = "Synthetic upgrade"
    check(await store.saveWritingDraft(), "DRAFT-01 A legacy workspace upgrades on first save")
    store.recordDraft = "Synthetic replacement"
    check(await store.saveWritingDraft(), "DRAFT-02 An independent checkpoint commits")
    let stale = try Data(contentsOf: journal)
    store.recordDraft = ""
    check(await store.saveWritingDraft(), "DRAFT-03 An empty checkpoint is a durable clear")
    check(try cache.load(identity: owner)?.writingDraft == nil, "DRAFT-04 A clear masks the base draft")
    store.recordDraft = original
    store.syncing = true
    check(await store.saveRecord(), "DRAFT-05 Offline admission commits before returning")
    try stale.write(to: journal, options: .atomic) // crash before stale checkpoint unlink
    let reopened = try await WorkspaceDisk(cache: cache).load(identity: owner)
    check(reopened?.writingDraft == nil && reopened?.pending.items.count == 2
      && reopened?.pending.items.last?.text.utf8.elementsEqual(original.utf8) == true,
      "DRAFT-06 A retired checkpoint cannot revive a consumed draft")
    try cache.save(CachedWorkspace(identity: peer))
    try stale.write(to: cache.writingURL(peer))
    var mismatchBlocked = false
    do { _ = try cache.load(identity: peer) } catch WorkspaceError.storage { mismatchBlocked = true }
    check(mismatchBlocked, "OWNER-01 Checkpoint ownership is verified before opening")
    try fm.removeItem(at: journal)
    try fm.createDirectory(at: journal, withIntermediateDirectories: false)
    store.recordDraft = original + "keep"
    let saved = await store.saveWritingDraft()
    check(!saved && store.recordDraft == original + "keep", "DRAFT-07 Failed checkpoint retains visible input")
    try fm.removeItem(at: journal)
    let orphan = WorkspaceCache(root: root.appendingPathComponent("orphan"))
    try fm.createDirectory(at: orphan.root, withIntermediateDirectories: true)
    try stale.write(to: orphan.writingURL(owner))
    var orphanBlocked = false
    do { _ = try orphan.load(identity: owner) } catch WorkspaceError.storage { orphanBlocked = true }
    check(try orphanBlocked && Data(contentsOf: orphan.writingURL(owner)) == stale,
      "RESTORE-04 Orphaned draft data cannot initialize an empty workspace")
    var duplicated = seed
    let row = ServiceRecord(id: "same", text: original, kind: "text", capturedAt: queued.createdAt, version: 1)
    duplicated.records = [row, row]
    let duplicates = WorkspaceCache(root: root.appendingPathComponent("duplicates"))
    try duplicates.save(duplicated)
    var duplicateBlocked = false
    do { _ = try duplicates.load(identity: owner) } catch WorkspaceError.storage { duplicateBlocked = true }
    check(duplicateBlocked, "RESTORE-05 Duplicate identities cannot reach a unique-key merge")

    let ordered = WorkspaceDisk(cache: cache)
    var newer = seed
    newer.writingDraft = .init(text: "newer", context: .init())
    try await ordered.save(seed, revision: 1)
    try await ordered.saveWriting(newer, revision: 3)
    var older = seed
    older.syncCursor = "901"
    try await ordered.save(older, revision: 2)
    try await ordered.saveWriting(older, revision: 2)
    let merged = try cache.load(identity: owner)
    check(merged?.writingDraft?.text == "newer" && merged?.syncCursor == "901",
      "DRAFT-08 Out-of-order partial writes preserve newer text and the older full commit")
    try await ordered.erase(identity: owner)
    do {
      try await ordered.saveWriting(newer, revision: 4)
      fatalError("Late checkpoint recreated the erased workspace")
    } catch WorkspaceError.storage {}
    check(try cache.load(identity: owner) == nil, "OWNER-02 Erasure fences late autosaves")

    // A queued original must stay independent of later source edits. Exercise
    // both an app-owned video and a caller-owned input outside that directory.
    let videos = VideoDiaryStore(root: root.appendingPathComponent("Tormie-Video-Diaries"))
    let files = ChatMediaStore(root: root.appendingPathComponent("media"), originalsRoot: root)
    let source = root.appendingPathComponent("synthetic.mp4")
    let bytes = Data(repeating: 0x55, count: 131072)
    try bytes.write(to: source)
    let shot = try await videos.stage(source, owner: owner)
    let movie = try await videos.file(shot, owner: owner)
    let staged = try await files.stage(movie, owner: owner, mime: "video/mp4")
    try await videos.confirmQueued(shot.id, recordID: shot.id.uuidString, owner: owner)
    let handle = try FileHandle(forWritingTo: movie)
    try handle.write(contentsOf: Data([0]))
    try handle.close()
    check(try await files.bytes(staged, owner: owner) == bytes,
      "MEDIA-01 Editing a journal original cannot change the queued snapshot")
    try await videos.erase(owner: owner)
    check(try await files.bytes(staged, owner: owner) == bytes,
      "MEDIA-02 A queued snapshot survives source removal")
    let external = try await files.stage(source, owner: owner, mime: "video/mp4")
    try fm.removeItem(at: source)
    check(try await files.bytes(external, owner: owner) == bytes,
      "MEDIA-03 External files are copied before admission")

    for count in [0, 5092, 10000] {
      let library = WorkspaceCache(root: root.appendingPathComponent(String(count)))
      let durable = WorkspaceDisk(cache: library)
      var snapshot = CachedWorkspace(identity: owner)
      let text = String(repeating: "Synthetic note. ", count: 60)
      snapshot.records = (0..<count).map { index in
        ServiceRecord(id: "id-\(index)", text: text, kind: "text", capturedAt: "2026-12-20T00:00:00Z",
          version: 1, meta: RecordMetadata(originalHTML: "<p>" + text + "</p>"))
      }
      try await durable.save(snapshot, revision: 0)
      let writer = WorkspaceStore(cache: durable, endpointOverride: origin.absoluteString)
      writer.session = session
      writer.state = snapshot
      let base = library.root.appendingPathComponent(owner.storageKey + ".json")
      let before = try Data(contentsOf: base)
      let inode = try fm.attributesOfItem(atPath: base.path)[.systemFileNumber] as! NSNumber
      var sizes = [Int]()
      var micros = [UInt64]()
      for i in 0..<7 {
        writer.recordDraft = "s\(i)"
        let start = DispatchTime.now().uptimeNanoseconds
        guard await writer.saveWritingDraft() else { fatalError("Draft receipt missing") }
        micros.append((DispatchTime.now().uptimeNanoseconds - start) / 1000)
        sizes.append(try Data(contentsOf: library.writingURL(owner)).count)
        let after = try fm.attributesOfItem(atPath: base.path)[.systemFileNumber] as! NSNumber
        guard after == inode else { fatalError("Autosave replaced the base file") }
      }
      let restored = try library.load(identity: owner)
      check(try before == Data(contentsOf: base) && (sizes.max() ?? Int.max) <= 1024
        && restored?.records.count == count && restored?.writingDraft?.text == "s6"
        && restored?.records.last?.meta?.originalHTML == snapshot.records.last?.meta?.originalHTML,
        "SCALE-\(count) Seven autosaves leave history and original HTML untouched")
      emit("METRIC rows=\(count) baseBytes=\(before.count) maxDraftBytes=\(sizes.max()!) medianMicros=\(micros.sorted()[3])")
    }
  }
}
