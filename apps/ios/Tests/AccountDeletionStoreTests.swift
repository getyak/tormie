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
    let journal = SystemCaptureJournal(root: root.appendingPathComponent("group"))
    let stores = DeviceAccountStores(journal: { journal },
      recordings: SystemRecordingDraftStore(root: root.appendingPathComponent("recordings")),
      reminders: RecordReminderStore(root: root.appendingPathComponent("reminders")),
      spaces: AgentSpaceDisk(root: root.appendingPathComponent("spaces")),
      watch: WatchPhoneStore(root: root.appendingPathComponent("watch")), temporary: root)
    let store = WorkspaceStore(cache: disk, chatFiles: files, additionalStores: { try await stores.erase($0) })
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

    let account = try SystemCaptureAccount(origin: oldOwner.origin, userID: oldOwner.userID)
    let peer = try SystemCaptureAccount(origin: peerOwner.origin, userID: peerOwner.userID)
    let context = try journal.activate(account)
    _ = try journal.stage(context: context, text: "Synthetic unacknowledged share")
    let audio = try stores.recordings.begin(account: account)
    try originalBytes.write(to: stores.recordings.audioURL(audio))
    try stores.recordings.ready(audio)
    try stores.recordings.markStaged(audio)
    let reminder = try RecordReminder(context: context, recordID: UUID().uuidString,
      version: 2, fireAt: Date().addingTimeInterval(60))
    try stores.reminders.save([reminder], account: account)
    try await stores.spaces.save(owner: oldOwner, draft: .empty, baseline: .empty, revision: 1)
    try await stores.spaces.save(owner: oldOwner, draft: .empty, baseline: .empty, revision: 1, agentID: "other")
    try await stores.spaces.save(owner: peerOwner, draft: .empty, baseline: .empty, revision: 1)
    let oldBinding = try stores.watch.approve(context: context, liveTextAllowed: false)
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
    let peerContext = try journal.activate(peer)
    _ = try journal.stage(context: peerContext, text: "Synthetic peer share")
    let peerBinding = try stores.watch.approve(context: peerContext, liveTextAllowed: false)
    let released = try await fixtureStatus(origin, path: "release-deletion", method: "POST")
    try require(released == 200, "The fixture releases the old owner's deletion")
    try await deletion.value

    let fm = FileManager.default
    try require(!fm.fileExists(atPath: stores.recordings.audioURL(audio).path)
      && !fm.fileExists(atPath: journal.root.appendingPathComponent(account.key).path)
      && !fm.fileExists(atPath: stores.reminders.root.appendingPathComponent(account.key + ".json").path),
      "DELETE-01 Retired system audio, reminders and the sharing journal are erased")
    var lateRejected = false
    do { try stores.recordings.markStaged(audio) } catch { lateRejected = true }
    try require(lateRejected && !fm.fileExists(atPath: stores.recordings.root.appendingPathComponent(account.key).path),
      "DELETE-06 Late audio handoff cannot recreate the removed folder")
    let oldSpace = try await stores.spaces.load(owner: oldOwner)
    let secondSpace = try await stores.spaces.load(owner: oldOwner, agentID: "other")
    let peerSpace = try await stores.spaces.load(owner: peerOwner)
    try require(oldSpace == nil && secondSpace == nil && peerSpace != nil,
      "DELETE-02 All and only the retired owner's agent drafts are erased")
    do {
      try await stores.spaces.save(owner: oldOwner, draft: .empty, baseline: .empty, revision: 3)
      throw Failure(message: "A late agent write recreated a deleted account")
    } catch WorkspaceError.storage {}
    struct WatchApprovals: Decodable { let known: [WatchBinding] }
    let approvals = try JSONDecoder().decode(WatchApprovals.self,
      from: Data(contentsOf: stores.watch.root.appendingPathComponent("approvals.json")))
    try require(try journal.currentContext() == peerContext
      && fm.fileExists(atPath: journal.root.appendingPathComponent(peer.key).path)
      && stores.watch.backgroundBinding() == peerBinding
      && !approvals.known.contains(oldBinding) && approvals.known.contains(peerBinding),
      "DELETE-03 Current extension authority and peer Watch approval survive")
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
    try fm.setAttributes([.posixPermissions: 0o700], ofItemAtPath: blockedRoot.path)
    let restarted = WorkspaceDisk(cache: WorkspaceCache(root: blockedRoot))
    let retry = WorkspaceCleanup(cache: restarted, chat: independentFiles, additional: { _ in })
    try require(await retry.pending(oldOwner), "DELETE-04 Failed erasure survives a new disk actor")
    try await retry.resume()
    try await retry.resume()
    try require(await retry.isRetired(oldOwner), "DELETE-07 A restarted cleanup blocks stale offline restoration")
    let remaining = try WorkspaceCache(root: blockedRoot).load(identity: oldOwner)
    let pending = await retry.pending(oldOwner)
    try require(remaining == nil && !pending, "DELETE-05 Retry is idempotent and removes the receipt on success")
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
