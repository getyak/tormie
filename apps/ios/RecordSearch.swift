import Foundation

struct RecordSearchFilter: Equatable, Hashable, Sendable {
  typealias Kind = NoteMediaKind
  enum Age: String, CaseIterable, Identifiable, Sendable {
    case all = "Any time", week = "Past 7 days", month = "Past 30 days"
    var id: Self { self }
    func title(_ language: InterfaceLanguage) -> String {
      switch self {
      case .all: language.text(.iosAgeAny)
      case .week: language.text(.iosAgeWeek)
      case .month: language.text(.iosAgeMonth)
      }
    }
    var days: Int? {
      switch self { case .all: nil; case .week: 7; case .month: 30 }
    }
  }

  var kind: Kind = .all
  var age: Age = .all
  var day: DateInterval?
  var oldestFirst = false
  var tag: String?
  var isActive: Bool { kind != .all || age != .all || tag != nil || day != nil }

  enum Condition: String { case tag, age, kind, day }

  var conditions: [Condition] {
    var result: [Condition] = []
    if tag != nil { result.append(.tag) }
    if day != nil { result.append(.day) }
    if age != .all { result.append(.age) }
    if kind != .all { result.append(.kind) }
    return result
  }

  mutating func clear(_ condition: Condition) {
    switch condition {
    case .tag: tag = nil
    case .age: age = .all
    case .day: day = nil
    case .kind: kind = .all
    }
  }

  static func kind(of record: ServiceRecord) -> Kind {
    for type in [Kind.audio, .video, .photo, .text] where type.matches(record) { return type }
    return .all
  }

  func cutoff(in calendar: Calendar, now: Date = .now) -> Date? {
    guard let days = age.days else { return nil }
    return calendar.date(byAdding: .day, value: 1 - days, to: calendar.startOfDay(for: now))
  }

  func contains(_ record: ServiceRecord, cutoff: Date?, serverScoped: Bool = false) -> Bool {
    guard kind.matches(record) else { return false }
    if let day {
      guard let date = RecordTimestamp.date(record.capturedAt), date >= day.start, date < day.end else { return false }
    }
    if let cutoff {
      guard let captured = RecordTimestamp.date(record.capturedAt), captured >= cutoff else { return false }
    }
    guard let tag, !serverScoped else { return true }
    let tags = (record.tags ?? []) + RecordTags.spans(record.text).map(\.tag)
    return tags.contains { RecordTags.contains($0, in: tag) }
  }

}

struct RecordSearchHit: Identifiable, Sendable {
  let record: ServiceRecord
  let title: String
  let excerpt: String?
  let context: String?
  let inBothLayers: Bool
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
    var both = false
    if !query.isEmpty {
      if let match = Self.previewMatch(query, in: record.text) {
        if Self.match(query, in: String(title.prefix(36))) == nil { snippet = Self.snippet(record.text, around: match) }
        if record.bodyIsDerivedTranscript { matchContext = "Transcript" }
        if let transcript = record.attachedTranscriptText, let other = Self.previewMatch(query, in: transcript) {
          both = true
          if snippet == nil { snippet = Self.snippet(transcript, around: other) }
        }
      } else if let transcript = record.attachedTranscriptText, let match = Self.previewMatch(query, in: transcript) {
        snippet = Self.snippet(transcript, around: match)
        matchContext = "Transcript"
      } else if let tag = record.tags?.first(where: { Self.previewMatch(query, in: $0) != nil }) {
        snippet = tag
      } else if let place = Self.placeTexts(record).first(where: { Self.previewMatch(query, in: $0) != nil }) {
        snippet = place
      }
    }
    excerpt = snippet
    inBothLayers = both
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

  static func fold(_ value: String) -> String {
    let normalized = value.precomposedStringWithCompatibilityMapping
    return (normalized.applyingTransform(StringTransform("Traditional-Simplified"), reverse: false) ?? normalized).lowercased()
  }

  static func match(_ query: String, in text: String) -> Range<String.Index>? {
    guard !query.isEmpty else { return nil }
    if let direct = text.range(of: query, options: .caseInsensitive) { return direct }
    let foldedQuery = fold(query), foldedText = fold(text)
    guard !foldedQuery.isEmpty, foldedText.count == text.count else { return nil }
    guard let range = foldedText.range(of: foldedQuery) else { return nil }
    let start = foldedText.distance(from: foldedText.startIndex, to: range.lowerBound)
    let length = foldedText.distance(from: range.lowerBound, to: range.upperBound)
    let lower = text.index(text.startIndex, offsetBy: start)
    return lower..<text.index(lower, offsetBy: length)
  }

  static func previewMatch(_ query: String, in text: String) -> Range<String.Index>? {
    if let literal = match(query, in: text) { return literal }
    let tokens = query.split(whereSeparator: \.isWhitespace).map(String.init).filter { !$0.isEmpty }
    guard tokens.count > 1 else { return nil }
    var earliest: Range<String.Index>?
    for token in tokens {
      guard let range = match(token, in: text) else { continue }
      if earliest == nil || range.lowerBound < earliest!.lowerBound { earliest = range }
    }
    return earliest
  }

  static func placeTexts(_ record: ServiceRecord) -> [String] {
    guard let context = record.meta?.captureContext else { return [] }
    var values: [String] = []
    if let text = context.placeText, !text.isEmpty { values.append(text) }
    if let place = context.place {
      values.append(place.city)
      if let district = place.district, !district.isEmpty { values.append(district) }
    }
    if let selected = context.selectedPlace {
      values.append(selected.label)
      values.append(selected.detail)
      if let category = selected.category, !category.isEmpty { values.append(category) }
      values.append(contentsOf: selected.aliases ?? [])
    }
    var seen = Set<String>()
    return values.filter { !$0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && seen.insert($0).inserted }
  }

  static let mediaWords: [(String, NoteMediaKind)] = [
    ("语音", .audio), ("录音", .audio), ("音频", .audio), ("声音", .audio), ("audio", .audio), ("voice", .audio), ("recording", .audio), ("recordings", .audio),
    ("图片", .photo), ("照片", .photo), ("图像", .photo), ("相片", .photo), ("image", .photo), ("images", .photo), ("photo", .photo), ("photos", .photo), ("picture", .photo), ("pictures", .photo), ("截图", .photo), ("截屏", .photo), ("屏幕截图", .photo), ("screenshot", .photo), ("screenshots", .photo),
    ("视频", .video), ("录像", .video), ("录屏", .video), ("video", .video), ("videos", .video),
  ]
  static let mediaFillers: [String] = ["我的", "所有", "全部", "一些", "这些", "那些", "一个", "一张", "一条", "一份", "带有", "包含", "含有", "附带", "拍摄", "录制", "带", "拍", "录", "附"]

  static func mediaClue(_ query: String) -> (kind: NoteMediaKind, terms: [String])? {
    let tokens = fold(query).split(whereSeparator: { $0.isWhitespace || $0.isPunctuation }).map(String.init).filter { !$0.isEmpty }
    var kinds = Set<NoteMediaKind>()
    var remaining: [String] = []
    for token in tokens {
      if let match = mediaWords.first(where: { $0.0 == token }) { kinds.insert(match.1); continue }
      var text = token
      var kind: NoteMediaKind?
      for (word, candidate) in mediaWords.sorted(by: { $0.0.count > $1.0.count }) where word.unicodeScalars.allSatisfy({ $0.value > 127 }) {
        guard text.contains(word) else { continue }
        text = text.replacingOccurrences(of: word, with: "")
        kind = candidate
      }
      if let kind { kinds.insert(kind) }
      if !text.isEmpty { remaining.append(text) }
    }
    guard kinds.count == 1, let kind = kinds.first else { return nil }
    let terms = remaining.compactMap { token -> String? in
      var value = token
      var changed = true
      while changed {
        changed = false
        for filler in mediaFillers.sorted(by: { $0.count > $1.count }) where value.hasPrefix(filler) && value.count > filler.count {
          value.removeFirst(filler.count)
          changed = true
          break
        }
      }
      return value.isEmpty || mediaFillers.contains(value) ? nil : value
    }
    return (kind, terms)
  }

  static func matches(_ query: String, in record: ServiceRecord) -> Bool {
    let trimmed = query.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty else { return true }
    let filenames = (record.assets ?? []).compactMap(\.filename).joined(separator: " ")
    let places = placeTexts(record).joined(separator: " ")
    let fields = [record.text, record.attachedTranscriptText ?? "", record.tags?.joined(separator: " ") ?? "", filenames, places]
    let foldedFields = fields.map(fold)
    let foldedQuery = fold(trimmed)
    if foldedFields.contains(where: { $0.contains(foldedQuery) }) { return true }
    let tokens = trimmed.split(whereSeparator: \.isWhitespace).map { fold(String($0)) }.filter { !$0.isEmpty }
    if tokens.count > 1 && tokens.allSatisfy({ token in foldedFields.contains { $0.contains(token) } }) { return true }
    guard let clue = mediaClue(trimmed), clue.kind.matches(record) else { return false }
    return clue.terms.allSatisfy { token in foldedFields.contains { $0.contains(token) } }
  }

  static func snippet(_ text: String, around match: Range<String.Index>) -> String {
    let start = text.index(match.lowerBound, offsetBy: -25, limitedBy: text.startIndex) ?? text.startIndex
    let end = text.index(match.upperBound, offsetBy: 62, limitedBy: text.endIndex) ?? text.endIndex
    return (start == text.startIndex ? "" : "…")
      + text[start..<end].split(whereSeparator: \.isNewline).joined(separator: " ")
      + (end == text.endIndex ? "" : "…")
  }

  static let localTimeClues: [(String, String)] = [
    ("大前天", "day-3"), ("大前日", "day-3"), ("前天", "day-2"), ("前日", "day-2"),
    ("昨天", "yesterday"), ("昨日", "yesterday"), ("昨晚", "yesterday"),
    ("今天", "today"), ("今日", "today"), ("今晚", "today"), ("今早", "today"),
    ("最近7天", "last7"), ("最近七天", "last7"), ("近7天", "last7"), ("近七天", "last7"), ("过去7天", "last7"), ("过去七天", "last7"),
    ("最近30天", "last30"), ("最近三十天", "last30"), ("近30天", "last30"), ("过去30天", "last30"),
    ("上周", "lastWeek"), ("上週", "lastWeek"), ("本周", "thisWeek"), ("本週", "thisWeek"), ("这周", "thisWeek"), ("這周", "thisWeek"),
    ("上个月", "lastMonth"), ("上個月", "lastMonth"), ("上月", "lastMonth"), ("这个月", "thisMonth"), ("這個月", "thisMonth"), ("本月", "thisMonth"),
    ("今年", "thisYear"), ("去年", "lastYear"),
    ("last 7 days", "last7"), ("last seven days", "last7"), ("last 30 days", "last30"), ("last thirty days", "last30"),
    ("last week", "lastWeek"), ("this week", "thisWeek"), ("last month", "lastMonth"), ("this month", "thisMonth"),
    ("last night", "yesterday"), ("yesterday", "yesterday"), ("today", "today"),
    ("this morning", "today"), ("this afternoon", "today"), ("this evening", "today"),
  ]

  static func explicitTimeClue(_ folded: String, calendar: Calendar) -> (query: String, start: Date, end: Date, explicit: Bool)? {
    let patterns: [(String, String)] = [
      ("(?<!\\d)(\\d{4})[-/](\\d{1,2})[-/](\\d{1,2})(?!\\d)", "day"),
      ("(\\d{4})年(\\d{1,2})月(\\d{1,2})[日号號]?", "day"),
      ("(\\d{4})年(\\d{1,2})月", "month"),
    ]
    var found: [(range: Range<String.Index>, start: Date, end: Date)] = []
    for (pattern, kind) in patterns {
      guard let regex = try? NSRegularExpression(pattern: pattern) else { continue }
      let ns = folded as NSString
      for match in regex.matches(in: folded, range: NSRange(location: 0, length: ns.length)) {
        guard let range = Range(match.range, in: folded) else { continue }
        if found.contains(where: { $0.range.overlaps(range) }) { continue }
        guard let yearRange = Range(match.range(at: 1), in: folded), let monthRange = Range(match.range(at: 2), in: folded),
          let year = Int(folded[yearRange]), let month = Int(folded[monthRange]), year >= 1000, year <= 9999, month >= 1, month <= 12 else { continue }
        var start: Date?
        var end: Date?
        if kind == "day" {
          guard let dayRange = Range(match.range(at: 3), in: folded), let day = Int(folded[dayRange]), day >= 1, day <= 31 else { continue }
          var components = DateComponents(); components.year = year; components.month = month; components.day = day
          guard let date = calendar.date(from: components), let next = calendar.date(byAdding: .day, value: 1, to: date) else { continue }
          let check = calendar.dateComponents([.year, .month, .day], from: date)
          guard check.year == year, check.month == month, check.day == day else { continue }
          start = date; end = next
        } else {
          var components = DateComponents(); components.year = year; components.month = month; components.day = 1
          guard let date = calendar.date(from: components), let next = calendar.date(byAdding: .month, value: 1, to: date) else { continue }
          start = date; end = next
        }
        if let start, let end { found.append((range, start, end)) }
      }
    }
    guard !found.isEmpty else { return nil }
    let sorted = found.sorted { folded.distance(from: $0.range.lowerBound, to: $0.range.upperBound) > folded.distance(from: $1.range.lowerBound, to: $1.range.upperBound) }
    var chosen: [(range: Range<String.Index>, start: Date, end: Date)] = []
    for item in sorted where !chosen.contains(where: { $0.range.overlaps(item.range) }) { chosen.append(item) }
    let first = chosen[0]
    guard chosen.allSatisfy({ $0.start == first.start && $0.end == first.end }) else { return nil }
    let ordered = chosen.sorted { $0.range.lowerBound < $1.range.lowerBound }
    var residual = "", cursor = folded.startIndex
    for item in ordered { residual += folded[cursor..<item.range.lowerBound]; cursor = item.range.upperBound }
    residual += folded[cursor...]
    let terms = residual.split(whereSeparator: { $0.isWhitespace }).joined(separator: " ")
      .trimmingCharacters(in: .whitespacesAndNewlines.union(CharacterSet(charactersIn: "，。、；：,!?;:.")))
    return (terms, first.start, first.end, true)
  }

  static func localTimeClue(_ query: String, now: Date = Date(), calendar: Calendar = .current) -> (query: String, start: Date, end: Date, explicit: Bool)? {
    let folded = fold(query)
    guard !folded.isEmpty else { return nil }
    let explicit = explicitTimeClue(folded, calendar: calendar)
    var matches: [(range: Range<String.Index>, kind: String)] = []
    for (word, kind) in localTimeClues.sorted(by: { $0.0.count > $1.0.count }) {
      var searchStart = folded.startIndex
      while searchStart < folded.endIndex, let range = folded.range(of: word, range: searchStart..<folded.endIndex) {
        let next = folded.index(after: range.lowerBound)
        searchStart = next
        if word == "上周" || word == "上週" || word == "本周" || word == "本週" || word == "这周" || word == "這周" {
          if range.upperBound < folded.endIndex, "一二三四五六日天".contains(folded[range.upperBound]) { continue }
        }
        if matches.contains(where: { $0.range.overlaps(range) }) { continue }
        matches.append((range, kind))
      }
    }
    if let explicit {
      if !matches.isEmpty { return nil }
      return explicit
    }
    guard !matches.isEmpty else { return nil }
    let kinds = Set(matches.map(\.kind))
    guard kinds.count == 1, let kind = kinds.first else { return nil }
    let today = calendar.startOfDay(for: now)
    let weekday = calendar.component(.weekday, from: today)
    let monday = calendar.date(byAdding: .day, value: -((weekday + 5) % 7), to: today)!
    let monthStart = calendar.date(from: calendar.dateComponents([.year, .month], from: today))!
    let yearStart = calendar.date(from: calendar.dateComponents([.year], from: today))!
    let start: Date, end: Date
    switch kind {
    case "day-3": start = calendar.date(byAdding: .day, value: -3, to: today)!; end = calendar.date(byAdding: .day, value: 1, to: start)!
    case "day-2": start = calendar.date(byAdding: .day, value: -2, to: today)!; end = calendar.date(byAdding: .day, value: 1, to: start)!
    case "yesterday": start = calendar.date(byAdding: .day, value: -1, to: today)!; end = today
    case "today": start = today; end = calendar.date(byAdding: .day, value: 1, to: today)!
    case "last7": start = calendar.date(byAdding: .day, value: -6, to: today)!; end = calendar.date(byAdding: .day, value: 1, to: today)!
    case "last30": start = calendar.date(byAdding: .day, value: -29, to: today)!; end = calendar.date(byAdding: .day, value: 1, to: today)!
    case "thisWeek": start = monday; end = calendar.date(byAdding: .day, value: 7, to: monday)!
    case "lastWeek": start = calendar.date(byAdding: .day, value: -7, to: monday)!; end = monday
    case "thisMonth": start = monthStart; end = calendar.date(byAdding: .month, value: 1, to: monthStart)!
    case "lastMonth": end = monthStart; start = calendar.date(byAdding: .month, value: -1, to: monthStart)!
    case "lastYear": end = yearStart; start = calendar.date(byAdding: .year, value: -1, to: yearStart)!
    default: start = yearStart; end = calendar.date(byAdding: .year, value: 1, to: yearStart)!
    }
    let chosen = matches.sorted { $0.range.lowerBound < $1.range.lowerBound }
    var residual = "", cursor = folded.startIndex
    for item in chosen { residual += folded[cursor..<item.range.lowerBound]; cursor = item.range.upperBound }
    residual += folded[cursor...]
    let terms = residual.split(whereSeparator: { $0.isWhitespace }).joined(separator: " ")
      .trimmingCharacters(in: .whitespacesAndNewlines.union(CharacterSet(charactersIn: "，。、；：,!?;:.")))
    return (terms, start, end, false)
  }

  static func local(_ records: [ServiceRecord], query: String, filter: RecordSearchFilter,
    cutoff: Date?, excluding deleted: Set<String>, calendar: Calendar = .current, now: Date = Date()) -> [ServiceRecord] {
    let clue = localTimeClue(query, now: now, calendar: calendar)
    let eligible = records.filter { !Task.isCancelled && !deleted.contains($0.id) && filter.contains($0, cutoff: cutoff) }
    if let clue {
      let ranged = eligible.filter { record in
        guard let captured = RecordTimestamp.date(record.capturedAt), captured >= clue.start, captured < clue.end else { return false }
        return clue.query.isEmpty || matches(clue.query, in: record)
      }
      if !ranged.isEmpty || !clue.explicit { return ranged }
      return eligible.filter { matches(query, in: $0) }
    }
    return eligible.filter { matches(query, in: $0) }
  }
}

/// Feed order and search order share the captured instant and the stable ID.
/// Version zero represents a durable local edit, never an older server version.
enum RecordSearchResults {
  static func effective(cached: [ServiceRecord], pending: [ServiceRecord]) -> [ServiceRecord] {
    guard !pending.isEmpty else { return cached }
    let ids = Set(pending.map(\.id))
    return pending + cached.filter { !ids.contains($0.id) }
  }

  static func resolve(matches: [ServiceRecord], cached: [ServiceRecord], pending: [ServiceRecord],
    initialVersions: [String: Int], seenPending: Set<String>, query: String, filter: RecordSearchFilter,
    cutoff: Date?, deleted: Set<String>, choosingSource: Bool) -> [ServiceRecord] {
    // Shadow before matching. If yesterday's label was removed, even a local
    // non-match must hide the result from yesterday's page.
    var shadowed = Set(pending.map(\.id)).union(deleted)
    let versions = Dictionary(matches.map { ($0.id, $0.version) }, uniquingKeysWith: max)
    var changed = choosingSource ? [] : pending
    for record in cached where !shadowed.contains(record.id) {
      if let version = versions[record.id] {
        guard record.version > version else { continue }
      } else {
        // A receipt or completed transcription can arrive while the search
        // remains open. Do not turn the rest of the cache into a remote page.
        guard seenPending.contains(record.id) || initialVersions[record.id] != record.version else { continue }
      }
      shadowed.insert(record.id)
      changed.append(record)
    }
    let kept = matches.filter { !shadowed.contains($0.id) && (!choosingSource || $0.version > 0) }
    let additions = RecordSearchHit.local(changed, query: query, filter: filter, cutoff: cutoff, excluding: deleted)
    guard !additions.isEmpty else { return kept }
    let dated = (kept + additions).map { (record: $0, date: RecordTimestamp.date($0.capturedAt) ?? .distantPast) }
    return dated.sorted { a, b in
      let first = filter.oldestFirst ? a : b
      let second = filter.oldestFirst ? b : a
      return first.date == second.date ? first.record.id < second.record.id : first.date < second.date
    }.map(\.record)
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
    if !filter.oldestFirst, let cutoff, let last = page.records.last, let captured = RecordTimestamp.date(last.capturedAt), captured < cutoff {
      cursor = nil
    } else {
      cursor = page.nextCursor
    }
  }
}
