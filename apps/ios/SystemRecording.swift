import ActivityKit
import AVFoundation
import Foundation
import Observation

enum SystemRecordingError: LocalizedError {
  case microphone, activity, busy, inactive, failed
  var errorDescription: String? {
    switch self {
    case .microphone: "Open Tormie to allow microphone access, then start recording again."
    case .activity: "Live Activities are off or unavailable. Open Tormie to use its foreground recorder."
    case .busy: "A recording is already active. Open Tormie to continue it."
    case .inactive: "This recording is no longer active. Open Tormie to check saved originals."
    case .failed: "Recording did not start. Existing originals remain on this device."
    }
  }
}

@MainActor @Observable final class SystemRecordingCoordinator: NSObject, AVAudioRecorderDelegate {
  static let shared = SystemRecordingCoordinator()
  private(set) var state = SystemRecordingState()
  private(set) var startedAt: Date?
  private(set) var drafts: [SystemRecordingDraft] = []
  var error: String?
  var notice: String?
  private(set) var savingDraft = false
  var isActive: Bool { state.phase != .idle }
  var isRecording: Bool { state.phase == .recording && recorder?.isRecording == true }
  @ObservationIgnored private let storage = SystemRecordingDraftStore()
  @ObservationIgnored private var recorder: AVAudioRecorder?
  @ObservationIgnored private var audioSessionActive = false
  @ObservationIgnored private var activeDraft: SystemRecordingDraft?
  @ObservationIgnored private var startRequestID: UUID?
  @ObservationIgnored private var context: SystemCaptureContext?
  @ObservationIgnored private var activity: Activity<RecordingActivityAttributes>?
  @ObservationIgnored private var activityTask: Task<Void, Never>?
  @ObservationIgnored private var heartbeatTask: Task<Void, Never>?
  @ObservationIgnored private var observers: [NSObjectProtocol] = []
  override init() {
    super.init()
    observers.append(NotificationCenter.default.addObserver(forName: AVAudioSession.interruptionNotification, object: nil, queue: .main) { [weak self] event in
      guard (event.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt) == AVAudioSession.InterruptionType.began.rawValue else { return }
      Task { @MainActor in self?.interrupt("Recording stopped by an audio interruption. Your original is kept on this device.") }
    })
    observers.append(NotificationCenter.default.addObserver(forName: AVAudioSession.routeChangeNotification, object: nil, queue: .main) { [weak self] event in
      guard (event.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt) == AVAudioSession.RouteChangeReason.oldDeviceUnavailable.rawValue else { return }
      Task { @MainActor in self?.interrupt("The microphone disconnected. Your original is kept on this device.") }
    })
    observers.append(NotificationCenter.default.addObserver(forName: AVAudioSession.mediaServicesWereResetNotification, object: nil, queue: .main) { [weak self] _ in
      Task { @MainActor in self?.interrupt("Audio was reset. Your original is kept on this device.") }
    })
  }
  deinit { for observer in observers { NotificationCenter.default.removeObserver(observer) } }

  @discardableResult func start(allowPermissionRequest: Bool = false, requestID: UUID? = nil) async throws -> UUID {
    try Task.checkCancellation()
    let journal = try SystemCaptureJournal.live(), expected = try journal.currentContext()
    if let id = state.id, state.account == expected.account, state.phase == .recording { return id }
    guard !isActive, !savingDraft else { throw SystemRecordingError.busy }
    guard ActivityAuthorizationInfo().areActivitiesEnabled else { throw SystemRecordingError.activity }
    let draft = try storage.begin(account: expected.account)
    guard state.begin(id: draft.id, account: draft.account), CaptureMicrophoneGate.acquire(draft.id) else { state.end(); throw SystemRecordingError.busy }
    context = expected; activeDraft = draft; startRequestID = requestID; error = nil; notice = nil
    do {
      if AVAudioApplication.shared.recordPermission != .granted {
        guard allowPermissionRequest, await AVAudioApplication.requestRecordPermission() else { throw SystemRecordingError.microphone }
      }
      try Task.checkCancellation()
      guard state.id == draft.id, try journal.currentContext() == expected else { throw SystemCaptureError.signIn }
      let now = Date()
      let nextActivity = try Activity.request(attributes: RecordingActivityAttributes(sessionID: draft.id.uuidString),
        content: ActivityContent(state: .init(phase: "preparing", startedAt: now), staleDate: now.addingTimeInterval(90)), pushType: nil)
      activity = nextActivity
      NotificationCenter.default.post(name: .tormiePauseChatAudio, object: nil)
      try AVAudioSession.sharedInstance().setCategory(.record, mode: .default)
      try AVAudioSession.sharedInstance().setActive(true)
      audioSessionActive = true
      let next = try AVAudioRecorder(url: storage.audioURL(draft), settings: [
        AVFormatIDKey: kAudioFormatMPEG4AAC, AVSampleRateKey: 24000, AVNumberOfChannelsKey: 1,
        AVEncoderBitRateKey: 48000, AVEncoderAudioQualityKey: AVAudioQuality.high.rawValue,
      ])
      next.delegate = self
      guard next.prepareToRecord() else { throw SystemRecordingError.failed }
      try FileManager.default.setAttributes([.protectionKey: FileProtectionType.completeUnlessOpen], ofItemAtPath: next.url.path)
      guard next.record(forDuration: SystemRecordingState.maximumDuration) else { throw SystemRecordingError.failed }
      recorder = next
      guard state.started(id: draft.id) else { next.stop(); throw SystemRecordingError.inactive }
      startedAt = .now
      await nextActivity.update(ActivityContent(state: .init(phase: "recording", startedAt: startedAt!), staleDate: Date().addingTimeInterval(90)))
      // Once audio starts, closing the presenting task must not stop it.
      // Explicit finish, account changes and audio interruptions still do.
      guard state.id == draft.id, isRecording, try journal.currentContext() == expected else { throw SystemRecordingError.inactive }
      observe(nextActivity, id: draft.id)
      return draft.id
    } catch {
      if state.id == draft.id { interrupt(error.localizedDescription) }
      CaptureMicrophoneGate.release(draft.id)
      throw error
    }
  }
  private func observe(_ observed: Activity<RecordingActivityAttributes>, id: UUID) {
    activityTask?.cancel()
    activityTask = Task {
      for await status in observed.activityStateUpdates {
        guard !Task.isCancelled, state.id == id, activity?.id == observed.id else { return }
        if status == .dismissed || status == .ended { interrupt("Recording stopped because its Live Activity ended. The original is kept on this device."); return }
      }
    }
    heartbeatTask?.cancel()
    heartbeatTask = Task {
      while !Task.isCancelled {
        do { try await Task.sleep(for: .seconds(60)) } catch { return }
        guard state.id == id, isRecording, let startedAt else { return }
        guard let context, (try? SystemCaptureJournal.live().generationIsActive(context)) == true else { interrupt("Open Tormie to continue under your current account. The original is kept on this device."); return }
        await observed.update(ActivityContent(state: .init(phase: "recording", startedAt: startedAt), staleDate: Date().addingTimeInterval(90)))
      }
    }
  }
  func finish(id: UUID) async throws {
    if state.id == id, state.phase == .finishing { return }
    guard let expected = context, let draft = activeDraft,
      try SystemCaptureJournal.live().currentContext() == expected,
      state.claimFinish(id: id, account: expected.account) else { throw SystemRecordingError.inactive }
    stopAudio()
    CaptureMicrophoneGate.release(id)
    do {
      try storage.ready(draft)
      try await stage(draft, context: expected)
      if state.completeFinish(id: id, account: expected.account) {
        activeDraft = nil; context = nil
        notice = "Saved on this device. Waiting to sync."
        endActivity(phase: "saved"); reloadDrafts()
      }
      NotificationCenter.default.post(name: .tormieSystemCapture, object: nil)
    } catch {
      if state.completeFinish(id: id, account: expected.account) {
        activeDraft = nil; context = nil
        self.error = "The original is kept on this device. Open saved recordings to retry."
        endActivity(phase: "draft"); reloadDrafts()
      }
      throw error
    }
  }
  private func stage(_ draft: SystemRecordingDraft, context: SystemCaptureContext) async throws {
    guard draft.account == context.account else { throw SystemCaptureError.signIn }
    let journal = try SystemCaptureJournal.live(), url = storage.audioURL(draft)
    _ = try await Task.detached(priority: .userInitiated) {
      try journal.stage(id: draft.id, context: context, text: "", channel: "voice",
        files: [.init(url: url, filename: draft.id.uuidString.lowercased() + ".m4a", mime: "audio/mp4")], capturedAt: draft.createdAt, timezone: draft.timezone)
    }.value
    guard try journal.currentContext() == context else { throw SystemCaptureError.signIn }
    try storage.markStaged(draft)
  }
  func saveOriginal(_ draft: SystemRecordingDraft) async {
    guard !savingDraft, !isActive else { return }
    savingDraft = true; defer { savingDraft = false }
    do {
      let current = try SystemCaptureJournal.live().currentContext()
      try await stage(draft, context: current)
      notice = "Saved on this device. Waiting to sync."; error = nil; reloadDrafts()
      NotificationCenter.default.post(name: .tormieSystemCapture, object: nil)
    } catch { self.error = error.localizedDescription }
  }
  func reloadDrafts() {
    guard let current = try? SystemCaptureJournal.live().currentContext() else { drafts = []; return }
    do { drafts = try storage.recover(account: current.account).filter { $0.id != state.id } }
    catch { self.error = "Saved recordings could not be listed. Their originals have not been removed." }
  }
  func accountWillChange() {
    interrupt(nil)
    drafts = []; error = nil; notice = nil
  }
  func cancelPendingStart(requestID: UUID) {
    if state.phase == .preparing, startRequestID == requestID { interrupt(nil) }
  }
  private func stopAudio() {
    recorder?.stop(); recorder = nil
    if audioSessionActive {
      try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
      audioSessionActive = false
    }
  }
  private func interrupt(_ message: String?) {
    guard isActive else { return }
    let id = state.id, draft = activeDraft
    stopAudio()
    if let id { CaptureMicrophoneGate.release(id) }
    if let draft { try? storage.ready(draft) }
    state.end(); activeDraft = nil; context = nil; startRequestID = nil
    if let message { error = message }
    endActivity(phase: "draft"); reloadDrafts()
  }
  private func endActivity(phase: String) {
    activityTask?.cancel(); heartbeatTask?.cancel(); activityTask = nil; heartbeatTask = nil
    let ending = activity; activity = nil
    let start = startedAt ?? .now; startedAt = nil
    Task { await ending?.end(ActivityContent(state: .init(phase: phase, startedAt: start, endedAt: .now), staleDate: nil), dismissalPolicy: .after(Date().addingTimeInterval(15))) }
  }
  nonisolated func audioRecorderDidFinishRecording(_ recorder: AVAudioRecorder, successfully flag: Bool) {
    Task { @MainActor in
      guard self.recorder === recorder, state.phase != .finishing else { return }
      interrupt(flag ? "Recording reached its one-hour limit. The original is kept on this device." : "Recording stopped. The original is kept on this device.")
    }
  }
  nonisolated func audioRecorderEncodeErrorDidOccur(_ recorder: AVAudioRecorder, error: Error?) {
    Task { @MainActor in if self.recorder === recorder { interrupt("Recording stopped after an audio error. The original is kept on this device.") } }
  }
}
