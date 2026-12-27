import Foundation

struct ChatMarkdownBlock: Identifiable, Sendable {
  var id: Int
  var text = AttributedString()
  var heading: Int? = nil
  var marker: String? = nil
  var indentation = 0
  var quoteDepth = 0
  var codeLanguage: String? = nil
  var isCode = false
  var isRule = false
  var taskChecked: Bool? = nil
  var cells: [AttributedString] = []
  var tableHeader = false
  var tableID: Int? = nil
}
struct ReadingHeading: Hashable, Sendable {
  let level: Int
  let usesLatinSerif: Bool
  private static let latinHeading = try! NSRegularExpression(
    pattern: #"^[\p{Latin}\p{Common}\p{Inherited}]+$"#)
  private static let latinLetter = try! NSRegularExpression(pattern: #"\p{Latin}"#)

  init(level: Int, text: AttributedString) {
    self.level = level
    let title = String(text.characters)
    let range = NSRange(title.startIndex..., in: title)
    usesLatinSerif = level <= 2
      && Self.latinHeading.firstMatch(in: title, range: range) != nil
      && Self.latinLetter.firstMatch(in: title, range: range) != nil
  }
}

enum ChatMarkdown {
  private final class Document: NSObject {
    let blocks: [ChatMarkdownBlock]
    init(_ blocks: [ChatMarkdownBlock]) { self.blocks = blocks }
  }
  // NSCache is thread-safe. Documents are immutable and eviction is harmless;
  // recreating a message view must not parse its unchanged text on every update.
  private static let documents: NSCache<NSString, Document> = {
    let cache = NSCache<NSString, Document>()
    cache.countLimit = 128
    cache.totalCostLimit = 8 * 1024 * 1024
    return cache
  }()
  static func document(_ source: String) -> [ChatMarkdownBlock] {
    let key = source as NSString
    if let saved = documents.object(forKey: key) { return saved.blocks }
    let blocks = parse(source)
    documents.setObject(Document(blocks), forKey: key, cost: max(1, source.utf8.count * 4))
    return blocks
  }
  static func previewText(_ source: String) -> String {
    document(source).filter { !$0.isRule }.map {
      $0.cells.isEmpty ? String($0.text.characters) : $0.cells.map { String($0.characters) }.joined(separator: " · ")
    }.filter { !$0.isEmpty }.joined(separator: "\n")
  }
  /// Foundation owns Markdown syntax. This adapter retains its block structure;
  /// SwiftUI Text alone renders inline styling but drops headings/lists/tables.
  static func parse(_ source: String, preservingLineBreaks: Bool = false) -> [ChatMarkdownBlock] {
    guard let parsed = try? AttributedString(markdown: source,
      options: .init(interpretedSyntax: .full, failurePolicy: .returnPartiallyParsedIfPossible))
    else { return [ChatMarkdownBlock(id: 0, text: AttributedString(source))] }
    var blocks: [ChatMarkdownBlock] = []
    for run in parsed.runs {
      let components = run.presentationIntent?.components ?? []
      var block = ChatMarkdownBlock(id: components.first?.identity ?? 0)
      var cellIndex: Int?
      var ordinal: Int?
      var ordered = false
      for component in components {
        switch component.kind {
        case .header(let level): block.heading = level
        case .codeBlock(let language): block.isCode = true; block.codeLanguage = language
        case .thematicBreak: block.isRule = true
        case .blockQuote: block.quoteDepth += 1
        case .listItem(let value): if ordinal == nil { ordinal = value }
        case .orderedList: if block.indentation == 0 { ordered = true }; block.indentation += 1
        case .unorderedList: block.indentation += 1
        case .table: block.tableID = component.identity
        case .tableCell(let index): cellIndex = index
        case .tableHeaderRow: block.tableHeader = true; block.id = component.identity
        case .tableRow: block.id = component.identity
        default: break
        }
      }
      if let ordinal { block.marker = ordered ? "\(ordinal)." : "•" }
      var part = AttributedString(parsed[run.range])
      if preservingLineBreaks,
        let intent = run.inlinePresentationIntent,
        !intent.intersection([.softBreak, .lineBreak]).isEmpty {
        part = AttributedString("\n")
      }
      if let url = run.link {
        let citation = url.scheme == nil && url.path.isEmpty && url.fragment?.hasPrefix("tormie-source/") == true
        if !citation, !["https", "http", "mailto"].contains(url.scheme?.lowercased() ?? "") { part.link = nil }
      }
      if blocks.last?.id != block.id { blocks.append(block) }
      let last = blocks.count - 1
      if let cellIndex {
        while blocks[last].cells.count <= cellIndex { blocks[last].cells.append(AttributedString()) }
        blocks[last].cells[cellIndex].append(part)
      } else { blocks[last].text.append(part) }
    }
    for index in blocks.indices where blocks[index].marker != nil {
      let prefix = String(blocks[index].text.characters.prefix(4))
      if ["[x] ", "[X] ", "[ ] "].contains(prefix) {
        blocks[index].taskChecked = prefix.lowercased() == "[x] "
        let end = blocks[index].text.characters.index(blocks[index].text.startIndex, offsetBy: 4)
        blocks[index].text.removeSubrange(blocks[index].text.startIndex..<end)
      }
    }
    return blocks.isEmpty ? [ChatMarkdownBlock(id: 0, text: AttributedString(source))] : blocks
  }
}

/// Reply quotes are ordinary visible Markdown, persisted by the existing draft
/// and message paths. Selection never sends or changes the original reply.
struct ChatReplyText: Equatable, Identifiable {
  var id: String { messageID }
  let messageID: String
  let quote: String
  let body: String
  var author = "Tormie"
  // Existing drafts retain their literal source link, line endings and Unicode.
  // Newly composed Reply quotes still use the deliberate canonical prefix.
  var literalPrefix: String? = nil
  private var prefix: String {
    literalPrefix ?? ("> [\(author)](tormie://message/\(messageID))\n"
      + quote.components(separatedBy: "\n").map { "> " + $0 }.joined(separator: "\n") + "\n\n"
    )
  }
  func replacingBody(_ text: String) -> String { prefix + text }
  static func quoting(id: String, text: String, draft: String, author: String = "Tormie") -> String {
    guard let uuid = UUID(uuidString: id) else { return draft }
    let clean = text.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !clean.isEmpty else { return draft }
    let excerpt = String(clean.prefix(600)) + (clean.count > 600 ? "…" : "")
    return Self(messageID: uuid.uuidString.lowercased(), quote: excerpt,
      body: split(draft)?.body ?? draft, author: safeAuthor(author)).replacingBody(split(draft)?.body ?? draft)
  }
  private static func safeAuthor(_ value: String) -> String {
    let cleaned = String(value.unicodeScalars.filter { !CharacterSet.controlCharacters.contains($0) }.map(String.init).joined().replacingOccurrences(of: "[", with: "").replacingOccurrences(of: "]", with: "").prefix(80)).trimmingCharacters(in: .whitespacesAndNewlines)
    return cleaned.isEmpty ? "Tormie" : cleaned
  }
  static func split(_ text: String) -> Self? {
    guard text.hasPrefix("> ["), let labelEnd = text.range(of: "](tormie://message/") else { return nil }
    let author = String(text[text.index(text.startIndex, offsetBy: 3)..<labelEnd.lowerBound])
    guard author == safeAuthor(author) else { return nil }
    let opening = "> [\(author)](tormie://message/"
    guard text.hasPrefix(opening), let end = text.range(of: ")\n"),
      let uuid = UUID(uuidString: String(text[ text.index(text.startIndex, offsetBy: opening.count)..<end.lowerBound ]))
    else { return nil }
    let rest = text[end.upperBound...]
    guard let divider = rest.range(of: "\n\n") else { return nil }
    let lines = rest[..<divider.lowerBound].components(separatedBy: "\n")
    guard !lines.isEmpty, lines.allSatisfy({ $0.hasPrefix("> ") }) else { return nil }
    return Self(messageID: uuid.uuidString.lowercased(),
      quote: lines.map { String($0.dropFirst(2)) }.joined(separator: "\n"),
      body: String(rest[divider.upperBound...]), author: author,
      literalPrefix: String(text[..<divider.upperBound]))
  }
}

/// Original bytes and numeric UTF-16 offsets only: String.Index never outlives
/// the immutable string against which its grapheme boundary was validated.
struct ChatEmojiAnchor {
  private let original: Data
  private let body: Data
  private let prefix: Data
  private let selection: NSRange
  init?(draft: String, selection: NSRange?, marked: Bool) {
    let editable = ChatReplyText.split(draft)?.body ?? draft
    guard !marked, let selection, Self.range(selection, in: editable) != nil else { return nil }
    original = Data(draft.utf8); body = Data(editable.utf8)
    prefix = original.dropLast(body.count); self.selection = selection
  }
  static func range(_ selection: NSRange, in body: String) -> Range<String.Index>? {
    guard selection.location >= 0, selection.length >= 0,
      selection.location <= body.utf16.count, selection.length <= body.utf16.count - selection.location,
      let range = Range(selection, in: body),
      (range.lowerBound == body.endIndex || body.indices.contains(range.lowerBound)),
      (range.upperBound == body.endIndex || body.indices.contains(range.upperBound)) else { return nil }
    return range
  }
  func replacing(with emoji: String, in draft: String) -> ChatEmojiEdit? {
    guard Data(draft.utf8) == original, emoji.count == 1, emoji.utf8.count <= 64,
      let current = String(data: body, encoding: .utf8),
      let range = Self.range(selection, in: current) else { return nil }
    var edited = current
    edited.replaceSubrange(range, with: emoji)
    let bytes = prefix + Data(edited.utf8)
    guard let next = String(data: bytes, encoding: .utf8) else { return nil }
    return ChatEmojiEdit(draft: next, caret: selection.location + emoji.utf16.count)
  }
}
struct ChatEmojiEdit { let draft: String; let caret: Int }

/// Calm reading projection. The source remains the canonical editable/exported
/// string; cards never load remote Markdown images or execute embedded HTML.
enum RecordMarkdown {
  enum ParagraphGap: AttributedStringKey {
    typealias Value = Bool
    static let name = "tormie.record.paragraph-gap"
  }

  enum Heading: AttributedStringKey {
    typealias Value = ReadingHeading
    static let name = "tormie.record.heading"
  }

  private static let paragraphGap: AttributedString = {
    var gap = AttributedString("\n")
    gap[ParagraphGap.self] = true
    return gap
  }()
  // Imported notes can use full-width numbering without CommonMark syntax.
  private static let fullWidthListItem = try! NSRegularExpression(pattern: #"(?m)^[ \t]{0,3}[0-9０-９]{1,3}[、．）][ \t]*\S"#)

  private final class Projection: NSObject {
    let text: AttributedString
    init(_ text: AttributedString) { self.text = text }
  }
  private static let cards: NSCache<NSString, Projection> = {
    let cache = NSCache<NSString, Projection>(); cache.countLimit = 128; cache.totalCostLimit = 4 * 1024 * 1024
    return cache
  }()
  static func cardText(_ source: String) -> AttributedString {
    let key = source as NSString
    if let cached = cards.object(forKey: key) { return cached.text }
    // Plain records retain their whitespace and avoid a Markdown parse on the
    // scrolling hot path. Only syntax-bearing originals need a projection.
    guard source.contains(where: { "*_`#>[|~".contains($0) || $0.isNewline }) else { return AttributedString(source) }
    var result = AttributedString()
    var previous: ChatMarkdownBlock?
    for block in ChatMarkdown.parse(source, preservingLineBreaks: true) where !block.isRule {
      if let previous {
        result.append(AttributedString("\n"))
        // Wrapped lines and consecutive table rows stay together. Mark the
        // blank paragraph so the native reader can give it a shorter height.
        if previous.tableID == nil || previous.tableID != block.tableID {
          result.append(paragraphGap)
        }
      }
      if let checked = block.taskChecked { result.append(AttributedString(checked ? "☑ " : "☐ ")) }
      else if let marker = block.marker { result.append(AttributedString(marker + " ")) }
      var text = block.cells.isEmpty ? block.text : block.cells.enumerated().reduce(into: AttributedString()) { value, cell in
        if cell.offset > 0 { value.append(AttributedString(" · ")) }; value.append(cell.element)
      }
      if let level = block.heading {
        text[Heading.self] = ReadingHeading(level: level, text: text)
      }
      if block.isCode { text.inlinePresentationIntent = .code }
      if block.isCode || block.tableID != nil || block.marker != nil { result.append(text) }
      else { appendProse(text, to: &result) }
      previous = block
    }
    cards.setObject(Projection(result), forKey: key, cost: max(1, source.utf8.count * 4))
    return result
  }

  /// A preview still starts each block on a new line. The extra spacer inserted
  /// for reading a full paragraph must not consume a line of the preview.
  static func previewText(_ source: String) -> AttributedString {
    var text = cardText(source)
    let spacers = text.runs.filter { $0[ParagraphGap.self] == true }.map(\.range)
    for range in spacers.reversed() { text.removeSubrange(range) }
    return text
  }

  private static func appendProse(_ text: AttributedString, to result: inout AttributedString) {
    let source = String(text.characters)
    guard source.contains("\n"), source.contains(where: { "、．）".contains($0) }) else {
      result.append(text)
      return
    }
    var start = text.startIndex
    for match in fullWidthListItem.matches(in: source, range: NSRange(source.startIndex..., in: source))
      where match.range.location > 0 {
      guard let boundary = Range(match.range, in: source)?.lowerBound,
        let index = AttributedString.Index(boundary, within: text) else { continue }
      result.append(text[start..<index])
      result.append(paragraphGap)
      start = index
    }
    result.append(text[start..<text.endIndex])
  }
}

struct WritingSpan: Equatable {
  enum Kind: Equatable { case heading(Int), strong, emphasis, code, quote, marker }
  let range: NSRange
  let kind: Kind
}
/// Styling offsets refer to the unchanged UTF-16 source. No HTML round-trip,
/// syntax normalization, remote image fetch or source replacement is involved.
enum MarkdownWriting {
  // UIKit positions are UTF-16 offsets. A previously valid caret can point
  // inside a family emoji or a combining mark after the document reloads.
  static func safeSelection(_ selection: NSRange, in text: NSString) -> NSRange {
    let location = min(max(0, selection.location), text.length)
    let length = min(max(0, selection.length), text.length - location)
    func boundary(_ position: Int) -> Int {
      guard position > 0, position < text.length else { return position }
      return text.rangeOfComposedCharacterSequence(at: position).location
    }
    let start = boundary(location)
    guard length > 0, start == location else { return NSRange(location: start, length: 0) }
    // Shrink a partial selection instead of including an adjacent character.
    let end = boundary(location + length)
    return NSRange(location: start, length: max(0, end - start))
  }

  static func spans(_ source: String) -> [WritingSpan] {
    // Ordinary prose does not need a regex pass.
    let markup = "#*>[_`~".utf8
    guard source.utf8.contains(where: markup.contains) else { return [] }
    let text = source as NSString
    var spans: [WritingSpan] = []
    var fenced = false
    var fence = ""
    var fenceLength = 0
    var offset = 0
    var expressions: [String: NSRegularExpression] = [:]
    func matches(_ pattern: String, _ body: String) -> [NSTextCheckingResult] {
      let expression: NSRegularExpression
      if let cached = expressions[pattern] { expression = cached }
      else {
        guard let compiled = try? NSRegularExpression(pattern: pattern) else { return [] }
        expressions[pattern] = compiled; expression = compiled
      }
      return expression.matches(in: body, range: NSRange(location: 0, length: (body as NSString).length))
    }
    for line in source.components(separatedBy: "\n") {
      guard !Task.isCancelled else { return [] }
      let count = (line as NSString).length
      let range = NSRange(location: offset, length: count)
      let fenceMatch = matches("^ {0,3}(`{3,}|~{3,})(.*)$", line).first
      let token = fenceMatch.map { (line as NSString).substring(with: $0.range(at: 1)) } ?? ""
      let ending = fenceMatch.map { (line as NSString).substring(with: $0.range(at: 2)).trimmingCharacters(in: .whitespaces) } ?? ""
      if fenced {
        if token.first.map(String.init) == fence && token.count >= fenceLength && ending.isEmpty {
          fenced = false; spans.append(.init(range: range, kind: .marker))
        } else { spans.append(.init(range: range, kind: .code)) }
      } else if !token.isEmpty && !(token.first == "`" && ending.contains("`")) {
        fenced = true; fence = String(token.prefix(1)); fenceLength = token.count
        spans.append(.init(range: range, kind: .marker))
      } else {
        if let match = matches("^ {0,3}(#{1,6})[ \\t]+", line).first {
          spans.append(.init(range: range, kind: .heading(match.range(at: 1).length)))
          spans.append(.init(range: NSRange(location: offset, length: match.range.length), kind: .marker))
        }
        if let match = matches("^ {0,3}>[ \\t]?", line).first {
          spans.append(.init(range: range, kind: .quote))
          spans.append(.init(range: NSRange(location: offset, length: match.range.length), kind: .marker))
        }
        let code = matches("(?<!\\\\)`([^`\\n]+)`", line)
        for match in code {
          spans.append(.init(range: NSRange(location: offset + match.range(at: 1).location, length: match.range(at: 1).length), kind: .code))
          for position in [match.range.location, NSMaxRange(match.range)-1] {
            spans.append(.init(range: NSRange(location: offset + position, length: 1), kind: .marker))
          }
        }
        // Regex results and code spans are each ordered. Walk the spans
        // once per expression even for a paragraph full of inline markup.
        func outsideCode(_ matches: [NSTextCheckingResult]) -> [NSTextCheckingResult] {
          var cursor = 0
          return matches.filter { match in
            while cursor < code.count && NSMaxRange(code[cursor].range) <= match.range.location { cursor += 1 }
            return cursor == code.count || code[cursor].range.location >= NSMaxRange(match.range)
          }
        }
        for (pattern, kind) in [("(?<!\\\\)(\\*\\*|__)(?=\\S)(.+?\\S|\\S)\\1", WritingSpan.Kind.strong),
                                ("(?<![\\\\*])\\*(?!\\*)([^*\\n]+?)(?<!\\s)\\*(?!\\*)", .emphasis)] {
          for match in outsideCode(matches(pattern, line)) {
            let inner = match.range(at: kind == .strong ? 2 : 1)
            spans.append(.init(range: NSRange(location: offset + inner.location, length: inner.length), kind: kind))
            spans.append(.init(range: NSRange(location: offset + match.range.location, length: inner.location - match.range.location), kind: .marker))
            spans.append(.init(range: NSRange(location: offset + NSMaxRange(inner), length: NSMaxRange(match.range) - NSMaxRange(inner)), kind: .marker))
          }
        }
        for match in outsideCode(matches("(?<!\\\\)\\[([^\\[\\]\\n]+)\\]\\((?:https?://|mailto:)[^\\s)]+\\)", line)) {
          let inner = match.range(at: 1)
          spans.append(.init(range: NSRange(location: offset + match.range.location, length: 1), kind: .marker))
          spans.append(.init(range: NSRange(location: offset + NSMaxRange(inner), length: NSMaxRange(match.range)-NSMaxRange(inner)), kind: .marker))
        }
      }
      offset += count + 1
    }
    return spans.filter { $0.range.length > 0 && NSMaxRange($0.range) <= text.length }
  }
  static func activeParagraph(in source: String, selection: NSRange) -> NSRange {
    let text = source as NSString
    let safe = NSRange(location: min(text.length, max(0, selection.location)), length: 0)
    return text.paragraphRange(for: safe)
  }
}

/// Import the editable text without ever replacing or deleting its source file.
enum WritingFile {
  static func read(_ url: URL) -> String? {
    guard ["md", "markdown", "txt"].contains(url.pathExtension.lowercased()) else { return nil }
    let scoped = url.startAccessingSecurityScopedResource()
    defer { if scoped { url.stopAccessingSecurityScopedResource() } }
    guard let size = try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize, size <= 256_000,
      let handle = try? FileHandle(forReadingFrom: url) else { return nil }
    defer { try? handle.close() }
    guard let data = try? handle.read(upToCount: 256_001), data.count <= 256_000 else { return nil }
    let text: String?
    if data.starts(with: [0xFF, 0xFE]) || data.starts(with: [0xFE, 0xFF]) { text = String(data: data, encoding: .utf16) }
    else { text = String(data: data, encoding: .utf8) }
    guard let text, !text.contains("\0"), text.utf8.count <= 256_000 else { return nil }
    return text
  }
}
