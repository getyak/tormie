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
extension AttributedString {
  /// Keep Markdown, tappable tag links and existing typography intact. Bound
  /// the marking work for large transcripts or a single repeated character.
  func markingSearch(_ term: String) -> AttributedString {
    guard !term.isEmpty else { return self }
    var result = self
    let plain = String(characters)
    var start = plain.startIndex
    for _ in 0..<128 {
      guard start < plain.endIndex,
        let match = plain.range(of: term, options: .caseInsensitive, range: start..<plain.endIndex),
        match.upperBound > start, let range = Range(match, in: result) else { break }
      result[range].backgroundColor = liveGreen.opacity(0.19)
      start = match.upperBound
    }
    return result
  }
}

struct RecordTaggedText: View {
  enum Layout {
    case reader
    case card(lineLimit: Int?)

    var lineLimit: Int? {
      if case .card(let limit) = self { return limit }
      return nil
    }
  }

  let text: String
  var sourceText: String? = nil
  var catalog: [String] = []
  var onTag: ((String) -> Void)? = nil
  var searchTerm: String = ""
  var layout: Layout = .reader
  var omitted = false
  var overflows: Binding<Bool> = .constant(false)
  var proseFont: Font = .body
  @Environment(\.dynamicTypeSize) private var proseSize
  private var readingFont: Font {
    if proseFont == .body { return .tormieProse(.body, size: proseSize) }
    if proseFont == .subheadline { return .tormieProse(.subheadline, size: proseSize) }
    return proseFont
  }
  @ScaledMetric(relativeTo: .body) private var paragraphGap: CGFloat = 4
  @Environment(\.colorScheme) private var colorScheme
  @ScaledMetric(relativeTo: .body) private var lineSpacing = ReadingTypography.noteLineSpacing
  @Environment(\.selectRecordTag) private var selectTag
  private var presentation: (text: AttributedString, tags: [RecordTagSpan]) {
    // Expanding a card removes its line limit without moving visible paragraphs.
    var value: AttributedString
    switch layout {
    case .card: value = RecordMarkdown.previewText(text)
    case .reader: value = RecordMarkdown.cardText(text)
    }
    for run in value.runs {
      if run[RecordMarkdown.Heading.self] != nil, run.inlinePresentationIntent?.contains(.code) != true {
        value[run.range].font = readingFont.weight(.semibold)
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
    return (value.markingSearch(searchTerm), tags)
  }
  var body: some View {
    let reading = presentation
    let content = Text(reading.text)
      .font(readingFont)
      .lineSpacing(lineSpacing)
      .foregroundStyle(colorScheme == .dark ? Color.primary : liveInk)
    content.tint(liveVoiceTint)
      .multilineTextAlignment(.leading)
      .modifier(RecordPreviewLines(limit: layout.lineLimit, omitted: omitted, overflows: overflows))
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

extension NoteMediaKind {
  func title(_ language: InterfaceLanguage) -> String {
    switch self {
    case .all: language.text(.notesAllTypes)
    case .text: language.text(.notesTypeText)
    case .photo: language.text(.notesTypePhoto)
    case .audio: language.text(.notesTypeAudio)
    case .video: language.text(.notesTypeVideo)
    }
  }
}

enum NoteDisplayPreference {
  static let showReplies = "notes.showAgentReplies"
}

struct NoteViewOptions: View {
  @AppStorage(NoteDisplayPreference.showReplies) private var showReplies = true
  let scope: RecordTagScope
  @Environment(\.interfaceLanguage) private var language
  @Environment(\.dismiss) private var dismiss
  @Environment(\.dynamicTypeSize) private var typeSize

  var body: some View {
    ViewThatFits(in: .vertical) {
      options.fixedSize(horizontal: false, vertical: true)
      ScrollView { options }
    }
    .frame(idealWidth: typeSize.isAccessibilitySize ? 340 : 284)
    .tint(liveGreen)
  }

  private var options: some View {
    VStack(alignment: .leading, spacing: 0) {
      ForEach(NoteMediaKind.allCases) { kind in
        let selected = kind == scope.kind
        Button {
          dismiss()
          if !selected { Task { await scope.setKind(kind) } }
        } label: {
          HStack(spacing: 12) {
            Image(systemName: kind.symbol).frame(width: 22)
              .foregroundStyle(selected ? liveGreen : .secondary)
            Text(kind.title(language)).multilineTextAlignment(.leading)
            Spacer(minLength: 0)
            if selected { Image(systemName: "checkmark").font(.subheadline.weight(.semibold)) }
          }
          .font(.body.weight(selected ? .semibold : .regular))
          .foregroundStyle(selected ? liveGreen : .primary)
          .padding(.horizontal, 10).padding(.vertical, 6)
          .frame(maxWidth: .infinity, minHeight: 44).contentShape(Rectangle())
        }.buttonStyle(TormiePressStyle())
          .accessibilityAddTraits(selected ? .isSelected : [])
          .accessibilityIdentifier("notes-type-" + kind.rawValue.lowercased().replacingOccurrences(of: " ", with: "-"))
      }
      Divider().padding(.vertical, 8)
      Text(language.text(.notesSortDate)).font(.footnote.weight(.medium))
        .foregroundStyle(.secondary).padding(.horizontal, 10).padding(.bottom, 6)
      let layout = typeSize >= .xxLarge ? AnyLayout(VStackLayout(spacing: 2)) : AnyLayout(HStackLayout(spacing: 2))
      layout {
        orderButton(oldest: false)
        orderButton(oldest: true)
      }
      .padding(3).background(Color(uiColor: .quaternarySystemFill), in: RoundedRectangle(cornerRadius: 15))
      .padding(.horizontal, 3)
      Divider().padding(.vertical, 8)
      Toggle(language.text(.notesShowReplies), isOn: $showReplies)
        .padding(.horizontal, 10).frame(minHeight: 44)
        .accessibilityIdentifier("notes-show-replies")
    }.padding(.horizontal, 12).padding(.top, 10).padding(.bottom, 14)
  }

  private func orderButton(oldest: Bool) -> some View {
    let selected = scope.oldestFirst == oldest
    return Button {
      dismiss()
      if !selected { Task { await scope.setOldestFirst(oldest) } }
    } label: {
      HStack(spacing: 5) {
        Image(systemName: oldest ? "arrow.up" : "arrow.down").font(.caption.weight(.medium))
        Text(language.text(oldest ? .notesOrderOldest : .notesOrderNewest))
      }
      .font(.subheadline.weight(selected ? .semibold : .medium))
      .frame(maxWidth: .infinity, minHeight: 44)
      .foregroundStyle(selected ? liveGreen : .primary)
      .background(selected ? Color(uiColor: .systemBackground) : .clear, in: RoundedRectangle(cornerRadius: 12))
      .contentShape(Rectangle())
    }.buttonStyle(TormiePressStyle())
      .accessibilityLabel(language.text(oldest ? .notesOldest : .notesNewest))
      .accessibilityAddTraits(selected ? .isSelected : [])
      .accessibilityIdentifier(oldest ? "notes-sort-oldest" : "notes-sort-newest")
  }
}

struct RecordTagScopeHeader: View {
  @Environment(\.interfaceLanguage) private var language
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  let scope: RecordTagScope
  @State private var showProgress = false

  private func filter(_ title: String, hint: String, id: String, clear: @escaping () -> Void) -> some View {
    Button(action: clear) {
      HStack(spacing: 6) {
        Text(title).font(.subheadline.weight(.medium)).multilineTextAlignment(.leading)
        Image(systemName: "xmark").font(.caption2.weight(.semibold))
      }
      .foregroundStyle(liveGreen).padding(.horizontal, 10).padding(.vertical, 6)
      .background(liveGreen.opacity(0.09), in: RoundedRectangle(cornerRadius: 12))
      .frame(minWidth: 44, minHeight: 44).contentShape(Rectangle())
    }.accessibilityLabel(title).accessibilityHint(hint).accessibilityIdentifier(id)
      .transition(.opacity)
  }

  private func dayLabel(_ date: Date) -> String {
    let format: Date.FormatStyle = Calendar.current.isDate(date, equalTo: .now, toGranularity: .year)
      ? .dateTime.month().day() : .dateTime.year().month().day()
    return date.formatted(format.locale(Locale(identifier: language.rawValue)))
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 4) {
      FilterRows {
        if let day = scope.selectedDay {
          filter(dayLabel(day.start), hint: language.text(.notesClearDate), id: "record-day-clear") {
            Task { await scope.selectDay(nil) }
          }
        }
        if let tag = scope.selectedTag {
          filter(tag, hint: language.text(.notesClearTag), id: "record-tag-clear") {
            Task { await scope.clearTag() }
          }
        }
        if scope.kind != .all {
          filter(scope.kind.title(language), hint: language.text(.notesClearType), id: "record-type-clear") {
            Task { await scope.setKind(.all) }
          }
        }
        if scope.filterCount > 1 {
          Button { Task { await scope.clearFilters() } } label: {
            Text(language.text(.notesClearFilters)).frame(minWidth: 44, minHeight: 44).contentShape(Rectangle())
          }.foregroundStyle(liveGreen)
            .accessibilityIdentifier("record-filters-clear")
        }
        if scope.oldestFirst {
          Button { Task { await scope.setOldestFirst(false) } } label: {
            HStack(spacing: 4) {
              Image(systemName: "arrow.up").font(.caption)
              Text(language.text(.notesOrderOldest))
            }.foregroundStyle(.secondary).frame(minWidth: 44, minHeight: 44).contentShape(Rectangle())
          }.accessibilityLabel(language.text(.notesOldest)).accessibilityHint(language.text(.notesNewest))
            .accessibilityIdentifier("record-sort-reset")
        }
      }.font(.subheadline)
        .animation(reduceMotion ? nil : .smooth(duration: 0.2), value: scope.scopeKey)
      if scope.cachedOnly && !scope.loading {
        WorkspaceRetryControl(title: language.text(.iosSearchOnDevice), symbol: "icloud.slash") {
          Task { await scope.reload() }
        }.accessibilityHint(language.text(.iosTagRetryLoadHint)).accessibilityIdentifier("record-tag-cached")
      }
    }.buttonStyle(.plain).frame(maxWidth: .infinity, alignment: .leading)
      .accessibilityElement(children: .contain)
      .task(id: scope.loading) {
        showProgress = false
        guard scope.loading else { return }
        do { try await Task.sleep(for: .milliseconds(240)) } catch { return }
        showProgress = true
      }
      .overlay(alignment: .bottom) {
        if showProgress && scope.loading && scope.nextCursor == nil {
          ProgressView().progressViewStyle(.linear).tint(liveGreen).accessibilityLabel(language.text(.iosTagLoadingNotes))
        }
      }
  }
}
