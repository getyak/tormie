import SwiftUI
import UniformTypeIdentifiers

actor SystemCaptureFileLoader {
  private let root = FileManager.default.temporaryDirectory.appendingPathComponent("TormieCapture-" + UUID().uuidString)
  func copy(_ urls: [URL]) throws -> [SystemCaptureFileInput] {
    guard urls.count <= 20 else { throw SystemCaptureError.tooLarge }
    try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
    var result: [SystemCaptureFileInput] = []; var total = 0
    do {
      for url in urls {
        try Task.checkCancellation()
        let access = url.startAccessingSecurityScopedResource()
        defer { if access { url.stopAccessingSecurityScopedResource() } }
        let info = try url.resourceValues(forKeys: [.fileSizeKey, .isRegularFileKey, .isSymbolicLinkKey, .contentTypeKey])
        guard info.isRegularFile == true, info.isSymbolicLink != true, let size = info.fileSize, size > 0 else { throw SystemCaptureError.unsupported }
        total += size; guard total <= SystemCaptureJournal.maximumBytes else { throw SystemCaptureError.tooLarge }
        let target = root.appendingPathComponent(UUID().uuidString)
        try SystemCaptureJournal.copyOriginal(url, to: target, maximumBytes: SystemCaptureJournal.maximumBytes - (total - size))
        result.append(.init(url: target, filename: url.lastPathComponent, mime: info.contentType?.preferredMIMEType ?? "application/octet-stream"))
      }
      return result
    } catch { for file in result { try? FileManager.default.removeItem(at: file.url) }; throw error }
  }
  func clear() { try? FileManager.default.removeItem(at: root) }
}

struct SystemCaptureEditor: View {
  let request: SystemCaptureRoute
  @Environment(\.dismiss) private var dismiss
  @Environment(\.interfaceLanguage) private var language
  @State private var bridge = SystemCaptureBridge.shared
  @State private var id = UUID()
  @State private var text = ""
  @State private var files: [SystemCaptureFileInput] = []
  @State private var saving = false
  @State private var preparing = false
  @State private var choosingFiles = false
  @State private var confirmClose = false
  @State private var error: String?
  @State private var loader = SystemCaptureFileLoader()
  @State private var importTask: Task<Void, Never>?
  @FocusState private var focused: Bool
  var body: some View {
    NavigationStack {
      Form {
        Section {
          TextEditor(text: $text).font(.body).frame(minHeight: 150).focused($focused)
            .accessibilityLabel(language.text(.iosSystemNewRecordAccessibility)).accessibilityIdentifier("system-capture-text")
          if !files.isEmpty { Label(language.text(.iosSystemOriginalsSelected).replacingOccurrences(of: "{count}", with: String(files.count)), systemImage: "paperclip") }
          Button(language.text(.iosSystemChooseOriginals), systemImage: "paperclip") { focused = false; choosingFiles = true }
            .disabled(saving || preparing)
          Text(language.text(.iosSystemSaveNote)).font(.footnote).foregroundStyle(.secondary)
        }
        if preparing { ProgressView(language.text(.iosSystemPreparing)) }
        if let error { Section { Text(language.captureMessageText(error)).foregroundStyle(.red).accessibilityIdentifier("system-capture-error") } }
      }.navigationTitle(language.text(.iosNewRecord)).navigationBarTitleDisplayMode(.inline)
        .toolbar {
          ToolbarItem(placement: .cancellationAction) {
            Button(language.text(.settingsClose)) { if !text.isEmpty || !files.isEmpty { confirmClose = true } else { dismiss() } }.disabled(saving)
          }
          ToolbarItem(placement: .confirmationAction) {
            Button(language.text(.iosSave)) {
              saving = true; error = nil
              Task {
                defer { saving = false }
                do {
                  guard bridge.context == request.context else { throw SystemCaptureError.signIn }
                  try await bridge.save(id: id, text: text, files: files)
                  dismiss()
                } catch { self.error = error.localizedDescription }
              }
            }.disabled(saving || preparing || (text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && files.isEmpty))
              .keyboardShortcut(.return, modifiers: .command).accessibilityIdentifier("system-capture-save")
          }
        }.interactiveDismissDisabled(saving || !text.isEmpty || !files.isEmpty)
        .confirmationDialog(language.text(.iosSystemDiscardTitle), isPresented: $confirmClose, titleVisibility: .visible) {
          Button(language.text(.iosDiscard), role: .destructive) { dismiss() }
          Button(language.text(.iosSystemKeepEditing), role: .cancel) {}
        }
        .task { if request.mode == .attachment { choosingFiles = true } else { focused = true } }
        .fileImporter(isPresented: $choosingFiles, allowedContentTypes: [.data], allowsMultipleSelection: true) { result in
          guard case .success(let urls) = result else { return }
          importTask?.cancel(); preparing = true; error = nil
          importTask = Task {
            defer { preparing = false }
            do {
              let originals = try await loader.copy(urls)
              guard !Task.isCancelled, bridge.context == request.context else { return }
              files = originals
            } catch { if !Task.isCancelled { self.error = error.localizedDescription } }
          }
        }.onDisappear { importTask?.cancel(); Task { await loader.clear() } }
    }
  }
}

struct SystemCaptureSettings: View {
  let store: WorkspaceStore
  @Environment(\.interfaceLanguage) private var language
  @State private var bridge = SystemCaptureBridge.shared
  @State private var showingRecorder = false
  var body: some View {
    Section(language.text(.iosSystemQuickCapture)) {
      Button(language.text(.captureRecordVoice), systemImage: "mic") { showingRecorder = true }
      NavigationLink {
        List {
          Section("Start where you are") {
            Label("Hold Quick Capture on your Home Screen to choose the first action.", systemImage: "square.grid.2x2")
            Label("Add Write, Record Voice or Search to Control Center or your Lock Screen.", systemImage: "switch.2")
            Label("Settings → Action Button → Shortcut → Tormie", systemImage: "button.programmable")
            Link("Open Shortcuts", destination: URL(string: "shortcuts://")!)
          }
          Section(language.text(.iosSystemOriginalsFirst)) { Text(language.text(.iosSystemOriginalsFirstDetail)) }
        }.navigationTitle(language.text(.iosSystemShortcuts)).settingsDone().environment(\.locale, Locale(identifier: language.rawValue))
      } label: { Label(language.text(.iosSystemShortcuts), systemImage: "square.stack.3d.up") }
      if bridge.pendingCount > 0 { LabeledContent(language.text(.iosSystemWaitingToSync), value: String(bridge.pendingCount)) }
      if bridge.unreadableCount > 0 || !bridge.damagedOriginals.isEmpty {
        VStack(alignment: .leading, spacing: 4) {
          Text(language.text(.iosSystemErrorDamaged)).font(.footnote).foregroundStyle(.secondary)
          Button(language.text(.authRetry)) {
            Task { await bridge.resume(store); bridge.retryPending(immediately: true) }
          }.buttonStyle(.borderless).frame(minHeight: 44)
        }
      }
      if let notice = bridge.notice { Text(language.captureMessageText(notice)).font(.footnote).foregroundStyle(.secondary) }
      if let error = bridge.error { Text(language.captureMessageText(error)).font(.footnote).foregroundStyle(.secondary) }
    }.fullScreenCover(isPresented: $showingRecorder) { SystemRecordingView(startImmediately: true, store: store) }
  }
}

extension InterfaceLanguage {
 func captureMessageText(_ message:String)->String {
  switch message {
  case "Quick capture is unavailable in this build. Open Tormie to record.": return text(.iosSystemErrorUnavailable)
  case "Open Tormie and sign in before using quick capture. Your existing originals remain saved.": return text(.iosSystemErrorSignIn)
  case "Another capture is being saved. Try again in a moment.": return text(.iosSystemErrorBusy)
  case "Write something or choose an original before saving.": return text(.iosSystemErrorEmpty)
  case "Choose up to 20 items, 25 MB in total, and text shorter than 256 KB.": return text(.iosSystemErrorTooLarge)
  case "This original cannot be opened. Keep it in the source app and try another format.": return text(.iosSystemErrorUnsupported)
  case "This capture already has a saved original. Start a new capture for your changes.": return text(.iosSystemErrorConflict)
  case "A saved capture could not be read. Its original files have not been removed.": return text(.iosSystemErrorDamaged)
  case "Quick capture could not be closed. Open Tormie again before using system capture.": return text(.iosSystemErrorClose)
  case "Saved on this device. Waiting to sync.": return text(.iosSystemNoticeWaiting)
  case "Saved and synced.": return text(.iosSystemNoticeSynced)
  case "This device could not save the record. Keep your draft and try again.": return text(.iosErrStorage)
  case "The service returned an unreadable response. Try again.": return text(.iosErrResponse)
  case "Enter an HTTPS service address, or a local development address.": return text(.iosErrServer)
  case "Your session expired. Sign in again; your pending records remain on this device.": return text(.iosErrSession)
  case "This sign-in provider is not configured on the service yet.": return text(.iosErrProvider)
  case "Sync stopped because the service did not advance its cursor. Your saved records remain here; try again.": return text(.iosErrSyncCursor)
  default:
   let remain="Saved captures remain on this device. ",sync="Saved here. Sync didn’t finish. "
   if message.hasPrefix(remain){return text(.iosSystemErrorRemainPrefix).replacingOccurrences(of:"{reason}",with:captureMessageText(String(message.dropFirst(remain.count))))}
   if message.hasPrefix(sync){return text(.iosSystemErrorSyncPrefix).replacingOccurrences(of:"{reason}",with:captureMessageText(String(message.dropFirst(sync.count))))}
   let secure="Secure sign-in storage is unavailable (",secureEnd="). Your session has not been saved."
   if message.hasPrefix(secure),message.hasSuffix(secureEnd){
    let status=String(message.dropFirst(secure.count).dropLast(secureEnd.count))
    return text(.iosErrSecureStorage).replacingOccurrences(of:"{status}",with:status)
   }
   return message
  }
 }
}
