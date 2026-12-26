import Foundation

enum SystemRecordingDestination: String, Codable, Sendable {
  case notes, chat
}

/// Consume explicit new-recording intent once; viewing a session never starts one.
struct SystemRecordingEntry {
  let startImmediately: Bool
  var requestedID: UUID? = nil
  private var consumed = false

  init(startImmediately: Bool, requestedID: UUID? = nil) {
    self.startImmediately = startImmediately; self.requestedID = requestedID
  }
  mutating func claimStart(isForeground: Bool, phase: SystemRecordingState.Phase, savingDraft: Bool) -> Bool {
    guard !consumed, isForeground else { return false }
    consumed = true
    return startImmediately && requestedID == nil && phase == .idle && !savingDraft
  }
}

struct SystemRecordingState {
  static let maximumDuration: TimeInterval = 3600
  enum Phase { case idle, preparing, recording, paused, finishing }
  private(set) var phase: Phase = .idle
  private(set) var id: UUID?
  private(set) var account: SystemCaptureAccount?
  mutating func begin(id: UUID, account: SystemCaptureAccount) -> Bool {
    guard phase == .idle else { return false }
    self.id = id; self.account = account; phase = .preparing; return true
  }
  mutating func started(id: UUID) -> Bool {
    guard self.id == id, phase == .preparing else { return false }
    phase = .recording; return true
  }
  mutating func pause(id: UUID) -> Bool {
    guard self.id == id, phase == .recording else { return false }
    phase = .paused; return true
  }
  mutating func resume(id: UUID) -> Bool {
    guard self.id == id, phase == .paused else { return false }
    phase = .recording; return true
  }
  mutating func claimFinish(id: UUID, account: SystemCaptureAccount) -> Bool {
    guard self.id == id, self.account == account, phase == .recording || phase == .paused else { return false }
    phase = .finishing; return true
  }
  mutating func completeFinish(id: UUID, account: SystemCaptureAccount) -> Bool {
    guard self.id == id, self.account == account, phase == .finishing else { return false }
    end(); return true
  }
  mutating func end() { phase = .idle; id = nil; account = nil }
}

struct SystemRecordingClock {
  private(set) var accumulated: TimeInterval = 0
  private(set) var runningSince: TimeInterval?

  func elapsed(at now: TimeInterval) -> TimeInterval {
    accumulated + (runningSince.map { max(0, now - $0) } ?? 0)
  }
  mutating func resume(at now: TimeInterval) {
    if runningSince == nil { runningSince = now }
  }
  mutating func pause(at now: TimeInterval) {
    accumulated = elapsed(at: now); runningSince = nil
  }
}

@MainActor enum CaptureMicrophoneGate {
  private static var owner: UUID?
  static func acquire(_ id: UUID) -> Bool {
    guard owner == nil || owner == id else { return false }
    owner = id; return true
  }
  static func release(_ id: UUID) { if owner == id { owner = nil } }
}

struct SystemRecordingDraft: Codable, Identifiable, Sendable {
  let id: UUID
  let account: SystemCaptureAccount
  let createdAt: Date
  let timezone: String
  var phase: String
  var voice: SystemVoiceCapture?
  // The provisional stream belongs to this local draft, never to the upload.
  var preview: String? = nil

  mutating func prepareReview(duration: Double, terminal: String?, continuous: Bool,
    localText: String?, provisional: String) {
    // A reconnected stream may return a perfectly valid final for its last
    // segment. Only a stream spanning the whole take can finalize the note.
    let final = continuous && terminal?.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty == false
      ? terminal : nil
    let text = final ?? localText
    phase = "ready"
    voice = SystemVoiceCapture(duration: duration, onDeviceText: text, transcribe: false, streamFinal: final != nil)
    preview = text == nil && !provisional.isEmpty ? provisional : nil
  }

  func shouldTranscribeOnSave(fresh: Bool, requested: Bool) -> Bool {
    guard fresh, requested, let voice else { return false }
    return voice.reviewed != true && voice.streamFinal != true && voice.onDeviceText == nil
  }

  mutating func review(_ words: String, duration: Double) {
    let text = words.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? nil : words
    voice = SystemVoiceCapture(duration: duration, onDeviceText: text, transcribe: false, reviewed: true)
    preview = nil
  }
}
struct SystemRecordingDraftStore: Sendable {
  var root = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent("Tormie-System-Recordings")
  private func folder(_ account: SystemCaptureAccount) -> URL { root.appendingPathComponent(account.key) }
  func audioURL(_ draft: SystemRecordingDraft) -> URL { folder(draft.account).appendingPathComponent(draft.id.uuidString.lowercased() + ".m4a") }
  private func manifest(_ draft: SystemRecordingDraft) -> URL { folder(draft.account).appendingPathComponent(draft.id.uuidString.lowercased() + ".json") }
  func begin(account: SystemCaptureAccount) throws -> SystemRecordingDraft {
    let draft = SystemRecordingDraft(id: UUID(), account: account, createdAt: .now, timezone: TimeZone.current.identifier, phase: "recording")
    try FileManager.default.createDirectory(at: folder(account), withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
    try write(draft); return draft
  }
  private func write(_ draft: SystemRecordingDraft) throws {
    // A delayed handoff must fail if deletion already removed the directory.
    #if os(iOS)
    try JSONEncoder().encode(draft).write(to: manifest(draft), options: [.atomic, .completeFileProtection])
    #else
    try JSONEncoder().encode(draft).write(to: manifest(draft), options: .atomic)
    #endif
  }
  func ready(_ draft: SystemRecordingDraft, voice: SystemVoiceCapture? = nil) throws {
    guard (try audioURL(draft).resourceValues(forKeys: [.fileSizeKey]).fileSize ?? 0) > 0 else { throw SystemCaptureError.damaged }
    var next = draft
    next.phase = "ready"
    if let voice { next.voice = voice }
    try write(next)
  }
  func markStaged(_ draft: SystemRecordingDraft) throws { var next = draft; next.phase = "staged"; try write(next) }
  private func markDiscarded(_ draft: SystemRecordingDraft) throws { var next = draft; next.phase = "discarded"; try write(next) }
  func discard(_ draft: SystemRecordingDraft) throws {
    try markDiscarded(draft)
    let audio = audioURL(draft)
    if FileManager.default.fileExists(atPath: audio.path) { try FileManager.default.removeItem(at: audio) }
  }
  func recover(account: SystemCaptureAccount) throws -> [SystemRecordingDraft] {
    guard FileManager.default.fileExists(atPath: folder(account).path) else { return [] }
    return try FileManager.default.contentsOfDirectory(at: folder(account), includingPropertiesForKeys: nil).compactMap { url -> SystemRecordingDraft? in
      guard url.pathExtension == "json", let id = UUID(uuidString: url.deletingPathExtension().lastPathComponent) else { return nil }
      let draft = try JSONDecoder().decode(SystemRecordingDraft.self, from: Data(contentsOf: url))
      guard draft.account == account, draft.id == id, ["recording", "ready", "staged", "discarded"].contains(draft.phase) else { throw SystemCaptureError.damaged }
      guard ["recording", "ready"].contains(draft.phase),
        ((try? audioURL(draft).resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0) > 0 else { return nil }
      return draft
    }.sorted { $0.createdAt > $1.createdAt }
  }
}

enum SystemRecordingLink {
  static func url(id: String) -> URL {
    guard let id = UUID(uuidString: id) else { return SystemCaptureMode.search.url }
    return URL(string: "tormie://recording/" + id.uuidString.lowercased())!
  }
  static func sessionID(url: URL) -> UUID? {
    guard let parts = URLComponents(url: url, resolvingAgainstBaseURL: false), parts.scheme == "tormie",
      parts.host == "recording", parts.user == nil, parts.password == nil, parts.port == nil,
      parts.query == nil, parts.fragment == nil, parts.path.split(separator: "/").count == 1 else { return nil }
    return UUID(uuidString: String(parts.path.dropFirst()))
  }
}
