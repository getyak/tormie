import Foundation

@main struct VideoDiarySendTests {
  @MainActor static func main() async throws {
    var checks = 0
    func check(_ value: Bool, _ label: String) { checks += 1; if !value { print("FAIL \(label)"); exit(1) } }
    let base = URL(string: CommandLine.arguments[1])!
    let root = FileManager.default.temporaryDirectory.appendingPathComponent("tormie-video-send-" + UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: root) }
    try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
    let user = ServiceUser(id: UUID(uuidString: "12345678-1234-4234-8234-123456789012")!, email: "synthetic@example.test")
    let owner = try WorkspaceIdentity(baseURL: base, userID: user.id)
    let storage = VideoDiaryStore(root: root.appendingPathComponent("videos"))
    let store = WorkspaceStore(cache: WorkspaceDisk(cache: WorkspaceCache(root: root.appendingPathComponent("workspace"))))
    store.serverAddress = base.absoluteString
    store.session = ServiceSession(user: user, accessToken: "synthetic-session")
    store.state = CachedWorkspace(identity: owner)
    store.aiAfterCapture = true
    let client = store.client!
    let file = root.appendingPathComponent("synthetic.mov")
    try Data("Synthetic movie upload original.".utf8).write(to: file)
    var draft = try await storage.stage(file, owner: owner)
    let bytes = try await storage.uploadBytes(draft, owner: owner)
    let asset = try await client.upload(data: bytes, filename: draft.filename, contentType: draft.mime, sha256: draft.sha256, id: draft.id)
    draft = try await storage.checkpointAsset(draft, asset: asset, owner: owner)
    let capture = QueuedCapture(id: draft.id, text: "", createdAt: draft.createdAt, kind: "video", asset: asset, timezone: draft.timezone)
    draft = try await storage.freeze(draft, capture: capture, body: client.captureBody(capture), owner: owner)
    do { _ = try await store.confirmVideoDiary(capture, frozenBody: draft.body!, identity: owner); check(false, "Fixture loses the first acknowledgement") }
    catch { check(true, "A lost acknowledgement leaves the original retryable") }
    let recovered = try await storage.recoverable(owner: owner)[0]
    let record = try await store.confirmVideoDiary(recovered.pending!, frozenBody: recovered.body!, identity: owner)
    check(record.id == draft.id.uuidString.lowercased() && record.kind == "video", "Retry returns one original video record with the same ID")
    check(store.records.contains { $0.id == record.id }, "The confirmed video reaches the live record feed")
    try await storage.confirm(recovered, recordID: record.id, owner: owner)
    check(try await storage.recoverable(owner: owner).isEmpty, "Receipt removes the recovery entry without removing its file")
    let wrong = try WorkspaceIdentity(baseURL: base, userID: UUID())
    do { _ = try await store.confirmVideoDiary(capture, frozenBody: draft.body!, identity: wrong); check(false, "Another owner rejected") }
    catch { check(true, "The next account cannot send the previous account’s video") }
    struct Counts: Decodable, Sendable { let feedback: Int }
    let counts: Counts = try await client.request("qa-counts")
    check(counts.feedback == 0, "Video saving never requests AI even when brief capture responses are on")
    print("\(checks) video diary send checks, 0 failures")
  }
}
