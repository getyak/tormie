import SwiftUI
import UIKit

extension InterfaceLanguage {
  func retryMessage(at deadline: Date, speech: Bool = false) -> String {
    let when = deadline.formatted(Date.FormatStyle(
      date: Calendar.current.isDateInToday(deadline) ? .omitted : .abbreviated,
      time: deadline.timeIntervalSinceNow < 60 ? .standard : .shortened,
      locale: Locale(identifier: rawValue)))
    return text(speech ? .iosOutboxSpeechAt : .iosOutboxRetryAt).replacingOccurrences(of: "{time}", with: when)
  }
}

private let recordMetadataInk = Color.secondary

private struct NoteVoiceStatus: View {
  let status: VoiceCardStatus
  let access: VoiceCardAccess
  let hasText: Bool
  let job: VoiceProcessing?
  let store: WorkspaceStore?
  let review: () -> Void
  let request: ((UUID) async -> Bool)?
  let addCaption: (() -> Void)?
  @Environment(\.interfaceLanguage) private var language
  @Environment(\.dynamicTypeSize) private var size
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @State private var requesting = false
  @State private var lastCheck: Date?
  @State private var lastProgress: Date?
  @State private var reading = false
  @State private var retryAt: Date?
  @State private var readFailed = false

  private func timed(_ key: InterfaceMessage, _ date: Date, seconds: Bool = false) -> String {
    let formatted = date.formatted(Date.FormatStyle(
      date: Calendar.current.isDateInToday(date) ? .omitted : .abbreviated,
      time: seconds ? .standard : .shortened, locale: Locale(identifier: language.rawValue)))
    return language.text(key).replacingOccurrences(of: "{time}", with: formatted)
  }

  private var observedJob: VoiceProcessing? {
    guard status == .processing || status == .requested, let job, store?.canReadVoiceProgress(job) == true else { return nil }
    return job
  }

  private func check(_ current: VoiceProcessing) {
    guard !reading, retryAt == nil, let store, let session = store.connectionOwnerEpoch else { return }
    reading = true
    Task { @MainActor in
      defer { reading = false }
      let result = await store.checkTranscriptionStatus(current, sessionID: session)
      guard store.connectionOwnerEpoch == session, result != .retired else { return }
      withAnimation(reduceMotion ? nil : .easeOut(duration: 0.16)) {
        lastCheck = result == .unchanged ? Date() : nil
        readFailed = result == .unavailable
        if case .waiting(let until) = result { retryAt = until }
      }
    }
  }

  private var message: String {
    switch status {
    case .none: return ""
    case .original: return language.text(access == .off ? .iosVoicePermissionOff : .iosVoiceOriginalOnly)
    case .requested: return language.text(.iosVoiceRequestWaiting)
    case .processing: return language.text(.iosVoiceSyncProcessing)
    case .waiting(let date): return language.retryMessage(at: date, speech: true)
    case .review: return language.text(.iosCardReviewReady)
    case .noSpeech: return language.text((job?.sourceAssetIDs.count ?? 0) > 1 ? .iosVoiceOneUnclear : .iosVoiceNoSpeech)
    case .failed: return language.text(access == .off ? .iosVoicePermissionOff : .iosVoiceSyncFailed)
    }
  }
  private var symbol: String {
    switch status {
    case .none, .original: "checkmark.icloud"
    case .processing: "waveform"
    case .requested, .waiting: "clock"
    case .review: "text.bubble"
    case .noSpeech: "waveform.slash"
    case .failed: access == .off ? "checkmark.icloud" : "exclamationmark.circle"
    }
  }
  private var waiting: Bool { if case .waiting = status { return true }; return false }
  var body: some View {
    let stacked = size.isAccessibilitySize || size >= .xxLarge
    let layout = stacked || status == .noSpeech ? AnyLayout(VStackLayout(alignment: .leading, spacing: 0)) :
      AnyLayout(HStackLayout(alignment: .center, spacing: 10))
    VStack(alignment: .leading, spacing: 0) {
      layout {
        HStack(alignment: .firstTextBaseline, spacing: 7) {
          Image(systemName: symbol)
            .symbolEffect(.variableColor.iterative, options: .repeating, isActive: status == .processing && !reduceMotion)
            .accessibilityHidden(true)
          Text(message).fixedSize(horizontal: false, vertical: true)
            .accessibilityIdentifier(waiting ? "record-transcription-wait" : "record-transcription-status")
        }
        .foregroundStyle(.secondary)
        .contentTransition(reduceMotion ? .identity : .opacity)
        .animation(reduceMotion ? nil : .easeInOut(duration: 0.18), value: status)
        .frame(maxWidth: .infinity, minHeight: 32, alignment: .leading)
        if let current = observedJob {
          Button { check(current) } label: {
            Text(language.text(reading ? .iosVoiceCheckingStatus : .iosVoiceCheckStatus))
              .font(.footnote.weight(.medium)).fixedSize(horizontal: false, vertical: true)
              .frame(minWidth: 44, minHeight: 44, alignment: .leading).contentShape(Rectangle())
          }.layoutPriority(1).disabled(reading || retryAt != nil)
            .accessibilityIdentifier("record-check-transcription")
        } else if status == .review {
          Button(language.text(.iosCardReview), action: review).frame(minHeight: 44)
        } else if status == .original || status == .failed,
          access == .off || access == .unverified, request != nil, let store {
          Button {
            store.requestedProcessingPrivacy = true
          } label: {
            Text(language.text(.iosVoiceReviewAccess)).font(.footnote.weight(.medium))
              .fixedSize(horizontal: false, vertical: true)
              .frame(minWidth: 44, minHeight: 44, alignment: .leading).contentShape(Rectangle())
          }.layoutPriority(1).accessibilityIdentifier("record-transcription-permissions")
        } else if status == .noSpeech {
          let actions = stacked ? AnyLayout(VStackLayout(alignment: .leading, spacing: 0))
            : AnyLayout(HStackLayout(spacing: 22))
          actions {
            if !hasText, let addCaption {
              Button(action: addCaption) {
                Label(language.text(.iosVoiceAddCaption), systemImage: "square.and.pencil")
                  .frame(minHeight: 44).contentShape(Rectangle())
              }.accessibilityIdentifier("record-add-caption")
            }
            if access == .available, let request {
              transcriptionButton(request)
            } else if access == .choose, request != nil {
              Button(language.text(.iosChooseRecording), action: review).frame(minHeight: 44)
                .accessibilityIdentifier("record-choose-transcription")
            }
          }.font(.subheadline.weight(.medium))
        } else if status == .original || status == .failed, access == .choose, request != nil {
          Button(language.text(.iosChooseRecording), action: review).frame(minHeight: 44)
            .accessibilityIdentifier("record-choose-transcription")
        } else if status == .original || status == .failed, access == .available, let request {
          transcriptionButton(request)
        }
      }
      if let current = observedJob {
        VStack(alignment: .leading, spacing: 4) {
          if let lastProgress {
            Text(timed(.iosVoiceLastProgress, lastProgress)).accessibilityIdentifier("record-last-voice-progress")
          }
          if let retryAt {
            Text(timed(.iosVoiceCheckAfter, retryAt, seconds: true))
          } else if readFailed {
            Text(language.text(.iosVoiceCheckFailed))
          } else if let lastCheck {
            Text(timed(.iosVoiceCheckedAt, lastCheck, seconds: true))
              .accessibilityIdentifier("record-voice-checked")
          }
        }.foregroundStyle(.secondary).monospacedDigit().fixedSize(horizontal: false, vertical: true)
          .task(id: current.updatedAt) {
            guard let progress = RecordTimestamp.date(current.updatedAt) else { return }
            let delay = progress.timeIntervalSinceNow + 90
            if delay > 0 { try? await Task.sleep(for: .seconds(min(delay, 90))) }
            guard !Task.isCancelled else { return }
            lastProgress = progress
          }
          .task(id: retryAt) {
            guard let deadline = retryAt else { return }
            try? await Task.sleep(for: .seconds(max(0, deadline.timeIntervalSinceNow)))
            if !Task.isCancelled && retryAt == deadline { retryAt = nil }
          }
      }
      if status == .failed && hasText && access != .off {
        Text(language.text(.iosCardAudioAndTextKept)).foregroundStyle(.secondary)
          .fixedSize(horizontal: false, vertical: true)
      }
    }
    .font(.caption).buttonStyle(TormiePressStyle()).tint(liveVoiceTint)
  }
  private func transcriptionButton(_ action: @escaping (UUID) async -> Bool) -> some View {
    Button {
      guard !requesting else { return }
      requesting = true
      Task { @MainActor in
        defer { requesting = false }
        _ = await action(UUID())
      }
    } label: {
      Text(language.text(status == .original ? .iosRecTranscribe : .iosVoiceRetryText))
        .font(.subheadline.weight(.medium))
        .fixedSize(horizontal: false, vertical: true)
        .frame(minWidth: 44, minHeight: 44, alignment: .leading).contentShape(Rectangle())
    }
    .disabled(requesting).layoutPriority(1)
    .accessibilityLabel(language.text(status == .original ? .iosTranscribeDoubao : .iosCardRetrySpeech))
    .accessibilityIdentifier(status == .original ? "record-start-transcription" : "record-retry-transcription")
  }
}

private struct NoteCardSurface: ViewModifier {
  @Environment(\.colorScheme) private var scheme
  @Environment(\.colorSchemeContrast) private var contrast

  func body(content: Content) -> some View {
    let shape = RoundedRectangle(cornerRadius: 16, style: .continuous)
    let dark = scheme == .dark
    let outline = contrast == .increased ? 0.24 : (dark ? 0.12 : 0.06)
    content
      .background(Color(uiColor: dark ? .secondarySystemBackground : .systemBackground), in: shape)
      .overlay {
        shape.strokeBorder((dark ? Color.white : .black).opacity(outline), lineWidth: 0.5)
          .allowsHitTesting(false)
      }
      .contentShape(shape)
  }
}

extension View {
  func noteCardSurface() -> some View { modifier(NoteCardSurface()) }

  // List reads these traits from its direct child. Keep them outside the
  // equatable content, alongside swipe actions, even when the card is cached.
  func noteCardListRow() -> some View {
    listRowInsets(EdgeInsets(top: 3, leading: 14, bottom: 3, trailing: 14))
      .listRowSeparator(.hidden)
      .listRowBackground(Color.clear)
  }
}

struct RecordPlaceLabel: View {
  let label: String

  init(label: String) { self.label = label }
  init(place: CapturePlace) { self.init(label: place.label) }

  var body: some View {
    Label(label, systemImage: "mappin")
      .font(.caption).foregroundStyle(.secondary)
      .fixedSize(horizontal: false, vertical: true)
  }
}

struct LocalRecordActions {
  let status: String
  let share: (() -> Void)?
  var retry: (() -> Void)? = nil
  var edit: (() -> Void)? = nil
  var original: (() -> Void)? = nil
  var review: (() -> Void)? = nil
  var quote: (() -> Void)? = nil
}

struct PendingAudioReadKey: Hashable {
  let session: UUID?
  let media: UUID?
  let attempt: UInt
}

private struct NoteRecordingReadKey: Equatable {
  let source: PendingAudioReadKey
  let recordID: String
  let owner: WorkspaceIdentity?
  let retired: Bool
  let asset: ServiceAsset
}

struct NoteRecordingPlayer: View {
  let store: WorkspaceStore?
  let recordID: String
  let pending: QueuedCapture?
  let asset: ServiceAsset
  let duration: Double?
  let owner: WorkspaceIdentity?
  let client: ServiceClient?
  @Binding var readAttempt: UInt
  var onLocalDuration: ((Double) -> Void)? = nil
  var passages: [RecordingPassage] = []
  var passageVersion: Int = 0
  @Environment(\.interfaceLanguage) private var language
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @State private var preview: NoteAudioPreview?
  @State private var remoteOnly: NoteRecordingReadKey?
  @State private var readFailure: InterfaceMessage?
  var body: some View {
    let session = store?.connectionOwnerEpoch
    let retired = pending == nil && store?.searchDeletedRecordIDs.contains(recordID) == true
    let usePreview = pending?.waitingForLocalRecording != true &&
      preview?.matches(session: session, owner: owner, recordID: recordID, asset: asset) == true
    let file = usePreview ? preview?.file : nil
    let key = NoteRecordingReadKey(
      source: PendingAudioReadKey(session: session, media: pending?.localMedia?.id, attempt: readAttempt),
      recordID: recordID, owner: owner, retired: retired, asset: asset)
    let canStream = pending == nil && !usePreview && (store == nil || remoteOnly == key)
    Group {
      if retired {
        EmptyView()
      } else if pending != nil, !usePreview, let readFailure {
        VStack(alignment: .leading, spacing: 2) {
          Label(language.text(readFailure), systemImage: "waveform")
            .foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
            .accessibilityIdentifier("pending-audio-unavailable")
          Button { readAttempt &+= 1 } label: {
            Label(language.text(.iosOutboxOpenAudio), systemImage: "arrow.clockwise")
              .foregroundStyle(liveVoiceTint).multilineTextAlignment(.leading)
              .frame(minHeight: 44).contentShape(Rectangle())
          }.buttonStyle(TormiePressStyle()).accessibilityIdentifier("pending-audio-open")
        }.font(.footnote).transition(reduceMotion ? .identity : .opacity)
      } else {
        VStack(alignment: .leading, spacing: 4) {
          ChatAudioPlayer(localURL: file, client: client, asset: canStream ? asset : nil,
            owner: owner, durationHint: duration, style: pending == nil ? .note : .standard, showLocalWaveform: usePreview,
            onLocalDuration: onLocalDuration, passages: passages, passageVersion: passageVersion)
          if pending == nil, store?.networkPathOffline == true, usePreview || canStream {
            Label(language.text(usePreview ? .iosAudioOnDevice : .iosAudioNeedsConnection),
              systemImage: usePreview ? "checkmark.circle" : "icloud.slash")
              .font(.footnote).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
              .accessibilityIdentifier(usePreview ? "record-audio-offline-ready" : "record-audio-needs-connection")
              .transition(.opacity)
          }
        }
      }
    }
    .task(id: key) {
      if retired { preview = nil; remoteOnly = nil; return }
      if !usePreview { preview = nil }
      if pending == nil {
        guard let store, let session, let owner, store.identity == owner, !usePreview else { return }
        let local = await store.savedAudioPreview(recordID: recordID, asset: asset, owner: owner, session: session)
        guard !Task.isCancelled, session == store.connectionOwnerEpoch, store.identity == owner else { return }
        preview = local
        remoteOnly = local == nil ? key : nil
        return
      }
      guard let pending, let store, let session, let media = pending.localMedia,
        media.owner == owner, !usePreview else { return }
      do {
        let url = try await store.pendingAudioURL(pending.id)
        guard !Task.isCancelled, session == store.connectionOwnerEpoch, store.identity == owner else { return }
        let verified = NoteAudioPreview(session: session, recordID: recordID, media: media, file: url)
        guard verified.matches(session: session, owner: owner, recordID: recordID, asset: asset) else {
          throw ChatMediaError.missing
        }
        withAnimation(reduceMotion || readFailure == nil ? nil : .easeOut(duration: 0.16)) {
          readFailure = nil; preview = verified
        }
      } catch is CancellationError { return }
      catch {
        guard !Task.isCancelled, session == store.connectionOwnerEpoch, store.identity == owner else { return }
        if !UIApplication.shared.isProtectedDataAvailable { readFailure = .iosOutboxAudioLocked }
        else if let file = error as? CocoaError, [.fileReadNoSuchFile, .fileNoSuchFile].contains(file.code) {
          readFailure = .iosOutboxAudioMissing
        } else if case ChatMediaError.missing = error { readFailure = .iosOutboxAudioMismatch }
        else { readFailure = .iosOutboxUnavailable }
      }
    }
  }
}

struct LiveRecordRow: View {
  @AppStorage(NoteDisplayPreference.showReplies) private var showReplies = true
  @Environment(\.interfaceLanguage) private var language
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
  var voiceAccess: VoiceCardAccess = .available
  var showsFullText = false
  var localActions: LocalRecordActions? = nil
  var audioStore: WorkspaceStore? = nil
  var pendingRecording: QueuedCapture? = nil
  var deletionStore: WorkspaceStore? = nil
  private var canAddCaption: Bool {
    pendingRecording?.canWriteAudioCaption == true && pendingRecording?.conflictedTextRevision == nil && item.record.text.isEmpty
  }
  @State private var audioReadAttempt: UInt = 0
  @State private var localDuration: (id: UUID, seconds: Double)?
  @Environment(\.scenePhase) private var scenePhase
  var onRecordAnchor: ((SwipePriorityView) -> Void)? = nil
  @ScaledMetric(relativeTo: .body) private var lineSpacing = ReadingTypography.noteLineSpacing
  @State private var expanded = false
  @State private var overflows = false
  @State private var transcriptOverflows = false
  @State private var tagActivatedAt = -Double.infinity
  @State private var longPressedAt = -Double.infinity
  @Environment(\.selectRecordTag) private var selectTag
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @Environment(\.timeZone) private var timeZone
  @Environment(\.locale) private var locale
  @Environment(\.calendar) private var calendar
  private var record: ServiceRecord { item.record }
  private var previewLines: Int? { showsFullText || expanded ? nil : item.previewLines }
  private var canExpand: Bool {
    (!item.displayText.isEmpty && (overflows || item.preview.hasOmittedText))
      || (item.attachedTranscriptPreview.map { $0.hasOmittedText || transcriptOverflows } ?? false)
  }
  private var showsDisclosure: Bool { !showsFullText && (canExpand || expanded) }
  private var disclosureEndsCard: Bool {
    showsDisclosure && record.kind == "text" && record.assets?.isEmpty != false
      && record.meta?.captureContext?.savedLocationLabel == nil && localActions == nil
  }
  private var imageAssets: [ServiceAsset] {
    (record.assets ?? []).filter { $0.mimeType?.lowercased().hasPrefix("image/") == true }
  }
  private var audioAsset: ServiceAsset? { record.assets?.first { $0.mimeType?.lowercased().hasPrefix("audio/") == true } }
  private var attachmentName: String {
    if let assets = record.assets, let first = assets.first {
      let name = first.filename ?? language.text(.iosAttachOriginalFile)
      return assets.count > 1
        ? language.text(.iosAttachCount).replacingOccurrences(of: "{name}", with: name)
          .replacingOccurrences(of: "{count}", with: String(assets.count))
        : name
    }
    switch record.kind {
    case "audio": return language.text(.iosAttachOriginalAudio)
    case "image", "photo": return language.text(.iosAttachOriginalPhoto)
    case "video": return language.text(.iosAttachOriginalVideo)
    default: return language.text(.iosAttachOriginalOther)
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
    VStack(alignment: .leading, spacing: 0) {
      HStack(spacing: 8) {
        VStack(alignment: .leading, spacing: 4) {
          if let date = item.capturedDate {
            let offset = RecordTimestamp.repeatedOffset(date, timeZone: timeZone).map { " " + $0 } ?? ""
            Text(RecordTimestamp.cardLabel(date, timeZone: timeZone) + offset)
              .monospacedDigit().fixedSize(horizontal: false, vertical: true)
              .accessibilityLabel(Text(date.formatted(Date.FormatStyle(date: .long, time: .shortened,
                locale: Locale(identifier: language.rawValue), calendar: calendar, timeZone: timeZone)) + offset))
            if showsFullText, let source = RecordTimestamp.captureLabel(date,
              original: record.meta?.timezone, viewing: timeZone) {
              Text(language.text(.iosCardCaptureTime).replacingOccurrences(of: "{time}", with: source))
                .monospacedDigit().fixedSize(horizontal: false, vertical: true)
                .accessibilityIdentifier("record-capture-zone-" + record.id)
            }
          } else { Text(language.text(.iosCardTimeUnavailable)) }
        }.accessibilityIdentifier("record-timestamp-" + record.id)
        Spacer(minLength: 0)
        if showReplies, !showsFullText, let state = replyState ?? (onReplies != nil || replySummary != nil ? .ready : nil) {
          RecordReplyIndicator(recordID: record.id, state: state, summary: replySummary, unread: replyUnread, action: onReplies)
        }
        if !showsFullText {
          if let localActions {
            if localActions.share != nil || localActions.retry != nil || localActions.edit != nil || localActions.original != nil || localActions.quote != nil {
              Menu {
                if let edit = localActions.edit {
                  Button(language.text(canAddCaption ? .iosVoiceAddCaption : .iosCardEditRecord), systemImage: "pencil", action: edit)
                }
                if let quote = localActions.quote {
                  Button(language.text(.iosReferenceLocal), systemImage: "quote.bubble", action: quote)
                    .accessibilityIdentifier("record-quote-local")
                }
                if let original = localActions.original { Button(language.text(.iosCardOriginal), systemImage: "doc.text", action: original) }
                if let share = localActions.share {
                  Button(language.text(.iosCardSharePlain), systemImage: "square.and.arrow.up", action: share)
                    .accessibilityIdentifier("record-share-local")
                }
                if let retry = localActions.retry { Button(language.text(.iosCardRetrySync), systemImage: "arrow.clockwise", action: retry) }
                if let pendingRecording, let audioStore, audioStore.canChangeVoiceHold(pendingRecording) {
                  VoiceDraftAction(store: audioStore, capture: pendingRecording)
                }
              } label: { moreLabel }
              .buttonStyle(.borderless).tint(liveInk).padding(.trailing, -10)
              .accessibilityLabel(language.text(.iosCardMore)).accessibilityIdentifier("record-more-" + record.id)
            }
          } else {
            Button(action: focus) { moreLabel }
              .buttonStyle(.borderless).tint(liveInk).padding(.trailing, -10)
              .accessibilityLabel(language.text(.iosCardMore)).accessibilityIdentifier("record-more-" + record.id)
          }
        }
      }.font(.caption).foregroundStyle(recordMetadataInk)
        .padding(.bottom, showsFullText ? 4 : 0)
      recordContent
      if let deletionStore, let identity, deletionStore.identity == identity,
        let request = deletionStore.deferredDeletions.first(where: { $0.recordID == record.id }) {
        DeferredTrashStatus(store: deletionStore, request: request, owner: identity)
          .padding(.top, 4)
      }
      if let location = record.meta?.captureContext?.savedLocationLabel {
        RecordPlaceLabel(label: location).padding(.top, 4)
      }
      if let pendingRecording, let audioStore {
        PendingMediaStatus(store: audioStore, capture: pendingRecording, audioReadAttempt: audioReadAttempt,
          measuredDuration: localDuration?.id == pendingRecording.id ? localDuration?.seconds : nil,
          addCaption: canAddCaption ? localActions?.edit : nil)
      } else if let localActions, replyState == nil {
        if let review = localActions.review {
          Button(action: review) {
            HStack(spacing: 6) {
              Image(systemName: "rectangle.on.rectangle")
              Text(localActions.status).multilineTextAlignment(.leading)
              Image(systemName: "chevron.forward").font(.caption2)
            }.font(.subheadline.weight(.medium)).foregroundStyle(liveVoiceTint)
              .frame(minHeight: 44).contentShape(Rectangle())
          }.buttonStyle(.plain).accessibilityIdentifier("record-review-edits")
        } else {
          Text(localActions.status).font(.caption).foregroundStyle(.secondary).padding(.top, 4)
            .accessibilityIdentifier("capture-delivery-status")
        }
      }
    }.foregroundStyle(.primary).padding(.horizontal, 16).padding(.top, showsFullText ? 8 : 0)
      .padding(.bottom, disclosureEndsCard ? 0 : (audioAsset == nil ? 12 : 6))
      .frame(maxWidth: .infinity, minHeight: 44, alignment: .topLeading)
      .noteCardSurface()
      // Card chrome that carries no control of its own opens the note too;
      // child buttons, links and the text gesture keep their own handling.
      // Keep the same subtree through acknowledgement. A local row has
      // nothing to open, so it must not win taps from the seek control.
      .gesture(TapGesture().onEnded { focus() }, including: localActions == nil ? .all : .subviews)
      .background(RecordSwipePriority(recordID: record.id, isActive: isActive,
        onHold: showsFullText || localActions != nil ? nil : focus, onAnchor: onRecordAnchor))
      .accessibilityElement(children: .contain)
      .accessibilityIdentifier((showsFullText ? "focused-record-card-" : localActions == nil ? "record-card-" : "pending-record-") + record.id)
      .accessibilityActions {
        if showsDisclosure {
          Button(expanded ? language.text(.iosCardCollapse) : language.text(.iosNotesMore)) { setExpansion(!expanded) }
        }
        if let localActions {
          if let edit = localActions.edit { Button(language.text(.iosCardEditRecord), action: edit) }
          if let quote = localActions.quote { Button(language.text(.iosReferenceLocal), action: quote) }
          if let original = localActions.original { Button(language.text(.iosCardOriginal), action: original) }
          if let share = localActions.share { Button(language.text(.iosCardSharePlain), action: share) }
          if let retry = localActions.retry { Button(language.text(.iosCardRetrySync), action: retry) }
        } else {
          if !showsFullText { Button(language.text(.iosCardShowActions), action: focus) }
          Button(language.text(.iosCardEditRecord), action: onEdit)
          Button(language.text(.iosCardOriginal), action: onOpen)
          Button(language.text(.iosDiscussNote), action: onReference)
        }
        if !record.text.isEmpty {
          Button(language.text(.iosCardCopyOriginal)) { UIPasteboard.general.string = record.text }
        }
      }
      .onChange(of: scenePhase) { _, phase in
        if phase == .active && pendingRecording != nil { audioReadAttempt &+= 1 }
      }
      .onReceive(NotificationCenter.default.publisher(for: UIApplication.protectedDataDidBecomeAvailableNotification)) { _ in
        if pendingRecording != nil { audioReadAttempt &+= 1 }
      }
      .onChange(of: pendingRecording?.waitingForLocalRecording) { previous, current in
        if previous != nil, current != nil { audioReadAttempt &+= 1 }
      }
      .onChange(of: record.version) { previous, next in
        // Saving locally and receiving its acknowledgement are the same note.
        if previous > 0 && next > 0 && !record.hasOriginalAudio { expanded = false }
      }
  }
  private var moreLabel: some View {
    Image(systemName: "ellipsis.circle").font(.system(size: 18, weight: .regular))
      .foregroundStyle(recordMetadataInk).frame(width: 44, height: 44)
      .contentShape(Rectangle())
  }
  // Content leads; original audio and recovery remain directly reachable.
  private var recordContent: some View {
    let photoFirst = audioAsset == nil && NoteCopyLength(record.text) == .short
    return VStack(alignment: .leading, spacing: showsDisclosure && !photoFirst ? 0 : 6) {
      if photoFirst { photoGroup }
      if !item.displayText.isEmpty || item.attachedTranscriptPreview != nil {
        VStack(alignment: .leading, spacing: 0) {
          if !item.displayText.isEmpty { originalText }
          attachedWords
          if showsDisclosure {
            Button { setExpansion(!expanded) } label: {
              Text(language.text(expanded ? .iosNotesLess : .iosNotesMore))
                .font(.caption).foregroundStyle(liveVoiceTint)
                // The lower inset belongs to the hit target, not another row of padding.
                .padding(.bottom, 8)
                .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                .contentShape(Rectangle())
            }.buttonStyle(TormiePressStyle())
              .accessibilityIdentifier("record-expand-" + record.id)
          }
        }
      }
      if let audioAsset {
        NoteRecordingPlayer(store: audioStore, recordID: record.id, pending: pendingRecording, asset: audioAsset,
          duration: record.meta?.audioDurationSeconds, owner: identity, client: client, readAttempt: $audioReadAttempt,
          onLocalDuration: { seconds in
            if let pendingRecording { localDuration = (pendingRecording.id, seconds) }
          })
          .id(audioStore?.writingSessionID)
        if localActions == nil {
          let status = VoiceCardStatus(record, state: transcriptionState)
          if status != .none && !(showsFullText && status == .original) {
            NoteVoiceStatus(status: status, access: voiceAccess, hasText: !record.text.isEmpty,
              job: record.voiceProcessing, store: audioStore,
              review: onOpen, request: showsFullText ? nil : onRetryTranscription,
              addCaption: showsFullText || record.bodyIsDerivedTranscript ? nil : onEdit)
              .id([record.voiceProcessing?.id, record.voiceProcessing?.updatedAt])
          }
        }
      }
      if !photoFirst { photoGroup }
      let missingPhotoWithCaption = record.kind == "image" && !record.text.isEmpty && (record.assets ?? []).isEmpty
      if !missingPhotoWithCaption && audioAsset == nil && imageAssets.isEmpty && (record.kind != "text" || !(record.assets ?? []).isEmpty) {
        Label(attachmentName, systemImage: attachmentSymbol)
          .font(record.text.isEmpty ? .body : .caption).foregroundStyle(.secondary)
          .lineLimit(2).frame(maxWidth: .infinity, alignment: .leading)
      }
    }
  }
  private var photoGroup: some View {
    RecordPhotoGroup(client: client, identity: identity, assets: imageAssets, recordID: record.id,
      maximumHeight: showsFullText ? 360 : 260)
  }
  @ViewBuilder private var attachedWords: some View {
    if let recognized = record.attachedTranscriptText, let preview = item.attachedTranscriptPreview {
      VStack(alignment: .leading, spacing: 4) {
        Text(record.meta?.transcript?.edited == true ? "Corrected from audio" : "From audio").font(.caption).foregroundStyle(.secondary)
        Text(previewLines == nil ? recognized : preview.text)
          .font(showsFullText ? .body : .subheadline).lineSpacing(lineSpacing).textSelection(.enabled)
          .modifier(RecordPreviewLines(limit: previewLines, omitted: preview.hasOmittedText, overflows: $transcriptOverflows))
      }.padding(.top, item.displayText.isEmpty ? 0 : 4)
    }
  }
  @ViewBuilder private var originalText: some View {
    if showsFullText {
      RecordTaggedText(text: item.displayText, sourceText: record.text, catalog: record.tags ?? [], onTag: { tag in
        tagActivatedAt = ProcessInfo.processInfo.systemUptime
        selectTag(tag)
      })
        .fixedSize(horizontal: false, vertical: true)
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityIdentifier("record-full-text")
    } else {
    RecordTaggedText(text: expanded ? item.displayText : item.preview.text, sourceText: item.displayText,
      catalog: record.tags ?? [], onTag: { tag in
        tagActivatedAt = ProcessInfo.processInfo.systemUptime
        selectTag(tag)
      }, layout: .card(lineLimit: previewLines), omitted: item.preview.hasOmittedText, overflows: $overflows,
        proseFont: .subheadline)
      .frame(maxWidth: .infinity, alignment: .leading)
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
      if editing, let edit = localActions?.edit { edit() }
      else if editing, localActions == nil { onEdit() }
      else if canExpand || expanded { toggleExpansion() }
      // A note short enough to show in full has nothing to expand, so the same
      // tap opens it instead of doing nothing.
      else if localActions == nil { focus() }
    }
  }
  private func focus() {
    guard !showsFullText, ProcessInfo.processInfo.systemUptime - tagActivatedAt > 0.6 else { return }
    longPressedAt = ProcessInfo.processInfo.systemUptime
    onFocus()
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
  @Environment(\.interfaceLanguage) private var language
  let item: RecordCardItem
  let client: ServiceClient?
  let identity: WorkspaceIdentity?
  let onClose: () -> Void
  let onReference: () -> Void
  let onOpen: () -> Void
  let onEdit: () -> Void
  let onRetryTranscription: ((UUID) async -> Bool)?
  var transcriptionState: SavedVoiceTextState = .idle
  var voiceAccess: VoiceCardAccess = .available
  var audioStore: WorkspaceStore? = nil
  var onShare: (ShareCardDocument) -> Void
  var onManagePlaces: (() -> Void)? = nil
  var onDelete: (() -> Void)? = nil
  var deletionBusy = false
  var screenshotSession: UUID? = nil
  @Environment(\.accessibilityReduceTransparency) private var reduceTransparency
  @Environment(\.colorScheme) private var colorScheme
  @Environment(\.dynamicTypeSize) private var typeSize
  @State private var copied = false
  @State private var contentHeight: CGFloat = 200
  @AccessibilityFocusState private var closeFocused: Bool
  var body: some View {
    GeometryReader { geometry in
      ZStack {
        Rectangle().fill(reduceTransparency ? AnyShapeStyle(Color(.systemBackground)) : AnyShapeStyle(.ultraThinMaterial))
          // The dark appearance needs a deeper scrim: at 14% a bright photo behind the sheet still glowed through.
          .overlay(Color.black.opacity(reduceTransparency ? 0 : (colorScheme == .dark ? 0.5 : 0.14)))
          .ignoresSafeArea().onTapGesture(perform: onClose).accessibilityHidden(true)
        VStack(spacing: 12) {
          HStack {
            Text(language.text(.iosCardTitle)).font(.subheadline.weight(.medium)).foregroundStyle(.secondary)
            Spacer()
            Button(action: onClose) {
              Image(systemName: "xmark").font(.body.weight(.medium))
                .frame(width: 44, height: 44).contentShape(Rectangle())
            }
              .buttonStyle(.plain).frame(width: 44, height: 44)
              .accessibilityLabel(language.text(.iosCardClose))
              .accessibilityIdentifier("record-focus-close").accessibilityFocused($closeFocused)
          }
          ScrollView {
            LiveRecordRow(item: item, client: client, identity: identity, isActive: false,
              onReference: onReference, onOpen: onOpen, onEdit: onEdit,
              onRetryTranscription: onRetryTranscription, transcriptionState: transcriptionState,
              voiceAccess: voiceAccess, showsFullText: true, audioStore: audioStore)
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
    }.modifier(ScreenshotShareSuggestion(enabled: screenshotSession != nil,
      session: screenshotSession, surface: item.id, bottomInset: 20,
      records: { [item.record] }, share: onShare))
      .accessibilityElement(children: .contain)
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
          actionLabel(language.text(.iosCardShare), symbol: "square.and.arrow.up", stacked: true)
        }.accessibilityIdentifier("record-focus-share")
        Button {
          UIPasteboard.general.string = item.record.text; copied = true
        } label: { actionLabel(language.text(copied ? .iosCardCopied : .iosCardCopy), symbol: copied ? "checkmark" : "doc.on.doc", stacked: true) }
          .disabled(item.record.text.isEmpty).accessibilityIdentifier("record-focus-copy")
        Button(action: onEdit) { actionLabel(language.text(.iosRecEdit), symbol: "square.and.pencil", stacked: true) }
          .accessibilityIdentifier("record-focus-edit")
      }.padding(.bottom, 4)
      Divider().padding(.horizontal, 12)
      if voiceAccess == .choose {
        Button(action: onOpen) { actionLabel(language.text(.iosChooseRecording), symbol: "waveform") }
          .accessibilityIdentifier("record-focus-choose-transcription")
      } else if voiceAccess == .available, item.record.hasOriginalAudio,
        let onRetryTranscription {
        Button {
          Task { @MainActor in _ = await onRetryTranscription(UUID()) }
        } label: {
          HStack(spacing: 0) {
            if case .waiting(let deadline) = transcriptionState {
              actionLabel(language.retryMessage(at: deadline, speech: true), symbol: "clock")
            } else if VoiceCardStatus(item.record, state: transcriptionState) == .requested {
              actionLabel(language.text(.iosVoiceRequestWaiting), symbol: "clock")
            } else {
              actionLabel(language.text(transcriptionState == .inProgress ? .iosCardTranscribing
                : (item.record.meta?.transcript == nil && !item.record.bodyIsDerivedTranscript
                  ? .iosRecTranscribe : .iosCardTranscribeAgain)), symbol: "text.bubble")
            }
            if VoiceCardStatus(item.record, state: transcriptionState) == .processing {
              ProgressView().controlSize(.small).padding(.trailing, 16)
            }
          }
        }.disabled(transcriptionState.isPending)
          .accessibilityIdentifier("record-focus-transcribe")
      }
      Button(action: onReference) { actionLabel(language.text(.iosDiscussNote), symbol: "bubble.left") }
        .accessibilityIdentifier("record-focus-reference")
      Button(action: onOpen) { actionLabel(language.text(.iosCardOriginal), symbol: "doc.text") }
        .accessibilityIdentifier("record-focus-original")
      if let onManagePlaces {
        Button(action: onManagePlaces) { actionLabel(language.text(.iosCardManagePlaces), symbol: "mappin.and.ellipse") }
          .accessibilityIdentifier("record-focus-places")
      }
      if let onDelete {
        // The custom press style drops the red a destructive role would otherwise give it,
        // so the one irreversible action in this sheet is tinted by hand.
        Button(role: .destructive, action: onDelete) { actionLabel(language.text(.iosCardDelete), symbol: "trash").foregroundStyle(.red) }
          .disabled(deletionBusy).accessibilityIdentifier("record-focus-delete")
      }
    }.buttonStyle(TormiePressStyle())
  }
  private func actionHeight(_ height: CGFloat) -> CGFloat {
    // Match the card's privacy, source selection and service capability.
    // The focused menu lives outside the independently hosted Notes page.
    let hasTranscription = (voiceAccess == .available || voiceAccess == .choose) &&
      onRetryTranscription != nil && item.record.hasOriginalAudio
    let additionalActions: CGFloat = (onDelete == nil ? 0 : 48) + (onManagePlaces == nil ? 0 : 48)
    return min(typeSize.isAccessibilitySize ? 420 : (hasTranscription ? 280 : 220) + additionalActions, height * 0.55)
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
