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
  private static let citationScheme = "tormie-citation"
  let text: String
  let sources: [SourceReference]
  let onSource: ((SourceReference) -> Void)?
  private let allowsTextSelection: Bool
  private let usesSystemAppearance: Bool
  private let fillsWidth: Bool
  @Environment(\.colorScheme) private var colorScheme
  @Environment(\.interfaceLanguage) private var language
  @StateObject private var presentation: MarkdownPresentation
  @Environment(\.dynamicTypeSize) private var proseSize
  @ScaledMetric(relativeTo: .body) private var lineSpacing = ReadingTypography.bodyLineSpacing
  @ScaledMetric(relativeTo: .body) private var paragraphSpacing: CGFloat = 12
  @ScaledMetric(relativeTo: .body) private var listSpacing: CGFloat = 6
  private var darkAppearance: Bool { usesSystemAppearance && colorScheme == .dark }
  private var blockSurface: Color { darkAppearance ? Color(uiColor: .secondarySystemBackground) : liveSurface }
  private var accent: Color { darkAppearance ? Color(red: 0.68, green: 0.83, blue: 0.74) : liveGreen }
  private var annotation: Color { darkAppearance ? .secondary : liveReadingAnnotation }
  init(text: String, sources: [SourceReference] = [], allowsTextSelection: Bool = true,
    usesSystemAppearance: Bool = false, fillsWidth: Bool = true, onSource: ((SourceReference) -> Void)? = nil) {
    self.text = text
    self.sources = sources
    self.allowsTextSelection = allowsTextSelection
    self.usesSystemAppearance = usesSystemAppearance
    self.fillsWidth = fillsWidth
    self.onSource = onSource
    _presentation = StateObject(wrappedValue: MarkdownPresentation(text: text))
  }
  var body: some View {
    Group {
      if allowsTextSelection { blocks.textSelection(.enabled) }
      else { blocks }
    }
      .foregroundStyle(usesSystemAppearance ? Color.primary : liveInk)
      .tint(accent)
      .environment(\.openURL, OpenURLAction { url in
        if url.scheme == Self.citationScheme {
          guard let onSource, let fragment = url.fragment, let target = URL(string: "#" + fragment),
            let reference = SourceReference.resolveCitation(target, in: sources) else { return .discarded }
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
  private func renderedInline(_ content: AttributedString) -> AttributedString {
    var result = content
    for run in content.runs {
      guard let link = run.link, link.scheme == nil else { continue }
      // A source becomes interactive once the completed reply carries its
      // verified version and layer. A streaming mention is just text.
      if onSource != nil, let fragment = link.fragment,
        SourceReference.resolveCitation(link, in: sources) != nil {
        result[run.range].link = URL(string: Self.citationScheme + ":#" + fragment)
      } else {
        result[run.range].link = nil
      }
    }
    return result
  }
  private var blocks: some View {
    let visibleBlocks = presentation.blocks.filter { $0.cells.isEmpty || $0.tableHeader }
    return VStack(alignment: .leading, spacing: 0) {
      ForEach(Array(visibleBlocks.enumerated()), id: \.element.id) { index, block in
        Group {
          if block.isRule {
            Rectangle().fill(accent.opacity(0.16)).frame(height: 1).padding(.vertical, 4)
              .accessibilityLabel(language.text(.iosMdSectionBreak))
          } else if block.isCode {
            VStack(alignment: .leading, spacing: 8) {
              HStack {
                Text(block.codeLanguage?.isEmpty == false ? block.codeLanguage! : language.text(.captureCode))
                  .font(.caption.weight(.medium)).foregroundStyle(annotation)
                Spacer(minLength: 8)
                Button { UIPasteboard.general.string = String(block.text.characters) } label: {
                  Image(systemName: "doc.on.doc").frame(minWidth: 44, minHeight: 44)
                }.buttonStyle(.plain).accessibilityLabel(language.text(.iosMdCopyCode))
              }.padding(.horizontal, 12)
              ScrollView(.horizontal) {
                Text(block.text).font(.system(.callout, design: .monospaced))
                  .fixedSize(horizontal: true, vertical: false).padding(12)
              }.background(blockSurface, in: RoundedRectangle(cornerRadius: 12))
                .accessibilityIdentifier("markdown-code-" + String(block.id))
            }.background(blockSurface, in: RoundedRectangle(cornerRadius: 12))
          } else if !block.cells.isEmpty {
            // One horizontal viewport keeps wide table columns aligned across rows.
            ScrollView(.horizontal) {
              VStack(alignment: .leading, spacing: 0) {
                ForEach(presentation.blocks.filter { $0.tableID == block.tableID }) { row in
                  HStack(alignment: .top, spacing: 12) {
                    ForEach(row.cells.indices, id: \.self) { index in
                      Text(renderedInline(row.cells[index])).font(.subheadline.weight(row.tableHeader ? .semibold : .regular))
                        .accessibilityAddTraits(row.tableHeader ? .isHeader : [])
                        .frame(width: 150, alignment: .leading)
                    }
                  }.padding(10).background(row.tableHeader ? blockSurface : Color.clear)
                    .overlay(alignment: .bottom) { Color.primary.opacity(0.08).frame(height: 0.5) }
                }
              }
            }.clipShape(RoundedRectangle(cornerRadius: 10))
              .accessibilityIdentifier("markdown-table-" + String(block.id))
          } else {
            HStack(alignment: .top, spacing: 10) {
              if let checked = block.taskChecked {
                Image(systemName: checked ? "checkmark.square.fill" : "square")
                  .foregroundStyle(accent).accessibilityLabel(checked ? "Checked" : "Unchecked")
              } else if let marker = block.marker {
                Text(marker).foregroundStyle(annotation).frame(minWidth: 16, alignment: .trailing)
              }
              Text(renderedInline(block.text)).font(font(block)).lineSpacing(lineSpacing)
                .accessibilityAddTraits(block.heading == nil ? [] : .isHeader)
                .frame(maxWidth: fillsWidth ? .infinity : nil, alignment: .leading)
            }.padding(.leading, CGFloat(max(0, block.indentation - 1)) * 14)
              .padding(.leading, block.quoteDepth > 0 ? 12 : 0)
              .overlay(alignment: .leading) {
                if block.quoteDepth > 0 {
                  RoundedRectangle(cornerRadius: 2).fill(accent.opacity(0.45)).frame(width: 3)
                }
              }
              .fixedSize(horizontal: false, vertical: true)
          }
        }.padding(.top, spacing(before: block, after: index > 0 ? visibleBlocks[index - 1] : nil))
      }
    }
  }
  private func spacing(before block: ChatMarkdownBlock, after previous: ChatMarkdownBlock?) -> CGFloat {
    guard let previous else { return 0 }
    if block.heading != nil { return paragraphSpacing + listSpacing }
    if block.marker != nil, previous.marker != nil, block.quoteDepth == previous.quoteDepth {
      return listSpacing
    }
    if block.quoteDepth > 0, block.quoteDepth == previous.quoteDepth { return listSpacing }
    return paragraphSpacing
  }
  private func font(_ block: ChatMarkdownBlock) -> Font {
    guard let level = block.heading else { return .tormieProse(.body, size: proseSize) }
    return ReadingTypography.heading(ReadingHeading(level: level, text: block.text))
  }
}
