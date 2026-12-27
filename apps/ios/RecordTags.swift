import Foundation

struct RecordTagSpan: Equatable, Sendable {
  let range: NSRange
  let tag: String
}

/// The unfinished "#query" at the caret, once it starts at a tag boundary.
struct RecordTagCompletion: Equatable, Sendable {
  let range: NSRange
  let query: String
}

/// Presentation-only ranges. Saved source strings and imported labels are never rewritten.
enum RecordTags {
  private static let delimiters = Set(" \t\r\n#.,;:!?，。、；：！？…()（）【】[]{}<>《》「」“”\"'")
  private static let urlPattern = try! NSRegularExpression(
    pattern: "(?:[a-z][a-z0-9+.-]{0,31}://|mailto:|www\\.)\\S*", options: .caseInsensitive)
  static func boundary(_ character: Character) -> Bool {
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
  /// Mirrors the Web picker: a boundary-anchored "#", up to 80 query units
  /// made of letters, numbers, marks, "_", "/" and "-", outside URL tokens.
  static func completion(in text: String, caret: Int) -> RecordTagCompletion? {
    guard caret >= 0, caret <= text.utf16.count else { return nil }
    let index = String.Index(utf16Offset: caret, in: text)
    if index < text.endIndex, !boundary(text[index]) { return nil }
    var cursor = index
    var queryUnits = 0
    while cursor > text.startIndex {
      let previous = text.index(before: cursor)
      let character = text[previous]
      if character == "#" {
        if previous > text.startIndex, !boundary(text[text.index(before: previous)]) { return nil }
        let query = String(text[text.index(after: previous)..<index])
        guard query.utf16.count <= 80, query.allSatisfy(isTagQueryCharacter) else { return nil }
        // Look only at the token touching this hash. Earlier URLs on the
        // line must not suppress a separate tag after whitespace.
        var start = previous
        var remaining = 2048
        while start > text.startIndex {
          let before = text.index(before: start)
          if text[before].isWhitespace { break }
          remaining -= 1
          guard remaining >= 0 else { return nil }
          start = before
        }
        let token = String(text[start..<previous])
        if !token.isEmpty, urlPattern.firstMatch(in: token, range: NSRange(token.startIndex..<token.endIndex, in: token)) != nil {
          return nil
        }
        return RecordTagCompletion(range: NSRange(previous..<index, in: text), query: query)
      }
      queryUnits += String(character).utf16.count
      guard queryUnits <= 80, isTagQueryCharacter(character) else { return nil }
      cursor = previous
    }
    return nil
  }
  private static func isTagQueryCharacter(_ character: Character) -> Bool {
    if character == "_" || character == "/" || character == "-" { return true }
    if character.isLetter || character.isNumber { return true }
    return character.unicodeScalars.allSatisfy { scalar in
      switch scalar.properties.generalCategory {
      case .nonspacingMark, .spacingMark, .enclosingMark: return true
      default: return false
      }
    }
  }
  /// Ranks existing tags for the caret query. With an empty query the
  /// caller's order (newest notes first) is kept, like the Web recent tags.
  static func rankedTags(_ tags: [String], query: String, limit: Int = 6) -> [String] {
    func fold(_ value: String) -> String { value.precomposedStringWithCompatibilityMapping.lowercased() }
    let needle = fold(query)
    var ranked: [(tag: String, rank: Int, order: Int)] = []
    var seen = Set<Data>()
    for (order, raw) in tags.enumerated() {
      guard let path = normalize(raw), seen.insert(Data(path.utf8)).inserted else { continue }
      let name = fold(String(path.dropFirst()))
      guard !name.isEmpty else { continue }
      var rank = 0
      if !needle.isEmpty {
        let leaf = name.split(separator: "/").last.map(String.init) ?? name
        if name == needle { rank = 0 }
        else if name.hasPrefix(needle) { rank = 1 }
        else if leaf.hasPrefix(needle) { rank = 2 }
        else if name.contains(needle) { rank = 3 }
        else if needle.utf8.count >= 3,
          needle.utf8.allSatisfy({ $0 >= 97 && $0 <= 122 }),
          oneTagEdit(needle, leaf) { rank = 4 }
        else { continue }
      }
      ranked.append((path, rank, order))
    }
    return ranked.sorted { $0.rank == $1.rank ? $0.order < $1.order : $0.rank < $1.rank }
      .prefix(limit).map(\.tag)
  }
  private static func oneTagEdit(_ a: String, _ b: String) -> Bool {
    let left = Array(a), right = Array(b)
    guard !right.isEmpty, right.allSatisfy({ $0 >= "a" && $0 <= "z" }),
      abs(left.count - right.count) <= 1 else { return false }
    let mismatch = zip(left, right).enumerated().first { $0.element.0 != $0.element.1 }?.offset
    guard let mismatch else { return right.count == left.count + 1 }
    if left.count != right.count {
      let (short, long) = left.count < right.count ? (left, right) : (right, left)
      return Array(short[mismatch...]) == Array(long[(mismatch + 1)...])
    }
    if Array(left[(mismatch + 1)...]) == Array(right[(mismatch + 1)...]) { return true }
    guard mismatch + 1 < left.count else { return false }
    return left[mismatch] == right[mismatch + 1] && left[mismatch + 1] == right[mismatch]
      && Array(left[(mismatch + 2)...]) == Array(right[(mismatch + 2)...])
  }
  // A long note can contain far more hashes than actual labels. Match
  // byte-exact catalog prefixes once, keeping the longest complete path.
  private final class Prefix {
    var next: [UInt8: Prefix] = [:]
    var terminal = false
    func insert(_ tag: String) {
      var node = self
      for byte in tag.utf8 {
        if let child = node.next[byte] { node = child }
        else { let child = Prefix(); node.next[byte] = child; node = child }
      }
      node.terminal = true
    }
    func longest(in text: String, at index: String.Index) -> String.Index? {
      var cursor = index, node = self
      var end: String.Index?
      while cursor < text.endIndex, let child = node.next[text.utf8[cursor]] {
        cursor = text.utf8.index(after: cursor)
        node = child
        if node.terminal, let candidate = String.Index(cursor, within: text),
          candidate == text.endIndex || RecordTags.boundary(text[candidate]) { end = candidate }
      }
      return end
    }
  }
  static func spans(_ text: String, catalog: [String] = [], distinct: Bool = false) -> [RecordTagSpan] {
    guard text.utf8.contains(UInt8(ascii: "#")) else { return [] }
    let known = Prefix()
    for tag in catalog.compactMap(normalize) { known.insert(tag) }
    var seen = Set<Data>()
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
      let next = text.index(after: index)
      if next == text.endIndex || text[next] == "#" { index = next; continue }
      var end = known.longest(in: text, at: index)
      if end == nil {
        var candidate = text.index(after: index)
        while candidate < text.endIndex, !boundary(text[candidate]) { candidate = text.index(after: candidate) }
        if normalize(String(text[index..<candidate])) != nil { end = candidate }
      }
      if let end, end > text.index(after: index) {
        let tag = String(text[index..<end])
        if !distinct || seen.insert(Data(tag.utf8)).inserted {
          values.append(RecordTagSpan(range: NSRange(index..<end, in: text), tag: tag))
          if distinct, values.count > 200 { return values }
        }
        index = end
      } else { index = text.index(after: index) }
    }
    return values
  }
  static func contains(_ candidate: String, in scope: String) -> Bool {
    same(candidate, scope) || candidate.utf8.starts(with: (scope + "/").utf8)
  }
  static func same(_ lhs: String, _ rhs: String) -> Bool { lhs.utf8.elementsEqual(rhs.utf8) }
  // Mirror the service edit rule. Retain separately supplied labels, discard
  // old inline labels, and recognize the ones in the new body only.
  static func edited(_ body: String, original: String, tags: [String]) -> [String] {
    let inline = Set(spans(original, catalog: tags, distinct: true).map { Data($0.tag.utf8) })
    var seen = Set<Data>()
    let retained = tags.compactMap(normalize).filter { !inline.contains(Data($0.utf8)) }
    return (retained + spans(body, catalog: tags, distinct: true).map(\.tag)).filter { seen.insert(Data($0.utf8)).inserted }
  }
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
