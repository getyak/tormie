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
  func holdReplyCheckpoint(ready: AsyncStream<Void>.Continuation, release: DispatchSemaphore) {
    ready.yield(); release.wait()
  }
}

@main @MainActor struct ReplyHandoffTests {
  static func main() async throws {
    var checks = 0
    func check(_ value: Bool, _ label: String) { checks += 1; if !value { print("FAIL \(label)"); exit(1) } }
    let root = FileManager.default.temporaryDirectory.appendingPathComponent("synthetic-reply-" + UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: root) }
    let origin = URL(string: CommandLine.arguments[1])!
    let user = ServiceUser(id: UUID(uuidString: "12345678-1234-4234-8234-123456789012")!, email: "synthetic@example.test")
    let identity = try WorkspaceIdentity(baseURL: origin, userID: user.id)
    let run = "11111111-1111-4111-8111-111111111111"
    let answer = "22222222-2222-4222-8222-222222222222"
    func store(_ token: String, disk: WorkspaceDisk? = nil) -> WorkspaceStore {
      let value = WorkspaceStore(cache: disk ?? WorkspaceDisk(cache: WorkspaceCache(root: root.appendingPathComponent(token))))
      value.serverAddress = origin.absoluteString
      value.session = ServiceSession(user: user, accessToken: token)
      grantSyntheticProcessing(value)
      value.state = CachedWorkspace(identity: identity)
      value.state?.primaryConversationID = "33333333-3333-4333-8333-333333333333"
      value.config = ServiceConfig(auth: .init(mode: "server", providers: [:]), capabilities: .init(ai: true, voice: false, sync: true))
      return value
    }
    func rows(_ value: WorkspaceStore) -> [ChatTimelineRow] {
      ChatTimeline.rows(messages: value.messages, pending: value.pendingMessages, active: value.activeRuns,
        drafts: value.runDrafts, replyIDs: value.replyMessageIDs, order: value.replyOrder, anchors: value.replyAnchors)
    }
    let referenceOnly = store("synthetic-reference-only-reply")
    let cited = ServiceRecord(id: "55555555-5555-4555-8555-555555555555", text: "Synthetic quoted version 2.",
      kind: "text", capturedAt: "2026-11-04T00:59:00Z", version: 2)
    referenceOnly.referenceRecord(cited)
    referenceOnly.syncing = true
    await referenceOnly.sendMessage()
    check(referenceOnly.pendingMessages.first?.requestAI == true
      && referenceOnly.pendingMessages.first?.text == "" && referenceOnly.pendingMessages.first?.sources == [cited.reference],
      "Cloud reference-only sends request AI with exact source and no invented author text")
    referenceOnly.syncing = false
    await referenceOnly.flush()
    check(referenceOnly.pendingMessages.isEmpty && referenceOnly.activeRuns.contains(run),
      "The exact reference-only payload is accepted and immediately starts the reply watcher")
    for _ in 0..<160 {
      if referenceOnly.messages.contains(where: { $0.id == answer }) { break }
      try await Task.sleep(for: .milliseconds(25))
    }
    check(referenceOnly.messages.first(where: { $0.id == answer })?.sources == [cited.reference],
      "The completed answer remains attached to the cited version")
    let feedbackDisk = WorkspaceDisk(cache: WorkspaceCache(root: root.appendingPathComponent("record-feedback")))
    let feedback = store("synthetic-record-feedback", disk: feedbackDisk)
    feedback.config?.capabilities.recordActivity = true
    await feedback.requestFeedback(cited)
    check(feedback.recordFeedbackIndicator(cited.id) == .working, "A note switches to working only after feedback admission")
    let queuedFeedback = try await feedbackDisk.load(identity: identity)?.recordFeedbackQueue?[cited.id]
    check(queuedFeedback?.runID == run && queuedFeedback?.version == cited.version,
      "The exact feedback attempt survives the original save and can reconcile after relaunch")
    await feedback.flush()
    check(feedback.recordFeedbackIndicator(cited.id) == .ready && feedback.recordReplyIndex[cited.id]?.latestMessageID == answer,
      "Committed feedback turns into the note's own unread reply")
    let context = RecordReplyContext(record: cited, owner: identity, sessionID: feedback.writingSessionID)
    let recordReplies = try await feedback.loadRecordReplies(context)
    check(recordReplies.messages.first?.id == answer && feedback.messages.isEmpty,
      "The note reader opens the hidden feedback reply without inserting it into daily chat")
    let split = store("synthetic-split-reply")
    split.activeRuns = [run]; split.replyOrder = [run]; split.runDrafts[run] = "A synthetic partial"
    var finished = false, duplicate = false
    let sync = Task { await split.synchronize(); finished = true }
    while !finished {
      if rows(split).count != 1 { duplicate = true }
      try await Task.sleep(for: .milliseconds(10))
    }
    await sync.value
    check(!duplicate && rows(split).count == 1, "split sync pages never expose both the final reply and its partial")
    check(split.messages.first?.id == answer && split.replyMessageIDs[answer] == run,
      "split completion retains the run presentation identity")
    check(split.runDrafts.isEmpty && split.activeRuns.isEmpty && split.state?.syncCursor == "2",
      "terminal sync commits final content before retiring temporary reply state")
    for refreshing in [false, true] {
      let retained = store(refreshing ? "synthetic-retained-refresh" : "synthetic-retained-sync")
      retained.replyOrder = [run]; retained.runDrafts[run] = "A retained synthetic partial"
      var done = false, duplicateRetained = false
      let recovery = Task {
        if refreshing { await retained.refresh() } else { await retained.synchronize() }
        done = true
      }
      while !done {
        if rows(retained).count != 1 { duplicateRetained = true }
        try await Task.sleep(for: .milliseconds(10))
      }
      await recovery.value
      retained.pause()
      check(!duplicateRetained && retained.messages.first?.id == answer && rows(retained).count == 1,
        refreshing ? "Refresh reconciles a retained partial before admitting its final reply"
          : "split sync also reconciles interrupted runs whose watcher has stopped")
    }
    let failed = store("synthetic-failed-final-fetch")
    failed.messageDraft = "Synthetic final-fetch failure test"
    await failed.sendMessage()
    check(failed.activeRuns.contains(run), "actual send starts its owned reply watcher")
    for _ in 0..<160 {
      if failed.activeRuns.isEmpty { break }
      try await Task.sleep(for: .milliseconds(25))
    }
    check(failed.activeRuns.isEmpty && failed.error != nil, "failed final fetch stops the replying indicator and exposes recovery")
    check(failed.runDrafts[run]?.contains("Synthetic reply") == true && rows(failed).count == 2,
      "failed final fetch retains the readable partial beside the sent message")
    let switching = store("synthetic-account-switch")
    let oldSync = Task { await switching.synchronize() }
    struct SwitchProbe: Decodable { var started: Bool; var leaked: Int }
    func probe() async throws -> SwitchProbe {
      let data = try await URLSession.shared.data(from: origin.appendingPathComponent("qa/switch-started")).0
      return try JSONDecoder().decode(SwitchProbe.self, from: data)
    }
    for _ in 0..<100 {
      if try await probe().started { break }
      try await Task.sleep(for: .milliseconds(5))
    }
    check(try await probe().started, "account-switch race waits for the old final-message request")
    let next = ServiceUser(id: UUID(), email: "synthetic-next@example.test")
    try await switching.activate(ServiceSession(user: next, accessToken: "synthetic-next-account"))
    let nextRun = "44444444-4444-4444-8444-444444444444"
    switching.activeRuns = [nextRun]
    switching.runDrafts[nextRun] = "Next account synthetic partial"
    await oldSync.value
    check(try await probe().leaked == 0 && switching.messages.isEmpty && switching.activeRuns == [nextRun],
      "stale final fetch cannot inspect the next account's run IDs or publish its old reply")
    let heldDisk = WorkspaceDisk(cache: WorkspaceCache(root: root.appendingPathComponent("slow-ack-disk")))
    let held = WorkspaceStore(cache: heldDisk)
    held.serverAddress = origin.absoluteString
    held.session = ServiceSession(user: user, accessToken: "synthetic-slow-ack-disk")
    grantSyntheticProcessing(held)
    held.state = CachedWorkspace(identity: identity)
    held.config = failed.config
    held.messageDraft = "Synthetic delayed acknowledgment checkpoint"
    held.syncing = true
    await held.sendMessage()
    var queued = held.pendingMessages[0]
    queued.wireBody = try held.client!.messageBody(text: queued.text, sources: [], requestAI: true, id: queued.id)
    held.state?.pendingMessages[0] = queued
    held.syncing = false
    // The durable pre-send checkpoint must succeed before we hold the separate
    // acknowledgement checkpoint. Gate the actual HTTP reply at the fixture.
    let flushing = Task { await held.flush() }
    struct AcknowledgementProbe: Decodable { var started: Bool }
    var acknowledgementStarted = false
    for _ in 0..<200 {
      let bytes = try await URLSession.shared.data(from: origin.appendingPathComponent("qa/ack-started")).0
      acknowledgementStarted = try JSONDecoder().decode(AcknowledgementProbe.self, from: bytes).started
      if acknowledgementStarted { break }
      try await Task.sleep(for: .milliseconds(5))
    }
    check(acknowledgementStarted, "slow acknowledgement race begins only after the durable pre-send checkpoint")
    let ready = AsyncStream<Void>.makeStream(), release = DispatchSemaphore(value: 0)
    let blocker = Task.detached { await heldDisk.holdReplyCheckpoint(ready: ready.continuation, release: release) }
    var iterator = ready.stream.makeAsyncIterator(); _ = await iterator.next()
    _ = try await URLSession.shared.data(from: origin.appendingPathComponent("qa/release-ack"))
    for _ in 0..<200 {
      if held.pendingMessages.isEmpty { break }
      try await Task.sleep(for: .milliseconds(5))
    }
    let registeredBeforeDisk = held.activeRuns.contains(run) && held.replyAnchors[run] == queued.id.uuidString.lowercased()
    release.signal(); await blocker.value; await flushing.value
    check(registeredBeforeDisk, "the acknowledged run is registered before a slow disk checkpoint yields to concurrent sync")
    await held.logout(revoke: false)
    let modelFailed = store("synthetic-model-failed")
    modelFailed.messageDraft = "Synthetic message retained after model failure"
    await modelFailed.sendMessage()
    for _ in 0..<160 {
      if modelFailed.activeRuns.isEmpty { break }
      try await Task.sleep(for: .milliseconds(25))
    }
    check(modelFailed.replyErrors[run] != nil && modelFailed.runDrafts[run] == "" && rows(modelFailed).count == 2,
      "a model failure before any partial remains visible beside its saved message")
    modelFailed.messageDraft = "A newer draft"
    modelFailed.editFailedReply(run)
    check(modelFailed.messageDraft == "A newer draft\n\nSynthetic message retained after model failure"
      && modelFailed.messages.count == 1, "editing a failed turn preserves newer words and never automatically sends again")
    print("\(checks) reply handoff checks, 0 failures")
  }
}
