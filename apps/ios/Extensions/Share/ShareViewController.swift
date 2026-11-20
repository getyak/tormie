import SwiftUI
import UniformTypeIdentifiers

final class ShareViewController: UIViewController {
  private let model = SharedCaptureModel()
  override func viewDidLoad() {
    super.viewDidLoad()
    let host = UIHostingController(rootView: SharedCaptureView(model: model,
      cancel: { [weak self] in
        self?.model.cancel()
        self?.extensionContext?.cancelRequest(withError: CocoaError(.userCancelled))
      }, complete: { [weak self] in
        UIAccessibility.post(notification: .announcement, argument: "Saved on this device. Waiting to sync.")
        self?.extensionContext?.completeRequest(returningItems: nil)
      }))
    addChild(host); view.addSubview(host.view); host.view.translatesAutoresizingMaskIntoConstraints = false
    NSLayoutConstraint.activate([host.view.leadingAnchor.constraint(equalTo: view.leadingAnchor),
      host.view.trailingAnchor.constraint(equalTo: view.trailingAnchor), host.view.topAnchor.constraint(equalTo: view.topAnchor),
      host.view.bottomAnchor.constraint(equalTo: view.bottomAnchor)])
    host.didMove(toParent: self)
    model.load(extensionContext?.inputItems.compactMap { $0 as? NSExtensionItem } ?? [])
  }
  override func viewDidDisappear(_ animated: Bool) { super.viewDidDisappear(animated); model.cancel() }
}

@MainActor final class SharedCaptureModel: ObservableObject {
  @Published var text = ""
  @Published var loading = true
  @Published var saving = false
  @Published var error: String?
  @Published private(set) var originals: [SystemCaptureFileInput] = []
  @Published private(set) var sourceURLs: [String] = []
  private var suppliedText = ""
  private var context: SystemCaptureContext?
  private var loadTask: Task<Void, Never>?
  private let id = UUID()
  private let temporary = FileManager.default.temporaryDirectory.appendingPathComponent("TormieShare-" + UUID().uuidString)
  var canSave: Bool { !loading && !saving && context != nil && (!text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || !originals.isEmpty) }

  func load(_ items: [NSExtensionItem]) {
    loadTask = Task {
      defer { loading = false }
      do {
        let journal = try SystemCaptureJournal.live(), expected = try journal.currentContext()
        context = expected
        let providerCount = items.reduce(0) { $0 + ($1.attachments?.count ?? 0) }
        guard providerCount > 0 || items.contains(where: { $0.attributedContentText != nil }) else { throw SystemCaptureError.empty }
        guard providerCount <= 20, items.count <= 20 else { throw SystemCaptureError.tooLarge }
        try FileManager.default.createDirectory(at: temporary, withIntermediateDirectories: true)
        var textItems = items.map { SystemShareTextItem(attributedText: $0.attributedContentText?.string) }
        var total = 0
        for (itemIndex, item) in items.enumerated() {
          for provider in item.attachments ?? [] {
            try Task.checkCancellation()
            let content: SystemSharedContent
            let isSourceURL: Bool
            if provider.hasItemConformingToTypeIdentifier(UTType.fileURL.identifier) {
              content = try await Self.content(provider, type: UTType.fileURL.identifier, into: temporary)
              isSourceURL = false
            } else if provider.hasItemConformingToTypeIdentifier(UTType.url.identifier) {
              content = try await Self.content(provider, type: UTType.url.identifier, into: temporary)
              isSourceURL = true
            } else if provider.hasItemConformingToTypeIdentifier(UTType.plainText.identifier) {
              content = try await Self.content(provider, type: UTType.plainText.identifier, into: temporary)
              isSourceURL = false
            } else {
              let types = provider.registeredTypeIdentifiers.compactMap { UTType($0) }.filter { $0.conforms(to: .data) }
              guard let type = types.first(where: { $0.preferredMIMEType?.hasPrefix("image/") == true }) ?? types.first
              else { throw SystemCaptureError.unsupported }
              content = .file(try await Self.file(provider, type: type.identifier, into: temporary))
              isSourceURL = false
            }
            switch content {
            case .text(let value):
              if isSourceURL {
                guard let url = URL(string: value), ["https", "http"].contains(url.scheme ?? ""), url.host != nil else { throw SystemCaptureError.unsupported }
                sourceURLs.append(value)
              } else { textItems[itemIndex].providerTexts.append(value) }
            case .file(let original):
              let size = try original.url.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? 0
              total += size
              guard total <= SystemCaptureJournal.maximumBytes else { throw SystemCaptureError.tooLarge }
              originals.append(original)
            }
            guard try journal.currentContext() == expected else { throw SystemCaptureError.signIn }
            _ = try SystemShareText.assemble(textItems, sourceURLs: sourceURLs)
          }
        }
        suppliedText = try SystemShareText.assemble(textItems, sourceURLs: sourceURLs)
        text = suppliedText
      } catch { if !Task.isCancelled { self.error = error.localizedDescription }; context = nil }
    }
  }
  func save() async -> Bool {
    guard canSave, let context else { return false }
    saving = true; error = nil; defer { saving = false }
    do {
      let journal = try SystemCaptureJournal.live()
      let id = id, text = text, supplied = suppliedText, urls = sourceURLs, files = originals
      _ = try await Task.detached(priority: .userInitiated) {
        try journal.stage(id: id, context: context, text: text, suppliedText: supplied, sourceURLs: urls, channel: "share", files: files)
      }.value
      guard try journal.currentContext() == context else { throw SystemCaptureError.signIn }
      cleanup()
      return true
    } catch { self.error = error.localizedDescription; return false }
  }
  func cancel() { loadTask?.cancel(); loadTask = nil; context = nil; cleanup() }
  private func cleanup() { try? FileManager.default.removeItem(at: temporary) }

  private static func content(_ provider: NSItemProvider, type: String, into folder: URL) async throws -> SystemSharedContent {
    try await withCheckedThrowingContinuation { continuation in
      provider.loadItem(forTypeIdentifier: type, options: nil) { value, error in
        if let error { continuation.resume(throwing: error); return }
        do {
          var original: Any? = value
          if type == UTType.fileURL.identifier {
            if let data = value as? Data, let text = String(data: data, encoding: .utf8) { original = URL(string: text) }
            else if let text = value as? String { original = URL(string: text) }
            guard let url = original as? URL, url.isFileURL else { throw SystemCaptureError.unsupported }
          }
          let mime = Self.mime(type: type, url: original as? URL)
          continuation.resume(returning: try SystemSharedContent.decode(original, mime: mime, into: folder))
        } catch { continuation.resume(throwing: error) }
      }
    }
  }
  nonisolated private static func mime(type: String, url: URL?) -> String {
    let supplied = UTType(type)?.preferredMIMEType
    if let url, url.isFileURL, let inferred = UTType(filenameExtension: url.pathExtension)?.preferredMIMEType,
      inferred != "application/octet-stream" { return inferred }
    return supplied ?? "application/octet-stream"
  }
  private static func file(_ provider: NSItemProvider, type: String, into folder: URL) async throws -> SystemCaptureFileInput {
    try await withCheckedThrowingContinuation { continuation in
      provider.loadFileRepresentation(forTypeIdentifier: type) { url, error in
        do {
          if let error { throw error }
          guard let url else { throw SystemCaptureError.unsupported }
          let info = try url.resourceValues(forKeys: [.fileSizeKey, .isRegularFileKey, .isSymbolicLinkKey])
          guard info.isRegularFile == true, info.isSymbolicLink != true, let size = info.fileSize, size > 0 else { throw SystemCaptureError.unsupported }
          guard size <= SystemCaptureJournal.maximumBytes else { throw SystemCaptureError.tooLarge }
          // Provider URLs expire when this callback returns; copy while valid.
          let target = folder.appendingPathComponent(UUID().uuidString)
          try SystemCaptureJournal.copyOriginal(url, to: target, maximumBytes: SystemCaptureJournal.maximumBytes)
          continuation.resume(returning: SystemCaptureFileInput(url: target, filename: url.lastPathComponent,
            mime: Self.mime(type: type, url: url)))
        } catch { continuation.resume(throwing: error) }
      }
    }
  }
}

struct SharedCaptureView: View {
  @ObservedObject var model: SharedCaptureModel
  let cancel: () -> Void
  let complete: () -> Void
  var body: some View {
    NavigationStack {
      Form {
        Section("New Record") {
          TextEditor(text: $model.text).font(.body).frame(minHeight: 160).accessibilityLabel("Shared original text")
          if !model.originals.isEmpty { Label("\(model.originals.count) original files", systemImage: "paperclip") }
          ForEach(model.sourceURLs, id: \.self) { Text($0).font(.footnote).foregroundStyle(.secondary) }
          Text("Save to Records. Originals stay on this device until you open Tormie to sync. No AI request.")
            .font(.footnote).foregroundStyle(.secondary)
        }
        if model.loading { ProgressView("Preparing originals…") }
        if let error = model.error { Section { Text(error).foregroundStyle(.red) } }
      }.navigationTitle("Save to Tormie").navigationBarTitleDisplayMode(.inline)
        .toolbar {
          ToolbarItem(placement: .cancellationAction) { Button("Cancel", action: cancel).disabled(model.saving) }
          ToolbarItem(placement: .confirmationAction) {
            Button("Save") { Task { if await model.save() { complete() } } }.disabled(!model.canSave)
          }
        }.disabled(model.saving).interactiveDismissDisabled(model.saving)
    }
  }
}
