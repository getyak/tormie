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
    check(month.week(containing: month.start) == -3..<4 &&
      month.gridDay(-3).start == RecordTimestamp.date("2026-09-28T00:00:00Z")! &&
      month.gridDay(31).start == month.day(30).end,
      "Preview dates cross month edges without shifting the weekday columns")
    check(march.weekCount == 6 && march.gridDay(-1).end == march.start &&
      fall.gridDay(0).duration == 25 * 3600, "Grid days share the local filter boundaries")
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
    if let saved = scope.snapshot.rows.first?.record {
      var edited = saved
      edited.text = "Synthetic #Home"; edited.tags = ["#Home"]; edited.version = 0
      let local = QueuedCapture(text: "Synthetic #Work/waiting", createdAt: saved.capturedAt).localRecord
      let rows = scope.rows(including: [edited, local], replacing: [edited.id, local.id])
      check(!rows.contains { $0.id == edited.id } && rows.filter { $0.id == local.id }.count == 1,
        "Removing an inline tag hides its old card and an unsent matching child tag appears immediately")
      check(scope.snapshot.rows.first?.record == saved && scope.total == 65,
        "Filtering pending revisions never overwrites the canonical page")
    } else { check(false, "Missing tag fixture") }
    await scope.toggleDay(month.day(29))
    scope.query = "Synthetic"
    await scope.clearTag()
    check(scope.selectedDay == month.day(29) && scope.selectedTag == nil && scope.query == "Synthetic"
      && !scope.cachedOnly, "Clearing just the tag keeps the day and scoped search")
    await scope.toggleTag("Work")
    await scope.toggleTag("#Work")
    check(scope.selectedTag == nil && scope.selectedDay == month.day(29), "Tapping the same normalized tag removes only it")
    await scope.toggleDay(month.day(29))
    check(!scope.isActive && scope.query.isEmpty && scope.snapshot.isEmpty, "Tapping the same day returns to the regular feed")
    await scope.toggleTag("#Work")
    await scope.toggleTag("#Work")
    check(!scope.isActive, "A repeated standalone tag clears the filter")
    await scope.toggleDay(month.day(29))
    let slowIntersect = Task { await scope.toggleTag("#Slow") }
    try await Task.sleep(for: .milliseconds(30))
    await scope.clearTag()
    await slowIntersect.value
    check(scope.selectedDay == month.day(29) && scope.selectedTag == nil && scope.total == 65,
      "A late tag response cannot replace the retained date after clearing just the tag")
    await scope.toggleTag("#Work")
    await scope.toggleDay(month.day(28))
    check(scope.selectedTag == "#Work" && scope.selectedDay == month.day(28) && scope.total == 0,
      "Tapping another day keeps the tag and can intentionally show an empty day")
    scope.query = "needle"
    scope.clear()
    check(!scope.isActive && scope.query.isEmpty && scope.nextCursor == nil && scope.total == nil,
      "All notes clears both filters, their search and pagination")
    await scope.selectDay(month.day(29))
    await scope.select("#Work")
    await scope.setKind(.text)
    await scope.setOldestFirst(true)
    check(scope.filterCount == 3 && scope.snapshot.count == 30 && scope.oldestFirst &&
      scope.snapshot.rows.first?.capturedDate == month.day(29).start && scope.total == nil,
      "Oldest starts at the server's first capture, with date, tag and type combined")
    await loadRemainingPages()
    let dates = scope.snapshot.rows.compactMap(\.capturedDate)
    check(dates.count == 65 && dates == dates.sorted() && scope.total == 65,
      "Oldest-first cursors append later pages in global order")
    await scope.setKind(.audio)
    check(!scope.cachedOnly && scope.snapshot.isEmpty && scope.total == 0 && scope.nextCursor == nil,
      "A sparse media filter searches beyond page one and reports only confirmed matches")
    do {
      let at = "2026-10-30T23:59:59Z"
      let media = ChatMediaDraft(owner: owner, filename: "Synthetic.wav", fileExtension: "wav", mime: "audio/wav",
        size: 4096, sha256: String(repeating: "a", count: 64), createdAt: at, timezone: "UTC", durationSeconds: 445)
      let pending = QueuedCapture(text: "#Work/walk", createdAt: at, kind: "audio", localMedia: media)
      let wrongDay = QueuedCapture(text: "#Work", createdAt: "2026-10-31T00:00:00Z", kind: "audio", localMedia: media)
      let wrongTag = QueuedCapture(text: "#Workbook", createdAt: at, kind: "audio", localMedia: media)
      let local = [wrongDay, wrongTag, pending].filter(\.hasPendingVoicePlayer).map(\.localRecord)
      let matching = scope.rows(including: local, replacing: Set(local.map(\.id)))
      check(matching.map(\.id) == [pending.recordID] && matching.first?.record.meta?.audioDurationSeconds == 445,
        "U-07 a pending player follows the active voice, local day and nested tag filters")
    }
    await scope.clearFilters()
    check(scope.oldestFirst && scope.filterCount == 0 && scope.snapshot.rows.first?.capturedDate == month.day(29).start,
      "Clearing filters preserves oldest-first browsing")
    await scope.setOldestFirst(false)
    check(!scope.isActive && scope.scopeKey.isEmpty, "Default sort restores the regular feed")
    await scope.select("#Sparse")
    await scope.setKind(.audio)
    check(scope.total == nil && scope.snapshot.isEmpty && scope.nextCursor == "3",
      "A continuation stays available after a run of nonmatching pages")
    await scope.loadMore()
    check(scope.total == 1 && scope.snapshot.rows.first?.id == "sparse-3" && scope.nextCursor == nil,
      "A later voice note is reachable without carrying unrelated rows forward")
    if var pending = scope.snapshot.rows.first?.record {
      pending.version = 0
      let rows = scope.rows(including: [pending], replacing: [pending.id])
      check(rows.count == 1 && rows.first?.record.version == 0 && scope.snapshot.rows.first?.record.version != 0,
        "U-07 the filtered local player and a racing receipt share one row without rewriting the remote page")
    }
    await scope.setOldestFirst(true)
    check(scope.cachedOnly && scope.total == nil, "An unconfirmed sort cannot claim global coverage")
    scope.clear()
    let slowFilter = Task { await scope.select("#Slow") }
    try await Task.sleep(for: .milliseconds(30))
    await scope.setKind(.video)
    await slowFilter.value
    check(scope.snapshot.isEmpty && scope.kind == .video && !scope.loading, "Late responses cannot undo a type change")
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
    var media = cached
    media.id = "mixed-note"
    media.assets = [ServiceAsset(id: "clip", mimeType: "audio/mp4"), ServiceAsset(id: "image", mimeType: "image/jpeg")]
    await scope.updateCache([unrelated, cached, media])
    await scope.select("#Work")
    await scope.setKind(.audio)
    check(scope.snapshot.rows.map(\.id) == [media.id] && scope.cachedOnly, "Mixed notes are visible under Voice offline")
    await scope.setKind(.photo)
    check(scope.snapshot.rows.map(\.id) == [media.id], "Mixed notes also appear under Photos")
    await scope.setKind(.text)
    check(scope.snapshot.rows.map(\.id) == [cached.id], "Text excludes captions with attachments")
    scope.clear()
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
