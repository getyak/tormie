import Foundation

@main struct WatchPhoneTests {
  static var checks = 0
  static func check(_ value: Bool, line: UInt = #line) { checks += 1; precondition(value, "Phone assertion \(checks) at line \(line)") }
  static func rejects(_ body: () throws -> Void) { do { try body(); fatalError("Unauthorized intake accepted") } catch { checks += 1 } }
  static func main() throws {
    let root = FileManager.default.temporaryDirectory.appendingPathComponent("watch-phone-" + UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: root) }
    let account = try SystemCaptureAccount(origin: "https://example.com", userID: UUID())
    let outbox = SystemCaptureJournal(root: root.appendingPathComponent("outbox"))
    let context = try outbox.activate(account)
    let phone = WatchPhoneStore(root: root.appendingPathComponent("phone"))
    let watch = WatchJournal(root: root.appendingPathComponent("watch"))
    check(try phone.connect(context: context, paired: false, installed: true) == nil)
    check(try phone.connect(context: context, paired: true, installed: false) == nil)
    check(try phone.binding(context: context) == nil)
    let automatic = try phone.connect(context: context, paired: true, installed: true)!
    check(!automatic.liveTextAllowed)
    check(try phone.connect(context: context, paired: true, installed: true)?.id == automatic.id)
    let previousOff = try phone.approve(context: context, liveTextAllowed: false)
    let migrated = try phone.connect(context: context, paired: true, installed: true)!
    check(!migrated.liveTextAllowed && migrated.id == previousOff.id)
    let expired = SystemCaptureContext(account: account, generation: context.generation, expiresAt: .distantPast)
    rejects { _ = try phone.connect(context: expired, paired: true, installed: true) }
    check(WatchPhoneConnectionState(supported: true, activated: true, paired: false, installed: false, signedIn: true, reachable: false) == .unpaired)
    check(WatchPhoneConnectionState(supported: true, activated: true, paired: true, installed: false, signedIn: true, reachable: false) == .notInstalled)
    check(WatchPhoneConnectionState(supported: true, activated: false, paired: true, installed: true, signedIn: true, reachable: true) == .checking)
    check(WatchPhoneConnectionState(supported: true, activated: true, paired: true, installed: true, signedIn: false, reachable: true) == .signedOut)
    check(WatchPhoneConnectionState(supported: true, activated: true, paired: true, installed: true, signedIn: true, reachable: false) == .offline)
    check(WatchPhoneConnectionState(supported: true, activated: true, paired: true, installed: true, signedIn: true, reachable: true) == .ready)
    let binding = try phone.approve(context: context, liveTextAllowed: true)
    do {
      let isolated = WatchPhoneStore(root: root.appendingPathComponent("other-phone"))
      let queue = SystemCaptureJournal(root: root.appendingPathComponent("other-outbox"))
      let epoch = try queue.activate(account)
      let testWatch = WatchJournal(root: root.appendingPathComponent("other-watch"))
      try testWatch.activate(isolated.approve(context: epoch, liveTextAllowed: false))
      func receive(_ value: UInt8) throws -> WatchPhoneOriginal {
        let original = try testWatch.begin(liveText: false)
        let audio = testWatch.audioURL(original)
        try Data(repeating: value, count: 32).write(to: audio)
        let finished = try testWatch.finish(id: original.id, duration: 1)
        return try isolated.receive(file: audio, envelope: WatchAudioEnvelope(capture: finished),
          context: epoch, isCurrent: { true })
      }
      let a = try receive(1), b = try receive(2), c = try receive(3)
      let receipt = try queue.stage(id: a.id, context: epoch, text: "", channel: "watch",
        files: [.init(url: isolated.audioURL(a), filename: "a.m4a", mime: "audio/mp4")])
      let manifest = queue.root.appendingPathComponent(account.key)
        .appendingPathComponent(a.id.uuidString.lowercased()).appendingPathComponent("receipt.json")
      try Data("broken".utf8).write(to: manifest)
      try Data(repeating: 4, count: 32).write(to: isolated.audioURL(b))
      let results = try [a, b, c].map {
        try isolated.stageIfReadable(id: $0.id, context: epoch, journal: queue, voice: nil)
      }
      check(results == [false, false, true])
      let scan = try queue.inspectPending(account: account)
      check(scan.unreadable == 1 && scan.receipts.map(\.id) == [c.id])
      check(try isolated.receipt(id: c.id, context: epoch).scope == .phone)
      rejects { _ = try isolated.receipt(id: a.id, context: epoch) }
      rejects { _ = try isolated.receipt(id: b.id, context: epoch) }
      rejects { _ = try isolated.stageIfReadable(id: a.id, context: context, journal: queue, voice: nil) }
      func recognizes(_ id: UUID, _ hash: String?, _ bytes: Int, _ owner: UUID, _ source: String) -> Bool {
        receipt.matchesEarlierWatchDelivery(id: id.uuidString, kind: "audio", source: source, channel: "watch",
          assets: [(hash, bytes, owner.uuidString)])
      }
      let sha = a.capture.sha256
      check(recognizes(a.id, sha, 32, account.userID, "watchos"))
      check(!recognizes(a.id, sha, 32, UUID(), "watchos"))
      check(!recognizes(a.id, sha, 32, account.userID, "ios"))
      check(!recognizes(b.id, sha, 32, account.userID, "watchos"))
      check(!recognizes(a.id, b.capture.sha256, 32, account.userID, "watchos"))
      check(!recognizes(a.id, sha, 31, account.userID, "watchos"))
      print("X-01 damage stays isolated. X-02 legacy delivery needs the same Watch original and account.")
    }
    check(try phone.binding(context: context)?.id == binding.id)
    check(try phone.approve(context: context, liveTextAllowed: true).id == binding.id)
    try watch.activate(binding)
    let started = try watch.begin(liveText: true)
    try Data([10, 20, 30, 40]).write(to: watch.audioURL(started))
    let capture = try watch.finish(id: started.id, duration: 0.5), envelope = WatchAudioEnvelope(capture: capture)
    let incoming = root.appendingPathComponent("callback-temporary.m4a")
    try Data([10, 20, 30, 40]).write(to: incoming)
    let received = try phone.receive(file: incoming, envelope: envelope, context: context, isCurrent: { true })
    try FileManager.default.removeItem(at: incoming)
    check(try Data(contentsOf: phone.audioURL(received)) == Data([10, 20, 30, 40]))
    let restarted = WatchPhoneStore(root: phone.root)
    var interruptedReceive = received; interruptedReceive.phase = .receiving
    let obligation = phone.root.appendingPathComponent(capture.id.uuidString.lowercased()).appendingPathComponent("obligation.json")
    try JSONEncoder().encode(interruptedReceive).write(to: obligation, options: .atomic)
    try restarted.reconcile(context: context)
    check(try restarted.originals(context: context).first?.phase == .received)
    check(try restarted.originals(context: context).count == 1)
    let orphan = restarted.root.appendingPathComponent(UUID().uuidString)
    try FileManager.default.createDirectory(at: orphan, withIntermediateDirectories: true)
    let retained = orphan.appendingPathComponent("original.m4a")
    try Data([4, 3, 2, 1]).write(to: retained)
    check(try restarted.recoveryIssueCount() == 1)
    check(try restarted.originals(context: context).count == 1)
    check(try Data(contentsOf: retained) == Data([4, 3, 2, 1]))
    check(try restarted.originals(context: context).first?.capture.id == capture.id)
    rejects { _ = try restarted.receipt(id: capture.id, context: context) }
    let speech = SystemVoiceCapture(duration: capture.duration, onDeviceText: "Synthetic live caption",
      transcribe: false, streamFinal: true)
    let staged = try outbox.stage(id: capture.id, context: context, text: "Synthetic live caption", channel: "watch",
      files: [.init(url: restarted.audioURL(received), filename: capture.id.uuidString.lowercased() + ".m4a", mime: "audio/mp4")],
      capturedAt: capture.createdAt, timezone: capture.timezone, voice: speech)
    check(staged.id == capture.id && staged.account == account && staged.createdAt == capture.createdAt)
    check(try outbox.pending(account: account).count == 1)
    check(SystemCaptureReceipt.metadata(channel: "watch", suppliedText: nil, sourceURLs: [], timezone: "UTC")["source"] as? String == "watchos")
    // Simulate termination after stage returned and before the phone wrote
    // its own marker. There is no longer an in-memory final on restart.
    let retry = try restarted.receive(file: watch.audioURL(capture), envelope: envelope, context: context, isCurrent: { true })
    check(retry.phase == .received)
    try restarted.stageForDelivery(id: retry.id, context: context, journal: outbox, voice: nil)
    let recovered = try outbox.pending(account: account)
    check(recovered.count == 1 && recovered.first?.voice == speech && recovered.first?.text == "Synthetic live caption")
    // Exercise the opposite order: the phone uploader resumes first.
    try JSONEncoder().encode(received).write(to: obligation, options: .atomic)
    try restarted.confirmStaging(staged, context: context)
    try outbox.acknowledge(staged, context: context)
    try restarted.stageForDelivery(id: capture.id, context: context, journal: outbox, voice: nil)
    check(try outbox.pending(account: account).isEmpty)
    print("X-02 both restart orders keep one Watch handoff and never recreate a consumed request")
    check(try restarted.receipt(id: capture.id, context: context).scope == .phone)
    try restarted.markSynced(id: capture.id, context: context, version: 1)
    check(try restarted.receipt(id: capture.id, context: context).scope == .service)
    // A repeat of the same original retains identity and durable receipt state.
    let same = try restarted.receive(file: watch.audioURL(capture), envelope: envelope, context: context, isCurrent: { true })
    check(same.capture.id == capture.id && same.phase == .synced)
    check(try restarted.originals(context: context).count == 1)
    let wrong = root.appendingPathComponent("changed.m4a"); try Data([99]).write(to: wrong)
    rejects { _ = try restarted.receive(file: wrong, envelope: envelope, context: context, isCurrent: { true }) }
    check(try Data(contentsOf: restarted.audioURL(same)) == Data([10, 20, 30, 40]))
    rejects { _ = try restarted.receive(file: watch.audioURL(capture), envelope: envelope, context: context, isCurrent: { false }) }
    try restarted.deactivate()
    rejects { _ = try restarted.receipt(id: capture.id, context: context) }
    let otherContext = SystemCaptureContext(account: try SystemCaptureAccount(origin: "https://example.com", userID: UUID()), generation: UUID(), expiresAt: .distantFuture)
    _ = try restarted.approve(context: otherContext, liveTextAllowed: false)
    check(try restarted.originals(context: otherContext).isEmpty)
    rejects { _ = try restarted.receive(file: watch.audioURL(capture), envelope: envelope, context: otherContext, isCurrent: { true }) }
    let returning = SystemCaptureContext(account: account, generation: UUID(), expiresAt: .distantFuture)
    let returningBinding = try restarted.approve(context: returning, liveTextAllowed: false)
    check(try restarted.originals(context: returning).count == 1)
    check(try restarted.receipt(id: capture.id, context: returning).scope == .service)
    rejects { _ = try restarted.receipt(id: capture.id, context: context) }
    // An unknown binding cannot impersonate a previously approved owner.
    var forged = capture
    forged = WatchCaptureManifest(id: capture.id, binding: WatchBinding(id: UUID(), account: account, generation: context.generation),
      createdAt: Date(), timezone: "UTC", liveText: false, phase: .onWatch, duration: 1, bytes: capture.bytes, sha256: capture.sha256)
    rejects { _ = try restarted.receive(file: watch.audioURL(capture), envelope: .init(capture: forged), context: returning, isCurrent: { true }) }
    check(try restarted.isApproved(returningBinding, context: returning))
    check(try !restarted.isApproved(forged.binding, context: returning))
    let pointer = WatchReminderPointer(id: UUID(), accountKey: account.key, generation: returning.generation)
    let request = WatchRequest(kind: .snooze, binding: returningBinding, reminder: pointer)
    let action = try restarted.reminderAction(request, context: returning)
    check(action.fireAt != nil && !action.completed)
    let persisted = try WatchPhoneStore(root: phone.root).reminderAction(request, context: returning)
    check(persisted.fireAt == action.fireAt)
    check(persisted.authorizedRecordID == nil)
    try restarted.authorizeReminderAction(request.id, context: returning, recordID: capture.id.uuidString.lowercased(), version: 2)
    let authorized = try WatchPhoneStore(root: phone.root).reminderAction(request, context: returning)
    check(authorized.authorizedRecordID == capture.id.uuidString.lowercased() && authorized.authorizedVersion == 2)
    rejects { try restarted.authorizeReminderAction(request.id, context: returning, recordID: UUID().uuidString, version: 2) }
    try restarted.completeReminderAction(request.id, context: returning)
    check(try restarted.reminderAction(request, context: returning).completed)
    let wrongPointer = WatchReminderPointer(id: pointer.id, accountKey: account.key, generation: context.generation)
    rejects { _ = try restarted.reminderAction(.init(kind: .snooze, binding: returningBinding, reminder: wrongPointer), context: returning) }
    print("Watch phone intake: \(checks) assertions passed")
  }
}
