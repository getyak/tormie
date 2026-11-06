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
  static func parse(_ source: String) -> [ChatMarkdownBlock] {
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
      if let url = run.link, !["https", "http", "mailto"].contains(url.scheme?.lowercased() ?? "") {
        part.link = nil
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
      body: split(draft)?.body ?? draft, author: author == "You" ? "You" : "Tormie").replacingBody(split(draft)?.body ?? draft)
  }
  static func split(_ text: String) -> Self? {
    let author = text.hasPrefix("> [You](") ? "You" : "Tormie"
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
