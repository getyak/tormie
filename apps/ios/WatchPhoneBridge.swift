import AVFoundation
import Foundation
import Observation
import UIKit
import WatchConnectivity

@MainActor @Observable final class WatchPhoneBridge: NSObject, WCSessionDelegate {
  static let shared = WatchPhoneBridge()
  private(set) var connected = false
  private(set) var connectionState: WatchPhoneConnectionState = .checking
  private(set) var pendingCount = 0
  var notice: String?
  var error: String?
  @ObservationIgnored private weak var store: WorkspaceStore?
  @ObservationIgnored private var context: SystemCaptureContext?
  @ObservationIgnored private let inbox = WatchPhoneStore()
  @ObservationIgnored private var draining = false
  @ObservationIgnored private var drainAgain = false
  @ObservationIgnored private var caption: WatchPhoneCaption?
  @ObservationIgnored private var completedCaption: (capture: WatchCaptureManifest, text: String)?
  @ObservationIgnored private let captionClientID = UUID()
  @ObservationIgnored private var captionAttempt = 0
  @ObservationIgnored private var relayOrder = WatchRelayOrder()
  @ObservationIgnored private var retry: Task<Void, Never>?
  @ObservationIgnored private var retryCount = 0
  @ObservationIgnored private var sentReceipts: [UUID: Data] = [:]

  func activate() {
    guard WCSession.isSupported() else { return }
    let session = WCSession.default
    session.delegate = self; session.activate()
  }
  func bind(_ store: WorkspaceStore, context: SystemCaptureContext) {
    if self.store !== store { self.store?.onVoiceProcessingPermissionChange = nil }
    self.store = store
    store.onVoiceProcessingPermissionChange = { [weak self, weak store] in
      guard let self, let store, self.store === store else { return }
      self.refreshConnection()
    }
    let changed = self.context != context
    if changed { completedCaption = nil; stopCaption(); error = nil; notice = nil; pendingCount = 0; retryCount = 0; sentReceipts = [:] }
    self.context = context
    refreshConnection()
    if changed { Task { await resume() } }
  }
  func refreshConnection() {
    if store?.canUseLiveCaptions != true { completedCaption = nil; stopCaption() }
    guard WCSession.isSupported() else { connected = false; connectionState = .unsupported; return }
    let session = WCSession.default
    let signedIn = context.map(accepts) ?? false
    let state = WatchPhoneConnectionState(supported: true, activated: session.activationState == .activated,
      paired: session.isPaired, installed: session.isWatchAppInstalled, signedIn: signedIn, reachable: session.isReachable)
    guard signedIn, session.activationState == .activated else { stopCaption(); connected = false; connectionState = state; return }
    do {
      let expected = try current()
      guard let binding = try inbox.connect(context: expected, paired: session.isPaired, installed: session.isWatchAppInstalled,
        liveTextAllowed: store?.canUseLiveCaptions == true)
      else { stopCaption(); connected = false; connectionState = state; return }
      if let caption, !binding.allowsLiveText(for: caption.gate.capture) { stopCaption() }
      connected = true; connectionState = state; error = nil; publish(binding)
      // Retired queued text is an updated receipt, never a new provider request.
      for item in try inbox.originals(context: expected) where item.phase == .synced {
        sendReceipt(item, context: expected)
      }
    } catch { connected = false; connectionState = .needsAttention; self.error = "Watch connection could not be refreshed. Existing recordings are kept." }
  }
  func retryConnection() {
    if WCSession.isSupported(), WCSession.default.activationState != .activated { activate() }
    refreshConnection(); sentReceipts = [:]; retryCount = 0; notice = nil
    Task { await resume() }
  }
  func invalidate() {
    store?.onVoiceProcessingPermissionChange = nil
    completedCaption = nil
    context = nil; store = nil; connected = false; connectionState = .signedOut; pendingCount = 0
    stopCaption(); retry?.cancel(); retry = nil; notice = nil
    do { try inbox.deactivate(); publish(nil) }
    catch { self.error = "Watch access could not be closed. Open Tormie again to retry." }
  }
  private func current() throws -> SystemCaptureContext {
    guard let context, accepts(context) else { throw WatchCaptureError.connect }; return context
  }
  private func accepts(_ expected: SystemCaptureContext) -> Bool {
    guard context == expected, let store, store.session != nil,
      store.identity?.origin == expected.account.origin,
      store.identity?.userID == expected.account.userID else { return false }
    return (try? SystemCaptureJournal.live().currentContext()) == expected
  }
  private func publish(_ binding: WatchBinding?) {
    guard WCSession.isSupported(), WCSession.default.activationState == .activated,
      let data = try? WatchWire.encode(WatchContextEnvelope(binding: binding)) else { return }
    do { try WCSession.default.updateApplicationContext(["tormie.context": data]) }
    catch { self.error = "The Watch connection is waiting. Recording originals are kept." }
  }
  private func sendReceipt(_ item: WatchPhoneOriginal, context: SystemCaptureContext) {
    guard accepts(context), let receipt = try? inbox.receipt(id: item.id, context: context),
      let bytes = try? WatchWire.encode(receipt), WCSession.default.activationState == .activated else { return }
    // A durable reverse queue is the receipt authority. Reachable messaging
    // merely makes the same receipt visible sooner.
    guard sentReceipts[item.id] != bytes else { return }
    if !WCSession.default.outstandingUserInfoTransfers.contains(where: { ($0.userInfo["tormie.receipt"] as? Data) == bytes }) {
      WCSession.default.transferUserInfo(["tormie.receipt": bytes])
    }
    sentReceipts[item.id] = bytes
    if WCSession.default.isReachable { WCSession.default.sendMessage(["tormie.receipt": bytes], replyHandler: nil, errorHandler: nil) }
  }
  func resume() async {
    guard !draining else { drainAgain = true; return }
    guard let expected = context, accepts(expected), connected, let store, let client = store.client else { return }
    draining = true; defer {
      draining = false
      if drainAgain { drainAgain = false; Task { await resume() } }
    }
    do {
      try inbox.reconcile(context: expected)
      let entries = try inbox.originals(context: expected)
      pendingCount = entries.filter { $0.phase != .synced }.count
      var needsRecovery = false, awaitingReceipt = false
      for item in entries {
        guard accepts(expected), !Task.isCancelled else { return }
        if item.phase == .receiving { continue }
        if item.phase == .received {
          let file = inbox.audioURL(item)
          guard let audio = try? AVAudioFile(forReading: file) else { needsRecovery = true; continue }
          let measured = Double(audio.length) / audio.processingFormat.sampleRate
          guard measured.isFinite, measured > 0, measured <= 305,
            abs(measured - item.capture.duration) < 2 || item.capture.wasRecovered else { needsRecovery = true; continue }
          let journal = try SystemCaptureJournal.live()
          var final: String?
          if let completedCaption, completedCaption.capture.id == item.id,
            completedCaption.capture.binding == item.capture.binding,
            completedCaption.capture.sha256 == item.capture.sha256,
            completedCaption.capture.bytes == item.capture.bytes,
            !item.capture.wasRecovered, store.canUseLiveCaptions,
            try inbox.allowsText(for: item.capture, context: expected) {
            final = completedCaption.text
          }
          let voice = final.map { SystemVoiceCapture(duration: measured, onDeviceText: $0, transcribe: false, streamFinal: true) }
          let receiver = inbox
          let staged = try await Task.detached(priority: .utility) {
            try receiver.stageIfReadable(id: item.id, context: expected, journal: journal, voice: voice)
          }.value
          guard accepts(expected) else { return }
          guard staged else { needsRecovery = true; continue }
          if completedCaption?.capture.id == item.id { completedCaption = nil }
          sendReceipt(item, context: expected)
        }
      }
      // Reuse the existing original-only serial uploader. Missing outbox state
      // is never guessed to mean service success: verify the actual record.
      await SystemCaptureBridge.shared.resume(store, awaitingDelivery: true)
      guard accepts(expected) else { return }
      for item in try inbox.originals(context: expected) where item.phase == .staged || item.phase == .synced {
        guard accepts(expected), !Task.isCancelled else { return }
        if item.phase == .synced && [.off, .ready, .failed].contains(item.textPhase) { sendReceipt(item, context: expected); continue }
        let record: ServiceRecord
        do { record = try await client.record(item.id.uuidString.lowercased()).record }
        catch let failure as ServiceRequestError where failure.status == 404 || failure.recordReadUnavailable {
          awaitingReceipt = true; continue
        }
        guard accepts(expected) else { return }
        guard record.id == item.id.uuidString.lowercased(), record.kind == "audio",
          record.meta?.source == "watchos", record.meta?.systemCapture?.channel == "watch",
          record.assets?.count == 1, let original = record.assets?.first,
          original.sha256 == item.capture.sha256, original.sizeBytes == item.capture.bytes,
          original.userID == nil || original.userID.flatMap(UUID.init(uuidString:)) == expected.account.userID
        else { needsRecovery = true; continue }
        try inbox.markSynced(id: item.id, context: expected, version: record.version)
        sendReceipt(item, context: expected)
        guard item.capture.liveText, !item.capture.wasRecovered else { continue }
        guard store.canUseLiveCaptions, try inbox.allowsText(for: item.capture, context: expected) else {
          try inbox.setText(id: item.id, context: expected, phase: .off)
          sendReceipt(item, context: expected); continue
        }
        if record.bodyIsDerivedTranscript {
          try inbox.setText(id: item.id, context: expected, phase: .ready, text: Self.preview(record.text), version: record.version)
        } else if item.textPhase != .failed {
          try inbox.setText(id: item.id, context: expected, phase: .transcribing)
          sendReceipt(item, context: expected)
          do {
            let transcribed = try await client.transcribe(record: record, id: item.id)
            guard accepts(expected) else { return }
            guard store.canUseLiveCaptions, try inbox.allowsText(for: item.capture, context: expected) else {
              try inbox.setText(id: item.id, context: expected, phase: .off)
              sendReceipt(item, context: expected); continue
            }
            guard transcribed.record.id == record.id, transcribed.record.bodyIsDerivedTranscript else { throw WatchCaptureError.damaged }
            try inbox.setText(id: item.id, context: expected, phase: .ready,
              text: Self.preview(transcribed.record.text), version: transcribed.record.version)
          } catch {
            guard accepts(expected) else { return }
            let stillAllowed = store.canUseLiveCaptions && ((try? inbox.allowsText(for: item.capture, context: expected)) == true)
            try inbox.setText(id: item.id, context: expected, phase: stillAllowed ? .failed : .off)
          }
        }
        sendReceipt(item, context: expected)
      }
      if accepts(expected) {
        pendingCount = try inbox.originals(context: expected).filter { $0.phase != .synced }.count
        if awaitingReceipt { throw WatchCaptureError.unavailable }
        error = try inbox.recoveryIssueCount() > 0 || needsRecovery ? "Some older Watch originals need recovery. Other recordings can still sync." : nil
        retryCount = 0
      }
    } catch {
      guard accepts(expected) else { return }
      self.error = "Watch originals are kept. Sync will retry when Tormie reconnects."
      if retry == nil, retryCount < 4 {
        let delay = [15, 30, 60, 120][retryCount]; retryCount += 1
        retry = Task { [weak self] in
          try? await Task.sleep(for: .seconds(delay))
          guard !Task.isCancelled else { return }
          self?.retry = nil; await self?.resume()
        }
      }
    }
  }
  private static func preview(_ text: String) -> String {
    WatchCaptionPreview.bounded(text)
  }

  // MARK: Live derived text
  private func stopCaption() {
    caption?.task?.cancel(); caption?.session.cancel(); caption?.timeout?.cancel()
    if let token = caption?.background, token != .invalid { UIApplication.shared.endBackgroundTask(token) }
    caption = nil
  }
  private func startCaption(_ request: WatchRequest, expected: SystemCaptureContext) throws -> WatchCaptionUpdate {
    guard let binding = try inbox.binding(context: expected), let capture = request.capture, let attempt = request.attempt,
      let store, store.canUseLiveCaptions, try inbox.allowsText(for: capture, context: expected), let client = store.client,
      let owner = store.identity, try inbox.backgroundBinding()?.account == capture.binding.account,
      capture.binding.generation == expected.generation else { throw WatchCaptureError.unavailable }
    if let caption, caption.gate.capture.id == capture.id, caption.gate.attempt == attempt { return caption.update }
    if let caption, caption.gate.capture.createdAt > capture.createdAt { throw WatchCaptureError.busy }
    let gate = try WatchRelayGate(capture: capture, attempt: attempt, current: binding)
    try relayOrder.start(request)
    stopCaption(); captionAttempt += 1
    let buffer = LivePCMQueue(), session = LiveCaptionSession(socket: try client.liveCaptionSocket(owner: owner, clientID: captionClientID, attempt: captionAttempt), buffer: buffer)
    let relay = WatchPhoneCaption(gate: gate, session: session, buffer: buffer)
    caption = relay
    relay.background = UIApplication.shared.beginBackgroundTask(withName: "Watch voice text") { [weak self, weak relay] in
      Task { @MainActor in if let self, let relay, self.caption === relay { self.stopCaption() } }
    }
    relay.task = Task { [weak self, weak relay] in
      do {
        try await session.run(onReady: {
          Task { @MainActor in
            guard let self, let relay, self.caption === relay, self.accepts(expected), self.store?.canUseLiveCaptions == true else { return }
            relay.phase = .listening; relay.revision += 1
          }
        }) { words in
          Task { @MainActor in
            guard let self, let relay, self.caption === relay, self.accepts(expected), self.store?.canUseLiveCaptions == true else { return }
            relay.text = Self.preview(words); relay.phase = .live; relay.revision += 1
          }
        }
      } catch {
        guard let self, let relay, self.caption === relay else { return }
        relay.phase = .paused; relay.revision += 1; relay.buffer.close()
      }
    }
    relay.timeout = Task { [weak self, weak relay] in
      while !Task.isCancelled {
        try? await Task.sleep(for: .seconds(2))
        guard let self, let relay, self.caption === relay else { return }
        if !self.accepts(expected) || self.store?.canUseLiveCaptions != true || Date().timeIntervalSince(relay.lastPacket) > 8 || Date().timeIntervalSince(capture.createdAt) > 305 { self.stopCaption(); return }
      }
    }
    return relay.update
  }
  private func handle(_ request: WatchRequest) async -> WatchReply {
    var reply = WatchReply(requestID: request.id)
    do {
      try request.validate()
      if request.kind == .hello { refreshConnection() }
      let expected = try current()
      guard let binding = try inbox.binding(context: expected) else { throw WatchCaptureError.connect }
      if request.kind != .hello {
        guard let claimed = request.binding, claimed.account == expected.account,
          claimed.generation == expected.generation, try inbox.isApproved(claimed, context: expected) else { throw WatchCaptureError.connect }
      }
      switch request.kind {
      case .hello:
        reply.context = WatchContextEnvelope(binding: binding)
        sentReceipts = [:]; retryCount = 0
        Task { await resume() }
      case .startText: reply.caption = try startCaption(request, expected: expected)
      case .audio:
        guard let caption else { throw WatchCaptureError.unavailable }
        guard store?.canUseLiveCaptions == true, try inbox.allowsText(for: caption.gate.capture, context: expected) else {
          stopCaption(); throw WatchCaptureError.unavailable
        }
        caption.buffer.append(try caption.gate.accept(request, current: binding))
        caption.lastPacket = Date(); reply.caption = caption.update
        if caption.buffer.overflowed { throw WatchCaptureError.unavailable }
      case .endText:
        relayOrder.end(request)
        if let relay = caption, relay.gate.capture.id == request.captureID, relay.gate.attempt == request.attempt {
          if let saved = relay.gate.completed(request, current: binding), store?.canUseLiveCaptions == true,
            try inbox.allowsText(for: saved, context: expected),
            let words = await relay.session.finishTranscript(), caption === relay, accepts(expected),
            store?.canUseLiveCaptions == true, try inbox.allowsText(for: saved, context: expected) {
            completedCaption = (saved, words)
          }
          if caption === relay { stopCaption() }
        }
      case .correctText:
        guard let id = request.captureID, let version = request.expectedVersion, let text = request.correction,
          let client = store?.client,
          let item = try inbox.originals(context: expected).first(where: { $0.id == id }),
          item.phase == .synced, item.textPhase == .ready, !item.capture.wasRecovered,
          item.capture.binding.generation == expected.generation else { throw WatchCaptureError.conflict }
        let original = try await client.record(id.uuidString.lowercased()).record
        guard accepts(expected), original.id == id.uuidString.lowercased(), original.bodyIsDerivedTranscript,
          original.assets?.contains(where: { $0.sha256 == item.capture.sha256 && $0.sizeBytes == item.capture.bytes }) == true
        else { throw WatchCaptureError.conflict }
        // A truncated Watch preview must never replace the full transcript.
        let saved: ServiceRecord
        if original.version == version + 1, original.text == text, original.meta?.transcript?.edited == true {
          saved = original
        } else {
          guard original.version == version, item.version == version, original.text == item.transcript,
            original.text != text else { throw WatchCaptureError.conflict }
          saved = try await client.edit(original, text: text, idempotency: request.id).record
        }
        guard accepts(expected), saved.id == original.id, saved.version == version + 1,
          saved.bodyIsDerivedTranscript, saved.text == text else { throw WatchCaptureError.conflict }
        try inbox.setText(id: id, context: expected, phase: .ready, text: text, version: saved.version)
        reply.receipt = try inbox.receipt(id: id, context: expected)
        sendReceipt(item, context: expected)
        Task { if accepts(expected) { await store?.refresh() } }
      case .review, .snooze, .reviewed:
        reply.reminder = try await handleReminder(request, expected: expected)
      }
      guard accepts(expected) else { throw WatchCaptureError.connect }
    } catch { reply.ok = false; reply.errorCode = (error as? WatchCaptureError) == .connect ? "connect" : "unavailable" }
    return reply
  }

  // Defined alongside reminder integration; no alternate notification scheduler.
  private func handleReminder(_ request: WatchRequest, expected: SystemCaptureContext) async throws -> WatchReminderSnapshot? {
    guard let pointer = request.reminder, let store, let client = store.client else { throw WatchCaptureError.unavailable }
    let reminders = RecordReminders.shared
    if request.kind == .review {
      guard let target = try reminders.watchTarget(pointer, context: expected) else { throw WatchCaptureError.unavailable }
      let result = try await client.record(target.recordID)
      guard accepts(expected), let latest = try reminders.watchTarget(pointer, context: expected),
        latest.recordID == target.recordID, latest.version == target.version,
        result.record.id == target.recordID, let recordID = UUID(uuidString: target.recordID) else { throw WatchCaptureError.connect }
      let text: String, derived: Bool
      if result.record.version == target.version { text = result.record.text; derived = result.record.bodyIsDerivedTranscript }
      else if let exact = result.versions?.first(where: { $0.version == target.version }) { text = exact.text; derived = false }
      else { throw WatchCaptureError.unavailable }
      return WatchReminderSnapshot(pointer: pointer, recordID: recordID, version: target.version,
        text: Self.preview(text), derived: derived)
    }
    let action = try inbox.reminderAction(request, context: expected)
    if action.completed { return nil }
    guard let target = try reminders.watchTarget(pointer, context: expected) else {
      // A verified write-ahead intent plus the absent reminder proves the
      // requested removal survived termination before its receipt was saved.
      guard request.kind == .reviewed, action.authorizedRecordID != nil else { throw WatchCaptureError.unavailable }
      try inbox.completeReminderAction(request.id, context: expected); return nil
    }
    try inbox.authorizeReminderAction(request.id, context: expected, recordID: target.recordID, version: target.version)
      if request.kind == .reviewed { try reminders.complete(target) }
      else if request.kind == .snooze, let instant = action.fireAt {
        // The first request fixes this instant durably. A lost reply/restart
        // cannot move it forward again when the same command is replayed.
        if target.fireAt != instant { try await reminders.snooze(target, until: instant) }
      }
    guard accepts(expected) else { throw WatchCaptureError.connect }
    try inbox.completeReminderAction(request.id, context: expected)
    return nil
  }

  nonisolated func session(_ session: WCSession, activationDidCompleteWith activationState: WCSessionActivationState, error: Error?) {
    Task { @MainActor in if let context = self.context, let store = self.store { self.bind(store, context: context); await self.resume() } }
  }
  nonisolated func sessionDidBecomeInactive(_ session: WCSession) {
    Task { @MainActor in self.stopCaption(); self.connected = false; self.connectionState = .checking }
  }
  nonisolated func sessionDidDeactivate(_ session: WCSession) {
    Task { @MainActor in self.stopCaption(); self.connected = false; self.connectionState = .checking; session.activate() }
  }
  nonisolated func sessionReachabilityDidChange(_ session: WCSession) {
    Task { @MainActor in self.refreshConnection(); await self.resume() }
  }
  nonisolated func sessionWatchStateDidChange(_ session: WCSession) {
    Task { @MainActor in self.refreshConnection(); await self.resume() }
  }
  nonisolated func session(_ session: WCSession, didReceiveMessage message: [String: Any], replyHandler: @escaping ([String: Any]) -> Void) {
    guard let data = message["tormie.request"] as? Data, let request = try? WatchWire.decode(WatchRequest.self, data: data) else { replyHandler([:]); return }
    Task { @MainActor in
      let reply = await self.handle(request)
      replyHandler((try? WatchWire.encode(reply)).map { ["tormie.reply": $0] } ?? [:])
    }
  }
  nonisolated func session(_ session: WCSession, didReceive file: WCSessionFile) {
    do {
      guard let data = file.metadata?["tormie.audio"] as? Data else { throw WatchCaptureError.damaged }
      let envelope = try WatchWire.decode(WatchAudioEnvelope.self, data: data), inbox = WatchPhoneStore()
      guard let binding = try inbox.backgroundBinding() else { throw WatchCaptureError.connect }
      let expected = SystemCaptureContext(account: binding.account, generation: binding.generation, expiresAt: .distantFuture)
      let journal = try SystemCaptureJournal.live()
      _ = try inbox.receive(file: file.fileURL, envelope: envelope, context: expected, isCurrent: { journal.generationIsActive(expected) })
      Task { @MainActor in self.sentReceipts[envelope.capture.id] = nil; await self.resume() }
    } catch {
      // The Watch retains its original until an application-level service
      // receipt. Transport success does not authorize Watch-side deletion.
    }
  }
  nonisolated func session(_ session: WCSession, didFinish userInfoTransfer: WCSessionUserInfoTransfer, error: Error?) {
    guard error != nil, let data = userInfoTransfer.userInfo["tormie.receipt"] as? Data,
      let receipt = try? WatchWire.decode(WatchReceipt.self, data: data) else { return }
    Task { @MainActor in self.sentReceipts[receipt.captureID] = nil }
  }
}

@MainActor private final class WatchPhoneCaption {
  var gate: WatchRelayGate
  let session: LiveCaptionSession
  let buffer: LivePCMQueue
  var text = ""
  var revision = 0
  var phase: WatchCaptionUpdate.Phase = .connecting
  var lastPacket = Date()
  var task: Task<Void, Never>?
  var timeout: Task<Void, Never>?
  var background: UIBackgroundTaskIdentifier = .invalid
  init(gate: WatchRelayGate, session: LiveCaptionSession, buffer: LivePCMQueue) { self.gate = gate; self.session = session; self.buffer = buffer }
  var update: WatchCaptionUpdate { .init(captureID: gate.capture.id, attempt: gate.attempt, sequence: revision, phase: phase, text: text) }
}
