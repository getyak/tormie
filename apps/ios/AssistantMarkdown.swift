import SwiftUI
import UIKit

@MainActor private final class MarkdownPresentation: ObservableObject {
  @Published var blocks: [ChatMarkdownBlock]
  var renderedText: String
  init(text: String) { blocks = Self.decorate(ChatMarkdown.document(text)); renderedText = text }
  static func decorate(_ source: [ChatMarkdownBlock]) -> [ChatMarkdownBlock] {
    func inline(_ original: AttributedString) -> AttributedString {
      var result = original
      for run in original.runs where run.inlinePresentationIntent?.contains(.code) == true {
        result[run.range].font = .system(.callout, design: .monospaced)
        result[run.range].foregroundColor = liveGreen
        result[run.range].backgroundColor = liveSurface
      }
      return result
    }
    return source.map { block in
      guard !block.isCode else { return block }
      var decorated = block
      decorated.text = inline(block.text)
      decorated.cells = block.cells.map(inline)
      return decorated
    }
  }
}

struct AssistantMarkdown: View {
  let text: String
  let sources: [SourceReference]
  let onSource: ((SourceReference) -> Void)?
  var allowsTextSelection: Bool
  var usesSystemAppearance: Bool
  @Environment(\.colorScheme) private var colorScheme
  @StateObject private var presentation: MarkdownPresentation
  init(text: String, sources: [SourceReference] = [], allowsTextSelection: Bool = true,
    usesSystemAppearance: Bool = false, onSource: ((SourceReference) -> Void)? = nil) {
    self.text = text
    self.sources = sources
    self.allowsTextSelection = allowsTextSelection
    self.usesSystemAppearance = usesSystemAppearance
    self.onSource = onSource
    _presentation = StateObject(wrappedValue: MarkdownPresentation(text: text))
  }
  var body: some View {
    Group {
      if allowsTextSelection { blocks.textSelection(.enabled) }
      else { blocks }
    }
      .foregroundStyle(usesSystemAppearance ? Color.primary : liveInk)
      .tint(usesSystemAppearance && colorScheme == .dark ? Color(red: 0.68, green: 0.83, blue: 0.74) : liveGreen)
      .environment(\.openURL, OpenURLAction { url in
        if url.scheme == nil {
          guard let onSource, let reference = SourceReference.resolveCitation(url, in: sources) else { return .discarded }
          onSource(reference)
          return .handled
        }
        return .systemAction
      })
      .task(id: text) {
        guard presentation.renderedText != text else { return }
        let input = text
        let parsed = await Task.detached(priority: .userInitiated) { ChatMarkdown.document(input) }.value
        guard !Task.isCancelled else { return }
        presentation.renderedText = input
        presentation.blocks = MarkdownPresentation.decorate(parsed)
      }
  }
  private var blocks: some View {
    VStack(alignment: .leading, spacing: 12) {
        ForEach(presentation.blocks) { block in
          if block.isRule {
            Rectangle().fill(liveGreen.opacity(0.16)).frame(height: 1).padding(.vertical, 4)
              .accessibilityLabel("Section break")
          } else if block.isCode {
            VStack(alignment: .leading, spacing: 8) {
              HStack {
                Text(block.codeLanguage?.isEmpty == false ? block.codeLanguage! : "Code")
                  .font(.caption.weight(.medium)).foregroundStyle(Color(red: 0.40, green: 0.45, blue: 0.42))
                Spacer(minLength: 8)
                Button { UIPasteboard.general.string = String(block.text.characters) } label: {
                  Image(systemName: "doc.on.doc").frame(minWidth: 44, minHeight: 44)
                }.buttonStyle(.plain).accessibilityLabel("Copy code")
              }.padding(.horizontal, 12)
              ScrollView(.horizontal) {
                Text(block.text).font(.system(.callout, design: .monospaced))
                  .fixedSize(horizontal: true, vertical: false).padding(12)
              }.background(liveSurface, in: RoundedRectangle(cornerRadius: 12))
                .accessibilityIdentifier("markdown-code-" + String(block.id))
            }.background(liveSurface, in: RoundedRectangle(cornerRadius: 12))
          } else if !block.cells.isEmpty {
            // One horizontal viewport keeps wide table columns aligned across rows.
            if block.tableHeader {
              ScrollView(.horizontal) {
                VStack(alignment: .leading, spacing: 0) {
                  ForEach(presentation.blocks.filter { $0.tableID == block.tableID }) { row in
                    HStack(alignment: .top, spacing: 12) {
                      ForEach(row.cells.indices, id: \.self) { index in
                        Text(row.cells[index]).font(.subheadline.weight(row.tableHeader ? .semibold : .regular))
                          .accessibilityAddTraits(row.tableHeader ? .isHeader : [])
                          .frame(width: 150, alignment: .leading)
                      }
                    }.padding(10).background(row.tableHeader ? liveSurface : Color.clear)
                      .overlay(alignment: .bottom) { Color.primary.opacity(0.08).frame(height: 0.5) }
                  }
                }
              }.clipShape(RoundedRectangle(cornerRadius: 10))
                .accessibilityIdentifier("markdown-table-" + String(block.id))
            }
          } else {
            HStack(alignment: .top, spacing: 10) {
              if let checked = block.taskChecked {
                Image(systemName: checked ? "checkmark.square.fill" : "square")
                  .foregroundStyle(liveGreen).accessibilityLabel(checked ? "Checked" : "Unchecked")
              } else if let marker = block.marker {
                Text(marker).foregroundStyle(Color(red: 0.40, green: 0.45, blue: 0.42)).frame(minWidth: 16, alignment: .trailing)
              }
              Text(block.text).font(font(block.heading)).lineSpacing(4)
                .accessibilityAddTraits(block.heading == nil ? [] : .isHeader)
                .frame(maxWidth: .infinity, alignment: .leading)
            }.padding(.leading, CGFloat(max(0, block.indentation - 1)) * 14)
              .padding(.leading, block.quoteDepth > 0 ? 12 : 0)
              .overlay(alignment: .leading) {
                if block.quoteDepth > 0 {
                  RoundedRectangle(cornerRadius: 2).fill(liveGreen.opacity(0.45)).frame(width: 3)
                }
              }
              .fixedSize(horizontal: false, vertical: true)
          }
        }
    }
  }
  private func font(_ heading: Int?) -> Font {
    switch heading {
    case 1: .title2.weight(.semibold)
    case 2: .title3.weight(.semibold)
    case .some: .headline
    case nil: .callout
    }
  }
}
