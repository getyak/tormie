import Foundation

/// One local receipt per server-confirmed deletion. No credentials or record
/// bodies. A failed store keeps the receipt for the next cold start.
actor WorkspaceCleanup {
  typealias AdditionalStores = @Sendable (WorkspaceIdentity) async throws -> Void
  private let cache: WorkspaceDisk
  private let chat: ChatMediaStore
  private let audio: AudioDraftStore
  private let video: VideoDiaryStore
  private let previews: MediaPreviewCache
  private let additional: AdditionalStores
  private let root: URL
  private var running = Set<String>()
  private var retired = Set<String>()

  init(cache: WorkspaceDisk, chat: ChatMediaStore, audio: AudioDraftStore = AudioDraftStore(),
       video: VideoDiaryStore = .shared, previews: MediaPreviewCache = .shared,
       additional: @escaping AdditionalStores) {
    self.cache = cache
    self.chat = chat
    self.audio = audio
    self.video = video
    self.previews = previews
    self.additional = additional
    // Keep retries writable even if the workspace directory itself is blocked.
    let workspace = cache.chatDraftRoot.deletingLastPathComponent()
    root = workspace.deletingLastPathComponent().appendingPathComponent(workspace.lastPathComponent + "-cleanup")
  }

  private func receipt(_ owner: WorkspaceIdentity) -> URL {
    root.appendingPathComponent(owner.storageKey + ".json")
  }

  func recordDeletion(_ owner: WorkspaceIdentity) throws {
    retired.insert(owner.storageKey)
    var directory = root
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true,
      attributes: [.posixPermissions: 0o700])
    var values = URLResourceValues()
    values.isExcludedFromBackup = true
    try directory.setResourceValues(values)
    let data = try JSONEncoder().encode(owner)
    #if os(iOS)
    try data.write(to: receipt(owner), options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
    #else
    try data.write(to: receipt(owner), options: .atomic)
    #endif
  }

  func pending(_ owner: WorkspaceIdentity) -> Bool {
    running.contains(owner.storageKey) || FileManager.default.fileExists(atPath: receipt(owner).path)
  }

  func isRetired(_ owner: WorkspaceIdentity) -> Bool {
    retired.contains(owner.storageKey) || pending(owner)
  }

  func resume() async throws {
    guard FileManager.default.fileExists(atPath: root.path) else { return }
    var failed = false
    for url in try FileManager.default.contentsOfDirectory(at: root, includingPropertiesForKeys: nil)
      where url.pathExtension == "json" {
      do {
        let info = try url.resourceValues(forKeys: [.isRegularFileKey, .isSymbolicLinkKey, .fileSizeKey])
        guard info.isRegularFile == true, info.isSymbolicLink == false, (info.fileSize ?? Int.max) < 8192
        else { throw WorkspaceError.storage }
        let owner = try JSONDecoder().decode(WorkspaceIdentity.self, from: Data(contentsOf: url))
        guard let address = URL(string: owner.origin),
          try WorkspaceIdentity(baseURL: address, userID: owner.userID) == owner,
          url.lastPathComponent == receipt(owner).lastPathComponent else { throw WorkspaceError.storage }
        try await erase(owner)
      } catch { failed = true }
    }
    if failed { throw WorkspaceError.storage }
  }

  func erase(_ owner: WorkspaceIdentity) async throws {
    retired.insert(owner.storageKey)
    guard running.insert(owner.storageKey).inserted else { throw WorkspaceError.storage }
    defer { running.remove(owner.storageKey) }
    var failed = false
    do { try await cache.erase(identity: owner) } catch { failed = true }
    do { try await chat.erase(owner: owner) } catch { failed = true }
    do { try audio.erase(identity: owner) } catch { failed = true }
    do { try await video.erase(owner: owner) } catch { failed = true }
    do { try await previews.erase(ownerKey: owner.storageKey) } catch { failed = true }
    do { try await additional(owner) } catch { failed = true }
    if failed { throw WorkspaceError.storage }
    try FileManager.default.removeItem(at: receipt(owner))
  }
}
