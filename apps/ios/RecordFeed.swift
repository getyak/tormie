import Foundation

extension ServiceRecord {
  var hasOriginalAudio: Bool {
    assets?.contains(where: { $0.mimeType?.lowercased().hasPrefix("audio/") == true }) == true
  }
  var canTranscribeOriginalAudio: Bool {
    kind == "audio" && (text.isEmpty || bodyIsDerivedTranscript)
      && assets?.contains(where: { $0.mimeType?.lowercased().hasPrefix("audio/") == true }) == true
  }
}

extension QueuedCapture {
  var presentsInRecordFeed: Bool { kind != "audio" && kind != "video" }
  var localRecord: ServiceRecord {
    let originals = recordOriginals.isEmpty ? acknowledgedOriginal?.assets ?? asset.map { [$0] } : recordOriginals.map(\.previewAsset)
    let reviewed = textRevisions?.last(where: { $0.comparedRemainingAssets != nil })?.comparedRemainingAssets
    let removed = Set((textRevisions ?? []).flatMap { $0.removedImageIDs ?? [] })
    let visible = (reviewed ?? originals)?.filter { !$0.isImage || !removed.contains($0.id) }
    return ServiceRecord(id: id.uuidString.lowercased(), text: textRevisions?.last?.text ?? text, kind: kind ?? "text",
      capturedAt: createdAt, version: 0, assets: visible,
      meta: RecordMetadata(captureContext: captureContext, timezone: timezone))
  }
}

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
  let attachedTranscriptPreview: RecordTextPreview?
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
    attachedTranscriptPreview = record.attachedTranscriptText.map(RecordTextPreview.init)
  }
}
struct RecordDaySection: Equatable, Identifiable, Sendable {
  let date: Date?
  let records: [RecordCardItem]
  var id: String { date.map { String($0.timeIntervalSinceReferenceDate) } ?? "undated" }

  static func group(_ rows: [RecordCardItem], calendar: Calendar) -> [Self] {
    var days: [Date: [RecordCardItem]] = [:]
    var undated: [RecordCardItem] = []
    for row in rows {
      if let date = row.capturedDate {
        days[calendar.startOfDay(for: date), default: []].append(row)
      } else {
        undated.append(row)
      }
    }
    var sections = days.keys.sorted(by: >).map { Self(date: $0, records: days[$0] ?? []) }
    if !undated.isEmpty { sections.append(Self(date: nil, records: undated)) }
    return sections
  }
}
struct RecordFeedSnapshot: Equatable, Sendable {
  let identity: WorkspaceIdentity?
  let sections: [RecordDaySection]
  let count: Int
  // Prepared once off the UI actor; every List element has one stable row.
  let rows: [RecordCardItem]
  private let positions: [String: Int]
  init(identity: WorkspaceIdentity?, sections: [RecordDaySection], count: Int) {
    self.identity = identity; self.sections = sections; self.count = count
    rows = sections.flatMap(\.records)
    positions = Dictionary(uniqueKeysWithValues: rows.enumerated().map { ($0.element.id, $0.offset) })
  }
  func rows(including local: [RecordCardItem], replacingWithLocal ids: Set<String> = []) -> [RecordCardItem] {
    var seen = Set<String>()
    let waiting = local.filter {
      (positions[$0.id] == nil || ids.contains($0.id)) && seen.insert($0.id).inserted
    }.sorted(by: Self.newer)
    guard !waiting.isEmpty else { return rows }
    let replacements = Set(waiting.map(\.id)).intersection(ids)
    var merged: [RecordCardItem] = []
    merged.reserveCapacity(rows.count + waiting.count)
    var next = waiting.startIndex
    for item in rows where !replacements.contains(item.id) {
      while next < waiting.endIndex, Self.newer(waiting[next], item) {
        merged.append(waiting[next]); next += 1
      }
      merged.append(item)
    }
    merged.append(contentsOf: waiting[next...])
    return merged
  }
  private static func newer(_ lhs: RecordCardItem, _ rhs: RecordCardItem) -> Bool {
    let left = lhs.capturedDate ?? .distantPast, right = rhs.capturedDate ?? .distantPast
    return left == right ? lhs.id > rhs.id : left > right
  }
  func shouldPrefetch(near recordID: String, total: Int) -> Bool {
    guard total > count, let index = positions[recordID] else { return false }
    return count - index - 1 <= ServiceClient.recordPageSize
  }
  static func == (lhs: Self, rhs: Self) -> Bool {
    lhs.identity == rhs.identity && lhs.count == rhs.count && lhs.sections == rhs.sections
  }
  static let empty = RecordFeedSnapshot(identity: nil, sections: [], count: 0)
  var isEmpty: Bool { count == 0 }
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
    let rows = records.map { record in
      let item: RecordCardItem
      if let saved = items[record.id], saved.record == record { item = saved }
      else { item = RecordCardItem(record) }
      current[record.id] = item
      return item
    }
    items = current
    let sections = RecordDaySection.group(rows, calendar: calendar)
    let result = PreparedRecordFeed(records: records,
      snapshot: RecordFeedSnapshot(identity: identity, sections: sections, count: records.count))
    prepared = result
    preparedCalendar = calendar
    return result
  }
}
