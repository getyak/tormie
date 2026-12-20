import SwiftUI

extension EnvironmentValues {
  @Entry var selectRecordTag: (String) -> Void = { _ in }
}

enum ReadingTypography {
  static let bodyLineSpacing: CGFloat = 5
  static let noteLineSpacing: CGFloat = 3

  static func heading(_ heading: ReadingHeading) -> Font {
    let design: Font.Design = heading.usesLatinSerif ? .serif : .default
    switch heading.level {
    case 1: return .system(.title2, design: design, weight: .semibold)
    case 2: return .system(.title3, design: design, weight: .semibold)
    default: return .headline
    }
  }
}

/// Allow one extra line when it completes a note. Probe through the next line
/// because isTruncated can be false at an explicit newline on iOS.
struct RecordPreviewLines: ViewModifier {
  let limit: Int?
  let omitted: Bool
  @Binding var overflows: Bool

  func body(content: Content) -> some View {
    content
      .lineLimit(limit.map { omitted || overflows ? $0 : $0 + 1 })
      .fixedSize(horizontal: false, vertical: true)
      .frame(maxWidth: .infinity, alignment: .leading)
      .background {
        if let limit, !omitted {
          GeometryReader { geometry in
            content.lineLimit(limit + 2)
              .fixedSize(horizontal: false, vertical: true)
              .frame(width: geometry.size.width, alignment: .leading)
              .backgroundPreferenceValue(Text.LayoutKey.self) { layouts in
                let lines = layouts.reduce(0) { $0 + $1.layout.count }
                let overflow = lines == 0 ? nil : lines > limit + 1
                Color.clear.onChange(of: overflow, initial: true) { _, needsDisclosure in
                  if let needsDisclosure, overflows != needsDisclosure { overflows = needsDisclosure }
                }
              }
          }.hidden().accessibilityHidden(true).allowsHitTesting(false)
        }
      }
  }
}

/// Restrained Markdown reading projection with interactive original hashtags.
struct RecordTaggedText: View {
  let text: String
  var sourceText: String? = nil
  var catalog: [String] = []
  var onTag: ((String) -> Void)? = nil
  var previewLines: Int? = nil
  var omitted = false
  var overflows: Binding<Bool> = .constant(false)
  var proseFont: Font = .body
  @ScaledMetric(relativeTo: .body) private var paragraphGap: CGFloat = 4
  @Environment(\.colorScheme) private var colorScheme
  @ScaledMetric(relativeTo: .body) private var lineSpacing = ReadingTypography.noteLineSpacing
  @Environment(\.selectRecordTag) private var selectTag
  private var presentation: (text: AttributedString, tags: [RecordTagSpan]) {
    var value = previewLines == nil ? RecordMarkdown.cardText(text) : RecordMarkdown.previewText(text)
    for run in value.runs {
      if run[RecordMarkdown.Heading.self] != nil, run.inlinePresentationIntent?.contains(.code) != true {
        value[run.range].font = proseFont.weight(.semibold)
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
      .modifier(RecordPreviewLines(limit: previewLines, omitted: omitted, overflows: overflows))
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
  @Environment(\.interfaceLanguage) private var language
  @Bindable var scope: RecordTagScope
  private func filter(_ title: String, hint: String, id: String, clear: @escaping () -> Void) -> some View {
    Button(action: clear) {
      HStack(spacing: 8) {
        Text(title).font(.subheadline.weight(.medium))
          .multilineTextAlignment(.leading).fixedSize(horizontal: false, vertical: true)
        Image(systemName: "xmark.circle.fill").foregroundStyle(liveGreen.opacity(0.72))
      }
      .foregroundStyle(liveGreen).padding(.horizontal, 12).padding(.vertical, 6)
      .background(liveGreen.opacity(0.09), in: RoundedRectangle(cornerRadius: 14))
      .frame(minHeight: 44).contentShape(Rectangle())
    }.accessibilityHint(hint).accessibilityIdentifier(id)
  }

  @ViewBuilder private var resultCount: some View {
    if let count = scope.total {
      Text(language.text(count == 1 ? .calendarOneNote : .calendarNotes)
        .replacingOccurrences(of: "{n}", with: String(count)))
        .font(.footnote).foregroundStyle(.secondary)
    }
  }

  var body: some View {
    if scope.isActive {
      VStack(alignment: .leading, spacing: 8) {
        let combined = scope.selectedDay != nil && scope.selectedTag != nil
        VStack(alignment: .leading, spacing: 0) {
          if let tag = scope.selectedTag {
            HStack {
              filter(tag, hint: language.text(.notesClearTag), id: "record-tag-clear") {
                Task { await scope.clearTag() }
              }
              Spacer(minLength: 4)
              if combined {
                Button(language.text(.notesAll)) { scope.clear() }
                  .font(.subheadline).foregroundStyle(liveGreen).frame(minHeight: 44)
                  .accessibilityIdentifier("record-filters-clear")
              } else { resultCount }
            }
          }
          if let day = scope.selectedDay {
            let date = day.start.formatted(.dateTime.year().month().day().weekday().locale(Locale(identifier: language.rawValue)))
            HStack {
              filter(date, hint: language.text(.notesClearDate), id: "record-day-clear") {
                Task { await scope.selectDay(nil) }
              }
              Spacer(minLength: 4)
              resultCount
            }
          }
        }
        HStack(spacing: 8) {
          Image(systemName: "magnifyingglass").foregroundStyle(.secondary)
          TextField(language.text(scope.selectedDay == nil ? .notesSearch : .calendarSearch), text: $scope.query).font(.subheadline)
            .textInputAutocapitalization(.never).autocorrectionDisabled()
            .submitLabel(.search).accessibilityIdentifier("record-tag-search")
          if !scope.query.isEmpty {
            Button { scope.query = "" } label: {
              Image(systemName: "xmark.circle.fill").foregroundStyle(.secondary).frame(width: 44, height: 44)
            }.accessibilityLabel(language.text(.notesClear))
          }
        }.padding(.horizontal, 12).frame(minHeight: 44)
          .background(liveSurface, in: RoundedRectangle(cornerRadius: 10))
        if scope.loading {
          ProgressView().accessibilityLabel("Loading notes")
        } else if scope.cachedOnly {
          WorkspaceRetryControl(title: "On this iPhone", symbol: "icloud.slash") {
            Task { await scope.reload() }
          }.accessibilityHint("Retry loading matching notes")
            .accessibilityIdentifier("record-tag-cached")
        } else if scope.error != nil {
          WorkspaceRetryControl(title: "Retry earlier notes") { Task { await scope.loadMore() } }
        }
      }.buttonStyle(.plain).padding(.bottom, 12)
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
