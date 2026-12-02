import Foundation

struct RecordTagSpan: Equatable, Sendable {
  let range: NSRange
  let tag: String
}

/// Presentation-only ranges. Saved source strings and imported labels are never rewritten.
enum RecordTags {
  private static let delimiters = Set(" \t\r\n#.,;:!?，。、；：！？…()（）【】[]{}<>《》「」“”\"'")
  private static let urlPattern = try! NSRegularExpression(
    pattern: "(?:[a-z][a-z0-9+.-]{0,31}://|mailto:|www\\.)\\S*", options: .caseInsensitive)
  private static func boundary(_ character: Character) -> Bool {
    character.isWhitespace || delimiters.contains(character)
  }
  static func normalize(_ value: String) -> String? {
    let tag = value.hasPrefix("#") ? value : "#" + value.trimmingCharacters(in: .whitespacesAndNewlines)
    guard tag.utf16.count <= 200, tag.count > 1, !tag.dropFirst().contains("#"),
      !tag.unicodeScalars.contains(where: { $0.value < 32 || $0.value == 127 }),
      tag.dropFirst().split(separator: "/", omittingEmptySubsequences: false).allSatisfy({ !$0.trimmingCharacters(in: .whitespaces).isEmpty })
    else { return nil }
    return tag
  }
  static func spans(_ text: String, catalog: [String] = []) -> [RecordTagSpan] {
    guard text.utf8.contains(UInt8(ascii: "#")) else { return [] }
    var labels: [Data: String] = [:]
    for tag in catalog.compactMap(normalize) { labels[Data(tag.utf8)] = tag }
    let known = labels.values.sorted { $0.utf16.count > $1.utf16.count }
    let urls = urlPattern.matches(in: text, range: NSRange(text.startIndex..<text.endIndex, in: text))
      .compactMap { Range($0.range, in: text) }
    var urlIndex = 0
    var values: [RecordTagSpan] = []
    var index = text.startIndex
    while index < text.endIndex {
      while urlIndex < urls.count, urls[urlIndex].upperBound <= index { urlIndex += 1 }
      if urlIndex < urls.count, urls[urlIndex].contains(index) { index = urls[urlIndex].upperBound; continue }
      guard text[index] == "#" else { index = text.index(after: index); continue }
      if index > text.startIndex, !boundary(text[text.index(before: index)]) {
        index = text.index(after: index); continue
      }
      var end: String.Index?
      for tag in known where text[index...].utf8.starts(with: tag.utf8) {
        let candidate = text.index(index, offsetBy: tag.count)
        if same(String(text[index..<candidate]), tag), candidate == text.endIndex || boundary(text[candidate]) {
          end = candidate; break
        }
      }
      if end == nil {
        var candidate = text.index(after: index)
        while candidate < text.endIndex, !boundary(text[candidate]) { candidate = text.index(after: candidate) }
        if normalize(String(text[index..<candidate])) != nil { end = candidate }
      }
      if let end, end > text.index(after: index) {
        values.append(RecordTagSpan(range: NSRange(index..<end, in: text), tag: String(text[index..<end])))
        index = end
      } else { index = text.index(after: index) }
    }
    return values
  }
  static func contains(_ candidate: String, in scope: String) -> Bool {
    same(candidate, scope) || candidate.utf8.starts(with: (scope + "/").utf8)
  }
  static func same(_ lhs: String, _ rhs: String) -> Bool { lhs.utf8.elementsEqual(rhs.utf8) }
  static func visibleSpans(original: String, displayed: String, catalog: [String] = []) -> [RecordTagSpan] {
    guard displayed.utf8.contains(UInt8(ascii: "#")), original.utf8.starts(with: displayed.utf8) else { return [] }
    // A tag is at most 200 UTF-16 units. This look-ahead can determine whether
    // the last visible span is complete without lexing an entire long record.
    let end = original.index(original.startIndex, offsetBy: displayed.count + 200, limitedBy: original.endIndex)
      ?? original.endIndex
    let visibleLength = displayed.utf16.count
    return spans(String(original[..<end]), catalog: catalog).filter { NSMaxRange($0.range) <= visibleLength }
  }
  /// Reading projections change offsets. Validate whole tags against the raw
  /// visible source first, then resolve their ranges in the rendered text.
  static func renderedSpans(original: String, preview: String, rendered: String, catalog: [String] = []) -> [RecordTagSpan] {
    let eligible = Set(visibleSpans(original: original, displayed: preview, catalog: catalog).map { Data($0.tag.utf8) })
    guard !eligible.isEmpty else { return [] }
    return spans(rendered, catalog: catalog).filter { eligible.contains(Data($0.tag.utf8)) }
  }
  static func url(for tag: String) -> URL? {
    guard let value = normalize(tag) else { return nil }
    var parts = URLComponents()
    parts.scheme = "tormie-tag"; parts.host = "filter"
    parts.queryItems = [URLQueryItem(name: "tag", value: value)]
    return parts.url
  }
  static func tag(from url: URL) -> String? {
    guard url.scheme == "tormie-tag", url.host == "filter", url.user == nil,
      url.password == nil, url.path.isEmpty,
      let parts = URLComponents(url: url, resolvingAgainstBaseURL: false),
      parts.queryItems?.count == 1, let item = parts.queryItems?.first, item.name == "tag",
      let value = item.value else { return nil }
    return normalize(value)
  }
}
