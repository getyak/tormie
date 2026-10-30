import SwiftUI
import UIKit

struct LiveRecordRow: View {
  let item: RecordCardItem
  var client: ServiceClient? = nil
  var identity: WorkspaceIdentity? = nil
  var isActive = true
  var onReference: () -> Void
  var onOpen: () -> Void
  var onConversation: () -> Void = {}
  @State private var expanded = false
  @State private var overflows = false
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
          RecordActions(record: record, onReference: onReference, onOpen: onOpen)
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
        if let imageAsset, !expanded {
          HStack(alignment: .top, spacing: 12) {
            originalText
            LiveImagePreview(client: client, identity: identity, asset: imageAsset,
              height: 76, compact: true).frame(width: 96)
          }
        } else { originalText }
      }
      if let imageAsset, record.text.isEmpty || expanded {
        LiveImagePreview(client: client, identity: identity, asset: imageAsset, height: 180)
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
      .onTapGesture { if canExpand || expanded { toggleExpansion() } }
      .contextMenu { RecordActions(record: record, onReference: onReference, onOpen: onOpen) }
      .accessibilityElement(children: .contain)
      .accessibilityIdentifier("record-card-" + record.id)
      .accessibilityAction(named: Text("View original and versions"), onOpen)
      .accessibilityAction(named: Text("Reference in conversation"), onReference)
      .accessibilityAction(named: Text("Copy original")) { UIPasteboard.general.string = record.text }
      .onChange(of: record.version) { _, _ in expanded = false }
  }
  private var originalText: some View {
    ExpandableRecordText(original: record.text, preview: item.preview, expanded: expanded,
      overflows: $overflows)
  }
  private func toggleExpansion() {
    guard canExpand || expanded else { return }
    withAnimation(reduceMotion ? nil : .spring(duration: 0.28, bounce: 0)) { expanded.toggle() }
  }
}

/// Both entrances deliberately offer the same existing operations. Referencing
/// is explicit and creates an unsent exact-version context, never a message.
private struct RecordActions: View {
  let record: ServiceRecord
  let onReference: () -> Void
  let onOpen: () -> Void
  var body: some View {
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
  @State private var width: CGFloat = 0
  @Environment(\.dynamicTypeSize) private var typeSize
  var body: some View {
    Text(expanded ? original : preview.text).font(.body).lineSpacing(3)
      .lineLimit(expanded ? nil : 6)
      .foregroundStyle(liveInk).frame(maxWidth: .infinity, alignment: .leading)
      .onGeometryChange(for: CGFloat.self, of: { $0.size.width }) { next in
        width = next
        measureOverflow()
      }
      .onChange(of: typeSize) { _, _ in measureOverflow() }
      .onChange(of: preview) { _, _ in measureOverflow() }
  }
  private func measureOverflow() {
    guard width > 0 else { return }
    let traits = UITraitCollection(preferredContentSizeCategory: contentSizeCategory)
    let font = UIFont.preferredFont(forTextStyle: .body, compatibleWith: traits)
    let paragraph = NSMutableParagraphStyle()
    paragraph.lineSpacing = 3
    // At most 800 graphemes, and only for a visible row at a new width/type size.
    let height = (preview.text as NSString).boundingRect(
      with: CGSize(width: width, height: .greatestFiniteMagnitude),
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
