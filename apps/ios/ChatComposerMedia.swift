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
  var noteWidthLimit: CGFloat?
  @Environment(\.beforeOriginalPresentation) private var beforeOriginalPresentation
  @Environment(\.verticalSizeClass) private var verticalSize
  @Environment(\.interfaceLanguage) private var language
  @State private var availableWidth: CGFloat = 280
  @State private var photoPresentation: PhotoPresentation?
  @State private var image: UIImage?
  private var noteSize: MediaDisplaySize? {
    guard let noteWidthLimit else { return nil }
    return MediaDisplaySize.fit(pixelWidth: Double(image?.size.width ?? 1), pixelHeight: Double(image?.size.height ?? 1),
      availableWidth: noteWidthLimit, maximumHeight: height)
  }
  private var fittedHeight: CGFloat {
    guard opensViewer, let image else { return height }
    return MediaDisplaySize.fit(pixelWidth: image.size.width, pixelHeight: image.size.height,
      availableWidth: availableWidth, maximumHeight: verticalSize == .compact ? min(height, 220) : height).height
  }
  var body: some View {
    ZStack {
      if noteWidthLimit == nil || image == nil { Color(.tertiarySystemFill) }
      if let image {
        if thumbnail { Image(uiImage: image).resizable().scaledToFill() }
        else { Image(uiImage: image).resizable().scaledToFit() }
      }
      else { Image(systemName: "photo").foregroundStyle(.secondary) }
    }.frame(width: noteSize.map { CGFloat($0.width) }, height: noteSize.map { CGFloat($0.height) } ?? fittedHeight)
      .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
      .frame(minWidth: noteWidthLimit == nil ? nil : 44, minHeight: noteWidthLimit == nil ? nil : 44)
      .contentShape(Rectangle())
      .onGeometryChange(for: CGFloat.self, of: { $0.size.width }) { availableWidth = max(1, $0) }
      .gesture(TapGesture().onEnded {
        if opensViewer, let image { beforeOriginalPresentation(); photoPresentation = PhotoPresentation(image: image) }
      }, including: opensViewer ? .all : .none)
      .fullScreenCover(item: $photoPresentation) { PhotoViewer(image: $0.image) }
      .accessibilityLabel(language.text(.iosAttPhotoLabel).replacingOccurrences(of: "{name}", with: media.filename))
      .modifier(PhotoAccessibility(enabled: opensViewer, open: {
        if let image { beforeOriginalPresentation(); photoPresentation = PhotoPresentation(image: image) }
      }))
      .task(id: media.id) {
        guard let file = try? await store.chatMediaURL(media) else { return }
        let decoded = await Task.detached(priority: .utility) { () -> UIImage? in
          guard let data = try? Data(contentsOf: file),
            let thumbnail = try? MediaPreviewDecoder.thumbnail(from: data) else { return nil }
          return UIImage(data: thumbnail.data)?.preparingForDisplay()
        }.value
        guard !Task.isCancelled, store.identity == media.owner else { return }
        image = decoded
      }
  }
}

@MainActor @Observable private final class VoicePlayback {
  // The speed belongs to one player. It never changes the original file,
  // the media timeline or another card's playback.
  static let rates: [Float] = [0.75, 1, 1.25, 1.5, 2]
  private(set) var speed: Float = 1
  var intendsPlayback: Bool { playing || (seeking && resumeAfterSeek) }
  var player: AVPlayer?
  var loading = false
  var playing = false
  var advancing = false
  var position = 0.0
  var duration = 0.0
  var error: String?
  var language: InterfaceLanguage = .english
  var seeking = false
  private var resumeAfterSeek = false
  private var needsRewind = false
  private static let focus = VoicePlaybackFocus()
  private let playbackID = UUID()
  private func claimOutput() {
    Self.focus.claim(playbackID) { [weak self] in self?.stop() }
    NotificationCenter.default.post(name: .tormiePauseChatAudio, object: playbackID)
  }
  private var requestID = UUID()
  private var seekID = UUID()
  private var task: Task<Void, Never>?
  private var downloadedFile: URL?
  private var stream: AuthenticatedVoiceStream?
  private var timeObserver: Any?
  private var stateObserver: NSKeyValueObservation?
  private var itemObserver: NSKeyValueObservation?
  private var endObserver: NSObjectProtocol?
  func chooseSpeed(_ value: Float) {
    guard Self.rates.contains(value), speed != value else { return }
    speed = value
    guard let player else { return }
    player.defaultRate = value
    // Choosing a speed must never restart a paused or interrupted player.
    if playing, !seeking, !CaptureMicrophoneGate.isHeld, player.rate > 0 {
      player.rate = value
    }
  }
  private func canStartPlayback() -> Bool {
    guard CaptureMicrophoneGate.isHeld else { return true }
    stop()
    error = language.text(.iosAudioRecordingActive)
    return false
  }
  func stop() {
    Self.focus.release(playbackID)
    requestID = UUID(); seekID = UUID(); task?.cancel(); task = nil
    player?.pause(); playing = false; advancing = false; loading = false; resumeAfterSeek = false; seeking = false
  }
  func release() {
    stop()
    stream?.cancel(); stream = nil
    if let timeObserver { player?.removeTimeObserver(timeObserver) }; timeObserver = nil
    stateObserver = nil; itemObserver = nil
    if let endObserver { NotificationCenter.default.removeObserver(endObserver) }; endObserver = nil
    player?.replaceCurrentItem(with: nil); player = nil; needsRewind = false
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
  func toggle(localURL: URL?, client: ServiceClient?, asset: ServiceAsset?, owner: WorkspaceIdentity?, streaming: Bool = false) {
    if loading || intendsPlayback { stop(); return }
    guard canStartPlayback() else { return }
    claimOutput()
    if let player {
      if needsRewind || (duration > 0 && position >= duration) {
        beginSeek(); resumeAfterSeek = true; seek(to: 0)
      } else { play(player) }
      return
    }
    guard !loading else { return }
    let request = UUID(); requestID = request
    loading = true; error = nil
    task = Task {
      var temporary: URL?
      do {
        let next: AVPlayer
        if let localURL { next = AVPlayer(url: localURL) }
        else {
          guard let client, let asset, let owner,
            (try? WorkspaceIdentity(baseURL: client.baseURL, userID: owner.userID).origin) == owner.origin else { throw WorkspaceError.notAuthenticated }
          if streaming {
            _ = try client.audioPlaybackRequest(asset: asset, owner: owner)
            let loader = AuthenticatedVoiceStream(client: client, source: asset, owner: owner)
            stream = loader; next = AVPlayer(playerItem: loader.playerItem())
          } else {
            let file = try await client.audioPlaybackFile(asset: asset, owner: owner); temporary = file
            next = AVPlayer(url: file)
          }
        }
        try Task.checkCancellation()
        guard requestID == request else { throw CancellationError() }
        if position > 0 {
          // A later tap during the initial remote seek supersedes its target,
          // including a jump back to zero. Never start at the previous sentence.
          while true {
            let target = position
            let completed = await next.seek(to: CMTime(seconds: target, preferredTimescale: 600),
              toleranceBefore: .zero, toleranceAfter: .zero)
            try Task.checkCancellation()
            guard requestID == request else { throw CancellationError() }
            if position != target { continue }
            guard completed else { throw WorkspaceError.invalidResponse }
            break
          }
        }
        downloadedFile = temporary; player = next
        timeObserver = next.addPeriodicTimeObserver(forInterval: CMTime(seconds: 0.25, preferredTimescale: 600), queue: .main) { [weak self, weak next] _ in
          Task { @MainActor in
            guard let self, let next, self.player === next else { return }
            let current = next.currentTime().seconds
            if current.isFinite, !self.seeking, !self.needsRewind { self.position = max(0, current) }
            let seconds = next.currentItem?.duration.seconds ?? 0
            if seconds.isFinite, seconds > 0 { self.duration = seconds }
          }
        }
        stateObserver = next.observe(\.timeControlStatus, options: [.initial, .new]) { [weak self, weak next] _, _ in
          Task { @MainActor in
            guard let self, let next, self.player === next else { return }
            self.playing = next.timeControlStatus != .paused
            self.advancing = next.timeControlStatus == .playing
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
            guard let self, let next, self.player === next, !self.seeking,
              let duration = next.currentItem?.duration.seconds, duration.isFinite,
              next.currentTime().seconds >= duration - 0.05 else { return }
            self.playing = false; self.advancing = false
            self.needsRewind = true; self.position = 0
            self.beginSeek(); self.seek(to: 0)
          }
        }
        loading = false; play(next)
      } catch {
        if let temporary { try? FileManager.default.removeItem(at: temporary) }
        guard requestID == request else { return }
        loading = false; stream?.cancel(); stream = nil
        if !Task.isCancelled { self.error = language.text(.iosAttAudioLoadFailed) }
      }
    }
  }
  func beginSeek() {
    let resume = playing || (seeking && resumeAfterSeek)
    seekID = UUID(); seeking = true; resumeAfterSeek = resume; advancing = false; player?.pause()
  }
  func seekAndPlay(to seconds: Double, localURL: URL?, client: ServiceClient?, asset: ServiceAsset?, owner: WorkspaceIdentity?, streaming: Bool) {
    guard duration > 0, seconds.isFinite, canStartPlayback() else { return }
    position = min(duration, max(0, seconds))
    if player != nil { claimOutput(); beginSeek(); resumeAfterSeek = true; seek(to: position) }
    else if !loading { toggle(localURL: localURL, client: client, asset: asset, owner: owner, streaming: streaming) }
  }
  func seek(to seconds: Double) {
    guard (seconds == 0 || duration > 0), seconds.isFinite else { seeking = false; return }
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
        guard completed else { return }
        self.needsRewind = false
        if resume { self.play(player) }
      }
    }
  }
  func checkFailure() {
    if player?.currentItem?.status == .failed || player?.error != nil {
      release(); error = language.text(.iosAttAudioPlayFailed)
    }
  }
  func isOtherPlayer(_ notice: Notification) -> Bool {
    guard let id = notice.object as? UUID else { return true }
    return id != playbackID && Self.focus.owns(id)
  }
  private func play(_ player: AVPlayer) {
    guard Self.focus.owns(playbackID), canStartPlayback() else { return }
    do {
      try AVAudioSession.sharedInstance().setCategory(.playback, mode: .spokenAudio)
      try AVAudioSession.sharedInstance().setActive(true)
      player.defaultRate = speed
      player.play(); playing = true; advancing = player.timeControlStatus == .playing; error = nil
    } catch { self.error = language.text(.iosAttAudioOutputUnavailable); playing = false; advancing = false }
  }
}

/// Sentence navigation belongs to the same player as the waveform.
/// Keep the original selectable text intact and expand timings on request.
private struct RecordingPassagePicker: View {
  let passages: [RecordingPassage]
  let interactionGeneration: Int
  let position: Double
  let clock: (Double) -> String
  let choose: (Double) -> Void
  @Environment(\.interfaceLanguage) private var language
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @Environment(\.dynamicTypeSize) private var typeSize
  @State private var expanded = false
  @State private var visible = 12

  private var passageLayout: AnyLayout {
    if typeSize.isAccessibilitySize {
      return AnyLayout(VStackLayout(alignment: .leading, spacing: 3))
    }
    return AnyLayout(HStackLayout(alignment: .firstTextBaseline, spacing: 12))
  }

  private func passageLabel(_ passage: RecordingPassage, stamp: String, active: Bool) -> some View {
    passageLayout {
      Text(stamp).font(.footnote.weight(.medium).monospacedDigit())
        .foregroundStyle(liveVoiceTint).fixedSize()
      Text(verbatim: passage.text).font(.body).multilineTextAlignment(.leading)
        .foregroundStyle(liveInk).fixedSize(horizontal: false, vertical: true)
        .frame(maxWidth: .infinity, alignment: .leading)
    }
    .padding(.horizontal, 10).padding(.vertical, 8)
    .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
    .background(liveVoiceTint.opacity(active ? 0.10 : 0), in: RoundedRectangle(cornerRadius: 12))
    .overlay(alignment: .leading) {
      if active { Capsule().fill(liveVoiceTint).frame(width: 2).padding(.vertical, 10) }
    }
    .contentShape(Rectangle())
  }

  private func passageButton(_ passage: RecordingPassage) -> some View {
    let active = position >= passage.start && position < passage.end
    let stamp = clock(passage.start)
    let action = language.text(.iosVoicePlaySentence).replacingOccurrences(of: "{time}", with: stamp)
    return Button { choose(passage.start) } label: {
      passageLabel(passage, stamp: stamp, active: active)
    }
    .buttonStyle(.plain)
    .accessibilityLabel(action + ", " + passage.text)
    .accessibilityAddTraits(active ? .isSelected : [])
    .accessibilityIdentifier("recording-passage-" + String(passage.id))
    // Expire an in-flight press, retaining expansion and paging.
    .id(String(passage.id) + "-" + String(interactionGeneration))
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      Button {
        expanded.toggle()
        if !expanded { visible = 12 }
      } label: {
        HStack(spacing: 8) {
          Image(systemName: "text.alignleft")
          Text(language.text(.iosVoiceFindSentence)).multilineTextAlignment(.leading)
          Spacer(minLength: 4)
          Image(systemName: "chevron.right").font(.caption.weight(.semibold))
            .rotationEffect(.degrees(expanded ? 90 : 0))
            .animation(reduceMotion ? nil : .easeInOut(duration: 0.16), value: expanded)
        }.font(.subheadline.weight(.medium)).frame(minHeight: 44).contentShape(Rectangle())
      }.buttonStyle(.plain).foregroundStyle(liveVoiceTint)
        .accessibilityValue(language.text(expanded ? .iosExpanded : .iosCollapsed))
        .accessibilityIdentifier("recording-passages")
      if expanded {
        ForEach(passages.prefix(visible)) { passage in
          passageButton(passage)
        }
        if visible < passages.count {
          Button { visible += 12 } label: {
            Text(language.text(.iosVoiceMoreSentences)).font(.subheadline)
              .frame(maxWidth: .infinity, minHeight: 44).contentShape(Rectangle())
          }.buttonStyle(.plain).foregroundStyle(liveVoiceTint)
        }
      }
    }
  }
}

struct ChatAudioPlayer: View {
  enum Style { case standard, compact, note }
  var localURL: URL? = nil
  var client: ServiceClient? = nil
  var asset: ServiceAsset? = nil
  var owner: WorkspaceIdentity? = nil
  var title = "Recording"
  var durationHint: Double? = nil
  var style: Style = .standard
  var showLocalWaveform = false
  var onLocalDuration: ((Double) -> Void)? = nil
  var passages: [RecordingPassage] = []
  var passageVersion: Int = 0
  @Environment(\.interfaceLanguage) private var language
  private var compact: Bool { style != .standard }
  private var note: Bool { style == .note }
  private var spokenTitle: String {
    if title.isEmpty || title == "Recording" { return language.text(.iosSavedRecording) }
    if title == "Original recording" { return language.text(.iosOriginalRecording) }
    return title
  }
  @State private var playback = VoicePlayback()
  @State private var seekGeneration = 0
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @State private var seekPosition = 0.0
  @State private var previewing = false
  @State private var showElapsed = false
  @State private var waveform: VoiceWaveform?
  @State private var waveformUnavailable = false
  @State private var detailedWaveform: VoiceWaveform?
  @State private var detail: VoiceDetailWindow?
  @Environment(\.voiceWaveformsEnabled) private var waveformsEnabled
  @Environment(\.scenePhase) private var phase
  @Environment(\.dynamicTypeSize) private var typeSize
  private var key: String { (owner?.storageKey ?? "local") + "|" + (asset?.id ?? localURL?.path ?? "") }
  var body: some View {
    content
      .task(id: key) {
        await playback.prepare(localURL: localURL, durationHint: durationHint)
        if !Task.isCancelled, localURL != nil, playback.duration > 0 { onLocalDuration?(playback.duration) }
      }
      .task(id: key + String(waveformsEnabled) + String(phase == .active)) {
        if phase == .active { await loadWaveform() }
      }
      .onAppear { playback.language = language }
      .onChange(of: language) { _, next in playback.language = next }
      .onChange(of: key) { _, _ in
        showElapsed = false
        showDetail(nil); playback.release(); playback.chooseSpeed(1)
      }
      .onChange(of: playback.position) { _, _ in playback.checkFailure() }
      .onReceive(NotificationCenter.default.publisher(for: .tormiePauseChatAudio)) {
        if playback.isOtherPlayer($0) { interrupt() }
      }
      .onReceive(NotificationCenter.default.publisher(for: AVAudioSession.interruptionNotification)) { _ in interrupt() }
      .onReceive(NotificationCenter.default.publisher(for: AVAudioSession.routeChangeNotification)) { notice in
        if (notice.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt) == AVAudioSession.RouteChangeReason.oldDeviceUnavailable.rawValue { interrupt() }
      }
      .onChange(of: phase) { _, next in if next != .active { interrupt() } }
      .onDisappear { showDetail(nil); playback.release() }
  }
  private var playControl: some View {
    Button { [seekGeneration] in
      guard phase == .active, seekGeneration == self.seekGeneration else { return }
      playback.toggle(localURL: localURL, client: client, asset: asset, owner: owner, streaming: waveformsEnabled)
    } label: {
      Group {
        if playback.loading { Image(systemName: "xmark") }
        else { Image(systemName: playback.intendsPlayback ? "pause.fill" : "play.fill") }
      }.font(note ? .footnote.weight(.medium) : .body.weight(playback.loading ? .medium : .semibold))
        .frame(width: 44, height: 44).contentShape(Rectangle()).foregroundStyle(liveVoiceTint)
        .background(liveVoiceTint.opacity(compact ? 0 : 0.09), in: Circle())
    }.buttonStyle(.plain).disabled(localURL == nil && asset == nil)
      .accessibilityLabel(playback.loading ? language.text(.iosAudioCancelLoading)
        : language.text(playback.intendsPlayback ? .iosAudioPause : .iosAudioPlay)
          .replacingOccurrences(of: "{title}", with: spokenTitle.lowercased()))
      .accessibilityValue(note && localURL != nil ? language.text(.iosAudioOnDevice) : "")
      .accessibilityIdentifier("voice-play")
      .id(key + "@play-" + String(seekGeneration))
  }
  private var timeline: some View {
    VStack(alignment: .leading, spacing: 2) {
      if playback.duration > 0 {
        VoiceWaveformSeek(waveform: detail == nil ? waveform : detailedWaveform,
          duration: playback.duration, position: playback.position,
          start: detail?.start ?? 0, end: detail?.end ?? playback.duration,
          compact: note, advancing: playback.advancing && phase == .active,
          playbackTime: playbackClock, seekLabel: language.text(.iosWaveformPosition),
          positionFormat: language.text(.iosWaveformSeconds), onPreview: preview,
          onCommit: { [seekGeneration] seconds in
            guard phase == .active, seekGeneration == self.seekGeneration else { return }
            seekAndPlay(seconds)
          },
          onDetail: waveformsEnabled && asset != nil && phase == .active ? showDetail : nil)
          .id(key + "@" + String(seekGeneration))
          // A flexible UIKit view can absorb several lines of empty height
          // from a large-text row. Keep seeking broad and the next action near.
          .frame(minHeight: 44, maxHeight: typeSize.isAccessibilitySize ? 58 : nil)
          .task(id: detail) {
            guard let detail, let client, let asset, let owner,
              (try? WorkspaceIdentity(baseURL: client.baseURL, userID: owner.userID)) == owner else { return }
            let result = try? await client.waveform(asset: asset, start: detail.start, end: detail.end)
            guard !Task.isCancelled, self.detail == detail else { return }
            detailedWaveform = result
          }
        if !compact { HStack {
          Text(clock(previewing ? seekPosition : playback.position)); Spacer(minLength: 8)
          Text(clock(max(1, playback.duration.rounded())))
            .accessibilityIdentifier("voice-duration")
        }.font(.caption.monospacedDigit()).lineLimit(1).minimumScaleFactor(0.75).foregroundStyle(liveReadingAnnotation) }
      } else if note {
        // Reserve the seek lane without suggesting that unknown audio is seekable.
        Capsule()
          .fill(Color(uiColor: .secondaryLabel).opacity(0.45))
          .frame(maxWidth: .infinity).frame(height: 1.5)
          .allowsHitTesting(false).accessibilityHidden(true)
      } else {
        HStack(spacing: 8) {
          if playback.loading { ProgressView().controlSize(.small) }
          Text(playback.loading ? language.text(.iosAudioLoading) : spokenTitle).font(note ? .caption : .subheadline).foregroundStyle(.primary)
        }
      }
    }
  }
  private var content: some View {
    VStack(alignment: .leading, spacing: 6) {
      Group {
        if typeSize.isAccessibilitySize {
          // Reserve the full row for seeking before the clocks can collide.
          VStack(spacing: 4) {
            HStack {
              playControl
              Spacer(minLength: 8)
              if note || playback.duration > 0 { speedControl }
            }
            timeline
          }
        } else {
          HStack(spacing: note ? 4 : (compact ? 8 : 12)) {
            playControl
            timeline
            if note || playback.duration > 0 { speedControl }
          }
        }
      }
      .frame(maxWidth: note ? .infinity : nil, alignment: .leading)
      .background {
        if note {
          // Only the fill shrinks. Playback and seeking retain separate 44 pt targets.
          RoundedRectangle(cornerRadius: 10, style: .continuous)
            .fill(liveVoiceTint.opacity(0.055))
            .padding(.vertical, typeSize.isAccessibilitySize ? 0 : 7)
        }
      }
      if let last = passages.last, last.end <= playback.duration,
        localURL != nil || asset != nil {
        RecordingPassagePicker(passages: passages, interactionGeneration: seekGeneration,
          position: playback.position, clock: clock) { [seekGeneration] seconds in
          guard phase == .active, seekGeneration == self.seekGeneration else { return }
          seekAndPlay(seconds)
        }.id(key + "@sentences-" + String(passageVersion))
      }
      if waveformUnavailable {
        Text(language.text(playback.duration > 0 ? .iosAudioWaveformUnavailable : .iosAudioWaveformUnavailableShort))
          .font(.caption).foregroundStyle(.secondary)
      }
      if let error = playback.error { Text(error).font(.caption).foregroundStyle(.secondary) }
    }
    .padding(.horizontal, style == .compact ? 4 : 0)
    .frame(minHeight: compact ? 44 : 58)
    .background(style == .compact ? liveVoiceTint.opacity(0.055) : Color.clear, in: RoundedRectangle(cornerRadius: 14))
    .accessibilityElement(children: .contain)
  }
  private func rateLabel(_ value: Float) -> String {
    value.formatted(.number.precision(.fractionLength(0...2))
      .locale(Locale(identifier: language.rawValue))) + "×"
  }
  private var speedControl: some View {
    let value = rateLabel(playback.speed)
    let remaining = max(0, playback.duration - playback.position).rounded(.up)
    let position = showElapsed ? clock(playback.position) : clock(remaining)
    let stamp = playback.duration > 0 ? (previewing ? clock(seekPosition) : position) : "--:--"
    let timing = language.text(previewing ? .iosAudioTimePreview : (showElapsed ? .iosElapsedTime : .iosAudioTimeRemaining))
    return Menu {
      Picker(language.text(.chatVoiceSpeed), selection: Binding(
        get: { playback.speed }, set: { playback.chooseSpeed($0) }
      )) {
        ForEach(VoicePlayback.rates, id: \.self) { option in Text(rateLabel(option)).tag(option) }
      }
      if compact && playback.duration > 0 {
        Divider()
        Button {
          showElapsed.toggle()
        } label: {
          Label(language.text(showElapsed ? .iosAudioTimeRemaining : .iosElapsedTime), systemImage: "clock")
        }.accessibilityIdentifier("voice-toggle-clock")
      }
    } label: {
      VStack(spacing: 1) {
        // Reserve the widest option before selection. A rate change must
        // never resize the waveform or move a finger's intended time.
        ZStack {
          Text(rateLabel(1.25)).hidden().accessibilityHidden(true)
          Text(value)
            .contentTransition(reduceMotion ? .identity : .numericText(value: Double(playback.speed)))
            .animation(reduceMotion ? nil : .easeOut(duration: 0.15), value: playback.speed)
        }.font(.caption.weight(.semibold).monospacedDigit()).foregroundStyle(liveVoiceTint)
        if compact {
          ZStack {
            // Keep the scrub target fixed when switching clocks or previewing a seek.
            Text("−" + clock(max(playback.duration.rounded(.up), 600))).hidden().accessibilityHidden(true)
            Text(!previewing && !showElapsed && playback.duration > 0 && remaining > 0 ? "−" + stamp : stamp)
          }.font(.caption2.monospacedDigit()).foregroundStyle(.secondary)
        }
      }.fixedSize().frame(minWidth: 44, minHeight: 44).contentShape(Rectangle())
    }
    .menuIndicator(.hidden).buttonStyle(.plain)
    .accessibilityLabel(language.text(.chatVoiceSpeed))
    .accessibilityValue(compact && playback.duration > 0 ? value + ", " + timing + " " + stamp : value)
    .accessibilityIdentifier("voice-speed")
    .padding(.trailing, note ? 4 : 0)
  }
  private func interrupt() {
    // An outstanding press on Pause or a stationary waveform touch may not
    // have delivered any preview yet. Both must end before new output is allowed.
    seekGeneration &+= 1
    showDetail(nil)
    playback.stop()
  }
  private func showDetail(_ window: VoiceDetailWindow?) {
    detail = window
    detailedWaveform = nil
    if window == nil { preview(nil) }
  }
  private func seekAndPlay(_ seconds: Double) {
    playback.seekAndPlay(to: seconds, localURL: localURL, client: client, asset: asset, owner: owner, streaming: waveformsEnabled)
  }
  private var playbackClock: () -> Double? {
    let player = playback.player
    return { [weak player] in
      guard let player, player.timeControlStatus == .playing else { return nil }
      let seconds = player.currentTime().seconds
      return seconds.isFinite ? seconds : nil
    }
  }
  private func preview(_ value: Double?) {
    previewing = value != nil; seekPosition = value ?? playback.position
  }
  private func loadWaveform() async {
    waveform = nil; waveformUnavailable = false; showDetail(nil)
    if showLocalWaveform, let localURL {
      let preview = Task.detached(priority: .userInitiated) { try VoiceWaveform.readLocalPreview(localURL) }
      do {
        let next = try await withTaskCancellationHandler { try await preview.value } onCancel: { preview.cancel() }
        if !Task.isCancelled { waveform = next }
      } catch is CancellationError {}
      catch { if !Task.isCancelled { waveformUnavailable = true } }
      return
    }
    guard waveformsEnabled, let client, let asset, let owner,
      (try? WorkspaceIdentity(baseURL: client.baseURL, userID: owner.userID)) == owner else { return }
    let cacheKey = key + "|" + (asset.sha256 ?? "")
    if let cached = await VoiceWaveformCache.shared.value(key: cacheKey) {
      waveform = cached
      if let duration = cached.durationSeconds, duration > 0 { playback.duration = duration }
      return
    }
    do {
      for attempt in 0..<8 {
        try Task.checkCancellation()
        let next = try await client.waveform(asset: asset)
        try Task.checkCancellation()
        if let duration = next.durationSeconds, duration > 0 { playback.duration = duration }
        waveform = next
        if next.status == "complete" { await VoiceWaveformCache.shared.put(next, key: cacheKey); return }
        if next.status == "failed" { waveformUnavailable = true; return }
        try await Task.sleep(for: .milliseconds(attempt < 2 ? 500 : 1500))
      }
      waveformUnavailable = true
    } catch { if !Task.isCancelled { waveformUnavailable = true } }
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
      if store.identity == media.owner {
        ChatAudioPlayer(localURL: file, durationHint: media.durationSeconds, showLocalWaveform: true)
      }
    }.task(id: media.id) {
      file = nil
      let resolved = try? await store.chatMediaURL(media)
      guard !Task.isCancelled, store.identity == media.owner else { return }
      file = resolved
    }
  }
}

struct ChatAttachmentReference: View {
  let store: WorkspaceStore
  let source: SourceReference
  var onOpen: () -> Void
  @Environment(\.interfaceLanguage) private var language
  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      if !source.quote.isEmpty {
        Text(source.quote).font(.body).lineSpacing(3).textSelection(.enabled)
          .frame(maxWidth: .infinity, alignment: .leading)
      }
      ForEach(store.referenceAssets(for: source)) { asset in
        if asset.mimeType?.hasPrefix("image/") == true {
          LiveImagePreview(client: store.client, identity: store.identity,
            asset: source.viewingAsset ?? asset, height: 360, adaptive: true, opensViewer: true, alignment: .trailing)
        } else if asset.mimeType?.hasPrefix("audio/") == true {
          ChatAudioPlayer(client: store.client, asset: asset, owner: store.identity, style: .compact)
        } else {
          Button(action: onOpen) { Label(asset.filename ?? language.text(.iosAttachOriginalOther), systemImage: "doc").font(.subheadline).frame(minHeight: 44) }
        }
      }
    }.contextMenu { Button(language.text(.notesOpenOriginal), systemImage: "doc") { onOpen() } }
      .accessibilityAction(named: Text(language.text(.notesOpenOriginal)), onOpen)
  }
}

struct ChatDraftMediaTray: View {
  @Bindable var store: WorkspaceStore
  @State private var preview: ChatMediaDraft?
  @Environment(\.beforeOriginalPresentation) private var beforeOriginalPresentation
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @Environment(\.interfaceLanguage) private var language

  var body: some View {
    ScrollView(.horizontal) {
      HStack(spacing: 12) {
        ForEach(store.chatMedia) { media in
          ZStack(alignment: .topTrailing) {
            Button { beforeOriginalPresentation(); preview = media } label: {
              if media.supportsPhotoUnderstanding {
                ChatLocalImage(store: store, media: media, height: 64, thumbnail: true)
                  .frame(width: 64, height: 64)
                  .clipShape(RoundedRectangle(cornerRadius: 13, style: .continuous))
                  .overlay(alignment: .bottomLeading) {
                    if store.analyzeChatImages {
                      Text("AI").font(.caption2.bold()).padding(4)
                        .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 6)).padding(4)
                    }
                  }
              } else {
                fileLabel(media)
              }
            }
            .buttonStyle(.plain)
            .accessibilityLabel(language.text(.iosAttPreviewName).replacingOccurrences(of: "{name}", with: media.filename))
            .accessibilityValue(media.supportsPhotoUnderstanding && store.analyzeChatImages
              ? language.text(.iosAttIncludedForAI) : media.transcript == nil ? "" : language.text(.iosAttTextIncluded))

            Button { store.removeChatMedia(media.id) } label: {
              Image(systemName: "xmark").font(.system(size: 10, weight: .bold))
                .foregroundStyle(.white).frame(width: 21, height: 21)
                .background(.black.opacity(0.72), in: Circle())
                .overlay(Circle().stroke(.white.opacity(0.85), lineWidth: 1.5))
                .frame(width: 44, height: 44).contentShape(Circle())
            }.buttonStyle(.plain).offset(x: 17, y: -17)
              .disabled(store.preparingChatMedia || store.savingMessage)
              .accessibilityLabel(language.text(.captureRemoveName).replacingOccurrences(of: "{name}", with: media.filename))
          }.transition(.scale(scale: 0.94).combined(with: .opacity))
        }
      }.padding(.top, 8).padding(.trailing, 9).padding(.leading, 2)
        .animation(reduceMotion ? nil : .easeOut(duration: 0.16), value: store.chatMedia.map(\.id))
    }
    .scrollIndicators(.hidden)
    .sheet(item: $preview) { media in ChatDraftPreviewSheet(store: store, mediaID: media.id) }
  }

  private func fileLabel(_ media: ChatMediaDraft) -> some View {
    let symbol = media.kind == "audio" ? "waveform" : media.kind == "video" ? "video" : "doc.text"
    let size = ByteCountFormatter.string(fromByteCount: Int64(media.size), countStyle: .file)
    return HStack(spacing: 9) {
      Image(systemName: symbol).font(.system(size: 19)).foregroundStyle(liveGreen)
        .frame(width: 34, height: 40).background(liveGreen.opacity(0.09), in: RoundedRectangle(cornerRadius: 9))
      VStack(alignment: .leading, spacing: 3) {
        Text(media.recordingID != nil ? language.text(.iosAttachVoice) : media.filename)
          .font(.subheadline.weight(.medium)).truncationMode(.middle)
        Text(media.transcript != nil ? language.text(.iosAttTextIncluded) : size)
          .font(.caption).foregroundStyle(.secondary)
      }.lineLimit(1).frame(maxWidth: 148, alignment: .leading)
    }
    .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
    .padding(.leading, 10).padding(.trailing, 18).frame(height: 64)
    .background(liveSurface, in: RoundedRectangle(cornerRadius: 13))
    .overlay(RoundedRectangle(cornerRadius: 13).strokeBorder(.primary.opacity(0.08)))
  }
}
private struct ChatDraftPreviewSheet: View {
  @Bindable var store: WorkspaceStore
  let mediaID: UUID
  @State private var file: URL?
  @State private var work: Task<Void, Never>?
  @Environment(\.dismiss) private var dismiss
  @Environment(\.interfaceLanguage) private var language
  private var media: ChatMediaDraft? { store.chatMedia.first { $0.id == mediaID } }
  private var photoCount: Int { store.chatMedia.filter { $0.supportsPhotoUnderstanding }.count }
  var body: some View {
    NavigationStack {
      ScrollView {
        if let media {
          VStack(alignment: .leading, spacing: 20) {
            if media.supportsPhotoUnderstanding {
              ChatLocalImage(store: store, media: media, height: 440, opensViewer: true)
              if store.config?.capabilities.vision == true {
                Toggle(language.text(photoCount == 1 ? .iosAttIncludePhotoAI : .iosAttIncludeAllPhotosAI).replacingOccurrences(of: "{count}", with: String(photoCount)), isOn: $store.analyzeChatImages)
                  .tint(liveInk).accessibilityIdentifier("chat-photo-understanding")
                Text(language.text(.iosAttPhotoAIExplainer))
                  .font(.footnote).foregroundStyle(.secondary)
              }
            }
            else if media.kind == "audio" { ChatAudioPlayer(localURL: file) }
            else if let file { ShareLink(item: file) { Label(language.text(.iosAttOpenOriginalFile), systemImage: "doc") } }
            Text(media.filename).font(.footnote).foregroundStyle(.secondary)
            if let transcript = media.transcript {
              Text(transcript.text).font(.body).lineSpacing(4).textSelection(.enabled)
            } else if media.kind == "audio", media.source == nil, store.canTranscribeVoice {
              Button(language.text(store.preparingChatMedia ? .iosCardTranscribing : .iosAttTranscribeOriginal)) {
                work = Task { _ = await store.transcribeChatMedia(media.id) }
              }.frame(minHeight: 44).disabled(store.preparingChatMedia)
              Text(language.text(.iosAttOnlyRecordingTranscribed))
                .font(.footnote).foregroundStyle(.secondary)
            }
            if let error = store.composerError { Text(language.workspaceMessageText(error)).font(.footnote).foregroundStyle(.red) }
          }.padding(20)
        } else { Text(language.text(.iosAttOriginalGone)).padding() }
      }.navigationTitle(language.text(.chatAttachedOriginal)).navigationBarTitleDisplayMode(.inline)
        .toolbar { ToolbarItem(placement: .confirmationAction) { Button(language.text(.iosDone)) { work?.cancel(); dismiss() } } }
    }.task(id: mediaID) { if let media { file = try? await store.chatMediaURL(media) } }
      .onDisappear { work?.cancel() }
  }
}

struct LocalRecordingLabel: View {
  let draft: AudioDraft
  let source: AudioDraftSource
  let selected: Bool
  @Environment(\.interfaceLanguage) private var language
  private var title: InterfaceMessage {
    switch draft.source {
    case .notes: return .iosRecordingNotes
    case .discussion: return .iosRecordingDiscussion
    case .chat:
      if draft.source == source { return .iosRecordingHere }
      if case .chat = source { return .iosRecordingOther }
      return .iosRecordingChat
    case nil: return .iosRecordingEarlier
    }
  }
  var body: some View {
    HStack(alignment: .firstTextBaseline, spacing: 10) {
      VStack(alignment: .leading, spacing: 4) {
        Text(language.text(title)).font(.subheadline.weight(.medium))
        if draft.phase == "recording" || draft.interrupted == true || draft.pendingCapture != nil {
          Text(language.text(draft.pendingCapture != nil ? .desktopPendingSave : .iosInterruptedRecording))
            .font(.footnote).foregroundStyle(.secondary)
        }
        if let date = RecordTimestamp.date(draft.createdAt) {
          Text(date, format: .dateTime.year().month(.abbreviated).day().hour().minute().second())
            .font(.caption.monospacedDigit()).foregroundStyle(.secondary)
        }
      }.multilineTextAlignment(.leading).fixedSize(horizontal: false, vertical: true)
      Spacer(minLength: 0)
      if selected {
        Image(systemName: "checkmark").font(.footnote.weight(.semibold)).foregroundStyle(liveVoiceTint)
          .accessibilityHidden(true)
      }
    }.padding(.vertical, 5).frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
      .contentShape(Rectangle()).accessibilityElement(children: .combine)
      .accessibilityAddTraits(selected ? .isSelected : [])
  }
}

struct ChatVoiceSheet: View {
  @Bindable var store: WorkspaceStore
  @Bindable var voice: ChatVoiceController
  @State private var recordingViewport: CGFloat = 560
  @State private var attaching = false
  @State private var showRecordings = false
  @State private var work: Task<Void, Never>?
  @State private var attachedID: UUID?
  @Environment(\.dismiss) private var dismiss
  @Environment(\.interfaceLanguage) private var language
  private var capture: VoiceCapture { voice.capture }
  private var busy: Bool { attaching || voice.finishing }
  var body: some View {
    NavigationStack {
      ScrollView {
        VStack(alignment: .leading, spacing: 20) {
          if voice.active {
            VoiceRecordingModule(capture: capture, store: store, cancelArmed: voice.cancelArmed, holding: false,
              locked: true, maximumHeight: max(140, recordingViewport - 40),
              finish: { voice.finish(store) }, cancel: { voice.interrupt(explicitCancel: true) },
              allowDeferredTranscription: true, finishing: voice.finishing, destination: .chat)
          } else {
            Label(language.text(.iosAttVoiceIntro), systemImage: "mic").font(.title2).padding(.top, 12)
            Button { attachedID = nil; voice.handsFree(store) } label: {
              Label(language.text(.watchStart), systemImage: "mic.fill").frame(maxWidth: .infinity, minHeight: 52)
            }.buttonStyle(.borderedProminent).disabled(busy || !store.canRecordChatVoice)
            LiveCaptionPreview(capture: capture)
            VoiceTranscriptionChoice(store: store, allowDeferred: true)
          }
          if !voice.active, let url = capture.savedURL {
            ChatAudioPlayer(localURL: url).id(url)
            Button(language.text(.iosAttAttachOriginal)) { work = Task { await attach(transcribe: false) } }
              .buttonStyle(.borderedProminent).frame(minHeight: 44).disabled(busy)
            if store.canTranscribeVoice {
              Button(language.text(busy ? .iosCardTranscribing : .iosAttTranscribeAttach)) { work = Task { await attach(transcribe: true) } }
                .frame(minHeight: 44).disabled(busy)
            }
          }
          if let notice = voice.notice { Text(notice).font(.footnote).foregroundStyle(.secondary) }
          if let error = capture.error ?? store.composerError { Text(language.workspaceMessageText(error)).font(.footnote).foregroundStyle(.red) }
          if !capture.drafts.isEmpty, !voice.active {
            DisclosureGroup(language.text(.iosRecordingsOnDevice), isExpanded: $showRecordings) {
              LazyVStack(alignment: .leading, spacing: 8) {
                ForEach(capture.drafts) { draft in
                  Button { attachedID = nil; capture.select(draft.id) } label: {
                    LocalRecordingLabel(draft: draft, source: capture.source, selected: capture.selectedID == draft.id)
                  }.buttonStyle(.plain).disabled(busy)
                    .accessibilityIdentifier("recording-choice-" + draft.id.uuidString)
                }
              }
            }
          }
        }.padding(20)
      }.onGeometryChange(for: CGFloat.self, of: { $0.size.height }) { recordingViewport = $0 }
        .navigationTitle(language.text(.iosAttVoiceMessage)).navigationBarTitleDisplayMode(.inline)
        .toolbar { ToolbarItem(placement: .cancellationAction) { Button(language.text(.settingsClose)) { work?.cancel(); voice.interrupt(); dismiss() } } }
    }.task(id: store.conversationPresentationKey) {
      voice.bind(store)
      // A linked original may disappear between opening the picker and
      // presenting this sheet. Inspection never requests the microphone.
      showRecordings = capture.selected == nil
    }
      .onChange(of: voice.sentRevision) { _, _ in dismiss() }
      .onDisappear { work?.cancel(); voice.interrupt(); capture.restoreSelection() }
  }
  private func attach(transcribe: Bool) async {
    guard let url = capture.savedURL, let draft = capture.selected, let context = store.chatVoiceContext,
      draft.identity == context.owner, !Task.isCancelled else { return }
    attaching = true
    defer { attaching = false }
    if attachedID == nil {
      guard await store.stageChatMedia(url, mime: "audio/mp4", createdAt: draft.createdAt, timezone: draft.timezone, recordingID: draft.id,
        recordingBytes: draft.handoffBytes) else { capture.reload(); return }
      guard !Task.isCancelled, store.acceptsChatVoice(context), capture.selectedID == draft.id,
        let media = store.chatMedia.first(where: { $0.recordingID == draft.id }) else { return }
      attachedID = media.id
    }
    guard let id = attachedID, store.chatMedia.contains(where: { $0.id == id && $0.recordingID == draft.id }) else { return }
    if transcribe {
      if await store.transcribeChatMedia(id) { dismiss() }
    } else { dismiss() }
  }
}
