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
  var cells: [AttributedString] = []
  var tableHeader = false
  var tableID: Int? = nil
}
enum ChatMarkdown {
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
    return blocks.isEmpty ? [ChatMarkdownBlock(id: 0, text: AttributedString(source))] : blocks
  }
}
