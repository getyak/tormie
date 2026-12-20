import Foundation

@main struct WatchRelayTests {
  static var checks = 0
  static func check(_ value: Bool, line: UInt = #line) { checks += 1; precondition(value, "Relay assertion \(checks) at line \(line)") }
  static func rejects(_ body: () throws -> Void) { do { try body(); fatalError("Invalid relay request accepted") } catch { checks += 1 } }
  static func main() throws {
    let account = try SystemCaptureAccount(origin: "https://example.com", userID: UUID())
    let binding = WatchBinding(id: UUID(), account: account, generation: UUID(), liveTextAllowed: true)
    let capture = WatchCaptureManifest(id: UUID(), binding: binding, createdAt: Date(), timezone: "UTC", liveText: true)
    let attempt = UUID()
    var gate = try WatchRelayGate(capture: capture, attempt: attempt, current: binding)
    let packet = WatchRequest(kind: .audio, binding: binding, captureID: capture.id, attempt: attempt, sequence: 1, pcm: Data(repeating: 0, count: 6400))
    check(try gate.accept(packet, current: binding) == packet.pcm)
    rejects { _ = try gate.accept(packet, current: binding) }
    rejects { _ = try gate.accept(WatchRequest(kind: .audio, binding: binding, captureID: UUID(), attempt: attempt, sequence: 2, pcm: Data([0, 0])), current: binding) }
    rejects { _ = try gate.accept(WatchRequest(kind: .audio, binding: binding, captureID: capture.id, attempt: UUID(), sequence: 2, pcm: Data([0, 0])), current: binding) }
    rejects { _ = try gate.accept(WatchRequest(kind: .audio, binding: binding, captureID: capture.id, attempt: attempt, sequence: 2, pcm: Data(repeating: 0, count: 6402)), current: binding) }
    rejects { _ = try gate.accept(WatchRequest(kind: .audio, binding: binding, captureID: capture.id, attempt: attempt, sequence: 2, pcm: Data([0])), current: binding) }
    let changedGeneration = WatchBinding(id: UUID(), account: account, generation: UUID(), liveTextAllowed: true)
    rejects { _ = try gate.accept(WatchRequest(kind: .audio, binding: binding, captureID: capture.id, attempt: attempt, sequence: 2, pcm: Data([0, 0])), current: changedGeneration) }
    check(try gate.accept(WatchRequest(kind: .audio, binding: binding, captureID: capture.id, attempt: attempt, sequence: 2, pcm: Data([0, 0])), current: binding) == Data([0, 0]))
    var saved = capture
    saved.phase = .onWatch; saved.bytes = 1024; saved.sha256 = String(repeating: "a", count: 64); saved.duration = 0.2
    func finish(_ saved: WatchCaptureManifest, sequence: Int = 2) -> WatchCaptureManifest? {
      gate.completed(.init(kind: .endText, binding: binding, captureID: capture.id, attempt: attempt,
        sequence: sequence, capture: saved), current: binding)
    }
    check(finish(saved) == saved)
    check(finish(saved, sequence: 1) == nil)
    saved.duration = 20; check(finish(saved) == nil)
    saved.duration = 0.2; saved.wasRecovered = true; check(finish(saved) == nil)
    var noConsent = binding; noConsent.liveTextAllowed = false
    rejects { _ = try WatchRelayGate(capture: capture, attempt: attempt, current: noConsent) }
    var recovered = capture; recovered.wasRecovered = true
    rejects { _ = try WatchRelayGate(capture: recovered, attempt: attempt, current: binding) }
    var correction = WatchRequest(kind: .correctText, binding: binding, captureID: capture.id)
    rejects { try correction.validate() }
    correction.correction = "Corrected words"; correction.expectedVersion = 1
    try correction.validate()
    check(try WatchWire.decode(WatchRequest.self, data: WatchWire.encode(correction)).correction == "Corrected words")
    correction.correction = String(repeating: "a", count: WatchWire.maximumTextBytes)
    rejects { try correction.validate() }
    let hello = WatchRequest(kind: .hello)
    try hello.validate(); check(try WatchWire.decode(WatchRequest.self, data: WatchWire.encode(hello)).kind == .hello)
    let pointer = WatchReminderPointer(id: UUID(), accountKey: account.key, generation: binding.generation)
    check(pointer.belongs(to: binding) && !pointer.belongs(to: changedGeneration))
    let review = WatchRequest(kind: .review, binding: binding, reminder: pointer)
    try review.validate(); check(review.reminder?.id == pointer.id)
    rejects { try WatchRequest(kind: .review, binding: changedGeneration, reminder: pointer).validate() }
    var preview = WatchCaptionPreview(captureID: capture.id, attempt: attempt)
    check(preview.accept(captureID: capture.id, attempt: attempt, sequence: 1, text: "First words"))
    let update = WatchCaptionUpdate(captureID: capture.id, attempt: attempt, sequence: 2, phase: .paused, text: preview.text)
    try update.validate(); check(update.text == "First words")
    let root = FileManager.default.temporaryDirectory.appendingPathComponent("watch-command-" + UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: root) }
    let commands = WatchReminderCommands(url: root.appendingPathComponent("command.json"))
    let first = try commands.command(.snooze, pointer: pointer, binding: binding)
    let relaunched = WatchReminderCommands(url: commands.url)
    let retried = try relaunched.command(.snooze, pointer: pointer, binding: binding)
    check(first.id == retried.id)
    try relaunched.complete(UUID())
    check(try relaunched.command(.snooze, pointer: pointer, binding: binding).id == first.id)
    try relaunched.complete(first.id)
    check(try relaunched.command(.snooze, pointer: pointer, binding: binding).id != first.id)
    rejects { _ = try commands.command(.snooze, pointer: pointer, binding: changedGeneration) }
    var order = WatchRelayOrder()
    var oldStart = WatchRequest(kind: .startText, binding: binding, captureID: capture.id, attempt: attempt, capture: capture)
    oldStart.createdAt = Date().addingTimeInterval(-2)
    let newStart = WatchRequest(kind: .startText, binding: binding, captureID: capture.id, attempt: UUID(), capture: capture)
    try order.start(newStart)
    rejects { try order.start(oldStart) }
    order.end(.init(kind: .endText, binding: binding, captureID: capture.id, attempt: attempt))
    try order.start(newStart); checks += 1
    order.end(.init(kind: .endText, binding: binding, captureID: capture.id, attempt: newStart.attempt))
    rejects { try order.start(newStart) }
    var expired = packet; expired.createdAt = Date().addingTimeInterval(-61)
    rejects { try expired.validate() }
    print("Watch relay: \(checks) assertions passed")
  }
}
