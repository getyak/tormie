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

@MainActor @Observable private final class VoicePlayback {
  var player: AVPlayer?
  var loading = false
  var playing = false
  var position = 0.0
  var duration = 0.0
  var error: String?
  var seeking = false
  private var resumeAfterSeek = false
  private let playbackID = UUID()
  private var requestID = UUID()
  private var seekID = UUID()
  private var task: Task<Void, Never>?
  private var downloadedFile: URL?
  private var timeObserver: Any?
  private var stateObserver: NSKeyValueObservation?
  private var itemObserver: NSKeyValueObservation?
  private var endObserver: NSObjectProtocol?
  func stop() {
    requestID = UUID(); seekID = UUID(); task?.cancel(); task = nil
    player?.pause(); playing = false; loading = false; resumeAfterSeek = false; seeking = false
  }
  func release() {
    stop()
    if let timeObserver { player?.removeTimeObserver(timeObserver) }; timeObserver = nil
    stateObserver = nil; itemObserver = nil
    if let endObserver { NotificationCenter.default.removeObserver(endObserver) }; endObserver = nil
    player?.replaceCurrentItem(with: nil); player = nil
    if let downloadedFile { try? FileManager.default.removeItem(at: downloadedFile) }; downloadedFile = nil
  }
  func prepare(localURL: URL?, durationHint: Double?) async {
    release(); position = 0; duration = durationHint.flatMap { $0.isFinite && $0 > 0 ? $0 : nil } ?? 0; error = nil
    let request = requestID
    guard let localURL else { return }
    let seconds = try? await AVURLAsset(url: localURL).load(.duration).seconds
    guard !Task.isCancelled, requestID == request, let seconds, seconds.isFinite, seconds > 0 else { return }
    duration = seconds
  }
  func toggle(localURL: URL?, client: ServiceClient?, asset: ServiceAsset?, owner: WorkspaceIdentity?) {
    if loading { stop(); return }
    if let player {
      if playing { player.pause(); playing = false }
      else {
        if duration > 0, position >= duration - 0.1 { player.seek(to: .zero) }
        play(player)
      }
      return
    }
    guard !loading else { return }
    NotificationCenter.default.post(name: .tormiePauseChatAudio, object: playbackID)
    let request = UUID(); requestID = request
    loading = true; error = nil
    task = Task {
      var temporary: URL?
      do {
        let file: URL
        if let localURL { file = localURL }
        else {
          guard let client, let asset, let owner,
            (try? WorkspaceIdentity(baseURL: client.baseURL, userID: owner.userID).origin) == owner.origin else { throw WorkspaceError.notAuthenticated }
          file = try await client.audioPlaybackFile(asset: asset, owner: owner); temporary = file
        }
        try Task.checkCancellation()
        guard requestID == request else { throw CancellationError() }
        let next = AVPlayer(url: file)
        if position > 0 {
          await next.seek(to: CMTime(seconds: position, preferredTimescale: 600), toleranceBefore: .zero, toleranceAfter: .zero)
          try Task.checkCancellation()
          guard requestID == request else { throw CancellationError() }
        }
        downloadedFile = temporary; player = next
        timeObserver = next.addPeriodicTimeObserver(forInterval: CMTime(seconds: 0.25, preferredTimescale: 600), queue: .main) { [weak self, weak next] time in
          Task { @MainActor in
            guard let self, let next, self.player === next else { return }
            if time.seconds.isFinite, !self.seeking { self.position = max(0, time.seconds) }
            let seconds = next.currentItem?.duration.seconds ?? 0
            if seconds.isFinite, seconds > 0 { self.duration = seconds }
          }
        }
        stateObserver = next.observe(\.timeControlStatus, options: [.initial, .new]) { [weak self, weak next] _, _ in
          Task { @MainActor in
            guard let self, let next, self.player === next else { return }
            self.playing = next.timeControlStatus != .paused
          }
        }
        itemObserver = next.currentItem?.observe(\.status, options: [.initial, .new]) { [weak self, weak next] _, _ in
          Task { @MainActor in
            guard let self, let next, self.player === next else { return }
            self.checkFailure()
          }
        }
        endObserver = NotificationCenter.default.addObserver(forName: .AVPlayerItemDidPlayToEndTime, object: next.currentItem, queue: .main) { [weak self, weak next] _ in
          Task { @MainActor in
            guard let self, let next, self.player === next else { return }
            self.playing = false; self.position = self.duration
          }
        }
        loading = false; play(next)
      } catch {
        if let temporary { try? FileManager.default.removeItem(at: temporary) }
        guard requestID == request else { return }
        loading = false
        if !Task.isCancelled { self.error = "Audio couldn’t load. Tap Play to try again." }
      }
    }
  }
  func beginSeek() {
    let resume = playing || (seeking && resumeAfterSeek)
    seekID = UUID(); seeking = true; resumeAfterSeek = resume; player?.pause()
  }
  func seek(to seconds: Double) {
    guard duration > 0, seconds.isFinite else { seeking = false; return }
    position = min(duration, max(0, seconds))
    // Pre-play scrubbing is useful in local review and on duration-bearing
    // cards; preserve the target until the lazy player is actually created.
    guard let player else { seeking = false; return }
    let resume = resumeAfterSeek, request = requestID, attempt = UUID()
    seekID = attempt
    player.seek(to: CMTime(seconds: position, preferredTimescale: 600), toleranceBefore: .zero, toleranceAfter: .zero) { [weak self, weak player] completed in
      Task { @MainActor in
        guard let self, let player, self.player === player, self.requestID == request, self.seekID == attempt else { return }
        self.seeking = false
        if completed, resume { self.play(player) }
      }
    }
  }
  func checkFailure() {
    if player?.currentItem?.status == .failed || player?.error != nil {
      release(); error = "This recording couldn’t play. Tap Play to retry."
    }
  }
  func pauseOther(_ notification: Notification) { if notification.object as? UUID != playbackID { stop() } }
  private func play(_ player: AVPlayer) {
    do {
      NotificationCenter.default.post(name: .tormiePauseChatAudio, object: playbackID)
      try AVAudioSession.sharedInstance().setCategory(.playback, mode: .spokenAudio)
      try AVAudioSession.sharedInstance().setActive(true)
      player.play(); playing = true; error = nil
    } catch { self.error = "Audio output is unavailable. Tap Play to retry."; playing = false }
  }
}

struct ChatAudioPlayer: View {
  var localURL: URL? = nil
  var client: ServiceClient? = nil
  var asset: ServiceAsset? = nil
  var owner: WorkspaceIdentity? = nil
  var title = "Recording"
  var durationHint: Double? = nil
  var compact = false
  @State private var playback = VoicePlayback()
  @State private var seekPosition = 0.0
  @Environment(\.scenePhase) private var phase
  @Environment(\.dynamicTypeSize) private var typeSize
  private var key: String { (owner?.storageKey ?? "local") + "|" + (asset?.id ?? localURL?.path ?? "") }
  var body: some View {
    VStack(alignment: .leading, spacing: 6) {
      HStack(spacing: compact ? 8 : 12) {
        Button { playback.toggle(localURL: localURL, client: client, asset: asset, owner: owner) } label: {
          Group {
            if playback.loading { Image(systemName: "xmark").font(.body.weight(.medium)) }
            else { Image(systemName: playback.playing ? "pause.fill" : "play.fill").font(.body.weight(.semibold)) }
          }.frame(width: 44, height: 44).foregroundStyle(liveVoiceTint)
            .background(liveVoiceTint.opacity(compact ? 0 : 0.09), in: Circle())
        }.buttonStyle(.plain).disabled(localURL == nil && asset == nil)
          .accessibilityLabel(playback.loading ? "Cancel loading recording" : (playback.playing ? "Pause " : "Play ") + title.lowercased())
          .accessibilityIdentifier("voice-play")
        VStack(alignment: .leading, spacing: 2) {
          if playback.duration > 0 {
            Slider(value: Binding(get: { playback.seeking ? seekPosition : min(playback.position, playback.duration) }, set: { seekPosition = $0 }),
              in: 0...playback.duration, onEditingChanged: { editing in
                if editing { seekPosition = playback.position; playback.beginSeek() }
                else { playback.seek(to: seekPosition) }
              }).tint(liveVoiceTint).accessibilityLabel("Playback position").accessibilityIdentifier("voice-seek")
            if !compact { HStack {
              Text(clock(playback.position)); Spacer(minLength: 8); Text(clock(playback.duration))
            }.font(.caption.monospacedDigit()).foregroundStyle(.secondary) }
          } else {
            HStack(spacing: 8) {
              if playback.loading { ProgressView().controlSize(.small) }
              Text(playback.loading ? "Loading…" : title).font(.subheadline).foregroundStyle(.primary)
            }
          }
        }
        if compact, playback.duration > 0 {
          Text(clock(playback.playing || playback.position > 0 ? max(0, playback.duration - playback.position) : playback.duration))
            .font(.caption.monospacedDigit()).foregroundStyle(.secondary).fixedSize()
            .accessibilityLabel("Time remaining")
        }
      }
      if let error = playback.error { Text(error).font(.caption).foregroundStyle(.secondary) }
    }.padding(.horizontal, compact ? 4 : 0)
      .frame(minHeight: compact ? 44 : 58)
      .background(compact ? liveVoiceTint.opacity(0.055) : Color.clear, in: RoundedRectangle(cornerRadius: 14))
      .accessibilityElement(children: .contain)
      .task(id: key) { await playback.prepare(localURL: localURL, durationHint: durationHint) }
      .onChange(of: key) { _, _ in playback.release() }
      .onChange(of: playback.position) { _, _ in playback.checkFailure() }
      .onReceive(NotificationCenter.default.publisher(for: .tormiePauseChatAudio)) { playback.pauseOther($0) }
      .onReceive(NotificationCenter.default.publisher(for: AVAudioSession.interruptionNotification)) { _ in playback.stop() }
      .onReceive(NotificationCenter.default.publisher(for: AVAudioSession.routeChangeNotification)) { notice in
        if (notice.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt) == AVAudioSession.RouteChangeReason.oldDeviceUnavailable.rawValue { playback.stop() }
      }
      .onChange(of: phase) { _, next in if next != .active { playback.stop() } }
      .onDisappear { playback.release() }
  }
  private func clock(_ seconds: Double) -> String {
    let safe = seconds.isFinite ? min(86_400, max(0, seconds)) : 0
    let value = Int(safe); return String(format: "%d:%02d", value / 60, value % 60)
  }
}

struct LocalVoicePlayer: View {
  let store: WorkspaceStore
  let media: ChatMediaDraft
  @State private var file: URL?
  var body: some View {
    Group {
      if store.state?.identity == media.owner { ChatAudioPlayer(localURL: file, durationHint: media.durationSeconds) }
    }.task(id: media.id) {
      file = try? await store.chatMediaURL(media)
    }
  }
}

struct ChatAttachmentReference: View {
  let store: WorkspaceStore
  let source: SourceReference
  var onOpen: () -> Void
  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      if !source.quote.isEmpty {
        Text(source.quote).font(.body).lineSpacing(3).textSelection(.enabled)
          .frame(maxWidth: .infinity, alignment: .leading)
      }
      ForEach(store.referenceAssets(for: source)) { asset in
        if asset.mimeType?.hasPrefix("image/") == true {
          LiveImagePreview(client: store.client, identity: store.state?.identity,
            asset: source.viewingAsset ?? asset, height: 360, adaptive: true, opensViewer: true, alignment: .trailing)
        } else if asset.mimeType?.hasPrefix("audio/") == true {
          ChatAudioPlayer(client: store.client, asset: asset, owner: store.state?.identity, compact: true)
        } else {
          Button(action: onOpen) { Label(asset.filename ?? "Original file", systemImage: "doc").font(.subheadline).frame(minHeight: 44) }
        }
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
            if media.transcript != nil { Text("Text included").font(.caption2).foregroundStyle(.secondary).lineLimit(1) }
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
              Text(transcript.text).font(.body).lineSpacing(4).textSelection(.enabled)
            } else if media.kind == "audio", media.source == nil, store.canTranscribeVoice {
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
  @State private var recordingViewport: CGFloat = 560
  @State private var busy = false
  @State private var recordingTask: Task<Void, Never>?
  @State private var attemptedAutomaticStart = false
  @State private var work: Task<Void, Never>?
  @State private var attachedID: UUID?
  @Environment(\.dismiss) private var dismiss
  var body: some View {
    NavigationStack {
      ScrollView {
        VStack(alignment: .leading, spacing: 20) {
          if capture.recording || capture.starting {
            VoiceRecordingModule(capture: capture, store: store, cancelArmed: false, holding: false,
              locked: true, maximumHeight: max(140, recordingViewport - 40),
              finish: { work = Task { await finishAndSend() } },
              cancel: { recordingTask?.cancel(); capture.cancel(); dismiss() })
          } else {
            Label("A voice message", systemImage: "mic").font(.title2).padding(.top, 12)
            Button {
              attachedID = nil; recordingTask?.cancel(); recordingTask = Task { await capture.start() }
            } label: {
              Label("Start recording", systemImage: "mic.fill").frame(maxWidth: .infinity, minHeight: 52)
            }.buttonStyle(.borderedProminent).disabled(busy)
            LiveCaptionPreview(capture: capture)
            VoiceTranscriptionChoice(store: store)
          }
          if !capture.recording, let url = capture.savedURL {
            ChatAudioPlayer(localURL: url).id(url)
            Button("Attach original recording") { work = Task { await attach(transcribe: false) } }
              .buttonStyle(.borderedProminent).frame(minHeight: 44).disabled(busy)
            if store.canTranscribeVoice {
              Button(busy ? "Transcribing…" : "Transcribe and attach") { work = Task { await attach(transcribe: true) } }
                .frame(minHeight: 44).disabled(busy)
            }
          }
          if let error = capture.error ?? store.composerError {
            Text(error).font(.footnote).foregroundStyle(.red)
          }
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
      }.onGeometryChange(for: CGFloat.self, of: { $0.size.height }) { recordingViewport = $0 }
        .navigationTitle("Voice message").navigationBarTitleDisplayMode(.inline)
        .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Close") { recordingTask?.cancel(); work?.cancel(); capture.stop(); dismiss() } } }
    }.task(id: store.state?.identity.storageKey) {
      capture.bind(identity: store.state?.identity, client: store.client, liveCaptionsAvailable: store.config?.voice?.liveCaptions == true)
      guard !attemptedAutomaticStart else { return }
      attemptedAutomaticStart = true
      NotificationCenter.default.post(name: .tormiePauseChatAudio, object: nil)
      await capture.start()
    }
      .onChange(of: store.config?.voice?.liveCaptions) { _, _ in
        capture.bind(identity: store.state?.identity, client: store.client, liveCaptionsAvailable: store.config?.voice?.liveCaptions == true)
      }
      .onDisappear { recordingTask?.cancel(); capture.stop() }
  }
  private func finishAndSend() async {
    guard !busy else { return }
    busy = true
    defer { busy = false }
    let id = capture.selectedID
    await capture.finish()
    guard !Task.isCancelled, capture.selectedID == id, let url = capture.savedURL, let draft = capture.selected, draft.identity == store.state?.identity else { return }
    guard await store.stageChatMedia(url, mime: "audio/mp4", createdAt: draft.createdAt, timezone: draft.timezone,
      recordingID: draft.id, transcribe: store.canTranscribeVoice && store.transcribeNewVoice, duration: capture.duration) else { return }
    await store.sendMessage(deliveryInBackground: true)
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
