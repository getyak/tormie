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
        let providers = items.flatMap { $0.attachments ?? [] }
        guard !providers.isEmpty || items.contains(where: { $0.attributedContentText != nil }) else { throw SystemCaptureError.empty }
        guard providers.count <= 20, items.count <= 20 else { throw SystemCaptureError.tooLarge }
        try FileManager.default.createDirectory(at: temporary, withIntermediateDirectories: true)
        var fragments = items.compactMap { $0.attributedContentText?.string }
        var total = 0
        for provider in providers {
          try Task.checkCancellation()
          if provider.hasItemConformingToTypeIdentifier(UTType.url.identifier), !provider.hasItemConformingToTypeIdentifier(UTType.fileURL.identifier) {
            let value = try await Self.string(provider, type: UTType.url.identifier)
            guard let url = URL(string: value), ["https", "http"].contains(url.scheme ?? ""), url.host != nil else { throw SystemCaptureError.unsupported }
            sourceURLs.append(value)
          } else if provider.hasItemConformingToTypeIdentifier(UTType.plainText.identifier) {
            fragments.append(try await Self.string(provider, type: UTType.plainText.identifier))
          } else {
            guard let type = provider.registeredTypeIdentifiers.first(where: { UTType($0)?.conforms(to: .data) == true }) else { throw SystemCaptureError.unsupported }
            let original = try await Self.file(provider, type: type, into: temporary)
            let size = try original.url.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? 0
            total += size
            guard total <= SystemCaptureJournal.maximumBytes else { throw SystemCaptureError.tooLarge }
            originals.append(original)
          }
          guard try journal.currentContext() == expected else { throw SystemCaptureError.signIn }
          guard fragments.reduce(0, { $0 + $1.utf8.count }) <= 256_000 else { throw SystemCaptureError.tooLarge }
        }
        fragments += sourceURLs
        suppliedText = fragments.joined(separator: "\n\n")
        guard suppliedText.utf8.count <= 256_000 else { throw SystemCaptureError.tooLarge }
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

  private static func string(_ provider: NSItemProvider, type: String) async throws -> String {
    try await withCheckedThrowingContinuation { continuation in
      provider.loadItem(forTypeIdentifier: type, options: nil) { value, error in
        if let error { continuation.resume(throwing: error); return }
        let text: String?
        if let url = value as? URL { text = url.absoluteString }
        else if let string = value as? String { text = string }
        else if let data = value as? Data, data.count <= 256_000 { text = String(data: data, encoding: .utf8) }
        else { text = nil }
        guard let text, text.utf8.count <= 256_000 else { continuation.resume(throwing: SystemCaptureError.tooLarge); return }
        continuation.resume(returning: text)
      }
    }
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
            mime: UTType(type)?.preferredMIMEType ?? "application/octet-stream"))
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
