import Foundation

@main @MainActor struct RecordPrefetchTests {
  static func main() async throws {
    var checks = 0, failures = 0
    func check(_ result: Bool, _ name: String) {
      checks += 1; if !result { failures += 1 }
      print("\(result ? "PASS" : "FAIL") \(name)")
    }
    let origin = URL(string: CommandLine.arguments[1])!
    let root = FileManager.default.temporaryDirectory.appendingPathComponent("tormie-prefetch-" + UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: root) }
    let user = ServiceUser(id: UUID(), email: "synthetic-prefetch@example.invalid")
    let identity = try WorkspaceIdentity(baseURL: origin, userID: user.id)
    let probe = try ServiceClient(baseURL: origin, token: "synthetic-session")
    func stats() async throws -> [String: Int] { try await probe.request("prefetch-stats") }
    func waitFor(_ cursor: String, greaterThan count: Int) async throws {
      let deadline = ContinuousClock.now.advanced(by: .seconds(5))
      while (try await stats()[cursor] ?? 0) <= count {
        guard ContinuousClock.now < deadline else { throw URLError(.timedOut) }
        await Task.yield()
      }
    }
    func workspace(_ name: String) async throws -> WorkspaceStore {
      let disk = WorkspaceDisk(cache: WorkspaceCache(root: root.appendingPathComponent(name)))
      let store = WorkspaceStore(cache: disk)
      store.serverAddress = origin.absoluteString
      let session = ServiceSession(user: user, accessToken: "synthetic-session")
      let cached = CachedWorkspace(identity: identity, records: (0..<60).map {
        ServiceRecord(id: "prefetch-\($0)", text: "Synthetic cached \($0)", kind: "text",
          capturedAt: Date(timeIntervalSince1970: 1_800_000_000 - Double($0) * 3600).formatted(.iso8601), version: 1)
      })
      try await disk.save(cached, revision: 0)
      try await store.activate(session)
      store.totalRecords = 120; store.nextRecordCursor = "prefetch-" + name
      return store
    }
    let success = try await workspace("success")
    await success.prefetchRecords(near: "prefetch-0", isActive: true)
    await success.prefetchRecords(near: "prefetch-59", isActive: false)
    check(try await stats()["prefetch-success"] == nil, "Early rows and the inactive page do not start paging")
    success.totalRecords = 60
    await success.prefetchRecords(near: "prefetch-59", isActive: true)
    check(try await stats()["prefetch-success"] == nil, "A complete sync-filled cache avoids redundant network pages")
    success.totalRecords = 120
    success.networkPathChanged(available: false, epoch: success.writingSessionID)
    let readingEpoch = success.connectionOwnerEpoch
    func reminder(_ version: Int, key: String? = nil, epoch: UUID? = nil) -> ServiceRecord? {
      success.cachedReminderOriginal("prefetch-0", version: version,
        accountKey: key ?? identity.storageKey, epoch: epoch ?? readingEpoch)
    }
    check(reminder(1)?.text == "Synthetic cached 0", "Read the version named by a reminder while offline")
    check(reminder(2) == nil && reminder(0) == nil, "Do not present another version or a pending draft")
    check(reminder(1, key: "different") == nil && reminder(1, epoch: UUID()) == nil,
      "Do not reuse a reminder across accounts or sign-ins")
    for _ in 0..<3 { await success.prefetchRecords(near: "prefetch-59", isActive: true) }
    check(try await stats()["prefetch-success"] == nil && success.networkPathOffline && success.hasEarlierRecords
      && success.nextRecordCursor == "prefetch-success" && success.records.count == 60 && success.recordPageError == nil,
      "The end of an offline cache leaves the next page untouched without repeated network requests")
    success.networkPathChanged(available: true, epoch: UUID())
    check(success.networkPathOffline, "An earlier session cannot resume the current reader")
    success.networkPathChanged(available: true, epoch: success.writingSessionID)
    async let first: Void = success.prefetchRecords(near: "prefetch-59", isActive: true)
    async let second: Void = success.prefetchRecords(near: "prefetch-58", isActive: true)
    _ = await (first, second)
    check(try await stats()["prefetch-success"] == 1 && success.records.count == 90,
      "Concurrent visible rows fetch one thirty-record page without losing cached originals")
    check(success.nextRecordCursor == "prefetch-done" && success.error == nil,
      "Successful prefetch advances its cursor without a full-page status")

    let returning = try await workspace("return")
    let epoch = returning.writingSessionID
    returning.networkPathChanged(available: false, epoch: epoch)
    await returning.loadMoreRecords()
    check(returning.recordPageError != nil && returning.nextRecordCursor == "prefetch-return",
      "A manual attempt during an outage keeps the current cursor")
    returning.networkPathChanged(available: true, epoch: epoch)
    check(returning.recordPageError == nil, "A new path can automatically resume an interrupted page")
    await returning.loadMoreRecords(automatically: true)
    check(try await stats()["prefetch-return"] == 2 && returning.records.count == 90,
      "The visible footer can fetch the same page after a transient manual failure")
    let delayed = try await workspace("late")
    delayed.networkPathChanged(available: false, epoch: delayed.writingSessionID)
    let oldRequest = Task { await delayed.loadMoreRecords() }
    try await waitFor("prefetch-late", greaterThan: 0)
    delayed.networkPathChanged(available: true, epoch: delayed.writingSessionID)
    let originalWake = delayed.recordPageRecovery
    await delayed.loadMoreRecords(automatically: true)
    check(delayed.loadingRecords, "Only one request holds a cursor even if the path returns first")
    let _: [String: Int] = try await probe.request("prefetch-release")
    await oldRequest.value
    check(delayed.recordPageRecovery != originalWake && !delayed.loadingRecords && delayed.recordPageError == nil,
      "A late transient miss wakes the visible footer after releasing the original request")
    await delayed.loadMoreRecords(automatically: true)
    check(try await stats()["prefetch-late"] == 2 && delayed.records.count == 90,
      "Reconnection before the failure can resume the exact page once")
    let failure = try await workspace("failure")
    await failure.prefetchRecords(near: "prefetch-59", isActive: true)
    check(failure.records.count == 60 && failure.error == nil && failure.recordPageError != nil,
      "Automatic failure preserves readable cached content and uses only an inline page error")
    for _ in 0..<3 { await failure.prefetchRecords(near: "prefetch-59", isActive: true) }
    check(try await stats()["prefetch-failure"] == 1, "A failed cursor cannot enter an automatic retry loop")
    await failure.loadMoreRecords()
    check(try await stats()["prefetch-failure"] == 2 && failure.records.count == 90 && failure.recordPageError == nil,
      "Explicit retry can recover a failed cursor and clears its inline error")

    let cancellation = try await workspace("slow")
    let cancelled = Task { await cancellation.prefetchRecords(near: "prefetch-59", isActive: true) }
    try await waitFor("prefetch-slow", greaterThan: 0)
    cancelled.cancel(); await cancelled.value
    check(cancellation.records.count == 60 && cancellation.nextRecordCursor == "prefetch-slow"
      && !cancellation.loadingRecords && cancellation.recordPageError == nil,
      "Cancelled prefetch publishes no partial page or false error")
    await cancellation.prefetchRecords(near: "prefetch-59", isActive: true)
    check(cancellation.records.count == 90, "Cancellation releases the cursor for a later reading attempt")

    let filtered = try await workspace("success")
    filtered.recordTagScope.bind(owner: identity, client: probe)
    await filtered.recordTagScope.select("#Synthetic")
    let unfilteredBefore = try await stats()["prefetch-success"] ?? 0
    await filtered.prefetchRecords(near: "prefetch-59", isActive: true)
    check(try await stats()["prefetch-success"] == unfilteredBefore,
      "An active tag scope cannot trigger unfiltered read-ahead")
    filtered.recordTagScope.clear()
    await filtered.recordTagScope.selectDay(NoteMonth(containing: .now).day(0))
    await filtered.prefetchRecords(near: "prefetch-59", isActive: true)
    check(try await stats()["prefetch-success"] == unfilteredBefore,
      "An active calendar day cannot trigger unfiltered read-ahead")
    filtered.recordTagScope.clear()
    filtered.refreshing = true
    await filtered.prefetchRecords(near: "prefetch-59", isActive: true)
    check(try await stats()["prefetch-success"] == unfilteredBefore,
      "Refreshing the first page cannot race an automatic history request")

    let superseded = try await workspace("slow")
    let previousRequests = try await stats()["prefetch-slow"] ?? 0
    let stale = Task { await superseded.prefetchRecords(near: "prefetch-59", isActive: true) }
    try await waitFor("prefetch-slow", greaterThan: previousRequests)
    superseded.nextRecordCursor = "replacement-cursor"
    await stale.value
    check(superseded.records.count == 60 && superseded.nextRecordCursor == "replacement-cursor"
      && !superseded.loadingRecords && superseded.recordPageError == nil,
      "A superseded cursor cannot merge stale history or advance the replacement cursor")

    let storage = try await workspace("storage")
    storage.nextRecordCursor = "prefetch-success"; storage.totalRecords = 90
    let blockedRoot = root.appendingPathComponent("storage")
    try FileManager.default.removeItem(at: blockedRoot)
    try Data("Synthetic file blocking the cache directory".utf8).write(to: blockedRoot)
    await storage.loadMoreRecords()
    check(storage.records.count == 90 && storage.nextRecordCursor == "prefetch-success"
      && storage.recordPageError != nil && storage.hasEarlierRecords,
      "A failed local page commit retains its cursor and visible retry even when all rows are cached")
    try FileManager.default.removeItem(at: blockedRoot)
    await storage.loadMoreRecords()
    check(storage.recordPageError == nil && storage.nextRecordCursor == "prefetch-done",
      "Explicit retry commits the same history after local storage recovers")

    let switching = try await workspace("slow")
    let before = try await stats()["prefetch-slow"] ?? 0
    let late = Task { await switching.prefetchRecords(near: "prefetch-59", isActive: true) }
    try await waitFor("prefetch-slow", greaterThan: before)
    let nextUser = ServiceUser(id: UUID(), email: "synthetic-next@example.invalid")
    try await switching.activate(ServiceSession(user: nextUser, accessToken: "synthetic-session"))
    await late.value
    check(switching.state?.identity.userID == nextUser.id && switching.records.isEmpty
      && !switching.loadingRecords && switching.recordPageError == nil,
      "Late page completion cannot cross accounts or keep the new workspace busy")
    print("\(checks) record prefetch checks, \(failures) failures")
    if failures > 0 { exit(1) }
  }
}
