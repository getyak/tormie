import Foundation

// Compile this harness twice. The previous binary writes through its real
// encoder. The current binary must open and checkpoint the same files offline.
@main struct OfflineUpgradeTests {
  static func main() async throws {
    let directory = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
    let origin = URL(string: "https://synthetic-upgrade.invalid")!
    let owner = try WorkspaceIdentity(baseURL: origin, userID: UUID(uuidString: "605b8220-ec81-4845-85aa-394783d77616")!)
    let cache = WorkspaceCache(root: directory.appendingPathComponent("workspace"))
    let files = ChatMediaStore(root: directory.appendingPathComponent("originals"))
    let ids = (1...5).map { UUID(uuidString: "731e631e-f96b-4586-9310-d40896d4920\($0)")! }
    let stamp = "2026-12-25T23:59:58Z"
    let revision = "Synthetic revision · cafe\u{301} 在路上"
    let body = Data(#"{"text":"Synthetic frozen first save"}"#.utf8)
    let speechBytes = Data(repeating: 17, count: 262_145)
    let photoBytes = Data(repeating: 42, count: 32_769)
    #if PREVIOUS_CLIENT
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    func stage(_ name: String, mime: String, data: Data) async throws -> ChatMediaDraft {
      let url = directory.appendingPathComponent(name)
      try data.write(to: url)
      let media = try await files.stage(url, owner: owner, mime: mime, createdAt: stamp, timezone: "UTC")
      try FileManager.default.removeItem(at: url)
      return media
    }
    let audio = try await stage("synthetic-take.m4a", mime: "audio/mp4", data: speechBytes)
    let photo = try await stage("synthetic-camera.jpg", mime: "image/jpeg", data: photoBytes)
    var workspace = CachedWorkspace(identity: owner)
    workspace.pending.items = [
      QueuedCapture(id: ids[0], text: "", createdAt: stamp, kind: "audio", localMedia: audio),
      QueuedCapture(id: ids[1], text: "Synthetic photo", createdAt: stamp, kind: "image",
        localMedia: photo, syncBlocked: true, askFeedback: false),
      QueuedCapture(id: ids[2], text: "Synthetic frozen first save", createdAt: stamp, kind: "text",
        frozenBody: body, route: .records, textRevisions: [.init(id: ids[3], text: revision)])
    ]
    workspace.pendingMessages = [QueuedMessage(id: ids[4], text: "Synthetic message", sources: [],
      requestAI: false, createdAt: stamp)]
    workspace.writingDraft = RecordWritingDraft(text: "Synthetic separate draft", context: RecordCaptureContext())
    try cache.save(workspace)
    print("S-06 previous client wrote three pending notes, one message and one draft")
    #else
    for pass in 1...2 {
      guard let workspace = try cache.load(identity: owner) else { throw WorkspaceError.storage }
      let items = workspace.pending.items
      precondition(items.map(\.id) == Array(ids.prefix(3)))
      precondition(items.allSatisfy { $0.createdAt == stamp && $0.askFeedback != true && $0.reviewVoiceNote != true })
      precondition(workspace.pendingTranscriptions?.isEmpty != false && workspace.pendingVoiceFeedback?.isEmpty != false)
      precondition(workspace.lastVerifiedVoiceTranscriptionAvailability != true && workspace.lastVerifiedSharedVoiceJobs != true)
      precondition(workspace.lastVerifiedNoteAttachmentEdits != true && workspace.savedNoteAudio?.isEmpty != false)
      guard let audio = items[0].localMedia, let photo = items[1].localMedia else { throw WorkspaceError.storage }
      let audioData = try await files.bytes(audio, owner: owner)
      let photoData = try await files.bytes(photo, owner: owner)
      precondition(audioData == speechBytes && photoData == photoBytes)
      precondition(audio.transcribeOnSend == nil && items[1].syncBlocked == true)
      precondition(items[2].frozenBody == body && items[2].route == .records)
      guard let change = items[2].textRevisions?.last else { throw WorkspaceError.storage }
      precondition(change.id == ids[3] && change.text.utf8.elementsEqual(revision.utf8))
      precondition(change.transcriptText == nil && change.appendedMedia == nil)
      precondition(workspace.pendingMessages.map(\.id) == [ids[4]] && !workspace.pendingMessages[0].requestAI)
      precondition(workspace.writingDraft?.text == "Synthetic separate draft")
      let peer = try WorkspaceIdentity(baseURL: origin, userID: UUID())
      let other = try cache.load(identity: peer)
      precondition(other == nil)
      if pass == 1 { try cache.save(workspace) }
    }
    print("S-06 passed upgrade and second launch with unchanged bytes, IDs, edits and permissions")
    #endif
  }
}
