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
