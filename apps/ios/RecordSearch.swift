import Foundation

struct RecordSearchFilter: Equatable, Hashable, Sendable {
  enum Kind: String, CaseIterable, Identifiable, Sendable {
    case all = "Any type", text = "Text", photo = "Photos", audio = "Voice", video = "Video"
    var id: Self { self }
    var symbol: String {
      switch self {
      case .all: "square.stack"
      case .text: "doc.text"
      case .photo: "photo"
      case .audio: "waveform"
      case .video: "play.rectangle"
      }
    }
  }
  enum Age: String, CaseIterable, Identifiable, Sendable {
    case all = "Any time", week = "Past 7 days", month = "Past 30 days"
    var id: Self { self }
    var days: Int? {
      switch self { case .all: nil; case .week: 7; case .month: 30 }
    }
  }

  var kind: Kind = .all
  var age: Age = .all
  var tag: String?
  var isActive: Bool { kind != .all || age != .all || tag != nil }

  enum Condition: String { case tag, age, kind }

  var conditions: [Condition] {
    var result: [Condition] = []
    if tag != nil { result.append(.tag) }
    if age != .all { result.append(.age) }
    if kind != .all { result.append(.kind) }
    return result
  }

  mutating func clear(_ condition: Condition) {
    switch condition {
    case .tag: tag = nil
    case .age: age = .all
    case .kind: kind = .all
    }
  }

  static func kind(of record: ServiceRecord) -> Kind {
    if record.kind == "audio" || hasAsset(record, prefix: "audio/") { return .audio }
    if record.kind == "video" || hasAsset(record, prefix: "video/") { return .video }
    if ["image", "photo"].contains(record.kind) || hasAsset(record, prefix: "image/") { return .photo }
    if record.kind == "text", record.assets?.isEmpty != false { return .text }
    return .all
  }

  private static func hasAsset(_ record: ServiceRecord, prefix: String) -> Bool {
    record.assets?.contains { $0.mimeType?.lowercased().hasPrefix(prefix) == true } == true
  }

  func cutoff(in calendar: Calendar, now: Date = .now) -> Date? {
    guard let days = age.days else { return nil }
    return calendar.date(byAdding: .day, value: 1 - days, to: calendar.startOfDay(for: now))
  }

  func contains(_ record: ServiceRecord, cutoff: Date?, serverScoped: Bool = false) -> Bool {
    if kind != .all, kind != Self.kind(of: record), !Self.hasAsset(record, prefix: assetPrefix) { return false }
    if let cutoff {
      guard let captured = RecordTimestamp.date(record.capturedAt), captured >= cutoff else { return false }
    }
    guard let tag, !serverScoped else { return true }
    let tags = (record.tags ?? []) + RecordTags.spans(record.text).map(\.tag)
    return tags.contains { RecordTags.contains($0, in: tag) }
  }

  private var assetPrefix: String {
    switch kind { case .photo: "image/"; case .audio: "audio/"; case .video: "video/"; default: "unmatched/" }
  }
}

struct RecordSearchHit: Identifiable, Sendable {
  let record: ServiceRecord
  let title: String
  let excerpt: String?
  let context: String?
  var id: String { record.id }

  init(_ record: ServiceRecord, query: String) {
    self.record = record
    let firstLine = record.text.prefix(512).split(whereSeparator: \.isNewline)
      .first { !$0.trimmingCharacters(in: .whitespaces).isEmpty }
      .map { $0.trimmingCharacters(in: .whitespaces) } ?? ""
    let kind = RecordSearchFilter.kind(of: record)
    let fallback = record.assets?.first?.filename ?? (kind == .all ? "Attachment" : kind == .photo ? "Photo" : kind.rawValue)
    title = firstLine.isEmpty ? fallback : String(firstLine.prefix(100))
    var snippet: String?
    var matchContext: String?
    if !query.isEmpty {
      if let match = Self.match(query, in: record.text) {
        if Self.match(query, in: String(title.prefix(36))) == nil { snippet = Self.snippet(record.text, around: match) }
        if record.bodyIsDerivedTranscript { matchContext = "Transcript" }
      } else if let transcript = record.attachedTranscriptText, let match = Self.match(query, in: transcript) {
        snippet = Self.snippet(transcript, around: match)
        matchContext = "Transcript"
      } else if let tag = record.tags?.first(where: { Self.match(query, in: $0) != nil }) {
        snippet = tag
      }
    }
    excerpt = snippet
    context = matchContext
  }

  static func query(_ raw: String) -> String {
    let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
    guard trimmed.utf16.count > 500 else { return trimmed }
    var length = 0
    return String(trimmed.prefix { character in
      length += character.utf16.count
      return length <= 500
    })
  }

  static func match(_ query: String, in text: String) -> Range<String.Index>? {
    guard !query.isEmpty else { return nil }
    return text.range(of: query, options: .caseInsensitive)
  }

  static func snippet(_ text: String, around match: Range<String.Index>) -> String {
    let start = text.index(match.lowerBound, offsetBy: -25, limitedBy: text.startIndex) ?? text.startIndex
    let end = text.index(match.upperBound, offsetBy: 62, limitedBy: text.endIndex) ?? text.endIndex
    return (start == text.startIndex ? "" : "…")
      + text[start..<end].split(whereSeparator: \.isNewline).joined(separator: " ")
      + (end == text.endIndex ? "" : "…")
  }

  static func local(_ records: [ServiceRecord], query: String, filter: RecordSearchFilter,
    cutoff: Date?, excluding deleted: Set<String>) -> [ServiceRecord] {
    records.filter { record in
      guard !Task.isCancelled, !deleted.contains(record.id), filter.contains(record, cutoff: cutoff) else { return false }
      return query.isEmpty || match(query, in: record.text) != nil
        || record.attachedTranscriptText.map { match(query, in: $0) != nil } == true
        || record.tags?.contains(where: { match(query, in: $0) != nil }) == true
    }
  }
}

struct RecordSearchPages: Sendable {
  private(set) var records: [ServiceRecord] = []
  private(set) var cursor: String?
  private var seenIDs: Set<String> = []
  private var seenCursors: Set<String> = []

  mutating func append(_ page: RecordPage, filter: RecordSearchFilter, cutoff: Date?) throws {
    if let tag = filter.tag, !RecordTags.same(page.tagScope ?? "", tag) { throw WorkspaceError.invalidResponse }
    if let next = page.nextCursor, !seenCursors.insert(next).inserted { throw WorkspaceError.invalidSyncCursor }
    for record in page.records where filter.contains(record, cutoff: cutoff, serverScoped: true) {
      if seenIDs.insert(record.id).inserted { records.append(record) }
    }
    // Canonical pages use descending capture date. Older pages cannot enter this filter.
    if let cutoff, let last = page.records.last, let captured = RecordTimestamp.date(last.capturedAt), captured < cutoff {
      cursor = nil
    } else {
      cursor = page.nextCursor
    }
  }
}
