import AVFoundation
import Foundation
import Observation
import UserNotifications
import WatchConnectivity
import WatchKit

enum WatchRoute: Hashable, Identifiable {
  case recents, original(UUID), reminder(UUID)
  var id: String { String(describing: self) }
}

@MainActor @Observable final class WatchSession: NSObject, WCSessionDelegate, UNUserNotificationCenterDelegate {
  static let shared = WatchSession()
  let recorder: WatchRecorder
  private(set) var binding: WatchBinding?
  private(set) var recordings: [WatchCaptureManifest] = []
  private(set) var captionText = ""
  private(set) var captionPhase: WatchCaptionUpdate.Phase = .connecting
  private(set) var reachable = false
  var route: WatchRoute?
  var pendingReminder: WatchReminderPointer?
  private(set) var selectedReminder: WatchReminderPointer?
  var reminder: WatchReminderSnapshot?
  var reminderBusy = false
  var reminderNotice: String?
  var error: String?
  @ObservationIgnored private let journal: WatchJournal
  @ObservationIgnored private var previewTask: Task<Void, Never>?
  @ObservationIgnored private var previewQueue: LivePCMQueue?
  @ObservationIgnored private var previewAttempt: UUID?
  @ObservationIgnored private var previewCapture: WatchCaptureManifest?
  @ObservationIgnored private var lastTransfers: [UUID: Date] = [:]
  @ObservationIgnored private var transferWake: Task<Void, Never>?
  @ObservationIgnored private var backgroundTasks: [WKWatchConnectivityRefreshBackgroundTask] = []
  @ObservationIgnored private var contextEpoch = 0
  @ObservationIgnored private var isForeground = false
  let connectionCheck = WatchConnectionCheck()
  @ObservationIgnored private var contentObserver: NSKeyValueObservation?
  init(journal: WatchJournal = .live()) {
    self.journal = journal; recorder = WatchRecorder(journal: journal)
    super.init()
    recorder.onStarted = { [weak self] capture, queue in self?.beginPreview(capture, queue: queue) }
    recorder.onStopping = { [weak self] in self?.stopPreview() }
    recorder.onSaved = { [weak self] capture in
      guard let self else { return }
      if self.binding?.account != capture.binding.account { self.recorder.resetReceipt() }
      self.reload()
      if self.previewCapture?.id == capture.id, let drain = self.previewTask {
        Task {
          await drain.value
          if self.previewCapture?.id == capture.id { self.stopPreview() }
          self.queueOriginals()
        }
      } else { self.queueOriginals() }
    }
    restore()
  }
  func activate() {
    guard WCSession.isSupported() else { return }
    let session = WCSession.default; session.delegate = self
    contentObserver = session.observe(\.hasContentPending, options: [.new]) { [weak self] _, _ in
      Task { @MainActor in self?.completeBackgroundTasks() }
    }
    session.activate()
    let center = UNUserNotificationCenter.current(); center.delegate = self
    center.setNotificationCategories([UNNotificationCategory(identifier: "TORMIE_RECORD_REMINDER", actions: [
      UNNotificationAction(identifier: "SNOOZE", title: "Snooze 1 Hour", options: [.authenticationRequired]),
      UNNotificationAction(identifier: "REVIEWED", title: "Mark Reviewed", options: [.authenticationRequired]),
    ], intentIdentifiers: [], options: [])])
  }
  private func restore() {
    do {
      if recorder.policy.canNavigate {
        for item in try journal.recover() where item.phase == .recovered {
          do {
            let audio = try AVAudioFile(forReading: journal.audioURL(item))
            let duration = Double(audio.length) / audio.processingFormat.sampleRate
            guard duration.isFinite, duration > 0, duration <= 305 else { throw WatchCaptureError.damaged }
            _ = try journal.finish(id: item.id, duration: duration, recovered: true)
          } catch { try journal.needsRecovery(item.id) }
        }
      }
      binding = try? journal.binding(); try journal.cleanup(); reload()
      if try journal.recoveryIssueCount() > 0 { error = "Some older originals need recovery. New recordings can still be saved." }
    } catch { self.error = "Some recordings need recovery. Their originals have not been removed." }
  }
  func reload() {
    guard let binding else { recordings = []; return }
    do { recordings = try journal.records(binding: binding) }
    catch {
      recordings = recordings.filter { $0.binding.account == binding.account }
      self.error = "Saved recordings could not be listed. Their originals are kept."
    }
  }
  func foreground() {
    isForeground = true
    if let binding, !binding.isValid() {
      stopPreview()
      if recorder.policy.phase == .saved { recorder.resetReceipt() }
      self.binding = nil; route = nil; reminder = nil; recordings = []
    }
    if recorder.policy.canNavigate { restore() }
    reachable = WCSession.isSupported() && WCSession.default.isReachable
    queueOriginals()
    Task { await refreshConnection() }
  }
  func background() {
    isForeground = false
    transferWake?.cancel(); transferWake = nil
    recorder.cancelPreparation()
  }
  func refreshConnection() async {
    guard isForeground || binding != nil else { return }
    await connectionCheck.run(retryInitial: binding == nil) {
      guard self.isForeground || self.binding != nil else { return true }
      return await self.requestBinding()
    }
  }
  private func requestBinding() async -> Bool {
    let epoch = contextEpoch
    do {
      let response = try await request(WatchRequest(kind: .hello))
      if epoch == contextEpoch, let context = response.context { receive(context) }
    } catch {
      // Keep an existing offline approval and let the initial connection retry.
    }
    return binding != nil
  }
  private func receive(_ envelope: WatchContextEnvelope) {
    guard envelope.version == 1 else { return }
    contextEpoch += 1
    guard let next = envelope.binding, next.isValid() else {
      transferWake?.cancel(); transferWake = nil; lastTransfers.removeAll()
      recorder.accountWillChange(); stopPreview(); binding = nil; recordings = []
      route = nil; reminder = nil; pendingReminder = nil; selectedReminder = nil; try? journal.deactivate(); return
    }
    if let old = binding, old.account != next.account || old.generation != next.generation {
      transferWake?.cancel(); transferWake = nil; lastTransfers.removeAll()
      recorder.accountWillChange(); stopPreview(); route = nil; reminder = nil; pendingReminder = nil; selectedReminder = nil
      binding = nil; recordings = []
    }
    do {
      try journal.activate(next); binding = next; error = nil
      if !next.allowsLiveText(for: recorder.active) { stopPreview(); captionPhase = .paused }
      reload(); queueOriginals()
    } catch { self.error = error.localizedDescription }
  }
  func startRecording() async {
    if binding?.isValid() != true { await refreshConnection() }
    guard let binding, binding.isValid() else { return }
    guard recorder.policy.canNavigate else { return }
    route = nil; reminder = nil; error = nil; captionText = ""; captionPhase = .connecting
    await recorder.start()
  }
  func primary() {
    let action = recorder.policy
    Task {
      guard recorder.policy.phase == action.phase, recorder.policy.id == action.id else { return }
      switch action.phase {
      case .recording, .recovery: await recorder.finish()
      case .idle, .saved: await startRecording()
      case .preparing: recorder.cancelPreparation()
      case .finishing: break
      }
    }
  }
  func openSavedRecording() {
    guard recorder.policy.phase == .saved, let id = recorder.saved?.id,
      binding?.isValid() == true, recordings.contains(where: { $0.id == id && $0.binding.account == binding?.account }) else { return }
    route = .original(id)
  }
  func openRecents() { guard recorder.policy.canNavigate else { return }; reload(); route = .recents }
  func queueOriginals() {
    transferWake?.cancel(); transferWake = nil
    guard let binding, binding.isValid(), WCSession.isSupported(), WCSession.default.activationState == .activated else { return }
    do {
      let session = WCSession.default
      let outstanding = Set(session.outstandingFileTransfers.compactMap { item -> UUID? in
        guard let data = item.file.metadata?["tormie.audio"] as? Data else { return nil }
        return (try? WatchWire.decode(WatchAudioEnvelope.self, data: data))?.capture.id
      })
      let slots = max(0, 2 - outstanding.count)
      var excluded = outstanding
      if let preview = previewCapture, previewTask != nil { excluded.insert(preview.id) }
      let batch = try journal.transferBatch(binding: binding, excluding: excluded, slots: slots,
        sent: lastTransfers, verify: { _ = try AVAudioFile(forReading: $0) })
      var hasIssue = !batch.damaged.isEmpty
      for item in batch.items {
        do {
          let metadata = try WatchWire.encode(WatchAudioEnvelope(capture: item))
          session.transferFile(journal.audioURL(item), metadata: ["tormie.audio": metadata])
          lastTransfers[item.id] = Date()
        } catch { hasIssue = true }
      }
      if hasIssue { error = watchLabel(.watchOriginalIssue) }
      else if error == watchLabel(.watchOriginalIssue) { error = nil }
      // A transport completion can arrive without a durable acknowledgement.
      // Keep a bounded foreground wake, scoped to this binding. Foreground and
      // reachability callbacks re-evaluate the journal after suspension.
      if isForeground, let deadline = batch.wake, slots > batch.items.count {
        let delay = max(1, deadline.timeIntervalSinceNow)
        transferWake = Task { [weak self] in
          try? await Task.sleep(for: .seconds(delay))
          guard !Task.isCancelled, let self, isForeground, self.binding == binding else { return }
          queueOriginals()
        }
      }
    } catch { self.error = "Your original is still on Watch. Open Recents to check it." }
  }
  private func receiveReceipt(_ data: Data) async {
    do {
      let receipt = try WatchWire.decode(WatchReceipt.self, data: data)
      for attempt in 0..<20 {
        do { try journal.apply(receipt); break }
        catch WatchCaptureError.busy where attempt < 19 { try await Task.sleep(for: .milliseconds(50)) }
      }
      reload()
    } catch { self.error = "A sync receipt could not be verified. The original remains on Watch." }
    completeBackgroundTasks()
  }

  // MARK: Bounded, transient live text
  private func beginPreview(_ capture: WatchCaptureManifest, queue: LivePCMQueue?) {
    stopPreview()
    captionText = ""; captionPhase = .connecting
    guard binding?.isValid() == true, binding?.allowsLiveText(for: capture) == true, let queue, !queue.isClosed else {
      queue?.close(); captionPhase = .paused; return
    }
    stream(capture, queue: queue, prefix: "", fromStart: true)
  }
  func retryPreview() {
    guard captionPhase == .paused, reachable, let active = recorder.active,
      binding?.allowsLiveText(for: active) == true, let queue = recorder.restartPreview() else { return }
    stopPreview(keepingWords: true)
    stream(active, queue: queue, prefix: captionText, fromStart: false)
  }
  private func stream(_ capture: WatchCaptureManifest, queue: LivePCMQueue, prefix: String, fromStart: Bool) {
    guard binding?.isValid() == true, binding?.allowsLiveText(for: capture) == true else { queue.close(); return }
    let attempt = UUID()
    previewAttempt = attempt; previewCapture = capture; previewQueue = queue; captionPhase = .connecting
    previewTask = Task { [weak self] in
      guard let self else { return }
      var accepted = WatchCaptionPreview(captureID: capture.id, attempt: attempt)
      @MainActor func apply(_ update: WatchCaptionUpdate?) throws {
        guard self.previewAttempt == attempt, self.binding?.isValid() == true,
          self.recorder.active?.id == capture.id || self.recorder.saved?.id == capture.id, self.binding?.allowsLiveText(for: capture) == true else { throw CancellationError() }
        guard let update, update.captureID == capture.id, update.attempt == attempt else { throw WatchCaptureError.damaged }
        try update.validate()
        if accepted.accept(captureID: update.captureID, attempt: update.attempt, sequence: update.sequence, text: update.text) {
          let words = WatchCaptionPreview.tail(LiveCaptionWindow.continued(prefix: prefix, stream: update.text))
          if self.captionText != words { self.captionText = words }
          self.captionPhase = update.phase
        }
        if update.phase == .paused { throw WatchCaptureError.unavailable }
      }
      do {
        let initial = try await self.request(.init(kind: .startText, binding: capture.binding,
          captureID: capture.id, attempt: attempt, capture: capture))
        try apply(initial.caption)
        var sequence = 0
        while !Task.isCancelled, !queue.isClosed {
          if let packet = queue.take() {
            guard self.binding?.isValid() == true, self.binding?.allowsLiveText(for: capture) == true else {
              throw WatchCaptureError.expired
            }
            sequence += 1
            let response = try await self.request(.init(kind: .audio, binding: capture.binding, captureID: capture.id,
              attempt: attempt, sequence: sequence, pcm: packet))
            try apply(response.caption)
          } else if queue.isDrained, let saved = self.recorder.saved, saved.id == capture.id {
            guard fromStart, !saved.wasRecovered, self.previewAttempt == attempt else { break }
            _ = try await self.request(.init(kind: .endText, binding: capture.binding,
              captureID: capture.id, attempt: attempt, sequence: sequence, capture: saved))
            if self.previewAttempt == attempt { self.previewAttempt = nil }
            return
          } else { try await Task.sleep(for: .milliseconds(50)) }
        }
        // The audio converter may close without overflowing. A finished or
        // superseded attempt is cancelled; any other closure needs a retry.
        if !Task.isCancelled { throw WatchCaptureError.unavailable }
      } catch {
        if !Task.isCancelled, self.previewAttempt == attempt, self.recorder.policy.phase == .recording {
          self.captionPhase = .paused
          self.stopPreview(keepingWords: true)
        }
        queue.close()
      }
    }
  }
  private func stopPreview(keepingWords: Bool = false) {
    if !keepingWords { captionText = "" }
    let previous = previewCapture, attempt = previewAttempt
    previewAttempt = nil; previewCapture = nil; previewQueue?.close(); previewQueue = nil
    previewTask?.cancel(); previewTask = nil
    if let previous, let attempt, WCSession.isSupported(), WCSession.default.isReachable {
      Task { _ = try? await request(.init(kind: .endText, binding: previous.binding, captureID: previous.id, attempt: attempt)) }
    }
  }
  private func request(_ request: WatchRequest) async throws -> WatchReply {
    guard WCSession.isSupported(), WCSession.default.activationState == .activated, WCSession.default.isReachable else { throw WatchCaptureError.unavailable }
    let data = try WatchWire.encode(request), result = WatchReplyLatch()
    return try await withTaskCancellationHandler {
      try await withCheckedThrowingContinuation { continuation in
        result.install(continuation)
        if Task.isCancelled { result.resolve(.failure(CancellationError())); return }
        WCSession.default.sendMessage(["tormie.request": data], replyHandler: { response in
          do {
            guard let bytes = response["tormie.reply"] as? Data else { throw WatchCaptureError.damaged }
            let reply = try WatchWire.decode(WatchReply.self, data: bytes)
            guard reply.requestID == request.id, reply.ok else { throw WatchCaptureError.unavailable }
            result.resolve(.success(reply))
          } catch { result.resolve(.failure(error)) }
        }, errorHandler: { _ in result.resolve(.failure(WatchCaptureError.unavailable)) })
        Task {
          let seconds = request.kind == .correctText ? 15 : request.kind == .endText && request.capture != nil ? 7 : 3
          try? await Task.sleep(for: .seconds(seconds))
          result.resolve(.failure(WatchCaptureError.unavailable))
        }
      }
    } onCancel: { result.resolve(.failure(CancellationError())) }
  }

  func correct(_ item: WatchCaptureManifest, version: Int, text: String) async -> Bool {
    guard let binding, item.displayedTextPhase(binding: binding) == .ready,
      item.phase == .synced, item.recordVersion == version, item.transcript != text else { return false }
    var edit = WatchRequest(kind: .correctText, binding: binding, captureID: item.id)
    edit.expectedVersion = version
    edit.correction = text
    do {
      try edit.validate()
      let response = try await request(edit)
      guard self.binding == binding, let receipt = response.receipt, receipt.captureID == item.id,
        receipt.scope == .service, receipt.recordVersion == version + 1,
        receipt.transcript == text, receipt.textPhase == .ready else { return false }
      try journal.apply(receipt)
      reload()
      return true
    } catch { return false }
  }

  // MARK: One phone-owned reminder authority
  func reviewPendingReminder() { if let pendingReminder { Task { await review(pendingReminder) } } }
  func review(_ pointer: WatchReminderPointer) async {
    guard let binding, pointer.belongs(to: binding) else { return }
    guard recorder.policy.canNavigate else { pendingReminder = pointer; return }
    selectedReminder = pointer
    if pendingReminder == pointer { pendingReminder = nil }
    route = .reminder(pointer.id); reminder = nil; reminderNotice = nil; reminderBusy = true
    defer { reminderBusy = false }
    do {
      let response = try await request(.init(kind: .review, binding: binding, reminder: pointer))
      guard self.binding == binding, selectedReminder == pointer,
        let snapshot = response.reminder, snapshot.valid(for: pointer, binding: binding) else { throw WatchCaptureError.unavailable }
      reminder = snapshot
    } catch { if self.binding == binding { reminderNotice = "Connect iPhone to view this record. The exact saved version is needed." } }
  }
  func reminderAction(_ kind: WatchRequest.Kind, target: WatchReminderPointer? = nil) async {
    guard [.snooze, .reviewed].contains(kind), let binding, let pointer = target ?? selectedReminder,
      pointer.belongs(to: binding), !reminderBusy else { return }
    reminderBusy = true; defer { reminderBusy = false }
    do {
      let commands = WatchReminderCommands(url: journal.root.appendingPathComponent("reminder-command.json"))
      let command = try commands.command(kind, pointer: pointer, binding: binding)
      _ = try await request(command)
      guard self.binding == binding else { return }
      try commands.complete(command.id)
      if pendingReminder == pointer { pendingReminder = nil }
      guard selectedReminder == pointer || selectedReminder == nil else { return }
      reminder = nil; selectedReminder = nil
      reminderNotice = kind == .snooze ? "Snoozed for one hour." : "Reminder done. Your record is unchanged."
      WKInterfaceDevice.current().play(.success)
    } catch { reminderNotice = "Connect iPhone to update this reminder." }
  }
  private func pointer(_ notification: UNNotification) -> WatchReminderPointer? {
    guard notification.request.content.categoryIdentifier == "TORMIE_RECORD_REMINDER" else { return nil }
    let data = notification.request.content.userInfo
    guard let raw = data["reminder_id"] as? String, let id = UUID(uuidString: raw),
      let key = data["account_key"] as? String, let generation = data["generation"] as? String,
      let uuid = UUID(uuidString: generation), let binding else { return nil }
    let pointer = WatchReminderPointer(id: id, accountKey: key, generation: uuid)
    return pointer.belongs(to: binding) ? pointer : nil
  }
  nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse) async {
    await notificationResponse(response)
  }
  private func notificationResponse(_ response: UNNotificationResponse) async {
    guard let pointer = pointer(response.notification) else { return }
    pendingReminder = pointer
    switch response.actionIdentifier {
    case UNNotificationDefaultActionIdentifier: await review(pointer)
    case "SNOOZE": await reminderAction(.snooze, target: pointer)
    case "REVIEWED": await reminderAction(.reviewed, target: pointer)
    default: break
    }
  }
  nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification) async -> UNNotificationPresentationOptions {
    await foregroundNotification(notification)
  }
  private func foregroundNotification(_ notification: UNNotification) -> UNNotificationPresentationOptions {
    if let pointer = pointer(notification) { pendingReminder = pointer }
    return recorder.policy.canNavigate ? [.banner] : []
  }

  func handle(_ task: WKWatchConnectivityRefreshBackgroundTask) { backgroundTasks.append(task); completeBackgroundTasks() }
  private func completeBackgroundTasks() {
    guard WCSession.default.activationState == .activated, !WCSession.default.hasContentPending else { return }
    let completed = backgroundTasks; backgroundTasks = []
    for task in completed { task.setTaskCompletedWithSnapshot(false) }
  }
  nonisolated func session(_ session: WCSession, activationDidCompleteWith activationState: WCSessionActivationState, error: Error?) {
    Task { @MainActor in
      self.reachable = session.isReachable
      if let data = session.receivedApplicationContext["tormie.context"] as? Data,
        let envelope = try? WatchWire.decode(WatchContextEnvelope.self, data: data) { self.receive(envelope) }
      self.queueOriginals(); await self.refreshConnection(); self.completeBackgroundTasks()
    }
  }
  nonisolated func sessionReachabilityDidChange(_ session: WCSession) {
    Task { @MainActor in self.reachable = session.isReachable; if session.isReachable { await self.refreshConnection() } }
  }
  nonisolated func session(_ session: WCSession, didReceiveApplicationContext applicationContext: [String: Any]) {
    guard let data = applicationContext["tormie.context"] as? Data,
      let envelope = try? WatchWire.decode(WatchContextEnvelope.self, data: data) else { return }
    Task { @MainActor in self.receive(envelope); self.completeBackgroundTasks() }
  }
  nonisolated func session(_ session: WCSession, didReceiveUserInfo userInfo: [String: Any] = [:]) {
    guard let data = userInfo["tormie.receipt"] as? Data else { return }
    Task { @MainActor in await self.receiveReceipt(data) }
  }
  nonisolated func session(_ session: WCSession, didReceiveMessage message: [String: Any]) {
    guard let data = message["tormie.receipt"] as? Data else { return }
    Task { @MainActor in await self.receiveReceipt(data) }
  }
  nonisolated func session(_ session: WCSession, didFinish fileTransfer: WCSessionFileTransfer, error: Error?) {
    // No deletion and no promotion to On iPhone on a transport callback.
    Task { @MainActor in self.queueOriginals(); self.completeBackgroundTasks() }
  }
}

private final class WatchReplyLatch: @unchecked Sendable {
  private let lock = NSLock()
  private var continuation: CheckedContinuation<WatchReply, Error>?
  private var result: Result<WatchReply, Error>?
  func install(_ value: CheckedContinuation<WatchReply, Error>) {
    lock.lock()
    if let result { lock.unlock(); value.resume(with: result) }
    else { continuation = value; lock.unlock() }
  }
  func resolve(_ value: Result<WatchReply, Error>) {
    lock.lock()
    guard result == nil else { lock.unlock(); return }
    result = value; let continuation = self.continuation; self.continuation = nil
    lock.unlock(); continuation?.resume(with: value)
  }
}
