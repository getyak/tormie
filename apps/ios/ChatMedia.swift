import CryptoKit
import Foundation

struct ChatTranscript: Codable, Equatable, Sendable {
  let text: String
  let provider: String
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
  var recordingID: UUID? = nil
  var videoDiaryID: UUID? = nil
  var transcribeOnSend: Bool? = nil
  var transcriptionFailed: Bool? = nil
  var durationSeconds: Double? = nil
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
  var isEmpty: Bool { text.isEmpty && reference == nil && media.isEmpty }
}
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
  private var revisions: [String: Int] = [:]
  init(root: URL = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
    .appendingPathComponent("Tormie-Chat-Drafts")) { self.root = root }
  private func folder(_ owner: WorkspaceIdentity) -> URL { root.appendingPathComponent(owner.storageKey) }
  func stage(_ input: URL, owner: WorkspaceIdentity, mime: String, createdAt: String? = nil, timezone: String? = nil) throws -> ChatMediaDraft {
    let access = input.startAccessingSecurityScopedResource()
    defer { if access { input.stopAccessingSecurityScopedResource() } }
    let info = try input.resourceValues(forKeys: [.fileSizeKey, .isRegularFileKey])
    guard info.isRegularFile == true, let size = info.fileSize, size > 0 else { throw ChatMediaError.unsupported }
    guard size <= Self.maximumBytes else { throw ChatMediaError.tooLarge }
    let bytes = try Data(contentsOf: input, options: .mappedIfSafe)
    guard bytes.count == size, bytes.count <= Self.maximumBytes else { throw ChatMediaError.tooLarge }
    let ext = input.pathExtension.lowercased()
    let safe = !ext.isEmpty && ext.count <= 10 && ext.utf8.allSatisfy { (48...57).contains($0) || (97...122).contains($0) }
    let draft = ChatMediaDraft(owner: owner, filename: String(input.lastPathComponent.prefix(200)),
      fileExtension: safe ? ext : "bin", mime: mime, size: bytes.count,
      sha256: SHA256.hash(data: bytes).map { String(format: "%02x", $0) }.joined(),
      createdAt: createdAt ?? ISO8601DateFormatter().string(from: Date()), timezone: timezone ?? TimeZone.current.identifier)
    let directory = folder(owner)
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    let target = try url(draft, owner: owner)
    try bytes.write(to: target, options: .atomic)
    try protect(target)
    return draft
  }
  func url(_ draft: ChatMediaDraft, owner: WorkspaceIdentity) throws -> URL {
    guard draft.owner == owner else { throw ChatMediaError.wrongOwner }
    guard !draft.fileExtension.isEmpty, draft.fileExtension.count <= 10,
      draft.fileExtension.utf8.allSatisfy({ (48...57).contains($0) || (97...122).contains($0) })
    else { throw ChatMediaError.unsupported }
    return folder(owner).appendingPathComponent(draft.id.uuidString.lowercased() + "." + draft.fileExtension)
  }
  func bytes(_ draft: ChatMediaDraft, owner: WorkspaceIdentity) throws -> Data {
    let file = try url(draft, owner: owner)
    let size = try file.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? 0
    guard size > 0, size <= Self.maximumBytes, size == draft.size else { throw ChatMediaError.missing }
    let data = try Data(contentsOf: file, options: .mappedIfSafe)
    guard SHA256.hash(data: data).map({ String(format: "%02x", $0) }).joined() == draft.sha256 else { throw ChatMediaError.missing }
    return data
  }
  func saveViewingCopy(_ data: Data, mime: String, media: ChatMediaDraft, owner: WorkspaceIdentity) throws -> ChatMediaDraft {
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
  func save(_ draft: ChatDraftSnapshot, revision: Int) throws {
    let key = draft.owner.storageKey
    guard revision >= (revisions[key] ?? -1) else { return }
    let directory = folder(draft.owner)
    let file = directory.appendingPathComponent("draft.json")
    if draft.isEmpty && !FileManager.default.fileExists(atPath: directory.path) { revisions[key] = revision; return }
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    try JSONEncoder().encode(draft).write(to: file, options: .atomic)
    try protect(file)
    revisions[key] = revision
  }
  func load(owner: WorkspaceIdentity) throws -> ChatDraftSnapshot? {
    let file = folder(owner).appendingPathComponent("draft.json")
    guard FileManager.default.fileExists(atPath: file.path) else { return nil }
    let draft = try JSONDecoder().decode(ChatDraftSnapshot.self, from: Data(contentsOf: file))
    guard draft.owner == owner, draft.media.allSatisfy({ $0.owner == owner }) else { throw ChatMediaError.wrongOwner }
    return draft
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
