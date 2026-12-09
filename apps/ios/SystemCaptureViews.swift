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
            .accessibilityLabel("New original record").accessibilityIdentifier("system-capture-text")
          if !files.isEmpty { Label("\(files.count) originals selected", systemImage: "paperclip") }
          Button("Choose Originals", systemImage: "paperclip") { focused = false; choosingFiles = true }
            .disabled(saving || preparing)
          Text("Saves an original record. No AI or transcription request.").font(.footnote).foregroundStyle(.secondary)
        }
        if preparing { ProgressView("Preparing originals…") }
        if let error { Section { Text(error).foregroundStyle(.red).accessibilityIdentifier("system-capture-error") } }
      }.navigationTitle("New Record").navigationBarTitleDisplayMode(.inline)
        .toolbar {
          ToolbarItem(placement: .cancellationAction) {
            Button("Close") { if !text.isEmpty || !files.isEmpty { confirmClose = true } else { dismiss() } }.disabled(saving)
          }
          ToolbarItem(placement: .confirmationAction) {
            Button("Save") {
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
        .confirmationDialog("Discard Unsaved Capture?", isPresented: $confirmClose, titleVisibility: .visible) {
          Button("Discard", role: .destructive) { dismiss() }
          Button("Keep Editing", role: .cancel) {}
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
  @State private var bridge = SystemCaptureBridge.shared
  @State private var showingRecorder = false
  var body: some View {
    Section("Quick Capture") {
      Button("Record voice", systemImage: "mic") { showingRecorder = true }
      NavigationLink {
        List {
          Section("Start where you are") {
            Text("Add Tormie to Control Center or your Lock Screen. Choose Write a Record or Record Voice.")
            Text("On supported iPhones, choose a Tormie shortcut in Settings → Action Button → Shortcut.")
            Text("Record Voice starts recording directly. The first use may ask for microphone access. Write a Record opens the text editor.")
            Link("Open Shortcuts", destination: URL(string: "shortcuts://")!)
          }
          Section("Originals first") { Text("System capture saves originals on this device first. New voice recordings follow your transcription settings.") }
        }.navigationTitle("System Shortcuts").settingsDone()
      } label: { Label("System Shortcuts", systemImage: "square.stack.3d.up") }
      if bridge.pendingCount > 0 { LabeledContent("Waiting to sync", value: String(bridge.pendingCount)) }
      if let notice = bridge.notice { Text(notice).font(.footnote).foregroundStyle(.secondary) }
      if let error = bridge.error { Text(error).font(.footnote).foregroundStyle(.secondary) }
    }.fullScreenCover(isPresented: $showingRecorder) { SystemRecordingView(startImmediately: true, store: store) }
  }
}
