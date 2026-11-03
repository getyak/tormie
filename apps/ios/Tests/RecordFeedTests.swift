import Foundation

@main struct RecordFeedTests {
  static func main() async throws {
    var checks = 0
    var failures = 0
    func check(_ value: Bool, _ name: String) {
      checks += 1
      if !value { failures += 1 }
      print("\(value ? "PASS" : "FAIL") \(name)")
    }
    let owner = try WorkspaceIdentity(baseURL: URL(string: "https://synthetic.example")!, userID: UUID())
    let nextOwner = try WorkspaceIdentity(baseURL: URL(string: "https://synthetic.example")!, userID: UUID())
    let short = ServiceRecord(id: "short", text: "A short synthetic original.", kind: "text",
      capturedAt: "2026-10-30T00:30:00.123Z", version: 2)
    var long = short
    long.id = "long"; long.text = String(repeating: "合成 reading 🌿\n", count: 300)
    long.capturedAt = "2026-10-29T23:30:00Z"
    var invalid = short
    invalid.id = "undated"; invalid.capturedAt = "not-a-date"
    let builder = RecordFeedBuilder()
    var calendar = Calendar(identifier: .gregorian)
    calendar.timeZone = TimeZone(secondsFromGMT: 0)!
    let first = await builder.merge(existing: [], incoming: [long, short, invalid], deleting: [],
      identity: owner, calendar: calendar)
    check(first.snapshot.sections.count == 3 && first.snapshot.count == 3,
      "Absolute dates group into local days and retain an explicit undated section")
    check(first.snapshot.sections.first?.records.first?.record.id == short.id,
      "Newest originals lead the feed")
    check(first.snapshot.items.map(\.id) == ["short", "long", "undated"],
      "Flat rows retain cross-day order and explicit undated originals without nested list discovery")
    let readingRecords = (0..<60).map { i in
      ServiceRecord(id: "reading-\(i)", text: "Synthetic reading \(i)", kind: "text",
        capturedAt: Date(timeIntervalSince1970: 1_800_000_000 - Double(i) * 3600).formatted(.iso8601), version: 1)
    }
    let readAhead = await RecordFeedBuilder().merge(existing: [], incoming: readingRecords,
      deleting: [], identity: owner, calendar: calendar).snapshot
    check(!readAhead.shouldPrefetch(near: "reading-28", total: 90),
      "Reading with more than thirty records ahead does not fetch another page")
    check(readAhead.shouldPrefetch(near: "reading-29", total: 90)
      && readAhead.shouldPrefetch(near: "reading-59", total: 90),
      "Entering the final thirty cached records prepares the next page")
    check(!readAhead.shouldPrefetch(near: "reading-59", total: 60)
      && !readAhead.shouldPrefetch(near: "missing", total: 90),
      "A complete sync-filled cache or a recycled unknown row cannot start redundant paging")
    let preview = first.snapshot.sections.flatMap(\.records).first { $0.record.id == long.id }!
    check(preview.preview.hasOmittedText && preview.preview.text.count <= 400,
      "Long originals receive a 400-grapheme-safe presentation preview")
    check(preview.record.text == long.text && preview.record.reference.quote == long.text,
      "Preview shortening never changes the original or exact-version reference")
    var east = calendar; east.timeZone = TimeZone(secondsFromGMT: 8 * 3600)!
    let regrouped = await builder.merge(existing: first.records, incoming: [], deleting: [],
      identity: owner, calendar: east)
    check(regrouped.snapshot.sections.count == 2 && regrouped.snapshot.sections.first?.records.count == 2,
      "Changing time zone regroups originals without dropping or rewriting them")
    check(first.snapshot.isAppending(to: first.snapshot), "An unchanged feed can remain live during native momentum")
    let addedHistory = ServiceRecord(id: "history", text: "Synthetic earlier original", kind: "text",
      capturedAt: "2020-01-01T00:00:00Z", version: 1)
    let history = await RecordFeedBuilder().merge(existing: [long, short], incoming: [addedHistory],
      deleting: [], identity: owner, calendar: calendar)
    let historyBase = await RecordFeedBuilder().merge(existing: [], incoming: [short, long],
      deleting: [], identity: owner, calendar: calendar)
    var newest = short; newest.id = "newest"; newest.capturedAt = "2030-01-01T00:00:00Z"
    let prepended = await RecordFeedBuilder().merge(existing: historyBase.records, incoming: [newest],
      deleting: [], identity: owner, calendar: calendar)
    check(history.snapshot.isAppending(to: historyBase.snapshot)
      && !prepended.snapshot.isAppending(to: historyBase.snapshot),
      "Only unchanged-prefix history may append while a finger is scrolling")
    let stablePresentation = RecordListPresentation(feed: historyBase.snapshot)
    var queuedPresentation = stablePresentation
    queuedPresentation.pending = [QueuedCapture(text: "Synthetic offline original", createdAt: "2030-01-01T00:00:00Z")]
    check(!queuedPresentation.mayPublishDuringScroll(after: stablePresentation),
      "Pending sections wait until momentum ends instead of moving the reader")
    var errorPresentation = stablePresentation; errorPresentation.error = "Synthetic connection error"
    check(!errorPresentation.mayPublishDuringScroll(after: stablePresentation),
      "Layout-changing connection status waits until momentum ends")
    var footerPresentation = RecordListPresentation(feed: history.snapshot)
    footerPresentation.hasEarlierRecords = true; footerPresentation.loadingRecords = true
    check(footerPresentation.mayPublishDuringScroll(after: stablePresentation),
      "Prepared history and its footer can append without stopping native momentum")
    let unchanged = await builder.merge(existing: first.records, incoming: [short], deleting: [],
      identity: owner, calendar: calendar)
    check(unchanged.records == first.records && unchanged.snapshot == first.snapshot,
      "A repeated record version produces the same feed snapshot")
    var stale = short; stale.version = 1; stale.text = "Stale synthetic text"
    let replay = await builder.merge(existing: first.records, incoming: [stale], deleting: [],
      identity: owner, calendar: calendar)
    check(replay.records.first?.text == short.text,
      "Historical replay cannot replace a newer original")
    let deleted = await builder.merge(existing: first.records, incoming: [], deleting: [long.id],
      identity: owner, calendar: calendar)
    check(!deleted.records.contains { $0.id == long.id } && deleted.snapshot.count == 2,
      "Deleted originals leave both the retained collection and rendered sections")
    let other = await builder.merge(existing: [], incoming: [short], deleting: [],
      identity: nextOwner, calendar: calendar)
    check(other.snapshot.identity == nextOwner && other.snapshot.count == 1,
      "Another account receives only its own prepared records")
    check(RecordTimestamp.date("2026-10-30T08:30:00.123+08:00") == RecordTimestamp.date(short.capturedAt),
      "Fast timestamp parsing retains fractions and offset meaning")
    check(RecordTimestamp.date("invalid") == nil,
      "Invalid source timestamps stay explicitly undated")
    let utc = TimeZone(secondsFromGMT: 0)!
    let shanghai = TimeZone(identifier: "Asia/Shanghai")!
    let losAngeles = TimeZone(identifier: "America/Los_Angeles")!
    let midnight = RecordTimestamp.date("2003-01-01T00:00:00Z")!
    check(RecordTimestamp.cardLabel(midnight, timeZone: utc) == "2003-01-01 00:00",
      "Every card includes its full date and zero-based 24-hour time without seconds")
    check(RecordTimestamp.cardLabel(midnight, timeZone: losAngeles) == "2002-12-31 16:00",
      "A local date crossing the year boundary stays consistent with its time")
    check(RecordTimestamp.cardLabel(midnight, timeZone: shanghai) == "2003-01-01 08:00",
      "Changing the viewer's time zone updates both the date and the time")
    let beforeDST = RecordTimestamp.date("2026-03-08T09:59:59Z")!
    let afterDST = RecordTimestamp.date("2026-03-08T10:00:00Z")!
    check(RecordTimestamp.cardLabel(beforeDST, timeZone: losAngeles) == "2026-03-08 01:59"
      && RecordTimestamp.cardLabel(afterDST, timeZone: losAngeles) == "2026-03-08 03:00",
      "Card timestamps follow daylight-saving transitions without displaying nonexistent local times")
    check(RecordTimestamp.cardLabel(RecordCardItem(short).capturedDate!, timeZone: shanghai) == "2026-10-30 08:30"
      && short.capturedAt == "2026-10-30T00:30:00.123Z",
      "Minute-only presentation leaves the original fractional timestamp untouched")
    var whitespace = short
    whitespace.text = "  Leading words\nSecond line\n\n"
    let reading = RecordCardItem(whitespace)
    check(reading.displayText == "  Leading words\nSecond line", "Reading omits only trailing empty lines and keeps leading whitespace")
    check(reading.record.text == whitespace.text && reading.record.reference.quote == whitespace.text,
      "Reading whitespace cleanup never rewrites saved originals or source snapshots")
    print("\(checks) record feed checks, \(failures) failures")
    if failures > 0 { exit(1) }
  }
}
