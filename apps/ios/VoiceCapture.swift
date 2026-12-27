import AVFoundation
import Foundation
import Observation

// Every new original has an owner-bound recovery manifest before the recorder
// starts. Closing the sheet, restarting, or failing a request never deletes it.
@MainActor @Observable final class VoiceCapture {
  var recording = false
  var starting = false
  private(set) var requestingMicrophonePermission = false
  var drafts: [AudioDraft] = []
  var selectedID: UUID? {
    didSet {
      if selectedID != oldValue {
        duration = 0
        measuredID = nil
      }
    }
  }
  var error: String?
  var startedAt: Date?
  var liveTranscript = ""
  private var lastCaptionedID: UUID?
  let devicePreview = DeviceCaptionPreview()
  var dictationLanguage: String?
  private(set) var devicePreviewEnabled = DeviceCaptionPreview.enabled
  var visiblePreview: String { LiveCaptionWindow.continued(prefix: liveTranscript, stream: devicePreview.text) }
  var duration = 0.0
  @ObservationIgnored private var measuredID: UUID?
  // Elapsed wall time is only an estimate. Startup, an interruption and
  // reopening a saved draft can all put it out of step with the player.
  @discardableResult func readDuration(of draft: AudioDraft) async -> Bool {
    guard !recording, identity == draft.identity, selectedID == draft.id, let url = savedURL else { return false }
    if let expected = draft.handoffBytes {
      guard let fresh = try? storage.load(identity: draft.identity, id: draft.id), fresh.handoffBytes == expected else {
        reload()
        error = language.text(.iosRecInterrupted)
        return false
      }
    }
    if measuredID == draft.id { return true }
    let seconds = await Task.detached(priority: .userInitiated) { () -> Double? in
      guard let file = try? AVAudioFile(forReading: url), file.processingFormat.sampleRate > 0 else { return nil }
      let length = Double(file.length) / file.processingFormat.sampleRate
      return length.isFinite && length > 0 ? length : nil
    }.value
    guard !recording, identity == draft.identity, selectedID == draft.id, savedURL == url else { return false }
    if let seconds { duration = seconds; measuredID = draft.id }
    return true
  }
  var speechNotice: String?
  var language: InterfaceLanguage = .english
  var liveCaptions = UserDefaults.standard.object(forKey: "tormie.voice.live-captions.doubao") as? Bool ?? true
  var liveCaptionsAvailable = false
  @ObservationIgnored private var captionClient: ServiceClient?
  @ObservationIgnored private let captionClientID = UUID()
  @ObservationIgnored private var captionSequence = 0
  @ObservationIgnored private var identity: WorkspaceIdentity?
  private(set) var source: AudioDraftSource = .notes
  @ObservationIgnored private let storage = AudioDraftStore()
  @ObservationIgnored private var engine: AVAudioEngine?
  @ObservationIgnored private var sink: VoiceAudioSink?
  @ObservationIgnored private var captionTask: Task<Void, Never>?
  @ObservationIgnored private var captionSession: LiveCaptionSession?
  @ObservationIgnored private var captionAttempt: UUID?
  @ObservationIgnored private var inputEvents: VoiceInputEvents?
  @ObservationIgnored private var inputProgress = VoiceInputProgress(at: 0)
  @ObservationIgnored private var recordingMonitor: Task<Void, Never>?
  @ObservationIgnored private var startAttempt = VoiceStartAttempt()
  @ObservationIgnored private var microphoneLease: UUID?
  deinit { recordingMonitor?.cancel() }
  var selected: AudioDraft? { drafts.first { $0.id == selectedID } }
  var savedURL: URL? {
    guard let identity, let selected else { return nil }
    return try? storage.audioURL(identity: identity, draft: selected)
  }
  func bind(identity next: WorkspaceIdentity?, client: ServiceClient? = nil, liveCaptionsAvailable available: Bool = false,
    source nextSource: AudioDraftSource = .notes) {
    let wasAvailable = liveCaptionsAvailable
    if identity != next || source != nextSource {
      stop()
      identity = next
      source = nextSource
      selectedID = nil
      drafts = []
      error = nil
      liveTranscript = ""; speechNotice = nil
    }
    captionClient = client; liveCaptionsAvailable = available
    if !available {
      stopLiveCaptions()
      if wasAvailable { resumeDevicePreviewIfNeeded() }
    }
    else if !wasAvailable, liveCaptions, recording { startLiveCaptions() }
    if !recording { reload() }
  }
  func reload() {
    guard let identity else {
      drafts = []
      selectedID = nil
      return
    }
    do {
      let scan = try storage.inspect(identity: identity)
      drafts = scan.drafts
      if scan.unreadable > 0 {
        error = language.text(.iosRecordingRecoveryPartial)
      } else if error == language.text(.iosRecordingRecoveryPartial) || error == language.text(.iosRecListFailed) {
        error = nil
      }
      if !drafts.contains(where: { $0.id == selectedID }) { restoreSelection() }
    } catch {
      self.error = language.text(.iosRecListFailed)
    }
  }
  func restoreSelection() {
    guard !recording, !starting else { return }
    selectedID = source.preferred(in: drafts)
    liveTranscript = selected?.transcript ?? ""
  }
  func select(_ id: UUID) {
    guard !recording, drafts.contains(where: { $0.id == id }) else { return }
    selectedID = id
    liveTranscript = selected?.transcript ?? ""
    error = nil
  }
  func start(authorized: () -> Bool = { true }) async {
    guard !recording, !starting, !Task.isCancelled, authorized() else { return }
    error = nil
    liveTranscript = ""; speechNotice = nil
    duration = 0
    measuredID = nil
    guard let owner = identity else {
      error = language.text(.iosRecSignInRequired)
      return
    }
    let attempt = startAttempt.begin(ownerKey: owner.storageKey)
    guard CaptureMicrophoneGate.acquire(attempt) else {
      startAttempt.invalidate()
      error = language.text(.iosRecAlreadyActive)
      return
    }
    microphoneLease = attempt
    starting = true
    defer {
      if startAttempt.accepts(attempt, ownerKey: owner.storageKey) { starting = false; startAttempt.invalidate() }
      if !recording { CaptureMicrophoneGate.release(attempt); if microphoneLease == attempt { microphoneLease = nil } }
    }
    requestingMicrophonePermission = AVAudioApplication.shared.recordPermission == .undetermined
    let permitted = await AVAudioApplication.requestRecordPermission()
    if startAttempt.accepts(attempt, ownerKey: owner.storageKey) { requestingMicrophonePermission = false }
    guard startAttempt.accepts(attempt, ownerKey: owner.storageKey), identity == owner,
      !Task.isCancelled, authorized() else { return }
    guard permitted else {
      error = language.text(.iosRecMicOff)
      return
    }
    do {
      let draft = try storage.begin(identity: owner, source: source)
      let url = try storage.audioURL(identity: owner, draft: draft)
      NotificationCenter.default.post(name: .tormiePauseChatAudio, object: nil)
      try AVAudioSession.sharedInstance().setCategory(.record, mode: .measurement)
      try AVAudioSession.sharedInstance().setActive(true)
      let (next, writer) = try VoiceAudioSink.start(at: url)
      engine = next; sink = writer
      selectedID = draft.id
      startedAt = Date()
      recording = true
      drafts.insert(draft, at: 0)
      observeAudio(lease: attempt)
      FinishedVoiceRecording.prepareOnDeviceModel(language: dictationLanguage)
      liveCaptions = UserDefaults.standard.object(forKey: "tormie.voice.live-captions.doubao") as? Bool ?? true
      // The compact Notes and Chat recorders should not guess the opening
      // language while Doubao buffers. Keep explicitly requested local text.
      devicePreviewEnabled = liveCaptions && liveCaptionsAvailable
        ? UserDefaults.standard.bool(forKey: "tormie.voice.device-preview")
        : DeviceCaptionPreview.enabled
      if devicePreviewEnabled { devicePreview.start(sink: writer, format: next.inputNode.outputFormat(forBus: 0), language: dictationLanguage) }
      if liveCaptions, liveCaptionsAvailable { startLiveCaptions(atBeginning: true) }
    } catch {
      try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
      self.error = language.text(.iosRecStartFailed)
      reload()
    }
  }
  private func observeAudio(lease: UUID) {
    guard let sink else { return }
    inputProgress = VoiceInputProgress(at: ProcessInfo.processInfo.systemUptime)
    inputEvents = VoiceInputEvents(writer: sink) { [weak self] reason in
      self?.interrupt(lease: lease, reason: reason)
    }
    recordingMonitor = Task { [weak self] in
      while !Task.isCancelled {
        do { try await Task.sleep(for: .milliseconds(250)) } catch { return }
        guard let self, microphoneLease == lease, recording else { return }
        guard !sink.failed, engine?.isRunning == true,
          inputProgress.receiving(sink.writtenFrames, at: ProcessInfo.processInfo.systemUptime) else {
          interrupt(lease: lease, reason: .iosRecInputStopped)
          return
        }
      }
    }
  }
  private func interrupt(lease: UUID, reason: InterfaceMessage) {
    guard microphoneLease == lease, recording else { return }
    let captured = (sink?.writtenFrames ?? 0) > 0
    stop(interruption: captured ? reason : .iosRecStartFailed)
  }
  func stop(interruption: InterfaceMessage? = nil) {
    recordingMonitor?.cancel(); recordingMonitor = nil
    inputEvents = nil
    requestingMicrophonePermission = false
    if let lease = microphoneLease { CaptureMicrophoneGate.release(lease); microphoneLease = nil }
    startAttempt.invalidate()
    starting = false
    liveTranscript = visiblePreview
    devicePreview.stop()
    stopLiveCaptions()
    guard let engine else { return }
    let running = engine.isRunning
    engine.stop(); engine.inputNode.removeTap(onBus: 0)
    self.engine = nil
    let closed = sink?.close() == true
    let frames = sink?.writtenFrames ?? 0
    sink = nil
    let interrupted = interruption != nil || !closed || !running ||
      !inputProgress.receiving(frames, at: ProcessInfo.processInfo.systemUptime)
    duration = startedAt.map { max(0, Date().timeIntervalSince($0)) } ?? 0
    recording = false
    startedAt = nil
    try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    guard let owner = identity, let id = selectedID else { return }
    do {
      try storage.finish(identity: owner, id: id, interrupted: interrupted)
      if !liveTranscript.isEmpty { try storage.keepTranscript(identity: owner, id: id, text: liveTranscript) }
      if interrupted { error = language.text(interruption ?? (frames == 0 ? .iosRecStartFailed : .iosRecInterrupted)) }
      reload()
    } catch {
      self.error = language.text(.iosRecStoppedStateFailed)
      reload()
    }
  }
  @ObservationIgnored private var continuousStream = false
  @discardableResult func finish() async -> String? {
    guard recording, let owner = identity, let id = selectedID else { return nil }
    let session = continuousStream && liveCaptionsAvailable && sink?.failed == false ? captionSession : nil
    if session != nil {
      sink?.detachCaptions()
      captionAttempt = nil; captionSession = nil; captionTask = nil
    }
    stop()
    guard selectedID == id, selected?.finishedCleanly == true else { session?.cancel(); return nil }
    guard let words = await session?.finishTranscript(),
      !Task.isCancelled, identity == owner, selectedID == id, !recording else { return nil }
    if !words.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { lastCaptionedID = id }
    guard liveCaptionsAvailable else { return nil }
    do {
      try storage.keepStreamFinal(identity: owner, id: id, text: words)
      reload()
      guard selected?.streamFinal == true, selected?.manuallyEdited != true else { return nil }
      liveTranscript = words
      return words
    } catch { return nil }
  }
  func microphoneLevel() -> Double { recording ? (sink?.level ?? 0) : 0 }
  func cancel() {
    // Capture the active ID before stop/reload can select another old draft.
    let id = recording ? selectedID : nil
    stop()
    guard let owner = identity, let id else { return }
    do {
      try storage.cancel(identity: owner, id: id)
      reload()
    } catch {
      self.error = language.text(.iosRecCancelFailed)
    }
  }
  func discardDraft(_ draft: AudioDraft) throws {
    guard identity == draft.identity, selectedID == draft.id, !recording else { throw AudioDraftError.wrongOwner }
    try storage.discard(identity: draft.identity, id: draft.id)
    reload()
  }
  func keepReviewedTranscript(_ text: String, draft: AudioDraft) throws {
    guard identity == draft.identity, selectedID == draft.id, !recording else { throw AudioDraftError.wrongOwner }
    guard let index = drafts.firstIndex(where: { $0.id == draft.id }) else { throw AudioDraftError.missingAudio }
    drafts[index] = try storage.keepReviewedTranscript(identity: draft.identity, id: draft.id, text: text)
  }
  func skipEmptyRecording(_ draft: AudioDraft) -> Bool {
    guard identity == draft.identity, !recording, selectedID == draft.id, lastCaptionedID != draft.id else { return false }
    do {
      let current = try storage.load(identity: draft.identity, id: draft.id)
      guard current.canSkipEmptyRecording else { return false }
      try storage.cancel(identity: draft.identity, id: draft.id)
      reload()
      return true
    } catch {
      self.error = language.text(.iosRecEmptyClearFailed)
      return false
    }
  }
  func setDevicePreview(_ enabled: Bool) {
    devicePreviewEnabled = enabled
    UserDefaults.standard.set(enabled, forKey: "tormie.voice.device-preview")
    if enabled, recording, let engine, let sink {
      devicePreview.start(sink: sink, format: engine.inputNode.outputFormat(forBus: 0), language: dictationLanguage)
    } else { devicePreview.stop() }
  }
  func setLiveCaptions(_ enabled: Bool) {
    liveCaptions = enabled
    // Previous device-only caption consent does not authorize cloud streaming.
    UserDefaults.standard.set(devicePreviewEnabled, forKey: "tormie.voice.device-preview")
    UserDefaults.standard.set(enabled, forKey: "tormie.voice.live-captions.doubao")
    if enabled, recording, liveCaptionsAvailable { startLiveCaptions() }
    else {
      stopLiveCaptions(); speechNotice = nil
      resumeDevicePreviewIfNeeded()
    }
  }
  private func resumeDevicePreviewIfNeeded() {
    guard devicePreviewEnabled, devicePreview.text.isEmpty, recording, let engine, let sink else { return }
    devicePreview.start(sink: sink, format: engine.inputNode.outputFormat(forBus: 0), language: dictationLanguage)
  }
  func retryLiveCaptions() {
    guard recording, liveCaptions, liveCaptionsAvailable else { return }
    startLiveCaptions()
  }
  private func stopLiveCaptions() {
    captionAttempt = nil; captionTask?.cancel(); captionTask = nil
    captionSession?.cancel(); captionSession = nil; sink?.endCaptions()
  }
  private func startLiveCaptions(atBeginning: Bool = false) {
    continuousStream = atBeginning
    stopLiveCaptions()
    guard liveCaptionsAvailable, let client = captionClient, let owner = identity,
      let engine, let sink, let recordingID = selectedID else { return }
    let attempt = UUID()
    let buffer = LivePCMQueue(initialDelaySeconds: FinishedVoiceRecording.minimumDurationWithoutText)
    // A retry begins at the current microphone position. Preserve prior
    // phrases, but let the first full cloud result replace its local preview.
    if !atBeginning, devicePreviewEnabled {
      liveTranscript = visiblePreview
      devicePreview.start(sink: sink, format: engine.inputNode.outputFormat(forBus: 0), language: dictationLanguage)
    }
    let prefix = liveTranscript
    captionSequence += 1
    captionAttempt = attempt; speechNotice = nil
    guard sink.setCaptions(buffer, format: engine.inputNode.outputFormat(forBus: 0)) else {
      speechNotice = language.text(.iosRecCaptionsUnavailable); return
    }
    do {
      let session = LiveCaptionSession(socket: try client.liveCaptionSocket(owner: owner, clientID: captionClientID, attempt: captionSequence), buffer: buffer)
      captionSession = session
      captionTask = Task { [weak self] in
        do {
          try await session.run { [weak self] words in
            Task { @MainActor in
              guard let self, self.captionAttempt == attempt, self.identity == owner,
                self.selectedID == recordingID, self.recording else { return }
              guard !words.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return }
              self.devicePreview.stop()
              self.liveTranscript = LiveCaptionWindow.continued(prefix: prefix, stream: words)
            }
          }
        } catch {
          guard let self, !Task.isCancelled, self.captionAttempt == attempt,
            self.identity == owner, self.selectedID == recordingID, self.recording else { return }
          if self.sink?.failed == true {
            self.error = language.text(.iosRecSaveIncomplete)
            self.speechNotice = self.error
          } else {
            self.speechNotice = language.text(.iosRecDoubaoPaused)
            self.resumeDevicePreviewIfNeeded()
          }
          self.sink?.endCaptions(); session.cancel()
        }
      }
    } catch {
      sink.endCaptions(); speechNotice = language.text(.iosRecCaptionsUnavailable)
    }
  }
  func keepPending(_ capture: QueuedCapture, for draft: AudioDraft) throws {
    guard identity == draft.identity else { throw AudioDraftError.wrongOwner }
    try storage.keepPending(identity: draft.identity, id: draft.id, capture: capture)
    reload()
  }
  func confirmLinked(_ draft: AudioDraft, recordID: String) throws {
    guard identity == draft.identity else { throw AudioDraftError.wrongOwner }
    try storage.confirmLinked(identity: draft.identity, id: draft.id, recordID: recordID)
    reload()
  }
}
