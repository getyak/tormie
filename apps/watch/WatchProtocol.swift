import CryptoKit
import Foundation
import Observation

enum WatchCaptureError: LocalizedError, Equatable {
  case connect, busy, damaged, tooLarge, empty, conflict, expired, unavailable
  var errorDescription: String? {
    switch self {
    case .connect: "Open Tormie on iPhone to connect this Watch. Existing recordings are kept."
    case .busy: "Finish the current recording first."
    case .damaged: "This recording needs recovery. Its original has not been removed."
    case .tooLarge: "There is not enough room to save another recording safely."
    case .empty: "No readable audio was saved. Try recording again."
    case .conflict: "This recording has a different original. Both copies are kept for recovery."
    case .expired: "Open Tormie on iPhone to verify your account again."
    case .unavailable: "Connect iPhone to continue. Your recording stays on Watch."
    }
  }
}

@MainActor @Observable final class WatchConnectionCheck {
  private(set) var isChecking = false
  @ObservationIgnored private var recheck = false

  func run(
    retryInitial: Bool = true,
    pause: (Duration) async throws -> Void = { try await Task.sleep(for: $0) },
    attempt: () async -> Bool
  ) async {
    guard !isChecking else { recheck = true; return }
    isChecking = true
    defer { isChecking = false; recheck = false }
    let delays: [Duration] = retryInitial ? [.zero, .seconds(1), .seconds(2), .seconds(4)] : [.zero]
    for delay in delays {
      do {
        if delay > .zero { try await pause(delay) }
        try Task.checkCancellation()
      } catch { return }
      if await attempt() { return }
    }
    while recheck, !Task.isCancelled {
      recheck = false
      if await attempt() { return }
    }
  }
}

struct WatchBinding: Codable, Equatable, Sendable {
  static let offlineLifetime: TimeInterval = 7 * 86400
  let id: UUID
  let account: SystemCaptureAccount
  let generation: UUID
  let approvedAt: Date
  var expiresAt: Date
  var liveTextAllowed: Bool
  static let currentLiveTextPolicyVersion = 1
  var liveTextPolicyVersion: Int?
  var isLiveTextAuthorized: Bool { liveTextAllowed && liveTextPolicyVersion == Self.currentLiveTextPolicyVersion }
  func allowsLiveText(for capture: WatchCaptureManifest?) -> Bool {
    guard isLiveTextAuthorized else { return false }
    guard let capture else { return true }
    return capture.liveText && !capture.wasRecovered && capture.binding == self
  }
  init(id: UUID, account: SystemCaptureAccount, generation: UUID, approvedAt: Date = Date(), liveTextAllowed: Bool = false) {
    self.id = id; self.account = account; self.generation = generation; self.approvedAt = approvedAt
    expiresAt = approvedAt.addingTimeInterval(Self.offlineLifetime); self.liveTextAllowed = liveTextAllowed
    liveTextPolicyVersion = Self.currentLiveTextPolicyVersion
  }
  func isValid(at now: Date = Date()) -> Bool {
    (try? SystemCaptureAccount(origin: account.origin, userID: account.userID)) == account &&
      approvedAt.timeIntervalSince1970.isFinite && expiresAt.timeIntervalSince1970.isFinite &&
      now >= approvedAt.addingTimeInterval(-5) && now < expiresAt &&
      expiresAt > approvedAt && expiresAt.timeIntervalSince(approvedAt) <= Self.offlineLifetime + 1
  }
}

enum WatchSavedPhase: String, Codable, Sendable {
  case recording, recovery, recovered, onWatch, onPhone, synced
  var rank: Int { switch self { case .recording, .recovery: 0; case .recovered, .onWatch: 1; case .onPhone: 2; case .synced: 3 } }
  var label: String {
    switch self {
    case .recording: "Recording"
    case .recovery: "Needs recovery"
    case .recovered: "Recovered on Watch"
    case .onWatch: "On Watch"
    case .onPhone: "On iPhone"
    case .synced: "Synced to Tormie"
    }
  }
}
enum WatchTextPhase: String, Codable, Sendable { case off, queued, transcribing, ready, failed }
struct WatchCaptureManifest: Codable, Equatable, Identifiable, Sendable {
  let id: UUID
  let binding: WatchBinding
  let createdAt: Date
  let timezone: String
  let liveText: Bool
  var phase: WatchSavedPhase = .recording
  var duration: Double = 0
  var bytes: Int = 0
  var sha256: String?
  var syncedAt: Date?
  var textPhase: WatchTextPhase = .off
  var textRevision = 0
  var transcript: String?
  var recordVersion: Int?
  var wasRecovered = false
  var hasOriginal: Bool { sha256 != nil && bytes > 0 }
  /// A pending intent belongs only to the grant that created the recording.
  /// Show actual completed text even if the owner later turns live text off.
  func displayedTextPhase(binding current: WatchBinding?) -> WatchTextPhase {
    guard !wasRecovered, liveText, let current, current.isValid(), current.account == binding.account else { return .off }
    if textPhase == .ready, transcript != nil { return .ready }
    guard current.allowsLiveText(for: self), textPhase != .ready else { return .off }
    return textPhase
  }
  func validate() throws {
    guard binding.isValid(at: createdAt), TimeZone(identifier: timezone) != nil,
      duration.isFinite, duration >= 0, duration <= 305, bytes >= 0, bytes <= WatchWire.maximumAudioBytes,
      sha256 == nil || WatchWire.validHash(sha256!),
      (transcript?.utf8.count ?? 0) <= WatchWire.maximumTextBytes,
      transcript == nil || liveText, recordVersion == nil || recordVersion! > 0
    else { throw WatchCaptureError.damaged }
  }
}

/// Most recent microphone readings, ordered from oldest to newest. Discard
/// stale samples after the display wakes instead of implying uninterrupted UI.
struct WatchInputHistory {
  private(set) var samples: [Double] = []
  private var lastTime: Double?
  mutating func sample(_ level: Double, at elapsed: Double, count: Int) {
    guard elapsed.isFinite, count > 0 else { return }
    if let lastTime, elapsed < lastTime || elapsed - lastTime > 0.6 { samples.removeAll(keepingCapacity: true) }
    if lastTime == elapsed { return }
    lastTime = elapsed
    samples.append(level.isFinite ? max(0, min(level, 1)) : 0)
    if samples.count > count { samples.removeFirst(samples.count - count) }
  }
}
struct WatchAudioEnvelope: Codable, Sendable {
  let version: Int
  let capture: WatchCaptureManifest
  init(capture: WatchCaptureManifest) { version = 1; self.capture = capture }
  func validate() throws {
    try capture.validate()
    guard version == 1, capture.hasOriginal, capture.phase.rank >= 1 else { throw WatchCaptureError.damaged }
  }
}
struct WatchReceipt: Codable, Sendable {
  enum Scope: String, Codable, Sendable { case phone, service }
  let captureID: UUID
  let bindingID: UUID
  let accountKey: String
  let sha256: String
  let scope: Scope
  var textPhase: WatchTextPhase? = nil
  var textRevision = 0
  var transcript: String? = nil
  var recordVersion: Int? = nil
  init(captureID: UUID, bindingID: UUID, accountKey: String, sha256: String, scope: Scope) {
    self.captureID = captureID; self.bindingID = bindingID; self.accountKey = accountKey; self.sha256 = sha256; self.scope = scope
  }
  init(capture: WatchCaptureManifest, scope: Scope) {
    self.init(captureID: capture.id, bindingID: capture.binding.id, accountKey: capture.binding.account.key, sha256: capture.sha256 ?? "", scope: scope)
  }
}
enum WatchWire {
  static let maximumAudioBytes = 12 * 1024 * 1024
  static let maximumMessageBytes = 65536
  static let maximumTextBytes = 24000
  static func validHash(_ value: String) -> Bool { value.count == 64 && value.allSatisfy { "0123456789abcdef".contains($0) } }
  static func encode<T: Encodable>(_ item: T) throws -> Data {
    // Preserve Date's reference-epoch Double exactly. Multiplying through Unix
    // milliseconds can change a binding by one ULP after a disk/wire round trip.
    let encoder = JSONEncoder(); encoder.outputFormatting = [.sortedKeys]
    let data = try encoder.encode(item)
    guard data.count <= maximumMessageBytes else { throw WatchCaptureError.tooLarge }
    return data
  }
  static func decode<T: Decodable>(_ type: T.Type, data: Data) throws -> T {
    guard data.count <= maximumMessageBytes else { throw WatchCaptureError.tooLarge }
    let decoder = JSONDecoder()
    return try decoder.decode(type, from: data)
  }
}

struct WatchCapturePolicy: Sendable {
  enum Phase: String, Sendable { case idle, preparing, recording, finishing, recovery, saved }
  private(set) var phase: Phase = .idle
  private(set) var id: UUID?
  var canNavigate: Bool { phase == .idle || phase == .saved }
  mutating func begin(_ id: UUID) -> Bool {
    guard canNavigate else { return false }; self.id = id; phase = .preparing; return true
  }
  mutating func started(_ id: UUID) -> Bool {
    guard self.id == id, phase == .preparing else { return false }; phase = .recording; return true
  }
  mutating func finish(_ id: UUID) -> Bool {
    guard self.id == id, phase == .recording || phase == .preparing || phase == .recovery else { return false }
    phase = .finishing; return true
  }
  mutating func saved(_ id: UUID, success: Bool) {
    guard self.id == id, phase == .finishing else { return }; phase = success ? .saved : .recovery
  }
  mutating func reset() { guard canNavigate || phase == .preparing else { return }; id = nil; phase = .idle }
}

struct WatchCaptionPreview: Sendable {
  let captureID: UUID
  let attempt: UUID
  private(set) var sequence = 0
  private(set) var text = ""
  mutating func accept(captureID: UUID, attempt: UUID, sequence: Int, text: String) -> Bool {
    guard self.captureID == captureID, self.attempt == attempt, sequence > self.sequence,
      text.utf8.count <= WatchWire.maximumTextBytes else { return false }
    self.sequence = sequence; self.text = text; return true
  }
  static func tail(_ text: String) -> String {
    let tail = text.suffix(160)
    return (tail.startIndex == text.startIndex ? "" : "…") + tail
  }
  static func bounded(_ text: String) -> String {
    var result = "", count = 0
    for character in text {
      let bytes = String(character).utf8.count
      if count + bytes > WatchWire.maximumTextBytes - 3 { return result + "…" }
      result.append(character); count += bytes
    }
    return result
  }
}
