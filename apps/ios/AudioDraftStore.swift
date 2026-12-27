import Foundation

// Recording provenance is local. Recovery can always offer an explicit
// picker, but may only preselect a take from this exact destination.
enum AudioDraftSource: Codable, Equatable, Sendable {
  case notes
  case chat(String)
  case discussion(String)

  func preferred(in drafts: [AudioDraft]) -> UUID? {
    drafts.first { $0.source == self }?.id
  }
}

struct AudioDraft: Codable, Identifiable, Sendable {
  var id: UUID
  var identity: WorkspaceIdentity
  var createdAt: String
  var timezone: String
  var phase: String
  var pendingCapture: QueuedCapture?
  var linkedRecordID: String?
  var transcript: String? = nil
  var reviewedTranscript: String? = nil
  var streamFinal: Bool? = nil
  var manuallyEdited: Bool? = nil
  var interrupted: Bool? = nil
  // Only a completed writer can attest to the size. A shorter surviving file
  // remains available for review but cannot trigger automatic recognition.
  var finishedBytes: Int? = nil
  var source: AudioDraftSource? = nil

  var finishedCleanly: Bool { phase == "ready" && interrupted != true }
  // Already interrupted originals remain available for deliberate salvage.
  // A take presented as complete must still match the writer's byte count.
  var handoffBytes: Int? { finishedCleanly ? finishedBytes : nil }

  var canSkipEmptyRecording: Bool {
    finishedCleanly && pendingCapture == nil && linkedRecordID == nil && manuallyEdited != true &&
      streamFinal != true && reviewedTranscript == nil &&
      transcript?.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty != false
  }

  func allowsAutomaticTranscription(freshRecordingID: UUID?) -> Bool {
    id == freshRecordingID && finishedCleanly && pendingCapture == nil && reviewedTranscript == nil && manuallyEdited != true
  }
}
enum AudioDraftError: LocalizedError {
  case wrongOwner, invalidManifest, pendingMismatch, missingAudio
  var errorDescription: String? {
    switch self {
    case .wrongOwner: return "This recording belongs to another account or service."
    case .invalidManifest:
      return "A recording recovery entry could not be read. Its audio has not been removed."
    case .pendingMismatch:
      return "This recording already has a pending save. Retry that saved version."
    case .missingAudio: return "The original recording is unavailable on this device."
    }
  }
}

// This directory is intentionally separate from the historical unbound global
// audio folder. Only the exact origin+UUID directory is ever enumerated.
struct AudioDraftStore: Sendable {
  var root: URL
  init(
    root: URL = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)
      .first!.appendingPathComponent("Tormie-Account-Audio")
  ) { self.root = root }
  func erase(identity: WorkspaceIdentity) throws {
    let directory=folder(identity);if FileManager.default.fileExists(atPath:directory.path) { try FileManager.default.removeItem(at:directory) }
  }
  func begin(identity: WorkspaceIdentity, source: AudioDraftSource = .notes) throws -> AudioDraft {
    let draft = AudioDraft(
      id: UUID(), identity: identity, createdAt: ISO8601DateFormatter().string(from: Date()),
      timezone: TimeZone.current.identifier, phase: "recording", source: source)
    try FileManager.default.createDirectory(at: folder(identity), withIntermediateDirectories: true)
    try write(draft)
    return draft
  }
  func load(identity: WorkspaceIdentity, id: UUID) throws -> AudioDraft {
    var draft = try readManifest(identity: identity, id: id)
    if draft.phase == "ready", let expected = draft.finishedBytes {
      let current = try? originalSize(identity: identity, draft: draft)
      if current != expected { draft.interrupted = true }
    }
    return draft
  }
  private func originalSize(identity: WorkspaceIdentity, draft: AudioDraft) throws -> Int {
    let url = try audioURL(identity: identity, draft: draft)
    let info = try url.resourceValues(forKeys: [.fileSizeKey, .isRegularFileKey, .isSymbolicLinkKey])
    guard info.isRegularFile == true, info.isSymbolicLink != true,
      let bytes = info.fileSize, bytes > 0 else { throw AudioDraftError.missingAudio }
    return bytes
  }
  private func readManifest(identity: WorkspaceIdentity, id: UUID) throws -> AudioDraft {
    let draft = try JSONDecoder().decode(
      AudioDraft.self, from: Data(contentsOf: manifestURL(identity: identity, id: id)))
    guard draft.identity == identity else { throw AudioDraftError.wrongOwner }
    guard draft.id == id, ["recording", "ready", "linked", "canceled"].contains(draft.phase) else {
      throw AudioDraftError.invalidManifest
    }
    return draft
  }
  func audioURL(identity: WorkspaceIdentity, draft: AudioDraft) throws -> URL {
    guard draft.identity == identity else { throw AudioDraftError.wrongOwner }
    // The path comes from the UUID, never from mutable manifest filenames.
    return folder(identity).appendingPathComponent(draft.id.uuidString.lowercased() + ".m4a")
  }
  func recoverable(identity: WorkspaceIdentity) throws -> [AudioDraft] {
    try inspect(identity: identity).drafts
  }
  func inspect(identity: WorkspaceIdentity) throws -> (drafts: [AudioDraft], unreadable: Int) {
    let directory = folder(identity)
    guard FileManager.default.fileExists(atPath: directory.path) else { return ([], 0) }
    guard try directory.resourceValues(forKeys: [.isSymbolicLinkKey]).isSymbolicLink != true else {
      throw AudioDraftError.invalidManifest
    }
    var drafts: [AudioDraft] = []
    var unreadable = 0
    for file in try FileManager.default.contentsOfDirectory(
      at: directory, includingPropertiesForKeys: nil) where file.pathExtension == "json"
    {
      do {
        let info = try file.resourceValues(forKeys: [.isRegularFileKey, .isSymbolicLinkKey])
        guard info.isRegularFile == true, info.isSymbolicLink != true,
          let id = UUID(uuidString: file.deletingPathExtension().lastPathComponent) else {
          throw AudioDraftError.invalidManifest
        }
        var draft = try readManifest(identity: identity, id: id)
        guard draft.linkedRecordID == nil, draft.phase != "canceled", draft.phase != "linked" else { continue }
        let bytes = try originalSize(identity: identity, draft: draft)
        if let expected = draft.finishedBytes, expected != bytes { draft.interrupted = true }
        drafts.append(draft)
      } catch { unreadable += 1 }
    }
    return (drafts.sorted {
      $0.createdAt > $1.createdAt
        || ($0.createdAt == $1.createdAt && $0.id.uuidString > $1.id.uuidString)
    }, unreadable)
  }
  // Explicit cancellation hides only an uncommitted draft. Retain its original
  // bytes, just as we retain originals after a successful service save.
  func cancel(identity: WorkspaceIdentity, id: UUID) throws {
    var draft = try load(identity: identity, id: id)
    guard draft.pendingCapture == nil, draft.linkedRecordID == nil else {
      throw AudioDraftError.pendingMismatch
    }
    draft.phase = "canceled"
    try write(draft)
  }
  func discard(identity: WorkspaceIdentity, id: UUID) throws {
    let draft = try load(identity: identity, id: id)
    try cancel(identity: identity, id: id)
    let url = try audioURL(identity: identity, draft: draft)
    if FileManager.default.fileExists(atPath: url.path) { try FileManager.default.removeItem(at: url) }
  }
  @discardableResult func keepReviewedTranscript(identity: WorkspaceIdentity, id: UUID, text: String) throws -> AudioDraft {
    var draft = try load(identity: identity, id: id)
    guard ["ready", "recording"].contains(draft.phase), draft.pendingCapture == nil, draft.linkedRecordID == nil,
      text.utf8.count <= 256_000 else { throw AudioDraftError.pendingMismatch }
    _ = try originalSize(identity: identity, draft: draft)
    if draft.phase == "recording" { draft.interrupted = true }
    draft.phase = "ready"
    draft.transcript = nil
    draft.manuallyEdited = true
    draft.reviewedTranscript = text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? nil : text
    try write(draft)
    return draft
  }
  func finish(identity: WorkspaceIdentity, id: UUID, interrupted: Bool = false) throws {
    var draft = try load(identity: identity, id: id)
    guard draft.phase == "recording" || draft.phase == "ready",
      draft.pendingCapture == nil, draft.linkedRecordID == nil else { throw AudioDraftError.pendingMismatch }
    let bytes = try originalSize(identity: identity, draft: draft)
    // A second stop can never certify changed bytes or reopen a retired take.
    if let expected = draft.finishedBytes, expected != bytes { draft.interrupted = true }
    if draft.finishedBytes == nil { draft.finishedBytes = bytes }
    draft.phase = "ready"
    if interrupted { draft.interrupted = true }
    try write(draft)
  }
  func keepStreamFinal(identity: WorkspaceIdentity, id: UUID, text: String) throws {
    var draft = try load(identity: identity, id: id)
    guard draft.finishedCleanly, draft.pendingCapture == nil, draft.linkedRecordID == nil,
      draft.manuallyEdited != true, draft.reviewedTranscript == nil,
      !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty, text.utf8.count <= 256_000 else { return }
    draft.transcript = nil
    draft.streamFinal = true
    draft.reviewedTranscript = text
    try write(draft)
  }
  func keepTranscript(identity: WorkspaceIdentity, id: UUID, text: String) throws {
    var draft = try load(identity: identity, id: id)
    guard draft.phase == "ready", draft.pendingCapture == nil, draft.linkedRecordID == nil,
      draft.manuallyEdited != true, draft.reviewedTranscript == nil, draft.streamFinal != true,
      text.utf8.count <= 256_000 else { return }
    draft.transcript = text
    try write(draft)
  }
  func keepPending(identity: WorkspaceIdentity, id: UUID, capture: QueuedCapture) throws {
    var draft = try load(identity: identity, id: id)
    guard capture.id == id, draft.phase != "canceled", draft.linkedRecordID == nil else {
      throw AudioDraftError.pendingMismatch
    }
    let encoder = JSONEncoder()
    encoder.outputFormatting = [.sortedKeys]
    if let pending = draft.pendingCapture, try encoder.encode(pending) != encoder.encode(capture) {
      throw AudioDraftError.pendingMismatch
    }
    draft.pendingCapture = capture
    try write(draft)
  }
  func confirmLinked(identity: WorkspaceIdentity, id: UUID, recordID: String) throws {
    guard !recordID.isEmpty else { throw AudioDraftError.invalidManifest }
    var draft = try load(identity: identity, id: id)
    draft.linkedRecordID = recordID
    draft.phase = "linked"
    try write(draft)
  }
  private func folder(_ identity: WorkspaceIdentity) -> URL {
    root.appendingPathComponent(identity.storageKey, isDirectory: true)
  }
  private func manifestURL(identity: WorkspaceIdentity, id: UUID) -> URL {
    folder(identity).appendingPathComponent(id.uuidString.lowercased() + ".json")
  }
  private func write(_ draft: AudioDraft) throws {
    // Only begin() creates an owner directory. Late callbacks cannot recreate it.
    let target = manifestURL(identity: draft.identity, id: draft.id)
    try JSONEncoder().encode(draft).write(to: target, options: .atomic)
    #if os(iOS)
      try FileManager.default.setAttributes(
        [.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication],
        ofItemAtPath: target.path)
    #endif
  }
}
