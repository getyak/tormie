import SwiftUI
import UIKit

private let recordMetadataInk = Color.secondary

struct LiveRecordRow: View {
  let item: RecordCardItem
  var client: ServiceClient? = nil
  var identity: WorkspaceIdentity? = nil
  var isActive = true
  var onReference: () -> Void
  var onOpen: () -> Void
  var onEdit: () -> Void = {}
  var onFocus: () -> Void = {}
  var onRetryTranscription: ((UUID) async -> Bool)? = nil
  var transcriptionState: SavedVoiceTextState = .idle
  var showsFullText = false
  @State private var expanded = false
  @State private var overflows = false
  @State private var longPressedAt = -Double.infinity
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @Environment(\.timeZone) private var timeZone
  @Environment(\.colorScheme) private var colorScheme
  private var record: ServiceRecord { item.record }
  private var canExpand: Bool { overflows || item.preview.hasOmittedText }
  private var imageAsset: ServiceAsset? {
    record.assets?.first { $0.mimeType?.lowercased().hasPrefix("image/") == true }
  }
  private var audioAsset: ServiceAsset? { record.assets?.first { $0.mimeType?.lowercased().hasPrefix("audio/") == true } }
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
        VStack(alignment: .leading, spacing: 4) {
          if let date = item.capturedDate {
            Text(RecordTimestamp.cardLabel(date, timeZone: timeZone))
              .monospacedDigit().fixedSize(horizontal: false, vertical: true)
              .accessibilityLabel(Text(date, format: .dateTime.year().month(.wide).day().hour().minute()))
          } else { Text("Time unavailable") }
        }.accessibilityIdentifier("record-timestamp-" + record.id)
        Spacer(minLength: 0)
        if !showsFullText {
        Button(action: focus) {
          Image(systemName: "ellipsis").font(.system(size: 13, weight: .semibold))
            .foregroundStyle(recordMetadataInk).frame(width: 44, height: 44)
            .contentShape(Rectangle())
        }.buttonStyle(.borderless).tint(liveInk)
          .accessibilityLabel("More record actions")
          .accessibilityIdentifier("record-more-" + record.id)
          .padding(.trailing, -10)
        }
      }.font(.caption2).foregroundStyle(recordMetadataInk)
      recordContent
      if !showsFullText && (canExpand || expanded) {
        Button(expanded ? "Collapse" : "Show More") { setExpansion(!expanded) }
          .font(.subheadline).foregroundStyle(liveGreen)
          .frame(minHeight: 44, alignment: .leading)
          .buttonStyle(TormiePressStyle())
          .accessibilityIdentifier("record-expand-" + record.id)
      }
    }.foregroundStyle(.primary).padding(.horizontal, 14).padding(.top, 2).padding(.bottom, 12)
      .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
      .background(colorScheme == .dark ? Color(.secondarySystemBackground) : Color(red: 0.969, green: 0.969, blue: 0.961), in: RoundedRectangle(cornerRadius: 16))
      .overlay {
        RoundedRectangle(cornerRadius: 16)
          .stroke(Color(red: 0.90, green: 0.90, blue: 0.89), lineWidth: 0.5)
      }.contentShape(RoundedRectangle(cornerRadius: 16))
      .background(RecordSwipePriority(recordID: record.id, isActive: isActive))
      .accessibilityElement(children: .contain)
      .accessibilityIdentifier((showsFullText ? "focused-record-card-" : "record-card-") + record.id)
      .accessibilityAction(named: Text("Show record actions"), focus)
      .accessibilityAction(named: Text("Expand record")) { setExpansion(true) }
      .accessibilityAction(named: Text("Edit record"), onEdit)
      .accessibilityAction(named: Text("View original and versions"), onOpen)
      .accessibilityAction(named: Text("Reference in conversation"), onReference)
      .accessibilityAction(named: Text("Copy original")) { UIPasteboard.general.string = record.text }
      .highPriorityGesture(LongPressGesture(minimumDuration: 0.4, maximumDistance: 12).onEnded { _ in
        guard isActive, !showsFullText else { return }
        focus()
      }, including: showsFullText ? .none : .all)
      .onChange(of: record.version) { _, _ in
        expanded = false
      }
  }
  // Content leads; original audio and recovery remain directly reachable.
  private var recordContent: some View {
    VStack(alignment: .leading, spacing: 6) {
      if let audioAsset {
        if !record.text.isEmpty { originalText.padding(.bottom, 4) }
        ChatAudioPlayer(client: client, asset: audioAsset, owner: identity, durationHint: record.meta?.audioDurationSeconds, compact: true)
        if record.meta?.transcriptionFailed == true {
          transcriptionRecovery
        }
      } else if !record.text.isEmpty {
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
      if audioAsset == nil && imageAsset == nil && (record.kind != "text" || !(record.assets ?? []).isEmpty) {
        Label(attachmentName, systemImage: attachmentSymbol)
          .font(record.text.isEmpty ? .body : .caption).foregroundStyle(.secondary)
          .lineLimit(2).frame(maxWidth: .infinity, alignment: .leading)
      }
    }
  }
  @ViewBuilder private var originalText: some View {
    if showsFullText {
      Text(item.displayText).font(.body).lineSpacing(4)
        .fixedSize(horizontal: false, vertical: true).textSelection(.enabled)
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityIdentifier("record-full-text")
    } else {
    ExpandableRecordText(original: item.displayText, preview: item.preview, expanded: expanded,
      overflows: $overflows)
      // Only reading text waits for double-tap recognition. Sibling buttons,
      // menus and image previews retain their own native press/tap handling.
      .contentShape(Rectangle())
      .gesture(TapGesture(count: 2).onEnded {
        if ProcessInfo.processInfo.systemUptime - longPressedAt > 0.6 { onEdit() }
      }.exclusively(before: TapGesture(count: 1).onEnded {
          if canExpand || expanded { toggleExpansion() }
        }))
    }
  }
  private func focus() {
    guard !showsFullText else { return }
    longPressedAt = ProcessInfo.processInfo.systemUptime
    onFocus()
  }
  private var transcriptionRecovery: some View {
    VStack(alignment: .leading, spacing: 0) {
      HStack(spacing: 8) {
        Image(systemName: "text.bubble").foregroundStyle(.secondary)
        Text(transcriptionState == .inProgress ? "Turning audio into text…" : "Audio saved. Text unavailable.")
          .foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
        Spacer(minLength: 0)
        if transcriptionState == .inProgress { ProgressView().controlSize(.small) }
        else {
          Button("Retry", systemImage: "arrow.clockwise") {
            guard let onRetryTranscription else { onOpen(); return }
            Task { @MainActor in
              _ = await onRetryTranscription(UUID())
            }
          }.labelStyle(.iconOnly).frame(width: 44, height: 44)
            .accessibilityLabel("Retry speech to text with Doubao")
            .accessibilityIdentifier("record-retry-transcription")
        }
      }.font(.caption).frame(minHeight: 44)
      if transcriptionState == .failed {
        Text("Couldn’t get the text. Your audio is safe; try again when connected.")
          .font(.caption).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
      }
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
struct FocusedRecordView: View {
  let item: RecordCardItem
  let client: ServiceClient?
  let identity: WorkspaceIdentity?
  let onClose: () -> Void
  let onReference: () -> Void
  let onOpen: () -> Void
  let onEdit: () -> Void
  let onRetryTranscription: ((UUID) async -> Bool)?
  var transcriptionState: SavedVoiceTextState = .idle
  var onShare: (RecordSharePayload) -> Void
  @Environment(\.accessibilityReduceTransparency) private var reduceTransparency
  @Environment(\.dynamicTypeSize) private var typeSize
  @State private var copied = false
  @State private var contentHeight: CGFloat = 200
  @State private var sharing = false
  @State private var shareError: String?
  @State private var shareTask: Task<Void, Never>?
  @AccessibilityFocusState private var closeFocused: Bool
  var body: some View {
    GeometryReader { geometry in
      ZStack {
        Rectangle().fill(reduceTransparency ? AnyShapeStyle(Color(.systemBackground)) : AnyShapeStyle(.ultraThinMaterial))
          .overlay(Color.black.opacity(reduceTransparency ? 0 : 0.14))
          .ignoresSafeArea().onTapGesture(perform: onClose).accessibilityHidden(true)
        VStack(spacing: 12) {
          HStack {
            Text("Record").font(.subheadline.weight(.medium)).foregroundStyle(.secondary)
            Spacer()
            Button(action: onClose) { Image(systemName: "xmark").font(.body.weight(.medium)).frame(width: 44, height: 44) }
              .buttonStyle(.plain).accessibilityLabel("Close record actions")
              .accessibilityIdentifier("record-focus-close").accessibilityFocused($closeFocused)
          }
          ScrollView {
            LiveRecordRow(item: item, client: client, identity: identity, isActive: false,
              onReference: onReference, onOpen: onOpen, onEdit: onEdit,
              onRetryTranscription: onRetryTranscription, transcriptionState: transcriptionState, showsFullText: true)
              .padding(1)
              .onGeometryChange(for: CGFloat.self, of: { $0.size.height }) { contentHeight = $0 }
          }.scrollBounceBehavior(.basedOnSize)
            .frame(height: min(contentHeight, max(0, geometry.size.height - 96 - actionHeight(geometry.size.height))))
            .clipShape(RoundedRectangle(cornerRadius: 18))
            .accessibilityIdentifier("record-focus-content")
            .layoutPriority(1)
          ScrollView {
            actions.padding(6)
          }.scrollBounceBehavior(.basedOnSize)
            .frame(height: actionHeight(geometry.size.height))
            .background(reduceTransparency ? AnyShapeStyle(Color(.secondarySystemBackground)) : AnyShapeStyle(.regularMaterial), in: RoundedRectangle(cornerRadius: 24))
            .overlay { RoundedRectangle(cornerRadius: 24).stroke(.primary.opacity(0.06), lineWidth: 0.5) }
        }.padding(.horizontal, 18).padding(.vertical, 8)
          .frame(maxWidth: 540).frame(maxWidth: .infinity, maxHeight: .infinity)
          .shadow(color: .black.opacity(0.08), radius: 24, y: 8)
      }.foregroundStyle(.primary)
    }.accessibilityElement(children: .contain)
      .accessibilityAddTraits(.isModal)
      .accessibilityIdentifier("record-focus")
      .accessibilityAction(.escape, onClose)
      .onDisappear { shareTask?.cancel() }
      .task { closeFocused = true }
      .sensoryFeedback(.impact(weight: .light), trigger: item.id)
  }
  private var actions: some View {
    VStack(spacing: 0) {
      HStack(spacing: 4) {
        Button(action: prepareShare) {
          actionLabel(sharing ? "Preparing…" : "Share", symbol: sharing ? "hourglass" : "square.and.arrow.up", stacked: true)
        }.disabled(sharing).accessibilityIdentifier("record-focus-share")
        Button {
          UIPasteboard.general.string = item.record.text; copied = true
        } label: { actionLabel(copied ? "Copied" : "Copy", symbol: copied ? "checkmark" : "doc.on.doc", stacked: true) }
          .disabled(item.record.text.isEmpty).accessibilityIdentifier("record-focus-copy")
        Button(action: onEdit) { actionLabel("Edit", symbol: "square.and.pencil", stacked: true) }
          .accessibilityIdentifier("record-focus-edit")
      }.padding(.bottom, 4)
      Divider().padding(.horizontal, 12)
      Button(action: onReference) { actionLabel("Reference in conversation", symbol: "quote.bubble") }
        .accessibilityIdentifier("record-focus-reference")
      Button(action: onOpen) { actionLabel("View original and versions", symbol: "doc.text") }
        .accessibilityIdentifier("record-focus-original")
      if let shareError { Text(shareError).font(.caption).foregroundStyle(.secondary).padding(12) }
    }.buttonStyle(TormiePressStyle())
  }
  private func actionHeight(_ height: CGFloat) -> CGFloat {
    min(typeSize.isAccessibilitySize ? 300 : 220, height * 0.40)
  }
  private func prepareShare() {
    guard !sharing else { return }
    shareError = nil
    guard let audio = item.record.assets?.first(where: { $0.mimeType?.hasPrefix("audio/") == true }) else {
      if item.record.text.isEmpty { onOpen() }
      else { onShare(RecordSharePayload(text: item.record.text, file: nil)) }
      return
    }
    guard let client, let identity else { return }
    sharing = true
    shareTask = Task { @MainActor in
      do {
        let file = try await client.audioPlaybackFile(asset: audio, owner: identity)
        guard !Task.isCancelled else { try? FileManager.default.removeItem(at: file); return }
        onShare(RecordSharePayload(text: item.record.text, file: file))
      } catch {
        if !Task.isCancelled { shareError = "Couldn’t prepare the original audio. Try sharing again." }
      }
      sharing = false
    }
  }
  private func actionLabel(_ title: String, symbol: String, stacked: Bool = false) -> some View {
    Group {
      if stacked {
        VStack(spacing: 8) { Image(systemName: symbol).font(.title3); Text(title).font(.caption) }
          .frame(maxWidth: .infinity, minHeight: 66)
      } else {
        HStack(spacing: 12) { Image(systemName: symbol).frame(width: 24); Text(title).font(.subheadline); Spacer(minLength: 0) }
          .padding(.horizontal, 12).frame(minHeight: 48)
      }
    }.padding(.vertical, 4).contentShape(RoundedRectangle(cornerRadius: 16))
  }
}

final class RecordSharePayload: Identifiable {
  let id = UUID()
  let text: String
  let file: URL?
  private var released = false
  init(text: String, file: URL?) { self.text = text; self.file = file }
  func finishSharing() {
    guard !released else { return }
    released = true
    if let file { try? FileManager.default.removeItem(at: file) }
  }
  deinit { finishSharing() }
}
struct RecordShareSheet: UIViewControllerRepresentable {
  let payload: RecordSharePayload
  func makeUIViewController(context: Context) -> UIActivityViewController {
    var items: [Any] = payload.text.isEmpty ? [] : [payload.text]
    if let file = payload.file { items.append(file) }
    let controller = UIActivityViewController(activityItems: items, applicationActivities: nil)
    // Retain the exported original through system activity completion, even
    // when an external target backgrounds the focused reading surface.
    controller.completionWithItemsHandler = { [payload] _, _, _, _ in payload.finishSharing() }
    return controller
  }
  func updateUIViewController(_ controller: UIActivityViewController, context: Context) {}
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
      .fixedSize(horizontal: false, vertical: true)
      .foregroundStyle(.primary).frame(maxWidth: .infinity, alignment: .leading)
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
