import SwiftUI
import UIKit

@MainActor private final class MarkdownPresentation: ObservableObject {
  @Published var blocks: [ChatMarkdownBlock]
  var renderedText: String
  init(text: String) { blocks = ChatMarkdown.document(text); renderedText = text }
}

struct AssistantMarkdown: View {
  let text: String
  @StateObject private var presentation: MarkdownPresentation
  init(text: String) {
    self.text = text
    _presentation = StateObject(wrappedValue: MarkdownPresentation(text: text))
  }
  var body: some View {
    VStack(alignment: .leading, spacing: 12) {
        ForEach(presentation.blocks) { block in
          if block.isRule {
            Rectangle().fill(liveGreen.opacity(0.16)).frame(height: 1).padding(.vertical, 4)
              .accessibilityLabel("Section break")
          } else if block.isCode {
            VStack(alignment: .leading, spacing: 8) {
              HStack {
                Text(block.codeLanguage?.isEmpty == false ? block.codeLanguage! : "Code")
                  .font(.caption.weight(.medium)).foregroundStyle(.secondary)
                Spacer(minLength: 8)
                Button { UIPasteboard.general.string = String(block.text.characters) } label: {
                  Image(systemName: "doc.on.doc").frame(minWidth: 44, minHeight: 44)
                }.buttonStyle(.plain).accessibilityLabel("Copy code")
              }.padding(.horizontal, 12)
              ScrollView(.horizontal) {
                Text(block.text).font(.system(.callout, design: .monospaced))
                  .fixedSize(horizontal: true, vertical: false).padding(12)
              }.background(liveSurface, in: RoundedRectangle(cornerRadius: 12))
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
                          .frame(width: 150, alignment: .leading)
                      }
                    }.padding(10).background(row.tableHeader ? liveSurface : Color.clear)
                      .overlay(alignment: .bottom) { Color.primary.opacity(0.08).frame(height: 0.5) }
                  }
                }
              }.clipShape(RoundedRectangle(cornerRadius: 10))
            }
          } else {
            HStack(alignment: .top, spacing: 10) {
              if let checked = block.taskChecked {
                Image(systemName: checked ? "checkmark.square.fill" : "square")
                  .foregroundStyle(liveGreen).accessibilityLabel(checked ? "Checked" : "Unchecked")
              } else if let marker = block.marker {
                Text(marker).foregroundStyle(.secondary).frame(minWidth: 16, alignment: .trailing)
              }
              Text(block.text).font(font(block.heading)).lineSpacing(4)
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
    }.foregroundStyle(liveInk).tint(liveGreen).textSelection(.enabled)
      .task(id: text) {
        guard presentation.renderedText != text else { return }
        let input = text
        let parsed = await Task.detached(priority: .userInitiated) { ChatMarkdown.document(input) }.value
        guard !Task.isCancelled else { return }
        presentation.renderedText = input
        presentation.blocks = parsed
      }
  }
  private func font(_ heading: Int?) -> Font {
    switch heading {
    case 1: .title2.weight(.semibold)
    case 2: .title3.weight(.semibold)
    case .some: .headline
    case nil: .body
    }
  }
}
