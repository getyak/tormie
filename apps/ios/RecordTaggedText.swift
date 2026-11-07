import SwiftUI

extension EnvironmentValues {
  @Entry var selectRecordTag: (String) -> Void = { _ in }
}

/// Plain original text with only its hashtag ranges made interactive. No HTML or Markdown parsing.
struct RecordTaggedText: View {
  let text: String
  var sourceText: String? = nil
  var catalog: [String] = []
  var onTag: ((String) -> Void)? = nil
  @Environment(\.selectRecordTag) private var selectTag
  private var attributed: AttributedString {
    var value = AttributedString(text)
    for span in RecordTags.visibleSpans(original: sourceText ?? text, displayed: text, catalog: catalog) {
      guard let source = Range(span.range, in: text),
        let start = AttributedString.Index(source.lowerBound, within: value),
        let end = AttributedString.Index(source.upperBound, within: value),
        let url = RecordTags.url(for: span.tag) else { continue }
      value[start..<end].link = url
      value[start..<end].foregroundColor = liveGreen
    }
    return value
  }
  var body: some View {
    Text(attributed).tint(liveGreen)
      .environment(\.openURL, OpenURLAction { url in
        guard let tag = RecordTags.tag(from: url) else { return .discarded }
        (onTag ?? selectTag)(tag)
        return .handled
      })
      .accessibilityActions {
        ForEach(RecordTags.visibleSpans(original: sourceText ?? text, displayed: text, catalog: catalog), id: \.range.location) { span in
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
            Image(systemName: "chevron.left").frame(width: 32, height: 44)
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
          Button("Clear") { scope.clear() }.font(.subheadline).frame(minHeight: 44)
            .accessibilityIdentifier("record-tag-clear")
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
          .background(Color(.secondarySystemBackground), in: RoundedRectangle(cornerRadius: 10))
        if scope.loading {
          HStack(spacing: 8) { ProgressView(); Text("Loading this tag…").font(.caption).foregroundStyle(.secondary) }
        } else if scope.cachedOnly {
          Text(scope.error ?? "Cached records only. Connect to load the full tag.")
            .font(.caption).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
            .accessibilityIdentifier("record-tag-cached")
          Button("Try again") { Task { await scope.reload() } }.font(.caption).frame(minHeight: 44)
        } else if let error = scope.error {
          Text(error).font(.caption).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
          Button("Try again") { Task { await scope.loadMore() } }.font(.caption).frame(minHeight: 44)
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
