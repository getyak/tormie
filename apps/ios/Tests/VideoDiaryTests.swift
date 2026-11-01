import Foundation

@main struct VideoDiaryTests {
  static func main() async throws {
    var checks = 0
    func check(_ value: Bool, _ label: String) { checks += 1; if !value { print("FAIL \(label)"); exit(1) } }
    let root = FileManager.default.temporaryDirectory.appendingPathComponent("tormie-video-test-" + UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: root) }
    try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
    let owner = try WorkspaceIdentity(baseURL: URL(string: "https://synthetic.invalid")!, userID: UUID())
    let other = try WorkspaceIdentity(baseURL: URL(string: "https://synthetic.invalid")!, userID: UUID())
    let input = root.appendingPathComponent("synthetic.mov")
    let bytes = Data("Synthetic video storage bytes. No camera or real footage.".utf8)
    try bytes.write(to: input)
    let storage = VideoDiaryStore(root: root.appendingPathComponent("drafts"))
    let draft = try await storage.stage(input, owner: owner)
    let file = try await storage.file(draft, owner: owner)
    check(try Data(contentsOf: file) == bytes, "Video staging preserves every original byte")
    check(try await storage.recoverable(owner: other).isEmpty, "Another account cannot list this video")
    do { _ = try await storage.file(draft, owner: other); check(false, "Wrong owner rejected") } catch { check(true, "Wrong owner rejected") }
    let asset = ServiceAsset(id: "synthetic-video", filename: draft.filename, mimeType: "video/quicktime")
    var ready = try await storage.checkpointAsset(draft, asset: asset, owner: owner)
    let capture = QueuedCapture(id: draft.id, text: "", createdAt: draft.createdAt, kind: "video", asset: asset, timezone: draft.timezone)
    ready = try await storage.freeze(ready, capture: capture, body: Data("frozen-original-request".utf8), owner: owner)
    check(ready.pending?.id == draft.id && ready.body == Data("frozen-original-request".utf8), "A retry freezes its record identity and request")
    let restored = try await storage.recoverable(owner: owner)
    check(restored.count == 1 && restored[0].asset?.id == asset.id && restored[0].body == ready.body, "Restart restores upload and request checkpoints")
    do { _ = try await storage.freeze(ready, capture: capture, body: Data("changed".utf8), owner: owner); check(false, "Changed retry rejected") } catch { check(true, "Changed retry rejected") }
    try await storage.confirm(ready, recordID: "synthetic-record", owner: owner)
    check(try await storage.recoverable(owner: owner).isEmpty, "Confirmed videos leave recovery without deleting the original")
    check(FileManager.default.fileExists(atPath: file.path), "Confirmation retains local original bytes")
    let oversized = root.appendingPathComponent("oversized.mov")
    FileManager.default.createFile(atPath: oversized.path, contents: nil)
    let handle = try FileHandle(forWritingTo: oversized); try handle.truncate(atOffset: 30_000_001); try handle.close()
    let large = try await storage.stage(oversized, owner: owner)
    check(!large.canUpload, "Oversize originals are retained for export rather than silently compressed")
    do { _ = try await storage.uploadBytes(large, owner: owner); check(false, "Oversize upload blocked") } catch { check(true, "Oversize upload blocked") }
    try Data("damaged".utf8).write(to: file)
    do { _ = try await storage.uploadBytes(draft, owner: owner); check(false, "Changed original rejected") } catch { check(true, "Changed original rejected") }
    print("\(checks) video diary checks, 0 failures")
  }
}
