import Foundation

@main struct WatchCoreTests {
  static var checks = 0
  static func check(_ value: Bool, _ message: String = #function, line: UInt = #line) {
    checks += 1; precondition(value, "Assertion \(checks) at line \(line): " + message)
  }
  static func rejects(_ work: () throws -> Void) { do { try work(); fatalError("Invalid operation was accepted") } catch { checks += 1 } }
  static func main() throws {
    let root = FileManager.default.temporaryDirectory.appendingPathComponent("tormie-watch-test-" + UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: root) }
    let now = Date(), account = try SystemCaptureAccount(origin: "https://example.com", userID: UUID())
    let binding = WatchBinding(id: UUID(), account: account, generation: UUID(), approvedAt: now, liveTextAllowed: true)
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
    check(try reopened.records(binding: other).isEmpty)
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
    print("Watch core: \(checks) assertions passed")
  }
}
