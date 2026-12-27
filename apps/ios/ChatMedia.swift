import CryptoKit
import Darwin
import Foundation

struct ChatTranscript: Codable, Equatable, Sendable {
  let text: String
  let provider: String
}
extension ChatTranscript {
  // Local words admit short audio, but must not bypass requested bilingual
  // transcription. A completed Doubao stream already covers the original.
  static func heldVoice(final: String?, local: String?, transcribe: Bool) -> ChatTranscript? {
    if let final, !final.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
      return ChatTranscript(text: final, provider: "doubao")
    }
    guard !transcribe, let local else { return nil }
    return ChatTranscript(text: local, provider: "apple-on-device")
  }
}
struct ChatMediaDraft: Codable, Identifiable, Equatable, Sendable {
  var id = UUID()
  let owner: WorkspaceIdentity
  let filename: String
  let fileExtension: String
  let mime: String
  let size: Int
  let sha256: String
  let createdAt: String
  let timezone: String
  var transcript: ChatTranscript? = nil
  var asset: ServiceAsset? = nil
  var source: SourceReference? = nil
  var recordBody: Data? = nil
  var viewingMime: String? = nil
  var viewingSHA: String? = nil
  var viewingSize: Int? = nil
  var visionAsset: ServiceAsset? = nil
  var attachmentInput: AttachmentInput? = nil
  var recordingID: UUID? = nil
  var videoDiaryID: UUID? = nil
  var transcribeOnSend: Bool? = nil
  var transcriptionFailed: Bool? = nil
  var durationSeconds: Double? = nil
  var voiceJobID: String? = nil
  var voiceJobExpectedVersion: Int? = nil
  var voiceJobAssetID: String? = nil
  var voiceJobExpectedUpdatedAt: String? = nil
  var previewAsset: ServiceAsset {
    ServiceAsset(id: id.uuidString.lowercased(), sha256: sha256, filename: filename,
      mimeType: mime, sizeBytes: size, url: nil)
  }
  var supportsPhotoUnderstanding: Bool {
    kind == "image" && viewingMime != nil
  }
  var kind: String { mime.hasPrefix("image/") ? "image" : (mime.hasPrefix("audio/") ? "audio" : (mime.hasPrefix("video/") ? "video" : "file")) }
}
struct ChatDraftSnapshot: Codable, Sendable {
  let owner: WorkspaceIdentity
  var text = ""
  var reference: SourceReference? = nil
  var referenceRecord: ServiceRecord? = nil
  var media: [ChatMediaDraft] = []
  var analyzeImages: Bool? = nil
  var agentID: String? = nil
  var additionalReferences: [SourceReference]? = nil
  var feedbackReplyID: String? = nil
  var noteEditTarget: NoteEditTarget? = nil
  var isEmpty: Bool { text.isEmpty && reference == nil && media.isEmpty }
}

/// A palette has independent authority after its intentional voice interruption.
/// Full original/reference/media snapshots use literal bytes, not canonical ==.
struct ChatEmojiContext: Equatable {
  let owner: WorkspaceIdentity
  let activation: UUID
  let generation: UUID
  let sessionFingerprint: Data
  let draft: Data
  let reference: Data
  let media: Data
  let referenceRevision: Int
  let replyRevision: Int
  let analyzeImages: Bool
}

/// The complete unsent context at the moment voice entry was requested.
struct ChatVoiceContext: Equatable {
  let owner: WorkspaceIdentity
  let activation: UUID
  let workspaceGeneration: UUID
  let text: String
  let reference: SourceReference?
  let referenceRevision: Int
  let replyRevision: Int
  let media: [ChatMediaDraft]
  let analyzeImages: Bool
}

@MainActor final class ChatVoiceHandoff {
  enum Disposition { case none, preserve, cancel }
  private enum Phase { case starting, recording(UUID), finishing(UUID), submitted, invalidated }
  let context: ChatVoiceContext
  private var phase = Phase.starting
  init(context: ChatVoiceContext) { self.context = context }
  var permitsStart: Bool { if case .starting = phase { return true }; return false }
  func didStart(_ id: UUID, owner: WorkspaceIdentity) -> Bool {
    guard case .starting = phase, owner == context.owner else { return false }
    phase = .recording(id); return true
  }
  func beginFinish(recordingID id: UUID, owner: WorkspaceIdentity) -> Bool {
    guard case .recording(let recorded) = phase, recorded == id, owner == context.owner else { return false }
    phase = .finishing(id); return true
  }
  func canFinish(recordingID id: UUID, owner: WorkspaceIdentity) -> Bool {
    guard case .finishing(let recorded) = phase, recorded == id else { return false }
    return owner == context.owner
  }
  func submit() -> Bool {
    guard case .finishing = phase else { return false }
    phase = .submitted; return true
  }
  @discardableResult func interrupt(explicitCancel: Bool) -> Disposition {
    switch phase {
    case .submitted, .invalidated: return .none
    case .starting: phase = .invalidated; return .preserve
    case .recording: phase = .invalidated; return explicitCancel ? .cancel : .preserve
    case .finishing: phase = .invalidated; return .preserve
    }
  }
}

enum ChatVoiceFinishResult: Equatable { case sent, attached, retained }
enum ChatMediaError: LocalizedError {
  case tooLarge, wrongOwner, missing, unsupported
  var errorDescription: String? {
    switch self {
    case .tooLarge: "Choose an original smaller than 30 MB."
    case .wrongOwner: "This draft belongs to another account."
    case .missing: "The local original is unavailable. Your other draft items remain here."
    case .unsupported: "This file cannot be attached."
    }
  }
}
/// Small draft writes never serialize the full record library. File paths are
/// derived from owner and UUID, never a user-editable filename or remote URL.
actor ChatMediaStore {
  static let maximumBytes = 30 * 1024 * 1024
  static let maximumItems = 4
  private let root: URL
  let originalsRoot: URL
  private var revisions: [String: Int] = [:]
  init(root: URL = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
    .appendingPathComponent("Tormie-Chat-Drafts"),
    originalsRoot: URL = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]) {
    self.root = root
    self.originalsRoot = originalsRoot
  }
  private func folder(_ owner: WorkspaceIdentity) -> URL { root.appendingPathComponent(owner.storageKey) }
  private var erased: Set<String> = []
  func erase(owner: WorkspaceIdentity) throws {
    erased.insert(owner.storageKey)
    let directory=folder(owner)
    if FileManager.default.fileExists(atPath:directory.path) { try FileManager.default.removeItem(at:directory) }
  }
  func stage(_ input: URL, owner: WorkspaceIdentity, mime: String, createdAt: String? = nil, timezone: String? = nil,
    recordingBytes: Int? = nil) throws -> ChatMediaDraft {
    guard !erased.contains(owner.storageKey) else { throw ChatMediaError.wrongOwner }
    let access = input.startAccessingSecurityScopedResource()
    defer { if access { input.stopAccessingSecurityScopedResource() } }
    // A reviewed URL may still cache the length of its previous contents.
    // Inspect the file as it exists at this handoff, before mapping any bytes.
    var current = input
    current.removeAllCachedResourceValues()
    let info = try current.resourceValues(forKeys: [.fileSizeKey, .isRegularFileKey])
    if let expected = recordingBytes, expected != info.fileSize { throw ChatMediaError.missing }
    guard info.isRegularFile == true, let size = info.fileSize, size > 0 else { throw ChatMediaError.unsupported }
    guard size <= Self.maximumBytes else { throw ChatMediaError.tooLarge }
    let bytes = try Data(contentsOf: input, options: .mappedIfSafe)
    guard bytes.count <= Self.maximumBytes else { throw ChatMediaError.tooLarge }
    guard bytes.count == size else { throw ChatMediaError.missing }
    let ext = input.pathExtension.lowercased()
    let safe = !ext.isEmpty && ext.count <= 10 && ext.utf8.allSatisfy { (48...57).contains($0) || (97...122).contains($0) }
    let draft = ChatMediaDraft(owner: owner, filename: String(input.lastPathComponent.prefix(200)),
      fileExtension: safe ? ext : "bin", mime: mime, size: bytes.count,
      sha256: SHA256.hash(data: bytes).map { String(format: "%02x", $0) }.joined(),
      createdAt: createdAt ?? ISO8601DateFormatter().string(from: Date()), timezone: timezone ?? TimeZone.current.identifier)
    let directory = folder(owner)
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    let target = try url(draft, owner: owner)
    // Only clone completed, app-owned originals. A copy-on-write snapshot
    // remains independent even if a recorder reopens the source for writing.
    let parent = input.deletingLastPathComponent().standardizedFileURL
    let managed = ["Tormie-Account-Audio", "Tormie-Video-Diaries"].contains { folder in
      originalsRoot.appendingPathComponent(folder).appendingPathComponent(owner.storageKey)
        .standardizedFileURL.path == parent.path
    }
    do {
      if managed && clonefile(input.path, target.path, UInt32(CLONE_NOFOLLOW)) == 0 {
        // Reject a source replacement between the initial read and clone.
        guard try target.resourceValues(forKeys: [.isSymbolicLinkKey]).isSymbolicLink == false,
              try self.bytes(draft, owner: owner).count == draft.size else { throw ChatMediaError.missing }
      } else {
        try bytes.write(to: target, options: .atomic)
      }
      if let expected = recordingBytes {
        let copied = try target.resourceValues(forKeys: [.fileSizeKey])
        guard draft.size == expected, copied.fileSize == expected else { throw ChatMediaError.missing }
      }
      try protect(target)
      if draft.mime.lowercased().hasPrefix("audio/") {
        // This actor owns the new private copy. Flush it before allowing an
        // outbox receipt, away from both the microphone and the UI actor.
        let output = try FileHandle(forWritingTo: target)
        defer { try? output.close() }
        try output.synchronize()
      }
      return draft
    } catch {
      try? FileManager.default.removeItem(at: target)
      throw error
    }
  }
  func url(_ draft: ChatMediaDraft, owner: WorkspaceIdentity) throws -> URL {
    guard draft.owner == owner else { throw ChatMediaError.wrongOwner }
    return try originalFile(draft.id, fileExtension: draft.fileExtension, owner: owner)
  }
  func originalFile(_ id: UUID, fileExtension: String, owner: WorkspaceIdentity) throws -> URL {
    guard !fileExtension.isEmpty, fileExtension.count <= 10,
      fileExtension.utf8.allSatisfy({ (48...57).contains($0) || (97...122).contains($0) })
    else { throw ChatMediaError.unsupported }
    return folder(owner).appendingPathComponent(id.uuidString.lowercased() + "." + fileExtension)
  }
  func bytes(_ draft: ChatMediaDraft, owner: WorkspaceIdentity) throws -> Data {
    let file = try url(draft, owner: owner)
    let size = try file.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? 0
    guard size > 0, size <= Self.maximumBytes, size == draft.size else { throw ChatMediaError.missing }
    let data = try Data(contentsOf: file, options: .mappedIfSafe)
    guard SHA256.hash(data: data).map({ String(format: "%02x", $0) }).joined() == draft.sha256 else { throw ChatMediaError.missing }
    return data
  }
  // Verify off the UI actor, a bounded chunk at a time. Scrolling away
  // cancels the read before it can block unrelated writes to this store.
  func verifiedRecording(_ file: URL, asset: ServiceAsset, owner: WorkspaceIdentity) async throws -> URL? {
    guard !erased.contains(owner.storageKey), let size = asset.sizeBytes, (1...Self.maximumBytes).contains(size),
      let checksum = asset.sha256, checksum.utf8.count == 64, asset.mimeType?.lowercased().hasPrefix("audio/") == true,
      asset.userID.map({ UUID(uuidString: $0) == owner.userID }) ?? true else { return nil }
    let task = Task.detached(priority: .utility) { () throws -> URL? in
      try Task.checkCancellation()
      let info = try file.resourceValues(forKeys: [.isRegularFileKey, .isSymbolicLinkKey, .fileSizeKey])
      guard info.isRegularFile == true, info.isSymbolicLink != true, info.fileSize == size else { return nil }
      let source = try FileHandle(forReadingFrom: file)
      defer { try? source.close() }
      var hash = SHA256(), received = 0
      while let bytes = try source.read(upToCount: 256 * 1024), !bytes.isEmpty {
        try Task.checkCancellation()
        received += bytes.count
        guard received <= size else { return nil }
        hash.update(data: bytes)
      }
      guard received == size, hash.finalize().map({ String(format: "%02x", $0) }).joined() == checksum else { return nil }
      return file
    }
    let verified = try await withTaskCancellationHandler { try await task.value } onCancel: { task.cancel() }
    guard !erased.contains(owner.storageKey), !Task.isCancelled else { throw CancellationError() }
    return verified
  }
  // Keep locally captured originals addressable after the server assigns a
  // different asset ID. The local and remote identities meet at the checksum.
  func retainRecordPhoto(_ draft: ChatMediaDraft, owner: WorkspaceIdentity) throws {
    guard !erased.contains(owner.storageKey), draft.owner == owner else { throw ChatMediaError.wrongOwner }
    guard let target = recordPhotoFile(draft.previewAsset, owner: owner) else { throw ChatMediaError.unsupported }
    guard !FileManager.default.fileExists(atPath: target.path) else { return }
    try FileManager.default.createDirectory(at: target.deletingLastPathComponent(), withIntermediateDirectories: true)
    try FileManager.default.linkItem(at: url(draft, owner: owner), to: target)
  }
  func retainRecordPhoto(_ data: Data, asset: ServiceAsset, owner: WorkspaceIdentity) throws {
    guard !erased.contains(owner.storageKey) else { throw ChatMediaError.wrongOwner }
    guard let target = recordPhotoFile(asset, owner: owner),
      data.count == asset.sizeBytes, recordPhotoHash(data) == target.lastPathComponent
    else { throw ChatMediaError.unsupported }
    guard !FileManager.default.fileExists(atPath: target.path) else { return }
    try FileManager.default.createDirectory(at: target.deletingLastPathComponent(), withIntermediateDirectories: true)
    #if os(iOS)
    try data.write(to: target, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
    #else
    try data.write(to: target, options: .atomic)
    #endif
  }
  func recordPhotoBytes(_ asset: ServiceAsset, owner: WorkspaceIdentity) throws -> Data? {
    guard !erased.contains(owner.storageKey), let file = recordPhotoFile(asset, owner: owner),
      let size = try? file.resourceValues(forKeys: [.fileSizeKey]).fileSize, size == asset.sizeBytes
    else { return nil }
    let data = try Data(contentsOf: file, options: .mappedIfSafe)
    guard data.count == size, recordPhotoHash(data) == file.lastPathComponent else { throw ChatMediaError.missing }
    return data
  }
  private func recordPhotoFile(_ asset: ServiceAsset, owner: WorkspaceIdentity) -> URL? {
    guard asset.mimeType?.lowercased().hasPrefix("image/") == true,
      let size = asset.sizeBytes, (1...Self.maximumBytes).contains(size),
      let hash = asset.sha256?.lowercased(), hash.utf8.count == 64,
      hash.utf8.allSatisfy({ (48...57).contains($0) || (97...102).contains($0) })
    else { return nil }
    return folder(owner).appendingPathComponent("record-photos", isDirectory: true).appendingPathComponent(hash)
  }
  private func recordPhotoHash(_ data: Data) -> String {
    SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
  }
  func saveViewingCopy(_ data: Data, mime: String, media: ChatMediaDraft, owner: WorkspaceIdentity) throws -> ChatMediaDraft {
    guard !erased.contains(owner.storageKey) else { throw ChatMediaError.wrongOwner }
    _ = try url(media, owner: owner)
    guard data.count > 0, data.count <= 8 * 1024 * 1024, ["image/jpeg", "image/png"].contains(mime) else { throw ChatMediaError.unsupported }
    let file = folder(owner).appendingPathComponent(media.id.uuidString.lowercased() + ".view")
    try data.write(to: file, options: .atomic); try protect(file)
    var result = media; result.viewingMime = mime; result.viewingSize = data.count
    result.viewingSHA = SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
    return result
  }
  func viewingBytes(_ media: ChatMediaDraft, owner: WorkspaceIdentity) throws -> Data {
    _ = try url(media, owner: owner)
    let file = folder(owner).appendingPathComponent(media.id.uuidString.lowercased() + ".view")
    let count = try file.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? 0
    guard count > 0, count == media.viewingSize, count <= 8 * 1024 * 1024 else { throw ChatMediaError.missing }
    let data = try Data(contentsOf: file)
    guard SHA256.hash(data: data).map({ String(format: "%02x", $0) }).joined() == media.viewingSHA else { throw ChatMediaError.missing }
    return data
  }
  private func draftFilename(agentID: String?) -> String {
    guard let agentID, agentID != "tormie" else { return "draft.json" }
    let hash = SHA256.hash(data: Data(agentID.utf8)).map { String(format: "%02x", $0) }.joined()
    return "draft-agent-" + hash + ".json"
  }
  func save(_ draft: ChatDraftSnapshot, revision: Int) throws {
    guard !erased.contains(draft.owner.storageKey) else { return }
    guard draft.media.allSatisfy({ $0.owner == draft.owner }) else { throw ChatMediaError.wrongOwner }
    let filename = draftFilename(agentID: draft.agentID)
    let key = draft.owner.storageKey + ":" + filename
    guard revision >= (revisions[key] ?? -1) else { return }
    let directory = folder(draft.owner)
    let file = directory.appendingPathComponent(filename)
    if draft.isEmpty && !FileManager.default.fileExists(atPath: directory.path) { revisions[key] = revision; return }
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    try JSONEncoder().encode(draft).write(to: file, options: .atomic)
    try protect(file)
    revisions[key] = revision
  }
  func load(owner: WorkspaceIdentity, agentID: String? = nil) throws -> ChatDraftSnapshot? {
    let filename = draftFilename(agentID: agentID)
    let file = folder(owner).appendingPathComponent(filename)
    guard FileManager.default.fileExists(atPath: file.path) else { return nil }
    let draft = try JSONDecoder().decode(ChatDraftSnapshot.self, from: Data(contentsOf: file))
    guard draft.owner == owner, draft.media.allSatisfy({ $0.owner == owner }),
      draftFilename(agentID: draft.agentID) == filename
    else { throw ChatMediaError.wrongOwner }
    return draft
  }
  func retireDraftText(owner: WorkspaceIdentity, agentID: String, digest: Data, revision: Int) throws {
    guard !erased.contains(owner.storageKey) else { return }
    // An installation may have adopted Main without yet saving a new
    // conversation-scoped draft. Scrub the legacy Tormie fallback too.
    for id in [agentID, "tormie"] {
      let key = owner.storageKey + ":" + draftFilename(agentID: id)
      let fence = max(revision, revisions[key] ?? -1)
      if var saved = try load(owner: owner, agentID: id),
        Data(SHA256.hash(data: Data(saved.text.utf8))) == digest {
        saved.text = ""
        try save(saved, revision: fence)
      } else {
        // Fence already queued older snapshots even when the file is absent.
        revisions[key] = fence
      }
    }
  }
  func remove(_ draft: ChatMediaDraft, owner: WorkspaceIdentity) throws {
    let file = try url(draft, owner: owner)
    if FileManager.default.fileExists(atPath: file.path) { try FileManager.default.removeItem(at: file) }
    let view = folder(owner).appendingPathComponent(draft.id.uuidString.lowercased() + ".view")
    if FileManager.default.fileExists(atPath: view.path) { try FileManager.default.removeItem(at: view) }
  }
  private func protect(_ file: URL) throws {
    #if os(iOS)
    try FileManager.default.setAttributes([.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication], ofItemAtPath: file.path)
    #endif
  }
}
