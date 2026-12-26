import Foundation

enum SystemRecordingDestination: String, Codable, Sendable {
  case notes, chat, writing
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

// A stop request is bound to the recording and the exact published account
// generation. Only the in-memory request may resume after unlock. A process
// restart recovers the original as a draft without granting permission to send.
struct SystemRecordingFinish {
  let id: UUID
  let context: SystemCaptureContext
  private(set) var forReview: Bool
  let preview: String
  let usedCloud: Bool
  private(set) var allowsFileTranscription: Bool
  // A finished continuous stream may arrive just as the device locks.
  // Preserve it only in this account's in-memory finish request.
  var terminalCaption: String?
  var finishedBytes: Int? = nil
  private var captionPermission: (@MainActor () -> Bool)?
  // The microphone owner is detached on stop. The in-memory finish request
  // keeps only a weak permission check, including while waiting for unlock.
  mutating func bindCaptionOwner<Owner: AnyObject>(_ owner: Owner,
    authorized: @escaping @MainActor (Owner) -> Bool) {
    captionPermission = { [weak owner] in
      guard let owner else { return false }
      return authorized(owner)
    }
  }
  @MainActor var permittedFinal: String? {
    guard let terminalCaption, captionPermission?() == true else { return nil }
    return terminalCaption
  }
  var sealed: SystemVoiceCapture?
  var handedOff = false

  init(id: UUID, context: SystemCaptureContext, forReview: Bool, preview: String,
    usedCloud: Bool, deviceOnly: Bool, requested: Bool, accountAllows: Bool) {
    self.id = id; self.context = context; self.forReview = forReview
    self.preview = preview; self.usedCloud = usedCloud
    allowsFileTranscription = !deviceOnly && requested && accountAllows
  }

  mutating func recordClosedSize(_ bytes: Int?) {
    guard let bytes, bytes > 0 else {
      // If locked storage cannot attest to the closed original, review it
      // on unlock. Do not automatically send or discard what reappears.
      forReview = true
      allowsFileTranscription = false
      return
    }
    finishedBytes = bytes
  }

  mutating func seal(duration: Double, text: String?, streamFinal: Bool) {
    guard !forReview, sealed == nil else { return }
    sealed = SystemVoiceCapture(duration: duration, onDeviceText: text,
      transcribe: allowsFileTranscription && text == nil && terminalCaption == nil, streamFinal: streamFinal)
  }
}

struct SystemRecordingState {
  static let maximumDuration: TimeInterval = 3600
  enum Phase { case idle, preparing, recording, paused, finishing }
  private(set) var phase: Phase = .idle
  private(set) var id: UUID?
  private(set) var account: SystemCaptureAccount?
  private(set) var waitingForUnlock: SystemRecordingFinish?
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
    guard self.id == id, self.account == account, phase == .finishing, waitingForUnlock == nil else { return false }
    end(); return true
  }
  mutating func waitForUnlock(_ request: SystemRecordingFinish) -> Bool {
    guard phase == .finishing, request.id == id, request.context.account == account,
      waitingForUnlock == nil else { return false }
    waitingForUnlock = request
    return true
  }
  mutating func takeAfterUnlock(current: SystemCaptureContext?) -> SystemRecordingFinish? {
    guard let request = waitingForUnlock, request.id == id, phase == .finishing,
      request.context == current, request.context.account == account else { return nil }
    waitingForUnlock = nil
    return request
  }
  mutating func end() { phase = .idle; id = nil; account = nil; waitingForUnlock = nil }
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
  static var isHeld: Bool { owner != nil }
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
  var finishedBytes: Int? = nil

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
  enum ReviewCheckpoint { case written, needsSpace }
  static func isOutOfSpace(_ error: Error) -> Bool {
    var current: NSError? = error as NSError
    for _ in 0..<5 {
      guard let next = current else { break }
      if next.domain == NSCocoaErrorDomain, next.code == CocoaError.fileWriteOutOfSpace.rawValue { return true }
      if next.domain == NSPOSIXErrorDomain, next.code == Int(ENOSPC) { return true }
      current = next.userInfo[NSUnderlyingErrorKey] as? NSError
    }
    return false
  }
  var writeManifest: @Sendable (Data, URL) throws -> Void = { data, url in
    #if os(iOS)
    try data.write(to: url, options: [.atomic, .completeFileProtection])
    #else
    try data.write(to: url, options: .atomic)
    #endif
  }
  var root = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent("Tormie-System-Recordings")
  private func folder(_ account: SystemCaptureAccount) -> URL { root.appendingPathComponent(account.key) }
  func audioURL(_ draft: SystemRecordingDraft) -> URL { folder(draft.account).appendingPathComponent(draft.id.uuidString.lowercased() + ".m4a") }
  private func manifest(_ draft: SystemRecordingDraft) -> URL { folder(draft.account).appendingPathComponent(draft.id.uuidString.lowercased() + ".json") }
  private func origin(_ draft: SystemRecordingDraft) -> URL {
    manifest(draft).deletingPathExtension().appendingPathExtension("origin")
  }
  func begin(account: SystemCaptureAccount) throws -> SystemRecordingDraft {
    let draft = SystemRecordingDraft(id: UUID(), account: account, createdAt: .now, timezone: TimeZone.current.identifier, phase: "recording")
    try FileManager.default.createDirectory(at: folder(account), withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
    // Create the owner proof before the microphone starts. Never put text,
    // preview content or processing permission in the recovery copy.
    try write(draft, to: origin(draft))
    try write(draft)
    return draft
  }
  private func write(_ draft: SystemRecordingDraft, to destination: URL? = nil) throws {
    // A delayed handoff must fail if deletion already removed the directory.
    try writeManifest(JSONEncoder().encode(draft), destination ?? manifest(draft))
  }
  func checkpointForReview(_ draft: SystemRecordingDraft) throws -> ReviewCheckpoint {
    do { try ready(draft); return .written }
    catch where Self.isOutOfSpace(error) {
      // A full disk can prevent replacing the manifest after the recorder
      // closed successfully. Offer playback only if the original can be read.
      let url = audioURL(draft)
      let info = try url.resourceValues(forKeys: [.isRegularFileKey, .isSymbolicLinkKey])
      guard info.isRegularFile == true, info.isSymbolicLink != true else { throw SystemCaptureError.damaged }
      let file = try FileHandle(forReadingFrom: url)
      defer { try? file.close() }
      guard try file.read(upToCount: 1)?.count == 1 else { throw SystemCaptureError.damaged }
      return .needsSpace
    }
  }
  func measured(_ draft: SystemRecordingDraft, expecting prior: Int? = nil) throws -> SystemRecordingDraft {
    let info = try audioURL(draft).resourceValues(forKeys: [.fileSizeKey, .isRegularFileKey, .isSymbolicLinkKey])
    guard info.isRegularFile == true, info.isSymbolicLink != true, let bytes = info.fileSize, bytes > 0,
      prior == nil || prior == bytes, draft.finishedBytes == nil || draft.finishedBytes == bytes
    else { throw SystemCaptureError.damaged }
    var next = draft
    next.finishedBytes = bytes
    return next
  }
  func ready(_ draft: SystemRecordingDraft, voice: SystemVoiceCapture? = nil) throws {
    var next = try measured(draft)
    next.phase = "ready"
    if let voice { next.voice = voice }
    try write(next)
  }
  // A writer receipt is authoritative even if the second manifest write
  // fails repeatedly. Never offer the original again as an independent note.
  func unclaimedDrafts(_ candidates: [SystemRecordingDraft], active: UUID?,
    claimed: (SystemRecordingDraft) -> Bool, retire: (SystemRecordingDraft) -> Void) -> [SystemRecordingDraft] {
    candidates.filter { draft in
      guard draft.id != active else { return false }
      guard claimed(draft) else { return true }
      retire(draft)
      return false
    }
  }
  func markStaged(_ draft: SystemRecordingDraft) throws {
    var next = draft
    next.phase = "staged"
    do { try write(next) }
    catch where Self.isOutOfSpace(error) {
      // Delivery has its own durable receipt. A same-directory rename can
      // retire the protected manifest without allocating another data file.
      let current = manifest(draft)
      let recorded = try readDraft(at: current, id: draft.id, account: draft.account)
      guard recorded.phase != "discarded" else { throw SystemCaptureError.damaged }
      try FileManager.default.moveItem(at: current, to: current.deletingPathExtension().appendingPathExtension("delivered"))
    }
    try? FileManager.default.removeItem(at: origin(draft))
  }
  private func markDiscarded(_ draft: SystemRecordingDraft) throws {
    var next = draft; next.phase = "discarded"; try write(next)
    try? FileManager.default.removeItem(at: origin(draft))
  }
  func discardEmptyRecording(_ draft: SystemRecordingDraft) throws {
    guard let expected = draft.finishedBytes else { throw SystemCaptureError.damaged }
    try discard(measured(draft, expecting: expected))
  }
  func discard(_ draft: SystemRecordingDraft) throws {
    try markDiscarded(draft)
    let audio = audioURL(draft)
    if FileManager.default.fileExists(atPath: audio.path) { try FileManager.default.removeItem(at: audio) }
  }
  func recover(account: SystemCaptureAccount) throws -> [SystemRecordingDraft] {
    try inspect(account: account).drafts
  }
  private func readDraft(at url: URL, id: UUID, account: SystemCaptureAccount) throws -> SystemRecordingDraft {
    let info = try url.resourceValues(forKeys: [.isRegularFileKey, .isSymbolicLinkKey, .fileSizeKey])
    guard info.isRegularFile == true, info.isSymbolicLink != true, (info.fileSize ?? Int.max) <= 4 * 1024 * 1024
      else { throw SystemCaptureError.damaged }
    let draft = try JSONDecoder().decode(SystemRecordingDraft.self, from: Data(contentsOf: url))
    guard draft.account == account, draft.id == id, ["recording", "ready", "staged", "discarded"].contains(draft.phase)
      else { throw SystemCaptureError.damaged }
    return draft
  }
  func inspect(account: SystemCaptureAccount) throws -> (drafts: [SystemRecordingDraft], unreadable: Int) {
    let directory = folder(account)
    guard FileManager.default.fileExists(atPath: directory.path) else { return ([], 0) }
    guard try directory.resourceValues(forKeys: [.isSymbolicLinkKey]).isSymbolicLink != true else {
      throw SystemCaptureError.damaged
    }
    let files = try FileManager.default.contentsOfDirectory(atPath: directory.path)
    let names = Set(files)
    let ids = Set(files.compactMap { file -> UUID? in
      let name = file as NSString
      guard ["json", "origin", "m4a"].contains(name.pathExtension) else { return nil }
      return UUID(uuidString: name.deletingPathExtension)
    })
    var unreadable = 0, drafts: [SystemRecordingDraft] = []
    for id in ids {
      let key = id.uuidString.lowercased()
      do {
        if names.contains(key + ".delivered") {
          _ = try readDraft(at: directory.appendingPathComponent(key + ".delivered"), id: id, account: account)
          continue
        }
        let primary = key + ".json"
        var recovered = false
        let draft: SystemRecordingDraft
        if names.contains(primary) {
          do { draft = try readDraft(at: directory.appendingPathComponent(primary), id: id, account: account) }
          catch is DecodingError {
            draft = try readDraft(at: directory.appendingPathComponent(key + ".origin"), id: id, account: account)
            recovered = true
          }
        } else {
          draft = try readDraft(at: directory.appendingPathComponent(key + ".origin"), id: id, account: account)
          recovered = true
        }
        if recovered {
          guard draft.phase == "recording", draft.voice == nil, draft.preview == nil else { throw SystemCaptureError.damaged }
        }
        guard draft.phase == "recording" || draft.phase == "ready" else { continue }
        if draft.phase == "recording" && !names.contains(key + ".m4a") { continue }
        let audio = try audioURL(draft).resourceValues(forKeys: [.isRegularFileKey, .isSymbolicLinkKey, .fileSizeKey])
        guard audio.isRegularFile == true, audio.isSymbolicLink != true, (audio.fileSize ?? 0) > 0 else {
          throw SystemCaptureError.damaged
        }
        if recovered { unreadable += 1 }
        drafts.append(draft)
      } catch { unreadable += 1 }
    }
    return (drafts.sorted { $0.createdAt > $1.createdAt }, unreadable)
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
