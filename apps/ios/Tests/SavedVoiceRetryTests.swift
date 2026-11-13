import Foundation

// These disposable fixtures deliberately exercise AI/ASR after account permission.
@MainActor private func grantSyntheticProcessing(_ store: WorkspaceStore) {
  guard let user = store.session?.user.id else { preconditionFailure("Synthetic processing requires a bound account") }
  store.processingPrivacy = ProcessingPrivacy(userId: user, aiProcessing: true, voiceTranscription: true,
    disclosure: .init(version: "synthetic-permission-v1",
      ai: .init(provider: "Synthetic fixture", model: "synthetic", description: "Only explicit synthetic test text."),
      voice: .init(provider: "Synthetic fixture", model: "synthetic", description: "Only explicit synthetic test audio."),
      terms: "Synthetic local fixture; no real provider calls.", policyUrl: "https://tormie.com/app-privacy/"))
}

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
    grantSyntheticProcessing(store)
    store.state = CachedWorkspace(identity: owner)
    store.config = ServiceConfig(auth: .init(mode: "server", providers: [:]), capabilities: .init(ai: false, voice: true, sync: true), voice: .init(provider: "doubao", recordTranscript: true))
    let audio = ServiceAsset(id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", filename: "synthetic.m4a", mimeType: "audio/mp4")
    let record = ServiceRecord(id: "11111111-1111-4111-8111-111111111111", text: "", kind: "audio", capturedAt: "2026-11-04T00:00:00Z", version: 1, assets: [audio])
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
    let recognized = store.records.first!
    let repeated = Task { await store.transcribeSavedVoice(recognized, requestID: UUID()) }
    try await waitFor("request-3")
    check(store.records.first?.text == recognized.text, "Retranscription retains existing words while working")
    check(!(await store.transcribeSavedVoice(recognized, requestID: UUID())), "Retranscription cannot overlap across presentations")
    var syncedNewer = recognized; syncedNewer.version = 3
    store.state?.records = [syncedNewer]
    check(store.voiceTextState(for: syncedNewer) == .inProgress, "A newly synced version shares the same recording's active ASR state")
    check(!(await store.transcribeSavedVoice(syncedNewer, requestID: UUID())), "A newly synced version cannot dispatch overlapping ASR for the same recording")
    check(!FileManager.default.fileExists(atPath: control.appendingPathComponent("request-4").path), "Cross-version duplicate work never reaches the service")
    store.state?.records = [recognized]
    try release(3)
    check(!(await repeated.value), "A failed retranscription remains retryable")
    check(store.records.first == recognized, "A failed retranscription preserves text, original asset and version")
    let again = Task { await store.transcribeSavedVoice(recognized, requestID: UUID()) }
    try await waitFor("request-4")
    let repeatedKey = try String(contentsOf: control.appendingPathComponent("request-3"), encoding: .utf8)
    let againKey = try String(contentsOf: control.appendingPathComponent("request-4"), encoding: .utf8)
    check(repeatedKey == againKey && repeatedKey != retryKey, "A new version has a new request identity and failure retries reuse it")
    try release(4)
    check(await again.value, "Previously recognized audio can be transcribed again")
    check(store.records.first?.version == 3 && store.records.first?.text == "SYNTHETIC revised words 中文", "Retranscription publishes a new derived version")
    check(!(await store.transcribeSavedVoice(recognized, requestID: UUID())), "A stale card cannot request transcription after a newer version exists")
    check(!FileManager.default.fileExists(atPath: control.appendingPathComponent("request-5").path), "Stale versions are rejected before dispatch")
    var written = store.records.first!; written.text = "SYNTHETIC original written caption"; written.meta = nil
    store.state?.records = [written]
    check(!(await store.transcribeSavedVoice(written, requestID: UUID())), "Original written captions cannot be replaced by retranscription")
    check(!FileManager.default.fileExists(atPath: control.appendingPathComponent("request-5").path), "Protected written captions never reach ASR")
    var detail = record; detail.version = 4
    store.state?.records = [record]
    store.selectedRecord = record
    store.inspectedRecord = RecordResponse(record: detail)
    check(!(await store.transcribeSavedVoice(record, requestID: UUID())), "A newer inspected version prevents a stale cached card from dispatching")
    let fromDetail = Task { await store.transcribeSavedVoice(detail, requestID: UUID()) }
    try await waitFor("request-5")
    try release(5)
    check(await fromDetail.value, "A current inspected recording can be transcribed before the feed syncs")
    check(store.records.first?.version == 5, "The inspected current version is used for the transcript request")
    store.selectedRecord = nil; store.inspectedRecord = nil
    var another = record; another.id = "22222222-2222-4222-8222-222222222222"
    store.state?.records.append(another)
    let stale = Task { await store.transcribeSavedVoice(another, requestID: UUID()) }
    try await waitFor("request-6")
    await store.logout(revoke: false)
    try release(6)
    check(!(await stale.value), "A late transcription cannot reopen a signed-out workspace")
    check(store.state == nil && store.voiceTextState(for: another) == .idle, "Sign-out clears presentation progress without accepting stale data")
    print("\(checks) saved voice retry checks, 0 failures")
  }
}
