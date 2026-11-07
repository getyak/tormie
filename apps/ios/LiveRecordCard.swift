import SwiftUI
import UIKit

struct LiveRecordRow: View {
  let item: RecordCardItem
  var client: ServiceClient? = nil
  var identity: WorkspaceIdentity? = nil
  var isActive = true
  var onReference: () -> Void
  var onOpen: () -> Void
  var onEdit: () -> Void = {}
  var onConversation: () -> Void = {}
  @State private var expanded = false
  @State private var overflows = false
  @State private var tagActivatedAt = -Double.infinity
  @State private var longPressedAt = -Double.infinity
  @Environment(\.selectRecordTag) private var selectTag
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  private var record: ServiceRecord { item.record }
  private var canExpand: Bool { overflows || item.preview.hasOmittedText }
  private var imageAsset: ServiceAsset? {
    record.assets?.first { $0.mimeType?.lowercased().hasPrefix("image/") == true }
  }
  private var attachmentName: String {
    if let assets = record.assets, let first = assets.first {
      let name = first.filename ?? "Original attachment"
      return assets.count > 1 ? name + " · \(assets.count) attachments" : name
    }
    switch record.kind {
    case "audio": return "Original audio"
    case "image", "photo": return "Original photo"
    case "video": return "Original video"
    default: return "Original file"
    }
  }
  private var attachmentSymbol: String {
    switch record.kind {
    case "audio": "mic"
    case "image", "photo": "photo"
    case "video": "video"
    default: "paperclip"
    }
  }
  var body: some View {
    VStack(alignment: .leading, spacing: 6) {
      HStack(spacing: 8) {
        if let date = item.capturedDate {
          Text(date, style: .time).monospacedDigit()
        } else { Text("Time unavailable") }
        Spacer(minLength: 0)
        if record.bodyIsDerivedTranscript { Text("Derived transcript") }
        Menu {
          RecordActions(record: record, onReference: onReference, onOpen: onOpen, onEdit: onEdit)
        } label: {
          Image(systemName: "ellipsis").font(.system(size: 13, weight: .semibold))
            .foregroundStyle(.secondary).frame(width: 44, height: 44)
            .contentShape(Rectangle())
        }.buttonStyle(.borderless).tint(liveInk)
          .accessibilityLabel("More record actions")
          .accessibilityIdentifier("record-more-" + record.id)
          .padding(.trailing, -10)
      }.font(.caption2).foregroundStyle(.secondary)
      if !record.text.isEmpty {
        if let imageAsset {
          HStack(alignment: .top, spacing: 12) {
            originalText
            LiveImagePreview(client: client, identity: identity, asset: imageAsset,
              height: 76, compact: true, opensViewer: true).frame(width: 96)
          }
        } else { originalText }
      }
      if let imageAsset, record.text.isEmpty {
        LiveImagePreview(client: client, identity: identity, asset: imageAsset, height: 340, adaptive: true, opensViewer: true)
      }
      if imageAsset == nil, record.kind != "text" || !(record.assets ?? []).isEmpty {
        Label(attachmentName, systemImage: attachmentSymbol)
          .font(record.text.isEmpty ? .body : .caption).foregroundStyle(.secondary)
          .lineLimit(2).frame(maxWidth: .infinity, alignment: .leading)
      }
      if canExpand || expanded {
        Button(expanded ? "Collapse" : "Show More", action: toggleExpansion)
          .font(.subheadline).foregroundStyle(liveGreen)
          .frame(minHeight: 44, alignment: .leading)
          .buttonStyle(TormiePressStyle())
          .accessibilityIdentifier("record-expand-" + record.id)
      }
    }.foregroundStyle(liveInk).padding(.horizontal, 14).padding(.top, 2).padding(.bottom, 12)
      .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
      .background(Color(red: 0.969, green: 0.969, blue: 0.961), in: RoundedRectangle(cornerRadius: 16))
      .overlay {
        RoundedRectangle(cornerRadius: 16)
          .stroke(Color(red: 0.90, green: 0.90, blue: 0.89), lineWidth: 0.5)
      }.contentShape(RoundedRectangle(cornerRadius: 16))
      .background(RecordSwipePriority(recordID: record.id, isActive: isActive,
        onConversation: onConversation))
      .simultaneousGesture(TapGesture(count: 2).onEnded { handleCardTap(editing: true) }
        .exclusively(before: TapGesture(count: 1).onEnded { handleCardTap(editing: false) }))
      .highPriorityGesture(LongPressGesture(minimumDuration: 0.35, maximumDistance: 12).onEnded { _ in
        guard isActive, ProcessInfo.processInfo.systemUptime - tagActivatedAt > 0.6 else { return }
        longPressedAt = ProcessInfo.processInfo.systemUptime
        setExpansion(true)
      })
      .accessibilityElement(children: .contain)
      .accessibilityIdentifier("record-card-" + record.id)
      .accessibilityAction(named: Text("Expand record")) { setExpansion(true) }
      .accessibilityAction(named: Text("Edit record"), onEdit)
      .accessibilityAction(named: Text("View original and versions"), onOpen)
      .accessibilityAction(named: Text("Reference in conversation"), onReference)
      .accessibilityAction(named: Text("Copy original")) { UIPasteboard.general.string = record.text }
      .onChange(of: record.version) { _, _ in expanded = false }
  }
  private var originalText: some View {
    ExpandableRecordText(original: item.displayText, preview: item.preview, expanded: expanded,
      overflows: $overflows, catalog: record.tags ?? [], onTag: { tag in
        tagActivatedAt = ProcessInfo.processInfo.systemUptime
        selectTag(tag)
      })
  }
  private func handleCardTap(editing: Bool) {
    let attemptedAt = ProcessInfo.processInfo.systemUptime
    Task { @MainActor in
      // Native Text delivers link activation independently. Let it finish before
      // considering the enclosing card gesture; a tag never expands or edits.
      try? await Task.sleep(for: .milliseconds(30))
      guard isActive, attemptedAt - tagActivatedAt > 0.6, attemptedAt - longPressedAt > 0.6 else { return }
      if editing { onEdit() }
      else if canExpand || expanded { toggleExpansion() }
    }
  }
  private func toggleExpansion() {
    guard ProcessInfo.processInfo.systemUptime - longPressedAt > 0.6 else { return }
    setExpansion(!expanded)
  }
  private func setExpansion(_ next: Bool) {
    guard canExpand || expanded, expanded != next else { return }
    // List performs one measured height update. Interpolating a full Unicode
    // paragraph at every spring frame causes repeated text layout and cell work.
    var transaction = Transaction(animation: nil)
    transaction.disablesAnimations = true
    withTransaction(transaction) { expanded = next }
  }
}

/// The explicit menu retains the existing operations. Referencing
/// is explicit and creates an unsent exact-version context, never a message.
private struct RecordActions: View {
  let record: ServiceRecord
  let onReference: () -> Void
  let onOpen: () -> Void
  let onEdit: () -> Void
  var body: some View {
    Button("Edit record", systemImage: "square.and.pencil", action: onEdit)
    Button("View original and versions", systemImage: "doc.text", action: onOpen)
    Button("Reference in conversation", systemImage: "quote.bubble", action: onReference)
    Button("Copy original", systemImage: "doc.on.doc") { UIPasteboard.general.string = record.text }
  }
}

private struct ExpandableRecordText: View {
  let original: String
  let preview: RecordTextPreview
  let expanded: Bool
  @Binding var overflows: Bool
  var catalog: [String]
  var onTag: (String) -> Void
  @State private var width: CGFloat = 0
  @Environment(\.dynamicTypeSize) private var typeSize
  var body: some View {
    RecordTaggedText(text: expanded ? original : preview.text, sourceText: original, catalog: catalog, onTag: onTag)
      .font(.body).lineSpacing(3)
      .lineLimit(expanded ? nil : 6)
      .fixedSize(horizontal: false, vertical: true)
      .foregroundStyle(liveInk).frame(maxWidth: .infinity, alignment: .leading)
      .onGeometryChange(for: CGFloat.self, of: { $0.size.width }) { next in
        width = next
        measureOverflow()
      }
      .onChange(of: typeSize) { _, _ in measureOverflow() }
      .onChange(of: preview) { _, _ in measureOverflow() }
  }
  private func measureOverflow() {
    guard width > 0, !expanded else { return }
    if preview.hasOmittedText { if !overflows { overflows = true }; return }
    let traits = UITraitCollection(preferredContentSizeCategory: contentSizeCategory)
    let font = UIFont.preferredFont(forTextStyle: .body, compatibleWith: traits)
    let paragraph = NSMutableParagraphStyle()
    paragraph.lineSpacing = 3
    // Measure only a seventh line to detect six-line overflow. Long text
    // already has an omission flag; neither path lays out a full original here.
    let height = (preview.text as NSString).boundingRect(
      with: CGSize(width: width, height: font.lineHeight * 7 + 3 * 6),
      options: [.usesLineFragmentOrigin, .usesFontLeading],
      attributes: [.font: font, .paragraphStyle: paragraph], context: nil).height
    let next = preview.hasOmittedText || height > font.lineHeight * 6 + 3 * 5 + 0.5
    if overflows != next { overflows = next }
  }
  private var contentSizeCategory: UIContentSizeCategory {
    switch typeSize {
    case .xSmall: .extraSmall
    case .small: .small
    case .medium: .medium
    case .large: .large
    case .xLarge: .extraLarge
    case .xxLarge: .extraExtraLarge
    case .xxxLarge: .extraExtraExtraLarge
    case .accessibility1: .accessibilityMedium
    case .accessibility2: .accessibilityLarge
    case .accessibility3: .accessibilityExtraLarge
    case .accessibility4: .accessibilityExtraExtraLarge
    case .accessibility5: .accessibilityExtraExtraExtraLarge
    @unknown default: .large
    }
  }
}
