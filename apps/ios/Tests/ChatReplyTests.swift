import Foundation

extension WorkspaceDisk {
  func holdReplyActivation(ready: AsyncStream<Void>.Continuation, release: DispatchSemaphore) {
    ready.yield(); release.wait()
  }
}

@main @MainActor struct ChatReplyTests {
  static func main() async throws {
    let root = FileManager.default.temporaryDirectory.appendingPathComponent("chat-reply-" + UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: root) }
    let disk = WorkspaceDisk(cache: WorkspaceCache(root: root.appendingPathComponent("cache")))
    let store = WorkspaceStore(cache: disk, chatFiles: ChatMediaStore(root: root.appendingPathComponent("drafts")))
    let origin = URL(string: "https://synthetic.example.test")!
    let owner = try WorkspaceIdentity(baseURL: origin, userID: UUID())
    let other = try WorkspaceIdentity(baseURL: origin, userID: UUID())
    let otherOrigin = try WorkspaceIdentity(baseURL: URL(string: "https://other.example.test")!, userID: owner.userID)
    let id = "73b65158-3c89-46eb-8a04-56f3c9ee3ae8"
    let message = ServiceMessage(id: id, role: "user", text: "Original 中文 👨‍👩‍👧‍👦", createdAt: "invalid")
    var state = CachedWorkspace(identity: owner); state.messages = [message]
    store.state = state
    store.serverAddress = owner.origin
    store.session = ServiceSession(user: ServiceUser(id: owner.userID), accessToken: "synthetic-reply-owner")
    let body = "  Current unsent words\nnot the earlier closure draft  "
    store.messageDraft = body
    let reference = SourceReference(recordID: UUID().uuidString, version: 1, quote: "Synthetic existing reference")
    store.reference = reference
    var checks = 0, failures = 0
    func check(_ result: Bool, _ label: String) {
      checks += 1; if !result { failures += 1; print("FAIL " + label) } else { print("PASS " + label) }
    }
    store.config = ServiceConfig(auth: .init(mode: "server", providers: [:]),
      capabilities: .init(ai: true, voice: true, sync: true, messageReactions: true, conversationRunRetry: true))
    let staleReaction = store.quickReaction(for: message)
    store.state?.sentReplyStatuses = [id: SentReplyStatus(runID: "run1", status: "running")]
    store.replyAnchors["run1"] = id
    store.activeRuns = ["run1"]
    check(store.hasLiveReply(for: message) && store.conversationTimelineRows.map(\.id) == [id, "run:run1"],
      "An acknowledged question retains its empty active reply before the first token")
    check(store.stoppableReplyTrigger("run1")?.id == id && store.stoppableReplyTrigger("other") == nil,
      "The stop action is tied to its exact question")
    store.activeRuns = []
    store.state?.sentReplyStatuses = nil
    store.replyAnchors = [:]
    check(!store.hasLiveReply(for: message), "A finished run cannot animate a pending reply")
    store.config = nil
    check(store.prepareReply(messageID: id, owner: owner), "A saved message can be quoted even when its timestamp is unavailable")
    let quote = ChatReplyText.split(store.messageDraft)
    check(quote?.messageID == id && quote?.quote == message.text && quote?.author == "You" && quote?.body == body,
      "Reply preserves current typed Unicode body and exact saved authorship")
    check(store.reference?.contextKey == reference.contextKey && store.messages[0].text == message.text && store.pendingMessages.isEmpty && store.activeRuns.isEmpty,
      "Preparing Reply preserves attachments and originals without sending or requesting AI")
    let revision = store.replySelectionRevision
    let firstDraft = store.messageDraft
    check(store.prepareReply(messageID: id, owner: owner) && store.replySelectionRevision == revision + 1 && store.messageDraft == firstDraft,
      "A later deliberate Reply refocuses the same quote without nesting or replacing its body")
    store.messageDraft = body
    var updated = message; updated.text = "Current saved message"; updated.role = "assistant"
    store.state?.messages = [updated]
    check(store.prepareReply(messageID: id, owner: owner) && ChatReplyText.split(store.messageDraft)?.quote == "Current saved message"
      && ChatReplyText.split(store.messageDraft)?.author == "Tormie", "A delayed Reply resolves the current saved message rather than an old row value")
    let retained = store.messageDraft
    check(!store.prepareReply(messageID: id, owner: other) && store.messageDraft == retained,
      "An old account callback cannot change this account's draft")
    check(!store.prepareReply(messageID: id, owner: otherOrigin) && store.messageDraft == retained,
      "The same user UUID on a different origin does not own this draft")
    for address in ["https://other.example.test", "not a valid service origin"] {
      store.serverAddress = address
      store.messageDraft = "Current body after changing the service"
      let beforeRevision = store.replySelectionRevision
      check(!store.prepareReply(messageID: id, owner: owner)
        && store.messageDraft == "Current body after changing the service" && store.replySelectionRevision == beforeRevision,
        "Changing the current service to \(address) blocks an old cached-owner callback")
    }
    store.serverAddress = "https://SYNTHETIC.EXAMPLE.TEST/"
    store.messageDraft = "Canonical service body"
    check(store.prepareReply(messageID: id, owner: owner) && ChatReplyText.split(store.messageDraft)?.body == "Canonical service body",
      "Canonical host case and a trailing slash retain the same Reply owner")
    store.serverAddress = owner.origin
    store.session = ServiceSession(user: ServiceUser(id: other.userID), accessToken: "synthetic-switching-owner")
    store.messageDraft = "Current body during account transition"
    check(!store.prepareReply(messageID: id, owner: owner) && store.messageDraft == "Current body during account transition",
      "Session switching cannot reuse a still-visible previous owner's state")
    store.session = ServiceSession(user: ServiceUser(id: owner.userID), accessToken: "synthetic-reply-owner")
    store.messageDraft = retained
    store.selectingMessages = true
    check(!store.prepareReply(messageID: id, owner: owner) && store.messageDraft == retained,
      "Entering selection cancels stale Reply callbacks")
    store.selectingMessages = false
    check(!store.prepareReply(messageID: UUID().uuidString, owner: owner) && store.messageDraft == retained,
      "A removed or pending-only message cannot fabricate a saved reply target")
    for status in ["streaming", "pending", "partial"] {
      var unfinished = updated; unfinished.status = status; store.state?.messages = [unfinished]
      check(!store.prepareReply(messageID: id, owner: owner) && store.messageDraft == retained,
        "An unfinished \(status) message cannot enter an unsent quote")
    }
    var attached = message; attached.id = UUID().uuidString.lowercased(); attached.text = ""; attached.status = "complete"
    store.state?.messages = [attached]
    check(store.prepareReply(messageID: attached.id, owner: owner) && ChatReplyText.split(store.messageDraft)?.quote == "Attached original"
      && ChatReplyText.split(store.messageDraft)?.body == body, "An attachment-only saved reply replaces the old quote and preserves the user's body")
    check(store.messages[0].text.isEmpty, "A fallback quote never rewrites the original attachment message")
    try await disk.save(store.state!, revision: 1)
    let ready = AsyncStream<Void>.makeStream(), release = DispatchSemaphore(value: 0)
    let blocked = Task.detached { await disk.holdReplyActivation(ready: ready.continuation, release: release) }
    var iterator = ready.stream.makeAsyncIterator(); _ = await iterator.next()
    let session = store.session!
    let epoch = store.connectionOwnerEpoch
    store.processingPrivacy = ProcessingPrivacy(userId: owner.userID, aiProcessing: true, voiceTranscription: true,
      disclosure: .init(version: "synthetic", ai: .init(provider: "Synthetic", description: "Synthetic"),
        voice: .init(provider: "Synthetic", description: "Synthetic"), terms: "Synthetic",
        policyUrl: "https://synthetic.example.test/privacy"))
    check(store.aiProcessingAllowed && store.voiceProcessingAllowed, "The outgoing session has a verified processing decision")
    store.requestedProcessingPrivacy = true
    store.requestedConnectionSetup = true
    let activating = Task { try await store.activate(session) }
    while store.client != nil { await Task.yield() }
    let beforeActivation = store.messageDraft, activationRevision = store.replySelectionRevision
    check(!store.prepareReply(messageID: attached.id, owner: owner)
      && store.messageDraft == beforeActivation && store.replySelectionRevision == activationRevision,
      "An in-progress activation cannot reuse a still-visible cached Reply owner")
    check(store.connectionOwnerEpoch == nil && !store.aiProcessingAllowed && !store.voiceProcessingAllowed,
      "Retiring a session immediately removes its processing authority")
    release.signal(); await blocked.value; try await activating.value
    check(store.connectionOwnerEpoch != nil && store.connectionOwnerEpoch != epoch
      && !store.aiProcessingAllowed && !store.voiceProcessingAllowed,
      "A later activation of the same account awaits a fresh processing decision")
    check(!store.requestedProcessingPrivacy && !store.requestedConnectionSetup,
      "A later activation does not reopen prompts from the retired session")
    let staleResult = await staleReaction?("👍")
    check(staleResult == "Reopen this conversation.", "An old reaction menu cannot act after reactivation")
    print("\(checks) chat Reply checks, \(failures) failures")
    if failures > 0 { exit(1) }
  }
}
