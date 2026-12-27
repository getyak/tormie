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
    check(RecordCardItem(short).previewLines == 5, "Text cards get five lines before the one-line grace")
    var mixed = short
    mixed.assets = [ServiceAsset(id: "asset", mimeType: "image/jpeg")]
    check(RecordCardItem(mixed).previewLines == 4, "A photo leaves four lines for a caption")
    mixed.assets = [ServiceAsset(id: "asset", mimeType: "audio/mp4")]
    check(RecordCardItem(mixed).previewLines == 4, "A voice card leaves room for playback")
    var silentReference = mixed.reference
    silentReference.quote = "　\n"
    check(silentReference.isRecordingWithoutWords(mixed.assets ?? [])
      && !silentReference.isRecordingWithoutWords([ServiceAsset(id: "photo", mimeType: "image/jpeg")])
      && !mixed.reference.isRecordingWithoutWords(mixed.assets ?? []),
      "G-03 explain a recording without words while retaining captions and photo references")
    mixed.meta = RecordMetadata(transcript: TranscriptProvenance(provider: "fixture", derived: true, text: "Voice"))
    check(RecordCardItem(mixed).previewLines == 2, "An original and separate transcript split the preview")
    mixed.text = ""
    check(RecordCardItem(mixed).previewLines == 4, "A standalone transcript gets the full media preview")
    var long = short
    long.id = "long"; long.text = String(repeating: "合成 reading 🌿\n", count: 300)
    long.capturedAt = "2026-10-29T23:30:00Z"
    var invalid = short
    invalid.id = "undated"; invalid.capturedAt = "not-a-date"
    let builder = RecordFeedBuilder()
    let first = await builder.merge(existing: [], incoming: [long, short, invalid], deleting: [],
      identity: owner)
    check(first.snapshot.count == 3, "The flat feed includes dated and undated originals")
    check(first.snapshot.rows.first?.record.id == short.id,
      "Newest originals lead the feed")
    check(first.snapshot.rows.map(\.id) == [short.id, long.id, invalid.id], "Prepared flat rows retain stable chronology including undated originals")
    let queued = QueuedCapture(text: "Synthetic waiting note", createdAt: "2026-10-30T00:00:00Z")
    let local = RecordCardItem(queued.localRecord)
    check(first.snapshot.rows(including: [local]).map(\.id) == [short.id, local.id, long.id, invalid.id],
      "A saved local note uses its real time and identity in the main feed")
    var acknowledged = queued.localRecord
    acknowledged.version = 1
    let confirmed = await builder.merge(existing: first.records, incoming: [acknowledged], deleting: [],
      identity: owner)
    let handoff = confirmed.snapshot.rows(including: [local])
    check(handoff.map(\.id) == [short.id, local.id, long.id, invalid.id] && handoff[1].record.version == 1,
      "When the receipt arrives the feed keeps one card with its original identity and position")
    let readingRecords = (0..<60).map { i in
      ServiceRecord(id: "reading-\(i)", text: "Synthetic reading \(i)", kind: "text",
        capturedAt: Date(timeIntervalSince1970: 1_800_000_000 - Double(i) * 3600).formatted(.iso8601), version: 1)
    }
    let readAhead = await RecordFeedBuilder().merge(existing: [], incoming: readingRecords,
      deleting: [], identity: owner).snapshot
    check(!readAhead.shouldPrefetch(near: "reading-28", total: 90),
      "Reading with more than thirty records ahead does not fetch another page")
    check(readAhead.shouldPrefetch(near: "reading-29", total: 90)
      && readAhead.shouldPrefetch(near: "reading-59", total: 90),
      "Entering the final thirty cached records prepares the next page")
    check(!readAhead.shouldPrefetch(near: "reading-59", total: 60)
      && !readAhead.shouldPrefetch(near: "missing", total: 90),
      "A complete sync-filled cache or a recycled unknown row cannot start redundant paging")
    // Keep the waiting card separate from service versions, even while two
    // overlapping pages are replacing a portion of a long, warm cache.
    let library = (0..<5_000).map { i in
      ServiceRecord(id: "library-\(i)", text: "Synthetic note \(i)", kind: "text",
        capturedAt: Date(timeIntervalSince1970: 1_800_000_000 - Double(i) * 60).formatted(.iso8601), version: 1)
    }
    let large = RecordFeedBuilder()
    let clock = ContinuousClock()
    let start = clock.now
    let cached = await large.merge(existing: library, incoming: [], deleting: [], identity: owner)
    let warmed = clock.now
    let updates = library.prefix(100).map { item in
      var copy = item; copy.version = 2; copy.text += " revised"; return copy
    }
    let pageOne = await large.merge(existing: cached.records, incoming: Array(updates.prefix(60)), deleting: [], identity: owner)
    let pageTwo = await large.merge(existing: pageOne.records,
      incoming: Array(updates.suffix(60)) + Array(library.prefix(20)), deleting: [], identity: owner)
    let merged = clock.now
    let replayed = await large.merge(existing: pageTwo.records, incoming: Array(updates.suffix(60)), deleting: [], identity: owner)
    check(cached.snapshot.count == 5_000 && replayed.snapshot.count == cached.snapshot.count
      && replayed.records == pageTwo.records && replayed.records.prefix(100).allSatisfy { $0.version == 2 },
      "Two overlapping pages, stale first versions and a repeated page leave exactly 100 updates")
    let newRows = (0..<20).map { i in
      RecordCardItem(QueuedCapture(text: "Synthetic thought \(i)",
        createdAt: Date(timeIntervalSince1970: 1_800_000_001 + Double(i)).formatted(.iso8601)).localRecord)
    }
    let visible = replayed.snapshot.rows(including: newRows + newRows)
    check(visible.count == 5_020 && Array(visible.prefix(20).map(\.id)) == newRows.reversed().map(\.id)
      && visible[20].id == library[0].id, "Twenty new notes remain immediately readable ahead of 5,000 originals")
    var moved = library.last!
    moved.capturedAt = "2035-01-01T00:00:00Z"; moved.version += 1
    let corrected = await large.merge(existing: replayed.records, incoming: [moved], deleting: [], identity: owner)
    check(corrected.records.first?.id == moved.id && corrected.snapshot.rows.first?.id == moved.id,
      "A correction to an instant invalidates the old cached date and updates canonical order")
    print("Synthetic 5000 notes: prepare \(start.duration(to: warmed)), two overlapping pages \(warmed.duration(to: merged))")
    let preview = first.snapshot.rows.first { $0.record.id == long.id }!
    check(preview.preview.hasOmittedText && preview.preview.text.count <= 400,
      "Long originals receive a 400-grapheme-safe presentation preview")
    check(preview.record.text == long.text && preview.record.reference.quote == long.text,
      "Preview shortening never changes the original or exact-version reference")
    var legacy = long
    legacy.capturedAt = "1965-01-01T00:00:00Z"
    let unordered = await builder.merge(existing: [invalid, legacy, short], incoming: [], deleting: [], identity: owner)
    check(unordered.snapshot.rows.map(\.id) == [short.id, legacy.id, invalid.id]
      && unordered.records == [invalid, legacy, short],
      "The flat projection sorts old caches and puts undated originals after every valid date")
    let unchanged = await builder.merge(existing: first.records, incoming: [short], deleting: [],
      identity: owner)
    check(unchanged.records == first.records && unchanged.snapshot == first.snapshot,
      "A repeated record version produces the same feed snapshot")
    var stale = short; stale.version = 1; stale.text = "Stale synthetic text"
    let replay = await builder.merge(existing: first.records, incoming: [stale], deleting: [],
      identity: owner)
    check(replay.records.first?.text == short.text,
      "Historical replay cannot replace a newer original")
    let deleted = await builder.merge(existing: first.records, incoming: [], deleting: [long.id],
      identity: owner)
    check(!deleted.records.contains { $0.id == long.id } && deleted.snapshot.count == 2,
      "Deleted originals leave both the retained collection and flat feed")
    let other = await builder.merge(existing: [], incoming: [short], deleting: [],
      identity: nextOwner)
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
    let firstHour = RecordTimestamp.date("2026-11-01T08:30:00Z")!
    let secondHour = RecordTimestamp.date("2026-11-01T09:30:00Z")!
    check(RecordTimestamp.cardLabel(firstHour, timeZone: losAngeles) == "2026-11-01 01:30"
      && RecordTimestamp.cardLabel(secondHour, timeZone: losAngeles) == "2026-11-01 01:30"
      && RecordTimestamp.noteLabel(firstHour, timeZone: losAngeles) == "2026-11-01 01:30 UTC−07:00"
      && RecordTimestamp.repeatedOffset(secondHour, timeZone: losAngeles) == "UTC−08:00",
      "Both occurrences of a repeated hour carry the correct offset")
    check(RecordTimestamp.repeatedOffset(firstHour.addingTimeInterval(-3600), timeZone: losAngeles) == nil
      && RecordTimestamp.repeatedOffset(secondHour.addingTimeInterval(3600), timeZone: losAngeles) == nil
      && RecordTimestamp.repeatedOffset(afterDST, timeZone: losAngeles) == nil,
      "Ordinary hours and a forward transition do not get extra labels")
    let lordHowe = TimeZone(identifier: "Australia/Lord_Howe")!
    check(RecordTimestamp.repeatedOffset(RecordTimestamp.date("2026-04-04T14:45:00Z")!, timeZone: lordHowe) == "UTC+11:00"
      && RecordTimestamp.repeatedOffset(RecordTimestamp.date("2026-04-04T15:15:00Z")!, timeZone: lordHowe) == "UTC+10:30",
      "A thirty-minute repeated interval is disambiguated without assuming whole hours")
    var earlier = short, later = short
    earlier.id = "z-early"; earlier.capturedAt = "2026-11-01T01:30:00-07:00"
    later.id = "a-late"; later.capturedAt = "2026-11-01T01:30:00-08:00"
    let repeated = await RecordFeedBuilder().merge(existing: [], incoming: [earlier, later, earlier],
      deleting: [], identity: owner).snapshot
    check(repeated.rows.map(\.id) == [later.id, earlier.id],
      "The two notes retain their identities in instant order after repeated delivery")
    let flight = QueuedCapture(text: "Synthetic flight", createdAt: "2026-10-30T00:30:00.123Z",
      kind: "audio", timezone: shanghai.identifier)
    let arrival = TimeZone(secondsFromGMT: -5 * 3600)!
    let landed = try JSONDecoder().decode(QueuedCapture.self, from: JSONEncoder().encode(flight)).localRecord
    let saved = RecordTimestamp.date(landed.capturedAt)!
    check(RecordTimestamp.cardLabel(saved, timeZone: arrival) == "2026-10-29 19:30"
      && RecordTimestamp.captureLabel(saved, original: landed.meta?.timezone, viewing: arrival) == "2026-10-30 08:30 UTC+08:00"
      && landed.capturedAt == flight.createdAt, "An offline note keeps its capture day and shows the viewer's local day")
    check(RecordTimestamp.captureLabel(saved, original: shanghai.identifier, viewing: shanghai) == nil
      && RecordTimestamp.captureLabel(saved, original: "not-a-real-zone", viewing: arrival) == nil
      && RecordTimestamp.captureLabel(saved, original: nil, viewing: arrival) == nil,
      "Do not infer unknown capture zones or repeat identical local times")
    check(RecordTimestamp.captureLabel(saved, original: "UTC", viewing: arrival) == "2026-10-30 00:30 UTC+00:00",
      "A legacy default is a saved time zone, not evidence of the device location")
    var whitespace = short
    whitespace.text = "  Leading words\nSecond line\n\n"
    let reading = RecordCardItem(whitespace)
    check(reading.displayText == "  Leading words\nSecond line", "Reading omits only trailing empty lines and keeps leading whitespace")
    check(reading.record.text == whitespace.text && reading.record.reference.quote == whitespace.text,
      "Reading whitespace cleanup never rewrites saved originals or source snapshots")
    let replySource = SourceReference(recordID: "short", version: 1, quote: "Earlier original")
    func reply(_ id: String, _ role: String = "assistant", _ conversation: String = "primary", _ status: String = "complete") -> ServiceMessage {
      ServiceMessage(id: id, conversationID: conversation, role: role, text: "Synthetic saved reply",
        sources: [replySource, replySource], createdAt: "2026-11-11T00:00:00Z", status: status)
    }
    let replyIndex = RecordReplySummary.index(messages: [reply("a"), reply("b"), reply("c", "user"),
      reply("d", "assistant", "other-agent"), reply("e", "assistant", "primary", "partial")], conversationID: "primary")
    check(replyIndex["short"]?.count == 2 && replyIndex["short"]?.latestMessageID == "b",
      "Only complete explicit-source replies in the existing conversation count, even with duplicate references")
    check(replyIndex["short"]?.hasUnread(lastReadMessageID: "a") == true
      && replyIndex["short"]?.hasUnread(lastReadMessageID: "b") == false,
      "Reading an older reply cannot clear a newer reply's dot")
    check(RecordReplySummary.index(messages: [reply("a")], conversationID: nil).isEmpty,
      "An unverified conversation cannot supply card reply identity")
    print("\(checks) record feed checks, \(failures) failures")
    if failures > 0 { exit(1) }
  }
}
