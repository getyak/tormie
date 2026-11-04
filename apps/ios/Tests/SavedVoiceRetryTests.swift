import Foundation

@main @MainActor struct SavedVoiceRetryTests {
  static func main() async throws {
    var checks = 0
    func check(_ value: Bool, _ label: String) { checks += 1; if !value { fatalError(label) } }
    let origin = URL(string: CommandLine.arguments[1])!
    let control = URL(fileURLWithPath: CommandLine.arguments[2])
    let root = control.appendingPathComponent("native-cache")
    let user = ServiceUser(id: UUID(uuidString: "12345678-1234-4234-8234-123456789012")!, email: "synthetic@example.invalid")
    let owner = try WorkspaceIdentity(baseURL: origin, userID: user.id)
    let store = WorkspaceStore(cache: WorkspaceDisk(cache: WorkspaceCache(root: root)))
    store.serverAddress = origin.absoluteString
    store.session = ServiceSession(user: user, accessToken: "synthetic-only")
    store.state = CachedWorkspace(identity: owner)
    store.config = ServiceConfig(auth: .init(mode: "server", providers: [:]), capabilities: .init(ai: false, voice: true, sync: true), voice: .init(provider: "doubao", recordTranscript: true))
    let record = ServiceRecord(id: "11111111-1111-4111-8111-111111111111", text: "", kind: "audio", capturedAt: "2026-11-04T00:00:00Z", version: 1)
    store.state?.records = [record]
    let advertisedVoice = store.config
    store.config = nil
    check(!(await store.transcribeSavedVoice(record, requestID: UUID())), "Unavailable startup configuration does not request ASR")
    check(store.voiceTextState(for: record) == .failed, "Unavailable capability gives every Retry presentation a failure state")
    check(!FileManager.default.fileExists(atPath: control.appendingPathComponent("request-1").path), "Unavailable capability cannot reach the service")
    store.config = advertisedVoice
    func waitFor(_ name: String) async throws {
      for _ in 0..<300 {
        if FileManager.default.fileExists(atPath: control.appendingPathComponent(name).path) { return }
        try await Task.sleep(for: .milliseconds(10))
      }
      throw WorkspaceError.invalidResponse
    }
    func release(_ number: Int) throws { try Data().write(to: control.appendingPathComponent("release-\(number)")) }
    let first = Task { await store.transcribeSavedVoice(record, requestID: UUID()) }
    try await waitFor("request-1")
    check(store.voiceTextState(for: record) == .inProgress, "All presentations see one in-progress transcription")
    store.config = nil
    check(!(await store.transcribeSavedVoice(record, requestID: UUID())), "Another presentation cannot start overlapping ASR")
    check(store.voiceTextState(for: record) == .inProgress, "A capability refresh cannot replace an active attempt with a failure")
    store.config = advertisedVoice
    check(!FileManager.default.fileExists(atPath: control.appendingPathComponent("request-2").path), "Duplicate retry never reaches the service")
    try release(1)
    check(!(await first.value), "A failed provider response stays recoverable")
    check(store.voiceTextState(for: record) == .failed, "Failure is shared across list and focused preview")
    let retry = Task { await store.transcribeSavedVoice(record, requestID: UUID()) }
    try await waitFor("request-2")
    let firstKey = try String(contentsOf: control.appendingPathComponent("request-1"), encoding: .utf8)
    let retryKey = try String(contentsOf: control.appendingPathComponent("request-2"), encoding: .utf8)
    check(!firstKey.isEmpty && firstKey == retryKey, "Reopening a presentation retains its exact-version retry identity")
    try release(2)
    check(await retry.value, "Explicit retry can finish")
    check(store.records.first?.text == "SYNTHETIC recognized words 中文" && store.records.first?.version == 2, "Successful retry publishes the new text version")
    check(store.voiceTextState(for: record) == .idle, "Completion releases shared progress")
    var another = record; another.id = "22222222-2222-4222-8222-222222222222"
    let stale = Task { await store.transcribeSavedVoice(another, requestID: UUID()) }
    try await waitFor("request-3")
    await store.logout(revoke: false)
    try release(3)
    check(!(await stale.value), "A late transcription cannot reopen a signed-out workspace")
    check(store.state == nil && store.voiceTextState(for: another) == .idle, "Sign-out clears presentation progress without accepting stale data")
    print("\(checks) saved voice retry checks, 0 failures")
  }
}
