import SwiftUI

struct AssistantMarkdown: View {
  let text: String
  @State private var blocks: [ChatMarkdownBlock] = []
  @State private var renderedText = ""
  var body: some View {
    VStack(alignment: .leading, spacing: 12) {
      if renderedText != text { Text(text).font(.body).lineSpacing(4) }
      else {
        ForEach(blocks) { block in
          if block.isCode {
            VStack(alignment: .leading, spacing: 8) {
              if let language = block.codeLanguage, !language.isEmpty {
                Text(language).font(.caption).foregroundStyle(.secondary)
              }
              ScrollView(.horizontal) {
                Text(block.text).font(.system(.callout, design: .monospaced))
                  .fixedSize(horizontal: true, vertical: false).padding(12)
              }.background(liveSurface, in: RoundedRectangle(cornerRadius: 12))
            }
          } else if !block.cells.isEmpty {
            // One horizontal viewport keeps wide table columns aligned across rows.
            if block.tableHeader {
              ScrollView(.horizontal) {
                VStack(alignment: .leading, spacing: 0) {
                  ForEach(blocks.filter { $0.tableID == block.tableID }) { row in
                    HStack(alignment: .top, spacing: 12) {
                      ForEach(row.cells.indices, id: \.self) { index in
                        Text(row.cells[index]).font(.subheadline.weight(row.tableHeader ? .semibold : .regular))
                          .frame(width: 150, alignment: .leading)
                      }
                    }.padding(10).background(row.tableHeader ? liveSurface : Color.clear)
                  }
                }
              }.clipShape(RoundedRectangle(cornerRadius: 10))
            }
          } else {
            HStack(alignment: .top, spacing: 10) {
              if block.quoteDepth > 0 { RoundedRectangle(cornerRadius: 2).fill(liveGreen.opacity(0.4)).frame(width: 3) }
              if let marker = block.marker { Text(marker).foregroundStyle(.secondary).frame(minWidth: 16, alignment: .trailing) }
              Text(block.text).font(font(block.heading)).lineSpacing(4)
                .frame(maxWidth: .infinity, alignment: .leading)
            }.padding(.leading, CGFloat(max(0, block.indentation - 1)) * 14)
              .fixedSize(horizontal: false, vertical: true)
          }
        }
      }
    }.foregroundStyle(liveInk).tint(liveGreen).textSelection(.enabled)
      .task(id: text) {
        let input = text
        let parsed = await Task.detached(priority: .userInitiated) { ChatMarkdown.parse(input) }.value
        guard !Task.isCancelled else { return }
        blocks = parsed; renderedText = input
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
