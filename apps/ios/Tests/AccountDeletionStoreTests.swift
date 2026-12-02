import Foundation

@main @MainActor struct AccountDeletionStoreTests {
  private struct Failure: Error { let message: String }

  static func main() async throws {
    guard CommandLine.arguments.count == 2,
      let origin = URL(string: CommandLine.arguments[1]),
      origin.scheme == "http", origin.host == "127.0.0.1", origin.port != nil
    else { throw Failure(message: "Expected a disposable IPv4 loopback fixture") }

    let root = FileManager.default.temporaryDirectory
      .appendingPathComponent("account-deletion-" + UUID().uuidString)
    try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
    defer { try? FileManager.default.removeItem(at: root) }
    let disk = WorkspaceDisk(cache: WorkspaceCache(root: root.appendingPathComponent("cache")))
    let files = ChatMediaStore(root: root.appendingPathComponent("drafts"))
    let store = WorkspaceStore(cache: disk, chatFiles: files)
    store.serverAddress = origin.absoluteString

    let oldUser = ServiceUser(id: UUID(uuidString: "09198B24-CEEE-4948-9595-0644F94BAFC0")!)
    let peerUser = ServiceUser(id: UUID())
    let oldOwner = try WorkspaceIdentity(baseURL: origin, userID: oldUser.id)
    let peerOwner = try WorkspaceIdentity(baseURL: origin, userID: peerUser.id)
    let oldText = "Synthetic deleted account draft"
    let peerText = "Synthetic surviving account draft"
    let original = root.appendingPathComponent("original.txt")
    let originalBytes = Data("Synthetic original".utf8)
    try originalBytes.write(to: original)

    func seed(_ owner: WorkspaceIdentity, text: String) async throws -> ChatMediaDraft {
      var cached = CachedWorkspace(identity: owner)
      cached.writingDraft = RecordWritingDraft(text: text, context: .init(), attachmentID: nil)
      try await disk.save(cached, revision: 0)
      let media = try await files.stage(original, owner: owner, mime: "text/plain")
      try await files.save(ChatDraftSnapshot(owner: owner, text: text, media: [media]), revision: 0)
      return media
    }
    let oldMedia = try await seed(oldOwner, text: oldText)
    let peerMedia = try await seed(peerOwner, text: peerText)
    let oldOriginal = try await files.url(oldMedia, owner: oldOwner)
    try await store.activate(ServiceSession(user: oldUser, accessToken: "synthetic-deleting"))
    try require(store.identity == oldOwner && store.recordDraft == oldText && store.messageDraft == oldText,
      "The deleting owner's saved drafts are active before deletion")

    let deletion = Task { try await store.deleteCurrentAccount(confirmation: "DELETE") }
    defer { deletion.cancel() }
    let clock = ContinuousClock()
    let deadline = clock.now.advanced(by: .seconds(8))
    var entered = false
    while clock.now < deadline {
      let status = try await fixtureStatus(origin, path: "deletion-started")
      if status == 200 {
        entered = true
        break
      }
      guard status == 409 else { throw Failure(message: "Unexpected fixture status \(status)") }
      try await Task.sleep(for: .milliseconds(25))
    }
    try require(entered, "The server holds the validated deletion request before account switch")
    try await store.activate(ServiceSession(user: peerUser, accessToken: "synthetic-deletion-peer"))
    try require(store.identity == peerOwner && store.messageDraft == peerText,
      "The peer is active while the old owner's deletion is pending")
    let released = try await fixtureStatus(origin, path: "release-deletion", method: "POST")
    try require(released == 200, "The fixture releases the old owner's deletion")
    try await deletion.value

    let erasedCache = try await disk.load(identity: oldOwner)
    let erasedDraft = try await files.load(owner: oldOwner)
    try require(erasedCache == nil && erasedDraft == nil && !FileManager.default.fileExists(atPath: oldOriginal.path),
      "Confirmed deletion removes the old owner's cache, chat draft and original")
    try require(store.identity == peerOwner && store.session?.user.id == peerUser.id
      && store.recordDraft == peerText && store.messageDraft == peerText,
      "The peer remains signed in with the correct Notes and Chat drafts")
    let peerCache = try await disk.load(identity: peerOwner)
    let peerDraft = try await files.load(owner: peerOwner)
    let peerBytes = try await files.bytes(peerMedia, owner: peerOwner)
    try require(peerCache?.writingDraft?.text == peerText && peerDraft?.text == peerText && peerBytes == originalBytes,
      "The peer's cache, chat draft and original remain on disk")

    let blockedRoot = root.appendingPathComponent("blocked-cache")
    let blockedDisk = WorkspaceDisk(cache: WorkspaceCache(root: blockedRoot))
    let independentFiles = ChatMediaStore(root: root.appendingPathComponent("independent-drafts"))
    try await blockedDisk.save(CachedWorkspace(identity: oldOwner), revision: 0)
    let attachment = try await independentFiles.stage(original, owner: oldOwner, mime: "text/plain")
    try await independentFiles.save(ChatDraftSnapshot(owner: oldOwner, text: oldText, media: [attachment]), revision: 0)
    let stagedOriginal = try await independentFiles.url(attachment, owner: oldOwner)
    let blocked = WorkspaceStore(cache: blockedDisk, chatFiles: independentFiles)
    blocked.serverAddress = origin.absoluteString
    try await blocked.activate(ServiceSession(user: oldUser, accessToken: "synthetic-deleting"))
    try FileManager.default.setAttributes([.posixPermissions: 0o500], ofItemAtPath: blockedRoot.path)
    defer { try? FileManager.default.setAttributes([.posixPermissions: 0o700], ofItemAtPath: blockedRoot.path) }
    var cleanupReported = false
    do { try await blocked.deleteCurrentAccount(confirmation: "DELETE") }
    catch { cleanupReported = true }
    try require(cleanupReported && blocked.session == nil && blocked.error?.contains("account was deleted") == true,
      "The deleted account signs out and reports a local cache removal error")
    try require(!FileManager.default.fileExists(atPath: stagedOriginal.path),
      "A cache removal error does not prevent erasing an independent chat original")
  }

  private static func fixtureStatus(_ origin: URL, path: String, method: String = "GET") async throws -> Int {
    var request = URLRequest(url: origin.appendingPathComponent(path), timeoutInterval: 2)
    request.httpMethod = method
    let (_, response) = try await URLSession.shared.data(for: request)
    guard let http = response as? HTTPURLResponse else { throw WorkspaceError.invalidResponse }
    return http.statusCode
  }

  private static func require(_ condition: Bool, _ message: String) throws {
    guard condition else { throw Failure(message: message) }
    print("PASS " + message)
  }
}
