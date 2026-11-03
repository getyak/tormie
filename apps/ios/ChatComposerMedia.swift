import AVFoundation
import CoreTransferable
import PhotosUI
import SwiftUI
import UniformTypeIdentifiers

struct ImportedChatImage: Transferable {
  let url: URL
  static var transferRepresentation: some TransferRepresentation {
    FileRepresentation(importedContentType: .image) { received in
      let size = try received.file.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? 0
      guard size > 0, size <= ChatMediaStore.maximumBytes else { throw ChatMediaError.tooLarge }
      let folder = FileManager.default.temporaryDirectory.appendingPathComponent("Tormie-Chat-Import/" + UUID().uuidString)
      try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
      let target = folder.appendingPathComponent(received.file.lastPathComponent)
      try FileManager.default.copyItem(at: received.file, to: target)
      return ImportedChatImage(url: target)
    }
  }
}

struct ChatLocalImage: View {
  let store: WorkspaceStore
  let media: ChatMediaDraft
  var height: CGFloat = 60
  var thumbnail = false
  var opensViewer = false
  @Environment(\.verticalSizeClass) private var verticalSize
  @State private var availableWidth: CGFloat = 280
  @State private var photoPresentation: PhotoPresentation?
  @State private var image: UIImage?
  private var fittedHeight: CGFloat {
    guard opensViewer, let image else { return height }
    return MediaDisplaySize.fit(pixelWidth: image.size.width, pixelHeight: image.size.height,
      availableWidth: availableWidth, maximumHeight: verticalSize == .compact ? min(height, 220) : height).height
  }
  var body: some View {
    ZStack {
      Color(.tertiarySystemFill)
      if let image {
        if thumbnail { Image(uiImage: image).resizable().scaledToFill() }
        else { Image(uiImage: image).resizable().scaledToFit() }
      }
      else { Image(systemName: "photo").foregroundStyle(.secondary) }
    }.frame(height: fittedHeight).clipShape(RoundedRectangle(cornerRadius: 12))
      .onGeometryChange(for: CGFloat.self, of: { $0.size.width }) { availableWidth = max(1, $0) }
      .gesture(TapGesture().onEnded {
        if opensViewer, let image { photoPresentation = PhotoPresentation(image: image) }
      }, including: opensViewer ? .all : .none)
      .fullScreenCover(item: $photoPresentation) { PhotoViewer(image: $0.image) }
      .accessibilityLabel("Attached photo, " + media.filename)
      .modifier(PhotoAccessibility(enabled: opensViewer, open: {
        if let image { photoPresentation = PhotoPresentation(image: image) }
      }))
      .task(id: media.id) {
        guard let file = try? await store.chatMediaURL(media) else { return }
        let decoded = await Task.detached(priority: .utility) { () -> UIImage? in
          guard let data = try? Data(contentsOf: file),
            let thumbnail = try? MediaPreviewDecoder.thumbnail(from: data) else { return nil }
          return UIImage(data: thumbnail.data)?.preparingForDisplay()
        }.value
        guard !Task.isCancelled, store.state?.identity == media.owner else { return }
        image = decoded
      }
  }
}

extension Notification.Name {
  static let tormiePauseChatAudio = Notification.Name("tormie.pause-chat-audio")
}
struct ChatAudioPlayer: View {
  var localURL: URL? = nil
  var client: ServiceClient? = nil
  var asset: ServiceAsset? = nil
  var owner: WorkspaceIdentity? = nil
  var title = "Voice message"
  @State private var playbackID = UUID()
  @State private var player: AVPlayer?
  @State private var loading = false
  @State private var playing = false
  @State private var progress = 0.0
  @State private var duration = 0.0
  @State private var error: String?
  @State private var loadingTask: Task<Void, Never>?
  @State private var downloadedFile: URL?
  @Environment(\.scenePhase) private var phase
  private var key: String { (owner?.storageKey ?? "local") + "|" + (asset?.id ?? localURL?.path ?? "") }
  var body: some View {
    VStack(alignment: .leading, spacing: 6) {
      HStack(spacing: 12) {
        Button {
          if let player {
            if playing { player.pause(); playing = false }
            else { if duration > 0 && progress >= duration - 0.1 { player.seek(to: .zero) }; play(player) }
          } else { loadingTask = Task { await load() } }
        } label: {
          Group {
            if loading { ProgressView() }
            else { Image(systemName: playing ? "pause.fill" : "play.fill").font(.body.weight(.semibold)).dynamicTypeSize(...DynamicTypeSize.xxxLarge) }
          }.frame(width: 44, height: 44).foregroundStyle(liveGreen)
        }.buttonStyle(.plain).disabled(loading || (localURL == nil && asset == nil))
          .accessibilityLabel((playing ? "Pause " : "Play ") + title.lowercased())
        VStack(alignment: .leading, spacing: 4) {
          Text(title).font(.subheadline.weight(.medium))
          if duration > 0 {
            ProgressView(value: min(progress, duration), total: duration).tint(liveGreen)
          }
        }
        if duration > 0 { Text(clock(progress) + " / " + clock(duration)).font(.caption.monospacedDigit()).foregroundStyle(.secondary) }
      }
      if let error { Text(error).font(.caption).foregroundStyle(.secondary) }
    }.frame(minHeight: 52)
      .task(id: key) {
        release(); progress = 0; duration = 0; error = nil
        // Read only local metadata before Play. A remote original still waits
        // for the person's playback action and keeps its authenticated loader.
        guard let localURL else { return }
        let length = try? await AVURLAsset(url: localURL).load(.duration).seconds
        guard !Task.isCancelled, let length, length.isFinite, length > 0 else { return }
        duration = length
      }
      .onReceive(Timer.publish(every: 0.25, on: .main, in: .common).autoconnect()) { _ in
        guard let player else { return }
        let current = player.currentTime().seconds, length = player.currentItem?.duration.seconds ?? 0
        if current.isFinite { progress = max(0, current) }
        if length.isFinite && length > 0 { duration = length }
        playing = player.timeControlStatus == .playing
        if player.currentItem?.status == .failed || player.error != nil {
          release(); error = "This recording couldn’t play. The original is unchanged; tap Play to retry."
        }
      }
      .onReceive(NotificationCenter.default.publisher(for: .tormiePauseChatAudio)) { notification in if notification.object as? UUID != playbackID { stop() } }
      .onChange(of: phase) { _, next in if next != .active { stop() } }
      .onDisappear { release() }
  }
  private func clock(_ seconds: Double) -> String { let s = max(0, Int(seconds)); return String(format: "%d:%02d", s / 60, s % 60) }
  private func stop() { loadingTask?.cancel(); player?.pause(); playing = false; loading = false }
  private func release() {
    stop(); player?.replaceCurrentItem(with: nil); player = nil
    if let file = downloadedFile { downloadedFile = nil; try? FileManager.default.removeItem(at: file) }
  }
  private func play(_ player: AVPlayer) {
    NotificationCenter.default.post(name: .tormiePauseChatAudio, object: playbackID)
    try? AVAudioSession.sharedInstance().setCategory(.playback, mode: .spokenAudio)
    try? AVAudioSession.sharedInstance().setActive(true)
    player.play(); playing = true
  }
  @MainActor private func load() async {
    loading = true; error = nil
    defer { loading = false }
    var temporary: URL?
    do {
      let file: URL
      if let localURL { file = localURL }
      else {
        guard let client, let asset, let owner,
          (try? WorkspaceIdentity(baseURL: client.baseURL, userID: owner.userID).origin) == owner.origin else { throw WorkspaceError.notAuthenticated }
        let bytes = try await client.bytes(asset: asset)
        let identity = owner.storageKey
        file = try await Task.detached(priority: .utility) {
          let folder = FileManager.default.temporaryDirectory.appendingPathComponent("Tormie-Chat-Playback/" + identity)
          try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
          let ext = URL(fileURLWithPath: asset.filename ?? "voice.m4a").pathExtension
          let target = folder.appendingPathComponent(UUID().uuidString + "." + (ext.isEmpty ? "m4a" : ext))
          try bytes.write(to: target, options: .atomic)
          try FileManager.default.setAttributes([.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication], ofItemAtPath: target.path)
          return target
        }.value
        temporary = file
      }
      try Task.checkCancellation()
      downloadedFile = temporary
      let next = AVPlayer(url: file); player = next; play(next)
    } catch {
      if let temporary { try? FileManager.default.removeItem(at: temporary) }
      if !Task.isCancelled { self.error = "Audio couldn’t load. Tap Play to try again." }
    }
  }
}

struct ChatAttachmentReference: View {
  let store: WorkspaceStore
  let source: SourceReference
  var onOpen: () -> Void
  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      ForEach(store.referenceAssets(for: source)) { asset in
        if asset.mimeType?.hasPrefix("image/") == true {
          LiveImagePreview(client: store.client, identity: store.state?.identity,
            asset: source.viewingAsset ?? asset, height: 360, adaptive: true, opensViewer: true, alignment: .trailing)
        } else if asset.mimeType?.hasPrefix("audio/") == true {
          ChatAudioPlayer(client: store.client, asset: asset, owner: store.state?.identity)
        } else {
          Button(action: onOpen) { Label(asset.filename ?? "Original file", systemImage: "doc").font(.subheadline).frame(minHeight: 44) }
        }
      }
      if !source.quote.isEmpty {
        DisclosureGroup(source.coordinate == "derived_transcript" ? "Transcript · unreviewed" : "Original words") {
          Text(source.quote).font(.subheadline).lineSpacing(3).textSelection(.enabled)
        }.font(.caption).tint(liveGreen)
      }
    }.contextMenu { Button("Open original", systemImage: "doc") { onOpen() } }
      .accessibilityAction(named: Text("Open original"), onOpen)
  }
}

struct ChatDraftMediaTray: View {
  @ScaledMetric(relativeTo: .caption2) private var noteHeight = 14
  @Bindable var store: WorkspaceStore
  @State private var preview: ChatMediaDraft?
  var body: some View {
    ScrollView(.horizontal) {
      HStack(alignment: .top, spacing: 10) {
        ForEach(store.chatMedia) { media in
          VStack(spacing: 4) {
            Button { preview = media } label: {
              if media.kind == "image" { ChatLocalImage(store: store, media: media, thumbnail: true).frame(width: 60) }
              else {
                VStack(spacing: 4) {
                  Image(systemName: media.kind == "audio" ? "waveform" : "doc").font(.title3)
                  Text(media.kind == "audio" ? "Voice" : media.filename).font(.caption).lineLimit(1)
                }.frame(width: 60, height: 60).background(liveSurface, in: RoundedRectangle(cornerRadius: 12))
              }
            }.buttonStyle(.plain).accessibilityLabel("Preview " + media.filename)
              .overlay(alignment: .bottomLeading) {
                if media.supportsPhotoUnderstanding, store.analyzeChatImages {
                  Text("AI").font(.caption2.weight(.semibold)).padding(3).background(.regularMaterial, in: RoundedRectangle(cornerRadius: 4))
                    .accessibilityLabel("Included for AI when sent")
                }
              }
              .overlay(alignment: .topTrailing) {
                Button { store.removeChatMedia(media.id) } label: {
                  Image(systemName: "xmark.circle.fill").dynamicTypeSize(...DynamicTypeSize.xxxLarge).symbolRenderingMode(.palette).foregroundStyle(liveInk, .white)
                    .frame(width: 44, height: 44).contentShape(Circle()).offset(x: 12, y: -12)
                }.buttonStyle(.plain).disabled(store.preparingChatMedia || store.savingMessage)
                  .accessibilityLabel("Remove " + media.filename)
              }
            if media.transcript != nil { Text("Transcript included").font(.caption2).foregroundStyle(.secondary).lineLimit(1) }
          }
        }
      }.padding(.trailing, 4)
    }.frame(height: store.chatMedia.contains(where: { $0.transcript != nil }) ? 68 + noteHeight : 68)
      .scrollIndicators(.hidden)
      .scrollClipDisabled()
      .sheet(item: $preview) { media in ChatDraftPreviewSheet(store: store, mediaID: media.id) }
  }
}
private struct ChatDraftPreviewSheet: View {
  @Bindable var store: WorkspaceStore
  let mediaID: UUID
  @State private var file: URL?
  @State private var work: Task<Void, Never>?
  @Environment(\.dismiss) private var dismiss
  private var media: ChatMediaDraft? { store.chatMedia.first { $0.id == mediaID } }
  private var photoCount: Int { store.chatMedia.filter { $0.supportsPhotoUnderstanding }.count }
  var body: some View {
    NavigationStack {
      ScrollView {
        if let media {
          VStack(alignment: .leading, spacing: 20) {
            if media.kind == "image" {
              ChatLocalImage(store: store, media: media, height: 440, opensViewer: true)
              if media.supportsPhotoUnderstanding, store.config?.capabilities.vision == true {
                Toggle(photoCount == 1 ? "Include attached photo for AI" : "Include all \(photoCount) attached photos for AI", isOn: $store.analyzeChatImages)
                  .tint(liveInk).accessibilityIdentifier("chat-photo-understanding")
                Text("This applies to all supported photos in this draft, including photos added later. Only smaller viewing copies are shared when you send. Originals stay unchanged.")
                  .font(.footnote).foregroundStyle(.secondary)
              }
            }
            else if media.kind == "audio" { ChatAudioPlayer(localURL: file) }
            else if let file { ShareLink(item: file) { Label("Open original file", systemImage: "doc") } }
            Text(media.filename).font(.footnote).foregroundStyle(.secondary)
            if let transcript = media.transcript {
              Text("Derived transcript · unreviewed").font(.caption.weight(.medium))
              Text(transcript.text).font(.body).lineSpacing(4).textSelection(.enabled)
            } else if media.kind == "audio", media.source == nil, store.config?.capabilities.voice == true {
              Button(store.preparingChatMedia ? "Transcribing…" : "Transcribe original") {
                work = Task { _ = await store.transcribeChatMedia(media.id) }
              }.frame(minHeight: 44).disabled(store.preparingChatMedia)
              Text("Only this recording is sent for transcription. Your typed words stay separate.")
                .font(.footnote).foregroundStyle(.secondary)
            }
            if let error = store.composerError { Text(error).font(.footnote).foregroundStyle(.red) }
          }.padding(20)
        } else { Text("This original is no longer in the draft.").padding() }
      }.navigationTitle("Attached original").navigationBarTitleDisplayMode(.inline)
        .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { work?.cancel(); dismiss() } } }
    }.task(id: mediaID) { if let media { file = try? await store.chatMediaURL(media) } }
      .onDisappear { work?.cancel() }
  }
}

struct ChatVoiceSheet: View {
  @Bindable var store: WorkspaceStore
  @State private var capture = VoiceCapture()
  @State private var busy = false
  @State private var work: Task<Void, Never>?
  @State private var attachedID: UUID?
  @Environment(\.dismiss) private var dismiss
  var body: some View {
    NavigationStack {
      ScrollView {
        VStack(alignment: .leading, spacing: 20) {
          HStack {
            Image(systemName: capture.recording ? "mic.fill" : "mic").font(.title2).foregroundStyle(capture.recording ? .red : liveGreen)
            if capture.recording, let start = capture.startedAt { Text(start, style: .timer).font(.title2.monospacedDigit()) }
            else { Text("A voice message").font(.title2.weight(.medium)) }
          }.padding(.top, 12)
          Button {
            if capture.recording { work = Task { await finishAndSend() } }
            else { attachedID = nil; NotificationCenter.default.post(name: .tormiePauseChatAudio, object: nil); Task { await capture.start() } }
          } label: {
            Label(capture.recording ? "Finish and send" : "Start recording", systemImage: capture.recording ? "stop.fill" : "mic.fill")
              .frame(maxWidth: .infinity, minHeight: 52)
          }.buttonStyle(.borderedProminent).disabled(busy)
          LiveCaptionPreview(capture: capture)
          if !capture.recording, let url = capture.savedURL {
            ChatAudioPlayer(localURL: url).id(url)
            Button("Attach original recording") { work = Task { await attach(transcribe: false) } }
              .buttonStyle(.borderedProminent).frame(minHeight: 44).disabled(busy)
            if store.config?.capabilities.voice == true {
              Button(busy ? "Transcribing…" : "Transcribe and attach") { work = Task { await attach(transcribe: true) } }
                .frame(minHeight: 44).disabled(busy)
            }
          }
          if let error = capture.error ?? store.composerError {
            Text(error).font(.footnote).foregroundStyle(.red)
          }
          Text("Captions are generated on device. Finish sends the original and transcript, with five seconds to Undo.")
            .font(.footnote).foregroundStyle(.secondary)
          if !capture.drafts.isEmpty, !capture.recording {
            DisclosureGroup("Recordings on this device") {
              LazyVStack(alignment: .leading, spacing: 8) {
                ForEach(capture.drafts) { draft in
                  Button { attachedID = nil; capture.select(draft.id) } label: {
                    HStack {
                      Text(draft.phase == "recording" ? "Interrupted recording" : "Recording")
                      if let date = RecordTimestamp.date(draft.createdAt) { Text(date, style: .date).foregroundStyle(.secondary) }
                      Spacer()
                      if capture.selectedID == draft.id { Image(systemName: "checkmark") }
                    }.font(.subheadline).frame(minHeight: 44)
                  }.disabled(busy)
                }
              }
            }
          }
        }.padding(20)
      }.navigationTitle("Voice message").navigationBarTitleDisplayMode(.inline)
        .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Close") { work?.cancel(); capture.stop(); dismiss() } } }
    }.task(id: store.state?.identity.storageKey) {
      capture.bind(identity: store.state?.identity)
      NotificationCenter.default.post(name: .tormiePauseChatAudio, object: nil)
      await capture.start()
    }
      .onDisappear { capture.stop() }
  }
  private func finishAndSend() async {
    guard !busy else { return }
    busy = true
    defer { busy = false }
    let id = capture.selectedID
    await capture.finish()
    guard !Task.isCancelled, capture.selectedID == id, let url = capture.savedURL, let draft = capture.selected, draft.identity == store.state?.identity else { return }
    let transcript = capture.liveTranscript
    guard await store.stageChatMedia(url, mime: "audio/mp4", createdAt: draft.createdAt, timezone: draft.timezone,
      recordingID: draft.id, transcript: transcript.isEmpty ? nil : ChatTranscript(text: transcript, provider: "apple-on-device")) else { return }
    await store.sendMessage(undoWindow: 5)
    if store.chatMedia.isEmpty { dismiss() }
  }
  private func attach(transcribe: Bool) async {
    guard let url = capture.savedURL, let draft = capture.selected, draft.identity == store.state?.identity else { return }
    busy = true
    defer { busy = false }
    if attachedID == nil {
      guard await store.stageChatMedia(url, mime: "audio/mp4", createdAt: draft.createdAt, timezone: draft.timezone, recordingID: draft.id) else { return }
      attachedID = store.chatMedia.last?.id
    }
    if transcribe, let id = attachedID {
      if await store.transcribeChatMedia(id) { dismiss() }
    } else { dismiss() }
  }
}
