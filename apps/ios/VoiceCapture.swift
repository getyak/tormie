import AVFoundation
import Foundation
import Observation
import Speech
import UIKit

// Every new original has an owner-bound recovery manifest before the recorder
// starts. Closing the sheet, restarting, or failing a request never deletes it.
@MainActor @Observable final class VoiceCapture {
  var recording = false
  var starting = false
  private(set) var finishing = false
  var drafts: [AudioDraft] = []
  var selectedID: UUID?
  var error: String?
  var startedAt: Date?
  var liveTranscript = ""
  var duration = 0.0
  var captionLanguage = VoiceCaptionLanguage(rawValue: UserDefaults.standard.string(forKey: "tormie.voice.caption-language") ?? "") ?? .automatic
  var speechNotice: String?
  var liveCaptions = UserDefaults.standard.object(forKey: "tormie.voice.live-captions") as? Bool ?? true
  @ObservationIgnored private var identity: WorkspaceIdentity?
  @ObservationIgnored private let storage = AudioDraftStore()
  @ObservationIgnored private var engine: AVAudioEngine?
  @ObservationIgnored private var sink: VoiceAudioSink?
  @ObservationIgnored private var speechTask: SFSpeechRecognitionTask?
  @ObservationIgnored private var speechStartTask: Task<Void, Never>?
  @ObservationIgnored private var speechAttempt: UUID?
  @ObservationIgnored private var finishingSpeech = false
  @ObservationIgnored private var speechCompleted = false
  @ObservationIgnored private var finishAttempt: UUID?
  @ObservationIgnored private var interruption: NSObjectProtocol?
  @ObservationIgnored private var startAttempt: UUID?
  init() {
    interruption = NotificationCenter.default.addObserver(forName: AVAudioSession.interruptionNotification, object: nil, queue: .main) { [weak self] note in
      guard (note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt) == AVAudioSession.InterruptionType.began.rawValue else { return }
      Task { @MainActor in self?.stop() }
    }
  }
  deinit { if let interruption { NotificationCenter.default.removeObserver(interruption) } }
  var selected: AudioDraft? { drafts.first { $0.id == selectedID } }
  var savedURL: URL? {
    guard let identity, let selected else { return nil }
    return try? storage.audioURL(identity: identity, draft: selected)
  }
  func bind(identity next: WorkspaceIdentity?) {
    if identity != next {
      stop()
      identity = next
      selectedID = nil
      drafts = []
      error = nil
      liveTranscript = ""; speechNotice = nil
    }
    reload()
  }
  func reload() {
    guard let identity else {
      drafts = []
      selectedID = nil
      return
    }
    do {
      drafts = try storage.recoverable(identity: identity)
      if !drafts.contains(where: { $0.id == selectedID }) { selectedID = drafts.first?.id }
    } catch {
      self.error = "Saved recordings could not be listed. Their files remain on this device."
    }
  }
  func select(_ id: UUID) {
    guard !recording, drafts.contains(where: { $0.id == id }) else { return }
    selectedID = id
    liveTranscript = selected?.transcript ?? ""
    duration = 0
    error = nil
  }
  func start() async {
    guard !recording, !starting, !finishing, !Task.isCancelled else { return }
    error = nil
    liveTranscript = ""; speechNotice = nil
    duration = 0
    guard let owner = identity else {
      error = "Sign in before recording so the original stays with your account."
      return
    }
    let attempt = UUID()
    startAttempt = attempt
    starting = true
    defer { if startAttempt == attempt { starting = false; startAttempt = nil } }
    let permitted = await AVAudioApplication.requestRecordPermission()
    guard startAttempt == attempt, identity == owner, !Task.isCancelled else { return }
    guard permitted else {
      error = "Microphone access is off. Enable it in Settings, or write a record."
      return
    }
    do {
      let draft = try storage.begin(identity: owner)
      let url = try storage.audioURL(identity: owner, draft: draft)
      NotificationCenter.default.post(name: .tormiePauseChatAudio, object: nil)
      try AVAudioSession.sharedInstance().setCategory(.record, mode: .measurement)
      try AVAudioSession.sharedInstance().setActive(true)
      let next = AVAudioEngine()
      let input = next.inputNode
      let format = input.outputFormat(forBus: 0)
      guard format.sampleRate > 0, format.channelCount > 0 else { throw WorkspaceError.storage }
      let file = try AVAudioFile(forWriting: url, settings: [
        AVFormatIDKey: kAudioFormatMPEG4AAC, AVSampleRateKey: format.sampleRate,
        AVNumberOfChannelsKey: format.channelCount, AVEncoderAudioQualityKey: AVAudioQuality.high.rawValue
      ], commonFormat: format.commonFormat, interleaved: format.isInterleaved)
      let writer = VoiceAudioSink(file: file)
      input.installTap(onBus: 0, bufferSize: 1024, format: format) { buffer, _ in writer.append(buffer) }
      next.prepare()
      do { try next.start() } catch { input.removeTap(onBus: 0); throw error }
      engine = next; sink = writer
      selectedID = draft.id
      startedAt = Date()
      recording = true
      drafts.insert(draft, at: 0)
      if liveCaptions { startLiveCaptions() }
    } catch {
      try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
      self.error = "Recording did not start. Existing originals remain available below."
      reload()
    }
  }
  func stop(finishingSpeech: Bool = false) {
    startAttempt = nil
    starting = false
    speechStartTask?.cancel(); speechStartTask = nil
    if !finishingSpeech { finishAttempt = nil; finishing = false }
    self.finishingSpeech = finishingSpeech
    sink?.endSpeech()
    if finishingSpeech { speechTask?.finish() }
    else { speechAttempt = nil; speechTask?.cancel(); speechTask = nil }
    guard let engine else { return }
    engine.stop(); engine.inputNode.removeTap(onBus: 0)
    self.engine = nil
    let writeFailed = sink?.failed == true
    sink?.close(); sink = nil
    duration = startedAt.map { max(0, Date().timeIntervalSince($0)) } ?? 0
    recording = false
    startedAt = nil
    try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    guard let owner = identity, let id = selectedID else { return }
    do {
      try storage.finish(identity: owner, id: id)
      if !liveTranscript.isEmpty { try storage.keepTranscript(identity: owner, id: id, text: liveTranscript) }
      if writeFailed { error = "Recording was interrupted. The audio captured so far remains on this device." }
      reload()
    } catch {
      self.error =
        "Recording stopped, but its recovery state could not be updated. Existing audio has not been removed."
      reload()
    }
  }
  func finish() async {
    guard recording, !finishing else { return }
    // Device captions are an ephemeral preview. Finishing never waits for a
    // recognizer; the selected provider processes the preserved original later.
    stop()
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
      self.error = "Cancel didn’t finish. Your original is still available in saved recordings."
    }
  }
  func setLiveCaptions(_ enabled: Bool) {
    liveCaptions = enabled
    UserDefaults.standard.set(enabled, forKey: "tormie.voice.live-captions")
    if enabled, recording { startLiveCaptions() }
    else { speechStartTask?.cancel(); speechAttempt = nil; sink?.endSpeech(); speechTask?.cancel(); speechTask = nil; speechNotice = nil }
  }
  func setCaptionLanguage(_ language: VoiceCaptionLanguage) {
    captionLanguage = language
    UserDefaults.standard.set(language.rawValue, forKey: "tormie.voice.caption-language")
    if recording, liveCaptions { liveTranscript = ""; startLiveCaptions() }
  }
  private func startLiveCaptions() {
    speechStartTask?.cancel()
    let attempt = UUID(), owner = identity
    speechAttempt = attempt
    speechCompleted = false; finishingSpeech = false
    speechTask?.cancel(); sink?.endSpeech()
    speechNotice = nil
    speechStartTask = Task {
      // The original is already recording; a Speech prompt never delays capture.
      let permission = await withCheckedContinuation { continuation in
        SFSpeechRecognizer.requestAuthorization { continuation.resume(returning: $0) }
      }
      guard !Task.isCancelled, speechAttempt == attempt, recording, identity == owner else { return }
      guard permission == .authorized else { speechNotice = "Live captions are off. Original audio is recording."; return }
      let language = captionLanguage.localeIdentifier(preferred: Locale.preferredLanguages,
        keyboards: UITextInputMode.activeInputModes.compactMap(\.primaryLanguage))
      guard let recognizer = SFSpeechRecognizer(locale: Locale(identifier: language)), recognizer.supportsOnDeviceRecognition,
        recognizer.isAvailable else { speechNotice = "Live captions aren’t available in this language. Original audio is recording."; return }
      let request = SFSpeechAudioBufferRecognitionRequest()
      request.requiresOnDeviceRecognition = true
      request.shouldReportPartialResults = true
      sink?.setSpeech(request)
      speechTask = recognizer.recognitionTask(with: request) { [weak self] result, error in
        let words = result?.bestTranscription.formattedString
        let final = result?.isFinal == true
        Task { @MainActor in
          guard let self, self.speechAttempt == attempt, self.identity == owner, (self.recording || self.finishingSpeech) else { return }
          if let words { self.liveTranscript = words }
          if final || error != nil { self.speechCompleted = true }
          if error != nil { self.speechNotice = "Live captions paused. Original audio is still recording."; self.sink?.endSpeech() }
        }
      }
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

// One microphone stream feeds the preserved original and optional device-only
// recognition. The audio callback never performs UI work or waits for a network.
private final class VoiceAudioSink: @unchecked Sendable {
  private let lock = NSLock()
  private var file: AVAudioFile?
  private var speech: SFSpeechAudioBufferRecognitionRequest?
  private var writeFailed = false
  private var measuredLevel = 0.0
  var level: Double { lock.withLock { measuredLevel } }
  var failed: Bool { lock.withLock { writeFailed } }
  init(file: AVAudioFile) { self.file = file }
  func append(_ buffer: AVAudioPCMBuffer) {
    lock.withLock {
      if let samples = buffer.floatChannelData?.pointee, buffer.frameLength > 0 {
        let stride = buffer.format.isInterleaved ? Int(buffer.format.channelCount) : 1
        var energy = 0.0
        for index in 0..<Int(buffer.frameLength) { let sample = Double(samples[index * stride]); energy += sample * sample }
        let decibels = 20 * log10(max(0.0000001, sqrt(energy / Double(buffer.frameLength))))
        measuredLevel = decibels.isFinite ? min(1, max(0, (decibels + 55) / 55)) : 0
      }
      do { try file?.write(from: buffer) } catch { writeFailed = true }
      speech?.append(buffer)
    }
  }
  func setSpeech(_ request: SFSpeechAudioBufferRecognitionRequest) { lock.withLock { speech = request } }
  func endSpeech() { lock.withLock { speech?.endAudio(); speech = nil } }
  func close() { lock.withLock { file = nil } }
}
