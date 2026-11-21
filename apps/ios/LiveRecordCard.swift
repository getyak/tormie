import SwiftUI
import UIKit

private let recordMetadataInk = Color.secondary

struct RecordPlaceLabel: View {
  let place: CapturePlace

  var body: some View {
    Label(place.label, systemImage: "mappin")
      .font(.caption).foregroundStyle(.secondary)
      .fixedSize(horizontal: false, vertical: true)
  }
}

struct LocalRecordActions {
  let status: String
  let share: (() -> Void)?
  var retry: (() -> Void)? = nil
}

struct LiveRecordRow: View {
  let item: RecordCardItem
  var client: ServiceClient? = nil
  var identity: WorkspaceIdentity? = nil
  var isActive = true
  var onReference: () -> Void
  var onOpen: () -> Void
  var onEdit: () -> Void = {}
  var onFocus: () -> Void = {}
  var replyState: ReplyIndicatorState? = nil
  var replySummary: RecordReplySummary? = nil
  var replyUnread = false
  var onReplies: (() -> Void)? = nil
  var onRetryTranscription: ((UUID) async -> Bool)? = nil
  var transcriptionState: SavedVoiceTextState = .idle
  var showsFullText = false
  var localActions: LocalRecordActions? = nil
  @ScaledMetric(relativeTo: .body) private var readingSize: CGFloat = 16
  @State private var expanded = false
  @State private var overflows = false
  @State private var tagActivatedAt = -Double.infinity
  @State private var longPressedAt = -Double.infinity
  @Environment(\.selectRecordTag) private var selectTag
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @Environment(\.timeZone) private var timeZone
  @Environment(\.colorScheme) private var colorScheme
  @Environment(\.sharedVoiceJobsEnabled) private var sharedJobs
  private var record: ServiceRecord { item.record }
  private var canExpand: Bool { overflows || item.preview.hasOmittedText || item.attachedTranscriptPreview?.hasOmittedText == true }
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
        if !showsFullText, let state = replyState ?? (replySummary.map { $0.count > 0 } == true ? .ready : nil) {
          RecordReplyIndicator(recordID: record.id, state: state, summary: replySummary, unread: replyUnread, action: onReplies)
        }
        if !showsFullText {
          if let localActions {
            if localActions.share != nil || localActions.retry != nil {
              Menu {
                if let share = localActions.share { Button("Share", action: share) }
                if let retry = localActions.retry { Button("Retry syncing this original", action: retry) }
              } label: { moreLabel }
              .buttonStyle(.borderless).tint(liveInk).padding(.trailing, -10)
              .accessibilityLabel("More record actions").accessibilityIdentifier("record-more-" + record.id)
            }
          } else {
            Button(action: focus) { moreLabel }
              .buttonStyle(.borderless).tint(liveInk).padding(.trailing, -10)
              .accessibilityLabel("More record actions").accessibilityIdentifier("record-more-" + record.id)
          }
        }
      }.font(.caption2).foregroundStyle(recordMetadataInk)
      recordContent
      if let place = record.meta?.captureContext?.place {
        RecordPlaceLabel(place: place).padding(.top, 2)
      }
      if let localActions, replyState == nil {
        Text(localActions.status).font(.caption).foregroundStyle(.secondary)
          .accessibilityIdentifier("capture-delivery-status")
      }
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
      .background(RecordSwipePriority(recordID: record.id, isActive: isActive, onHold: showsFullText || localActions != nil ? nil : focus))
      .accessibilityElement(children: .contain)
      .accessibilityIdentifier((showsFullText ? "focused-record-card-" : localActions == nil ? "record-card-" : "pending-record-") + record.id)
      .accessibilityAction(named: Text("Expand record")) { setExpansion(true) }
      .accessibilityActions {
        if let localActions {
          if let share = localActions.share { Button("Share", action: share) }
          if let retry = localActions.retry { Button("Retry syncing this original", action: retry) }
        } else {
          Button("Show record actions", action: focus)
          Button("Edit record", action: onEdit)
          Button("View original and versions", action: onOpen)
          Button("Reference in conversation", action: onReference)
        }
      }
      .accessibilityAction(named: Text("Copy original")) { UIPasteboard.general.string = record.text }
      .onChange(of: record.version) { previous, next in
        if previous != 0 || next != 1 { expanded = false }
      }
  }
  private var moreLabel: some View {
    Image(systemName: "ellipsis").font(.system(size: 13, weight: .semibold))
      .foregroundStyle(recordMetadataInk).frame(width: 44, height: 44)
      .contentShape(Rectangle())
  }
  // Content leads; original audio and recovery remain directly reachable.
  private var recordContent: some View {
    VStack(alignment: .leading, spacing: 6) {
      if let audioAsset {
        if !record.text.isEmpty { originalText.padding(.bottom, 4) }
        attachedWords
        ChatAudioPlayer(client: client, asset: audioAsset, owner: identity, durationHint: record.meta?.audioDurationSeconds, compact: true)
        if record.meta?.transcriptionFailed == true || transcriptionState != .idle {
          transcriptionRecovery
        }
      } else if !record.text.isEmpty {
        if let imageAsset {
          HStack(alignment: .top, spacing: 12) {
            originalText
            LiveImagePreview(client: client, identity: identity, asset: imageAsset,
              height: 76, compact: true, opensViewer: true).frame(width: 96)
              .accessibilityIdentifier("record-image-" + record.id)
          }
        } else { originalText }
      }
      if audioAsset == nil { attachedWords }
      if let imageAsset, record.text.isEmpty {
        LiveImagePreview(client: client, identity: identity, asset: imageAsset, height: 340, adaptive: true, opensViewer: true)
          .accessibilityIdentifier("record-image-" + record.id)
      }
      if audioAsset == nil && imageAsset == nil && (record.kind != "text" || !(record.assets ?? []).isEmpty) {
        Label(attachmentName, systemImage: attachmentSymbol)
          .font(record.text.isEmpty ? .body : .caption).foregroundStyle(.secondary)
          .lineLimit(2).frame(maxWidth: .infinity, alignment: .leading)
      }
    }
  }
  @ViewBuilder private var attachedWords: some View {
    if let recognized = record.attachedTranscriptText {
      VStack(alignment: .leading, spacing: 4) {
        Text(record.meta?.transcript?.edited == true ? "Corrected from audio" : "From audio").font(.caption).foregroundStyle(.secondary)
        Text(showsFullText || expanded ? recognized : item.attachedTranscriptPreview?.text ?? recognized)
          .font(.body).lineSpacing(4).textSelection(.enabled)
          .fixedSize(horizontal: false, vertical: true)
      }.padding(.bottom, 4)
    }
  }
  @ViewBuilder private var originalText: some View {
    if showsFullText {
      RecordTaggedText(text: item.displayText, sourceText: record.text, catalog: record.tags ?? []).font(.system(size: readingSize)).lineSpacing(4)
        .fixedSize(horizontal: false, vertical: true).textSelection(.enabled)
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityIdentifier("record-full-text")
    } else {
    ExpandableRecordText(original: item.displayText, preview: item.preview, expanded: expanded,
      overflows: $overflows, catalog: record.tags ?? [], onTag: { tag in
        tagActivatedAt = ProcessInfo.processInfo.systemUptime
        selectTag(tag)
      })
      // Only reading text waits for double-tap recognition. Sibling buttons,
      // menus and image previews retain their own native press/tap handling.
      .contentShape(Rectangle())
      .gesture(TapGesture(count: 2).onEnded { handleTextTap(editing: true) }
        .exclusively(before: TapGesture(count: 1).onEnded { handleTextTap(editing: false) }))
    }
  }
  private func handleTextTap(editing: Bool) {
    let attemptedAt = ProcessInfo.processInfo.systemUptime
    Task { @MainActor in
      // A native text link resolves independently of the enclosing tap gesture.
      try? await Task.sleep(for: .milliseconds(30))
      guard !Task.isCancelled, isActive, attemptedAt - tagActivatedAt > 0.6,
        attemptedAt - longPressedAt > 0.6 else { return }
      if editing && localActions == nil { onEdit() }
      else if canExpand || expanded { toggleExpansion() }
    }
  }
  private func focus() {
    guard !showsFullText, ProcessInfo.processInfo.systemUptime - tagActivatedAt > 0.6 else { return }
    longPressedAt = ProcessInfo.processInfo.systemUptime
    onFocus()
  }
  private var transcriptionRecovery: some View {
    VStack(alignment: .leading, spacing: 0) {
      HStack(spacing: 8) {
        Image(systemName: "text.bubble").foregroundStyle(.secondary)
        Text(transcriptionState == .inProgress ? "Turning audio into text…"
          : transcriptionState == .needsReview ? "Recognized text is ready to review."
          : (record.text.isEmpty ? "Audio saved. Text unavailable." : "Couldn’t update the text."))
          .foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
        Spacer(minLength: 0)
        if transcriptionState == .inProgress { ProgressView().controlSize(.small) }
        else if transcriptionState == .needsReview {
          Button("Review", action: onOpen).frame(minHeight: 44)
        } else {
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
        Text(record.text.isEmpty ? "Your audio is safe; try again later." : "Your audio and previous text are kept. Try again later.")
          .font(.caption).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
      }
    }
  }
  private func toggleExpansion() {
    guard ProcessInfo.processInfo.systemUptime - longPressedAt > 0.6,
      ProcessInfo.processInfo.systemUptime - tagActivatedAt > 0.6 else { return }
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
  var onShare: (ShareCardDocument) -> Void
  var onDelete: (() -> Void)? = nil
  var deletionBusy = false
  @Environment(\.accessibilityReduceTransparency) private var reduceTransparency
  @Environment(\.dynamicTypeSize) private var typeSize
  @Environment(\.sharedVoiceJobsEnabled) private var sharedJobs
  @State private var copied = false
  @State private var contentHeight: CGFloat = 200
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
      .task { closeFocused = true }
      .sensoryFeedback(.impact(weight: .light), trigger: item.id)
  }
  private var actions: some View {
    VStack(spacing: 0) {
      HStack(spacing: 4) {
        Button(action: prepareShare) {
          actionLabel("Share card", symbol: "square.and.arrow.up", stacked: true)
        }.accessibilityIdentifier("record-focus-share")
        Button {
          UIPasteboard.general.string = item.record.text; copied = true
        } label: { actionLabel(copied ? "Copied" : "Copy", symbol: copied ? "checkmark" : "doc.on.doc", stacked: true) }
          .disabled(item.record.text.isEmpty).accessibilityIdentifier("record-focus-copy")
        Button(action: onEdit) { actionLabel("Edit", symbol: "square.and.pencil", stacked: true) }
          .accessibilityIdentifier("record-focus-edit")
      }.padding(.bottom, 4)
      Divider().padding(.horizontal, 12)
      if (sharedJobs ? item.record.hasOriginalAudio : item.record.canTranscribeOriginalAudio), let onRetryTranscription {
        Button {
          Task { @MainActor in _ = await onRetryTranscription(UUID()) }
        } label: {
          HStack(spacing: 0) {
            actionLabel(transcriptionState == .inProgress ? "Transcribing…"
              : (item.record.text.isEmpty ? "Transcribe" : "Transcribe again"), symbol: "text.bubble")
            if transcriptionState == .inProgress { ProgressView().controlSize(.small).padding(.trailing, 16) }
          }
        }.disabled(transcriptionState == .inProgress)
          .accessibilityIdentifier("record-focus-transcribe")
      }
      Button(action: onReference) { actionLabel("Reference in conversation", symbol: "quote.bubble") }
        .accessibilityIdentifier("record-focus-reference")
      Button(action: onOpen) { actionLabel("View original and versions", symbol: "doc.text") }
        .accessibilityIdentifier("record-focus-original")
      if let onDelete {
        Button(role: .destructive, action: onDelete) { actionLabel("Delete", symbol: "trash") }
          .disabled(deletionBusy).accessibilityIdentifier("record-focus-delete")
      }
    }.buttonStyle(TormiePressStyle())
  }
  private func actionHeight(_ height: CGFloat) -> CGFloat {
    let hasTranscription = item.record.canTranscribeOriginalAudio && onRetryTranscription != nil
    return min(typeSize.isAccessibilitySize ? 420 : ((hasTranscription ? 280 : 220) + (onDelete == nil ? 0 : 48)), height * 0.55)
  }
  private func prepareShare() { onShare(.record(item.record)) }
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

private struct ExpandableRecordText: View {
  let original: String
  let preview: RecordTextPreview
  let expanded: Bool
  @Binding var overflows: Bool
  var catalog: [String]
  var onTag: (String) -> Void
  @ScaledMetric(relativeTo: .body) private var readingSize: CGFloat = 16
  @State private var width: CGFloat = 0
  @Environment(\.dynamicTypeSize) private var typeSize
  var body: some View {
    RecordTaggedText(text: expanded ? original : preview.text, sourceText: original, catalog: catalog, onTag: onTag)
      .font(.system(size: readingSize)).lineSpacing(4)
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
    let font = UIFontMetrics(forTextStyle: .body).scaledFont(for: .systemFont(ofSize: 16), compatibleWith: traits)
    let paragraph = NSMutableParagraphStyle()
    paragraph.lineSpacing = 4
    // Measure only a seventh line to detect six-line overflow. Long text
    // already has an omission flag; neither path lays out a full original here.
    let reading = RecordMarkdown.cardText(preview.text)
    let measured = NSMutableAttributedString(string: String(reading.characters),
      attributes: [.font: font, .paragraphStyle: paragraph])
    var offset = 0
    for run in reading.runs {
      let length = String(reading[run.range].characters).utf16.count
      let intent = run.inlinePresentationIntent ?? []
      var face = font
      if intent.contains(.code) { face = UIFont.monospacedSystemFont(ofSize: font.pointSize, weight: .regular) }
      else {
        var traits: UIFontDescriptor.SymbolicTraits = []
        if intent.contains(.stronglyEmphasized) { traits.insert(.traitBold) }
        if intent.contains(.emphasized) { traits.insert(.traitItalic) }
        if let descriptor = font.fontDescriptor.withSymbolicTraits(traits) { face = UIFont(descriptor: descriptor, size: 0) }
      }
      measured.addAttribute(.font, value: face, range: NSRange(location: offset, length: length))
      offset += length
    }
    let height = measured.boundingRect(
      with: CGSize(width: width, height: font.lineHeight * 7 + 4 * 6),
      options: [.usesLineFragmentOrigin, .usesFontLeading], context: nil).height
    let next = preview.hasOmittedText || height > font.lineHeight * 6 + 4 * 5 + 0.5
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
