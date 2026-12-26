import Foundation

@main struct WatchCoreTests {
  static var checks = 0
  static func check(_ value: Bool, _ message: String = #function, line: UInt = #line) {
    checks += 1; precondition(value, "Assertion \(checks) at line \(line): " + message)
  }
  static func rejects(_ work: () throws -> Void) { do { try work(); fatalError("Invalid operation was accepted") } catch { checks += 1 } }
  @MainActor static func main() async throws {
    var connectionAttempts = 0
    var connectionDelays: [Duration] = []
    let connection = WatchConnectionCheck()
    await connection.run(pause: { connectionDelays.append($0) }) {
      connectionAttempts += 1
      return connectionAttempts == 3
    }
    check(connectionAttempts == 3 && connectionDelays == [.seconds(1), .seconds(2)],
      "A delayed first Watch connection should recover automatically and stop after it succeeds")
    connectionAttempts = 0
    await connection.run(pause: { _ in }) {
      connectionAttempts += 1
      return false
    }
    check(connectionAttempts == 4, "First-connection retries must end when the iPhone stays unavailable")
    connectionAttempts = 0
    await connection.run(pause: { _ in throw CancellationError() }) {
      connectionAttempts += 1
      return false
    }
    check(connectionAttempts == 1, "Cancellation must stop first-connection retries")
    connectionAttempts = 0
    await connection.run(pause: { _ in }) {
      connectionAttempts += 1
      if connectionAttempts == 4 {
        await connection.run { fatalError("An overlapping check must not start a parallel request") }
      }
      return false
    }
    check(connectionAttempts == 5 && !connection.isChecking,
      "A reachability change during the last request must get one follow-up check")
    let root = FileManager.default.temporaryDirectory.appendingPathComponent("tormie-watch-test-" + UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: root) }
    let now = Date(), account = try SystemCaptureAccount(origin: "https://example.com", userID: UUID())
    let binding = WatchBinding(id: UUID(), account: account, generation: UUID(), approvedAt: now, liveTextAllowed: true)
    do {
      let mirror = WatchJournal(root: root.appendingPathComponent("transfer-batch"))
      try mirror.activate(binding)
      func original(_ byte: UInt8) throws -> WatchCaptureManifest {
        let start = try mirror.begin(liveText: false)
        try Data([byte, 0, 1]).write(to: mirror.audioURL(start))
        return try mirror.finish(id: start.id, duration: 1)
      }
      let acknowledged = try original(1), broken = try original(2), healthy = try original(3)
      try mirror.apply(WatchReceipt(capture: acknowledged, scope: .phone))
      try Data([22, 0, 1]).write(to: mirror.audioURL(broken))
      let first = try mirror.transferBatch(binding: binding, excluding: [], slots: 1, sent: [:], verify: { _ in })
      check(first.damaged == [broken.id] && first.items.map(\.id) == [healthy.id],
        "X-01 a damaged predecessor and a phone receipt do not consume the first available slot")
      let recent = [healthy.id: now, acknowledged.id: now]
      let waiting = try mirror.transferBatch(binding: binding, excluding: [broken.id], slots: 2,
        sent: recent, at: now.addingTimeInterval(29), verify: { _ in })
      check(waiting.items.isEmpty && waiting.wake == now.addingTimeInterval(30))
      let retry = try mirror.transferBatch(binding: binding, excluding: [broken.id], slots: 2,
        sent: recent, at: now.addingTimeInterval(31), verify: { _ in })
      check(retry.items.map(\.id) == [healthy.id] && retry.wake == now.addingTimeInterval(300),
        "X-02 lost acknowledgement resends the same ID before an already received original")
      let next = WatchBinding(id: UUID(), account: try SystemCaptureAccount(origin: account.origin, userID: UUID()),
        generation: UUID(), approvedAt: now)
      try mirror.activate(next)
      rejects { _ = try mirror.transferBatch(binding: binding, excluding: [], slots: 2, sent: [:], verify: { _ in }) }
      let other = try mirror.transferBatch(binding: next, excluding: [], slots: 2, sent: [:], verify: { _ in })
      check(other.items.isEmpty && other.damaged.isEmpty && other.wake == nil,
        "X-03 another account receives no original or recovery hint")
      try mirror.activate(binding)
      check(try mirror.pending(binding: binding).count == 3, "Account changes never discard pending originals")
    }
    let precise = WatchBinding(id: UUID(), account: account, generation: UUID(),
      approvedAt: Date(timeIntervalSinceReferenceDate: 815364000.9876543))
    check(try WatchWire.decode(WatchBinding.self, data: WatchWire.encode(precise)) == precise,
      "Wire serialization changed a binding's timestamp and identity")
    check(binding.isValid(at: now.addingTimeInterval(6 * 86400)))
    check(!binding.isValid(at: now.addingTimeInterval(7 * 86400 + 1)))
    let journal = WatchJournal(root: root)
    try journal.activate(binding)
    let first = try journal.begin(liveText: true)
    check(first.binding == binding && first.liveText && first.phase == .recording)
    let bytes = Data([0, 1, 2, 3, 254, 255])
    try bytes.write(to: journal.audioURL(first))
    let ready = try journal.finish(id: first.id, duration: 12.25)
    check(ready.phase == .onWatch && ready.duration == 12.25)
    check(ready.displayedTextPhase(binding: binding) == .queued)
    let replacement = WatchBinding(id: UUID(), account: account, generation: binding.generation, liveTextAllowed: true)
    check(ready.displayedTextPhase(binding: replacement) == .off, "A fresh grant cannot promise an older queued transcript")
    var processing = ready; processing.textPhase = .transcribing
    check(processing.displayedTextPhase(binding: binding) == .transcribing)
    check(processing.displayedTextPhase(binding: nil) == .off, "A missing account cannot show pending text")
    processing.textPhase = .failed
    check(processing.displayedTextPhase(binding: binding) == .failed)
    check(ready.bytes == 6 && ready.sha256 == "7ea646958715ed687aa9ac2f5d785feb1a93411f4f25fdd6c7fcc6ab07fdf0e3")
    // Independent expected bytes are checked again after process-style reopening.
    let reopened = WatchJournal(root: root)
    check(try reopened.records(binding: binding).first?.id == first.id)
    check(try Data(contentsOf: reopened.audioURL(ready)) == bytes)
    check(try reopened.pending(binding: binding).count == 1)
    let phone = WatchReceipt(capture: ready, scope: .phone)
    try reopened.apply(phone)
    check(try reopened.records(binding: binding).first?.phase == .onPhone)
    check(FileManager.default.fileExists(atPath: reopened.audioURL(ready).path))
    try reopened.apply(WatchReceipt(capture: ready, scope: .service))
    try reopened.apply(phone)
    check(try reopened.records(binding: binding).first?.phase == .synced)
    var finalText = WatchReceipt(capture: ready, scope: .service)
    finalText.textPhase = .ready; finalText.textRevision = 3; finalText.transcript = "Exact derived text"; finalText.recordVersion = 2
    try reopened.apply(finalText)
    var lateText = finalText; lateText.textRevision = 2; lateText.textPhase = .transcribing; lateText.transcript = nil
    try reopened.apply(lateText)
    check(try reopened.records(binding: binding).first?.textPhase == .ready)
    check(try reopened.records(binding: binding).first?.transcript == "Exact derived text")
    let completed = try reopened.records(binding: binding).first!
    check(completed.displayedTextPhase(binding: replacement) == .ready, "Existing words remain accessible to their owner")
    try reopened.cleanup(at: now.addingTimeInterval(86401))
    check(!FileManager.default.fileExists(atPath: reopened.audioURL(ready).path))
    check(try reopened.records(binding: binding).first?.phase == .synced)
    let next = try reopened.begin(liveText: false)
    try Data([7, 8]).write(to: reopened.audioURL(next))
    let partial = try reopened.recover().first { $0.id == next.id }
    check(partial?.phase == .recovered && partial?.bytes == 2)
    check(partial?.wasRecovered == true)
    try reopened.cleanup(at: now.addingTimeInterval(90 * 86400))
    check(FileManager.default.fileExists(atPath: reopened.audioURL(next).path))
    // Revocation prevents new capture; originals remain and are not reassigned.
    try reopened.deactivate()
    rejects { _ = try reopened.begin(liveText: false) }
    let other = WatchBinding(id: UUID(), account: try SystemCaptureAccount(origin: "https://example.com", userID: UUID()), generation: UUID(), approvedAt: now)
    try reopened.activate(other)
    check(completed.displayedTextPhase(binding: other) == .off, "A saved transcript cannot move between accounts")
    check(try reopened.records(binding: other).isEmpty)
    rejects { _ = try reopened.begin(id: first.id, liveText: false) }
    rejects { try reopened.apply(WatchReceipt(captureID: next.id, bindingID: other.id, accountKey: other.account.key, sha256: partial!.sha256!, scope: .service)) }
    check(try Data(contentsOf: reopened.audioURL(next)) == Data([7, 8]))
    // A source under the expected name cannot be replaced by a symlink.
    let linked = try reopened.begin(liveText: false)
    let external = root.appendingPathComponent("external.m4a")
    try Data([9]).write(to: external)
    try FileManager.default.createSymbolicLink(at: reopened.audioURL(linked), withDestinationURL: external)
    rejects { _ = try reopened.finish(id: linked.id, duration: 1) }
    check(try Data(contentsOf: external) == Data([9]))
    let packet = WatchAudioEnvelope(capture: ready)
    check(try WatchWire.decode(WatchAudioEnvelope.self, data: WatchWire.encode(packet)).capture.id == ready.id)
    rejects { _ = try WatchWire.decode(WatchAudioEnvelope.self, data: Data(repeating: 0, count: 65537)) }
    var policy = WatchCapturePolicy()
    check(policy.begin(first.id))
    check(!policy.canNavigate && !policy.begin(UUID()))
    check(policy.started(first.id) && policy.phase == .recording)
    check(!policy.finish(UUID()))
    check(policy.finish(first.id) && policy.phase == .finishing)
    policy.saved(first.id, success: false)
    check(policy.phase == .recovery && !policy.canNavigate && !policy.begin(UUID()))
    check(policy.finish(first.id))
    policy.saved(first.id, success: true)
    check(policy.phase == .saved && policy.canNavigate)
    check(policy.begin(next.id))
    var history = WatchInputHistory()
    history.sample(0.2, at: 0, count: 3)
    history.sample(0.8, at: 0.1, count: 3)
    history.sample(0.5, at: 0.1, count: 3)
    check(history.samples == [0.2, 0.8], "Re-rendering a sample must not invent a new level")
    history.sample(.nan, at: 0.2, count: 3)
    history.sample(1.5, at: 0.3, count: 3)
    check(history.samples == [0.8, 0, 1], "The meter retains a bounded, normalized input history")
    history.sample(0.4, at: 4, count: 3)
    check(history.samples == [0.4], "Discard waveform history after display sleep")
    history.sample(0.3, at: 0.1, count: 3)
    check(history.samples == [0.3], "New recordings start a fresh waveform")
    var preview = WatchCaptionPreview(captureID: first.id, attempt: UUID())
    let attempt = preview.attempt
    check(!preview.accept(captureID: UUID(), attempt: attempt, sequence: 1, text: "Wrong recording"))
    check(preview.accept(captureID: first.id, attempt: attempt, sequence: 1, text: "先保留原始录音 👨‍👩‍👧‍👦"))
    check(!preview.accept(captureID: first.id, attempt: attempt, sequence: 1, text: "stale"))
    check(!preview.accept(captureID: first.id, attempt: UUID(), sequence: 2, text: "wrong attempt"))
    check(preview.text == "先保留原始录音 👨‍👩‍👧‍👦")
    let family = "👨‍👩‍👧‍👦", long = String(repeating: "a", count: 200) + family
    check(WatchCaptionPreview.tail(long).hasSuffix(family))
    check(WatchCaptionPreview.tail(long).count <= 161)
    var offlineBinding = binding; offlineBinding.liveTextAllowed = false
    let consentJournal = WatchJournal(root: root.appendingPathComponent("consent"))
    try consentJournal.activate(offlineBinding)
    let noConsent = try consentJournal.begin(liveText: true)
    check(!noConsent.liveText)
    let full = WatchJournal(root: root.appendingPathComponent("full"), minimumFreeBytes: Int64.max)
    try full.activate(binding)
    rejects { _ = try full.begin(liveText: false) }
    check(try full.records(binding: binding).isEmpty)
    let interruptedJournal = WatchJournal(root: root.appendingPathComponent("interrupted"))
    try interruptedJournal.activate(binding)
    let interrupted = try interruptedJournal.begin(liveText: true)
    try bytes.write(to: interruptedJournal.audioURL(interrupted))
    let stopped = try interruptedJournal.finish(id: interrupted.id, duration: 3, recovered: true)
    check(stopped.wasRecovered && stopped.textPhase == .off, "Interrupted audio must not grant later provider dispatch")
    check(stopped.displayedTextPhase(binding: binding) == .off)
    try interruptedJournal.needsRecovery(stopped.id)
    let retriedSave = try interruptedJournal.finish(id: stopped.id, duration: 3)
    check(retriedSave.phase == .recovered && retriedSave.wasRecovered && retriedSave.textPhase == .off,
      "A verified save retry must leave recovery and become transferable")
    let unicode = String(repeating: family, count: 2000)
    let bounded = WatchCaptionPreview.bounded(unicode)
    check(bounded.utf8.count <= WatchWire.maximumTextBytes && bounded.hasSuffix("…"))
    check(bounded.dropLast().allSatisfy { String($0) == family }, "A byte budget must never split a grapheme")
    let orphan = interruptedJournal.root.appendingPathComponent(UUID().uuidString)
    try FileManager.default.createDirectory(at: orphan, withIntermediateDirectories: true)
    let opaqueOriginal = orphan.appendingPathComponent("original.m4a")
    try bytes.write(to: opaqueOriginal)
    check(try interruptedJournal.recoveryIssueCount() == 1)
    check(try interruptedJournal.pending(binding: binding).contains { $0.id == interrupted.id })
    _ = try interruptedJournal.begin(liveText: false)
    check(try Data(contentsOf: opaqueOriginal) == bytes, "An unreadable neighbor must be preserved and must not disable capture")
    print("Watch core: \(checks) assertions passed")
  }
}
