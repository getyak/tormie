import AVKit
import CryptoKit
import PhotosUI
import SwiftUI
import UniformTypeIdentifiers

private struct RecordWritingSurface<Content: View, Footer: View>: View {
  @ViewBuilder let content: (CGFloat) -> Content
  @ViewBuilder let toolbar: () -> Footer

  var body: some View {
    VStack(spacing: 0) {
      GeometryReader { geometry in
        ScrollView { content(geometry.size.height) }
          .scrollDismissesKeyboard(.interactively)
          .clipped()
      }
      VStack(alignment: .leading, spacing: 0) {
        Divider()
        toolbar()
      }.background(Color(.systemBackground))
    }
  }
}

private struct RecordWritingToolbar<ExtraTools: View>: View {
  let control: WritingEditorControl
  @Binding var sourceMode: Bool
  @ViewBuilder let extraTools: () -> ExtraTools

  var body: some View {
    ViewThatFits(in: .horizontal) {
      HStack(spacing: 0) {
        formatting
        extraTools()
      }
      VStack(alignment: .leading, spacing: 0) {
        formatting
        HStack(spacing: 0) { extraTools() }
      }
    }.frame(maxWidth: .infinity, alignment: .leading)
      .buttonStyle(.plain).padding(.horizontal, 12)
  }

  private var formatting: some View { WritingTools(control: control, sourceMode: $sourceMode, tint: liveGreen) }
}

struct LiveCaptureSheet: View {
  @Bindable var store: WorkspaceStore
  var startWithAttachment = false
  var startWithPhotos = false
  @State private var choosePhoto = false
  @State private var pickedPhotos: [PhotosPickerItem] = []
  @State private var pickerOwner: WorkspaceIdentity?
  @State private var writingSession: UUID?
  @State private var importTask: Task<Void, Never>?
  @State private var importSession = CaptureImportSession()
  @State private var importing = false
  @State private var removingAttachment = false
  @Environment(\.dismiss) private var dismiss
  @State private var saving = false
  @State private var chooseFile = false
  @State private var localError: String?
  @State private var focused = false
  @State private var sourceMode = false
  @State private var editorControl = WritingEditorControl()
  @State private var location = CaptureLocation()
  @Environment(\.scenePhase) private var scenePhase
  private var stagedAttachment: QueuedCapture? { store.recordAttachment }
  private var originals: [ChatMediaDraft] { stagedAttachment?.recordOriginals ?? [] }
  private var remainingPhotos: Int { max(0, QueuedCapture.maximumRecordPhotos - originals.count) }
  private var canChoosePhotos: Bool { remainingPhotos > 0 && (stagedAttachment == nil || stagedAttachment?.kind == "image") }
  private var writingIsCurrent: Bool { pickerOwner != nil && pickerOwner == store.identity && writingSession == store.writingSessionID }
  var body: some View {
    NavigationStack {
      RecordWritingSurface { height in
        writingContent(height: height)
      } toolbar: {
        writingToolbar
      }
      .navigationTitle("New Record").navigationBarTitleDisplayMode(.inline).toolbar {
        ToolbarItem(placement: .topBarLeading) {
          Button("Close", systemImage: "xmark") {
            cancelImport(); location.cancel()
            guard writingIsCurrent else { dismiss(); return }
            Task {
              guard writingIsCurrent else { return }
              let saved = await store.saveWritingDraft()
              guard writingIsCurrent else { return }
              if saved { dismiss() } else { localError = store.error }
            }
          }.labelStyle(.iconOnly).frame(width: 44, height: 44).contentShape(Rectangle())
            .disabled(saving || removingAttachment)
        }
        ToolbarItem(placement: .topBarTrailing) {
          Button {
            guard writingIsCurrent else { return }
            localError = nil
            saving = true
            Task {
              defer { saving = false }
              guard writingIsCurrent else { return }
              let saved: Bool
              if let capture = stagedAttachment {
                saved = await store.resendCapture(capture, text: store.recordDraft, context: store.recordContext, clearsWritingDraft: true)
              } else { saved = await store.saveRecord() }
              guard writingIsCurrent else { return }
              if saved { dismiss() } else {
                localError = store.error
              }
            }
          } label: {
            // The dark appearance lightens the accent, so its label inverts with the background.
            if saving { ProgressView().tint(Color(.systemBackground)) } else { Text("Save").inverseFilledLabel() }
          }.disabled(saving || importing || removingAttachment || location.requesting || (stagedAttachment == nil && OriginalText.validate(store.recordDraft) == nil))
            .buttonStyle(.borderedProminent).tint(liveGreen)
            .accessibilityIdentifier("record-save")
        }
      }.task {
        pickerOwner = store.identity
        writingSession = store.writingSessionID
        store.beginWriting()
        if startWithPhotos {
          focused = !canChoosePhotos
          choosePhoto = canChoosePhotos
        } else if startWithAttachment && stagedAttachment == nil {
          focused = false
          chooseFile = true
        } else {
          focused = true
        }
      }
        .photosPicker(isPresented: $choosePhoto, selection: $pickedPhotos, maxSelectionCount: max(1, remainingPhotos),
          selectionBehavior: .ordered, matching: stagedAttachment == nil ? .any(of: [.images, .videos]) : .images,
          preferredItemEncoding: .current)
        .onChange(of: pickedPhotos) { _, items in importPhotos(items) }
        .fileImporter(
          isPresented: $chooseFile, allowedContentTypes: [.data], allowsMultipleSelection: false
        ) { result in
          if case .success(let urls) = result, let url = urls.first, writingIsCurrent {
            importTask = Task { await attach(url) }
          }
        }
        .onChange(of: store.connectionOwnerEpoch) { _, _ in cancelImport(); location.cancel(); dismiss() }
        .onChange(of: scenePhase) { _, next in if next == .background { location.cancel() } }
        .interactiveDismissDisabled(saving || removingAttachment)
        .onChange(of: store.recordDraft) { _, value in
          if writingIsCurrent, let draft = stagedAttachment { store.updateUnsentCapture(draft.id, text: value, context: store.recordContext) }
        }
        .onChange(of: store.recordContext.place) { _, _ in
          if writingIsCurrent, let draft = stagedAttachment { store.updateUnsentCapture(draft.id, text: store.recordDraft, context: store.recordContext) }
        }
        .onDisappear {
          cancelImport(); location.cancel()
          guard writingIsCurrent else { return }
          Task { if writingIsCurrent { await store.saveWritingDraft() } }
          if let draft = stagedAttachment { store.updateUnsentCapture(draft.id, text: store.recordDraft, immediate: true, context: store.recordContext) }
        }
    }
  }
  @ViewBuilder private var placeRow: some View {
    if location.requesting || store.recordContext.place != nil {
      HStack(spacing: 0) {
        if location.requesting {
          ProgressView("Finding location…").controlSize(.small).font(.footnote)
        } else if let place = store.recordContext.place {
          RecordPlaceLabel(place: place).accessibilityIdentifier("record-draft-place")
        }
        Button {
          if location.requesting { location.cancel() }
          else { location.cancel(); store.recordContext.place = nil }
        } label: {
          Image(systemName: "xmark").font(.caption.weight(.semibold))
            .frame(width: 44, height: 44).contentShape(Rectangle())
        }
        .buttonStyle(.plain).disabled(saving)
        .accessibilityLabel(location.requesting ? "Cancel location lookup" : "Remove location")
        .accessibilityIdentifier("record-clear-location")
      }
      .foregroundStyle(.secondary).padding(.leading, 10)
      .frame(maxWidth: .infinity, alignment: .leading)
    }
  }
  private func writingContent(height: CGFloat) -> some View {
    let photoHeight: CGFloat = originals.count > 1 ? 84 : (focused ? 110 : 180)
    let attachmentSpace: CGFloat = originals.isEmpty ? 0 : photoHeight + 48
    return VStack(alignment: .leading, spacing: 16) {
      MarkdownEditor(text: $store.recordDraft, focused: $focused, sourceMode: sourceMode, control: editorControl, tagTint: liveVoiceTint)
        .padding(.horizontal, 4)
        .overlay(alignment: .topLeading) {
          if store.recordDraft.isEmpty {
            Text("What would you like to keep?").font(.body).foregroundStyle(.tertiary)
              .padding(.horizontal, 9).padding(.top, 8)
              .allowsHitTesting(false).accessibilityHidden(true)
          }
        }
        .frame(height: max(120, height - attachmentSpace - 24))
        .disabled(saving)
      attachmentPreviews(height: photoHeight)
      if let error = localError {
        Text(error).font(.footnote).foregroundStyle(.secondary).accessibilityIdentifier("record-attachment-error")
      }
      if importing { ProgressView("Preparing attachments…") }
    }.padding(.horizontal, 20).padding(.vertical, 12)
  }

  @ViewBuilder private func attachmentPreviews(height: CGFloat) -> some View {
    if originals.count > 1 {
      ScrollView(.horizontal) {
        HStack(alignment: .top, spacing: 8) {
          ForEach(Array(originals.enumerated()), id: \.element.id) { index, media in
            attachmentPreview(media, index: index, height: height).frame(width: height, height: height, alignment: .top)
          }
        }
      }.scrollIndicators(.hidden).accessibilityIdentifier("record-attached-photos")
    } else if let media = originals.first {
      attachmentPreview(media, index: 0, height: height)
    }
  }
  @ViewBuilder private func attachmentPreview(_ media: ChatMediaDraft, index: Int, height: CGFloat) -> some View {
    if media.kind == "image" {
      ChatLocalImage(store: store, media: media, height: height, opensViewer: !importing && !saving && !removingAttachment)
        .accessibilityIdentifier(index == 0 ? "record-attached-photo" : "record-attached-photo-\(index + 1)")
        .overlay(alignment: .topTrailing) { removeAttachmentButton(media, index: index) }
    } else {
      HStack(spacing: 8) {
        Label(media.filename, systemImage: media.kind == "video" ? "video" : "doc").font(.callout).lineLimit(2)
        Spacer(minLength: 0)
        removeAttachmentButton(media, index: index)
      }
    }
  }
  private func removeAttachmentButton(_ media: ChatMediaDraft, index: Int) -> some View {
    Button {
      guard let owner = pickerOwner, let session = writingSession, writingIsCurrent else { return }
      removingAttachment = true
      localError = nil
      Task {
        if !(await store.removeWritingAttachment(media.id, owner: owner, session: session)), writingIsCurrent {
          localError = store.error ?? "The attachment couldn’t be removed. Try again."
        }
        removingAttachment = false
      }
    } label: {
      Image(systemName: "xmark").font(.caption.weight(.semibold))
        .frame(width: 26, height: 26).background(.regularMaterial, in: Circle())
        .frame(width: 44, height: 44).contentShape(Rectangle())
    }.buttonStyle(.plain).disabled(saving || importing || removingAttachment)
      .accessibilityLabel(media.kind == "image" ? "Remove photo \(index + 1)" : "Remove attachment")
  }

  @ViewBuilder private var writingToolbar: some View {
    placeRow.padding(.horizontal, 20)
    RecordWritingToolbar(control: editorControl, sourceMode: $sourceMode) {
      Button { focused = false; choosePhoto = true } label: {
        Image(systemName: "photo").font(.system(size: 17, weight: .medium))
          .frame(width: 44, height: 44).contentShape(Rectangle())
      }.disabled(!canChoosePhotos).accessibilityLabel("Insert image").accessibilityIdentifier("record-insert-image")
        .accessibilityHint(remainingPhotos == 0 ? "Photo limit reached" : "Select one or more photos")
      Menu {
        Button("Files", systemImage: "folder") { focused = false; chooseFile = true }
      } label: {
        Image(systemName: "paperclip").font(.system(size: 17, weight: .medium))
          .frame(width: 44, height: 44).contentShape(Rectangle())
      }.disabled(stagedAttachment != nil).accessibilityLabel("Insert file").accessibilityIdentifier("record-attach")
      Button {
        let owner = store.identity, session = store.writingSessionID
        location.request { place in
          guard owner != nil, owner == pickerOwner, owner == store.identity, session == store.writingSessionID else { return }
          store.recordContext.place = place
        }
      } label: {
        Image(systemName: "location").font(.system(size: 17, weight: .medium))
          .frame(width: 44, height: 44).contentShape(Rectangle())
      }.disabled(location.requesting).accessibilityLabel("Add current location")
        .accessibilityIdentifier("record-insert-location")
    }.disabled(saving || importing || removingAttachment)
    if let error = location.error {
      Text(error).font(.footnote).foregroundStyle(.secondary).accessibilityIdentifier("record-location-error")
        .padding(.horizontal, 20).padding(.bottom, 8)
    }
  }

  private func cancelImport() { importSession.cancel(); importTask?.cancel(); importing = false }
  private func importPhotos(_ items: [PhotosPickerItem]) {
    guard !items.isEmpty, writingIsCurrent else { return }
    pickedPhotos = []
    importTask?.cancel()
    let attempt = importSession.begin()
    importing = true; localError = nil; focused = false
    importTask = Task {
      defer { if importSession.accepts(attempt) { importing = false; focused = true } }
      var failures = 0
      var singleFailure: String?
      for item in items {
        guard !Task.isCancelled, importSession.accepts(attempt), writingIsCurrent else { return }
        // A record can include a group of photos or a single video. Import
        // photos in their selected order and explicitly report skipped videos.
        if items.count > 1, !item.supportedContentTypes.contains(where: { $0.conforms(to: .image) }) {
          failures += 1; singleFailure = "Attach a video on its own."
          continue
        }
        do {
          guard let imported = try await item.loadTransferable(type: ImportedCaptureMedia.self) else { throw ChatMediaError.unsupported }
          defer { try? FileManager.default.removeItem(at: imported.url.deletingLastPathComponent()) }
          guard !Task.isCancelled, importSession.accepts(attempt), writingIsCurrent else { return }
          if !(await stageAttachment(imported.url)) { failures += 1; singleFailure = store.error }
        } catch {
          failures += 1; singleFailure = "That original couldn’t be opened. Please try again."
        }
      }
      guard !Task.isCancelled, importSession.accepts(attempt), writingIsCurrent, failures > 0 else { return }
      if items.count == 1 { localError = singleFailure ?? "The original couldn’t be attached. Try again." }
      else {
        let summary = failures == 1 ? "1 item couldn’t be attached." : "\(failures) items couldn’t be attached."
        localError = [summary, singleFailure].compactMap { $0 }.joined(separator: " ")
      }
    }
  }
  private func attach(_ url: URL) async {
    guard !Task.isCancelled, writingIsCurrent else { return }
    let attempt = importSession.begin()
    importing = true; localError = nil; focused = false
    defer { if importSession.accepts(attempt) { importing = false; focused = true } }
    if !(await stageAttachment(url)), !Task.isCancelled, importSession.accepts(attempt), writingIsCurrent {
      localError = store.error ?? "The original couldn’t be attached. Try again."
    }
  }
  private func stageAttachment(_ url: URL) async -> Bool {
    guard !Task.isCancelled, writingIsCurrent, let owner = pickerOwner, let session = writingSession else { return false }
    let mime = (try? url.resourceValues(forKeys: [.contentTypeKey]).contentType?.preferredMIMEType) ?? "application/octet-stream"
    guard let draft = await store.stageRecordAttachment(url, mime: mime, owner: owner, writingSession: session),
      !Task.isCancelled, writingIsCurrent else { return false }
    if let imported = WritingFile.read(url), !imported.isEmpty,
      store.recordDraft.utf8.count + imported.utf8.count + (store.recordDraft.isEmpty ? 0 : 2) <= 256_000 {
      store.recordDraft += store.recordDraft.isEmpty ? imported : "\n\n" + imported
      store.updateUnsentCapture(draft.id, text: store.recordDraft, context: store.recordContext)
    }
    return true
  }
}
struct LiveVoiceSheet: View {
  @Bindable var store: WorkspaceStore
  @State var capture = VoiceCapture()
  var compactReview = false
  @State private var recordingTask: Task<Void, Never>?
  @State private var showAllRecordings = false
  @State private var recordingViewport: CGFloat = 560
  @State private var saving = false
  @State private var error: String?
  @Environment(\.dismiss) private var dismiss
  @Environment(\.dynamicTypeSize) private var typeSize
  private var showingReview: Bool { compactReview && !showAllRecordings }
  var body: some View {
    NavigationStack {
      ScrollView {
        if showingReview {
          completedRecording
        } else {
        VStack(alignment: .leading, spacing: 24) {
          if capture.recording || capture.starting {
            VoiceRecordingModule(capture: capture, store: store, cancelArmed: false, holding: false,
              locked: true, maximumHeight: max(140, recordingViewport - 48),
              finish: finishRecording, cancel: { recordingTask?.cancel(); capture.cancel(); dismiss() },
              allowAuthorizedOfflineTranscription: true)
          } else {
            TormieCompanion(state: .idle, size: 44, animated: false)
              .frame(maxWidth: .infinity).padding(.top, 24)
            Text("A voice record").font(.title2.weight(.medium))
            Text("Your original stays on this device.").font(.body).foregroundStyle(.secondary)
            Button {
              recordingTask?.cancel(); recordingTask = Task { await capture.start() }
            } label: {
              Label("Start recording", systemImage: "mic.fill").frame(maxWidth: .infinity, minHeight: 52)
            }.buttonStyle(.borderedProminent).disabled(saving)
            LiveCaptionPreview(capture: capture)
            VoiceTranscriptionChoice(store: store, allowAuthorizedOffline: true)
          }
          if !capture.recording, !capture.drafts.isEmpty {
            VStack(alignment: .leading, spacing: 8) {
              Text("Recordings on this device").font(.headline)
              ForEach(capture.drafts) { draft in
                Button {
                  error = nil
                  capture.select(draft.id)
                } label: {
                  HStack(alignment: .top, spacing: 12) {
                    VStack(alignment: .leading, spacing: 5) {
                      Text(
                        draft.phase == "recording"
                          ? "Interrupted recording"
                          : (draft.pendingCapture == nil ? "Original recording" : "Pending save"))
                      Text(draft.createdAt).font(.caption.monospacedDigit()).foregroundStyle(
                        .secondary)
                    }
                    Spacer()
                    if capture.selectedID == draft.id {
                      Image(systemName: "checkmark").accessibilityLabel("Selected")
                    }
                  }.frame(maxWidth: .infinity, minHeight: 44, alignment: .leading).padding(
                    .vertical, 5)
                }.buttonStyle(.plain).disabled(saving)
              }
            }
          }
          if let url = capture.savedURL, let draft = capture.selected, !capture.recording {
            ShareLink(item: url) {
              Label("Share original recording", systemImage: "square.and.arrow.up").frame(
                minHeight: 44)
            }
            if draft.pendingCapture != nil {
              Text("A save is waiting. Retry keeps the same recording and saved text.").font(
                .footnote
              ).foregroundStyle(.secondary)
            }
            if store.canTranscribeVoice, draft.pendingCapture == nil {
              Button {
                Task { await transcribe(draft, url: url) }
              } label: {
                Label("Save audio and transcribe", systemImage: "text.bubble").frame(
                  maxWidth: .infinity, minHeight: 48)
              }.buttonStyle(.borderedProminent).disabled(saving)
            } else if !store.canTranscribeVoice {
              Text("Transcription is unavailable. You can still save or share the original audio.")
                .font(.footnote).foregroundStyle(.secondary)
            }
            Button("Save original audio") { Task { await saveOriginal(draft, url: url) } }
              .buttonStyle(.borderedProminent).disabled(saving).frame(minHeight: 44)
            Text(
              "Your recording stays here until it’s saved. If saving doesn’t finish, you can try again."
            ).font(.caption).foregroundStyle(.secondary)
          }
          if saving {
            WorkspaceStateView(kind: .loading, title: "Saving recording…", compact: true)
          }
          if let error = error ?? capture.error {
            WorkspaceStateView(
              kind: .error, title: "Recording needs your attention", message: error, compact: true)
          }
        }.padding(24)
        }
      }.onGeometryChange(for: CGFloat.self, of: { $0.size.height }) { recordingViewport = $0 }
        .navigationTitle(showingReview ? "Recording ready" : "Voice").navigationBarTitleDisplayMode(.inline).toolbar {
        if showingReview {
          ToolbarItem(placement: .topBarLeading) {
            Menu {
              Button("Recordings on this device", systemImage: "tray") { showAllRecordings = true }
              if let url = capture.savedURL {
                ShareLink(item: url) { Label("Share original", systemImage: "square.and.arrow.up") }
              }
            } label: {
              Image(systemName: "ellipsis").frame(width: 44, height: 44)
            }.disabled(saving).accessibilityLabel("Recording options")
          }
        }
        ToolbarItem(placement: .topBarTrailing) {
          Button("Close") {
            recordingTask?.cancel(); capture.stop()
            dismiss()
          }.disabled(saving)
        }
      }
    }.task(id: store.voiceCaptionContextKey) { capture.bind(identity: store.identity, client: store.client, liveCaptionsAvailable: store.canUseLiveCaptions) }
      .onDisappear { recordingTask?.cancel(); capture.stop() }
      .interactiveDismissDisabled(saving)
      .presentationDetents(typeSize.isAccessibilitySize ? [.large] : (showingReview ? [.height(340), .large] : [.medium, .large]))
      .presentationDragIndicator(.visible)
      .presentationBackground(notesCanvas)
  }
  private func finishRecording() {
    recordingTask?.cancel()
    recordingTask = Task {
      saving = true
      let id = capture.selectedID
      await capture.finish()
      saving = false
      if capture.selectedID == id { await queueCompleted() }
    }
  }
  private var completedRecording: some View {
    VStack(alignment: .leading, spacing: 16) {
      if let url = capture.savedURL, let draft = capture.selected {
        ChatAudioPlayer(localURL: url, title: "Original recording")
          .frame(maxWidth: .infinity, alignment: .leading)
          .padding(.horizontal, 8).padding(.vertical, 6)
          .background(liveSurface, in: RoundedRectangle(cornerRadius: 16))
        Button {
          Task { await saveOriginal(draft, url: url) }
        } label: {
          HStack(spacing: 8) {
            if saving { ProgressView().tint(Color(.systemBackground)) }
            Text(saving ? "Saving…" : (draft.pendingCapture == nil ? "Save original audio" : "Retry save"))
              .inverseFilledLabel()
          }.font(.body.weight(.semibold)).frame(maxWidth: .infinity, minHeight: 50)
        }.buttonStyle(.borderedProminent).tint(liveGreen).disabled(saving)
          .accessibilityIdentifier("voice-review-save")
        HStack(alignment: .center, spacing: 12) {
          Text("Kept on this device. Save adds it to Records.")
            .font(.caption).foregroundStyle(.secondary)
            .fixedSize(horizontal: false, vertical: true)
          Spacer(minLength: 0)
          if store.canTranscribeVoice, draft.pendingCapture == nil {
            Button("Transcribe & save") { Task { await transcribe(draft, url: url) } }
              .font(.footnote).tint(liveGreen).frame(minHeight: 44).disabled(saving)
              .accessibilityIdentifier("voice-review-transcribe")
          }
        }
      } else {
        WorkspaceStateView(kind: .error, title: "Recording couldn’t be opened",
          message: "Check the recordings saved on this device.", compact: true,
          actionTitle: "Saved recordings", action: { showAllRecordings = true })
      }
      if let error = error ?? capture.error {
        Text(error).font(.footnote).foregroundStyle(.red)
          .fixedSize(horizontal: false, vertical: true)
          .accessibilityIdentifier("voice-review-error")
      }
    }.padding(.horizontal, 20).padding(.top, 16).padding(.bottom, 24)
  }
  private func queueCompleted(transcribe: Bool? = nil) async {
    guard let draft = capture.selected, let url = capture.savedURL, !saving else { return }
    saving = true
    defer { saving = false }
    if await store.queueMediaCapture(url, owner: draft.identity, mime: "audio/mp4", id: draft.id, createdAt: draft.createdAt,
      timezone: draft.timezone, recordingID: draft.id, transcribe: transcribe, duration: capture.duration,
      recoveredCapture: draft.pendingCapture) { dismiss() }
    else { error = "The original is still here. Try saving it again." }
  }
  private func transcribe(_ draft: AudioDraft, url _: URL) async {
    guard capture.selected?.id == draft.id else { return }
    // A legacy pending save already owns its transcript and request identity.
    // Reopening it never grants permission to invoke ASR again.
    await queueCompleted(transcribe: draft.pendingCapture == nil)
  }
  private func saveOriginal(_ draft: AudioDraft, url _: URL) async {
    guard capture.selected?.id == draft.id else { return }
    await queueCompleted(transcribe: false)
  }

}
struct LiveRecordDetail: View {
  @Bindable var store: WorkspaceStore
  let record: ServiceRecord
  @Environment(\.dismiss) private var dismiss
  @State private var editing = false
  @State private var draft = ""
  @State private var saving = false
  @State private var detailOwner: WorkspaceIdentity?
  @State private var detailSession: UUID?
  @State private var shareRequest: RecordShareRequest?
  @State private var showsOriginalPhotos = false
  @State private var isReadingDetail = false
  @State private var reminderTarget: ReminderEditorTarget?
  @State private var editingPlaces = false
  @State private var transcribing = false
  @State private var transcriptionRequest = UUID()
  @State private var editingTranscript = false
  @State private var transcriptDraft = ""
  @State private var editingBasis: ServiceRecord?
  @State private var transcriptBasis: ServiceRecord?
  var current: ServiceRecord {
    let detail = store.inspectedRecord?.record ?? record
    guard let synced = store.records.first(where: { $0.id == detail.id }) else { return detail }
    return RecordMerge.apply(existing: [detail], incoming: [synced]).first ?? detail
  }
  /// Long identifiers must not be hyphenated: a dash inside a hash reads as part of it.
  private func unbrokenIdentifier(_ value: String, monospaced: Bool = false) -> some View {
    ScrollView(.horizontal) {
      Text(value).font(monospaced ? .caption.monospaced() : .caption).fixedSize().textSelection(.enabled)
    }
  }
  /// The wire timestamp is provenance, not the headline a reader wants.
  private var capturedAtLabel: String {
    guard let date = RecordTimestamp.date(current.capturedAt) else { return current.capturedAt }
    var style = Date.FormatStyle(date: .long, time: .shortened)
    style.timeZone = current.meta?.timezone.flatMap { TimeZone(identifier: $0) } ?? .current
    return date.formatted(style)
  }
  var body: some View {
    NavigationStack {
      ScrollView {
        VStack(alignment: .leading, spacing: 20) {
          VStack(alignment: .leading, spacing: 2) {
            Text(capturedAtLabel).font(.subheadline).foregroundStyle(.secondary)
            Text(current.capturedAt).font(.caption2.monospacedDigit()).foregroundStyle(.tertiary)
              .textSelection(.enabled)
          }
          if let location = current.meta?.captureContext?.savedLocationLabel { RecordPlaceLabel(label: location) }
          if editing {
            TextEditor(text: $draft).font(.body).frame(minHeight: 230)
          } else {
            RecordTaggedText(text: current.text, catalog: current.tags ?? [])
              .textSelection(.enabled)
          }
          if let words = current.attachedTranscriptText {
            VStack(alignment: .leading, spacing: 8) {
              Text(current.meta?.transcript?.edited == true ? "Corrected from audio" : "From audio").font(.caption).foregroundStyle(.secondary)
              if editingTranscript {
                TextEditor(text: $transcriptDraft).font(.body).frame(minHeight: 180)
                HStack {
                  Button("Cancel") { editingTranscript = false }.disabled(saving)
                  Spacer()
                  Button("Save corrected text") {
                    saving = true
                    Task {
                      if await store.editTranscript(record: transcriptBasis ?? current, text: transcriptDraft) { editingTranscript = false }
                      saving = false
                    }
                  }.disabled(saving || transcriptDraft.utf8.count > 256_000)
                }.frame(minHeight: 44)
              } else {
                Text(words).font(.body).lineSpacing(5).textSelection(.enabled)
                Button("Correct recognized text") { transcriptDraft = words; transcriptBasis = current; editingTranscript = true }.frame(minHeight: 44).disabled(editing || saving)
              }
            }
          }
          if current.voiceProcessing?.status == "needs_review", let words = current.voiceProcessing?.resultText {
            VStack(alignment: .leading, spacing: 8) {
              Text("Recognized text to review").font(.headline)
              Text("The record changed while transcription was running. Your saved words are kept.").font(.caption).foregroundStyle(.secondary)
              Text(words).font(.body).textSelection(.enabled)
              Button("Copy recognized text") { UIPasteboard.general.string = words }.frame(minHeight: 44)
            }
          }
          let photos = ShareCardDocument.record(current).images
          if !photos.isEmpty {
            RecordPhotoGroup(client: store.client, identity: detailOwner, assets: photos,
              recordID: current.id, maximumHeight: 400)
            DisclosureGroup("Original photo files", isExpanded: $showsOriginalPhotos) {
              if showsOriginalPhotos {
                ForEach(photos) { asset in
                  LiveAssetView(client: store.client, asset: asset, identity: detailOwner, showsImagePreview: false)
                }
              }
            }
          }
          ForEach((current.assets ?? []).filter { $0.mimeType?.lowercased().hasPrefix("image/") != true }) { asset in
            LiveAssetView(client: store.client, asset: asset, identity: detailOwner)
          }
          if (store.config?.capabilities.voiceJobs == true ? current.hasOriginalAudio : current.canTranscribeOriginalAudio), store.canTranscribeVoice, store.config?.voice?.recordTranscript == true {
            Button(transcribing ? "Transcribing…" : "Transcribe with Doubao", systemImage: "text.bubble") {
              let original = current
              transcribing = true
              Task {
                let completed = await store.transcribeSavedVoice(original, requestID: transcriptionRequest)
                if completed { transcriptionRequest = UUID() }
                transcribing = false
              }
            }.disabled(transcribing || saving || editing || editingTranscript || store.voiceTextState(for: current) == .inProgress).frame(minHeight: 44)
              .accessibilityIdentifier("record-transcribe")
          }
          if let meta = current.meta {
            VStack(alignment: .leading, spacing: 8) {
              Text("Source").font(.headline)
              if current.bodyIsDerivedTranscript, let provider = meta.transcript?.provider {
                Text("Speech to text · " + provider).font(.caption).foregroundStyle(.secondary)
              }
              if let capture = meta.systemCapture {
                Text(capture.channel == "share" ? "Shared original" : "Quick capture")
                ForEach(capture.sourceURLs, id: \.self) { raw in
                  if let url = URL(string: raw), ["https", "http"].contains(url.scheme ?? "") {
                    Link(raw, destination: url).font(.footnote)
                  }
                }
                if let supplied = capture.suppliedText, supplied != current.text {
                  DisclosureGroup("Originally supplied text") { Text(supplied).textSelection(.enabled) }
                }
              }
              Text(meta.source ?? "Unknown source")
              if let id = meta.sourceID { unbrokenIdentifier(id) }
              if let hash = meta.sourceHash {
                DisclosureGroup("Source fingerprint") { unbrokenIdentifier(hash, monospaced: true) }
              }
              if let timezone = meta.timezone {
                Text("Time zone · " + timezone).font(.caption).foregroundStyle(.secondary)
              }
              if let html = meta.originalHTML {
                DisclosureGroup("Original imported HTML") {
                  Text(html).font(.footnote.monospaced()).textSelection(.enabled)
                }
              }
            }
          }
          Text("Version \(current.version)").font(.footnote).foregroundStyle(.secondary)
          if store.voiceFeedbackNeedsReview(for: current) {
            Text("The record changed before your requested AI feedback. Review it and ask again when ready.")
              .font(.caption).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
          }
          let versions = (store.inspectedRecord?.versions ?? []).filter { $0.version < current.version }
          if !versions.isEmpty {
            Divider()
            Text("Previous versions").font(.headline)
            ForEach(versions) { version in
              VStack(alignment: .leading, spacing: 7) {
                Text("Version \(version.version)").font(.caption.weight(.semibold))
                Text(version.text).font(.body).textSelection(.enabled)
                if version.meta?.textLayer != "derived_transcript", let words = version.meta?.transcript?.text {
                  Text(version.meta?.transcript?.edited == true ? "Corrected from audio" : "From audio").font(.caption).foregroundStyle(.secondary)
                  Text(words).font(.body).textSelection(.enabled)
                }
              }
            }
          }
          if store.detailLoading {
            ProgressView().accessibilityLabel("Loading previous versions")
          } else if store.detailError != nil {
            WorkspaceRetryControl(title: "Retry version history") { Task { await store.open(record) } }
          }
          if let error = store.error {
            WorkspaceStateView(
              kind: .error, title: "This action didn’t finish", message: error, compact: true)
          }
          if saving {
            WorkspaceStateView(kind: .loading, title: "Saving this version…", compact: true)
          }
          if !editing {
            if current.version > 0, store.config?.capabilities.notePlaces == true,
              let detailSession, detailSession == store.connectionOwnerEpoch {
              Button("Manage Places", systemImage: "mappin.and.ellipse") { editingPlaces = true }
                .frame(minHeight: 44).accessibilityIdentifier("record-detail-places")
            }
            if store.config?.capabilities.sharedLibrary == true, detailOwner == store.identity,
              let epoch = store.connectionOwnerEpoch {
              NavigationLink {
                LibraryOrganizationDetail(access: LibraryAccess(store: store, epoch: epoch), record: current)
              } label: { Label("Library organization", systemImage: "books.vertical") }
                .frame(minHeight: 44).accessibilityIdentifier("record-library-organization")
            }
            if let owner = detailOwner, owner == store.identity {
              Button("Remind me", systemImage: "bell") {
                if let account = try? SystemCaptureAccount(origin: owner.origin, userID: owner.userID) {
                  reminderTarget = ReminderEditorTarget(account: account, recordID: current.id, version: current.version)
                }
              }.frame(minHeight: 44).accessibilityIdentifier("record-remind-me")
            }
            Button("Reference in conversation") {
              store.referenceRecord(current)
              dismiss()
            }.frame(minHeight: 44)
            if store.config?.capabilities.ai == true {
              Button("Ask Tormie about this record") {
                Task { await store.requestFeedback(current) }
              }.frame(minHeight: 44)
            }
          }
        }.padding(24)
      }.navigationTitle("Original record").navigationBarTitleDisplayMode(.inline)
        .task { detailOwner = store.identity; detailSession = store.writingSessionID }
        .onAppear { isReadingDetail = true }
        .onDisappear { isReadingDetail = false }
        .sheet(item: $reminderTarget) { RecordReminderEditor(target: $0) }
        .sheet(isPresented: $editingPlaces) {
          if let detailSession {
            NotePlaceEditor(access: NotePlacesAccess(store: store, epoch: detailSession), recordID: record.id)
          }
        }
        .sheet(item: $shareRequest) { request in
          if request.isCurrent(in: store) {
            ShareCardStudio(document: request.document, client: store.client, owner: request.owner,
              isCurrent: { request.isCurrent(in: store) })
          }
        }
        .modifier(ScreenshotShareSuggestion(enabled: canShareCard && shareRequest == nil,
          session: store.writingSessionID, surface: current.id, bottomInset: 16,
          records: { [current] }, share: presentShare))
        .toolbar {
        ToolbarItem(placement: .topBarLeading) { Button("Done") { dismiss() }.disabled(saving) }
        ToolbarItem(placement: .topBarTrailing) {
          if editing {
            Button("Save version") {
              saving = true
              Task {
                if let detailSession, await store.edit(record: editingBasis ?? current, text: draft, sessionID: detailSession) {
                  editing = false
                }
                saving = false
              }
            }.disabled(saving || !OriginalText.canSaveEdit(draft, hasSavedAttachment: (editingBasis ?? current).assets?.isEmpty == false))
          } else {
            Button("Edit") {
              draft = current.text
              editingBasis = current
              editing = true
            }.disabled(saving || editingTranscript)
          }
        }
        ToolbarItem(placement: .topBarTrailing) {
          Button("Share card", systemImage: "square.and.arrow.up") { presentShare(.record(current)) }
            .labelStyle(.iconOnly).disabled(!canShareCard).accessibilityIdentifier("record-detail-share")
        }
      }
    }
    .onChange(of: store.writingSessionID) { _, _ in shareRequest = nil; dismiss() }
  }
  private var canShareCard: Bool {
    isReadingDetail && detailOwner != nil && detailOwner == store.identity && detailSession == store.writingSessionID && !editing
      && !editingTranscript && !saving && reminderTarget == nil && !editingPlaces && ShareCardDocument.record(current).hasContent
  }
  private func presentShare(_ document: ShareCardDocument) {
    guard canShareCard, let owner = detailOwner, let session = detailSession else { return }
    shareRequest = RecordShareRequest(document: document, owner: owner, session: session)
  }
}
struct SourcePreviewButton: View {
  let sources: [SourceReference]
  var heading = "Sources"
  var label: String? = nil
  var assets: (SourceReference) -> [ServiceAsset] = { $0.assets ?? [] }
  let onOpen: (SourceReference) -> Void
  @Environment(\.beforeOriginalPresentation) private var beforeOriginalPresentation
  @State private var showing = false
  @State private var selected: SourceReference?

  var body: some View {
    if !sources.isEmpty {
      Button {
        beforeOriginalPresentation()
        showing = true
      } label: {
        Label(label ?? (sources.count == 1 ? "1 source" : "\(sources.count) sources"),
          systemImage: heading == "Sources" ? "link" : "book")
          .font(.caption.weight(.medium)).foregroundStyle(.secondary)
          .padding(.horizontal, 4).frame(minHeight: 44, alignment: .leading)
          .contentShape(Rectangle())
      }.buttonStyle(.plain)
        .accessibilityIdentifier("source-preview-trigger")
        .sheet(isPresented: $showing, onDismiss: {
          if let selected {
            self.selected = nil
            onOpen(selected)
          }
        }) {
          SourcePreviewSheet(sources: sources, heading: heading, assets: assets, onClose: { showing = false }) {
            selected = $0
            showing = false
          }
        }
    }
  }
}

struct SourcePreviewSheet: View {
  let sources: [SourceReference]
  var heading = "Sources"
  var assets: (SourceReference) -> [ServiceAsset] = { $0.assets ?? [] }
  let onClose: () -> Void
  let onOpen: (SourceReference) -> Void
  @Environment(\.dynamicTypeSize) private var dynamicTypeSize
  private let ink = Color(uiColor: .label)
  private let annotation = Color(uiColor: .secondaryLabel)
  private var detents: Set<PresentationDetent> {
    sources.count == 1 && !dynamicTypeSize.isAccessibilitySize ? [.fraction(0.34), .large] : [.medium, .large]
  }

  var body: some View {
    NavigationStack {
      ScrollView {
        LazyVStack(alignment: .leading, spacing: 0) {
          ForEach(Array(sources.enumerated()), id: \.offset) { index, source in
            if index > 0 { Divider() }
            entry(source).padding(.vertical, 14)
          }
        }.frame(maxWidth: 480).padding(.horizontal, 24).frame(maxWidth: .infinity)
      }
      .navigationTitle(heading).navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .topBarTrailing) {
          Button("Close sources", systemImage: "xmark", action: onClose).labelStyle(.iconOnly)
        }
      }
    }
    .foregroundStyle(ink)
    .tint(ink)
    .presentationBackground(Color(uiColor: .systemBackground))
    .presentationDetents(detents)
    .presentationDragIndicator(.visible)
  }

  private func entry(_ source: SourceReference) -> some View {
    let transcript = source.coordinate == "derived_transcript"
    let layer = transcript ? "Derived transcript" : source.purpose == "attachment" ? "Attachment record" : "Original"
    let excerpt = source.quote.trimmingCharacters(in: .whitespacesAndNewlines)
    let prefix = String(excerpt.prefix(420))
    return VStack(alignment: .leading, spacing: 8) {
      Label("\(layer) · v\(source.version)", systemImage: transcript ? "text.alignleft" : "doc.text")
        .font(.caption.weight(.semibold)).foregroundStyle(annotation)
      if !prefix.isEmpty {
        Text(prefix + (prefix.count < excerpt.count ? "…" : ""))
          .font(.subheadline).lineSpacing(3).lineLimit(5)
          .fixedSize(horizontal: false, vertical: true).padding(.leading, 10)
          .overlay(alignment: .leading) {
            Capsule().fill(annotation.opacity(0.35)).frame(width: 2).accessibilityHidden(true)
          }
      }
      ForEach(assets(source)) { asset in
        Label(asset.filename ?? "Original attachment", systemImage: "paperclip")
          .font(.caption).foregroundStyle(annotation).lineLimit(2)
      }
      Button {
        onOpen(source)
      } label: {
        Label(transcript ? "Open transcript" : "Open original", systemImage: "arrow.up.right")
          .font(.footnote.weight(.semibold)).frame(minHeight: 44)
          .contentShape(Rectangle())
      }.buttonStyle(.plain)
        .accessibilityLabel("\(transcript ? "Open transcript" : "Open original"), version \(source.version)")
        .accessibilityIdentifier("source-preview-open")
    }.frame(maxWidth: .infinity, alignment: .leading)
  }
}

struct LiveSourceSheet: View {
  @Bindable var store: WorkspaceStore
  let source: SourceReference
  var referencedAssets: [ServiceAsset] = []
  var presentedFromChat = false
  var noteEditEpoch: UUID? = nil
  @Environment(\.dismiss) private var dismiss
  @State private var original: ServiceRecord?
  @State private var citedVersion: RecordVersion?
  @State private var originalOwner: WorkspaceIdentity?
  @State private var error: String?
  @State private var draftError: String?
  @State private var loading = true
  @State private var showCurrent = false
  private var currentOriginal: ServiceRecord? {
    originalOwner == store.identity ? original : nil
  }
  private var exactAssets: [ServiceAsset] {
    if originalOwner == store.identity, let citedVersion, let assets = citedVersion.assets { return assets }
    if !referencedAssets.isEmpty { return referencedAssets }
    return currentOriginal?.version == source.version ? (currentOriginal?.assets ?? []) : []
  }
  private var exactText: String {
    guard originalOwner == store.identity, let citedVersion else { return source.quote }
    return citedVersion.text(for: source)
  }
  var body: some View {
    NavigationStack {
      ScrollView {
        LazyVStack(alignment: .leading, spacing: 20) {
          Text("Referenced record · version \(source.version)").font(.headline)
          if !exactText.isEmpty {
            Text(exactText).font(.body).lineSpacing(5).textSelection(.enabled)
          }
          if let epoch = noteEditEpoch, epoch == store.connectionOwnerEpoch,
            store.noteEditDraftAvailable, let original = currentOriginal, original.version == source.version,
            source.coordinate == nil || source.coordinate == "original_text", let target = original.noteEditSource {
            Button("Draft note update", systemImage: "square.and.pencil") {
              do {
                try store.draftNoteEdit(from: target, epoch: epoch)
                dismiss()
              } catch { draftError = error.localizedDescription }
            }.buttonStyle(.bordered).controlSize(.large).accessibilityIdentifier("source-draft-note-update")
            if let draftError { Text(draftError).font(.footnote).foregroundStyle(.secondary) }
          }
          ForEach(exactAssets) { asset in
            LiveAssetView(client: store.client, asset: asset, identity: store.identity)
          }
          if let original = currentOriginal, original.version != source.version {
            DisclosureGroup(isExpanded: $showCurrent) {
              if showCurrent {
                VStack(alignment: .leading, spacing: 16) {
                  Text(original.text).font(.body).textSelection(.enabled)
                  ForEach(original.assets ?? []) { asset in
                    LiveAssetView(client: store.client, asset: asset, identity: store.identity)
                  }
                }.padding(.top, 12)
              }
            } label: {
              Text("Current original · version \(original.version)").foregroundStyle(.secondary)
            }
          }
          if loading {
            ProgressView().accessibilityLabel("Loading cited version")
          } else if let error {
            WorkspaceStateView(kind: .error, title: "Couldn’t load the cited version", message: error,
              compact: true, actionTitle: "Try again", action: { Task { await loadOriginal() } })
          }
        }.padding(24)
      }.navigationTitle("Source").navigationBarTitleDisplayMode(.inline).toolbar {
        ToolbarItem(placement: .topBarTrailing) {
          if presentedFromChat {
            Button("Back to chat") { dismiss() }
              .accessibilityIdentifier("source-return-to-chat")
          } else {
            Button("Done", systemImage: "xmark") { dismiss() }.labelStyle(.iconOnly)
          }
        }
      }
    }.tint(.primary)
      .task(id: source.citationKey + "|" + (store.identity?.storageKey ?? "")) { await loadOriginal() }
  }
  private func loadOriginal() async {
    let owner = store.identity
    if originalOwner != owner { original = nil; citedVersion = nil; showCurrent = false }
    originalOwner = owner
    loading = true
    error = nil
    defer { if store.identity == owner { loading = false } }
    do {
      guard let client = store.client else { throw WorkspaceError.notAuthenticated }
      let result = try await client.record(source.recordID)
      try Task.checkCancellation()
      guard store.identity == owner else { return }
      guard result.record.id.caseInsensitiveCompare(source.recordID) == .orderedSame else { throw WorkspaceError.invalidResponse }
      original = result.record
      if result.record.version == source.version {
        let record = result.record
        citedVersion = RecordVersion(version: record.version, text: record.text, createdAt: record.createdAt,
          assets: record.assets, meta: record.meta)
      } else {
        citedVersion = result.versions?.first { $0.version == source.version }
        if citedVersion == nil { error = "The saved quote is still available." }
      }
    } catch {
      if !Task.isCancelled, store.identity == owner {
        self.error = "The quoted version remains here. Check your connection and try again."
      }
    }
  }
}
struct NoteEditReviewPresentation: Identifiable {
  let message: ServiceMessage
  let epoch: UUID
  var id: String { message.id }
}

struct LiveNoteEditReview: View {
  @Bindable var store: WorkspaceStore
  let presentation: NoteEditReviewPresentation
  @Environment(\.dismiss) private var dismiss
  @State private var proposal: NoteEditProposal?
  @State private var savedVersion: Int?
  @State private var error: String?
  @State private var loading = true
  @State private var saving = false

  var body: some View {
    NavigationStack {
      ScrollView {
        VStack(alignment: .leading, spacing: 20) {
          if store.connectionOwnerEpoch == presentation.epoch {
            if let version = savedVersion ?? proposal?.appliedVersion {
              Label("Saved as note version \(version).", systemImage: "checkmark.circle")
                .accessibilityIdentifier("note-update-saved")
            } else if let proposal {
              comparison("Current original · version \(proposal.currentVersion)", words: proposal.currentText)
              comparison("Suggested wording", words: proposal.text)
              reviewActions(proposal)
            } else if loading {
              ProgressView().accessibilityLabel("Loading note update")
            } else {
              WorkspaceStateView(kind: .error, title: "Couldn’t load the note update", message: error,
                compact: true, actionTitle: "Try again", action: { Task { await load() } })
            }
            if proposal != nil, let error { Text(error).font(.footnote).foregroundStyle(.red) }
          }
        }.frame(maxWidth: .infinity, alignment: .leading).padding(24)
      }.navigationTitle("Review note update").navigationBarTitleDisplayMode(.inline)
        .toolbar {
          ToolbarItem(placement: .cancellationAction) { Button("Done") { dismiss() }.disabled(saving) }
        }
    }.task { await load() }
      .onChange(of: store.connectionOwnerEpoch) { _, epoch in
        if epoch != presentation.epoch { dismiss() }
      }
      .interactiveDismissDisabled(saving)
  }

  private func comparison(_ title: String, words: String) -> some View {
    VStack(alignment: .leading, spacing: 8) {
      Text(title).font(.subheadline.weight(.semibold)).accessibilityAddTraits(.isHeader)
      Text(words.isEmpty ? "No written text" : words).textSelection(.enabled)
    }.frame(maxWidth: .infinity, alignment: .leading).padding(14)
      .background(Color(uiColor: .secondarySystemBackground), in: RoundedRectangle(cornerRadius: 12))
  }

  @ViewBuilder private func reviewActions(_ proposal: NoteEditProposal) -> some View {
    if proposal.currentVersion != proposal.baseVersion {
      Text("This suggestion was drafted for version \(proposal.baseVersion). Request an update for the current version.")
        .font(.footnote).foregroundStyle(.secondary)
      if store.noteEditDraftAvailable, !proposal.currentText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
        Button("Draft update for current version") {
          let source = SourceReference(recordID: proposal.recordId, version: proposal.currentVersion,
            quote: proposal.currentText, purpose: "reference", coordinate: "original_text")
          do {
            try store.draftNoteEdit(from: source, epoch: presentation.epoch)
            dismiss()
          } catch { self.error = error.localizedDescription }
        }.buttonStyle(.bordered).controlSize(.large)
      }
    } else if proposal.canSave {
      Button {
        saving = true
        Task { await save(proposal) }
      } label: {
        Text(saving ? "Saving…" : "Save note version").inverseFilledLabel()
      }.buttonStyle(.borderedProminent).tint(liveGreen).controlSize(.large).disabled(saving)
        .accessibilityIdentifier("save-note-update-version")
    } else {
      Text("The current version already has these words.").font(.footnote).foregroundStyle(.secondary)
    }
  }

  private func load() async {
    guard store.connectionOwnerEpoch == presentation.epoch else { return }
    loading = true
    proposal = nil
    error = nil
    defer { loading = false }
    do { proposal = try await store.reviewNoteEdit(presentation.message, epoch: presentation.epoch) }
    catch is CancellationError {} catch {
      if store.connectionOwnerEpoch == presentation.epoch { self.error = error.localizedDescription }
    }
  }

  private func save(_ proposal: NoteEditProposal) async {
    defer { saving = false }
    error = nil
    do {
      savedVersion = try await store.saveNoteEdit(proposal, for: presentation.message, epoch: presentation.epoch).version
    } catch let request as ServiceRequestError where request.status == 409 &&
      (request.code == "version_conflict" || request.code == "note_edit_target_changed") {
      await load()
    } catch is CancellationError {} catch {
      if store.connectionOwnerEpoch == presentation.epoch { self.error = error.localizedDescription }
    }
  }
}

struct LiveAssetView: View {
  let client: ServiceClient?
  let asset: ServiceAsset
  var identity: WorkspaceIdentity? = nil
  var showsImagePreview = true
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @Environment(\.recordPhotoLoader) private var recordPhotoLoader
  @State private var previewFailed = false
  @State private var reloadToken = 0
  @State private var url: URL?
  @State private var player: AVPlayer?
  @State private var error: String?
  @State private var loading = false
  @State private var activeRequest = ""
  @State private var loadTask: Task<Void, Never>?
  private var requestKey: String { (identity?.storageKey ?? "") + "|" + asset.id + "|" + (asset.sha256 ?? "") }
  private var readyURL: URL? { activeRequest == requestKey ? url : nil }
  private var readyPlayer: AVPlayer? { activeRequest == requestKey ? player : nil }
  var body: some View {
    VStack(alignment: .leading, spacing: 10) {
      Label(asset.filename ?? "Original attachment", systemImage: "paperclip")
        .font(.subheadline).lineLimit(2)
      if showsImagePreview, asset.mimeType?.lowercased().hasPrefix("image/") == true {
        LiveImagePreview(client: client, identity: identity, asset: asset, height: 440, adaptive: true, opensViewer: true,
          reloadToken: reloadToken, onFailure: { previewFailed = true })
        if previewFailed {
          WorkspaceRetryControl(title: "Reload image") { previewFailed = false; reloadToken += 1 }
        }
      } else if asset.mimeType?.hasPrefix("video/") == true {
        ZStack {
          Color(.tertiarySystemFill)
          if let player = readyPlayer {
            VideoPlayer(player: player).transition(.opacity)
          } else {
            Label("Original video", systemImage: "play.rectangle").foregroundStyle(.secondary)
          }
        }.frame(height: 220).clipShape(RoundedRectangle(cornerRadius: 12))
          .animation(reduceMotion ? nil : .easeOut(duration: 0.18), value: readyPlayer != nil)
      } else if asset.mimeType?.hasPrefix("audio/") == true {
        ChatAudioPlayer(client: client, asset: asset, owner: identity)
      }
      if let url = readyURL {
        ShareLink(item: url) {
          Label("Open or export original", systemImage: "square.and.arrow.up").frame(minHeight: 44)
        }
      } else if activeRequest == requestKey, loading {
        ProgressView().frame(minHeight: 44).accessibilityLabel("Preparing original")
      } else if activeRequest == requestKey, error != nil {
        WorkspaceRetryControl(title: "Reload attachment", action: startLoad)
      } else {
        Button(action: startLoad) {
          Label("Load original", systemImage: "arrow.down.circle").frame(minHeight: 44)
        }
      }
    }
    .task(id: requestKey) { reset() }
    .onDisappear { loadTask?.cancel(); player?.pause() }
  }
  private func reset() {
    loadTask?.cancel()
    player?.pause()
    player = nil
    url = nil
    error = nil
    previewFailed = false
    loading = false
    activeRequest = requestKey
  }
  private func startLoad() {
    reset()
    loading = true
    loadTask = Task { await load() }
  }
  private func load() async {
    let requested = requestKey
    defer { if activeRequest == requested { loading = false } }
    do {
      guard let identity else { throw WorkspaceError.notAuthenticated }
      var local: Data?
      if asset.mimeType?.lowercased().hasPrefix("image/") == true {
        do { local = try await recordPhotoLoader?(asset, identity) }
        catch is CancellationError { throw CancellationError() }
        catch { if client == nil { throw error } }
      }
      let data: Data
      if let local { data = local }
      else {
        guard let client,
          (try? WorkspaceIdentity(baseURL: client.baseURL, userID: identity.userID)) == identity
        else { throw WorkspaceError.notAuthenticated }
        data = try await client.bytes(asset: asset)
      }
      try Task.checkCancellation()
      guard activeRequest == requested else { return }
      let owner = identity.storageKey
      let filename = URL(fileURLWithPath: asset.filename ?? "attachment").lastPathComponent
      let identifier = SHA256.hash(data: Data(asset.id.utf8)).map { String(format: "%02x", $0) }.joined()
      let file = try await Task.detached(priority: .utility) {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent("Tormie-Asset-Previews/" + owner)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let file = folder.appendingPathComponent(identifier + "-" + filename)
        try data.write(to: file, options: .atomic)
        try FileManager.default.setAttributes(
          [.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication], ofItemAtPath: file.path)
        return file
      }.value
      try Task.checkCancellation()
      guard activeRequest == requested else { return }
      url = file
      if asset.mimeType?.hasPrefix("audio/") == true || asset.mimeType?.hasPrefix("video/") == true {
        player = AVPlayer(url: file)
      }
    } catch {
      if !Task.isCancelled, activeRequest == requested {
        self.error = "Your original is unchanged. Check your connection and try again."
      }
    }
  }
}

/// Editing pins the complete selected version. A sync arriving while typing
/// cannot silently rebase the draft; the server rejects a stale expected version.
struct LiveRecordEditor: View {
  @Bindable var store: WorkspaceStore
  let record: ServiceRecord
  @State private var owner: WorkspaceIdentity?
  @State private var editorSession: UUID
  @State private var base: ServiceRecord
  @State private var latest: ServiceRecord?
  @State private var comparing = false
  @State private var loadingLatest = false
  @State private var draft: String
  @State private var removedPhotos: Set<String> = []
  @State private var saving = false
  @State private var failure: String?
  @State private var confirmDiscard = false
  @State private var focused = false
  @State private var sourceMode = false
  @State private var editorControl = WritingEditorControl()
  @Environment(\.dismiss) private var dismiss
  init(store: WorkspaceStore, record: ServiceRecord) {
    self.store = store; self.record = record
    _owner = State(initialValue: store.identity)
    _editorSession = State(initialValue: store.writingSessionID)
    _draft = State(initialValue: record.text)
    _base = State(initialValue: record)
  }
  private var changed: Bool { !draft.utf8.elementsEqual(base.text.utf8) || !removedPhotos.isEmpty }
  private var isCurrent: Bool { owner != nil && store.identity == owner && store.writingSessionID == editorSession }
  private var attachments: [ServiceAsset] { (base.assets ?? []).filter { !removedPhotos.contains($0.id) } }
  private var photos: [ServiceAsset] {
    attachments.filter(\.isImage)
  }
  @ViewBuilder private var savedPhotos: some View {
    if let owner, isCurrent, !photos.isEmpty {
      ScrollView(.horizontal) {
        LazyHStack(spacing: 8) {
          ForEach(Array(photos.enumerated()), id: \.element.id) { index, photo in
            LiveImagePreview(client: store.client, identity: owner, asset: photo, height: 72,
              compact: true, cropsThumbnail: true, opensViewer: true, allowsRetry: true)
              .frame(width: 96, height: 72)
              .accessibilityIdentifier("record-edit-photo-" + photo.id)
              .overlay(alignment: .topTrailing) {
                Button { removedPhotos.insert(photo.id) } label: {
                  Image(systemName: "xmark").font(.caption.weight(.semibold))
                    .frame(width: 26, height: 26).background(.regularMaterial, in: Circle())
                    .frame(width: 44, height: 44).contentShape(Rectangle())
                }.buttonStyle(.plain).disabled(saving).accessibilityLabel("Remove photo \(index + 1)")
              }
          }
        }
      }.frame(height: 72).scrollIndicators(.hidden)
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Saved photos")
    }
  }
  private func writingContent(height: CGFloat) -> some View {
    let attachmentSpace: CGFloat = photos.isEmpty ? 0 : 72 + 12
    return VStack(alignment: .leading, spacing: 12) {
      MarkdownEditor(text: $draft, focused: $focused, sourceMode: sourceMode, control: editorControl, tagTint: liveVoiceTint,
        accessibilityName: "Edit original record", accessibilityID: "record-edit-draft")
        .padding(.horizontal, 4)
        .frame(height: max(120, height - attachmentSpace - 16))
        .disabled(saving)
      savedPhotos
    }.padding(.horizontal, 20).padding(.vertical, 8)
  }

  private var editStatus: some View {
    VStack(alignment: .leading, spacing: 4) {
      if let failure {
        Text(failure).font(.footnote).foregroundStyle(.red)
          .fixedSize(horizontal: false, vertical: true)
          .accessibilityIdentifier("record-edit-error")
      }
      if failure != nil {
        Button(loadingLatest ? "Loading latest version…" : "Compare latest version") {
          guard isCurrent, let client = store.client else { return }
          loadingLatest = true
          Task {
            defer { loadingLatest = false }
            do {
              let loaded = try await client.record(record.id).record
              guard isCurrent else { return }
              latest = loaded; comparing = true
            } catch {
              if isCurrent { failure = "The latest version couldn’t load. Your draft is still here." }
            }
          }
        }.font(.footnote).frame(minHeight: 44).disabled(loadingLatest || saving)
      }
    }.padding(.horizontal, 20).padding(.top, failure == nil ? 0 : 8)
  }

  var body: some View {
    NavigationStack {
      RecordWritingSurface { height in
        writingContent(height: height)
      } toolbar: {
        editStatus
        RecordWritingToolbar(control: editorControl, sourceMode: $sourceMode) {
          Text(base.version == 0 ? "Saves on this device" : "Keeps version \(base.version)")
            .font(.caption).foregroundStyle(.secondary)
            .lineLimit(1).minimumScaleFactor(0.8).padding(.leading, 8)
        }.disabled(saving)
      }
      .navigationTitle("Edit record").navigationBarTitleDisplayMode(.inline)
        .toolbar {
          ToolbarItem(placement: .cancellationAction) {
            Button("Cancel") { if changed { confirmDiscard = true } else { dismiss() } }
              .disabled(saving)
          }
          ToolbarItem(placement: .confirmationAction) {
            Button {
              saving = true; failure = nil
              Task {
                if await store.edit(record: base, text: draft, removingImages: removedPhotos, sessionID: editorSession) { dismiss() }
                else { failure = store.error ?? "This version wasn’t saved. Your draft is still here." }
                saving = false
              }
            } label: {
              if saving { ProgressView().tint(Color(.systemBackground)) } else { Text("Save").inverseFilledLabel() }
            }.disabled(!isCurrent || saving || !changed || !OriginalText.canSaveEdit(draft, hasSavedAttachment: !attachments.isEmpty))
              .buttonStyle(.borderedProminent).tint(liveGreen)
              .accessibilityIdentifier("record-edit-save")
          }
        }.alert("Discard your changes?", isPresented: $confirmDiscard) {
          Button("Discard changes", role: .destructive) { dismiss() }
          Button("Keep editing", role: .cancel) {}
        } message: {
          Text("Your edits to this record will not be saved.")
        }.sheet(isPresented: $comparing) {
          if let latest {
            NavigationStack {
              ScrollView {
                VStack(alignment: .leading, spacing: 20) {
                  Text("Latest · version \(latest.version)").font(.headline)
                  Text(latest.text).textSelection(.enabled)
                  RecordPhotoGroup(client: store.client, identity: owner, assets: (latest.assets ?? []).filter(\.isImage),
                    recordID: latest.id)
                  Divider()
                  Text("Your draft").font(.headline)
                  Text(draft).textSelection(.enabled)
                  if store.pendingTextEditNeedsComparison(base) {
                    Button("Sync my edits after this version") {
                      saving = true
                      Task {
                        let saved = await store.rebasePendingText(base, after: latest, text: draft,
                          removingImages: removedPhotos, sessionID: editorSession)
                        saving = false
                        comparing = false
                        if saved { dismiss() }
                        else { failure = store.error ?? "Your changes couldn’t be saved." }
                      }
                    }.buttonStyle(.borderedProminent).disabled(saving || !isCurrent)
                  } else {
                    Button("Use my draft for the next version") {
                      let selected = (base.assets ?? []).filter { removedPhotos.contains($0.id) }
                      removedPhotos = Set((latest.assets ?? []).filter { photo in
                        photo.isImage && selected.contains { $0.id == photo.id || (base.version == 0 && $0.representsSameUpload(as: photo)) }
                      }.map(\.id))
                      base = latest; failure = nil; comparing = false
                    }.buttonStyle(.borderedProminent)
                  }
                  Text("Review the latest version before saving. It will stay in your history.")
                    .font(.footnote).foregroundStyle(.secondary)
                }.padding(20)
              }.navigationTitle("Compare versions").navigationBarTitleDisplayMode(.inline)
                .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Back") { comparing = false } } }
            }
          }
        }.interactiveDismissDisabled(changed || saving)
        .task {
          if store.pendingTextEditNeedsComparison(base) {
            failure = "This note changed on another device. Compare the latest version before syncing your edits."
          }
          // Focus requested while the sheet is still being presented is dropped,
          // because the editor is not in a window yet.
          try? await Task.sleep(for: .milliseconds(350))
          focused = true
        }
    }
  }
}
