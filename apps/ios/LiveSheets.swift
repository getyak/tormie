import AVKit
import CryptoKit
import PhotosUI
import SwiftUI
import UniformTypeIdentifiers

struct LiveCaptureSheet: View {
  @Bindable var store: WorkspaceStore
  var startWithAttachment = false
  var startWithPhotos = false
  @State private var choosePhoto = false
  @State private var pickedPhoto: PhotosPickerItem?
  @State private var pickerOwner: WorkspaceIdentity?
  @State private var importTask: Task<Void, Never>?
  @State private var importSession = CaptureImportSession()
  @State private var importing = false
  @Environment(\.dismiss) private var dismiss
  @State private var saving = false
  @State private var chooseFile = false
  @State private var localError: String?
  @State private var stagedAttachment: QueuedCapture?
  @FocusState private var focused: Bool
  var body: some View {
    NavigationStack {
      GeometryReader { geometry in
      ScrollView {
      VStack(alignment: .leading, spacing: 16) {
        TextEditor(text: $store.recordDraft).font(.body).lineSpacing(5).focused($focused)
          .scrollContentBackground(.hidden).padding(.horizontal, 4)
          .overlay(alignment: .topLeading) {
            if store.recordDraft.isEmpty {
              Text("What would you like to keep?").font(.body).foregroundStyle(.tertiary)
                .padding(.horizontal, 9).padding(.top, 8)
                .allowsHitTesting(false).accessibilityHidden(true)
            }
          }
          .frame(height: max(160, geometry.size.height - (stagedAttachment == nil ? 24 : 260)))
          .accessibilityLabel("Original record").accessibilityIdentifier("record-draft")
        if let error = localError {
          WorkspaceStateView(
            kind: .error, title: "Couldn’t save this record", message: error, compact: true)
        }
        if let capture = stagedAttachment, let media = capture.localMedia {
          if media.kind == "image" { ChatLocalImage(store: store, media: media, height: 180, opensViewer: true) }
          else { Label(media.filename, systemImage: media.kind == "video" ? "video" : "doc").font(.callout) }
          Text("Original kept on this device. Save when you’re ready.").font(.footnote).foregroundStyle(.secondary)
        }
        if importing { ProgressView("Preparing original…") }
      }.padding(.horizontal, 20).padding(.top, 12)
      }
      }
        .safeAreaInset(edge: .bottom, spacing: 0) {
          HStack {
            Menu {
              Button("Photos or videos", systemImage: "photo.on.rectangle") { focused = false; choosePhoto = true }
              Button("Files", systemImage: "folder") { focused = false; chooseFile = true }
            } label: {
              Label("Attach", systemImage: "paperclip").font(.subheadline.weight(.medium))
                .padding(.horizontal, 14).frame(minHeight: 44)
                .background(.quaternary.opacity(0.5), in: Capsule())
            }.disabled(saving || importing).accessibilityIdentifier("record-attach")
            Spacer(minLength: 12)
            Text("Original words, kept intact.").font(.caption).foregroundStyle(.secondary)
              .fixedSize(horizontal: false, vertical: true)
          }.padding(.horizontal, 20).padding(.vertical, 12)
        }
        .scrollDismissesKeyboard(.interactively).navigationTitle("New Record").navigationBarTitleDisplayMode(.inline).toolbar
      {
        ToolbarItem(placement: .topBarLeading) {
          Button("Close", systemImage: "xmark") { cancelImport(); dismiss() }.labelStyle(.iconOnly).disabled(saving)
        }
        ToolbarItem(placement: .topBarTrailing) {
          Button {
            localError = nil
            saving = true
            Task {
              let saved: Bool
              if let capture = stagedAttachment {
                let text = store.recordDraft
                saved = await store.resendCapture(capture, text: text)
                if saved, store.recordDraft == text { store.recordDraft = "" }
              } else { saved = await store.saveRecord() }
              if saved { dismiss() } else {
                localError = store.error
              }
              saving = false
            }
          } label: {
            if saving { ProgressView() } else { Text("Save") }
          }.disabled(saving || importing || (stagedAttachment == nil && OriginalText.validate(store.recordDraft) == nil))
            .buttonStyle(.borderedProminent).tint(liveGreen)
            .accessibilityIdentifier("record-save")
        }
      }.task {
        pickerOwner = store.state?.identity
        if startWithPhotos {
          focused = false
          choosePhoto = true
        } else if startWithAttachment {
          focused = false
          chooseFile = true
        } else {
          focused = true
        }
      }
        .photosPicker(isPresented: $choosePhoto, selection: $pickedPhoto, matching: .any(of: [.images, .videos]), preferredItemEncoding: .current)
        .onChange(of: pickedPhoto) { _, item in
          guard let item else { return }
          let owner = pickerOwner
          importTask?.cancel()
          let attempt = importSession.begin()
          importing = true
          importTask = Task {
            defer { if importSession.accepts(attempt) { importing = false } }
            do {
              guard let imported = try await item.loadTransferable(type: ImportedCaptureMedia.self) else { return }
              defer { try? FileManager.default.removeItem(at: imported.url.deletingLastPathComponent()) }
              guard !Task.isCancelled, importSession.accepts(attempt), store.state?.identity == owner else { return }
              await attach(imported.url)
            } catch {
              if !Task.isCancelled, importSession.accepts(attempt) { localError = "That original couldn’t be opened. Please try again." }
            }
          }
        }
        .fileImporter(
          isPresented: $chooseFile, allowedContentTypes: [.data], allowsMultipleSelection: false
        ) { result in
          if case .success(let urls) = result, let url = urls.first, pickerOwner == store.state?.identity {
            importTask = Task { await attach(url) }
          }
        }
        .interactiveDismissDisabled(saving)
        .onChange(of: store.recordDraft) { _, value in
          if let draft = stagedAttachment { store.updateUnsentCapture(draft.id, text: value) }
        }
        .onDisappear {
          cancelImport()
          if let draft = stagedAttachment { store.updateUnsentCapture(draft.id, text: store.recordDraft, immediate: true) }
        }
    }
  }
  private func cancelImport() { importSession.cancel(); importTask?.cancel(); importing = false }
  private func attach(_ url: URL) async {
    guard !Task.isCancelled, let owner = pickerOwner, owner == store.state?.identity else { return }
    importing = true; localError = nil; focused = false
    defer { importing = false }
    let mime = (try? url.resourceValues(forKeys: [.contentTypeKey]).contentType?.preferredMIMEType) ?? "application/octet-stream"
    if let draft = await store.stageRecordAttachment(url, mime: mime, owner: owner), !Task.isCancelled, store.state?.identity == owner {
      stagedAttachment = draft
    } else if !Task.isCancelled { localError = "That original couldn’t be kept on this device. Try again." }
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
              finish: finishRecording, cancel: { recordingTask?.cancel(); capture.cancel(); dismiss() })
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
            VoiceTranscriptionChoice(store: store)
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
    }.task(id: store.voiceCaptionContextKey) { capture.bind(identity: store.state?.identity, client: store.client, liveCaptionsAvailable: store.config?.voice?.liveCaptions == true) }
      .onDisappear { recordingTask?.cancel(); capture.stop() }
      .interactiveDismissDisabled(saving)
      .presentationDetents(typeSize.isAccessibilitySize ? [.large] : (showingReview ? [.height(340), .large] : [.medium, .large]))
      .presentationDragIndicator(.visible)
  }
  private func finishRecording() {
    recordingTask?.cancel()
    recordingTask = Task {
      saving = true
      let id = capture.selectedID
      await capture.finish()
      saving = false
      if capture.selectedID == id { await queueCompleted(transcribe: store.canTranscribeVoice && store.transcribeNewVoice) }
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
            if saving { ProgressView().tint(.white) }
            Text(saving ? "Saving…" : (draft.pendingCapture == nil ? "Save original audio" : "Retry save"))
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
  private func queueCompleted(transcribe: Bool = false) async {
    guard let draft = capture.selected, let url = capture.savedURL, !saving else { return }
    saving = true
    defer { saving = false }
    if await store.queueMediaCapture(url, owner: draft.identity, mime: "audio/mp4", id: draft.id, createdAt: draft.createdAt,
      timezone: draft.timezone, recordingID: draft.id, transcribe: transcribe, duration: capture.duration) { dismiss() }
    else { error = "The original is still here. Try saving it again." }
  }
  private func audio(_ url: URL) throws -> Data {
    let size = try url.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? 0
    guard size <= 30_000_000 else {
      throw WorkspaceError.server(
        "This recording is too large to upload. You can share its original from this device.")
    }
    return try Data(contentsOf: url)
  }
  private func assertOwner(_ draft: AudioDraft) throws {
    guard store.state?.identity == draft.identity else { throw AudioDraftError.wrongOwner }
    try Task.checkCancellation()
  }
  private func commit(_ pending: QueuedCapture, draft: AudioDraft) async throws {
    try assertOwner(draft)
    if draft.pendingCapture == nil { try capture.keepPending(pending, for: draft) }
    let record = try await store.confirmAudioCapture(pending, identity: draft.identity)
    try assertOwner(draft)
    try capture.confirmLinked(draft, recordID: record.id)
    dismiss()
  }
  private func transcribe(_ draft: AudioDraft, url: URL) async {
    if draft.pendingCapture == nil { await queueCompleted(transcribe: true); return }
    guard let client = store.client else { return }
    saving = true
    error = nil
    defer { saving = false }
    do {
      try assertOwner(draft)
      if let pending = draft.pendingCapture {
        try await commit(pending, draft: draft)
        return
      }
      let response = try await client.transcribe(data: audio(url), filename: url.lastPathComponent)
      try assertOwner(draft)
      let pending = QueuedCapture(
        id: draft.id, text: response.transcript.text, createdAt: draft.createdAt, kind: "audio",
        asset: response.asset, transcriptProvider: response.transcript.provider,
        timezone: draft.timezone)
      try await commit(pending, draft: draft)
    } catch {
      self.error =
        "The original remains in this account’s recordings on this device. Transcription or saving did not finish. Retry, save the original audio, or share it."
      capture.reload()
    }
  }
  private func saveOriginal(_ draft: AudioDraft, url: URL) async {
    if draft.pendingCapture == nil { await queueCompleted(); return }
    guard let client = store.client else { return }
    saving = true
    error = nil
    defer { saving = false }
    do {
      try assertOwner(draft)
      if let pending = draft.pendingCapture {
        try await commit(pending, draft: draft)
        return
      }
      let bytes = try audio(url)
      let asset = try await client.upload(
        data: bytes, filename: url.lastPathComponent, contentType: "audio/mp4",
        sha256: SHA256.hash(data: bytes).map { String(format: "%02x", $0) }.joined(), id: draft.id)
      try assertOwner(draft)
      let pending = QueuedCapture(
        id: draft.id, text: "", createdAt: draft.createdAt, kind: "audio", asset: asset,
        timezone: draft.timezone)
      try await commit(pending, draft: draft)
    } catch {
      self.error =
        "Saving didn’t finish. The original recording is still in this account on this device. Try again or share it."
      capture.reload()
    }
  }
}
struct LiveSettings: View {
  @Bindable var store: WorkspaceStore
  @State private var password = ""
  @State private var passwordBusy = false
  @State private var passwordSaved = false
  @Environment(\.dismiss) private var dismiss
  var body: some View {
    NavigationStack {
      Form {
        Section("Account") {
          if let email = store.session?.user.email { Text(email).textSelection(.enabled) }
          if let providers = store.session?.user.providers {
            LabeledContent("Sign-in methods", value: providers.map(signInName).joined(separator: ", "))
          }
        }
        Section {
          DisclosureGroup("Sign-in help") {
            if let url = URL(string: store.serverAddress) {
              Link("Manage sign-in methods on the web", destination: url)
            }
            Text(
              "Sign in to your existing account on the web before adding another sign-in method. This keeps your records together."
            ).font(.footnote).foregroundStyle(.secondary)
            Text(
              "Matching email addresses do not combine accounts automatically. Apple private relay addresses may need a linked sign-in method."
            ).font(.footnote).foregroundStyle(.secondary)
          }
        }
        Section("Password") {
          SecureField("New password", text: $password).textContentType(.newPassword)
          Button(passwordSaved ? "Password saved" : "Add or change password") {
            passwordSaved = false
            passwordBusy = true
            Task {
              if await store.setPassword(password) {
                password = ""
                passwordSaved = true
              }
              passwordBusy = false
            }
          }.disabled(password.isEmpty || passwordBusy)
          if passwordBusy {
            WorkspaceStateView(kind: .loading, title: "Saving password…", compact: true)
          } else if passwordSaved {
            WorkspaceStateView(kind: .notice, title: "Password saved", compact: true)
          }
        }
        CaptureShortcutSettings()
        SystemCaptureSettings()
        RecordReminderSettings(store: store)
        WatchSettings(store: store)
        Section("Capture") {
          Toggle("Brief AI response after saving", isOn: $store.aiAfterCapture).onChange(
            of: store.aiAfterCapture
          ) { _, value in UserDefaults.standard.set(value, forKey: "tormie.live.capture-ai") }
          Text(
            "Your originals are saved before Tormie replies. Imported records never request a reply automatically."
          ).font(.footnote).foregroundStyle(.secondary)
        }
        if let error = store.error {
          Section {
            WorkspaceStateView(
              kind: .error, title: "This action didn’t finish", message: error, compact: true)
          }
        }
        Section {
          Button("Sync now") { Task { await store.refresh() } }
          Button("Sign out", role: .destructive) {
            Task {
              await store.logout()
              dismiss()
            }
          }
        }
      }.navigationTitle("App settings").navigationBarTitleDisplayMode(.inline).toolbar {
        ToolbarItem(placement: .topBarTrailing) { Button("Done") { dismiss() } }
      }
    }
  }
  private func signInName(_ provider: String) -> String {
    switch provider {
    case "apple": "Apple"
    case "google": "Google"
    case "email", "password": "Email"
    default: provider.capitalized
    }
  }
}
struct LiveSearch: View {
  @Bindable var store: WorkspaceStore
  var onSelect: (ServiceRecord) -> Void
  @Environment(\.dismiss) private var dismiss
  @State private var results: [ServiceRecord] = []
  @State private var cursor: String?
  @State private var busy = true
  @State private var query = ""
  @State private var completedQuery: String?
  @State private var error: String?
  var body: some View {
    NavigationStack {
      List {
        if let error, !results.isEmpty, completedQuery == query {
          WorkspaceStateView(
            kind: .error, title: "Search didn’t finish", message: error, compact: true,
            actionTitle: "Try again", action: { Task { await search(more: false) } })
            .listRowSeparator(.hidden)
        }
        ForEach(results) { record in
          Button {
            onSelect(record)
          } label: {
            VStack(alignment: .leading, spacing: 8) {
              Text(record.text.isEmpty ? "Attachment" : record.text).font(.body).lineLimit(4)
              Text(String(record.capturedAt.prefix(10)) + " · " + (record.meta?.source ?? "record"))
                .font(.caption).foregroundStyle(.secondary)
            }.padding(.vertical, 8)
          }.buttonStyle(.plain)
        }
        if cursor != nil {
          if busy || completedQuery != query {
            WorkspaceStateView(
              kind: .loading,
              title: completedQuery == query ? "Loading more results…" : "Searching…", compact: true)
              .listRowSeparator(.hidden)
          } else {
            Button("Load more results") { Task { await search(more: true) } }
          }
        }
      }.listStyle(.plain).overlay {
        if results.isEmpty {
          if busy || completedQuery != query {
            WorkspaceStateView(kind: .loading, title: "Searching…")
          } else if let error {
            WorkspaceStateView(
              kind: .error, title: "Search didn’t finish", message: error,
              actionTitle: "Try again", action: { Task { await search(more: false) } })
          } else {
            WorkspaceStateView(
              kind: .empty,
              title: query.isEmpty ? "No records yet" : "No matching records",
              message: query.isEmpty
                ? "Your saved records will appear here."
                : "Try another word or tag from your original records.")
          }
        }
      }.searchable(text: $query, prompt: "Search original words or tags")
        .navigationTitle("Search records").navigationBarTitleDisplayMode(.inline).toolbar {
          ToolbarItem(placement: .topBarTrailing) { Button("Done") { dismiss() } }
        }.task(id: query) {
          busy = true
          do {
            try await Task.sleep(for: .milliseconds(300))
            try Task.checkCancellation()
            await search(more: false)
          } catch {}
        }
    }
  }
  private func search(more: Bool) async {
    let originalQuery = query
    guard let client = store.client else {
      busy = false
      completedQuery = originalQuery
      error = "Search is unavailable. Please try again."
      return
    }
    busy = true
    error = nil
    defer {
      if !Task.isCancelled, query == originalQuery {
        completedQuery = originalQuery
        busy = false
      }
    }
    do {
      let page = try await client.records(cursor: more ? cursor : nil, query: originalQuery)
      guard !Task.isCancelled, query == originalQuery else { return }
      results = more ? results + page.records : page.records
      cursor = page.nextCursor
      error = nil
    } catch { if !Task.isCancelled { self.error = "Search did not finish. Please try again." } }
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
  @State private var reminderTarget: ReminderEditorTarget?
  @State private var transcribing = false
  @State private var transcriptionRequest = UUID()
  var current: ServiceRecord { store.inspectedRecord?.record ?? record }
  var body: some View {
    NavigationStack {
      ScrollView {
        VStack(alignment: .leading, spacing: 20) {
          Text(current.capturedAt).font(.caption.monospacedDigit()).foregroundStyle(.secondary)
          if editing {
            TextEditor(text: $draft).font(.body).frame(minHeight: 230)
          } else {
            Text(current.text).font(.body).lineSpacing(5).textSelection(.enabled)
          }
          if let assets = current.assets {
            ForEach(assets) { asset in
              LiveAssetView(client: store.client, asset: asset, identity: store.state?.identity)
            }
          }
          if current.kind == "audio", current.text.isEmpty, store.canTranscribeVoice, store.config?.voice?.recordTranscript == true {
            Button(transcribing ? "Transcribing…" : "Transcribe with Doubao", systemImage: "text.bubble") {
              let original = current
              transcribing = true
              Task {
                let completed = await store.transcribeSavedVoice(original, requestID: transcriptionRequest)
                if completed { transcriptionRequest = UUID() }
                transcribing = false
              }
            }.disabled(transcribing || saving || editing).frame(minHeight: 44)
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
              if let id = meta.sourceID { Text(id).font(.caption).textSelection(.enabled) }
              if let hash = meta.sourceHash {
                DisclosureGroup("Source fingerprint") {
                  Text(hash).font(.caption.monospaced()).textSelection(.enabled)
                }
              }
              if let timezone = meta.timezone {
                Text(timezone).font(.caption).foregroundStyle(.secondary)
              }
              if let html = meta.originalHTML {
                DisclosureGroup("Original imported HTML") {
                  Text(html).font(.footnote.monospaced()).textSelection(.enabled)
                }
              }
            }
          }
          Text("Version \(current.version)").font(.footnote).foregroundStyle(.secondary)
          if let versions = store.inspectedRecord?.versions, !versions.isEmpty {
            Divider()
            Text("Previous versions").font(.headline)
            ForEach(versions) { version in
              VStack(alignment: .leading, spacing: 7) {
                Text("Version \(version.version)").font(.caption.weight(.semibold))
                Text(version.text).font(.body).textSelection(.enabled)
              }
            }
          }
          if store.detailLoading {
            WorkspaceStateView(kind: .loading, title: "Loading previous versions…", compact: true)
          } else if let error = store.detailError {
            WorkspaceStateView(
              kind: .error, title: "Couldn’t load previous versions", message: error, compact: true,
              actionTitle: "Try again", action: { Task { await store.open(record) } })
          }
          if let error = store.error {
            WorkspaceStateView(
              kind: .error, title: "This action didn’t finish", message: error, compact: true)
          }
          if saving {
            WorkspaceStateView(kind: .loading, title: "Saving this version…", compact: true)
          }
          if !editing {
            if let owner = detailOwner, owner == store.state?.identity {
              Button("Remind Me", systemImage: "bell") {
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
        .task { detailOwner = store.state?.identity }
        .sheet(item: $reminderTarget) { RecordReminderEditor(target: $0) }
        .toolbar {
        ToolbarItem(placement: .topBarLeading) { Button("Done") { dismiss() }.disabled(saving) }
        ToolbarItem(placement: .topBarTrailing) {
          if editing {
            Button("Save version") {
              saving = true
              Task {
                if await store.edit(record: current, text: draft) { editing = false }
                saving = false
              }
            }.disabled(saving || OriginalText.validate(draft) == nil)
          } else {
            Button("Edit") {
              draft = current.text
              editing = true
            }
          }
        }
      }
    }
  }
}
struct LiveSourceSheet: View {
  @Bindable var store: WorkspaceStore
  let source: SourceReference
  var referencedAssets: [ServiceAsset] = []
  @Environment(\.dismiss) private var dismiss
  @State private var original: ServiceRecord?
  @State private var originalOwner: WorkspaceIdentity?
  @State private var error: String?
  @State private var loading = true
  @State private var showCurrent = false
  private var currentOriginal: ServiceRecord? {
    originalOwner == store.state?.identity ? original : nil
  }
  private var exactAssets: [ServiceAsset] {
    if !referencedAssets.isEmpty { return referencedAssets }
    return currentOriginal?.version == source.version ? (currentOriginal?.assets ?? []) : []
  }
  var body: some View {
    NavigationStack {
      ScrollView {
        LazyVStack(alignment: .leading, spacing: 20) {
          Text("Referenced record · version \(source.version)").font(.headline)
          if !source.quote.isEmpty {
            Text(source.quote).font(.body).lineSpacing(5).textSelection(.enabled)
          }
          ForEach(exactAssets) { asset in
            LiveAssetView(client: store.client, asset: asset, identity: store.state?.identity)
          }
          Text("Later edits do not replace this reference.").font(.footnote).foregroundStyle(.secondary)
          if let original = currentOriginal, original.version != source.version {
            DisclosureGroup("Current original · version \(original.version)", isExpanded: $showCurrent) {
              if showCurrent {
                VStack(alignment: .leading, spacing: 16) {
                  Text(original.text).font(.body).textSelection(.enabled)
                  ForEach(original.assets ?? []) { asset in
                    LiveAssetView(client: store.client, asset: asset, identity: store.state?.identity)
                  }
                }.padding(.top, 12)
              }
            }
          }
          if loading {
            WorkspaceStateView(kind: .loading, title: "Loading original…", compact: true)
          } else if let error {
            WorkspaceStateView(kind: .error, title: "Couldn’t load the current original", message: error,
              compact: true, actionTitle: "Try again", action: { Task { await loadOriginal() } })
          }
        }.padding(24)
      }.navigationTitle("Source").navigationBarTitleDisplayMode(.inline).toolbar {
        ToolbarItem(placement: .topBarTrailing) { Button("Done") { dismiss() } }
      }
    }.task(id: source.contextKey + "|" + (store.state?.identity.storageKey ?? "")) { await loadOriginal() }
  }
  private func loadOriginal() async {
    let owner = store.state?.identity
    if originalOwner != owner { original = nil; showCurrent = false }
    originalOwner = owner
    loading = true
    error = nil
    defer { if store.state?.identity == owner { loading = false } }
    do {
      guard let client = store.client else { throw WorkspaceError.notAuthenticated }
      let result = try await client.record(source.recordID).record
      try Task.checkCancellation()
      guard store.state?.identity == owner else { return }
      guard result.id == source.recordID else { throw WorkspaceError.invalidResponse }
      original = result
    } catch {
      if !Task.isCancelled, store.state?.identity == owner {
        self.error = "The quoted version remains here. Check your connection and try again."
      }
    }
  }
}
struct LiveAssetView: View {
  let client: ServiceClient?
  let asset: ServiceAsset
  var identity: WorkspaceIdentity? = nil
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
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
      if asset.mimeType?.lowercased().hasPrefix("image/") == true {
        LiveImagePreview(client: client, identity: identity, asset: asset, height: 440, adaptive: true, opensViewer: true,
          reloadToken: reloadToken, onFailure: { previewFailed = true })
        if previewFailed {
          Button("Reload image") { previewFailed = false; reloadToken += 1 }.frame(minHeight: 44)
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
        WorkspaceStateView(kind: .loading, title: "Preparing original…", compact: true)
          .frame(minHeight: 44)
      } else if activeRequest == requestKey, let error {
        WorkspaceStateView(kind: .error, title: "Couldn’t open this attachment", message: error,
          compact: true, actionTitle: "Try again", action: startLoad)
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
      guard let client, let identity,
        (try? WorkspaceIdentity(baseURL: client.baseURL, userID: identity.userID).origin) == identity.origin
      else { throw WorkspaceError.notAuthenticated }
      let data = try await client.bytes(asset: asset)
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
  @State private var base: ServiceRecord
  @State private var latest: ServiceRecord?
  @State private var comparing = false
  @State private var loadingLatest = false
  @State private var draft: String
  @State private var saving = false
  @State private var failure: String?
  @State private var confirmDiscard = false
  @FocusState private var focused: Bool
  @Environment(\.dismiss) private var dismiss
  init(store: WorkspaceStore, record: ServiceRecord) {
    self.store = store; self.record = record
    _draft = State(initialValue: record.text)
    _base = State(initialValue: record)
  }
  private var changed: Bool { draft != base.text }
  var body: some View {
    NavigationStack {
      VStack(alignment: .leading, spacing: 12) {
        TextEditor(text: $draft).font(.body).focused($focused)
          .scrollDismissesKeyboard(.interactively)
          .scrollContentBackground(.hidden).disabled(saving).accessibilityLabel("Edit original record")
          .accessibilityIdentifier("record-edit-draft")
        if let failure {
          Text(failure).font(.footnote).foregroundStyle(.red)
            .fixedSize(horizontal: false, vertical: true)
            .accessibilityIdentifier("record-edit-error")
        }
        if failure != nil {
          Button(loadingLatest ? "Loading latest version…" : "Compare latest version") {
            loadingLatest = true
            Task {
              do {
                latest = try await store.client?.record(record.id).record
                comparing = latest != nil
              } catch { failure = "The latest version couldn’t load. Your draft is still here." }
              loadingLatest = false
            }
          }.font(.footnote).frame(minHeight: 44).disabled(loadingLatest || saving)
        }
        Text("Saving keeps version \(base.version) in your history.")
          .font(.footnote).foregroundStyle(.secondary)
      }.padding(20).navigationTitle("Edit record").navigationBarTitleDisplayMode(.inline)
        .toolbar {
          ToolbarItem(placement: .cancellationAction) {
            Button("Cancel") { if changed { confirmDiscard = true } else { dismiss() } }
              .disabled(saving)
          }
          ToolbarItem(placement: .confirmationAction) {
            Button {
              saving = true; failure = nil
              Task {
                if await store.edit(record: base, text: draft) { dismiss() }
                else { failure = store.error ?? "This version wasn’t saved. Your draft is still here." }
                saving = false
              }
            } label: {
              if saving { ProgressView() } else { Text("Save") }
            }.disabled(saving || !changed || OriginalText.validate(draft) == nil)
              .accessibilityIdentifier("record-edit-save")
          }
        }.confirmationDialog("Discard your changes?", isPresented: $confirmDiscard, titleVisibility: .visible) {
          Button("Discard changes", role: .destructive) { dismiss() }
          Button("Keep editing", role: .cancel) {}
        }.sheet(isPresented: $comparing) {
          if let latest {
            NavigationStack {
              ScrollView {
                VStack(alignment: .leading, spacing: 20) {
                  Text("Latest · version \(latest.version)").font(.headline)
                  Text(latest.text).textSelection(.enabled)
                  Divider()
                  Text("Your draft").font(.headline)
                  Text(draft).textSelection(.enabled)
                  Button("Use my draft for the next version") {
                    base = latest; failure = nil; comparing = false
                  }.buttonStyle(.borderedProminent)
                  Text("Review both texts before saving. The latest version will stay in your history.")
                    .font(.footnote).foregroundStyle(.secondary)
                }.padding(20)
              }.navigationTitle("Compare versions").navigationBarTitleDisplayMode(.inline)
                .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Back") { comparing = false } } }
            }
          }
        }.interactiveDismissDisabled(changed || saving)
        .task { focused = true }
    }
  }
}
