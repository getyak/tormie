import Foundation

extension WorkspaceDisk {
  func blockSessionActivation(ready: AsyncStream<Void>.Continuation, release: DispatchSemaphore) {
    ready.yield(); release.wait()
  }
}

@main @MainActor struct SessionBoundaryTests {
  static func main() async throws {
    let origin = URL(string: CommandLine.arguments[1])!
    let root = FileManager.default.temporaryDirectory.appendingPathComponent("session-boundary-" + UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: root) }
    let owner = ServiceUser(id: UUID(uuidString: "12345678-1234-4234-8234-123456789012")!, email: "synthetic@example.test")
    let identity = try WorkspaceIdentity(baseURL: origin, userID: owner.id)
    var checks = 0, failures = 0
    func check(_ value: Bool, _ name: String) {
      checks += 1
      if value { print("PASS " + name) } else { failures += 1; print("FAIL " + name) }
    }
    func workspace(_ token: String) async throws -> (WorkspaceStore, WorkspaceDisk) {
      let disk = WorkspaceDisk(cache: WorkspaceCache(root: root.appendingPathComponent(token)))
      var saved = CachedWorkspace(identity: identity)
      saved.records = [ServiceRecord(id: "synthetic-owner-original", text: "Synthetic owner original", kind: "text", capturedAt: "2026-11-01T00:00:00Z", version: 1)]
      saved.pending.enqueue(QueuedCapture(text: "Synthetic unsynced owner original", createdAt: "2026-11-01T00:00:00Z"))
      try await disk.save(saved, revision: 0)
      let store = WorkspaceStore(cache: disk)
      store.serverAddress = origin.absoluteString
      try await store.activate(ServiceSession(user: owner, accessToken: token))
      return (store, disk)
    }
    for token in ["synthetic-401", "synthetic-context-required", "synthetic-context-mismatch"] {
      let (store, disk) = try await workspace(token)
      let client = store.client!
      do { _ = try await client.records() } catch {}
      check(store.session == nil && store.state == nil && store.recordFeed.isEmpty,
        "A data request ending in \(token) immediately hides the old workspace")
      let retained = try await disk.load(identity: identity)
      check(retained?.records.count == 1 && retained?.pending.items.count == 1,
        "\(token) preserves owner-bound offline originals and obligations")
    }
    for token in ["synthetic-missing-user", "synthetic-email-drift"] {
      let (store, _) = try await workspace(token)
      await store.refresh()
      check(store.session == nil && store.state == nil,
        "Session proof \(token) requires signing in again before cached originals can appear")
    }
    struct StartupGate: Decodable, Sendable {
      let roundId: String
      let entered: Bool
      let privacyEntered: Bool
      let recordsEntered: Bool
    }
    let (starting, _) = try await workspace("synthetic-notes-startup")
    let fixture = try ServiceClient(baseURL: origin)
    let gatePath = "__test__/proof-gates/synthetic-notes-startup"
    func gateAction(_ action: String, round: String? = nil) async throws -> StartupGate {
      var body = ["action": action]
      if let round { body["round_id"] = round }
      return try await fixture.request(gatePath, method: "POST", body: JSONEncoder().encode(body))
    }
    func waitForGate(_ condition: (StartupGate) -> Bool) async throws -> StartupGate {
      let deadline = ContinuousClock.now.advanced(by: .seconds(4))
      while true {
        let state: StartupGate = try await fixture.request(gatePath)
        if condition(state) || ContinuousClock.now >= deadline { return state }
        try await Task.sleep(for: .milliseconds(25))
      }
    }
    let gate = try await gateAction("reset")
    let refresh = Task { await starting.refresh() }
    let proofInFlight = try await waitForGate { $0.entered }
    check(proofInFlight.entered && !proofInFlight.recordsEntered,
      "The first page cannot start while the account proof is pending")
    _ = try await gateAction("release", round: gate.roundId)
    let overlap = try await waitForGate { $0.privacyEntered && $0.recordsEntered }
    check(overlap.privacyEntered && overlap.recordsEntered,
      "The verified first page is requested while the privacy read is blocked")
    _ = try await gateAction("release_privacy", round: gate.roundId)
    await refresh.value
    check(starting.records.map(\.id).contains("synthetic-owner-original"),
      "Overlapped first-page loading retains the existing owned records")
    for token in ["synthetic-401", "synthetic-context-required", "synthetic-context-mismatch"] {
     for image in [false, true] {
      let (store, _) = try await workspace(token)
      let client = store.client!
      let asset = ServiceAsset(id: "synthetic-image", filename: "synthetic.jpg", mimeType: "image/jpeg")
      do {
        if image { _ = try await client.previewBytes(asset: asset) }
        else { _ = try await client.bytes(asset: asset) }
      } catch {}
      check(store.session == nil && store.state == nil,
        "\(image ? "Preview" : "Original") download \(token) also hides the old workspace")
     }
    }
    let (bound, _) = try await workspace("synthetic-valid")
    struct Headers: Decodable, Sendable { var expectedUser: String? }
    let echo: Headers = try await bound.client!.request("records")
    check(echo.expectedUser == owner.id.uuidString.lowercased(), "Native requests bind the expected owner UUID")
    do {
      let signInKey = "tormie.session.requires-sign-in:" + identity.origin
      defer {
        for key in [signInKey, signInKey + ".expired"] { UserDefaults.standard.removeObject(forKey: key) }
      }
      let diskRoot = root.appendingPathComponent("renewal")
      let mediaRoot = root.appendingPathComponent("renewal-files")
      func open(_ server: URL) -> WorkspaceStore {
        let app = WorkspaceStore(cache: WorkspaceDisk(cache: WorkspaceCache(root: diskRoot)),
          chatFiles: ChatMediaStore(root: mediaRoot))
        app.serverAddress = server.absoluteString
        return app
      }
      var initial = CachedWorkspace(identity: identity)
      let before = ServiceRecord(id: UUID().uuidString.lowercased(), text: "Synthetic owner note",
        kind: "text", capturedAt: "2026-11-01T00:00:00Z", version: 1)
      initial.records = [before]
      try await WorkspaceDisk(cache: WorkspaceCache(root: diskRoot)).save(initial, revision: 0)
      let expired = open(origin)
      try await expired.activate(ServiceSession(user: owner, accessToken: "synthetic-queue-expired"))
      expired.syncing = true // Keep both changes local until the first reconnect.
      let interrupted = RecordEditDraft.Slot(owner: identity, recordID: before.id, field: .body)
      let editor = UUID(), savedOperation = UUID()
      _ = try await expired.openEditorDraft(in: interrupted, editor: editor, sessionID: expired.writingSessionID)
      let checkpoint = RecordEditDraft(slot: interrupted, base: before, text: "Synthetic earlier text", operation: UUID())
      let writing = expired.checkpointEditorDraft(checkpoint, in: interrupted,
        editor: editor, sessionID: expired.writingSessionID, immediate: true)
      check(await writing?.value == true, "E-08 the draft file is durable before committing the edit")
      let persisted = WorkspaceCache(root: diskRoot)
      let older = try persisted.editorDraft(interrupted)
      let lastKeys = RecordEditDraft(slot: interrupted, base: before, text: "Synthetic owner edit", operation: savedOperation)
      expired.checkpointEditorDraft(lastKeys, in: interrupted, editor: editor, sessionID: expired.writingSessionID)
      check(await expired.edit(record: before, text: "Synthetic owner edit", requestID: savedOperation),
        "An offline owner edit is durable before reauthentication")
      // Recreate the exact disk cut after accepting the edit, before the
      // last keystrokes replace an older checkpoint from the same editor.
      check(older?.localID != nil && older?.localID == expired.state?.acceptedEditorDrafts?[interrupted.key],
        "E-08 accepting the edit retires all snapshots of this editor, even before its debounce ends")
      let input = root.appendingPathComponent("synthetic.m4a"), audioID = UUID()
      let original = Data("Synthetic owner audio, preserved before session expiry.".utf8)
      try original.write(to: input)
      check(await expired.queueMediaCapture(input, owner: identity, mime: "audio/mp4", id: audioID,
        createdAt: before.capturedAt, timezone: "UTC", transcribe: false),
        "An offline recording is durable before reauthentication")
      expired.syncing = false
      await expired.flush()
      check(expired.session == nil && expired.state == nil && expired.recordFeed.isEmpty && expired.needsSessionRenewal,
        "A delivery 401 hides both cards and explains the pause")
      let saved = try await WorkspaceDisk(cache: WorkspaceCache(root: diskRoot)).load(identity: identity)
      let media = saved?.pending.items.first(where: { $0.id == audioID })?.localMedia
      check(saved?.pending.items.count == 2 && media != nil, "Expired delivery retains both obligations")
      if let media {
        check(try await ChatMediaStore(root: mediaRoot).bytes(media, owner: identity) == original,
          "Reauthentication preserves every original byte")
      }
      let restored = open(origin)
      if let older { try persisted.writeEditorDraft(older, in: interrupted) }
      await restored.configure()
      check(restored.needsSessionRenewal && restored.session == nil && restored.pending.isEmpty,
        "A cold launch remembers the sign-in hint without exposing a queue")
      let alternate = URL(string: origin.absoluteString.replacingOccurrences(of: "127.0.0.1", with: "localhost"))!
      restored.serverAddress = alternate.absoluteString
      check(!restored.needsSessionRenewal, "The hint cannot follow a user to another server")
      try await restored.activate(ServiceSession(user: owner, accessToken: "synthetic-queue-elsewhere"))
      await restored.flush()
      check(restored.pending.isEmpty && restored.records.isEmpty, "The same UUID on another server cannot claim originals")
      let relaunch = open(origin)
      let sameEmail = ServiceUser(id: UUID(), email: owner.email)
      try await relaunch.activate(ServiceSession(user: sameEmail, accessToken: "synthetic-queue-peer"))
      await relaunch.flush()
      check(relaunch.pending.isEmpty && relaunch.records.isEmpty, "Matching email cannot claim another UUID's originals")
      try await relaunch.activate(ServiceSession(user: owner, accessToken: "synthetic-queue-current"))
      check(relaunch.pending.count == 2, "Only the original server and UUID recover both cards")
      await relaunch.flush()
      await relaunch.flush()
      struct QueueCounts: Decodable, Sendable { let edits, uploads, creates, rejected, wrongOwner: Int }
      let fresh = open(origin)
      try await fresh.activate(ServiceSession(user: owner, accessToken: "synthetic-queue-current"))
      check(fresh.pending.isEmpty && fresh.records.contains { $0.id == before.id && $0.version == 2 }
        && fresh.records.contains { $0.id == audioID.uuidString.lowercased() && $0.assets?.count == 1 },
        "Opening new disk actors recovers both receipts without outstanding work")
      let resumed = try await fresh.openEditorDraft(in: interrupted, editor: UUID(), sessionID: fresh.writingSessionID)
      check(resumed == nil, "E-08 an accepted edit cannot return as an unsaved draft after the queue drains")
      await fresh.flush()
      let counts: QueueCounts = try await fixture.request("__test__/queue")
      check(counts.rejected > 0 && counts.wrongOwner == 0 && counts.edits == 1 && counts.uploads == 1 && counts.creates == 1,
        "The verified workspace sends exactly one edit, one original and one note, with no cross-account delivery")
      check(relaunch.pending.isEmpty && relaunch.records.contains { $0.id == before.id && $0.text == "Synthetic owner edit" && $0.version == 2 }
        && relaunch.records.contains { $0.id == audioID.uuidString.lowercased() && $0.kind == "audio" },
        "Renewal converges to the corrected text and the original audio card")
      await fresh.logout(revoke: false)
      let signedOut = open(origin)
      await signedOut.configure()
      check(!signedOut.needsSessionRenewal && signedOut.session == nil, "Voluntary sign-out does not warn of expiry")
      // Simulate interruption after server-side deletion, before sign-out.
      final class RetiredVault: SessionPersistence {
        var saved: ServiceSession?
        func read() throws -> ServiceSession? { saved }
        func save(_ session: ServiceSession) throws { saved = session }
        func clear() throws { saved = nil }
      }
      let vault = RetiredVault()
      vault.saved = ServiceSession(user: owner, accessToken: "synthetic-queue-current")
      UserDefaults.standard.removeObject(forKey: signInKey)
      let retiredDisk = WorkspaceDisk(cache: WorkspaceCache(root: diskRoot))
      let retiredFiles = ChatMediaStore(root: mediaRoot)
      let cleanup = WorkspaceCleanup(cache: retiredDisk, chat: retiredFiles, additional: { _ in })
      try await cleanup.recordDeletion(identity)
      let deleted = WorkspaceStore(cache: retiredDisk, chatFiles: retiredFiles, sessionVault: { _ in vault })
      deleted.serverAddress = origin.absoluteString
      await deleted.configure()
      check(!deleted.needsSessionRenewal && deleted.session == nil && vault.saved == nil && deleted.pending.isEmpty,
        "An interrupted deletion retires the credential without promising recovery")
    }
    do {
      let folder = root.appendingPathComponent("interrupted-editor")
      let fileRoot = root.appendingPathComponent("interrupted-editor-originals")
      let disk = WorkspaceDisk(cache: WorkspaceCache(root: folder))
      let files = ChatMediaStore(root: fileRoot)
      var snapshot = CachedWorkspace(identity: identity)
      let card = ServiceRecord(id: "Sensitive-Case-9", text: "Synthetic saved copy", kind: "text",
        capturedAt: "2026-11-01T00:00:00Z", version: 1)
      snapshot.records = [card]
      try await disk.save(snapshot, revision: 0)
      let app = WorkspaceStore(cache: disk, chatFiles: files)
      app.serverAddress = origin.absoluteString
      try await app.activate(ServiceSession(user: owner, accessToken: "synthetic-401"))
      let openSession = app.writingSessionID, editor = UUID()
      let slot = RecordEditDraft.Slot(owner: identity, recordID: card.id, field: .body)
      let empty = try await app.openEditorDraft(in: slot, editor: editor, sessionID: openSession)
      check(empty == nil, "Q-05 editing an existing note starts without an invented draft")
      let input = root.appendingPathComponent("synthetic-draft.png")
      let bytes = Data([0x89, 0x50, 0x4e, 0x47, 0x0d])
      try bytes.write(to: input)
      let media = try await app.stageEditAttachment(input, mime: "image/png", owner: identity, sessionID: openSession)
      let latest = "  合成内容\n保留最后一个字🌉  "
      let operation = UUID()
      for text in ["Synthetic not final", "合成内容", latest] {
        let next = RecordEditDraft(slot: slot, base: card, text: text, additions: [media], operation: operation)
        app.checkpointEditorDraft(next, in: slot, editor: editor, sessionID: openSession)
      }
      do { _ = try await app.client!.records() } catch {}
      check(app.session == nil && app.needsSessionRenewal, "Q-05 an in-editor 401 retires the visible session")
      let other = ServiceUser(id: UUID(), email: owner.email)
      try await app.activate(ServiceSession(user: other, accessToken: "synthetic-valid"))
      let otherSlot = RecordEditDraft.Slot(owner: try WorkspaceIdentity(baseURL: origin, userID: other.id),
        recordID: card.id, field: .body)
      let hidden = try await app.openEditorDraft(in: otherSlot, editor: UUID(), sessionID: app.writingSessionID)
      check(hidden == nil && app.pending.isEmpty && app.records.isEmpty, "Q-05 same email and note ID cannot cross accounts")
      check(app.checkpointEditorDraft(nil, in: slot, editor: editor, sessionID: openSession) == nil,
        "Q-05 a late dismiss or save cannot erase the old account's checkpoint")
      let freshDisk = WorkspaceDisk(cache: WorkspaceCache(root: folder))
      let freshFiles = ChatMediaStore(root: fileRoot)
      let returned = WorkspaceStore(cache: freshDisk, chatFiles: freshFiles)
      returned.serverAddress = origin.absoluteString
      try await returned.activate(ServiceSession(user: owner, accessToken: "synthetic-valid"))
      let newEditor = UUID(), newSession = returned.writingSessionID
      let draft = try await returned.openEditorDraft(in: slot, editor: newEditor, sessionID: newSession)
      check(draft?.text.utf8.elementsEqual(latest.utf8) == true && draft?.operation == operation &&
        draft?.sameBasis(as: card) == true && draft?.additions == [media],
        "Q-05 a cold return restores the final text and staged image without normalization")
      check(try await freshFiles.bytes(media, owner: identity) == bytes, "Q-05 logout keeps the exact draft original")
      check(returned.pending.isEmpty && returned.records.first?.text == card.text,
        "Q-05 an interrupted editor never mutates the card or authorizes delivery")
      var newer = card
      newer.version += 1
      newer.text = "Synthetic peer change"
      check(draft?.sameBasis(as: newer) == false, "E-05 a peer edit requires comparison before applying a restored draft")
      let differentLayer = RecordEditDraft.Slot(owner: identity, recordID: card.id, field: .transcript)
      let differentCase = RecordEditDraft.Slot(owner: identity, recordID: card.id.lowercased(), field: .body)
      check(try await freshDisk.editorDraft(differentLayer) == nil, "Q-05 transcript and note editors never share a draft")
      check(try await freshDisk.editorDraft(differentCase) == nil, "Q-05 opaque IDs remain distinct on case-insensitive disks")
      if let discard = returned.checkpointEditorDraft(nil, in: slot, editor: newEditor, sessionID: newSession,
        retiring: [media], immediate: true) {
        check(await discard.value, "Q-05 deliberate discard removes the owner's checkpoint")
      } else { check(false, "Q-05 current editor can discard its own draft") }
      check(try await freshDisk.editorDraft(slot) == nil, "Q-05 an explicitly discarded draft stays gone")
      check((try? await freshFiles.bytes(media, owner: identity)) == nil, "Q-05 only unreferenced draft media is retired")
      let final = RecordEditDraft(slot: slot, base: card, text: latest, operation: UUID())
      try await freshDisk.writeEditorDraft(final, in: slot)
      try await freshDisk.erase(identity: identity)
      do { try await freshDisk.writeEditorDraft(final, in: slot); check(false, "Q-05 an erased workspace cannot accept a late checkpoint") }
      catch is CancellationError {}
      let reopened = WorkspaceDisk(cache: WorkspaceCache(root: folder))
      check(try await reopened.editorDraft(slot) == nil, "Q-05 erasing a workspace also removes its unsubmitted drafts")
    }
    let (old, _) = try await workspace("synthetic-late-401")
    let oldClient = old.client!
    let pending = Task { try? await oldClient.records() }
    try await Task.sleep(for: .milliseconds(50))
    let peer = ServiceUser(id: UUID(), email: "peer@example.test")
    try await old.activate(ServiceSession(user: peer, accessToken: "synthetic-new-session"))
    _ = await pending.value
    check(old.session?.user.id == peer.id && old.state?.identity.userID == peer.id,
      "A late old-account authentication failure cannot clear a new account session")
    let (loading, loadingDisk) = try await workspace("synthetic-late-401")
    let loadingClient = loading.client!
    let ready = AsyncStream<Void>.makeStream(), release = DispatchSemaphore(value: 0)
    let blocker = Task.detached { await loadingDisk.blockSessionActivation(ready: ready.continuation, release: release) }
    var iterator = ready.stream.makeAsyncIterator(); _ = await iterator.next()
    let activating = Task { try await loading.activate(ServiceSession(user: peer, accessToken: "synthetic-loading-session")) }
    try await Task.sleep(for: .milliseconds(30))
    _ = try? await loadingClient.records()
    check(loading.session?.user.id == owner.id,
      "A late old failure cannot revoke a replacement while its cache is still loading")
    release.signal(); await blocker.value; try await activating.value
    check(loading.session?.user.id == peer.id && loading.records.isEmpty,
      "A replacement identity opens only its own cache after the old failure")
    let (changing, changingDisk) = try await workspace("synthetic-401")
    let changeReady = AsyncStream<Void>.makeStream(), changeRelease = DispatchSemaphore(value: 0)
    let changeBlocker = Task.detached { await changingDisk.blockSessionActivation(ready: changeReady.continuation, release: changeRelease) }
    var changeIterator = changeReady.stream.makeAsyncIterator(); _ = await changeIterator.next()
    let change = Task { try await changing.activate(ServiceSession(user: peer, accessToken: "synthetic-changing-session")) }
    try await Task.sleep(for: .milliseconds(30))
    let duringChange = changing.client
    if let duringChange { _ = try? await duringChange.records() }
    check(duringChange == nil && changing.session?.user.id == owner.id,
      "Cache activation cannot create a new-generation client carrying the previous account token")
    changeRelease.signal(); await changeBlocker.value; try await change.value
    check(changing.session?.user.id == peer.id,
      "The replacement remains available after requests are suppressed during activation")
    let (overlapping, overlappingDisk) = try await workspace("synthetic-valid")
    let overlapReady = AsyncStream<Void>.makeStream(), overlapRelease = DispatchSemaphore(value: 0)
    let overlapBlocker = Task.detached { await overlappingDisk.blockSessionActivation(ready: overlapReady.continuation, release: overlapRelease) }
    var overlapIterator = overlapReady.stream.makeAsyncIterator(); _ = await overlapIterator.next()
    let superseded = Task { () -> Bool in
      do { try await overlapping.activate(ServiceSession(user: peer, accessToken: "synthetic-superseded")); return false }
      catch is CancellationError { return true }
      catch { return false }
    }
    try await Task.sleep(for: .milliseconds(30))
    let latestUser = ServiceUser(id: UUID(), email: "latest@example.test")
    let latest = Task { try await overlapping.activate(ServiceSession(user: latestUser, accessToken: "synthetic-latest")) }
    try await Task.sleep(for: .milliseconds(30))
    overlapRelease.signal(); await overlapBlocker.value
    let cancelled = await superseded.value
    try await latest.value
    check(cancelled && overlapping.session?.user.id == latestUser.id,
      "A superseded cache load is cancelled before it can publish an older account")
    print("\(checks) session boundary checks, \(failures) failures")
    if failures > 0 { exit(1) }
  }
}
