import AVKit
import CoreTransferable
import PhotosUI
import SwiftUI
import UniformTypeIdentifiers

struct ImportedCaptureMedia: Transferable {
  let url: URL
  static var transferRepresentation: some TransferRepresentation {
    FileRepresentation(importedContentType: .data) { received in
      let folder = FileManager.default.temporaryDirectory.appendingPathComponent("Tormie-Capture-Import/" + UUID().uuidString)
      try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
      let file = folder.appendingPathComponent(received.file.lastPathComponent)
      try FileManager.default.copyItem(at: received.file, to: file)
      return ImportedCaptureMedia(url: file)
    }
  }
}

struct VideoDiarySheet: View {
  @Bindable var store: WorkspaceStore
  @Environment(\.dismiss) private var dismiss
  @State private var drafts: [VideoDiaryDraft] = []
  @State private var selected: VideoDiaryDraft?
  @State private var file: URL?
  @State private var player: AVPlayer?
  @State private var camera = false
  @State private var cameraOwner: WorkspaceIdentity?
  @State private var cameraLease: UUID?
  @State private var importVideo = false
  @State private var importOwner: WorkspaceIdentity?
  @State private var busy = false
  @State private var error: String?
  @State private var permissionDenied = false
  @State private var work: Task<Void, Never>?
  private let storage = VideoDiaryStore.shared
  private var owner: WorkspaceIdentity? { store.state?.identity }
  var body: some View {
    NavigationStack {
      ScrollView {
        VStack(alignment: .leading, spacing: 20) {
          Button { work = Task { await openCamera() } } label: {
            Label("Record a video diary", systemImage: "video")
              .frame(maxWidth: .infinity, minHeight: 50)
          }.buttonStyle(.borderedProminent).disabled(busy).accessibilityIdentifier("video-diary-record")
          Button("Choose an existing video", systemImage: "photo.on.rectangle") {
            importOwner = owner; importVideo = true
          }.frame(minHeight: 44).disabled(busy)
          if !UIImagePickerController.isSourceTypeAvailable(.camera) {
            Text("The camera isn’t available on this device. You can choose an existing video.")
              .font(.footnote).foregroundStyle(.secondary)
          }
          if let selected, selected.owner == owner, let file {
            if let player { VideoPlayer(player: player).frame(height: 280).clipShape(RoundedRectangle(cornerRadius: 16)) }
            Button(busy ? "Saving…" : "Save video diary") { work = Task { await save(selected) } }
              .buttonStyle(.borderedProminent).frame(minHeight: 44).disabled(busy || !selected.canUpload)
              .accessibilityIdentifier("video-diary-save")
            ShareLink(item: file) { Label("Share original video", systemImage: "square.and.arrow.up") }.frame(minHeight: 44)
            if !selected.canUpload {
              Text("This original is larger than the 30 MB upload limit. It stays on this device; you can share it here.")
                .font(.footnote).foregroundStyle(.secondary)
            }
          }
          if !drafts.isEmpty {
            DisclosureGroup("Videos on this device") {
              ForEach(drafts) { draft in
                Button { work = Task { await select(draft) } } label: {
                  HStack {
                    Label(draft.createdAt.prefix(16).replacingOccurrences(of: "T", with: " "), systemImage: "video")
                    Spacer()
                    if selected?.id == draft.id { Image(systemName: "checkmark") }
                  }.frame(minHeight: 44)
                }.disabled(busy)
              }
            }
          }
          if busy { ProgressView().frame(maxWidth: .infinity) }
          if let error { Text(error).font(.footnote).foregroundStyle(.red).accessibilityIdentifier("video-diary-error") }
          if permissionDenied {
            Button("Open Settings") { if let url = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(url) } }
              .frame(minHeight: 44)
          }
          Text("Finished videos send with five seconds to Undo. Originals stay on this device if sending is interrupted.")
            .font(.footnote).foregroundStyle(.secondary)
        }.padding(24)
      }.navigationTitle("Video diary").navigationBarTitleDisplayMode(.inline)
        .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() }.disabled(busy) } }
    }
    .task(id: owner?.storageKey) {
      camera = false; player?.pause(); player = nil; selected = nil; file = nil; error = nil
      await reload()
      if UIImagePickerController.isSourceTypeAvailable(.camera) { await openCamera() }
    }
    .fullScreenCover(isPresented: $camera) {
      VideoDiaryCamera(microphoneLease: cameraLease, onCapture: { url in
        let capturedOwner = cameraOwner
        work = Task { await retain(url, for: capturedOwner); camera = false }
      }, onCancel: { camera = false })
        .ignoresSafeArea()
    }
    .fileImporter(isPresented: $importVideo, allowedContentTypes: [.movie], allowsMultipleSelection: false) { result in
      if case .success(let urls) = result, let url = urls.first {
        let selectedOwner = importOwner
        work = Task { await retain(url, for: selectedOwner) }
      }
    }
    .onChange(of: camera) { _, shown in
      if !shown, let lease = cameraLease { CaptureMicrophoneGate.release(lease); cameraLease = nil }
    }
    .onDisappear {
      player?.pause(); work?.cancel()
      if cameraOwner != owner || !camera, let lease = cameraLease { CaptureMicrophoneGate.release(lease); cameraLease = nil }
    }
    .tint(liveInk)
  }
  private func openCamera() async {
    guard let current = owner else { return }
    error = nil; permissionDenied = false
    guard UIImagePickerController.isSourceTypeAvailable(.camera) else {
      error = "A camera is unavailable here. Choose an existing video instead."; return
    }
    busy = true
    defer { busy = false }
    let video = await AVCaptureDevice.requestAccess(for: .video)
    guard owner == current, !Task.isCancelled else { return }
    guard video else { permissionDenied = true; error = "Enable camera access in Settings to record a video diary."; return }
    let audio = await AVAudioApplication.requestRecordPermission()
    guard owner == current, !Task.isCancelled else { return }
    guard audio else { permissionDenied = true; error = "Enable microphone access in Settings to record your video’s sound."; return }
    let lease = UUID()
    guard CaptureMicrophoneGate.acquire(lease) else { error = "Finish the active recording before opening the video camera."; return }
    cameraLease = lease
    cameraOwner = current; player?.pause(); camera = true
  }
  private func retain(_ url: URL, for current: WorkspaceIdentity?) async {
    guard let current, owner == current else { return }
    busy = true; error = nil
    defer { busy = false }
    do {
      let draft = try await storage.stage(url, owner: current)
      guard owner == current, !Task.isCancelled else { return }
      await reload(); await select(draft)
      if draft.canUpload {
        let file = try await storage.file(draft, owner: current)
        if await store.queueMediaCapture(file, owner: draft.owner, mime: draft.mime, id: draft.id, createdAt: draft.createdAt,
          timezone: draft.timezone, videoDiaryID: draft.id) { dismiss() }
      }
    } catch {
      if owner == current { self.error = "This video couldn’t be retained. Keep its original and try again." }
    }
  }
  private func reload() async {
    guard let current = owner else { drafts = []; return }
    do {
      let values = try await storage.recoverable(owner: current)
      guard owner == current, !Task.isCancelled else { return }
      drafts = values.filter { value in !store.pending.contains { $0.id == value.id } && !store.records.contains { $0.id == value.id.uuidString.lowercased() } }
      if selected == nil, let first = values.first { await select(first) }
    } catch { if owner == current { self.error = "Saved videos couldn’t be listed. Their originals have not been removed." } }
  }
  private func select(_ draft: VideoDiaryDraft) async {
    guard owner == draft.owner else { return }
    do {
      let url = try await storage.file(draft, owner: draft.owner)
      guard owner == draft.owner, !Task.isCancelled else { return }
      player?.pause(); selected = draft; file = url; player = AVPlayer(url: url)
    } catch { self.error = "The local video couldn’t be opened." }
  }
  private func save(_ draft: VideoDiaryDraft) async {
    guard owner == draft.owner, let client = store.client, !busy else { return }
    if draft.pending == nil, let file {
      if await store.queueMediaCapture(file, owner: draft.owner, mime: draft.mime, id: draft.id, createdAt: draft.createdAt,
        timezone: draft.timezone, videoDiaryID: draft.id) { dismiss() }
      return
    }
    busy = true; error = nil; player?.pause()
    defer { busy = false }
    func assertOwner() throws {
      try Task.checkCancellation()
      guard owner == draft.owner else { throw ChatMediaError.wrongOwner }
    }
    do {
      var current = draft
      if current.asset == nil {
        let data = try await storage.uploadBytes(current, owner: draft.owner)
        try assertOwner()
        let asset = try await client.upload(data: data, filename: draft.filename, contentType: draft.mime, sha256: draft.sha256, id: draft.id)
        try assertOwner()
        current = try await storage.checkpointAsset(current, asset: asset, owner: draft.owner)
      }
      try assertOwner()
      if current.pending == nil {
        let capture = QueuedCapture(id: draft.id, text: "", createdAt: draft.createdAt, kind: "video", asset: current.asset, timezone: draft.timezone)
        current = try await storage.freeze(current, capture: capture, body: client.captureBody(capture), owner: draft.owner)
      }
      try assertOwner()
      guard let pending = current.pending, let body = current.body else { throw WorkspaceError.storage }
      let record = try await store.confirmVideoDiary(pending, frozenBody: body, identity: draft.owner)
      try assertOwner()
      try await storage.confirm(current, recordID: record.id, owner: draft.owner)
      try assertOwner()
      dismiss()
    } catch {
      if owner == draft.owner, !Task.isCancelled {
        self.error = "Saving didn’t finish. This account’s original video remains on this device. Try again or share it."
        selected = nil; await reload()
      }
    }
  }
}

private struct VideoDiaryCamera: UIViewControllerRepresentable {
  var microphoneLease: UUID?
  var onCapture: (URL) -> Void
  var onCancel: () -> Void
  func makeCoordinator() -> Coordinator { Coordinator(parent: self) }
  func makeUIViewController(context: Context) -> UIImagePickerController {
    let picker = UIImagePickerController()
    picker.delegate = context.coordinator
    picker.sourceType = .camera
    picker.mediaTypes = [UTType.movie.identifier]
    picker.cameraCaptureMode = .video
    picker.videoQuality = .typeMedium
    if UIImagePickerController.isCameraDeviceAvailable(.front) { picker.cameraDevice = .front }
    picker.allowsEditing = false
    return picker
  }
  func updateUIViewController(_ controller: UIImagePickerController, context: Context) {}
  static func dismantleUIViewController(_ controller: UIImagePickerController, coordinator: Coordinator) {
    controller.stopVideoCapture()
    if let id = coordinator.parent.microphoneLease { CaptureMicrophoneGate.release(id) }
  }
  final class Coordinator: NSObject, UIImagePickerControllerDelegate, UINavigationControllerDelegate {
    let parent: VideoDiaryCamera
    private var completed = false
    init(parent: VideoDiaryCamera) { self.parent = parent }
    func imagePickerControllerDidCancel(_ picker: UIImagePickerController) { guard !completed else { return }; completed = true; parent.onCancel() }
    func imagePickerController(_ picker: UIImagePickerController, didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any]) {
      guard !completed else { return }
      completed = true
      guard let url = info[.mediaURL] as? URL else { parent.onCancel(); return }
      parent.onCapture(url)
    }
  }
}
