import Foundation

struct RecordTextPreview: Equatable, Sendable {
  let text: String
  let hasOmittedText: Bool
  init(_ original: String) {
    let end = original.index(original.startIndex, offsetBy: 400, limitedBy: original.endIndex)
      ?? original.endIndex
    text = String(original[..<end])
    hasOmittedText = end != original.endIndex
  }
}
struct RecordCardItem: Equatable, Identifiable, Sendable {
  let record: ServiceRecord
  let capturedDate: Date?
  let displayText: String
  let preview: RecordTextPreview
  var id: String { record.id }
  init(_ record: ServiceRecord) {
    self.record = record
    capturedDate = RecordTimestamp.date(record.capturedAt)
    // Imported paragraphs can end with empty lines. Remove those only from
    // reading layout; exact text remains in record, editor and source snapshot.
    var end = record.text.endIndex
    while end > record.text.startIndex {
      let previous = record.text.index(before: end)
      guard record.text[previous].isNewline else { break }
      end = previous
    }
    displayText = String(record.text[..<end])
    preview = RecordTextPreview(displayText)
  }
}
struct RecordDaySection: Equatable, Identifiable, Sendable {
  let date: Date?
  let records: [RecordCardItem]
  var id: String { date.map { String($0.timeIntervalSinceReferenceDate) } ?? "undated" }
}
struct RecordFeedSnapshot: Equatable, Sendable {
  let identity: WorkspaceIdentity?
  let sections: [RecordDaySection]
  let items: [RecordCardItem]
  private let positions: [String: Int]
  let count: Int
  init(identity: WorkspaceIdentity?, sections: [RecordDaySection], count: Int) {
    self.identity = identity; self.sections = sections; self.count = count
    // Prepare once on RecordFeedBuilder, never flatten a whole library in body.
    items = sections.flatMap(\.records)
    positions = Dictionary(uniqueKeysWithValues: items.enumerated().map { ($0.element.id, $0.offset) })
  }
  static let empty = RecordFeedSnapshot(identity: nil, sections: [], count: 0)
  var isEmpty: Bool { count == 0 }
  func position(of recordID: String) -> Int? { positions[recordID] }
  func isAppending(to previous: Self) -> Bool {
    identity == previous.identity && count >= previous.count
      && zip(items, previous.items).allSatisfy { $0.record == $1.record }
  }
  func shouldPrefetch(near recordID: String, total: Int) -> Bool {
    guard total > count, let index = positions[recordID] else { return false }
    return count - index - 1 <= ServiceClient.recordPageSize
  }
  static func == (lhs: Self, rhs: Self) -> Bool {
    // Flat items and positions derive entirely from sections. Avoid comparing
    // the same originals twice when publishing an unchanged snapshot.
    lhs.identity == rhs.identity && lhs.count == rhs.count && lhs.sections == rhs.sections
  }
}
/// One coherent list publication, including every section/header/footer that
/// can change reading geometry independently of canonical record synchronization.
struct RecordListPresentation: Equatable, Sendable {
  var feed: RecordFeedSnapshot
  var pending: [QueuedCapture] = []
  var pendingMessageCount = 0
  var error: String?
  var notice: String?
  var hasEarlierRecords = false
  var loadingRecords = false
  var pageError: String?
  private var visibleNotice: String? {
    guard let notice, !["Up to date", "Checking for changes…", "Syncing earlier changes…"].contains(notice)
    else { return nil }
    return notice
  }
  func mayPublishDuringScroll(after previous: Self) -> Bool {
    pending == previous.pending && pendingMessageCount == previous.pendingMessageCount
      && error == previous.error && visibleNotice == previous.visibleNotice
      && feed.isAppending(to: previous.feed)
  }
}

struct PreparedRecordFeed: Sendable {
  let records: [ServiceRecord]
  let snapshot: RecordFeedSnapshot
}

/// This actor owns presentation preparation, not the canonical cache or outbox.
/// Only current retained records are memoized; original strings remain untouched.
actor RecordFeedBuilder {
  private var owner: WorkspaceIdentity?
  private var items: [String: RecordCardItem] = [:]
  private var prepared: PreparedRecordFeed?
  private var preparedCalendar: Calendar?
  func clear() { owner = nil; items = [:]; prepared = nil; preparedCalendar = nil }
  func merge(existing: [ServiceRecord], incoming: [ServiceRecord], deleting: Set<String>,
    identity: WorkspaceIdentity, calendar: Calendar) -> PreparedRecordFeed {
    if owner != identity { clear(); owner = identity }
    let retained = deleting.isEmpty ? existing : existing.filter { !deleting.contains($0.id) }
    let records = RecordMerge.apply(existing: retained, incoming: incoming)
    if let prepared, preparedCalendar == calendar, prepared.records == records { return prepared }
    var current: [String: RecordCardItem] = [:]
    current.reserveCapacity(records.count)
    var days: [Date: [RecordCardItem]] = [:]
    var undated: [RecordCardItem] = []
    for record in records {
      let item: RecordCardItem
      if let saved = items[record.id], saved.record == record { item = saved }
      else { item = RecordCardItem(record) }
      current[record.id] = item
      if let date = item.capturedDate {
        days[calendar.startOfDay(for: date), default: []].append(item)
      } else { undated.append(item) }
    }
    items = current
    var sections = days.keys.sorted(by: >).map {
      RecordDaySection(date: $0, records: days[$0] ?? [])
    }
    if !undated.isEmpty { sections.append(RecordDaySection(date: nil, records: undated)) }
    let result = PreparedRecordFeed(records: records,
      snapshot: RecordFeedSnapshot(identity: identity, sections: sections, count: records.count))
    prepared = result
    preparedCalendar = calendar
    return result
  }
}
