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

extension WorkspaceDisk {
  func holdReceipt(ready: AsyncStream<Void>.Continuation, release: DispatchSemaphore) { ready.yield(); release.wait() }
}

@main @MainActor struct CaptureDeliveryTests {
  static func main() async throws {
    var checks = 0
    func check(_ value: Bool, _ message: String) {
      checks += 1
      if !value { fatalError(message) }
      if message.hasPrefix("RECEIPT-") || message.hasPrefix("LANE-") { print("PASS " + message) }
    }
    let root = FileManager.default.temporaryDirectory.appendingPathComponent("synthetic-undo-" + UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: root) }
    try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
    let url = URL(string: CommandLine.arguments[1])!
    let user = ServiceUser(id: UUID(uuidString: "12345678-1234-4234-8234-123456789012")!)
    let owner = try WorkspaceIdentity(baseURL: url, userID: user.id)
    let disk = WorkspaceDisk(cache: WorkspaceCache(root: root.appendingPathComponent("cache")))
    let files = ChatMediaStore(root: root.appendingPathComponent("files"))
    let store = WorkspaceStore(cache: disk, chatFiles: files)
    store.serverAddress = url.absoluteString; store.session = ServiceSession(user: user, accessToken: "synthetic-session")
    grantSyntheticProcessing(store)
    store.state = CachedWorkspace(identity: owner); store.aiAfterCapture = false
    let input = root.appendingPathComponent("synthetic.m4a")
    try Data("Explicitly synthetic audio-shaped fixture; no microphone or ASR".utf8).write(to: input)
    let id = UUID()
    check(await store.queueMediaCapture(input, owner: owner, mime: "audio/mp4", id: id, createdAt: "2026-11-03T01:00:00Z", timezone: "UTC", undoWindow: 5), "Local media queues")
    check(store.pending.count == 1 && store.pending[0].canUndo(at: .now), "Queue has a five-second Undo window")
    let media = store.pending[0].localMedia!
    while try await disk.load(identity: owner)?.pending.items.first?.notBefore == .distantFuture { await Task.yield() }
    await Task.yield()
    await store.flush()
    check(store.pending[0].asset == nil && store.records.isEmpty, "Manual flush cannot upload before deadline")
    let recovered = try await disk.load(identity: owner)!
    check(recovered.pending.items[0].notBefore == store.pending[0].notBefore, "Restart preserves the delivery deadline")
    check(try await files.bytes(media, owner: owner) == Data(contentsOf: input), "Original bytes survive journaling")
    let undone = await store.undoCapture(id)!
    check(store.pending.isEmpty && store.captureDrafts.count == 1, "Undo atomically moves to a recoverable draft")
    check(try await disk.load(identity: owner)?.mediaDrafts?.first?.id == id, "Undone capture is durable before editor opens")
    store.messageDraft = "Newer composer stays here"
    check(await store.resendCapture(undone, text: "An edited derived caption"), "Edited original can be sent again")
    check(store.messageDraft == "Newer composer stays here" && store.captureDrafts.isEmpty, "Resend leaves a newer composer unchanged")
    check(store.pending[0].notBefore == nil, "Resending a recovered capture does not introduce another Undo delay")
    await Task.yield()
    while store.syncing { try await Task.sleep(for: .milliseconds(10)) }
    if store.pending.first?.frozenBody == nil { await store.flush() } // fixture commits then loses its acknowledgement
    check(store.pending.first?.frozenBody != nil, "Lost acknowledgement retains frozen media body")
    await store.flush()
    check(store.pending.isEmpty && store.records.count == 1, "Retry acknowledges one original without duplication")

    check(await store.stageChatMedia(input, mime: "audio/mp4", transcript: ChatTranscript(text: "Misheard synthetic words", provider: "apple-on-device")), "Synthetic voice original stages")
    store.messageDraft = "Synthetic direct voice message"
    await store.sendMessage(undoWindow: 5)
    check(store.pendingMessages.count == 1 && store.pendingMessages[0].canUndo(at: .now), "Direct message is held for Undo")
    while try await disk.load(identity: owner)?.pendingMessages.first?.notBefore == .distantFuture { await Task.yield() }
    await Task.yield()
    store.messageDraft = "Later unsent words"
    let message = await store.undoMessage(store.pendingMessages[0].id)!
    check(store.pendingMessages.isEmpty && store.unsentMessageDrafts.count == 1 && store.messageDraft == "Later unsent words", "Undo keeps a newer message draft separate")
    check(!(await store.resendMessage(message, text: String(repeating: "x", count: 256_001))), "Oversized resend remains an editable draft")
    store.config = ServiceConfig(auth: .init(mode: "server", providers: [:]), capabilities: .init(ai: true, voice: false, sync: true, vision: false, chatMedia: true))
    let audioID = message.attachments!.first!.id
    store.updateUnsentTranscript(message.id, mediaID: audioID, text: "Corrected synthetic words")
    check(await store.resendMessage(message, text: "Edited direct voice message"), "Message resend keeps its identity")
    check(store.pendingMessages[0].requestAI && store.pendingMessages[0].attachments?.first?.transcript?.text == "Corrected synthetic words", "Resend recomputes reply intent and uses corrected transcript")
    check(store.pendingMessages[0].notBefore == nil, "Resending a recovered message sends directly")
    await Task.yield()
    while store.syncing { try await Task.sleep(for: .milliseconds(10)) }
    await store.flush(); await store.flush(); await store.flush()
    check(store.pendingMessages.isEmpty && store.messages.count == 1, "Direct message retries exactly once")
    let originalVoice = message.attachments!.first!
    var reviewed = message
    reviewed.attachments![0].transcript = ChatTranscript(text: "Latest corrected words", provider: "apple-on-device-edited")
    store.state?.messageDrafts = [reviewed]
    store.chatMedia = [originalVoice]
    store.removeChatMedia(originalVoice.id)
    await Task.yield()
    check(try await files.bytes(originalVoice, owner: owner) == Data(contentsOf: input), "Removing a newer composer chip retains the Undo draft's original")

    let blockedPath = root.appendingPathComponent("storage-failure")
    try Data("Synthetic non-directory blocks cache creation".utf8).write(to: blockedPath)
    let failed = WorkspaceStore(cache: WorkspaceDisk(cache: WorkspaceCache(root: blockedPath)), chatFiles: files)
    failed.serverAddress = url.absoluteString; failed.session = ServiceSession(user: user, accessToken: "synthetic-session")
    grantSyntheticProcessing(failed)
    failed.state = CachedWorkspace(identity: owner); failed.state?.messageDrafts = [reviewed]
    check(!(await failed.resendMessage(message, text: "Retry corrected message")), "A failed local write keeps the draft unsent")
    check(failed.unsentMessageDrafts.first?.attachments?.first?.transcript?.text == "Latest corrected words", "Storage failure restores the latest corrected transcript")

    let slowDisk = WorkspaceDisk(cache: WorkspaceCache(root: root.appendingPathComponent("slow-cache")))
    let slow = WorkspaceStore(cache: slowDisk, chatFiles: files)
    slow.serverAddress = url.absoluteString; slow.session = ServiceSession(user: user, accessToken: "synthetic-session")
    grantSyntheticProcessing(slow)
    slow.state = CachedWorkspace(identity: owner)
    let ready = AsyncStream<Void>.makeStream(); let release = DispatchSemaphore(value: 0)
    let hold = Task.detached { await slowDisk.holdReceipt(ready: ready.continuation, release: release) }
    var readiness = ready.stream.makeAsyncIterator(); _ = await readiness.next()
    let slowID = UUID()
    let queue = Task { await slow.queueMediaCapture(input, owner: owner, mime: "audio/mp4", id: slowID, createdAt: "2026-11-03T00:00:00Z", timezone: "UTC", undoWindow: 5) }
    while slow.pending.isEmpty { await Task.yield() }
    let same = Task { await slow.queueMediaCapture(input, owner: owner, mime: "audio/mp4", id: slowID,
      createdAt: "2026-11-03T00:00:00Z", timezone: "UTC", undoWindow: 5) }
    check(!(await slow.queueMediaCapture(input, owner: owner, mime: "audio/mp4", id: slowID,
      createdAt: "2026-11-03T00:00:00Z", timezone: "UTC", text: "Synthetic mismatch", undoWindow: 5)),
      "A different submission cannot borrow a pending receipt")
    try await Task.sleep(for: .milliseconds(5100))
    await slow.flush()
    check(slow.pending[0].asset == nil && !slow.pending[0].canUndo(at: .now), "A slow uncommitted journal cannot send or show a spent Undo window")
    release.signal(); await hold.value
    check(await queue.value && slow.pending[0].notBefore!.timeIntervalSinceNow > 4.8, "The full five-second window begins after durable local capture")
    check(await same.value && slow.pending.count == 1, "Identical callbacks share one successful local commit")
    _ = await slow.undoCapture(slowID)
    // Hold the physical write after enqueue. Both callers must see the same failed receipt.
    let badDisk = WorkspaceDisk(cache: WorkspaceCache(root: blockedPath))
    let bad = WorkspaceStore(cache: badDisk, chatFiles: files)
    bad.state = CachedWorkspace(identity: owner)
    let blocked = AsyncStream<Void>.makeStream(), unblock = DispatchSemaphore(value: 0)
    let blocker = Task.detached { await badDisk.holdReceipt(ready: blocked.continuation, release: unblock) }
    var gate = blocked.stream.makeAsyncIterator(); _ = await gate.next()
    let duplicateID = UUID()
    func submit() async -> Bool {
      await bad.queueMediaCapture(input, owner: owner, mime: "audio/mp4", id: duplicateID,
        createdAt: "2026-11-03T00:00:00Z", timezone: "UTC")
    }
    let first = Task { await submit() }
    while bad.pending.isEmpty { await Task.yield() }
    var duplicateResult: Bool?
    let duplicate = Task { duplicateResult = await submit() }
    bad.recordDraft = "Synthetic earlier draft"
    let rejected = Task { await bad.saveRecord() }
    while bad.pending.count < 2 { await Task.yield() }
    bad.recordDraft = "Synthetic newer draft"
    try await Task.sleep(for: .milliseconds(30))
    let early = duplicateResult
    unblock.signal(); await blocker.value; await duplicate.value
    check(early == nil, "An in-memory duplicate cannot claim a durable receipt")
    check(!(await first.value) && duplicateResult == false, "RECEIPT-01 Duplicate waiters share the failed receipt")
    check(!(await rejected.value) && bad.pending.isEmpty && bad.state?.writingDraft?.text == bad.recordDraft,
      "A failed earlier save cannot roll back later typing")

    let editorDisk = WorkspaceDisk(cache: WorkspaceCache(root: root.appendingPathComponent("editor")))
    let editor = WorkspaceStore(cache: editorDisk, chatFiles: files)
    editor.state = CachedWorkspace(identity: owner)
    let delayed = AsyncStream<Void>.makeStream(), resume = DispatchSemaphore(value: 0)
    let held = Task.detached { await editorDisk.holdReceipt(ready: delayed.continuation, release: resume) }
    var waiting = delayed.stream.makeAsyncIterator(); _ = await waiting.next()
    editor.recordDraft = "Synthetic consumed draft"
    let saving = Task { await editor.saveRecord() }
    while editor.pending.isEmpty { await Task.yield() }
    try await Task.sleep(for: .milliseconds(350))
    let consumed = editor.state?.writingDraft == nil
    let backgroundSave = Task { await editor.saveWritingDraft() }
    await Task.yield()
    resume.signal(); await held.value; _ = await backgroundSave.value
    check(await saving.value && consumed && editor.recordDraft.isEmpty, "Autosave cannot resurrect a submitted draft")
    let reopened = try await editorDisk.load(identity: owner)
    check(reopened?.writingDraft == nil && reopened?.pending.items.count == 1, "RECEIPT-02 Immediate reopen sees only the original")

    let writing = AsyncStream<Void>.makeStream(), finish = DispatchSemaphore(value: 0)
    let paused = Task.detached { await editorDisk.holdReceipt(ready: writing.continuation, release: finish) }
    var next = writing.stream.makeAsyncIterator(); _ = await next.next()
    editor.recordDraft = "Synthetic identical words"
    let saveAgain = Task { await editor.saveRecord() }
    while editor.pending.count < 2 { await Task.yield() }
    editor.recordDraft = ""
    editor.recordDraft = "Synthetic identical words"
    finish.signal(); await paused.value
    check(await saveAgain.value && editor.recordDraft == "Synthetic identical words", "Retyping identical words is a new revision")
    check(await editor.saveWritingDraft(), "The newer revision can be checkpointed")
    check(try await editorDisk.load(identity: owner)?.writingDraft?.text == editor.recordDraft, "RECEIPT-03 The new draft survives reopen")

    let lanes = WorkspaceStore(cache: WorkspaceDisk(cache: WorkspaceCache(root: root.appendingPathComponent("lanes"))), chatFiles: files)
    lanes.serverAddress = url.absoluteString; lanes.session = store.session
    lanes.state = CachedWorkspace(identity: owner)
    let note = QueuedCapture(text: "Synthetic held note", createdAt: "2026-11-03T00:00:00Z")
    lanes.state?.pending.enqueue(note)
    let free = QueuedMessage(text: "Synthetic independent chat", sources: [], requestAI: false, createdAt: note.createdAt)
    let dependent = QueuedMessage(text: "Synthetic dependent chat", sources: [
      SourceReference(recordID: note.id.uuidString.lowercased(), version: 1, quote: note.text)
    ], requestAI: false, createdAt: note.createdAt)
    lanes.state?.pendingMessages = [free, dependent]
    let delivery = Task { await lanes.flush() }
    // Keep fixture barriers process-local even when multiple test binaries run together.
    let control = URLSession(configuration: .ephemeral)
    defer { control.invalidateAndCancel() }
    func signal(_ path: String) async throws -> Bool {
      let (data, _) = try await control.data(from: url.appendingPathComponent(path))
      return try JSONDecoder().decode(Bool.self, from: data)
    }
    func waitFor(_ path: String) async throws {
      for _ in 0..<300 {
        if try await signal(path) { return }
        try await Task.sleep(for: .milliseconds(10))
      }
      fatalError("Fixture did not reach " + path)
    }
    try await waitFor("qa-held")
    await lanes.synchronize()
    for _ in 0..<200 where lanes.pendingMessages.contains(where: { $0.id == free.id }) {
      try await Task.sleep(for: .milliseconds(10))
    }
    let independent = lanes.pendingMessages.map(\.id) == [dependent.id] && lanes.lastSuccessfulSync != nil
    let referencedEarly = try await signal("qa-release")
    await delivery.value
    check(independent && !referencedEarly, "LANE-01 A held note permits unrelated chat and pull but blocks its citation")
    check(lanes.pending.first?.frozenBody != nil && lanes.syncDeliveryIssue != nil, "LANE-02 503 keeps the exact request for retry")
    // A newer version arrived through another device before the old create acknowledgement.
    var newer = note.localRecord
    newer.version = 2
    newer.text = "Synthetic newer version"
    lanes.state?.records = [newer]
    let retry = Task { await lanes.flush() }
    try await waitFor("qa-citing")
    let later = QueuedCapture(text: "Synthetic later note", createdAt: note.createdAt)
    lanes.state?.pending.enqueue(later)
    await lanes.flush()
    let laterDelivered = lanes.pending.isEmpty
    _ = try await signal("qa-release-chat")
    await retry.value
    check(lanes.records.first(where: { $0.id == newer.id })?.text == newer.text,
      "LANE-03 A late create receipt cannot overwrite a newer synced edit")
    check(laterDelivered, "A citation in flight does not retain the note delivery lane")
    check(lanes.pending.isEmpty && lanes.pendingMessages.isEmpty, "The acknowledged original releases its citation")
    let other = try WorkspaceIdentity(baseURL: url, userID: UUID())
    store.state = CachedWorkspace(identity: other)
    check(!(await store.queueMediaCapture(input, owner: owner, mime: "audio/mp4", id: UUID(), createdAt: "2026-11-03T00:00:00Z", timezone: "UTC", undoWindow: 5)), "A stale recording callback cannot assign its original to a new account")
    let crossedOwner = await store.resendCapture(undone, text: "wrong account")
    check(!store.pending.contains { $0.id == id } && !crossedOwner, "An undone capture cannot cross accounts")
    check(!LatestScrollThreshold.showsArrow(distance: 600, viewport: 600), "One viewport does not show an early arrow")
    check(LatestScrollThreshold.showsArrow(distance: 601, viewport: 600), "Browsing beyond a viewport reveals the arrow")
    check(!LatestScrollThreshold.showsArrow(distance: .infinity, viewport: 600) && !LatestScrollThreshold.showsArrow(distance: 100, viewport: 0), "Invalid geometry cannot reveal an arrow")
    let legacy = Data("{\"id\":\"12345678-1234-4234-8234-123456789012\",\"text\":\"Synthetic legacy\",\"createdAt\":\"2026-11-03T00:00:00Z\"}".utf8)
    check(try JSONDecoder().decode(QueuedCapture.self, from: legacy).localMedia == nil, "Existing outbox caches remain readable")
    print("\(checks) capture delivery checks, 0 failures")
  }
}
