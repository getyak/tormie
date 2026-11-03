import Foundation

@main struct SystemRecordingTests {
  static func main() throws {
    let a = try SystemCaptureAccount(origin: "https://example.com", userID: UUID())
    let b = try SystemCaptureAccount(origin: "https://example.com", userID: UUID())
    var state = SystemRecordingState()
    let id = UUID()
    precondition(SystemRecordingLink.sessionID(url: SystemRecordingLink.url(id: id.uuidString)) == id)
    precondition(SystemRecordingLink.sessionID(url: URL(string: "tormie://recording/\(id)?start=true")!) == nil)
    precondition(state.begin(id: id, account: a))
    precondition(!state.begin(id: UUID(), account: a))
    precondition(!state.started(id: UUID()))
    precondition(state.started(id: id))
    precondition(!state.claimFinish(id: id, account: b))
    precondition(!state.claimFinish(id: UUID(), account: a))
    precondition(state.claimFinish(id: id, account: a))
    precondition(!state.claimFinish(id: id, account: a))
    state.end()
    precondition(state.begin(id: UUID(), account: b))
    let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: root) }
    let store = SystemRecordingDraftStore(root: root)
    let draft = try store.begin(account: a)
    let url = store.audioURL(draft)
    try Data([1,2,3,4]).write(to: url)
    try store.ready(draft)
    let recovered = try store.recover(account: a)
    precondition(recovered.count == 1 && recovered[0].id == draft.id)
    let others = try store.recover(account: b)
    precondition(others.isEmpty)
    try store.markStaged(draft)
    let staged = try store.recover(account: a)
    precondition(staged.isEmpty)
    precondition(FileManager.default.fileExists(atPath: url.path))
    print("Recording session identity, single finish and account-bound original recovery passed.")
  }
}
