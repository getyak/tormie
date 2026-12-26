import Foundation

struct WatchContextEnvelope: Codable, Sendable {
  var version = 1
  var binding: WatchBinding?
}
struct WatchReminderPointer: Codable, Equatable, Identifiable, Sendable {
  let id: UUID
  let accountKey: String
  let generation: UUID
  func belongs(to binding: WatchBinding) -> Bool {
    WatchWire.validHash(accountKey) && accountKey == binding.account.key && generation == binding.generation
  }
}
struct WatchReminderSnapshot: Codable, Equatable, Sendable {
  let pointer: WatchReminderPointer
  let recordID: UUID
  let version: Int
  let text: String
  let derived: Bool
  var expiresAt = Date().addingTimeInterval(300)
  func valid(for pointer: WatchReminderPointer, binding: WatchBinding, at now: Date = Date()) -> Bool {
    self.pointer == pointer && pointer.belongs(to: binding) && binding.isValid(at: now) &&
      version > 0 && text.utf8.count <= WatchWire.maximumTextBytes && expiresAt > now && expiresAt.timeIntervalSince(now) <= 301
  }
}
struct WatchRequest: Codable, Sendable {
  enum Kind: String, Codable, Sendable { case hello, startText, audio, endText, correctText, review, snooze, reviewed }
  var id = UUID()
  var createdAt = Date()
  let kind: Kind
  let binding: WatchBinding?
  let captureID: UUID?
  let attempt: UUID?
  let sequence: Int?
  let pcm: Data?
  let capture: WatchCaptureManifest?
  let reminder: WatchReminderPointer?
  var correction: String?
  var expectedVersion: Int?
  init(kind: Kind, binding: WatchBinding? = nil, captureID: UUID? = nil, attempt: UUID? = nil,
    sequence: Int? = nil, pcm: Data? = nil, capture: WatchCaptureManifest? = nil, reminder: WatchReminderPointer? = nil) {
    self.kind = kind; self.binding = binding; self.captureID = captureID; self.attempt = attempt
    self.sequence = sequence; self.pcm = pcm; self.capture = capture; self.reminder = reminder
  }
  func validate() throws {
    if kind != .correctText && (correction != nil || expectedVersion != nil) { throw WatchCaptureError.damaged }
    guard kind != .hello else {
      guard pcm == nil, capture == nil, reminder == nil else { throw WatchCaptureError.damaged }; return
    }
    guard let binding, binding.isValid(), abs(createdAt.timeIntervalSinceNow) <= 60 else { throw WatchCaptureError.connect }
    switch kind {
    case .hello: break
    case .startText:
      guard let capture, capture.id == captureID, capture.binding == binding, attempt != nil else { throw WatchCaptureError.damaged }
      try capture.validate()
    case .audio:
      guard captureID != nil, attempt != nil, let sequence, sequence > 0, sequence <= 1501,
        let pcm, !pcm.isEmpty, pcm.count <= 6400, pcm.count % 2 == 0 else { throw WatchCaptureError.damaged }
    case .endText:
      guard captureID != nil, attempt != nil, pcm == nil else { throw WatchCaptureError.damaged }
    case .correctText:
      guard captureID != nil, let expectedVersion, expectedVersion > 0, expectedVersion < Int.max,
        let correction, correction.utf8.count <= WatchWire.maximumTextBytes - 3,
        pcm == nil, capture == nil, reminder == nil, sequence == nil, attempt == nil else { throw WatchCaptureError.damaged }
    case .review, .snooze, .reviewed:
      guard let reminder, reminder.belongs(to: binding), pcm == nil else { throw WatchCaptureError.connect }
    }
  }
}
struct WatchCaptionUpdate: Codable, Sendable {
  enum Phase: String, Codable, Sendable { case connecting, listening, live, paused }
  let captureID: UUID
  let attempt: UUID
  let sequence: Int
  let phase: Phase
  let text: String
  func validate() throws {
    guard sequence >= 0, text.utf8.count <= WatchWire.maximumTextBytes else { throw WatchCaptureError.damaged }
  }
}
struct WatchReply: Codable, Sendable {
  let requestID: UUID
  var ok = true
  var context: WatchContextEnvelope?
  var caption: WatchCaptionUpdate?
  var receipt: WatchReceipt?
  var reminder: WatchReminderSnapshot?
  var errorCode: String?
}

/// Every PCM frame is authorized against the active owner generation, exact
/// capture/attempt and consecutive sequence. A failed frame never advances it.
struct WatchRelayGate: Sendable {
  let capture: WatchCaptureManifest
  let attempt: UUID
  private(set) var sequence = 0
  private(set) var bytes = 0
  init(capture: WatchCaptureManifest, attempt: UUID, current: WatchBinding) throws {
    try capture.validate()
    guard current.isValid(), current.allowsLiveText(for: capture),
      capture.liveText, !capture.wasRecovered, capture.phase == .recording,
      current.account == capture.binding.account, current.generation == capture.binding.generation,
      Date().timeIntervalSince(capture.createdAt) >= -5, Date().timeIntervalSince(capture.createdAt) <= 305 else { throw WatchCaptureError.connect }
    self.capture = capture; self.attempt = attempt
  }
  // Only seal a continuous recording. Legacy endText is cancellation.
  func completed(_ request: WatchRequest, current: WatchBinding) -> WatchCaptureManifest? {
    guard request.kind == .endText, request.captureID == capture.id, request.attempt == attempt,
      request.sequence == sequence, sequence > 0, request.binding == capture.binding,
      let saved = request.capture, (try? saved.validate()) != nil, saved.id == capture.id,
      saved.binding == capture.binding, saved.createdAt == capture.createdAt,
      saved.phase == .onWatch, saved.hasOriginal, saved.liveText, !saved.wasRecovered,
      current.isValid(), current.allowsLiveText(for: saved),
      abs(Double(bytes) / 32000 - saved.duration) < 0.25 else { return nil }
    return saved
  }
  mutating func accept(_ request: WatchRequest, current: WatchBinding) throws -> Data {
    try request.validate()
    guard current.isValid(), current.allowsLiveText(for: capture), current.account == capture.binding.account,
      current.generation == capture.binding.generation, request.binding == capture.binding,
      request.kind == .audio, request.captureID == capture.id, request.attempt == attempt,
      request.sequence == sequence + 1, let pcm = request.pcm, bytes + pcm.count <= 300 * 32000
    else { throw WatchCaptureError.connect }
    sequence += 1; bytes += pcm.count; return pcm
  }
}

/// Unacknowledged reminder taps survive relaunch and reuse the same command.
/// Refresh transport freshness without moving the phone's fixed snooze instant.
struct WatchReminderCommands {
  let url: URL
  func command(_ kind: WatchRequest.Kind, pointer: WatchReminderPointer, binding: WatchBinding) throws -> WatchRequest {
    guard [.snooze, .reviewed].contains(kind), pointer.belongs(to: binding) else { throw WatchCaptureError.connect }
    var next = WatchRequest(kind: kind, binding: binding, reminder: pointer)
    if FileManager.default.fileExists(atPath: url.path) {
      let old = try WatchWire.decode(WatchRequest.self, data: Data(contentsOf: url))
      if old.kind == kind, old.reminder == pointer, old.binding?.account == binding.account,
        old.binding?.generation == binding.generation { next.id = old.id }
    }
    let data = try WatchWire.encode(next)
    try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
    #if os(watchOS)
    try data.write(to: url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
    #else
    try data.write(to: url, options: .atomic)
    #endif
    return next
  }
  func complete(_ id: UUID) throws {
    guard FileManager.default.fileExists(atPath: url.path),
      try WatchWire.decode(WatchRequest.self, data: Data(contentsOf: url)).id == id else { return }
    try FileManager.default.removeItem(at: url)
  }
}

/// A delayed start or end must not displace a newer preview for this original.
struct WatchRelayOrder {
  private struct Entry { let attempt: UUID; let started: Date; var ended: Bool }
  private var entries: [UUID: Entry] = [:]
  mutating func start(_ request: WatchRequest) throws {
    guard let id = request.captureID, let attempt = request.attempt else { throw WatchCaptureError.damaged }
    if let old = entries[id] {
      guard !old.ended || old.attempt != attempt else { throw WatchCaptureError.expired }
      guard old.attempt == attempt || request.createdAt > old.started else { throw WatchCaptureError.expired }
    }
    if entries[id] == nil, entries.count >= 256 { entries = entries.filter { Date().timeIntervalSince($0.value.started) < 360 } }
    guard entries.count < 256 || entries[id] != nil else { throw WatchCaptureError.tooLarge }
    entries[id] = Entry(attempt: attempt, started: request.createdAt, ended: false)
  }
  mutating func end(_ request: WatchRequest) {
    guard let id = request.captureID, let attempt = request.attempt else { return }
    if let old = entries[id], old.attempt != attempt { return }
    entries[id] = Entry(attempt: attempt, started: entries[id]?.started ?? request.createdAt, ended: true)
  }
}
