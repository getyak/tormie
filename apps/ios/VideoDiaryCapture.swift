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
  @Environment(\.interfaceLanguage) private var language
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
  @State private var contentHeight: CGFloat = 232
  @State private var work: Task<Void, Never>?
  private let storage = VideoDiaryStore.shared
  private var owner: WorkspaceIdentity? { store.identity }
  var body: some View {
    NavigationStack {
      ScrollView {
        VStack(alignment: .leading, spacing: 20) {
          Button { work = Task { await openCamera() } } label: {
            Label(language.text(.iosVideoRecordDiary), systemImage: "video")
              .frame(maxWidth: .infinity, minHeight: 50).inverseFilledLabel()
          }.buttonStyle(.borderedProminent).tint(liveGreen).disabled(busy).accessibilityIdentifier("video-diary-record")
          // Two ways in, so both read as buttons: a bare text row beside a filled one reads as a footnote.
          Button {
            importOwner = owner; importVideo = true
          } label: {
            Label(language.text(.iosVideoChooseExisting), systemImage: "photo.on.rectangle")
              .frame(maxWidth: .infinity, minHeight: 50)
          }.buttonStyle(.bordered).disabled(busy)
          if !UIImagePickerController.isSourceTypeAvailable(.camera) {
            Text(language.text(.iosVideoCameraUnavailable))
              .font(.footnote).foregroundStyle(.secondary)
          }
          if let selected, selected.owner == owner, let file {
            if let player { VideoPlayer(player: player).frame(height: 280).clipShape(RoundedRectangle(cornerRadius: 16)) }
            Button { work = Task { await save(selected) } } label: {
              Text(busy ? language.text(.prefsSaving) : language.text(.iosVideoSaveDiary)).inverseFilledLabel()
            }
              .buttonStyle(.borderedProminent).tint(liveGreen).frame(minHeight: 44).disabled(busy || !selected.canUpload)
              .accessibilityIdentifier("video-diary-save")
            ShareLink(item: file) { Label(language.text(.iosVideoShareOriginal), systemImage: "square.and.arrow.up") }.frame(minHeight: 44)
            if !selected.canUpload {
              Text(language.text(.iosVideoTooLarge))
                .font(.footnote).foregroundStyle(.secondary)
            }
          }
          if !drafts.isEmpty {
            DisclosureGroup(language.text(.iosVideoOnDevice)) {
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
          if let error { Text(language.videoErrorText(error)).font(.footnote).foregroundStyle(.red).accessibilityIdentifier("video-diary-error") }
          if permissionDenied {
            Button(language.text(.navOpen)) { if let url = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(url) } }
              .frame(minHeight: 44)
          }
          Text(language.text(.iosVideoOriginalsStay))
            .font(.footnote).foregroundStyle(.secondary)
        }.padding(24)
          .onGeometryChange(for: CGFloat.self, of: { $0.size.height }) { contentHeight = $0 }
      }.navigationTitle(language.text(.iosVideoDiaryTitle)).navigationBarTitleDisplayMode(.inline)
        .toolbar { ToolbarItem(placement: .confirmationAction) { Button(language.text(.iosDone)) { dismiss() }.disabled(busy).tint(liveGreen) } }
    }
    .task(id: owner?.storageKey) {
      camera = false; player?.pause(); player = nil; selected = nil; file = nil; error = nil
      await reload()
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
    .tint(liveGreen)
    // The panel holds two buttons and a footnote, so a full-height sheet left most of the
    // screen empty. It opens at its measured height and still expands for drafts and playback.
    .presentationDetents([.height(contentHeight + 54), .large]).presentationDragIndicator(.visible)
    // Opaque: on the default material the blurred records behind bled through the buttons.
    .presentationBackground(notesCanvas)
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
    NotificationCenter.default.post(name: .tormiePauseChatAudio, object: nil)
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
    guard owner == draft.owner, selected?.id == draft.id, let file, !busy else { return }
    busy = true; error = nil; player?.pause()
    defer { busy = false }
    if await store.queueMediaCapture(file, owner: draft.owner, mime: draft.mime, id: draft.id,
      createdAt: draft.createdAt, timezone: draft.timezone, videoDiaryID: draft.id,
      recoveredCapture: draft.pending, recoveredBody: draft.body) {
      dismiss()
    } else if owner == draft.owner {
      error = "This original is still on this device. Try saving it again or share it."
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

extension InterfaceLanguage {
 func videoErrorText(_ message:String)->String {
  switch message {
  case "A camera is unavailable here. Choose an existing video instead.": return text(.iosVideoErrorNoCamera)
  case "Enable camera access in Settings to record a video diary.": return text(.iosVideoErrorCameraAccess)
  case "Enable microphone access in Settings to record your video’s sound.": return text(.iosVideoErrorMicrophoneAccess)
  case "Finish the active recording before opening the video camera.": return text(.iosVideoErrorActiveRecording)
  case "This video couldn’t be retained. Keep its original and try again.": return text(.iosVideoErrorRetain)
  case "Saved videos couldn’t be listed. Their originals have not been removed.": return text(.iosVideoErrorList)
  case "The local video couldn’t be opened.": return text(.iosVideoErrorOpen)
  case "This original is still on this device. Try saving it again or share it.": return text(.iosVideoErrorStillLocal)
  default: return message
  }
 }
}
