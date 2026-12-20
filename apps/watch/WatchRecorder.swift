import AVFoundation
import Foundation
import Observation
import WatchKit

@MainActor @Observable final class WatchRecorder {
  private(set) var policy = WatchCapturePolicy()
  private(set) var active: WatchCaptureManifest?
  private(set) var saved: WatchCaptureManifest?
  private(set) var interrupted = false
  var error: String?
  var onStarted: ((WatchCaptureManifest, LivePCMQueue?) -> Void)?
  var onStopping: (() -> Void)?
  var onSaved: ((WatchCaptureManifest) -> Void)?
  @ObservationIgnored let journal: WatchJournal
  @ObservationIgnored private var engine: AVAudioEngine?
  @ObservationIgnored private var sink: VoiceAudioSink?
  @ObservationIgnored private var startedTick: TimeInterval?
  @ObservationIgnored private var limit: Task<Void, Never>?
  @ObservationIgnored private var observers: [NSObjectProtocol] = []
  init(journal: WatchJournal = .live()) {
    self.journal = journal
    observers.append(NotificationCenter.default.addObserver(forName: AVAudioSession.interruptionNotification, object: nil, queue: .main) { [weak self] event in
      guard (event.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt) == AVAudioSession.InterruptionType.began.rawValue else { return }
      Task { @MainActor in await self?.finish(interrupted: true) }
    })
    observers.append(NotificationCenter.default.addObserver(forName: .AVAudioEngineConfigurationChange, object: nil, queue: .main) { [weak self] event in
      guard let changed = event.object as? AVAudioEngine else { return }
      Task { @MainActor in
        if let self, self.engine === changed, !changed.isRunning, self.policy.phase == .recording { await self.finish(interrupted: true) }
      }
    })
    observers.append(NotificationCenter.default.addObserver(forName: AVAudioSession.mediaServicesWereResetNotification, object: nil, queue: .main) { [weak self] _ in
      Task { @MainActor in await self?.finish(interrupted: true) }
    })
  }
  deinit { for observer in observers { NotificationCenter.default.removeObserver(observer) } }
  var elapsed: TimeInterval {
    guard let startedTick, policy.phase == .recording else { return saved?.duration ?? 0 }
    return min(300, max(0, ProcessInfo.processInfo.systemUptime - startedTick))
  }
  var level: Double { policy.phase == .recording ? (sink?.level ?? 0) : 0 }
  func start() async {
    let id = UUID()
    guard policy.begin(id) else { return }
    error = nil; saved = nil; interrupted = false
    do {
      let expected = try journal.binding()
      let permission = await AVAudioApplication.requestRecordPermission()
      guard policy.id == id, policy.phase == .preparing else { return }
      guard permission else { throw WatchRecorderError.microphone }
      guard try journal.binding() == expected else { throw WatchCaptureError.connect }
      let draft = try journal.begin(id: id, liveText: expected.isLiveTextAuthorized)
      active = draft
      try AVAudioSession.sharedInstance().setCategory(.record, mode: .measurement)
      try AVAudioSession.sharedInstance().setAllowHapticsAndSystemSoundsDuringRecording(true)
      try AVAudioSession.sharedInstance().setActive(true)
      let next = AVAudioEngine(), input = next.inputNode
      let format = input.outputFormat(forBus: 0)
      guard format.sampleRate > 0, format.channelCount > 0 else { throw WatchCaptureError.empty }
      let file = try AVAudioFile(forWriting: journal.audioURL(draft), settings: [
        AVFormatIDKey: kAudioFormatMPEG4AAC, AVSampleRateKey: format.sampleRate,
        AVNumberOfChannelsKey: format.channelCount, AVEncoderBitRateKey: 64000,
        AVEncoderAudioQualityKey: AVAudioQuality.high.rawValue,
      ], commonFormat: format.commonFormat, interleaved: format.isInterleaved)
      try FileManager.default.setAttributes([.protectionKey: FileProtectionType.completeUnlessOpen], ofItemAtPath: journal.audioURL(draft).path)
      let writer = VoiceAudioSink(file: file)
      let preview = draft.liveText ? LivePCMQueue() : nil
      if let preview { _ = writer.setCaptions(preview, format: format) }
      input.installTap(onBus: 0, bufferSize: 1024, format: format) { buffer, _ in writer.append(buffer) }
      next.prepare()
      do { try next.start() } catch { input.removeTap(onBus: 0); writer.close(); throw error }
      engine = next; sink = writer; startedTick = ProcessInfo.processInfo.systemUptime
      guard policy.started(id) else { stopAudio(); throw WatchCaptureError.busy }
      WKInterfaceDevice.current().play(.start)
      onStarted?(draft, preview)
      limit = Task { [weak self] in
        var warned = false
        while !Task.isCancelled {
          try? await Task.sleep(for: .milliseconds(250))
          guard let self, self.policy.id == id, self.policy.phase == .recording else { return }
          if self.elapsed >= 290, !warned { warned = true; WKInterfaceDevice.current().play(.notification) }
          if self.elapsed >= 300 { await self.finish(); return }
          if self.sink?.failed == true || self.engine?.isRunning != true { await self.finish(interrupted: true); return }
        }
      }
    } catch {
      stopAudio(); onStopping?()
      // No microphone started successfully. Keep any recovery metadata, but
      // don't leave a permission/start failure holding the next Record action.
      if let active { try? journal.needsRecovery(active.id) }
      active = nil; policy.reset(); self.error = error.localizedDescription
      WKInterfaceDevice.current().play(.failure)
    }
  }
  func finish(interrupted: Bool = false) async {
    guard let draft = active, policy.finish(draft.id) else { return }
    let writeFailed = sink?.failed == true
    self.interrupted = self.interrupted || interrupted || writeFailed
    if !self.interrupted { sink?.detachCaptions() }
    stopAudio()
    if self.interrupted { onStopping?() }
    do {
      let file = journal.audioURL(draft), audio = try AVAudioFile(forReading: file)
      let duration = Double(audio.length) / audio.processingFormat.sampleRate
      guard duration.isFinite, duration > 0, duration <= 305 else { throw WatchCaptureError.empty }
      let journal = self.journal, recovered = self.interrupted
      let result = try await Task.detached(priority: .userInitiated) {
        try journal.finish(id: draft.id, duration: duration, recovered: recovered)
      }.value
      guard policy.id == draft.id else { return }
      policy.saved(draft.id, success: true); active = nil; saved = result; error = nil
      WKInterfaceDevice.current().play(.success)
      onSaved?(result)
    } catch {
      onStopping?()
      policy.saved(draft.id, success: false)
      try? journal.needsRecovery(draft.id)
      self.error = "Not saved yet. Keep Tormie open and try saving again."
      WKInterfaceDevice.current().play(.failure)
    }
  }
  func accountWillChange() {
    saved = nil; error = nil; onStopping?()
    if policy.phase == .preparing || policy.phase == .saved { policy.reset(); return }
    if policy.phase == .recording { Task { await finish(interrupted: true) } }
  }
  func cancelPreparation() {
    // Leaving during the permission prompt cancels preparation. An explicit,
    // already-running audio session retains its original recording lifecycle.
    if policy.phase == .preparing { policy.reset() }
  }
  func resetReceipt() {
    guard policy.canNavigate else { return }; policy.reset(); saved = nil; error = nil
  }
  func restartPreview() -> LivePCMQueue? {
    guard policy.phase == .recording, active?.liveText == true,
      (try? journal.binding().allowsLiveText(for: active)) == true, let engine, let sink else { return nil }
    let queue = LivePCMQueue()
    guard sink.setCaptions(queue, format: engine.inputNode.outputFormat(forBus: 0)) else { return nil }
    return queue
  }
  private func stopAudio() {
    limit?.cancel(); limit = nil
    engine?.stop(); engine?.inputNode.removeTap(onBus: 0); engine = nil
    sink?.close(); sink = nil; startedTick = nil
    try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
  }
}
private enum WatchRecorderError: LocalizedError {
  case microphone
  var errorDescription: String? { "Microphone is off. Enable it for Tormie in Settings, then try again." }
}
