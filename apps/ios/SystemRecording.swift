import ActivityKit
import AVFoundation
import Foundation
import Observation
import UIKit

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

struct SystemRecordingDelivery {
  var writingTarget: WritingRecordingTarget? = nil
  let save: @MainActor (SystemRecordingDraft, URL, TimeInterval, ChatTranscript?, Bool) async -> Bool
}

struct SystemRecordingResult: Identifiable {
  var draft: SystemRecordingDraft
  let duration: TimeInterval
  let destination: SystemRecordingDestination
  var transcript: String? = nil
  var isSaved = true
  var needsReviewCheckpoint = false
  var allowsTranscriptionOnSave = false
  var id: UUID { draft.id }
}

@MainActor @Observable final class SystemRecordingCoordinator: NSObject {
  static let shared = SystemRecordingCoordinator()
  private(set) var state = SystemRecordingState()
  private(set) var startedAt: Date?
  private(set) var pausedElapsed: TimeInterval = 0
  private(set) var destination: SystemRecordingDestination = .notes
  private(set) var result: SystemRecordingResult?
  private(set) var hasLiveActivity = false
  private(set) var drafts: [SystemRecordingDraft] = []
  private(set) var unreadableDrafts = 0
  private(set) var draftScanFailed = false
  var hasDraftsToReview: Bool { !drafts.isEmpty || unreadableDrafts > 0 || draftScanFailed }
  @ObservationIgnored private var scanning: (context: SystemCaptureContext, id: UUID)?
  var error: String?
  var notice: String?
  var language: InterfaceLanguage = .english
  private(set) var savingDraft = false
  func localizedError(_ error: Error) -> String {
    if let recordingError = error as? SystemRecordingError {
      switch recordingError {
      case .microphone: return language.text(.iosSysRecMicrophone)
      case .activity: return language.text(.iosSysRecActivity)
      case .busy: return language.text(.iosSysRecBusy)
      case .inactive: return language.text(.iosSysRecInactive)
      case .failed: return language.text(.iosSysRecFailed)
      }
    }
    if let workspaceError = error as? WorkspaceError { return workspaceError.localizedMessage(language) }
    return error.localizedDescription
  }
  var isActive: Bool { state.phase != .idle }
  var writingTarget: WritingRecordingTarget? {
    if isActive { return delivery?.writingTarget }
    if result?.isSaved == false { return reviewDelivery?.writingTarget }
    return nil
  }
  var isRecording: Bool { state.phase == .recording }
  private let devicePreview = DeviceCaptionPreview()
  private(set) var captionSource = RecordingCaptionSource.off
  private(set) var cloudInterrupted = false
  private var captions = RecordingCaptionText()
  private var continuousStream = false
  private var deviceOnlyTake = false
  var preview: String { LiveCaptionWindow.continued(prefix: captions.words, stream: devicePreview.text) }
  var deviceUnavailable: Bool { devicePreview.unavailable }
  @ObservationIgnored private weak var captionStore: WorkspaceStore?
  @ObservationIgnored private weak var recoveryStore: WorkspaceStore?
  @ObservationIgnored private var captionSession: LiveCaptionSession?
  @ObservationIgnored private var captionTask: Task<Void, Never>?
  @ObservationIgnored private let captionClientID = UUID()
  @ObservationIgnored private var captionSequence = 0
  var isPaused: Bool { state.phase == .paused }
  var elapsedSeconds: TimeInterval { state.phase == .paused ? pausedElapsed : clock.elapsed(at: ProcessInfo.processInfo.systemUptime) }
  @ObservationIgnored private var clock = SystemRecordingClock()
  @ObservationIgnored private var delivery: SystemRecordingDelivery?
  @ObservationIgnored private var reviewDelivery: SystemRecordingDelivery?
  @ObservationIgnored private var reviewContext: SystemCaptureContext?
  @ObservationIgnored private let storage = SystemRecordingDraftStore()
  @ObservationIgnored private var recorder: AVAudioEngine?
  @ObservationIgnored private var sink: VoiceAudioSink?
  @ObservationIgnored private var recordingMonitor: Task<Void, Never>?
  @ObservationIgnored private var inputEvents: VoiceInputEvents?
  @ObservationIgnored private var inputProgress = VoiceInputProgress(at: 0)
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
    for notification in [UIApplication.protectedDataDidBecomeAvailableNotification, UIApplication.didBecomeActiveNotification] {
      observers.append(NotificationCenter.default.addObserver(forName: notification, object: nil, queue: .main) { [weak self] _ in
        Task { @MainActor in await self?.resumeAfterUnlock() }
      })
    }
    observers.append(NotificationCenter.default.addObserver(forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main) { [weak self] _ in
      Task { @MainActor in
        guard let self, !self.hasLiveActivity, let id = self.state.id, self.isRecording || self.isPaused else { return }
        try? await self.finish(id: id, forReview: true)
      }
    })
  }
  deinit { for observer in observers { NotificationCenter.default.removeObserver(observer) } }

  @discardableResult func start(allowPermissionRequest: Bool = false, requestID: UUID? = nil,
    destination: SystemRecordingDestination = .notes,
    delivery: SystemRecordingDelivery? = nil, captionStore: WorkspaceStore? = nil) async throws -> UUID {
    try Task.checkCancellation()
    let journal = try SystemCaptureJournal.live(), expected = try journal.currentContext()
    if destination == .writing {
      guard let target = delivery?.writingTarget, let captionStore, target == captionStore.writingRecordingTarget,
        target.owner.origin == expected.account.origin, target.owner.userID == expected.account.userID else {
        throw SystemRecordingError.inactive
      }
      recoveryStore = captionStore
      captionStore.currentWritingRecorder = { [weak self] in self?.writingTarget }
    }
    if let id = state.id, state.account == expected.account, isRecording || isPaused {
      if destination == .writing && delivery?.writingTarget != writingTarget { throw SystemRecordingError.busy }
      return id
    }
    guard !isActive, !savingDraft, result?.isSaved != false else { throw SystemRecordingError.busy }
    let activitiesEnabled = ActivityAuthorizationInfo().areActivitiesEnabled
    guard activitiesEnabled || allowPermissionRequest else { throw SystemRecordingError.activity }
    let draft = try storage.begin(account: expected.account)
    guard state.begin(id: draft.id, account: draft.account), CaptureMicrophoneGate.acquire(draft.id) else { state.end(); throw SystemRecordingError.busy }
    context = expected; activeDraft = draft; startRequestID = requestID; error = nil; notice = nil
    self.delivery = delivery; self.destination = destination; result = nil
    pausedElapsed = 0; clock = SystemRecordingClock()
    do {
      if AVAudioApplication.shared.recordPermission != .granted {
        guard allowPermissionRequest, await AVAudioApplication.requestRecordPermission() else { throw SystemRecordingError.microphone }
      }
      try Task.checkCancellation()
      guard state.id == draft.id, try journal.currentContext() == expected else { throw SystemCaptureError.signIn }
      let now = Date()
      if activitiesEnabled {
        do {
          activity = try Activity.request(attributes: RecordingActivityAttributes(sessionID: draft.id.uuidString),
            content: ActivityContent(state: .init(phase: "preparing", startedAt: now, destination: destination),
              staleDate: now.addingTimeInterval(90)), pushType: nil)
        } catch where allowPermissionRequest { activity = nil }
      }
      hasLiveActivity = activity != nil
      NotificationCenter.default.post(name: .tormiePauseChatAudio, object: nil)
      try AVAudioSession.sharedInstance().setCategory(.record, mode: .default)
      try AVAudioSession.sharedInstance().setActive(true)
      audioSessionActive = true
      let (next, writer) = try VoiceAudioSink.start(at: storage.audioURL(draft), whileLocked: true)
      recorder = next; sink = writer
      guard state.started(id: draft.id) else { throw SystemRecordingError.inactive }
      self.captionStore = captionStore
      let defaults = UserDefaults.standard
      captionSource = captionStore == nil ? (DeviceCaptionPreview.enabled ? .device : .off)
        : RecordingCaptionSource.initial(authorized: canStream,
            cloudPreference: defaults.object(forKey: "tormie.voice.live-captions.doubao") as? Bool,
            devicePreference: defaults.object(forKey: "tormie.voice.device-preview") as? Bool)
      continuousStream = captionSource == .doubao
      deviceOnlyTake = captionSource.deviceOnly(
        explicitDevicePreference: defaults.object(forKey: "tormie.voice.device-preview") as? Bool)
      beginCaptions()
      observeAudio(id: draft.id)
      startedAt = .now
      clock.resume(at: ProcessInfo.processInfo.systemUptime)
      FinishedVoiceRecording.prepareOnDeviceModel()
      if let activity { observe(activity, id: draft.id) }
      await publishActivity()
      // Once audio starts, closing the presenting task must not stop it.
      // Explicit finish, account changes and audio interruptions still do.
      guard state.id == draft.id, journal.generationIsActive(expected) else { throw SystemRecordingError.inactive }
      return draft.id
    } catch {
      if state.id == draft.id { interrupt(localizedError(error)) }
      CaptureMicrophoneGate.release(draft.id)
      throw error
    }
  }
  func microphoneLevel() -> Double { isRecording ? sink?.level ?? 0 : 0 }
  var canStream: Bool {
    guard let store = captionStore, let owner = store.identity, let account = state.account,
      owner.userID == account.userID, owner.origin == account.origin,
      store.session?.user.id == owner.userID, store.canUseLiveCaptions,
      store.config?.voice?.provider == "doubao" else { return false }
    return store.client != nil
  }

  func selectCaptions(_ source: RecordingCaptionSource) {
    guard isRecording || isPaused, source != .doubao || canStream else { return }
    endCaptions()
    captionSource = source
    cloudInterrupted = false
    let defaults = UserDefaults.standard
    if source == .device { deviceOnlyTake = true }
    if source == .doubao { deviceOnlyTake = false }
    if canStream || source == .device { defaults.set(source == .doubao, forKey: "tormie.voice.live-captions.doubao") }
    defaults.set(source == .device, forKey: "tormie.voice.device-preview")
    if isRecording { beginCaptions() }
  }

  private func endCaptions() {
    continuousStream = false
    if !devicePreview.text.isEmpty {
      let segment = captions.begin()
      captions.receive(devicePreview.text, from: segment)
    }
    captions.end()
    devicePreview.stop()
    captionTask?.cancel(); captionTask = nil
    captionSession?.cancel(); captionSession = nil
    sink?.endCaptions()
  }

  private func beginCaptions() {
    guard isRecording, let recorder, let sink else { return }
    cloudInterrupted = false
    let format = recorder.inputNode.outputFormat(forBus: 0)
    switch captionSource {
    case .off: return
    case .device: devicePreview.start(sink: sink, format: format)
    case .doubao:
      guard canStream, let owner = captionStore?.identity, let client = captionStore?.client,
        let context, (try? SystemCaptureJournal.live().currentContext()) == context else {
        cloudInterrupted = true; return
      }
      let buffer = LivePCMQueue(initialDelaySeconds: FinishedVoiceRecording.minimumDurationWithoutText)
      guard sink.setCaptions(buffer, format: format) else { cloudInterrupted = true; return }
      captionSequence += 1
      do {
        let socket = try client.liveCaptionSocket(owner: owner, clientID: captionClientID, attempt: captionSequence)
        let session = LiveCaptionSession(socket: socket, buffer: buffer)
        let segment = captions.begin()
        captionSession = session
        captionTask = Task { [weak self] in
          do {
            try await session.run { @MainActor [weak self] words in
              guard let self, self.captionSession === session, self.isRecording, self.canStream else { return }
              self.captions.receive(words, from: segment)
            }
          } catch { /* Disconnection and a closed queue both stop only the preview. */ }
          guard let self, self.captionSession === session else { return }
          self.endCaptions()
          self.cloudInterrupted = true
        }
      } catch {
        sink.endCaptions()
        cloudInterrupted = true
      }
    }
  }
  // The engine has no AVAudioRecorder deadline or failure delegate. Observe the
  // active take only, including sessions started without a Live Activity.
  private func observeAudio(id: UUID) {
    guard let writer = sink else { return }
    inputProgress = VoiceInputProgress(at: ProcessInfo.processInfo.systemUptime)
    inputEvents = VoiceInputEvents(writer: writer) { [weak self] reason in
      guard let self, self.state.id == id else { return }
      self.interrupt(self.language.text((self.sink?.writtenFrames ?? 0) > 0 ? reason : .iosRecStartFailed))
    }
    recordingMonitor = Task { [weak self] in
      while !Task.isCancelled {
        do { try await Task.sleep(for: .milliseconds(250)) } catch { return }
        guard let self, state.id == id else { return }
        if isPaused, sink?.failed == true { interrupt(language.text(.iosRecInterrupted)); return }
        guard isRecording else { continue }
        if captionSession != nil && !canStream {
          endCaptions()
          captionSource = .off
        }
        guard let sink, !sink.failed, recorder?.isRunning == true,
          inputProgress.receiving(sink.writtenFrames, at: ProcessInfo.processInfo.systemUptime) else {
          interrupt(language.text((self.sink?.writtenFrames ?? 0) > 0 ? .iosRecInputStopped : .iosRecStartFailed))
          return
        }
        if elapsedSeconds >= SystemRecordingState.maximumDuration {
          interrupt(language.text(.iosSysRecOneHour))
          return
        }
      }
    }
  }
  func togglePause() throws {
    guard let id = state.id, let recorder, let context,
      try SystemCaptureJournal.live().currentContext() == context else { throw SystemRecordingError.inactive }
    let now = ProcessInfo.processInfo.systemUptime
    guard let sink, !sink.failed,
      !isRecording || (recorder.isRunning && inputProgress.receiving(sink.writtenFrames, at: now)) else {
      interrupt(language.text(.iosRecInputStopped))
      throw SystemRecordingError.failed
    }
    if state.pause(id: id) {
      recorder.pause(); endCaptions(); clock.pause(at: now); pausedElapsed = clock.accumulated
    } else if isPaused {
      let remaining = SystemRecordingState.maximumDuration - clock.accumulated
      guard remaining > 0 else { throw SystemRecordingError.failed }
      try recorder.start()
      guard state.resume(id: id) else { recorder.pause(); throw SystemRecordingError.inactive }
      inputProgress = VoiceInputProgress(at: ProcessInfo.processInfo.systemUptime, frames: sink.writtenFrames)
      startedAt = Date().addingTimeInterval(-clock.accumulated)
      clock.resume(at: now)
      beginCaptions()
    }
    Task { await publishActivity() }
  }
  private func publishActivity() async {
    guard let activity, let startedAt, isRecording || isPaused else { return }
    await activity.update(ActivityContent(state: .init(phase: isPaused ? "paused" : "recording", startedAt: startedAt,
      elapsed: isPaused ? pausedElapsed : nil, destination: destination), staleDate: Date().addingTimeInterval(90)))
  }
  private func observe(_ observed: Activity<RecordingActivityAttributes>, id: UUID) {
    activityTask?.cancel()
    activityTask = Task {
      for await status in observed.activityStateUpdates {
        guard !Task.isCancelled, state.id == id, activity?.id == observed.id else { return }
        if status == .dismissed || status == .ended {
          if state.phase != .finishing { interrupt(language.text(.iosSysRecActivityEnded)) }
          return
        }
      }
    }
    heartbeatTask?.cancel()
    heartbeatTask = Task {
      while !Task.isCancelled {
        do { try await Task.sleep(for: .seconds(60)) } catch { return }
        guard state.id == id, isRecording || isPaused else { return }
        guard let context, (try? SystemCaptureJournal.live().generationIsActive(context)) == true else { interrupt(language.text(.iosSysRecAccount)); return }
        await publishActivity()
      }
    }
  }
  func finish(id: UUID, forReview: Bool = false) async throws {
    if state.id == id, state.phase == .finishing { return }
    let paused = isPaused
    // Closing the microphone must not require opening a protected manifest.
    guard let expected = context, let draft = activeDraft, draft.id == id, draft.account == expected.account,
      state.claimFinish(id: id, account: expected.account) else { throw SystemRecordingError.inactive }
    clock.pause(at: ProcessInfo.processInfo.systemUptime)
    let accountAllows = captionStore?.shouldTranscribeNewVoice ??
      SystemCaptureBridge.shared.canRequestTranscription(expected)
    var request = SystemRecordingFinish(id: id, context: expected, forReview: forReview,
      preview: preview, usedCloud: captionSource == .doubao, deviceOnly: deviceOnlyTake,
      requested: WorkspaceStore.storedVoiceTranscriptionPreference, accountAllows: accountAllows)
    let stream = continuousStream && canStream && sink?.failed == false ? captionSession : nil
    if stream != nil, let ownerStore = captionStore, let epoch = ownerStore.connectionOwnerEpoch {
      request.bindCaptionOwner(ownerStore) { store in
        guard WorkspaceSessionAccess(store: store, epoch: epoch).isCurrent, let owner = store.identity,
          owner.userID == expected.account.userID, owner.origin == expected.account.origin else { return false }
        return store.canUseLiveCaptions && store.config?.voice?.provider == "doubao"
      }
    }
    if stream != nil {
      sink?.detachCaptions()
      captionTask = nil; captionSession = nil
    }
    // Read the writer after the last tap has drained, even if a pause or
    // Finish intent beat the first hardware monitor tick.
    let running = recorder?.isRunning == true
    let writer = sink
    let closed = stopAudio()
    let frames = writer?.writtenFrames ?? 0
    guard closed, paused || (running && inputProgress.receiving(frames, at: ProcessInfo.processInfo.systemUptime)) else {
      stream?.cancel()
      interrupt(language.text(frames > 0 ? .iosRecInterrupted : .iosRecStartFailed), cancelFinish: true)
      throw SystemRecordingError.failed
    }
    CaptureMicrophoneGate.release(id)
    request.recordClosedSize((try? storage.measured(draft))?.finishedBytes)
    try await finishStopped(request, draft: draft, stream: stream)
  }

  private func deferWhileLocked(_ request: SystemRecordingFinish) -> Bool {
    guard !UIApplication.shared.isProtectedDataAvailable, context == request.context,
      state.waitForUnlock(request) else { return false }
    endActivity(phase: "draft")
    return true
  }

  private func resumeAfterUnlock() async {
    guard UIApplication.shared.isProtectedDataAvailable else { return }
    // A call or route change can leave a closed original without a pending
    // finish request. Discover it even when there is nothing to auto-resume.
    SystemCaptureBridge.shared.discoverRecordings()
    guard state.waitingForUnlock != nil else { return }
    let current = try? SystemCaptureJournal.live().currentContext()
    guard let draft = activeDraft, draft.id == state.id, draft.account == state.account,
      current == context, let request = state.takeAfterUnlock(current: current) else {
      interrupt(language.text(.iosSysRecAccount), cancelFinish: true)
      return
    }
    // The interrupted stream is gone. Reinspect the closed original and never
    // substitute a partial preview for the missing final transcript.
    try? await finishStopped(request, draft: draft, stream: nil)
  }

  private func finishStopped(_ request: SystemRecordingFinish, draft: SystemRecordingDraft,
    stream: LiveCaptionSession?) async throws {
    defer { stream?.cancel() }
    let id = request.id, expected = request.context
    let forReview = request.forReview, preview = request.preview, usedCloud = request.usedCloud
    let allowsFileTranscription = request.allowsFileTranscription
    var request = request
    var draft = draft
    do {
      if deferWhileLocked(request) { return }
      if !request.handedOff {
        draft = try storage.measured(draft, expecting: request.finishedBytes)
        request.finishedBytes = draft.finishedBytes
      }
      if !request.handedOff, request.sealed?.streamFinal == true, request.permittedFinal == nil {
        request.sealed = nil
      }
      if request.sealed != nil {
        try await handoffStopped(&request, draft: draft)
        return
      }
      if let activity, let startedAt {
        await activity.update(ActivityContent(state: .init(phase: "saving", startedAt: startedAt,
          elapsed: clock.accumulated, destination: destination), staleDate: nil))
      }
      if deferWhileLocked(request) { return }
      guard state.id == id, try SystemCaptureJournal.live().currentContext() == expected else { throw SystemRecordingError.inactive }
      // Review writes the measured duration and transcript together below.
      // The protected recording manifest already exists from before capture.
      if !forReview { try storage.ready(draft) }
      let original = storage.audioURL(draft)
      let inspection = await FinishedVoiceRecording.inspect(original)
      if let received = await stream?.finishTranscript(), !received.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
        request.terminalCaption = received
      }
      if deferWhileLocked(request) { return }
      let final = request.permittedFinal
      let lostPermission = request.terminalCaption != nil && final == nil
      let admission: FinishedVoiceRecording = lostPermission ? .needsReview :
        inspection.preservingCaptions(final: request.terminalCaption, preview: preview)
      guard state.id == id, try SystemCaptureJournal.live().currentContext() == expected else { throw SystemRecordingError.inactive }
      if forReview {
        let duration: TimeInterval
        var ready = draft
        if case let .ready(measured, words) = admission {
          duration = measured
          ready.prepareReview(duration: measured, terminal: final, continuous: final != nil,
            localText: usedCloud ? nil : words, provisional: preview)
        } else {
          duration = clock.accumulated
          ready.prepareReview(duration: duration, terminal: final, continuous: final != nil,
            localText: nil, provisional: preview)
        }
        let checkpoint = try storage.checkpointForReview(ready)
        if state.completeFinish(id: id, account: expected.account) {
          result = SystemRecordingResult(draft: ready, duration: duration, destination: destination,
            transcript: ready.voice?.onDeviceText, isSaved: false,
            needsReviewCheckpoint: checkpoint == .needsSpace,
            allowsTranscriptionOnSave: delivery != nil && allowsFileTranscription && request.terminalCaption == nil)
          reviewDelivery = delivery; reviewContext = expected
          activeDraft = nil; context = nil; delivery = nil; error = nil; notice = nil
          endActivity(phase: "draft"); reloadDrafts()
        }
        return
      }
      guard case let .ready(duration, localText) = admission else {
        let empty = admission == .noWords
        if empty { try storage.discardEmptyRecording(draft) }
        else if final != nil || !preview.isEmpty {
          var saved = draft
          saved.prepareReview(duration: clock.accumulated, terminal: final, continuous: final != nil,
            localText: nil, provisional: preview)
          _ = try storage.checkpointForReview(saved)
        }
        if state.completeFinish(id: id, account: expected.account) {
          activeDraft = nil; context = nil; delivery = nil
          notice = empty ? language.text(.iosRecSkipped) : language.text(.iosRecCheckFailed)
          endActivity(phase: empty ? "discarded" : "draft"); reloadDrafts()
        }
        return
      }
      request.seal(duration: duration, text: final ?? localText, streamFinal: final != nil)
      try await handoffStopped(&request, draft: draft)
    } catch {
      // A second lock may interrupt either side of the durable handoff.
      if deferWhileLocked(request) { return }
      if state.completeFinish(id: id, account: expected.account) {
        activeDraft = nil; context = nil; delivery = nil
        self.error = language.text(.iosSysRecKept)
        endActivity(phase: "draft"); reloadDrafts()
      }
      throw error
    }
  }
  private func handoffStopped(_ request: inout SystemRecordingFinish, draft: SystemRecordingDraft) async throws {
    let expected = request.context
    guard state.id == request.id, context == expected, let voice = request.sealed,
      try SystemCaptureJournal.live().currentContext() == expected else { throw SystemRecordingError.inactive }
    if !request.handedOff {
      guard destination != .writing || delivery?.writingTarget != nil else { throw SystemRecordingError.inactive }
      if let delivery {
        let transcript = voice.onDeviceText.map { ChatTranscript(text: $0, provider: voice.provider) }
        guard await delivery.save(draft, storage.audioURL(draft), voice.duration, transcript, voice.transcribe)
          else { throw SystemRecordingError.failed }
      } else {
        let current = SystemCaptureBridge.shared.canRequestTranscription(expected)
        let approved = current ? voice : voice.withoutAutomaticTranscription
        request.sealed = approved
        try storage.ready(draft, voice: approved)
        try await publish(draft, context: expected, voice: approved, recovering: true)
      }
      request.handedOff = true
    }
    // Once an outbox or chat draft owns the original, a retry can only finish
    // marking this local draft. It cannot upload or attach the recording twice.
    guard state.id == request.id, context == expected,
      try SystemCaptureJournal.live().currentContext() == expected else { throw SystemRecordingError.inactive }
    try retireManifest(draft)
    if state.completeFinish(id: request.id, account: expected.account) {
      result = SystemRecordingResult(draft: draft, duration: voice.duration,
        destination: destination, transcript: voice.onDeviceText)
      activeDraft = nil; context = nil; delivery = nil; error = nil
      notice = destination == .notes ? language.text(.captureLocal) : language.text(.iosSysRecAttached)
      endActivity(phase: "saved"); reloadDrafts()
      NotificationCenter.default.post(name: .tormieSystemCapture, object: nil)
    }
  }
  private func claimedByWriter(_ draft: SystemRecordingDraft) -> Bool {
    recoveryStore?.ownsWritingRecording(draft.id, origin: draft.account.origin, userID: draft.account.userID) == true
  }
  private func retireManifest(_ draft: SystemRecordingDraft) throws {
    try storage.markStaged(draft)
    recoveryStore?.finishWritingRecordingClaim(draft.id, origin: draft.account.origin, userID: draft.account.userID)
  }
  func openDraft(_ draft: SystemRecordingDraft) {
    guard !claimedByWriter(draft) else { reloadDrafts(); return }
    guard !isActive, !savingDraft, result?.isSaved != false, drafts.contains(where: { $0.id == draft.id }),
      let expected = try? SystemCaptureJournal.live().currentContext(), expected.account == draft.account else { return }
    let file = try? AVAudioFile(forReading: storage.audioURL(draft))
    let duration = draft.voice?.duration ?? file.map { Double($0.length) / $0.processingFormat.sampleRate } ?? 0
    reviewContext = expected; reviewDelivery = nil; error = nil; notice = nil
    result = .init(draft: draft, duration: duration, destination: .notes, transcript: draft.voice?.onDeviceText, isSaved: false)
  }
  func updateDraftTranscript(_ words: String, id: UUID) throws {
    guard var review = result, review.id == id, !review.isSaved, !savingDraft,
      let reviewContext, try SystemCaptureJournal.live().currentContext() == reviewContext,
      words.utf8.count <= 256_000 else { throw SystemRecordingError.inactive }
    review.draft.phase = "ready"
    review.draft.review(words, duration: review.duration)
    try storage.ready(review.draft)
    review.needsReviewCheckpoint = false
    review.transcript = review.draft.voice?.onDeviceText
    result = review
    if let index = drafts.firstIndex(where: { $0.id == id }) { drafts[index] = review.draft }
  }
  func saveReview(id: UUID, transcribe: Bool = false) async {
    guard var review = result, review.id == id, !review.isSaved, !savingDraft,
      let expected = reviewContext, (try? SystemCaptureJournal.live().currentContext()) == expected else { return }
    savingDraft = true; error = nil
    defer { savingDraft = false }
    do {
      if review.needsReviewCheckpoint {
        try storage.ready(review.draft)
        review.needsReviewCheckpoint = false
        result = review
      }
      guard review.destination != .writing || reviewDelivery?.writingTarget != nil else { throw SystemRecordingError.inactive }
      if let reviewDelivery {
        let transcript = review.transcript.map { ChatTranscript(text: $0, provider: review.draft.voice?.provider ?? FinishedVoiceRecording.transcriptProvider) }
        guard await reviewDelivery.save(review.draft, storage.audioURL(review.draft), review.duration, transcript,
          review.draft.shouldTranscribeOnSave(fresh: review.allowsTranscriptionOnSave, requested: transcribe) && transcript == nil) else {
          throw SystemRecordingError.failed
        }
        try? retireManifest(review.draft)
      } else {
        guard !claimedByWriter(review.draft) else { throw SystemRecordingError.inactive }
        let voice = review.duration > 0
          ? SystemVoiceCapture(duration: review.duration, onDeviceText: review.transcript, transcribe: false, reviewed: review.draft.voice?.reviewed, streamFinal: review.draft.voice?.streamFinal) : nil
        try await stage(review.draft, context: expected, voice: voice, recovering: true)
      }
      guard result?.id == id, reviewContext == expected else { return }
      review.isSaved = true; result = review
      reviewContext = nil; reviewDelivery = nil
      reloadDrafts()
      NotificationCenter.default.post(name: .tormieSystemCapture, object: nil)
    } catch {
      if result?.id == id, reviewContext == expected {
        self.error = language.text(SystemRecordingDraftStore.isOutOfSpace(error) ? .iosRecNoSpace : .iosSysRecStillHere)
      }
    }
  }
  func discard(id: UUID) -> Bool {
    guard !savingDraft, let expected = try? SystemCaptureJournal.live().currentContext() else { return false }
    let active = state.id == id && (isRecording || isPaused)
    let review = result?.id == id && result?.isSaved == false ? result?.draft : nil
    guard let draft = (active ? activeDraft : review ?? drafts.first(where: { $0.id == id })),
      draft.account == expected.account else { return false }
    if active {
      stopAudio(); clock.pause(at: ProcessInfo.processInfo.systemUptime)
      CaptureMicrophoneGate.release(id)
      state.end(); activeDraft = nil; context = nil; delivery = nil
      endActivity(phase: "discarded")
    }
    do {
      try storage.discard(draft)
      if review != nil { result = nil; reviewContext = nil; reviewDelivery = nil }
      error = nil; notice = language.text(.iosSysRecDiscarded)
      reloadDrafts()
      return true
    } catch {
      self.error = language.text(.iosSysRecDiscardFailed)
      reloadDrafts()
      return false
    }
  }
  func originalURL(_ draft: SystemRecordingDraft) -> URL? {
    guard (try? SystemCaptureJournal.live().currentContext().account) == draft.account else { return nil }
    let url = storage.audioURL(draft)
    guard let info = try? url.resourceValues(forKeys: [.isRegularFileKey, .isSymbolicLinkKey, .fileSizeKey]),
      info.isRegularFile == true, info.isSymbolicLink != true, (info.fileSize ?? 0) > 0 else { return nil }
    return url
  }
  private func stage(_ draft: SystemRecordingDraft, context: SystemCaptureContext,
    voice: SystemVoiceCapture?, recovering: Bool = false) async throws {
    try await publish(draft, context: context, voice: voice, recovering: recovering)
    guard try SystemCaptureJournal.live().currentContext() == context else { throw SystemCaptureError.signIn }
    try storage.markStaged(draft)
  }
  private func publish(_ draft: SystemRecordingDraft, context: SystemCaptureContext,
    voice: SystemVoiceCapture?, recovering: Bool) async throws {
    guard draft.account == context.account else { throw SystemCaptureError.signIn }
    let journal = try SystemCaptureJournal.live(), url = storage.audioURL(draft)
    _ = try await Task.detached(priority: .userInitiated) {
      try journal.stage(id: draft.id, context: context, text: voice?.onDeviceText ?? "", channel: "voice",
        files: [.init(url: url, filename: draft.id.uuidString.lowercased() + ".m4a", mime: "audio/mp4", recordingBytes: draft.finishedBytes)],
        capturedAt: draft.createdAt, timezone: draft.timezone, voice: voice, recoveringVoice: recovering)
    }.value
  }
  func discoverDrafts(in expected: SystemCaptureContext, store: WorkspaceStore, isCurrent: @escaping @MainActor () -> Bool) {
    guard isCurrent() else { return }
    recoveryStore = store
    guard scanning?.context != expected else { return }
    let request = UUID(), storage = storage
    scanning = (expected, request)
    Task { [weak self] in
      let result = await Task.detached(priority: .utility) {
        try storage.inspect(account: expected.account)
      }.result
      // A more recent save, discard, owner transition or explicit reload
      // supersedes this directory snapshot, even for the same account.
      guard let self, self.scanning?.id == request else { return }
      self.scanning = nil
      guard isCurrent() else { return }
      self.publishDrafts(result)
    }
  }
  func reloadDrafts(store: WorkspaceStore? = nil) {
    if let store { recoveryStore = store }
    scanning = nil
    guard UIApplication.shared.isProtectedDataAvailable else { return }
    guard let current = try? SystemCaptureJournal.live().currentContext() else {
      drafts = []; unreadableDrafts = 0; draftScanFailed = false; return
    }
    publishDrafts(Result { try storage.inspect(account: current.account) })
  }
  private func publishDrafts(_ result: Result<(drafts: [SystemRecordingDraft], unreadable: Int), Error>) {
    switch result {
    case .success(let scan):
      draftScanFailed = false
      drafts = storage.unclaimedDrafts(scan.drafts, active: state.id,
        claimed: { claimedByWriter($0) }, retire: { draft in
          // Never retire on the strength of an in-flight writer snapshot.
          if !savingDraft && !isActive { try? retireManifest(draft) }
        })
      unreadableDrafts = scan.unreadable
      if error == language.text(.iosSysRecListFailed) { error = nil }
    case .failure:
      // Keep a way to retry the scan when the directory itself is unavailable.
      drafts = []; unreadableDrafts = 0; draftScanFailed = true
      self.error = language.text(.iosSysRecListFailed)
    }
  }
  func accountWillChange() {
    interrupt(nil, cancelFinish: true)
    recoveryStore = nil
    scanning = nil
    draftScanFailed = false
    unreadableDrafts = 0
    drafts = []; result = nil; reviewDelivery = nil; reviewContext = nil; error = nil; notice = nil
  }
  func cancelPendingStart(requestID: UUID) {
    if state.phase == .preparing, startRequestID == requestID { interrupt(nil) }
  }
  @discardableResult private func stopAudio() -> Bool {
    recordingMonitor?.cancel(); recordingMonitor = nil
    inputEvents = nil
    endCaptions()
    captionStore = nil; captionSource = .off; cloudInterrupted = false
    captions = RecordingCaptionText()
    recorder?.stop(); recorder?.inputNode.removeTap(onBus: 0); recorder = nil
    let closed = sink?.close() == true
    sink = nil
    if audioSessionActive {
      try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
      audioSessionActive = false
    }
    return closed
  }
  private func interrupt(_ message: String?, cancelFinish: Bool = false) {
    guard isActive, state.phase != .finishing || cancelFinish else { return }
    let id = state.id, draft = activeDraft
    stopAudio()
    if let id { CaptureMicrophoneGate.release(id) }
    if let draft { try? storage.ready(draft) }
    clock.pause(at: ProcessInfo.processInfo.systemUptime)
    state.end(); activeDraft = nil; context = nil; startRequestID = nil; delivery = nil
    if let message { error = message }
    endActivity(phase: "draft"); reloadDrafts()
  }
  private func endActivity(phase: String) {
    activityTask?.cancel(); heartbeatTask?.cancel(); activityTask = nil; heartbeatTask = nil
    let ending = activity; activity = nil
    hasLiveActivity = false
    let start = startedAt ?? .now; startedAt = nil
    let final = RecordingActivityAttributes.ContentState(phase: phase, startedAt: start, endedAt: .now,
      elapsed: clock.accumulated, destination: destination)
    Task { await ending?.end(ActivityContent(state: final, staleDate: nil), dismissalPolicy: .after(Date().addingTimeInterval(15))) }
  }
}
