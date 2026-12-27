import SwiftUI
import UniformTypeIdentifiers

final class ShareViewController: UIViewController {
  private let model = SharedCaptureModel()
  override func viewDidLoad() {
    super.viewDidLoad()
    let host = UIHostingController(rootView: SharedCaptureView(model: model,
      cancel: { [weak self] in
        guard let self, self.model.cancel() else { return }
        self.extensionContext?.cancelRequest(withError: CocoaError(.userCancelled))
      }, complete: { [weak self] in
        UIAccessibility.post(notification: .announcement, argument: self?.model.language.text(.iosShareReceipt))
        self?.extensionContext?.completeRequest(returningItems: nil)
      }))
    addChild(host); view.addSubview(host.view); host.view.translatesAutoresizingMaskIntoConstraints = false
    NSLayoutConstraint.activate([host.view.leadingAnchor.constraint(equalTo: view.leadingAnchor),
      host.view.trailingAnchor.constraint(equalTo: view.trailingAnchor), host.view.topAnchor.constraint(equalTo: view.topAnchor),
      host.view.bottomAnchor.constraint(equalTo: view.bottomAnchor)])
    host.didMove(toParent: self)
    model.load(extensionContext?.inputItems.compactMap { $0 as? NSExtensionItem } ?? [])
  }
  override func viewDidDisappear(_ animated: Bool) {
    super.viewDidDisappear(animated)
    if !model.choosingFile && presentedViewController == nil { model.cancel() }
  }
}

@MainActor final class SharedCaptureModel: ObservableObject {
  @Published var annotation = ""
  @Published var visibleSource = ""
  @Published private(set) var selection: SystemShareSelection?
  @Published private(set) var loading = true
  @Published private var completion: SystemShareCompletion = .editing
  var saving: Bool { completion == .saving }
  @Published private(set) var error: String?
  @Published private(set) var slow = false
  @Published private(set) var sessionEnded = false
  @Published var choosingFile = false
  let language = InterfaceLanguage.resolve("system")
  private var providers: [NSItemProvider] = []
  private var loadTask: Task<Void, Never>?
  private var loadID: UUID?
  private let id = UUID()
  private let temporary = FileManager.default.temporaryDirectory.appendingPathComponent("TormieShare-" + UUID().uuidString)
  var ready: Bool { selection?.ready == true && !loading && !sessionEnded }
  var canSave: Bool {
    guard ready, !saving, let selection else { return false }
    return !selection.files.isEmpty || [annotation, visibleSource].contains {
      !$0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }
  }
  var canRetry: Bool { selection?.ready == false && !sessionEnded && (!loading || slow) }
  enum Representation: Equatable {
    case fileURL, original(String), webURL(String), text(String), unsupported
    var replaceable: Bool {
      switch self { case .fileURL, .original: true; default: false }
    }
  }
  static func representation(_ provider: NSItemProvider) -> Representation {
    // Providers publish representations in fidelity order. Once a file has
    // been selected, its alternate link or description cannot fill its slot.
    let types = provider.registeredTypeIdentifiers.compactMap { UTType($0) }
    if types.contains(where: { $0.conforms(to: .fileURL) }) { return .fileURL }
    for type in types {
      if type.conforms(to: .url) { return .webURL(type.identifier) }
      // A file can itself be text (CSV, a contact card, Markdown). Only
      // plain string representations are interchangeable with the editor.
      if type == .plainText || type == .text || type == .utf8PlainText ||
        type == .utf16PlainText || type == .utf16ExternalPlainText { return .text(type.identifier) }
      if type != .data && type.conforms(to: .data) { return .original(type.identifier) }
    }
    if let file = types.first(where: { $0.conforms(to: .data) }) { return .original(file.identifier) }
    return .unsupported
  }
  var canReplace: Bool {
    guard canRetry, let slot = selection?.completed, providers.indices.contains(slot) else { return false }
    return Self.representation(providers[slot]).replaceable
  }
  func message(_ key: InterfaceMessage) -> String {
    language.text(key).replacingOccurrences(of: "{number}", with: String((selection?.completed ?? 0) + 1))
  }

  func load(_ items: [NSExtensionItem]) {
    do {
      let context = try SystemCaptureJournal.live().currentContext()
      let batch = try SystemShareSelection(context: context, descriptions: items.map { $0.attributedContentText?.string },
        providerCounts: items.map { $0.attachments?.count ?? 0 })
      providers = items.flatMap { $0.attachments ?? [] }
      selection = batch
      prepare()
    } catch { loading = false; explain(error) }
  }

  func chooseReplacement() {
    guard canReplace else { return }
    // Retire the outstanding provider before presenting the picker. A late
    // reply cannot advance the slot underneath the replacement.
    loadID = nil
    loadTask?.cancel(); loadTask = nil
    loading = false; slow = false; error = message(.iosShareCloud)
    choosingFile = true
  }
  func retry(replacingWith replacement: URL? = nil) {
    guard canRetry, replacement == nil || canReplace else { return }
    prepare(replacingWith: replacement)
  }
  private func prepare(replacingWith replacement: URL? = nil) {
    guard var batch = selection, !sessionEnded else { return }
    let request = UUID(), replacing = batch.completed
    loadTask?.cancel()
    loadID = request
    error = nil; slow = false; loading = true
    loadTask = Task {
      defer { if loadID == request { loading = false; slow = false; loadTask = nil } }
      do {
        let journal = try SystemCaptureJournal.live()
        try FileManager.default.createDirectory(at: temporary, withIntermediateDirectories: true,
          attributes: [.protectionKey: FileProtectionType.complete])
        while !batch.ready {
          guard try journal.currentContext() == batch.context else { throw SystemCaptureError.signIn }
          let slot = batch.completed, provider = providers[slot]
          slow = false
          let wait = Task { [weak self] in
            try? await Task.sleep(for: .seconds(12))
            guard !Task.isCancelled, let self, loadID == request, selection?.completed == slot else { return }
            slow = true
          }
          defer { wait.cancel() }
          let content: SystemSharedContent
          var link = false
          if let replacement, slot == replacing {
            let folder = temporary
            content = try await Task.detached(priority: .userInitiated) {
              let scoped = replacement.startAccessingSecurityScopedResource()
              defer { if scoped { replacement.stopAccessingSecurityScopedResource() } }
              return try SystemSharedContent.decode(replacement, mime: Self.mime(type: UTType.data.identifier,
                url: replacement), into: folder)
            }.value
          } else {
            switch Self.representation(provider) {
            case .fileURL:
              content = try await Self.content(provider, type: UTType.fileURL.identifier, into: temporary)
            case .webURL(let type):
              content = try await Self.content(provider, type: type, into: temporary)
              link = true
            case .text(let type):
              content = try await Self.content(provider, type: type, into: temporary)
            case .original(let type):
              content = .file(try await Self.file(provider, type: type, into: temporary))
            case .unsupported: throw SystemCaptureError.unsupported
            }
          }
          do {
            try Task.checkCancellation()
            guard loadID == request else { throw CancellationError() }
            try batch.accept(content, slot: slot, link: link, current: journal.currentContext())
          } catch {
            if case .file(let unused) = content { try? FileManager.default.removeItem(at: unused.url) }
            throw error
          }
          selection = batch
        }
        guard loadID == request, !Task.isCancelled else { return }
        visibleSource = batch.supplied
      } catch { if loadID == request, !Task.isCancelled { explain(error) } }
    }
  }
  private func explain(_ failure: Error) {
    switch failure {
    case SystemCaptureError.signIn:
      sessionEnded = true; error = message(.iosShareSignIn)
    case SystemCaptureError.tooLarge:
      error = message(.iosShareLimit)
    default:
      error = message(selection?.ready == false ? .iosShareCloud : .iosShareSaveIssue)
    }
  }
  func save() async -> Bool {
    guard canSave, let selection, completion.begin() else { return false }
    error = nil
    do {
      let journal = try SystemCaptureJournal.live()
      let id = id, note = annotation, source = visibleSource
      _ = try await Task.detached(priority: .userInitiated) {
        try selection.stage(in: journal, id: id, annotation: note, visibleSource: source)
      }.value
      guard try journal.currentContext() == selection.context else { throw SystemCaptureError.signIn }
      sessionEnded = true
      cleanup()
      return completion.finish()
    } catch { completion.failed(); explain(error); return false }
  }
  @discardableResult func cancel() -> Bool {
    guard completion.cancel() else { return false }
    sessionEnded = true; loadID = nil
    loadTask?.cancel(); loadTask = nil
    cleanup()
    return true
  }
  private func cleanup() { try? FileManager.default.removeItem(at: temporary) }

  private static func content(_ provider: NSItemProvider, type: String, into folder: URL) async throws -> SystemSharedContent {
    try await withCheckedThrowingContinuation { continuation in
      provider.loadItem(forTypeIdentifier: type, options: nil) { value, error in
        if let error { continuation.resume(throwing: error); return }
        do {
          var original: Any? = value
          if let bytes = value as? Data, type == UTType.utf16PlainText.identifier ||
            type == UTType.utf16ExternalPlainText.identifier {
            guard bytes.count <= 512_000 else { throw SystemCaptureError.tooLarge }
            let encoding: String.Encoding = type == UTType.utf16PlainText.identifier ? .utf16LittleEndian : .utf16
            guard let text = String(data: bytes, encoding: encoding) else { throw SystemCaptureError.unsupported }
            original = text
          }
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
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @Environment(\.colorScheme) private var scheme
  @Environment(\.dynamicTypeSize) private var typeSize
  private var accent: Color {
    scheme == .dark ? Color(red: 0.58, green: 0.82, blue: 0.73) : Color(red: 0.19, green: 0.35, blue: 0.30)
  }
  private var language: InterfaceLanguage { model.language }
  var body: some View {
    NavigationStack {
      Form {
        Section {
          TextEditor(text: $model.annotation)
            .font(.body).frame(minHeight: typeSize.isAccessibilitySize ? 128 : 84)
            .accessibilityLabel(language.text(.iosShareNote)).accessibilityIdentifier("share-annotation")
        } header: { Text(language.text(.iosShareNote)) }
        if model.ready, let selection = model.selection, !selection.supplied.isEmpty {
          Section {
            TextEditor(text: $model.visibleSource).font(.body).frame(minHeight: 100)
              .accessibilityLabel(language.text(.iosShareOriginalText)).accessibilityIdentifier("share-source")
          } header: { Text(language.text(.iosShareOriginalText)) }
        }
        Section {
          if let selection = model.selection {
            if model.loading {
              HStack(spacing: 12) {
                ProgressView().controlSize(.small)
                Text(language.text(.iosSharePreparingOriginals))
                Spacer(minLength: 0)
                if selection.count > 0 {
                  Text("\(selection.completed) / \(selection.count)").monospacedDigit().foregroundStyle(.secondary)
                    .contentTransition(reduceMotion ? .identity : .numericText())
                }
              }.accessibilityElement(children: .combine)
            }
            ForEach(Array(selection.files.enumerated()), id: \.element.url) { index, file in
              HStack(alignment: .firstTextBaseline, spacing: 10) {
                Text("\(index + 1)").font(.caption.monospacedDigit()).foregroundStyle(.secondary)
                Text(file.filename).font(.subheadline).lineLimit(typeSize.isAccessibilitySize ? nil : 2)
                  .truncationMode(.middle).frame(maxWidth: .infinity, alignment: .leading)
                Image(systemName: file.mime.hasPrefix("image/") ? "photo" : "doc")
                  .foregroundStyle(accent).accessibilityHidden(true)
              }.accessibilityElement(children: .combine)
            }
          }
          if let issue = model.error ?? (model.slow ? model.message(.iosShareSlow) : nil) {
            Label(issue, systemImage: model.slow ? "icloud" : "exclamationmark.circle")
              .font(.callout).fixedSize(horizontal: false, vertical: true)
              .accessibilityIdentifier("share-preparation-issue")
            if model.canRetry {
              Button { model.retry() } label: {
                Label(language.text(.authRetry), systemImage: "arrow.clockwise").frame(minHeight: 44)
              }.accessibilityIdentifier("share-provider-retry")
              if model.canReplace {
                Button { model.chooseReplacement() } label: {
                  Label(language.text(.iosShareReplace), systemImage: "folder").frame(minHeight: 44)
                }.accessibilityIdentifier("share-provider-replace")
              }
            }
          }
        } header: {
          if model.selection?.files.isEmpty == false { Text(language.text(.iosShareOriginals)) }
        } footer: {
          Text(language.text(.iosShareExplanation)).fixedSize(horizontal: false, vertical: true)
        }
      }
      .animation(reduceMotion ? nil : .easeOut(duration: 0.18), value: model.selection?.completed)
      .scrollDismissesKeyboard(.interactively)
      .navigationTitle(language.text(.iosShareToTormie)).navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button(language.text(.iosCancel), action: cancel) }
        ToolbarItem(placement: .confirmationAction) {
          Button {
            Task { if await model.save() { complete() } }
          } label: {
            if model.saving { ProgressView() } else { Text(language.text(.iosSave)) }
          }.disabled(!model.canSave).accessibilityIdentifier("share-save")
        }
      }
      .disabled(model.saving).interactiveDismissDisabled(model.saving)
      .fileImporter(isPresented: $model.choosingFile, allowedContentTypes: [.data]) { result in
        if case .success(let url) = result { model.retry(replacingWith: url) }
      }
    }.tint(accent)
  }
}
