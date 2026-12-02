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

@main @MainActor struct VoiceFlowTests {
  static func main() async throws {
    var checks = 0
    func check(_ value: Bool, _ message: String) { checks += 1; if !value { fatalError(message) } }
    let root = FileManager.default.temporaryDirectory.appendingPathComponent("synthetic-voice-flow-" + UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: root) }
    try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
    let url = URL(string: CommandLine.arguments[1])!
    let user = ServiceUser(id: UUID(uuidString: "12345678-1234-4234-8234-123456789012")!)
    let owner = try WorkspaceIdentity(baseURL: url, userID: user.id)
    let files = ChatMediaStore(root: root.appendingPathComponent("files"))
    let store = WorkspaceStore(cache: WorkspaceDisk(cache: WorkspaceCache(root: root.appendingPathComponent("cache"))), chatFiles: files)
    store.serverAddress = url.absoluteString; store.session = ServiceSession(user: user, accessToken: "synthetic-session")
    grantSyntheticProcessing(store)
    store.state = CachedWorkspace(identity: owner); store.aiAfterCapture = false
    store.config = ServiceConfig(auth: .init(mode: "server", providers: [:]), capabilities: .init(ai: false, voice: true, sync: true), voice: .init(provider: "doubao", recordTranscript: true))
    let input = root.appendingPathComponent("synthetic.wav")
    let original = Data("Explicit synthetic transport fixture, not playable audio".utf8)
    try original.write(to: input)
    let waitingFiles = ChatMediaStore(root: root.appendingPathComponent("waiting-files"))
    let waiting = WorkspaceStore(cache: WorkspaceDisk(cache: WorkspaceCache(root: root.appendingPathComponent("waiting-cache"))), chatFiles: waitingFiles)
    waiting.serverAddress = url.absoluteString; waiting.session = ServiceSession(user: user, accessToken: "synthetic-session")
    grantSyntheticProcessing(waiting)
    waiting.state = CachedWorkspace(identity: owner); waiting.aiAfterCapture = false
    // This fixture's /config lacks capabilities. A temporary discovery failure
    // must retain both capture and conversation transcription obligations.
    check(await waiting.stageChatMedia(input, mime: "audio/wav", transcribe: true), "A queued conversation preserves its explicit voice intent")
    await waiting.sendMessage()
    check(waiting.pendingMessages.first?.attachments?.first?.transcribeOnSend == true
      && waiting.pendingMessages.first?.attachments?.first?.transcriptionFailed != true
      && waiting.pendingMessages.first?.attachments?.first?.recordBody == nil,
      "Unknown startup capabilities cannot consume a conversation transcription request")
    check(await waiting.queueMediaCapture(input, owner: owner, mime: "audio/wav", id: UUID(),
      createdAt: "2026-11-04T00:00:00Z", timezone: "UTC", transcribe: true), "A capture stays durable while service capabilities are unavailable")
    await waiting.flush()
    for _ in 0..<100 {
      if !waiting.syncing { break }
      try await Task.sleep(for: .milliseconds(10))
    }
    check(waiting.pending.first?.localMedia?.transcribeOnSend == true
      && waiting.pending.first?.localMedia?.transcriptionFailed != true
      && waiting.pending.first?.frozenBody == nil,
      "Unknown startup capabilities cannot consume a capture transcription request")
    waiting.pause()
    check(await store.stageChatMedia(input, mime: "audio/wav", transcribe: true), "A new voice draft can request Doubao")
    let start = Date()
    await store.sendMessage(deliveryInBackground: true)
    check(Date().timeIntervalSince(start) < 0.3, "Voice handoff cannot wait for the deliberately slow provider")
    check(store.chatMedia.isEmpty && !store.savingMessage, "The next composer is available before ASR finishes")
    check(store.pendingMessages.first?.notBefore == nil, "New content has no Undo delay")
    guard let pendingVoiceID = store.pendingMessages.first?.id else {
      fatalError("The voice handoff must retain the pending message")
    }
    func isTranscribingPendingVoice() -> Bool {
      store.pendingMessages.first?.id == pendingVoiceID
        && store.deliveryStatus(pendingVoiceID) == VoiceDeliveryStage.transcribing.label
    }
    var observedTranscription = false
    for _ in 0..<100 {
      observedTranscription = isTranscribingPendingVoice()
      if observedTranscription { break }
      try await Task.sleep(for: .milliseconds(10))
    }
    for _ in 0..<100 {
      observedTranscription = observedTranscription || isTranscribingPendingVoice()
      if !store.syncing { await store.flush() }
      if store.pendingMessages.isEmpty { break }
      try await Task.sleep(for: .milliseconds(20))
    }
    check(store.pendingMessages.isEmpty && store.messages.count == 1, "Voice delivery survives lost acknowledgements")
    check(observedTranscription, "The actual active message reports transcription while the provider is working")
    let saved = store.records.first!
    check(saved.text == "今天下雨，记得带伞。" && saved.meta?.transcript?.provider == "doubao", "Saved Chinese text comes from Doubao")
    check(saved.bodyIsDerivedTranscript && saved.assets?.first != nil, "Transcript provenance and original remain distinct")
    struct Counts: Decodable, Sendable { var transcriptions: Int; var feedback: Int }
    let counts: Counts = try await store.client!.request("qa-counts")
    check(counts.transcriptions == 1, "Lost record/message acknowledgements cannot repeat ASR")
    let playback = try await store.client!.audioPlaybackFile(asset: saved.assets!.first!, owner: owner)
    check(try Data(contentsOf: playback) == original, "Playback downloads authenticated original bytes to its own file")
    try FileManager.default.removeItem(at: playback)
    let other = try WorkspaceIdentity(baseURL: url, userID: UUID())
    do {
      _ = try await store.client!.audioPlaybackFile(asset: saved.assets!.first!, owner: other)
      check(false, "A player cannot download with another account's owner context")
    } catch { check(true, "Cross-account playback is rejected") }

    let failedInput = root.appendingPathComponent("synthetic-fail.wav")
    try Data("Second explicit synthetic transport fixture".utf8).write(to: failedInput)
    let id = UUID()
    store.aiAfterCapture = true
    store.config?.capabilities.ai = true
    check(await store.queueMediaCapture(failedInput, owner: owner, mime: "audio/wav", id: id,
      createdAt: "2026-11-04T00:00:00Z", timezone: "UTC", transcribe: true), "Original is journaled before background ASR")
    check(store.pending.first?.canUndo(at: .now) != true, "Ordinary capture never advertises Undo")
    for _ in 0..<100 {
      if !store.syncing { await store.flush() }
      if store.pending.isEmpty { break }
      try await Task.sleep(for: .milliseconds(20))
    }
    let failed = store.records.first { $0.id == id.uuidString.lowercased() }!
    check(failed.text.isEmpty && failed.assets?.count == 1 && failed.meta?.transcriptionFailed == true, "ASR failure saves playable original without a fake transcript")
    await store.flush(); await store.flush()
    let finalCounts: Counts = try await store.client!.request("qa-counts")
    check(finalCounts.transcriptions == 2, "Ordinary sync never automatically retries a failed recognition")
    check(finalCounts.feedback == 0, "An unreadable voice original cannot trigger a content-free AI reply")
    check(!(await store.queueMediaCapture(input, owner: other, mime: "audio/wav", id: UUID(), createdAt: "2026-11-04T00:00:00Z", timezone: "UTC", transcribe: true)), "A stale send cannot assign another account's original")
    print("\(checks) voice flow checks, 0 failures")
  }
}
