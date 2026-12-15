import Foundation

@main @MainActor struct RecordTagScopeTests {
  static func main() async throws {
    var checks = 0
    var failures = 0
    func check(_ value: Bool, _ name: String) {
      checks += 1; if !value { failures += 1 }
      print("\(value ? "PASS" : "FAIL") \(name)")
    }
    struct Fixture: Decodable { var port: Int; var owner: UUID; var peer: UUID }
    let fixture = try JSONDecoder().decode(Fixture.self, from: Data(contentsOf: URL(fileURLWithPath: CommandLine.arguments[1])))
    let origin = URL(string: "http://127.0.0.1:\(fixture.port)")!
    let owner = try WorkspaceIdentity(baseURL: origin, userID: fixture.owner)
    let peer = try WorkspaceIdentity(baseURL: origin, userID: fixture.peer)
    let client = try ServiceClient(baseURL: origin, token: "tms_synthetic-tags-owner", expectedUserID: owner.userID)
    let scope = RecordTagScope()
    scope.bind(owner: owner, client: client)
    func loadRemainingPages() async {
      // Exercise the real cursor until complete, with a finite stalled-page budget.
      for _ in 0..<4 {
        guard scope.nextCursor != nil else { return }
        await scope.loadMore()
      }
    }
    let utc = TimeZone(secondsFromGMT: 0)!
    let pacific = TimeZone(identifier: "America/Los_Angeles")!
    let march = NoteMonth(containing: RecordTimestamp.date("2026-03-15T00:00:00Z")!, timeZone: pacific)
    let fall = NoteMonth(containing: RecordTimestamp.date("2026-11-10T00:00:00Z")!, timeZone: pacific)
    check(march.day(7).duration == 23 * 3600 && fall.day(0).duration == 25 * 3600 && march.offset == 6,
      "Local day intervals follow DST and the grid starts on Monday")
    let leap = NoteMonth(containing: RecordTimestamp.date("2024-02-15T00:00:00Z")!, timeZone: utc)
    check(leap.boundaries.count == 30 && leap.day(28).end == RecordTimestamp.date("2024-03-01T00:00:00Z"),
      "Leap February includes the first instant of March as its exclusive bound")
    let month = NoteMonth(containing: RecordTimestamp.date("2026-10-30T00:00:00Z")!, timeZone: utc)
    let counts = try await client.monthCounts(boundaries: month.boundaries, owner: owner)
    check(counts.count == 31 && counts[29] == 65, "Monthly counts include saved notes beyond the loaded feed")
    do {
      _ = try await client.monthCounts(boundaries: month.boundaries, owner: peer)
      check(false, "Month request rejects a different owner")
    } catch WorkspaceError.notAuthenticated { check(true, "Month request rejects a different owner") }
    await scope.selectDay(month.day(29))
    check(scope.total == 65 && scope.snapshot.count == 30 && !scope.cachedOnly, "Day selection uses a confirmed server range")
    await loadRemainingPages()
    check(scope.snapshot.count == 65 && scope.nextCursor == nil, "Date bounds survive pagination")
    await scope.select("#Work")
    await scope.selectDay(month.day(28))
    check(scope.total == 0 && scope.snapshot.isEmpty && scope.selectedTag == "#Work", "Day excludes the next midnight and intersects the tag")
    await scope.selectDay(nil)
    check(scope.selectedTag == "#Work" && scope.total == 65, "Clearing just the day preserves the tag")
    scope.clear()
    let unrelated = ServiceRecord(id: "cached-sibling", text: "Synthetic unrelated #Workbook", kind: "text",
      capturedAt: "2026-10-30T01:00:00Z", version: 1, tags: ["#Workbook"])
    await scope.updateCache([unrelated])
    await scope.select("#Work")
    check(scope.total == 65 && scope.snapshot.count == 30 && scope.nextCursor != nil && !scope.cachedOnly,
      "Tag scope uses the server total and first page independently of accumulated cache")
    let scopedOnlyID = scope.snapshot.rows.first!.record.id
    await scope.updateCache([unrelated], deleting: [scopedOnlyID])
    check(scope.snapshot.count == 29 && !scope.snapshot.rows.contains { $0.record.id == scopedOnlyID },
      "Sync deletions remove filtered-only records even when they were never in the unfiltered cache")
    await scope.reload()
    await loadRemainingPages()
    check(scope.snapshot.count == 65 && scope.nextCursor == nil
      && !scope.snapshot.rows.contains { $0.record.id == unrelated.id },
      "Parent pagination includes descendants without sibling records or duplicate pages")
    await scope.reload(pulling: true)
    check(scope.snapshot.count == 65 && scope.nextCursor == nil && !scope.loading,
      "An unchanged tag pull keeps every loaded page")
    scope.query = "needle"
    await scope.reload(pulling: true)
    check(scope.total == 61 && scope.snapshot.count == 30, "Search intersects the active server tag scope")
    let inFlight = Task { await scope.reload(pulling: true) }
    try await Task.sleep(for: .milliseconds(30))
    check(scope.loading && scope.snapshot.count == 30 && scope.total == 61,
      "An in-flight refresh keeps the current filtered rows and count on screen")
    await inFlight.value
    await loadRemainingPages()
    check(scope.snapshot.count == 61, "Combined query pagination retains its exact scope")
    let oldQuery = Task { await scope.reload() }
    try await Task.sleep(for: .milliseconds(30))
    scope.query = "no-match"; await scope.reload(); await oldQuery.value
    check(scope.total == 0 && scope.snapshot.isEmpty,
      "A delayed old search cannot overwrite the latest query in the same tag")
    scope.query = ""
    await scope.select("#Legacy")
    check(scope.cachedOnly && scope.total == nil && scope.snapshot.isEmpty
      && scope.error?.contains("doesn’t support tag filtering") == true,
      "A legacy server's unfiltered page without a matching tag echo is rejected")
    let slow = Task { await scope.select("#Slow") }
    try await Task.sleep(for: .milliseconds(30))
    await scope.select("#Work")
    await slow.value
    check(scope.selectedTag == "#Work" && scope.total == 65 && scope.snapshot.count == 30,
      "A delayed previous-tag reply cannot overwrite the newly selected scope")
    let cancelledPage = Task { await scope.loadMore() }
    try await Task.sleep(for: .milliseconds(30))
    cancelledPage.cancel(); await cancelledPage.value
    check(!scope.loading && scope.snapshot.count == 30 && scope.nextCursor != nil,
      "Cancelling an off-screen pagination task releases loading without losing its retry cursor")
    await loadRemainingPages()
    check(scope.snapshot.count == 65, "A cancelled next page can be retried successfully")
    await scope.select("#Work")
    let oldPage = Task { await scope.loadMore() }
    try await Task.sleep(for: .milliseconds(30))
    scope.clear(); await oldPage.value
    check(scope.selectedTag == nil && scope.snapshot.isEmpty && scope.total == nil,
      "Clearing a tag rejects an in-flight next page instead of reopening the scope")
    let cancelledScope = Task { await scope.select("#Slow") }
    try await Task.sleep(for: .milliseconds(30))
    cancelledScope.cancel(); await cancelledScope.value
    check(!scope.loading && scope.selectedTag == "#Slow",
      "Cancelling a current reload releases its spinner without reviving another scope")
    let switched = Task { await scope.select("#Slow") }
    try await Task.sleep(for: .milliseconds(30))
    scope.bind(owner: peer, client: try ServiceClient(baseURL: origin, token: "tms_synthetic-tags-peer"))
    await switched.value
    check(scope.selectedTag == nil && scope.snapshot.isEmpty && scope.total == nil,
      "Account binding clears the scope and rejects the previous account's late response")
    await scope.select("#Work")
    check(scope.total == 1 && scope.snapshot.count == 1, "Another account sees only its own matching originals")
    scope.bind(owner: owner, client: nil)
    var cached = unrelated; cached.id = "cached-work"; cached.text = "Synthetic offline needle #Work/Project"; cached.tags = ["#Work/Project"]
    await scope.updateCache([unrelated, cached])
    await scope.selectDay(month.day(29))
    check(scope.cachedOnly && scope.snapshot.count == 2 && scope.total == nil, "Disconnected day shows cached matches without claiming totals")
    await scope.selectDay(month.day(28))
    check(scope.snapshot.isEmpty, "Cached dates are bounded on both sides")
    scope.clear()
    await scope.select("#Work")
    check(scope.cachedOnly && scope.total == nil && scope.snapshot.count == 1 && scope.nextCursor == nil,
      "Offline tag results explicitly cover only cached matching records and claim no server total")
    scope.query = "missing"; await scope.reload()
    check(scope.cachedOnly && scope.snapshot.isEmpty && scope.error != nil,
      "Offline search has an honest cached-only empty state")
    scope.clear()
    check(scope.selectedTag == nil && scope.query.isEmpty && scope.snapshot.isEmpty,
      "Clear returns to the existing unfiltered feed without retaining tag search")
    print("\(checks) record tag scope checks, \(failures) failures")
    if failures > 0 { exit(1) }
  }
}
