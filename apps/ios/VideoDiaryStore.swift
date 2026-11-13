import CryptoKit
import Foundation

struct VideoDiaryDraft: Codable, Identifiable, Sendable {
  let id: UUID
  let owner: WorkspaceIdentity
  let filename: String
  let fileExtension: String
  let size: Int
  let sha256: String
  let createdAt: String
  let timezone: String
  var asset: ServiceAsset?
  var pending: QueuedCapture?
  var body: Data?
  var recordID: String?
  var canUpload: Bool { size > 0 && size <= 30_000_000 }
  var mime: String { fileExtension == "mov" ? "video/quicktime" : "video/mp4" }
}

/// Originals and retry checkpoints stay in the exact origin/user directory.
/// No camera recording, transcription or model operation happens in this store.
actor VideoDiaryStore {
  static let shared = VideoDiaryStore()
  private let root: URL
  init(root: URL = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
    .appendingPathComponent("Tormie-Video-Diaries")) { self.root = root }
  func stage(_ input: URL, owner: WorkspaceIdentity) throws -> VideoDiaryDraft {
    guard !erased.contains(owner.storageKey) else { throw ChatMediaError.wrongOwner }
    let access = input.startAccessingSecurityScopedResource()
    defer { if access { input.stopAccessingSecurityScopedResource() } }
    let ext = input.pathExtension.lowercased()
    let info = try input.resourceValues(forKeys: [.fileSizeKey, .isRegularFileKey])
    guard ["mov", "mp4", "m4v"].contains(ext), info.isRegularFile == true, let size = info.fileSize, size > 0 else {
      throw ChatMediaError.unsupported
    }
    let id = UUID()
    let directory = folder(owner)
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    let target = directory.appendingPathComponent(id.uuidString.lowercased() + "." + ext)
    try FileManager.default.copyItem(at: input, to: target)
    try protect(target)
    let draft = VideoDiaryDraft(id: id, owner: owner, filename: String(input.lastPathComponent.prefix(200)),
      fileExtension: ext, size: size, sha256: try hash(target), createdAt: ISO8601DateFormatter().string(from: Date()),
      timezone: TimeZone.current.identifier)
    try write(draft)
    return draft
  }
  func file(_ draft: VideoDiaryDraft, owner: WorkspaceIdentity) throws -> URL {
    guard draft.owner == owner else { throw ChatMediaError.wrongOwner }
    guard ["mov", "mp4", "m4v"].contains(draft.fileExtension) else { throw ChatMediaError.unsupported }
    return folder(owner).appendingPathComponent(draft.id.uuidString.lowercased() + "." + draft.fileExtension)
  }
  func recoverable(owner: WorkspaceIdentity) throws -> [VideoDiaryDraft] {
    let directory = folder(owner)
    guard FileManager.default.fileExists(atPath: directory.path) else { return [] }
    return try FileManager.default.contentsOfDirectory(at: directory, includingPropertiesForKeys: nil)
      .filter { $0.pathExtension == "json" }
      .map { url in
        let draft = try JSONDecoder().decode(VideoDiaryDraft.self, from: Data(contentsOf: url))
        guard draft.owner == owner, url.deletingPathExtension().lastPathComponent == draft.id.uuidString.lowercased() else {
          throw ChatMediaError.wrongOwner
        }
        _ = try file(draft, owner: owner)
        return draft
      }.filter { $0.recordID == nil }.sorted { $0.createdAt > $1.createdAt }
  }
  func uploadBytes(_ draft: VideoDiaryDraft, owner: WorkspaceIdentity) throws -> Data {
    guard draft.canUpload else { throw ChatMediaError.tooLarge }
    let url = try file(draft, owner: owner)
    let size = try url.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? 0
    guard size == draft.size, try hash(url) == draft.sha256 else { throw ChatMediaError.missing }
    return try Data(contentsOf: url, options: .mappedIfSafe)
  }
  func checkpointAsset(_ draft: VideoDiaryDraft, asset: ServiceAsset, owner: WorkspaceIdentity) throws -> VideoDiaryDraft {
    var current = try load(draft, owner: owner)
    if let previous = current.asset, previous.id != asset.id { throw AudioDraftError.pendingMismatch }
    current.asset = asset
    try write(current)
    return current
  }
  func freeze(_ draft: VideoDiaryDraft, capture: QueuedCapture, body: Data, owner: WorkspaceIdentity) throws -> VideoDiaryDraft {
    var current = try load(draft, owner: owner)
    guard capture.id == draft.id, capture.kind == "video", capture.asset?.id == current.asset?.id,
      capture.asset != nil, !body.isEmpty, current.recordID == nil else { throw AudioDraftError.pendingMismatch }
    if let frozen = current.body, frozen != body { throw AudioDraftError.pendingMismatch }
    if let pending = current.pending {
      let encoder = JSONEncoder(); encoder.outputFormatting = [.sortedKeys]
      guard try encoder.encode(pending) == encoder.encode(capture) else { throw AudioDraftError.pendingMismatch }
    }
    current.pending = capture
    current.body = body
    try write(current)
    return current
  }
  func confirm(_ draft: VideoDiaryDraft, recordID: String, owner: WorkspaceIdentity) throws {
    guard !recordID.isEmpty else { throw WorkspaceError.invalidResponse }
    var current = try load(draft, owner: owner)
    current.recordID = recordID
    try write(current)
  }
  func confirmQueued(_ id: UUID, recordID: String, owner: WorkspaceIdentity) throws {
    let url = folder(owner).appendingPathComponent(id.uuidString.lowercased() + ".json")
    let draft = try JSONDecoder().decode(VideoDiaryDraft.self, from: Data(contentsOf: url))
    guard draft.owner == owner, draft.id == id else { throw ChatMediaError.wrongOwner }
    try confirm(draft, recordID: recordID, owner: owner)
  }
  private func load(_ draft: VideoDiaryDraft, owner: WorkspaceIdentity) throws -> VideoDiaryDraft {
    _ = try file(draft, owner: owner)
    let current = try JSONDecoder().decode(VideoDiaryDraft.self, from: Data(contentsOf: manifest(draft)))
    guard current.id == draft.id, current.owner == owner else { throw ChatMediaError.wrongOwner }
    return current
  }
  private func folder(_ owner: WorkspaceIdentity) -> URL { root.appendingPathComponent(owner.storageKey) }
  private var erased: Set<String> = []
  func erase(owner: WorkspaceIdentity) throws {
    erased.insert(owner.storageKey);let directory=folder(owner)
    if FileManager.default.fileExists(atPath:directory.path) { try FileManager.default.removeItem(at:directory) }
  }
  private func manifest(_ draft: VideoDiaryDraft) -> URL { folder(draft.owner).appendingPathComponent(draft.id.uuidString.lowercased() + ".json") }
  private func write(_ draft: VideoDiaryDraft) throws {
    guard !erased.contains(draft.owner.storageKey) else { throw ChatMediaError.wrongOwner }
    let url = manifest(draft)
    try JSONEncoder().encode(draft).write(to: url, options: .atomic)
    try protect(url)
  }
  private func hash(_ url: URL) throws -> String {
    let file = try FileHandle(forReadingFrom: url)
    defer { try? file.close() }
    var digest = SHA256()
    while let data = try file.read(upToCount: 1_048_576), !data.isEmpty { digest.update(data: data) }
    return digest.finalize().map { String(format: "%02x", $0) }.joined()
  }
  private func protect(_ url: URL) throws {
    #if os(iOS)
    try FileManager.default.setAttributes([.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication], ofItemAtPath: url.path)
    #endif
  }
}
