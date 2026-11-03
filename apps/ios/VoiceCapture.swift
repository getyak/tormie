import AVFoundation
import Foundation
import Observation

// Every new original has an owner-bound recovery manifest before the recorder
// starts. Closing the sheet, restarting, or failing a request never deletes it.
@MainActor @Observable final class VoiceCapture {
  var recording = false
  var starting = false
  var drafts: [AudioDraft] = []
  var selectedID: UUID?
  var error: String?
  var startedAt: Date?
  @ObservationIgnored private var identity: WorkspaceIdentity?
  @ObservationIgnored private let storage = AudioDraftStore()
  @ObservationIgnored private var recorder: AVAudioRecorder?
  @ObservationIgnored private var startAttempt: UUID?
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
    error = nil
  }
  func start() async {
    guard !recording, !starting, !Task.isCancelled else { return }
    error = nil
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
      try AVAudioSession.sharedInstance().setCategory(.record, mode: .default)
      try AVAudioSession.sharedInstance().setActive(true)
      let next = try AVAudioRecorder(
        url: url,
        settings: [
          AVFormatIDKey: kAudioFormatMPEG4AAC, AVSampleRateKey: 44_100, AVNumberOfChannelsKey: 1,
          AVEncoderAudioQualityKey: AVAudioQuality.high.rawValue,
        ])
      next.isMeteringEnabled = true
      guard next.prepareToRecord(), next.record() else { throw WorkspaceError.storage }
      recorder = next
      selectedID = draft.id
      startedAt = Date()
      recording = true
      drafts.insert(draft, at: 0)
    } catch {
      try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
      self.error = "Recording did not start. Existing originals remain available below."
      reload()
    }
  }
  func stop() {
    startAttempt = nil
    starting = false
    guard let recorder else { return }
    recorder.stop()
    self.recorder = nil
    recording = false
    startedAt = nil
    try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    guard let owner = identity, let id = selectedID else { return }
    do {
      try storage.finish(identity: owner, id: id)
      reload()
    } catch {
      self.error =
        "Recording stopped, but its recovery state could not be updated. Existing audio has not been removed."
      reload()
    }
  }
  func microphoneLevel() -> Double {
    guard recording, let recorder else { return 0 }
    recorder.updateMeters()
    let decibels = Double(recorder.averagePower(forChannel: 0))
    guard decibels.isFinite else { return 0 }
    return min(1, max(0, (decibels + 55) / 55))
  }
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
