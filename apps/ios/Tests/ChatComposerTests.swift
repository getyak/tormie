import Foundation

extension ChatMediaStore {
  func holdVoiceStage(ready: AsyncStream<Void>.Continuation, release: DispatchSemaphore) {
    ready.yield(); release.wait()
  }
}

@main @MainActor struct ChatComposerTests {
  static func main() async throws {
    var checks = 0
    func check(_ value: Bool, _ label: String) {
      checks += 1
      if !value { print("FAIL \(label)"); exit(1) }
    }
    check(ChatTranscript.heldVoice(final: nil, local: "wrong language", transcribe: true) == nil,
      "A short local admission does not replace the requested Doubao file transcript")
    check(ChatTranscript.heldVoice(final: "你好 Tormie", local: "wrong", transcribe: true) ==
      ChatTranscript(text: "你好 Tormie", provider: "doubao"), "Keep a complete bilingual stream without a second request")
    check(ChatTranscript.heldVoice(final: "  ", local: nil, transcribe: true) == nil,
      "An empty final cannot suppress file transcription")
    check(ChatTranscript.heldVoice(final: nil, local: "本机", transcribe: false) ==
      ChatTranscript(text: "本机", provider: "apple-on-device"), "A disabled cloud preference stays local")
    let origin = URL(string: "https://synthetic.example.invalid")!
    let user = ServiceUser(id: UUID(), email: "synthetic@example.invalid")
    let owner = try WorkspaceIdentity(baseURL: origin, userID: user.id)
    let other = try WorkspaceIdentity(baseURL: URL(string: "https://other.example.invalid")!, userID: user.id)
    let directory = FileManager.default.temporaryDirectory.appendingPathComponent("chat-composer-" + UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: directory) }
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    let mediaFiles = ChatMediaStore(root: directory.appendingPathComponent("media"))
    let disk = WorkspaceDisk(cache: WorkspaceCache(root: directory.appendingPathComponent("cache")))
    let store = WorkspaceStore(cache: disk, chatFiles: mediaFiles)
    store.serverAddress = origin.absoluteString
    store.session = ServiceSession(user: user, accessToken: "synthetic-only")
    store.state = CachedWorkspace(identity: owner)
    store.setChatVoiceActive(true)
    store.pause() // These are local persistence checks; no service is started or contacted.
    store.syncing = true

    // A missing content branch would hide Send or expose recording on an oversized draft.
    for (text, reference, media, canRecord, expected) in [
      ("", false, false, true, ChatComposerPrimary.voice),
      (" \n", false, false, true, .send),
      ("Hello 中文", false, false, true, .send),
      ("> You wrote\n> Quoted reply only\n\n", false, false, true, .send),
      ("", true, false, true, .send),
      ("", false, true, true, .send),
      (String(repeating: "x", count: 256_001), false, false, true, .send),
      ("", false, false, false, .send)
    ] {
      check(ChatComposerPrimary.resolve(text: text, hasReference: reference, hasMedia: media, canRecord: canRecord) == expected,
        "Primary follows content, independently of send size/capability validation")
    }
    check(store.canRecordChatVoice, "Unknown configuration keeps signed-in local original recording available")
    check(!store.savesPersonalChatWithoutReplies, "Loading capabilities is not a personal server without AI")
    store.config = ServiceConfig(auth: .init(mode: "server", providers: [:]), capabilities: .init(ai: false, voice: false, sync: true, chatMedia: false))
    check(!store.canRecordChatVoice, "Explicit unsupported chat-media capability does not advertise voice attachment")
    check(!store.savesPersonalChatWithoutReplies, "Hosted downtime keeps the normal availability message")
    store.config?.capabilities.phoneCodeV1 = true
    check(store.savesPersonalChatWithoutReplies && !store.selectedConversationCanReply,
      "A paired server with AI off saves messages without promising replies")
    store.config?.capabilities.ai = true
    check(!store.savesPersonalChatWithoutReplies && store.selectedConversationCanReply,
      "Enabling a responder restores ordinary chat")
    store.config = nil

    var attempt = VoiceStartAttempt()
    let oldAttempt = attempt.begin(ownerKey: owner.storageKey)
    attempt.invalidate()
    check(!attempt.accepts(oldAttempt, ownerKey: owner.storageKey), "Permission granted after release has no start authority")
    let currentAttempt = attempt.begin(ownerKey: owner.storageKey)
    check(!attempt.accepts(oldAttempt, ownerKey: owner.storageKey) && !attempt.accepts(currentAttempt, ownerKey: other.storageKey),
      "Permission result cannot cross attempts or service ownership")
    check(attempt.accepts(currentAttempt, ownerKey: owner.storageKey), "The live permission attempt keeps its exact owner")
    attempt.invalidate()

    let context = store.chatVoiceContext!
    let pending = ChatVoiceHandoff(context: context)
    check(pending.interrupt(explicitCancel: false) == .preserve, "System interruption invalidates pending start without destructive cancellation")
    check(!pending.didStart(UUID(), owner: owner), "Late permission completion cannot resurrect an interrupted session")
    let wrongOwner = ChatVoiceHandoff(context: context)
    check(!wrongOwner.didStart(UUID(), owner: other), "A recording from another service cannot enter the handoff")

    let original = directory.appendingPathComponent("synthetic.m4a")
    let bytes = Data("Synthetic transport bytes; not playable microphone audio".utf8)
    try bytes.write(to: original)
    func ownedRecording(_ identity: WorkspaceIdentity = owner) -> AudioDraft {
      AudioDraft(id: UUID(), identity: identity, createdAt: "2026-11-06T00:00:00Z", timezone: "UTC", phase: "ready",
        source: store.chatRecordingSource)
    }
    func finishing(_ draft: AudioDraft) -> ChatVoiceHandoff {
      let handoff = ChatVoiceHandoff(context: store.chatVoiceContext!)
      check(handoff.didStart(draft.id, owner: draft.identity), "Actual recording binds to the handoff")
      check(!handoff.beginFinish(recordingID: UUID(), owner: draft.identity), "An older selected recording cannot replace the newly started original")
      check(handoff.beginFinish(recordingID: draft.id, owner: draft.identity), "Owned recording claims finish once")
      check(!handoff.beginFinish(recordingID: draft.id, owner: draft.identity), "Repeated release cannot claim a second finish")
      return handoff
    }
    let otherSources: [AudioDraftSource?] = [.notes, .discussion("other"), .chat("other"), nil]
    for source in otherSources {
      var take = ownedRecording()
      take.source = source
      check(await store.finishChatVoice(finishing(take), original: original, draft: take, duration: 8, transcribe: true) == .retained,
        "G-08 a recording from another destination cannot enter the message or speech queue")
    }
    var partial = ownedRecording()
    partial.interrupted = true
    check(await store.finishChatVoice(finishing(partial), original: original, draft: partial, duration: 9, transcribe: true) == .retained,
      "B-04 a truncated recording cannot be sent when Finish beats the input monitor")
    check(store.pendingMessages.isEmpty && store.chatMedia.isEmpty, "Unrelated and interrupted recordings stay out of the composer")
    let interruptedDraft = ownedRecording()
    let interrupted = ChatVoiceHandoff(context: context)
    _ = interrupted.didStart(interruptedDraft.id, owner: owner)
    check(interrupted.interrupt(explicitCancel: false) == .preserve, "System touch interruption preserves the active original")
    let cancelled = ChatVoiceHandoff(context: context)
    _ = cancelled.didStart(UUID(), owner: owner)
    check(cancelled.interrupt(explicitCancel: true) == .cancel, "Explicit Cancel has a distinct owned-recording disposition")

    // The real store stages and persists bytes; changing text while the media actor is blocked must prevent dispatch.
    let draft = ownedRecording(), handoff = finishing(draft)
    let ready = AsyncStream<Void>.makeStream(), release = DispatchSemaphore(value: 0)
    let blocker = Task.detached { await mediaFiles.holdVoiceStage(ready: ready.continuation, release: release) }
    var iterator = ready.stream.makeAsyncIterator(); _ = await iterator.next()
    let task = Task { await store.finishChatVoice(handoff, original: original, draft: draft, duration: 2, transcribe: true) }
    for _ in 0..<1000 { if store.preparingChatMedia { break }; await Task.yield() }
    check(store.preparingChatMedia, "The real original stage is suspended before the newer edit")
    store.messageDraft = "New text while the original is preparing"
    release.signal(); await blocker.value
    check(await task.value == .attached, "Changed text leaves audio attached for explicit Send")
    check(store.pendingMessages.isEmpty && store.messageDraft == "New text while the original is preparing",
      "Delayed voice cannot dispatch or clear a newer text draft")
    check(store.chatMedia.count == 1 && store.chatMedia[0].recordingID == draft.id && store.chatMedia[0].transcribeOnSend == true,
      "New original keeps its exact recording and transcription choice under unknown config")
    check(try await mediaFiles.bytes(store.chatMedia[0], owner: owner) == bytes, "Attached audio remains the unchanged original")

    let source = SourceReference(recordID: UUID().uuidString, version: 1, quote: "Synthetic exact source")
    for mutation in 0..<5 {
      store.messageDraft = "Original words"
      store.reference = source; store.chatMedia = []; store.analyzeChatImages = false
      if mutation == 4 {
        let baselineFile = directory.appendingPathComponent("before.txt")
        try Data("Synthetic original before recording".utf8).write(to: baselineFile)
        _ = await store.stageChatMedia(baselineFile, mime: "text/plain")
      }
      let next = ownedRecording(), token = finishing(next)
      switch mutation {
      case 0: store.reference = SourceReference(recordID: source.recordID, version: 2, quote: "Synthetic newer source")
      case 1: store.referenceSelectionRevision &+= 1
      case 2: store.replySelectionRevision &+= 1
      case 3: store.analyzeChatImages = true
      default:
        // The media list changes without relying on its count to identify content.
        store.chatMedia = []
        let textOriginal = directory.appendingPathComponent("synthetic.txt")
        try Data("A different synthetic original".utf8).write(to: textOriginal)
        _ = await store.stageChatMedia(textOriginal, mime: "text/plain")
      }
      check(await store.finishChatVoice(token, original: original, draft: next, duration: 1, transcribe: false) == .attached,
        "Changed source/reselection/reply/media/analysis requires explicit Send")
      check(store.pendingMessages.isEmpty && store.messageDraft == "Original words", "Changed context remains unsent and intact")
    }

    store.messageDraft = ""; store.reference = nil; store.chatMedia = []; store.analyzeChatImages = false
    let clean = ownedRecording(), cleanHandoff = finishing(clean)
    check(await store.finishChatVoice(cleanHandoff, original: original, draft: clean, duration: 3.5, transcribe: false) == .sent,
      "Unchanged owned voice uses the actual durable local message queue")
    check(store.pendingMessages.count == 1 && store.chatMedia.isEmpty, "Successful local handoff releases the composer without network")
    let queued = store.pendingMessages[0].attachments![0]
    check(queued.recordingID == clean.id && queued.durationSeconds == 3.5 && queued.transcribeOnSend == false,
      "Queued original retains per-recording metadata and explicit off choice")
    cleanHandoff.interrupt(explicitCancel: true)
    check(store.pendingMessages.count == 1, "Cleanup cannot withdraw an already submitted original")
    check(await store.finishChatVoice(cleanHandoff, original: original, draft: clean, duration: 3.5, transcribe: true) == .retained,
      "The same handoff cannot stage or dispatch twice")

    let staleDraft = ownedRecording(), stale = finishing(staleDraft)
    store.serverAddress = other.origin
    check(await store.finishChatVoice(stale, original: original, draft: staleDraft, duration: 1, transcribe: false) == .retained,
      "Changing service before the cached owner changes blocks stale handoff")
    check(store.chatMedia.isEmpty, "A stale service cannot receive another origin's recording")
    store.serverAddress = origin.absoluteString
    let hiddenDraft = ownedRecording(), hidden = finishing(hiddenDraft)
    store.setChatVoiceActive(false)
    check(await store.finishChatVoice(hidden, original: original, draft: hiddenDraft, duration: 1, transcribe: false) == .retained,
      "A mounted composer on the inactive pager page has no finishing authority")
    store.setChatVoiceActive(true)
    check(!store.acceptsChatVoice(hidden.context), "Returning to Chat cannot revive an earlier page activation")
    store.selectingMessages = true
    check(!store.canRecordChatVoice, "Message selection cannot retain hidden composer authority")
    store.selectingMessages = false
    let changedOwnerDraft = ownedRecording(), changedOwnerHandoff = finishing(changedOwnerDraft)
    let ownerReady = AsyncStream<Void>.makeStream(), ownerRelease = DispatchSemaphore(value: 0)
    let ownerBlocker = Task.detached { await mediaFiles.holdVoiceStage(ready: ownerReady.continuation, release: ownerRelease) }
    var ownerIterator = ownerReady.stream.makeAsyncIterator(); _ = await ownerIterator.next()
    let ownerWork = Task { await store.finishChatVoice(changedOwnerHandoff, original: original, draft: changedOwnerDraft, duration: 1, transcribe: true) }
    for _ in 0..<1000 { if store.preparingChatMedia { break }; await Task.yield() }
    check(store.preparingChatMedia, "The former owner's media stage is actually suspended")
    let otherUser = ServiceUser(id: UUID(), email: "other-synthetic@example.invalid")
    store.session = ServiceSession(user: otherUser, accessToken: "other-synthetic-only")
    store.state = CachedWorkspace(identity: try WorkspaceIdentity(baseURL: origin, userID: otherUser.id))
    store.messageDraft = "Other owner's unsent text"
    ownerRelease.signal(); await ownerBlocker.value
    check(await ownerWork.value == .retained, "Changing account while staging rejects the former owner's append")
    check(store.chatMedia.isEmpty && store.messageDraft == "Other owner's unsent text" && store.pendingMessages.isEmpty,
      "Stale handoff cannot append, dispatch or clear the new owner's context")
    check(try Data(contentsOf: original) == bytes, "Rejected handoff never removes the recoverable source file")
    print("\(checks) chat composer ownership and local handoff checks, 0 failures")
  }
}
