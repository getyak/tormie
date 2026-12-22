import Foundation
import Observation

private final class ReplyIndexInvalidation: @unchecked Sendable {
  private let lock = NSLock()
  private var changed = false
  func mark() { lock.lock(); changed = true; lock.unlock() }
  var value: Bool { lock.lock(); defer { lock.unlock() }; return changed }
}

@main @MainActor struct RecordReplyTests {
  static func main() async throws {
    var checks = 0
    func check(_ value: Bool, _ label: String) { checks += 1; if !value { print("FAIL \(label)"); exit(1) } }
    let root = FileManager.default.temporaryDirectory.appendingPathComponent("synthetic-record-reply-" + UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: root) }
    if let argument = CommandLine.arguments.dropFirst().first, let base = URL(string: argument), base.host == "127.0.0.1" {
      let auth = try await ServiceClient(baseURL: base).signIn(email: "insight-\(UUID())@synthetic.invalid",
        password: "synthetic-only-pass", register: true)
      let user = auth.user!, owner = try WorkspaceIdentity(baseURL: base, userID: user.id)
      let client = try ServiceClient(baseURL: base, token: auth.accessToken, expectedUserID: user.id)
      let store = WorkspaceStore(cache: WorkspaceDisk(cache: WorkspaceCache(root: root)))
      store.serverAddress = base.absoluteString
      guard let token = auth.accessToken else { throw WorkspaceError.notAuthenticated }
      store.session = ServiceSession(user: user, accessToken: token)
      store.state = CachedWorkspace(identity: owner)
      store.config = try await client.config()
      struct FixtureNote: Decodable, Sendable { var recordId: String }
      let _: FixtureNote = try await client.request("__fixture_discussion", method: "POST", body: Data("{}".utf8))
      store.processingPrivacy = try await client.processingPrivacy()
      let saved = try await client.create(QueuedCapture(text: "Synthetic paper lighthouse.", createdAt: "2026-12-20T10:00:00Z")).record
      store.state?.records = [saved]
      let context = RecordReplyContext(record: saved, owner: owner, sessionID: store.writingSessionID)
      let card = store.cardSession(context)!
      func waitForCard() async throws {
        while card.busy { try await Task.sleep(for: .milliseconds(50)) }
        check(card.problem == nil && !card.unconfirmed, "Discussion action completed: \(card.problem ?? "delivery")")
      }
      store.messageDraft = "Main draft"
      card.draft = "Unsent question"
      card.perform(.insight("Insight"), store: store)
      card.perform(.insight("Insight"), store: store)
      check(store.recordFeedbackIndicator(saved.id) == .working, "In-flight work is visible in Notes")
      try await waitForCard()
      check(card.messages.filter { $0.role == "user" }.count == 1, "A double swipe creates one request")
      check(card.draft == "Unsent question" && store.messageDraft == "Main draft", "Insight does not send either draft")
      check(store.recordFeedbackIndicator(saved.id) == .ready && store.recordReplyIndex[saved.id] != nil, "Reply ready in Notes")
      let first = card.binding?.conversation?.id
      card.visible = true
      card.perform(.open, store: store)
      try await waitForCard()
      check(card.messages.filter { $0.role == "user" }.count == 1, "Reopening only reads")
      card.perform(.send, store: store)
      try await waitForCard()
      check(card.binding?.conversation?.id == first && card.draft.isEmpty && store.messageDraft == "Main draft", "Question stays in card Chat")
      card.perform(.insight("Insight"), store: store)
      try await waitForCard()
      check(card.binding?.conversation?.id == first && card.messages.filter { $0.role == "user" }.count == 3, "Follow-up uses the same thread")
      // Restart with no service. The local turn must keep its original context
      // and delivery identity while the next draft remains private.
      struct Link: Decodable, Sendable { let offline: Bool }
      let _: Link = try await client.request("__fixture_discussion_link/offline")
      let question = "Synthetic offline question " + UUID().uuidString
      card.draft = question
      card.perform(.send, store: store)
      while card.busy { try await Task.sleep(for: .milliseconds(30)) }
      check(card.queuedText == question && card.draft.isEmpty, "Offline send is in the card outbox")
      card.draft = "Next unsent question"
      try await Task.sleep(for: .milliseconds(450))
      let disk = WorkspaceCache(root: root)
      let local = try disk.load(identity: owner)!
      let savedTurn = local.cardDiscussions?[card.key]?.pending
      check(savedTurn?.text == question && local.pendingMessages.isEmpty, "The card never enters Main delivery")
      let cold = WorkspaceStore(cache: WorkspaceDisk(cache: disk))
      cold.serverAddress = base.absoluteString
      cold.session = ServiceSession(user: user, accessToken: token)
      cold.state = local
      cold.config = store.config
      let reopened = cold.cardSession(.init(record: saved, owner: owner, sessionID: cold.writingSessionID))!
      reopened.visible = true
      check(reopened.messages.map(\.id) == card.messages.map(\.id) && reopened.binding?.conversation?.id == first,
        "History and binding are available synchronously after restart")
      check(reopened.draft == "Next unsent question" && reopened.queuedText == question, "Draft and pending turn both survive")
      var newer = saved
      newer.version += 1
      let other = cold.cardSession(.init(record: newer, owner: owner, sessionID: cold.writingSessionID))!
      check(other.messages.isEmpty && other.draft.isEmpty && other.queuedText == nil, "Another version has an independent session")
      let _: Link = try await client.request("__fixture_discussion_link/online")
      await cold.flush()
      while reopened.busy { try await Task.sleep(for: .milliseconds(30)) }
      check(!reopened.unconfirmed && reopened.messages.filter { $0.text == question }.map(\.id) == [savedTurn!.id.uuidString.lowercased()],
        "Reconnect delivers exactly once with the original ID")
      check(reopened.draft == "Next unsent question" && cold.messageDraft.isEmpty, "A receipt never consumes a later draft")
      let complete = try disk.load(identity: owner)!
      check(complete.cardDiscussions?[card.key]?.pending == nil, "Receipt committed locally")
      // Simulate a crash after the POST but before the receipt commit.
      let replay = WorkspaceStore(cache: WorkspaceDisk(cache: disk))
      replay.serverAddress = base.absoluteString
      replay.session = ServiceSession(user: user, accessToken: token)
      replay.state = local
      replay.config = cold.config
      let restored = replay.cardSession(.init(record: saved, owner: owner, sessionID: replay.writingSessionID))!
      restored.visible = true
      await replay.flush()
      while restored.busy { try await Task.sleep(for: .milliseconds(30)) }
      check(!restored.unconfirmed && restored.messages.filter { $0.text == question }.count == 1,
        "A lost receipt is reconciled before replay")
      check(restored.draft == reopened.draft, "Replay preserves later edits")
      let peerText = "Synthetic message from another device"
      reopened.draft = peerText
      reopened.perform(.send, store: cold)
      while reopened.busy { try await Task.sleep(for: .milliseconds(30)) }
      await replay.synchronize()
      check(restored.messages.filter { $0.text == peerText }.count == 1 && !replay.messages.contains { $0.text == peerText },
        "An account sync appends a peer message only to its card timeline")
      check(restored.draft == "Next unsent question", "Incoming sync never replaces the local draft")
      let synced = try disk.load(identity: owner)!
      check(synced.cardDiscussions?[card.key]?.messages.last?.id == reopened.messages.last?.id,
        "The new reply is durable before the sync cursor advances")
      print("\(checks) native card session checks, 0 failures")
      return
    }
    let origin = URL(string: "https://synthetic.example.invalid")!
    let user = ServiceUser(id: UUID(), email: "synthetic@example.invalid")
    let owner = try WorkspaceIdentity(baseURL: origin, userID: user.id)
    let store = WorkspaceStore(cache: WorkspaceDisk(cache: WorkspaceCache(root: root)))
    store.serverAddress = origin.absoluteString
    store.session = ServiceSession(user: user, accessToken: "synthetic-only")
    store.state = CachedWorkspace(identity: owner)
    if CommandLine.arguments.dropFirst().first == "--measure-index" {
      measureReplyIndex(store, owner: owner)
      return
    }
    let record = ServiceRecord(id: UUID().uuidString.lowercased(), text: "Synthetic original", kind: "text", capturedAt: "2026-11-11T00:00:00Z", version: 2)
    store.state?.records = [record]
    store.state?.primaryConversationID = "primary"
    let message = ServiceMessage(id: UUID().uuidString.lowercased(), conversationID: "primary", role: "assistant", text: "Saved synthetic reply",
      sources: [SourceReference(recordID: record.id, version: 1, quote: "Synthetic earlier original")], createdAt: "2026-11-11T00:01:00Z", status: "complete")
    let context = RecordReplyContext(record: record, owner: owner, sessionID: store.writingSessionID)
    let historical = URL(string: "#tormie-source/" + record.id + "/1/original_text")!
    let resolved = SourceReference.resolveCitation(historical, in: message.inlineCitationSources)
    check(resolved != nil, "An admitted source becomes a working inline citation")
    let positive = resolved!
    check(positive.version == 1 && positive.quote == "Synthetic earlier original", "Inline citations resolve only to the admitted version and layer")
    var scoped = message
    scoped.citationSources = []
    check(SourceReference.resolveCitation(historical, in: scoped.inlineCitationSources) == nil,
      "A positive empty citation allowlist does not fall back to other message sources")
    let old = RecordVersion(version: 1, text: "Synthetic complete original, longer than the quote", createdAt: nil)
    check(old.text(for: positive) == old.text && RecordVersion(version: 2, text: record.text, createdAt: nil).text(for: positive) == positive.quote,
      "Exact reader uses the full cited version and never substitutes the latest body")
    store.messageDraft = "A newer unsent draft"
    store.reference = SourceReference(recordID: "another-record", version: 3, quote: "Existing draft reference")
    check(await store.continueRecordReply(message, context: context), "An owned saved reply can reopen its existing conversation")
    check(store.conversationTargetMessageID == message.id && store.messages.count == 1,
      "The actual reply is available as the conversation scroll target without a fabricated human message")
    check(store.messageDraft == "A newer unsent draft" && store.reference?.recordID == "another-record" && store.pendingMessages.isEmpty,
      "Continue preserves the current draft and reference and never queues a send")
    var foreign = message; foreign.conversationID = "other-agent"
    check(!(await store.continueRecordReply(foreign, context: context)), "Another conversation cannot replace the live primary conversation")
    var unrelated = message; unrelated.sources = []
    check(!(await store.continueRecordReply(unrelated, context: context)), "An unrelated reply cannot claim a record association")
    store.state?.recordReplySummaries = [record.id: RecordReplySummary(recordID: record.id, count: 2, latestMessageID: message.id)]
    await store.markRecordReplyRead(messageID: "older", context: context)
    check(store.state?.recordReplyReadIDs?[record.id] == nil, "Displaying an older reply does not clear the newest unread dot")
    await store.markRecordReplyRead(messageID: message.id, context: context)
    let cached = try WorkspaceCache(root: root).load(identity: owner)
    check(cached?.recordReplyReadIDs?[record.id] == message.id, "Read state is durably stored in the account cache")
    store.receiveRecordReplySummaries([RecordReplySummary(recordID: record.id, count: 1, latestMessageID: "older")], recordIDs: [record.id])
    check(store.recordReplyIndex[record.id]?.count == 2 && store.recordReplyIndex[record.id]?.latestMessageID == message.id,
      "A late historical page cannot regress an already known completed reply summary")
    check(store.cachedRecordReplies(context).map(\.id) == [message.id],
      "A newer-service summary never hides verified cached reply text when offline")
    var newest = message; newest.id = UUID().uuidString.lowercased(); newest.createdAt = "2026-11-11T00:02:00Z"
    store.state?.messages.append(newest)
    store.state?.recordReplySummaries?[record.id]?.latestCreatedAt = message.createdAt
    check(store.recordReplyIndex[record.id]?.count == 3 && store.recordReplyIndex[record.id]?.latestMessageID == newest.id,
      "A newly completed local message updates the icon before a delayed summary request finishes")
    store.state?.messages.removeAll { $0.id == newest.id }
    store.state?.recordReplyMessages = [record.id: [newest], "another-cache-entry": [newest]]
    check(store.recordReplyIndex[record.id]?.count == 3 && store.recordReplyIndex[record.id]?.latestMessageID == newest.id,
      "Newly fetched reply pages update unread identity before sync, without counting duplicated cache entries")
    await store.markRecordReplyRead(messageID: newest.id, context: context)
    check(store.state?.recordReplyReadIDs?[record.id] == newest.id,
      "A newly displayed reply is read even before its summary arrives")
    let unrelatedChange = ReplyIndexInvalidation()
    withObservationTracking { _ = store.recordReplyIndex } onChange: { unrelatedChange.mark() }
    store.state?.messages.append(ServiceMessage(id: UUID().uuidString, conversationID: "primary",
      role: "user", text: "Synthetic chat without a source association", createdAt: "2026-11-11T00:03:00Z"))
    check(!unrelatedChange.value,
      "Adding a plain chat message does not invalidate the Notes reply index")
    let replyChange = ReplyIndexInvalidation()
    withObservationTracking { _ = store.recordReplyIndex } onChange: { replyChange.mark() }
    var later = message; later.id = UUID().uuidString.lowercased(); later.createdAt = "2026-11-11T00:04:00Z"
    store.state?.messages.append(later)
    check(replyChange.value && store.recordReplyIndex[record.id]?.latestMessageID == later.id,
      "A new cited reply publishes the changed index and its latest unread identity")
    let pageIDs = (0..<50).map { _ in UUID().uuidString.lowercased() }
    let pageSummaries = pageIDs.map { RecordReplySummary(recordID: $0, count: 2, latestMessageID: "summary-" + $0) }
    let unrequested = RecordReplySummary(recordID: "unrequested", count: 2, latestMessageID: "not-on-page")
    store.receiveRecordReplySummaries(pageSummaries + [unrequested], recordIDs: pageIDs)
    check(pageSummaries.allSatisfy { store.recordReplyIndex[$0.recordID] == $0 }
      && store.recordReplyIndex[unrequested.recordID] == nil
      && store.recordReplyIndex[record.id]?.latestMessageID == later.id,
      "A summary page publishes every requested result and preserves the unrelated cached index")
    let timeline = RecordReplyTimeline.merging([message], with: [newest, message])
    check(timeline.map(\.id) == [newest.id, message.id], "A fresh reply precedes older cached pages and overlapping page identities stay unique")
    let otherOwner = try WorkspaceIdentity(baseURL: origin, userID: UUID())
    let wrongContext = RecordReplyContext(record: record, owner: otherOwner, sessionID: store.writingSessionID)
    check(!(await store.continueRecordReply(message, context: wrongContext)), "A callback from another account has no authority")
    await store.logout(revoke: false)
    store.session = ServiceSession(user: user, accessToken: "synthetic-new-session")
    store.state = CachedWorkspace(identity: owner); store.state?.primaryConversationID = "primary"
    check(!(await store.continueRecordReply(message, context: context)), "A same-account relogin does not revive old sheet callbacks")
    check(try WorkspaceCache(root: root).load(identity: otherOwner) == nil, "A separate owner cannot load these read receipts")
    if CommandLine.arguments.count > 1 {
      let fixture = URL(string: CommandLine.arguments[1])!
      let unauthenticated = try ServiceClient(baseURL: fixture)
      let signedIn = try await unauthenticated.signIn(email: "synthetic-reply-ui@example.invalid", password: "synthetic-reply-preview")
      guard let fixtureUser = signedIn.user, let token = signedIn.accessToken else { throw WorkspaceError.invalidResponse }
      check(fixtureUser.email == "synthetic-reply-ui@example.invalid", "Delayed-response acceptance verifies its separate synthetic identity")
      let fixtureOwner = try WorkspaceIdentity(baseURL: fixture, userID: fixtureUser.id)
      let client = try ServiceClient(baseURL: fixture, token: token, expectedUserID: fixtureUser.id)
      let page = try await client.records()
      let chat = try await client.messages()
      let original = page.records.first!
      let live = WorkspaceStore(cache: WorkspaceDisk(cache: WorkspaceCache(root: root.appendingPathComponent("delayed"))))
      live.serverAddress = fixture.absoluteString; live.session = ServiceSession(user: fixtureUser, accessToken: token)
      live.state = CachedWorkspace(identity: fixtureOwner); live.state?.primaryConversationID = chat.conversationID
      live.receiveRecordReplySummaries(page.replySummaries, recordIDs: page.records.map(\.id))
      let delayedContext = RecordReplyContext(record: original, owner: fixtureOwner, sessionID: live.writingSessionID)
      _ = try await URLSession.shared.data(from: fixture.appendingPathComponent("qa/gate"))
      let delayed = Task { try await live.loadRecordReplies(delayedContext) }
      struct Probe: Decodable { var reply_started: Bool; var writes: Int; var ai_runs: Int }
      var started = false
      for _ in 0..<100 {
        let bytes = try await URLSession.shared.data(from: fixture.appendingPathComponent("qa/status")).0
        if try JSONDecoder().decode(Probe.self, from: bytes).reply_started { started = true; break }
        try await Task.sleep(for: .milliseconds(20))
      }
      check(started, "The owner switch occurs while the actual reply read is held by the service")
      await live.logout(revoke: false)
      live.state = CachedWorkspace(identity: otherOwner)
      _ = try await URLSession.shared.data(from: fixture.appendingPathComponent("qa/release"))
      var cancelled = false
      do { _ = try await delayed.value } catch is CancellationError { cancelled = true }
      check(cancelled && live.state?.recordReplyMessages == nil && live.messages.isEmpty,
        "An old in-flight response cannot publish or cache a reply in another owner's workspace")
      let bytes = try await URLSession.shared.data(from: fixture.appendingPathComponent("qa/status")).0
      let probe = try JSONDecoder().decode(Probe.self, from: bytes)
      check(probe.writes == 0 && probe.ai_runs == 0, "Reading and continuing issue no message write or AI request")
    }
    print("\(checks) record reply checks, 0 failures")
  }

  private static func measureReplyIndex(_ store: WorkspaceStore, owner: WorkspaceIdentity) {
    let count = 4_000
    let messages = (0..<count).map { index in
      ServiceMessage(id: "message-\(index)", conversationID: "primary", role: "assistant",
        text: "Synthetic indexed reply", sources: [
          SourceReference(recordID: "record-\(index)", version: 1, quote: "Synthetic original")
        ], createdAt: "2026-11-11T00:00:00Z", status: "complete")
    }
    var workspace = CachedWorkspace(identity: owner, primaryConversationID: "primary")
    workspace.messages = messages
    store.state = workspace
    let samples = (0..<80).map { _ in
      let began = ContinuousClock.now
      precondition(store.recordReplyIndex.count == count)
      let elapsed = began.duration(to: .now).components
      return Double(elapsed.seconds) * 1_000 + Double(elapsed.attoseconds) / 1e15
    }.sorted()
    print(String(format: "Notes reply index, %d cited replies: read p50 %.4f ms, p95 %.4f ms (80 samples)",
      count, samples[39], samples[75]))
    let pageIDs = (0..<50).map { "record-\($0)" }
    let ingestion = (0..<30).map { iteration in
      let summaries = pageIDs.map { RecordReplySummary(recordID: $0, count: 2, latestMessageID: "page-\(iteration)-\($0)") }
      let began = ContinuousClock.now
      store.receiveRecordReplySummaries(summaries, recordIDs: pageIDs)
      precondition(store.recordReplyIndex[pageIDs[0]] == summaries[0])
      let elapsed = began.duration(to: .now).components
      return Double(elapsed.seconds) * 1_000 + Double(elapsed.attoseconds) / 1e15
    }.sorted()
    print(String(format: "Notes reply index, %d cited replies: 50-summary ingestion p50 %.4f ms, p95 %.4f ms (30 samples)",
      count, ingestion[14], ingestion[28]))
  }
}
