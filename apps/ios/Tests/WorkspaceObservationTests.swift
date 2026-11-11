import Foundation
import Observation

private final class ChangeFlag: @unchecked Sendable {
  private let lock = NSLock()
  private var changed = false
  func mark() { lock.lock(); changed = true; lock.unlock() }
  var value: Bool { lock.lock(); defer { lock.unlock() }; return changed }
}

@main @MainActor struct WorkspaceObservationTests {
  static func main() throws {
    let owner = try WorkspaceIdentity(baseURL: URL(string: "https://synthetic.example.test")!, userID: UUID())
    let store = WorkspaceStore()
    let notes = (0..<5_000).map { index in
      ServiceRecord(id: "synthetic-\(index)", text: "Synthetic performance note \(index)", kind: "text",
        capturedAt: "2026-11-11T01:00:00Z", createdAt: "2026-11-11T01:00:00Z", version: 1)
    }
    store.state = CachedWorkspace(identity: owner, records: notes)
    var failures = 0
    func expect(_ value: Bool, _ label: String) {
      print("\(value ? "PASS" : "FAIL") \(label)")
      if !value { failures += 1 }
    }
    func watch(_ read: () -> Void) -> ChangeFlag {
      let flag = ChangeFlag()
      withObservationTracking(read, onChange: { flag.mark() })
      return flag
    }
    let identity = watch { _ = store.identity }
    let records = watch { _ = store.records.count }
    let messages = watch { _ = store.messages.count }
    let pending = watch { _ = store.pending.count; _ = store.pendingMessages.count }
    store.state?.syncCursor = "5000"
    expect(!records.value && !messages.value && !pending.value,
      "A committed sync cursor does not invalidate record, conversation or outbox views")
    expect(!identity.value, "A cursor checkpoint does not rebuild the owner-scoped root or pager")
    let recordsDuringTyping = watch { _ = store.records.count }
    let chatDuringTyping = watch { _ = store.messages.count }
    store.recordDraft = "Synthetic typing"
    expect(!recordsDuringTyping.value && !chatDuringTyping.value,
      "Writing a draft does not invalidate either reading surface")
    let recordChange = watch { _ = store.records.count }
    let unrelatedChat = watch { _ = store.messages.count }
    store.state?.records.append(ServiceRecord(id: "fresh", text: "Synthetic fresh note", kind: "text",
      capturedAt: "2026-11-11T02:00:00Z", createdAt: "2026-11-11T02:00:00Z", version: 1))
    expect(recordChange.value && !unrelatedChat.value,
      "A new note invalidates the record collection without rebuilding chat")
    let chatChange = watch { _ = store.messages.count }
    let unrelatedRecords = watch { _ = store.records.count }
    store.state?.messages.append(ServiceMessage(id: "message", role: "user", text: "Synthetic message",
      sources: [], createdAt: "2026-11-11T02:00:00Z"))
    expect(chatChange.value && !unrelatedRecords.value,
      "A message invalidates chat without rebuilding the record collection")
    let bodyChange = watch { _ = store.messages.first?.text }
    store.state?.messages[0].text = "Synthetic corrected message"
    expect(bodyChange.value && store.messages[0].text == "Synthetic corrected message",
      "An in-place message edit still reaches the conversation")
    let primaryChange = watch { _ = store.messages.count }
    store.state?.messages[0].conversationID = "foreign"
    store.state?.primaryConversationID = "primary"
    expect(primaryChange.value && store.messages.isEmpty,
      "A primary conversation change hides another Agent's messages")
    store.state?.primaryConversationID = nil
    let voiceOriginal = store.records[0]
    store.state?.pendingTranscriptions = [QueuedVoiceTranscription(id: UUID(), recordID: voiceOriginal.id, expectedVersion: voiceOriginal.version)]
    let voicePending = watch { _ = store.voiceTextState(for: voiceOriginal) }
    expect(store.voiceTextState(for: voiceOriginal) == .inProgress, "A focused original observes durable transcription admission")
    store.state?.pendingTranscriptions = []
    expect(voicePending.value && store.voiceTextState(for: voiceOriginal) == .idle,
      "Removing a settled transcription invalidates its focused playback state")
    let voiceCompletion = watch { _ = store.voiceTextState(for: voiceOriginal) }
    store.state?.records[0].voiceProcessing = VoiceProcessing(id: "synthetic-job", recordID: voiceOriginal.id,
      assetID: "synthetic-audio", expectedVersion: 1, status: "failed", attempt: 1, updatedAt: "2026-11-12T00:00:00Z")
    expect(voiceCompletion.value && store.voiceTextState(for: voiceOriginal) == .failed,
      "A shared terminal voice failure invalidates the captured focused original")
    let terminalVoice = watch { _ = store.voiceTextState(for: voiceOriginal) }
    store.state?.records[0].voiceProcessing?.status = "complete"
    store.state?.records[0].version += 1
    expect(terminalVoice.value && store.voiceTextState(for: voiceOriginal) == .idle,
      "A shared voice completion publishes the new version to the captured focused original")
    let signOutRecords = watch { _ = store.records.count }
    let signOutChat = watch { _ = store.messages.count }
    store.state = nil
    expect(signOutRecords.value && signOutChat.value && store.records.isEmpty && store.messages.isEmpty,
      "Removing the owner clears and invalidates both visible collections")
    if failures > 0 { exit(1) }
  }
}
