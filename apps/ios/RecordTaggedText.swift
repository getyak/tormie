import SwiftUI

extension EnvironmentValues {
  @Entry var selectRecordTag: (String) -> Void = { _ in }
}

enum ReadingTypography {
  static let bodyLineSpacing: CGFloat = 5

  static func heading(_ heading: ReadingHeading) -> Font {
    let design: Font.Design = heading.usesLatinSerif ? .serif : .default
    switch heading.level {
    case 1: return .system(.title2, design: design, weight: .semibold)
    case 2: return .system(.title3, design: design, weight: .semibold)
    default: return .headline
    }
  }
}

/// Restrained Markdown reading projection with interactive original hashtags.
struct RecordTaggedText: View {
  let text: String
  var sourceText: String? = nil
  var catalog: [String] = []
  var onTag: ((String) -> Void)? = nil
  var collapsedPreview: Bool = false
  var onOverflow: ((Bool) -> Void)? = nil
  var proseFont: Font = .body
  @ScaledMetric(relativeTo: .body) private var paragraphGap: CGFloat = 8
  @Environment(\.colorScheme) private var colorScheme
  @ScaledMetric(relativeTo: .body) private var lineSpacing = ReadingTypography.bodyLineSpacing
  @State private var textHeight: CGFloat = 0
  @State private var probeHeight: CGFloat = 0
  @Environment(\.selectRecordTag) private var selectTag
  private var previewOverflows: Bool? {
    guard collapsedPreview, onOverflow != nil else { return nil }
    return probeHeight > textHeight + 0.5
  }
  private var presentation: (text: AttributedString, tags: [RecordTagSpan]) {
    var value = RecordMarkdown.cardText(text)
    for run in value.runs {
      if let heading = run[RecordMarkdown.Heading.self], run.inlinePresentationIntent?.contains(.code) != true {
        value[run.range].font = ReadingTypography.heading(heading)
      }
    }
    var tags: [RecordTagSpan] = []
    if text.utf8.contains(UInt8(ascii: "#")) {
      let displayed = String(value.characters)
      tags = RecordTags.renderedSpans(original: sourceText ?? text, preview: text, rendered: displayed, catalog: catalog)
      for span in tags {
        guard let source = Range(span.range, in: displayed),
          let start = AttributedString.Index(source.lowerBound, within: value),
          let end = AttributedString.Index(source.upperBound, within: value),
          let url = RecordTags.url(for: span.tag) else { continue }
        value[start..<end].link = url
        value[start..<end].foregroundColor = liveVoiceTint
        // A tag is a control, not tinted prose: light the run so it reads as tappable.
        value[start..<end].backgroundColor = liveVoiceTint.opacity(colorScheme == .dark ? 0.26 : 0.14)
      }
    }
    let gaps = value.runs.filter { $0[RecordMarkdown.ParagraphGap.self] == true }.map(\.range)
    for range in gaps { value[range].lineHeight = .exact(points: paragraphGap) }
    return (value, tags)
  }
  var body: some View {
    let reading = presentation
    let content = Text(reading.text)
      .font(proseFont)
      .lineSpacing(lineSpacing)
      .foregroundStyle(colorScheme == .dark ? Color.primary : liveInk)
    content.tint(liveVoiceTint)
      .multilineTextAlignment(.leading)
      .lineLimit(collapsedPreview ? 6 : nil)
      .fixedSize(horizontal: false, vertical: true)
      .frame(maxWidth: .infinity, alignment: .leading)
      .onGeometryChange(for: CGFloat.self, of: { $0.size.height }) { height in
        if collapsedPreview && onOverflow != nil && textHeight != height { textHeight = height }
      }
      .background(alignment: .topLeading) {
        if collapsedPreview && onOverflow != nil {
          // Measure just one additional line with the actual SwiftUI font,
          // wrapping and paragraph styles. The probe never sizes the card.
          GeometryReader { geometry in
            content.lineLimit(7).fixedSize(horizontal: false, vertical: true)
              .frame(width: geometry.size.width, alignment: .leading)
              .onGeometryChange(for: CGFloat.self, of: { $0.size.height }) { height in
                if probeHeight != height { probeHeight = height }
              }
          }.hidden().accessibilityHidden(true).allowsHitTesting(false)
        }
      }
      .onChange(of: previewOverflows, initial: true) { _, next in
        if let next { onOverflow?(next) }
      }
      .environment(\.openURL, OpenURLAction { url in
        guard let tag = RecordTags.tag(from: url) else {
          return ["https", "http", "mailto"].contains(url.scheme?.lowercased() ?? "") ? .systemAction : .discarded
        }
        (onTag ?? selectTag)(tag)
        return .handled
      })
      .accessibilityActions {
        ForEach(reading.tags, id: \.range.location) { span in
          Button("Filter records by " + span.tag) { (onTag ?? selectTag)(span.tag) }
        }
      }
  }
}

struct RecordTagScopeHeader: View {
  @Bindable var scope: RecordTagScope
  var body: some View {
    if let tag = scope.selectedTag {
      VStack(alignment: .leading, spacing: 8) {
        HStack(alignment: .top, spacing: 12) {
          Button { scope.clear() } label: {
            Image(systemName: "chevron.left").frame(width: 44, height: 44).contentShape(Rectangle())
          }.accessibilityLabel("Back to all records")
            .accessibilityIdentifier("record-tag-back")
          VStack(alignment: .leading, spacing: 3) {
            Text(tag).font(.headline).foregroundStyle(liveGreen)
              .fixedSize(horizontal: false, vertical: true)
              .accessibilityIdentifier("record-tag-title")
            if let count = scope.total {
              Text("\(count) \(count == 1 ? "record" : "records")").font(.caption).foregroundStyle(.secondary)
            }
          }.frame(maxWidth: .infinity, alignment: .leading).padding(.vertical, 10)
        }
        HStack(spacing: 8) {
          Image(systemName: "magnifyingglass").foregroundStyle(.secondary)
          TextField("Search this tag", text: $scope.query).font(.subheadline)
            .textInputAutocapitalization(.never).autocorrectionDisabled()
            .submitLabel(.search).accessibilityIdentifier("record-tag-search")
          if !scope.query.isEmpty {
            Button { scope.query = "" } label: {
              Image(systemName: "xmark.circle.fill").foregroundStyle(.secondary).frame(width: 44, height: 44)
            }.accessibilityLabel("Clear search")
          }
        }.padding(.horizontal, 12).frame(minHeight: 44)
          .background(liveSurface, in: RoundedRectangle(cornerRadius: 10))
        if scope.loading {
          ProgressView().accessibilityLabel("Loading this tag")
        } else if scope.cachedOnly {
          WorkspaceRetryControl(title: "On this iPhone", symbol: "icloud.slash") {
            Task { await scope.reload() }
          }.accessibilityHint("Retry loading all notes in this tag")
            .accessibilityIdentifier("record-tag-cached")
        } else if scope.error != nil {
          WorkspaceRetryControl(title: "Retry earlier notes") { Task { await scope.loadMore() } }
        }
      }.padding(.bottom, 12)
        .task(id: Data(scope.query.utf8)) {
          do { try await Task.sleep(for: .milliseconds(300)) } catch { return }
          // Selecting the tag performs its first request. This task owns only search changes.
          if !scope.query.isEmpty { await scope.reload() }
        }
        .onChange(of: scope.query) { old, next in
          if !old.isEmpty && next.isEmpty { Task { await scope.reload() } }
        }
    }
  }
}
