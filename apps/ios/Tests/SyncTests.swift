import Foundation
import Observation

private final class FeedInvalidation: @unchecked Sendable {
  private let lock = NSLock()
  private var changed = false
  func mark() { lock.lock(); changed = true; lock.unlock() }
  var value: Bool { lock.lock(); defer { lock.unlock() }; return changed }
}

@main @MainActor struct SyncTests {
  static func main() async throws {
    var checks = 0
    var failures = 0
    func check(_ value: Bool, _ name: String) {
      checks += 1
      if value {
        print("PASS \(name)")
      } else {
        failures += 1
        print("FAIL \(name)")
      }
    }
    do {
      let date = "2026-12-26T19:00:00Z"
      let history = (0..<100).map { QueuedCapture(text: "Synthetic history " + String($0), createdAt: date) }
      let today = QueuedCapture(text: "Synthetic first note today", createdAt: date)
      let second = QueuedCapture(text: "Synthetic second note today", createdAt: date)
      func replay(_ arrivals: [QueuedCapture], committing: Set<UUID> = []) -> (DeliveryPass, [QueuedCapture]) {
        let pass = DeliveryPass(captures: history)
        var queue = history + arrivals
        for _ in 0..<4 {
          let first = queue.removeFirst()
          pass.savedCapture(first.id, lane: .text, in: queue, committing: committing)
        }
        return (pass, queue)
      }
      let interruptedPass = DeliveryPass(captures: [today])
      interruptedPass.activeCaptures[today.id] = .reconnect
      check(interruptedPass.retryingDisconnectedCapture && interruptedPass.captureHead(.text, in: [today], foreground: true) == nil,
        "L-10 a lost receipt stays visible to polling but cannot start another upload")
      interruptedPass.activeCaptures[second.id] = .ordinary
      interruptedPass.activeCaptures[today.id] = nil
      check(!interruptedPass.retryingDisconnectedCapture && interruptedPass.captureHead(.text, in: [today], foreground: true)?.id == today.id,
        "L-10 normal work does not retain an earlier transfer's reconnect cadence")
      let handoff = DeliveryPass(captures: [today])
      handoff.activeCaptures[today.id] = .reconnect
      handoff.handingOffFeedback(for: today.id)
      let work = handoff.start([.feedback], drain: { _, _ in }, onIdle: {})
      handoff.activeCaptures[today.id] = nil
      check(handoff.retryingDisconnectedCapture && !handoff.canRetry(.feedback),
        "L-10 the feedback handoff keeps recovery visible without duplicating the request")
      await DeliveryPass.wait(for: work)
      check(!handoff.retryingDisconnectedCapture && handoff.isIdle,
        "L-10 feedback completion releases the retry cadence")
      let (recovery, pending) = replay([today, second])
      check(recovery.captureHead(.text, in: pending, foreground: true)?.id == today.id,
        "L-07 a fresh original gets a turn during a hundred-note replay")
      check(recovery.captureHead(.text, in: pending, foreground: false)?.id == history[4].id,
        "L-07 a foreground reservation cannot broaden a background window")
      var order = pending.filter { $0.id != today.id }
      recovery.savedCapture(today.id, lane: .text, in: order, committing: [])
      for i in 4..<8 {
        check(recovery.captureHead(.text, in: order, foreground: true)?.id == history[i].id,
          "L-07 earlier originals still make progress in their original order")
        let saved = order.removeFirst()
        recovery.savedCapture(saved.id, lane: .text, in: order, committing: [])
      }
      check(recovery.captureHead(.text, in: order, foreground: true)?.id == second.id,
        "L-07 subsequent fresh arrivals share the same bounded turn")
      var waiting = today
      waiting.notBefore = Date().addingTimeInterval(120)
      var held = today
      held.syncBlocked = true
      var retry = today
      retry.frozenBody = Data([1])
      for row in [waiting, held, retry, today] {
        let (pass, items) = replay([row], committing: row == today ? [row.id] : [])
        check(pass.captureHead(.text, in: items, foreground: true)?.id == history[4].id,
          "L-07 new arrivals cannot skip Undo, blocked status, replay or a local write")
      }
      var limited = today
      limited.retryAfter = Date().addingTimeInterval(60)
      let delayed = history + [limited]
      let cooling = CaptureCooldowns(delayed)
      check(cooling.active(.text)?.id == limited.id && cooling.active(.media) == nil &&
        cooling.active(.text, at: Date().addingTimeInterval(90)) == nil,
        "L-07 a fresh note's service cooldown survives a new pass without reordering the journal")
    }
    do {
      var cadence = ForegroundSyncCadence()
      func delay(busy: Bool = false, failed: Bool = false) -> Int {
        cadence.delay(offline: false, failed: failed, busy: busy)
      }
      check(delay() == 2, "L-06 the first foreground pull stays responsive")
      for _ in 0..<6 { cadence.observe(progressed: false, failed: false) }
      check(delay() == 4, "L-06 six empty cycles reduce idle polling")
      for _ in 0..<90 { cadence.observe(progressed: false, failed: false) }
      check(delay() == 6 && delay(busy: true) == 2,
        "L-06 quiet reads remain bounded and active work retains the fast interval")
      cadence.observe(progressed: true, failed: false)
      check(delay() == 2, "L-06 a new cursor resets the idle interval")
      for expected in [8, 16, 32, 60, 60] {
        cadence.observe(progressed: false, failed: true)
        check(delay(busy: true, failed: true) == expected, "L-10 repeated failures back off at a bounded rate")
        check(cadence.delay(offline: false, failed: true, busy: true, disconnectedOutbox: true) == min(expected, 16),
          "L-10 waiting originals probe an interrupted connection without a path change")
      }
      check(cadence.delay(offline: true, failed: true, busy: true, disconnectedOutbox: true) == 60 &&
        cadence.delay(offline: false, failed: true, busy: false, disconnectedOutbox: true) == 60,
        "L-10 a disconnected outbox never speeds up the offline watchdog or an idle workspace")
      check(cadence.delay(offline: true, failed: false, busy: true) == 60, "L-05 the offline watchdog stays quiet")
      cadence.observe(progressed: true, failed: false)
      check(delay() == 2 && delay(failed: true) == 8, "L-10 a successful pull clears accumulated failures")
    }
    let root = FileManager.default.temporaryDirectory.appendingPathComponent(
      "tormie-sync-tests-" + UUID().uuidString)
    try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
    defer { try? FileManager.default.removeItem(at: root) }
    let origin = URL(string: CommandLine.arguments[1])!
    let user = ServiceUser(id: UUID(), email: "synthetic-sync@example.test", providers: ["email"])
    let identity = try WorkspaceIdentity(baseURL: origin, userID: user.id)
    let wobbleDisk = WorkspaceDisk(cache: WorkspaceCache(root: root.appendingPathComponent("read-wobble")))
    let wobble = WorkspaceStore(cache: wobbleDisk)
    let wobbleUser = ServiceUser(id: UUID(uuidString: "12345678-1234-4234-8234-123456789012")!,
      email: "synthetic@example.test", providers: ["email"])
    let wobbleIdentity = try WorkspaceIdentity(baseURL: origin, userID: wobbleUser.id)
    wobble.serverAddress = origin.absoluteString
    wobble.session = ServiceSession(user: wobbleUser, accessToken: "synthetic-read-wobble", expiresAt: nil)
    wobble.state = CachedWorkspace(identity: wobbleIdentity)
    wobble.error = "Synthetic action feedback."
    await wobble.refreshNotes()
    check(wobble.records.count == 2 && wobble.state?.syncCursor == "1" && wobble.workspaceRefreshIssue != nil
      && wobble.hasLoadedRecordPage && !wobble.hasLoadedConversationPage,
      "A 503 for conversation history leaves the note page usable and the change feed running")
    check(wobble.error == "Synthetic action feedback.", "Background read failure leaves explicit action feedback alone")
    await wobble.refresh()
    check(wobble.messages.count == 1 && wobble.syncIssue == nil && wobble.records.count == 2
      && wobble.hasLoadedRecordPage && wobble.hasLoadedConversationPage,
      "A successful retry clears its own status and keeps both original notes")
    wobble.pause()
    let readProbe = try ServiceClient(baseURL: origin, token: "synthetic-read-wobble")
    func reads() async throws -> [String: Int] { try await readProbe.request("read-counts") }
    var expectedReads = try await reads()
    wobble.nextRecordCursor = "already-paged"
    let pullInvalidation = FeedInvalidation()
    withObservationTracking {
      _ = wobble.recordFeed
      _ = wobble.session
      _ = wobble.refreshing
      _ = wobble.messages
    } onChange: { pullInvalidation.mark() }
    await wobble.refreshNotes()
    expectedReads["/api/v1/records", default: 0] += 1
    check(try await reads() == expectedReads, "A warm pull requests only the latest records page")
    check(!pullInvalidation.value && wobble.nextRecordCursor == "already-paged",
      "An unchanged pull preserves pagination and does not invalidate the feed, account or conversation")
    wobble.query = "pull-stale"
    let pendingPull = Task { await wobble.refreshNotes() }
    let deadline = ContinuousClock.now.advanced(by: .seconds(5))
    while try await reads() == expectedReads {
      guard ContinuousClock.now < deadline else { throw URLError(.timedOut) }
      await Task.yield()
    }
    wobble.query = "pull-new"
    await wobble.refreshNotes()
    await pendingPull.value
    check(wobble.records.count == 2, "Overlapping pulls do not stack and a stale query cannot publish")
    await wobble.refreshNotes()
    check(wobble.records.contains { $0.text == "pull-new" } && wobble.totalRecords == 3,
      "A warm pull merges new notes without a full refresh")
    wobble.query = "pull-reply"
    await wobble.refreshNotes()
    let savedPull = try await wobbleDisk.load(identity: wobbleIdentity)
    check(savedPull?.records.count == 3 && savedPull?.recordReplySummaries?.values.contains { $0.count == 2 } == true,
      "A reply-only update survives a reload even when the record itself did not change")
    wobble.query = "pull-failure"
    await wobble.refreshNotes()
    check(wobble.workspaceRefreshIssue != nil && wobble.records.count == 3 && wobble.error == "Synthetic action feedback.",
      "A failed pull keeps visible notes and action feedback intact")
    wobble.query = ""
    await wobble.refreshNotes()
    check(wobble.workspaceRefreshIssue == nil && wobble.hasLoadedWorkspace, "A pull can recover from a read failure")
    let isolatedDisk = WorkspaceDisk(cache: WorkspaceCache(root: root.appendingPathComponent("agent-chat")))
    let isolatedChat = WorkspaceStore(cache: isolatedDisk)
    isolatedChat.serverAddress = origin.absoluteString
    isolatedChat.session = ServiceSession(user: user, accessToken: "synthetic-agent-sync", expiresAt: nil)
    isolatedChat.state = CachedWorkspace(identity: identity)
    let foreignCached = ServiceMessage(id: "custom-agent-reply", conversationID: "custom-conversation",
      role: "assistant", text: "Synthetic foreign cached reply", sources: [], createdAt: "2026-10-30T01:02:03Z")
    let earlierPrimary = ServiceMessage(id: "earlier-primary", conversationID: "primary-conversation",
      role: "user", text: "Synthetic earlier primary message", sources: [], createdAt: "2026-10-30T01:01:03Z")
    isolatedChat.state?.messages = [earlierPrimary, foreignCached]
    await isolatedChat.synchronize()
    check(Set(isolatedChat.messages.map(\.id)) == ["earlier-primary", "primary-chat"],
      "Account-wide Agent task events cannot enter primary chat or discard its older history")
    check(isolatedChat.state?.syncCursor == "1",
      "Ignoring a foreign conversation still durably advances the account sync cursor")
    let isolatedSaved = try await isolatedDisk.load(identity: identity)
    check(isolatedSaved?.primaryConversationID == "primary-conversation"
      && isolatedSaved?.messages.contains(where: { $0.id == foreignCached.id }) == false,
      "Primary conversation ownership persists and removes foreign messages from an older cache")
    let legacyChat = WorkspaceStore(cache: WorkspaceDisk(cache: WorkspaceCache(root: root.appendingPathComponent("legacy-agent-chat"))))
    legacyChat.serverAddress = origin.absoluteString
    legacyChat.session = ServiceSession(user: user, accessToken: "synthetic-agent-sync-legacy", expiresAt: nil)
    legacyChat.state = CachedWorkspace(identity: identity)
    legacyChat.state?.messages = [foreignCached]
    await legacyChat.synchronize()
    check(legacyChat.messages.isEmpty && legacyChat.state?.syncCursor == "1",
      "An older service with an empty primary page cannot admit another Agent's sync messages")
    let disk = WorkspaceDisk(cache: WorkspaceCache(root: root.appendingPathComponent("working")))
    let store = WorkspaceStore(cache: disk)
    store.serverAddress = origin.absoluteString
    store.session = ServiceSession(user: user, accessToken: "synthetic-backlog", expiresAt: nil)
    store.state = CachedWorkspace(identity: identity)
    await store.synchronize()
    check(
      store.state?.syncCursor == "4516",
      "One synchronization drains 4515 historical events plus the fresh last-page event across 123 pages"
    )
    check(
      store.records.count == 4516
        && store.records.contains(where: {
          $0.text == "Synthetic fresh note after the historical backlog."
        }), "Fresh last-page original is visible without waiting for later polling intervals")
    let saved = try await disk.load(identity: identity)
    check(
      saved?.syncCursor == "4516" && saved?.records.count == 4516,
      "Caught-up cursor is durable with every applied original")
    check(
      store.lastSuccessfulSync != nil, "Caught-up status is reported only after the final page commits"
    )
    let invalidation = FeedInvalidation()
    withObservationTracking { _ = store.records.count } onChange: { invalidation.mark() }
    await store.synchronize()
    check(!invalidation.value,
      "An unchanged sync poll does not invalidate the entire original-record collection")
    store.referenceRecord(store.records[0])
    store.messageDraft = "Synthetic previous-account draft."
    store.recordDraft = "Synthetic previous-account capture."
    let boundaryLeak = FeedInvalidation()
    withObservationTracking { _ = store.session } onChange: {
      MainActor.assumeIsolated {
        if !store.recordFeed.isEmpty || store.reference != nil
          || !store.messageDraft.isEmpty || !store.recordDraft.isEmpty { boundaryLeak.mark() }
      }
    }
    let feedNextUser = ServiceUser(id: UUID(), email: "synthetic-next@example.test", providers: ["apple"])
    try await store.activate(ServiceSession(user: feedNextUser,
      accessToken: "synthetic-next-session", expiresAt: nil))
    check(!boundaryLeak.value,
      "Previous feed, references and drafts are cleared before a new account becomes observable")
    check(store.recordFeed.identity?.userID == feedNextUser.id && store.recordFeed.isEmpty,
      "Account activation publishes only the next owner's prepared feed")

    let page = try JSONDecoder.withWireKeys.decode(
      SyncPage.self,
      from: Data(
        """
        {"changes":[{"seq":1,"entity":"record","id":"record-1","operation":"upsert","data":{"id":"record-1","kind":"text","text":"Synthetic page","captured_at":"2026-10-30T01:02:03Z","version":1}}],"cursor":"1","has_more":true}
        """.utf8))
    let terminal = try JSONDecoder.withWireKeys.decode(
      SyncPage.self,
      from: Data(
        """
        {"changes":[],"cursor":"1","has_more":false}
        """.utf8))
    var committed = "0"
    var requests: [String] = []
    var applied = 0
    let first = try await SyncDrain.pass(
      cursor: "0", pageLimit: 1, isCurrent: { true },
      fetch: { cursor in
        requests.append(cursor)
        return page
      },
      apply: { value in
        committed = value.cursor
        applied += 1
      })
    check(
      !first.caughtUp && first.cursor == "1" && applied == 1,
      "Bounded pass retains has-more instead of claiming completion")
    let second = try await SyncDrain.pass(
      cursor: first.cursor, isCurrent: { true },
      fetch: { cursor in
        check(committed == cursor, "The next page starts only after its predecessor cursor commits")
        requests.append(cursor)
        return terminal
      },
      apply: { value in
        committed = value.cursor
        applied += 1
      })
    check(
      second.caughtUp && requests == ["0", "1"],
      "Immediate continuation resumes at the committed cursor")

    var current = true
    var generationApplied = false
    do {
      _ = try await SyncDrain.pass(
        cursor: "0", isCurrent: { current },
        fetch: { _ in
          current = false
          return page
        }, apply: { _ in generationApplied = true })
      check(false, "Account switch stops a response before local apply")
    } catch is CancellationError {
      check(!generationApplied, "Account switch stops a response before local apply")
    } catch { check(false, "Account switch stops a response before local apply") }

    var cancelledApplied = false
    let cancelled = Task { @MainActor in
      do {
        _ = try await SyncDrain.pass(
          cursor: "0", isCurrent: { true },
          fetch: { _ in
            withUnsafeCurrentTask { $0?.cancel() }
            return page
          }, apply: { _ in cancelledApplied = true })
        return false
      } catch is CancellationError { return !cancelledApplied } catch { return false }
    }
    check(
      await cancelled.value, "Cancellation during a request prevents page apply and continuation")

    let stuck = try JSONDecoder.withWireKeys.decode(
      SyncPage.self,
      from: Data(
        """
        {"changes":[],"cursor":"0","has_more":true}
        """.utf8))
    var stuckRequests = 0
    var stuckApplied = false
    do {
      _ = try await SyncDrain.pass(
        cursor: "0", isCurrent: { true },
        fetch: { _ in
          stuckRequests += 1
          return stuck
        }, apply: { _ in stuckApplied = true })
      check(false, "Non-advancing pagination fails instead of looping")
    } catch {
      check(
        stuckRequests == 1 && !stuckApplied, "Non-advancing pagination fails instead of looping")
    }

    let blockedRoot = root.appendingPathComponent("blocked-file")
    try Data("Synthetic storage blocker".utf8).write(to: blockedRoot)
    let failed = WorkspaceStore(cache: WorkspaceDisk(cache: WorkspaceCache(root: blockedRoot)))
    failed.serverAddress = origin.absoluteString
    failed.session = ServiceSession(user: user, accessToken: "synthetic-backlog", expiresAt: nil)
    failed.state = CachedWorkspace(identity: identity)
    await failed.synchronize()
    check(
      failed.state?.syncCursor == "0" && !failed.records.isEmpty
        && failed.syncFeedIssue != nil && failed.error == nil && failed.lastSuccessfulSync == nil,
      "A failed disk commit cannot advance the retry cursor or claim caught-up status")
    for (scenario, expected) in [("disconnect", 16), ("busy", 60)] {
      let phone = WorkspaceStore(cache: WorkspaceDisk(cache: WorkspaceCache(root: root.appendingPathComponent("cold-" + scenario))))
      phone.serverAddress = origin.absoluteString
      phone.session = ServiceSession(user: user, accessToken: "synthetic-cold-" + scenario, expiresAt: nil)
      phone.state = CachedWorkspace(identity: identity)
      let item = QueuedCapture(text: "Synthetic original after restart", createdAt: "2026-10-30T01:02:03Z")
      phone.state?.pending.enqueue(item)
      var cadence = ForegroundSyncCadence()
      for _ in 0..<5 { cadence.observe(progressed: false, failed: true) }
      await phone.refresh()
      check(phone.workspaceRefreshIssue != nil && phone.syncFeedIssue != nil &&
        phone.pending.map(\.id) == [item.id] && phone.nextSyncDelay(cadence) == expected,
        "L-10 offline restart distinguishes a dropped connection from service overload (\(scenario))")
      phone.pause()
    }
    let ordering = WorkspaceStore(
      cache: WorkspaceDisk(cache: WorkspaceCache(root: root.appendingPathComponent("ordering"))))
    ordering.serverAddress = origin.absoluteString
    ordering.session = ServiceSession(user: user, accessToken: "synthetic-ordering", expiresAt: nil)
    ordering.state = CachedWorkspace(identity: identity)
    let pending = QueuedCapture(
      text: "Synthetic pending offline original.", createdAt: "2026-10-30T01:02:03Z")
    ordering.state?.pending.enqueue(pending)
    await ordering.synchronize()
    check(
      !ordering.records.contains(where: { $0.id == "synthetic-deleted" })
        && ordering.records.first(where: { $0.id == "synthetic-recreated" })?.version == 2,
      "A page applies the last event for each original without resurrecting a later deletion")
    check(
      ordering.pending.first?.id == pending.id && ordering.pending.first?.text == pending.text,
      "Catch-up never discards an unsent local original")

    let referenceWorkspace = WorkspaceStore(
      cache: WorkspaceDisk(cache: WorkspaceCache(root: root.appendingPathComponent("reference"))))
    referenceWorkspace.serverAddress = origin.absoluteString
    referenceWorkspace.session = ServiceSession(
      user: user, accessToken: "synthetic-session", expiresAt: nil)
    referenceWorkspace.state = CachedWorkspace(identity: identity)
    let imageAsset = ServiceAsset(
      id: "synthetic-reference-image-v2", filename: "synthetic-photo.jpg", mimeType: "image/jpeg")
    let imageRecord = ServiceRecord(
      id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", text: "  Original words\n", kind: "image",
      capturedAt: "2026-10-30T01:02:03Z", version: 2, assets: [imageAsset])
    let existingCapture = QueuedCapture(
      text: "Synthetic pending capture before selecting an image.",
      createdAt: "2026-10-30T01:02:03Z")
    let existingMessage = QueuedMessage(
      text: "Synthetic pending message before selecting an image.", sources: [], requestAI: false,
      createdAt: "2026-10-30T01:02:03Z")
    referenceWorkspace.state?.pending.enqueue(existingCapture)
    referenceWorkspace.state?.pendingMessages.append(existingMessage)
    referenceWorkspace.messageDraft = "An unsent synthetic question."
    referenceWorkspace.config = ServiceConfig(
      auth: .init(mode: "server", providers: ["email": true]),
      capabilities: .init(ai: false, voice: false, sync: true))
    let initialSelectionRevision = referenceWorkspace.referenceSelectionRevision
    referenceWorkspace.referenceRecord(imageRecord)
    let selectedImageRevision = referenceWorkspace.referenceSelectionRevision
    check(
      selectedImageRevision == initialSelectionRevision &+ 1,
      "An explicit reference selection emits one local navigation event")
    check(
      referenceWorkspace.messages.isEmpty && referenceWorkspace.activeRuns.isEmpty
        && referenceWorkspace.pending.map(\.id) == [existingCapture.id]
        && referenceWorkspace.pendingMessages.map(\.id) == [existingMessage.id]
        && referenceWorkspace.messageDraft == "An unsent synthetic question.",
      "Selecting an image is unsent context and leaves existing drafts, queues, and AI runs untouched")
    check(
      referenceWorkspace.referenceRecordSnapshot?.version == 2
        && referenceWorkspace.referenceRecordSnapshot?.text == imageRecord.text
        && referenceWorkspace.referenceAssets(for: imageRecord.reference).map(\.id) == [imageAsset.id],
      "Unsent image context retains the selected record version and its presentation-only assets")
    var reopenedImage = imageRecord
    reopenedImage.text = "A replacement that must not overwrite the selected context."
    reopenedImage.assets = [ServiceAsset(id: "synthetic-replaced-image")]
    referenceWorkspace.referenceRecord(reopenedImage)
    check(
      referenceWorkspace.referenceSelectionRevision == selectedImageRevision &+ 1
        && referenceWorkspace.messages.isEmpty && referenceWorkspace.activeRuns.isEmpty
        && referenceWorkspace.pendingMessages.map(\.id) == [existingMessage.id],
      "Reopening the same context emits another navigation event without sending or starting AI")
    check(
      referenceWorkspace.reference == imageRecord.reference,
      "Reopening the same cited version keeps its first exact source context")
    check(
      referenceWorkspace.referenceRecordSnapshot?.text == imageRecord.text
        && referenceWorkspace.referenceAssets(for: imageRecord.reference).map(\.id) == [imageAsset.id],
      "Reopening a cited version cannot replace the first image snapshot with later presentation data")

    var newerImage = imageRecord
    newerImage.version = 3
    newerImage.text = "A separately saved synthetic version."
    newerImage.assets = [ServiceAsset(id: "synthetic-reference-image-v3")]
    referenceWorkspace.state?.records = [newerImage]
    check(
      referenceWorkspace.referenceAssets(for: imageRecord.reference).map(\.id) == [imageAsset.id],
      "Selected version assets remain stable after the loaded record advances to another version")
    referenceWorkspace.referenceRecord(newerImage)
    check(
      referenceWorkspace.reference == newerImage.reference
        && referenceWorkspace.referenceRecordSnapshot?.version == 3
        && referenceWorkspace.referenceAssets(for: newerImage.reference).map(\.id)
          == ["synthetic-reference-image-v3"],
      "Selecting another version updates the unsent quote and image snapshot together")
    check(
      referenceWorkspace.referenceAssets(for: imageRecord.reference).isEmpty,
      "A missing historical version never borrows the current version’s image")
    referenceWorkspace.state?.records = [imageRecord]
    check(
      referenceWorkspace.referenceAssets(for: imageRecord.reference).map(\.id) == [imageAsset.id],
      "Historical image lookup can use a loaded record only when its version exactly matches")
    referenceWorkspace.state?.records = []
    referenceWorkspace.reference = nil
    check(
      referenceWorkspace.referenceAssets(for: newerImage.reference).isEmpty,
      "A legacy direct reference clear cannot expose an otherwise retained presentation snapshot")
    referenceWorkspace.referenceRecord(newerImage)
    let revisionBeforeClear = referenceWorkspace.referenceSelectionRevision
    referenceWorkspace.clearReference()
    check(
      referenceWorkspace.reference == nil && referenceWorkspace.referenceRecordSnapshot == nil
        && referenceWorkspace.referenceAssets(for: newerImage.reference).isEmpty,
      "Explicit reference removal clears the quote and image snapshot together")
    check(
      referenceWorkspace.referenceSelectionRevision == revisionBeforeClear
        && referenceWorkspace.messages.isEmpty && referenceWorkspace.activeRuns.isEmpty
        && referenceWorkspace.pendingMessages.map(\.id) == [existingMessage.id],
      "Clearing a reference is not a selection event and leaves pending messages and AI unchanged")

    referenceWorkspace.state?.pending = CaptureOutbox()
    referenceWorkspace.state?.pendingMessages = []
    referenceWorkspace.referenceRecord(imageRecord)
    referenceWorkspace.messageDraft = "Synthetic image reference question."
    // Keep the existing HTTP outbox parked long enough to inspect its durable payload.
    referenceWorkspace.syncing = true
    await referenceWorkspace.sendMessage()
    let queuedImageMessage = referenceWorkspace.pendingMessages.first
    check(
      queuedImageMessage?.sources == [imageRecord.reference]
        && queuedImageMessage?.requestAI == false
        && referenceWorkspace.reference == nil && referenceWorkspace.referenceRecordSnapshot == nil,
      "Successful local message enqueue clears presentation state and retains only the exact source snapshot")
    check(
      referenceWorkspace.records.isEmpty
        && referenceWorkspace.referenceAssets(for: imageRecord.reference).map(\.id) == [imageAsset.id],
      "A sent search-result image remains visible after its unsent context clears, without a loaded record")
    let encodedOutbox = try JSONSerialization.jsonObject(
      with: JSONEncoder().encode(referenceWorkspace.state)) as? [String: Any]
    let durableMessages = encodedOutbox?["pendingMessages"] as? [[String: Any]]
    let durableSources = durableMessages?.first?["sources"] as? [[String: Any]]
    check(
      encodedOutbox?["referenceRecordSnapshot"] == nil
        && encodedOutbox?["sentReferenceAssets"] == nil
        && durableSources?.count == 1
        && Set(durableSources?.first?.keys.map { $0 } ?? []) == Set(["recordId", "version", "quote"]),
      "The durable outbox keeps the existing source-only schema and never persists presentation media")
    referenceWorkspace.syncing = false
    await referenceWorkspace.flush()
    check(
      referenceWorkspace.pendingMessages.isEmpty && referenceWorkspace.error == nil
        && referenceWorkspace.messages.first?.sources == [imageRecord.reference]
        && referenceWorkspace.activeRuns.isEmpty,
      "Real local HTTP accepts the unchanged exact source payload without media or an automatic AI run")
    let sentImageMessage = referenceWorkspace.messages.first!
    referenceWorkspace.clearReference()
    referenceWorkspace.state?.messages = []
    check(
      referenceWorkspace.referenceAssets(for: imageRecord.reference).isEmpty,
      "A sent image snapshot cannot revive a reference without a pending or sent message node")
    referenceWorkspace.state?.messages = [sentImageMessage]
    check(
      referenceWorkspace.referenceAssets(for: imageRecord.reference).map(\.id) == [imageAsset.id]
        && referenceWorkspace.referenceAssets(for: newerImage.reference).isEmpty,
      "A matching sent message can reuse only its exact image version after draft removal")

    let failedReference = WorkspaceStore(cache: WorkspaceDisk(cache: WorkspaceCache(root: blockedRoot)))
    failedReference.serverAddress = origin.absoluteString
    failedReference.session = referenceWorkspace.session
    failedReference.state = CachedWorkspace(identity: identity)
    failedReference.referenceRecord(imageRecord)
    failedReference.messageDraft = "Synthetic question retained after failed local save."
    await failedReference.sendMessage()
    check(
      failedReference.pendingMessages.isEmpty && !failedReference.savingMessage
        && failedReference.reference == imageRecord.reference
        && failedReference.referenceAssets(for: imageRecord.reference).map(\.id) == [imageAsset.id]
        && !failedReference.messageDraft.isEmpty,
      "A failed local enqueue retains the unsent image context and message draft for retry")

    // An invalid synthetic address keeps this local-reset check out of Keychain and HTTP.
    referenceWorkspace.referenceRecord(newerImage)
    referenceWorkspace.serverAddress = "http://["
    await referenceWorkspace.logout()
    check(
      referenceWorkspace.session == nil && referenceWorkspace.state == nil
        && referenceWorkspace.reference == nil && referenceWorkspace.referenceRecordSnapshot == nil
        && referenceWorkspace.referenceAssets(for: newerImage.reference).isEmpty,
      "Leaving the account clears its unsent quote and image snapshot")
    let nextUser = ServiceUser(id: UUID(), email: "synthetic-next@example.test", providers: ["email"])
    let nextIdentity = try WorkspaceIdentity(baseURL: origin, userID: nextUser.id)
    referenceWorkspace.state = CachedWorkspace(identity: nextIdentity, messages: [sentImageMessage])
    check(
      referenceWorkspace.referenceAssets(for: imageRecord.reference).isEmpty,
      "Account reset removes sent image snapshots even when another account has the same context key")

    let boundedReferences = WorkspaceStore(
      cache: WorkspaceDisk(cache: WorkspaceCache(root: root.appendingPathComponent("bounded-references"))))
    boundedReferences.serverAddress = origin.absoluteString
    boundedReferences.session = ServiceSession(user: user, accessToken: "synthetic-session", expiresAt: nil)
    boundedReferences.state = CachedWorkspace(identity: identity)
    boundedReferences.syncing = true
    var boundedRecords: [ServiceRecord] = []
    for index in 0..<33 {
      let record = ServiceRecord(
        id: "synthetic-bounded-reference-\(index)", text: "Synthetic image \(index).", kind: "image",
        capturedAt: "2026-10-30T01:02:03Z", version: 1,
        assets: [ServiceAsset(id: "synthetic-bounded-image-\(index)", mimeType: "image/jpeg")])
      boundedRecords.append(record)
      boundedReferences.referenceRecord(record)
      boundedReferences.messageDraft = "Synthetic image question \(index)."
      await boundedReferences.sendMessage()
    }
    check(
      boundedReferences.pendingMessages.count == 33
        && boundedReferences.referenceAssets(for: boundedRecords[0].reference).isEmpty
        && boundedRecords.dropFirst().allSatisfy {
          boundedReferences.referenceAssets(for: $0.reference).first?.id == $0.assets?.first?.id
        },
      "Sent image presentation snapshots keep the newest 32 contexts while the durable source queue remains intact")

    let editRaceCache = WorkspaceDisk(
      cache: WorkspaceCache(root: root.appendingPathComponent("send-new-draft")))
    let editSaveReady = AsyncStream<Void>.makeStream()
    let releaseEditSave = DispatchSemaphore(value: 0)
    let editBlocker = Task.detached {
      await editRaceCache.holdSyntheticSave(ready: editSaveReady.continuation, release: releaseEditSave)
    }
    var editReady = editSaveReady.stream.makeAsyncIterator()
    _ = await editReady.next()
    let editRace = WorkspaceStore(cache: editRaceCache)
    editRace.serverAddress = origin.absoluteString
    editRace.session = ServiceSession(user: user, accessToken: "synthetic-session", expiresAt: nil)
    editRace.state = CachedWorkspace(identity: identity)
    editRace.syncing = true
    editRace.referenceRecord(imageRecord)
    editRace.messageDraft = "Synthetic first send before a new draft."
    let firstSend = Task { @MainActor in await editRace.sendMessage() }
    while editRace.pendingMessages.isEmpty { await Task.yield() }
    check(editRace.savingMessage, "Send is busy only while its local persistence is pending")
    var duplicateTapStarted = false
    let duplicateTap = Task { @MainActor in
      duplicateTapStarted = true
      await editRace.sendMessage()
    }
    while !duplicateTapStarted { await Task.yield() }
    check(
      editRace.pendingMessages.count == 1,
      "Repeated Send during the same local save does not enqueue a duplicate message")
    editRace.messageDraft = "Keep this newly typed synthetic draft."
    editRace.referenceRecord(newerImage)
    releaseEditSave.signal()
    await editBlocker.value
    await firstSend.value
    await duplicateTap.value
    check(
      !editRace.savingMessage && editRace.messageDraft == "Keep this newly typed synthetic draft."
        && editRace.reference == newerImage.reference
        && editRace.referenceRecordSnapshot?.version == newerImage.version
        && editRace.pendingMessages.first?.text == "Synthetic first send before a new draft."
        && editRace.pendingMessages.first?.sources == [imageRecord.reference],
      "Completing a local send preserves text and reference selected while persistence was pending")

    let sameContextCache = WorkspaceDisk(
      cache: WorkspaceCache(root: root.appendingPathComponent("send-reselected-context")))
    let sameContextReady = AsyncStream<Void>.makeStream()
    let releaseSameContext = DispatchSemaphore(value: 0)
    let sameContextBlocker = Task.detached {
      await sameContextCache.holdSyntheticSave(ready: sameContextReady.continuation, release: releaseSameContext)
    }
    var sameReady = sameContextReady.stream.makeAsyncIterator()
    _ = await sameReady.next()
    let sameContextSend = WorkspaceStore(cache: sameContextCache)
    sameContextSend.serverAddress = origin.absoluteString
    sameContextSend.session = ServiceSession(user: user, accessToken: "synthetic-session", expiresAt: nil)
    sameContextSend.state = CachedWorkspace(identity: identity)
    sameContextSend.syncing = true
    sameContextSend.referenceRecord(imageRecord)
    sameContextSend.messageDraft = "Synthetic message before selecting the same source again."
    let sameContextTask = Task { @MainActor in await sameContextSend.sendMessage() }
    while sameContextSend.pendingMessages.isEmpty { await Task.yield() }
    sameContextSend.referenceRecord(imageRecord)
    releaseSameContext.signal()
    await sameContextBlocker.value
    await sameContextTask.value
    check(
      !sameContextSend.savingMessage && sameContextSend.messageDraft.isEmpty
        && sameContextSend.reference == imageRecord.reference
        && sameContextSend.referenceRecordSnapshot?.assets?.first?.id == imageAsset.id,
      "Reselecting the same source during save preserves the new unsent selection event")

    // Hold only this test actor's save operation so the account switch occurs
    // deterministically during persist(), without sleeps, HTTP, or Keychain writes.
    for failSave in [false, true] {
      let raceCache = WorkspaceDisk(cache: WorkspaceCache(root: failSave
        ? blockedRoot : root.appendingPathComponent("send-generation-success")))
      let saveReady = AsyncStream<Void>.makeStream()
      let releaseSave = DispatchSemaphore(value: 0)
      let blocker = Task.detached {
        await raceCache.holdSyntheticSave(ready: saveReady.continuation, release: releaseSave)
      }
      var ready = saveReady.stream.makeAsyncIterator()
      _ = await ready.next()
      let sendRace = WorkspaceStore(cache: raceCache)
      sendRace.serverAddress = origin.absoluteString
      sendRace.session = ServiceSession(user: user, accessToken: "synthetic-session", expiresAt: nil)
      sendRace.state = CachedWorkspace(identity: identity)
      sendRace.referenceRecord(imageRecord)
      sendRace.messageDraft = "Synthetic message queued before account change."
      let oldSend = Task { @MainActor in await sendRace.sendMessage() }
      while sendRace.pendingMessages.isEmpty { await Task.yield() }
      let oldItemID = sendRace.pendingMessages[0].id
      sendRace.serverAddress = "http://["
      await sendRace.logout()
      check(!sendRace.savingMessage, "Leaving the account resets its local message-save indicator")
      sendRace.serverAddress = origin.absoluteString
      sendRace.session = ServiceSession(user: nextUser, accessToken: "synthetic-next-account", expiresAt: nil)
      var nextPending = QueuedMessage(
        text: "Synthetic next-account pending message.", sources: [imageRecord.reference], requestAI: false,
        createdAt: "2026-10-30T01:02:03Z")
      nextPending.id = oldItemID
      sendRace.state = CachedWorkspace(identity: nextIdentity, pendingMessages: [nextPending])
      var nextReference = newerImage
      nextReference.id = "synthetic-next-account-reference"
      sendRace.referenceRecord(nextReference)
      sendRace.messageDraft = "Keep this next-account draft."
      sendRace.notice = "Synthetic next-account state."
      // This belongs to the new owner, not the old save that is still awaiting the disk actor.
      sendRace.savingMessage = true
      releaseSave.signal()
      await blocker.value
      await oldSend.value
      check(
        sendRace.state?.identity == nextIdentity && sendRace.savingMessage
          && sendRace.reference == nextReference.reference
          && sendRace.messageDraft == "Keep this next-account draft."
          && sendRace.pendingMessages.map(\.id) == [nextPending.id]
          && sendRace.error == nil && sendRace.notice == "Synthetic next-account state."
          && sendRace.referenceAssets(for: imageRecord.reference).isEmpty,
        failSave
          ? "A failed old-account save cannot remove new pending state or publish an error after account change"
          : "A successful old-account save cannot clear new context, flush new messages, or retain old-account images")
    }

    let detailWorkspace = WorkspaceStore(
      cache: WorkspaceDisk(cache: WorkspaceCache(root: root.appendingPathComponent("detail-race"))))
    detailWorkspace.serverAddress = origin.absoluteString
    detailWorkspace.session = ServiceSession(
      user: user, accessToken: "synthetic-session", expiresAt: nil)
    detailWorkspace.state = CachedWorkspace(identity: identity)
    let delayedRecord = ServiceRecord(
      id: "11111111-1111-4111-8111-111111111111", text: "Synthetic delayed original",
      kind: "text", capturedAt: "2026-10-30T01:02:03Z", version: 1)
    let latestRecord = ServiceRecord(
      id: "22222222-2222-4222-8222-222222222222", text: "Synthetic latest original",
      kind: "text", capturedAt: "2026-10-30T01:02:03Z", version: 1)
    let delayedOpen = Task { @MainActor in await detailWorkspace.open(delayedRecord) }
    while !detailWorkspace.detailLoading { await Task.yield() }
    await detailWorkspace.open(latestRecord)
    await delayedOpen.value
    check(
      detailWorkspace.selectedRecord?.id == latestRecord.id
        && detailWorkspace.inspectedRecord?.record.id == latestRecord.id
        && detailWorkspace.inspectedRecord?.record.text == latestRecord.text
        && detailWorkspace.detailError == nil && !detailWorkspace.detailLoading,
      "A late original-detail response cannot overwrite a newer selected record")

    let openBeforeLogout = Task { @MainActor in await detailWorkspace.open(delayedRecord) }
    while !detailWorkspace.detailLoading { await Task.yield() }
    // Invalid synthetic configuration skips Keychain and network revocation; the request
    // already in flight retains its original local fixture client.
    detailWorkspace.serverAddress = "http://["
    await detailWorkspace.logout()
    await openBeforeLogout.value
    check(
      detailWorkspace.session == nil && detailWorkspace.selectedRecord == nil
        && detailWorkspace.inspectedRecord == nil && detailWorkspace.detailError == nil
        && !detailWorkspace.detailLoading,
      "Signing out during an original-detail request discards late account data and loading state")

    let audioStorage = AudioDraftStore(root: root.appendingPathComponent("audio"))
    let audioDraft = try audioStorage.begin(identity: identity)
    let audioURL = try audioStorage.audioURL(identity: identity, draft: audioDraft)
    let originalBytes = Data(repeating: 0x61, count: 256)
    try originalBytes.write(to: audioURL)
    try audioStorage.finish(identity: identity, id: audioDraft.id)
    let audioPending = QueuedCapture(
      id: audioDraft.id, text: "Synthetic service capture rejection.",
      createdAt: audioDraft.createdAt, kind: "audio",
      asset: ServiceAsset(id: "synthetic-audio-asset"), timezone: audioDraft.timezone)
    try audioStorage.keepPending(identity: identity, id: audioDraft.id, capture: audioPending)
    let audioWorkspace = WorkspaceStore(
      cache: WorkspaceDisk(
        cache: WorkspaceCache(root: root.appendingPathComponent("audio-workspace"))))
    audioWorkspace.serverAddress = origin.absoluteString
    audioWorkspace.session = ServiceSession(
      user: user, accessToken: "synthetic-session", expiresAt: nil)
    audioWorkspace.state = CachedWorkspace(identity: identity)
    var captureRejected = false
    do { _ = try await audioWorkspace.confirmAudioCapture(audioPending, identity: identity) } catch
    { captureRejected = true }
    let recoveredAudio = try AudioDraftStore(root: audioStorage.root).load(
      identity: identity, id: audioDraft.id)
    let retainedBytes = try Data(contentsOf: audioURL)
    check(
      captureRejected && recoveredAudio.linkedRecordID == nil
        && recoveredAudio.pendingCapture?.id == audioDraft.id && retainedBytes == originalBytes
        && audioWorkspace.notice != "Saved and synced.",
      "Rejected service capture preserves recoverable original and pending identity without claiming synced"
    )
    var wrongOwnerRejected = false
    let differentOwner = try WorkspaceIdentity(baseURL: origin, userID: UUID())
    do {
      _ = try await audioWorkspace.confirmAudioCapture(audioPending, identity: differentOwner)
    } catch AudioDraftError.wrongOwner { wrongOwnerRejected = true } catch {}
    check(
      wrongOwnerRejected && audioWorkspace.records.isEmpty,
      "Audio confirmation cannot apply or send through another owner workspace")
    let stagedFile = root.appendingPathComponent("synthetic-record-attachment.txt")
    try Data("Synthetic local original".utf8).write(to: stagedFile)
    let stagedStore = WorkspaceStore(cache: WorkspaceDisk(cache: WorkspaceCache(root: root.appendingPathComponent("record-staging"))))
    stagedStore.serverAddress = origin.absoluteString
    stagedStore.session = ServiceSession(user: user, accessToken: "synthetic-staging", expiresAt: nil)
    stagedStore.state = CachedWorkspace(identity: identity)
    stagedStore.recordDraft = "Synthetic caption before selection"
    let stagedCapture = await stagedStore.stageRecordAttachment(stagedFile, mime: "text/plain", owner: identity)
    check(stagedCapture != nil && stagedStore.pending.isEmpty, "Choosing an attachment journals a draft without sending or uploading")
    if let stagedCapture {
      stagedStore.updateUnsentCapture(stagedCapture.id, text: "Edited synthetic caption", immediate: true)
      check(stagedStore.captureDrafts.first?.text == "Edited synthetic caption", "Caption edits follow the durable attachment draft")
      let local = try await stagedStore.chatMediaURL(stagedCapture.localMedia!)
      let original = try Data(contentsOf: local)
      check(original == Data("Synthetic local original".utf8), "Record staging retains original bytes separately from its caption")
    }
    let rejectedStage = await stagedStore.stageRecordAttachment(stagedFile, mime: "text/plain", owner: differentOwner)
    check(rejectedStage == nil && stagedStore.captureDrafts.count == 1, "Another account cannot stage an original through the current workspace")

    let photoCache = WorkspaceCache(root: root.appendingPathComponent("photo-note"))
    let photoDisk = WorkspaceDisk(cache: photoCache)
    let writing = WorkspaceStore(cache: photoDisk)
    writing.state = CachedWorkspace(identity: identity)
    let writingSession = writing.writingSessionID
    let filenames = ["synthetic-first.png", "synthetic-remove.png", "synthetic-middle.png", "synthetic-last.png"]
    let originals = try filenames.map { filename in
      let url = root.appendingPathComponent(filename)
      try Data(("Synthetic original bytes for " + filename).utf8).write(to: url)
      return url
    }
    let entryDisk = WorkspaceDisk(cache: WorkspaceCache(root: root.appendingPathComponent("entry-isolation")))
    let entry = WorkspaceStore(cache: entryDisk)
    entry.state = CachedWorkspace(identity: identity)
    let entrySession = entry.writingSessionID
    entry.recordDraft = "  **SYNTHETIC**\n中文 🇸🇬 café  "
    let originalWords = entry.recordDraft
    entry.recordContext.replacePlace(text: "Synthetic park")
    guard let recent = await entry.stageRecordAttachment(originals[0], mime: "image/png", owner: identity) else { throw WorkspaceError.storage }
    check(recent.text.isEmpty && recent.captureContext?.savedLocationLabel == nil && entry.recordAttachment == nil,
      "Recent photo never copies unrelated writing or its location")
    let staleOpen = await entry.openWritingDraft(recent.id, session: UUID())
    check(!staleOpen && entry.recordDraft == originalWords, "A stale picker cannot switch the current writing draft")
    check(await entry.openWritingDraft(recent.id, session: entrySession), "Open a standalone photo in the writing editor")
    guard let parked = entry.captureDrafts.first(where: { $0.kind == "text" }),
      let onDisk = try await entryDisk.load(identity: identity) else { throw WorkspaceError.storage }
    check(entry.recordDraft.isEmpty && entry.recordContext.savedLocationLabel == nil &&
      onDisk.writingDraft?.attachmentID == recent.id && onDisk.mediaDrafts?.contains(parked) == true &&
      parked.text == originalWords && parked.captureContext?.savedLocationLabel == "Synthetic park",
      "Starting separately journals both drafts and keeps the original place private")
    entry.recordDraft = "Synthetic photo first"
    check(await entry.openWritingDraft(parked.id, session: entrySession), "Restore parked text")
    check(entry.recordDraft == originalWords && entry.recordContext.savedLocationLabel == "Synthetic park" &&
      entry.recordAttachment == nil && entry.captureDrafts.first?.text == "Synthetic photo first",
      "Switching drafts restores Markdown, whitespace, emoji and place while retaining edited photos")
    guard let second = await entry.stageRecordAttachment(originals[1], mime: "image/png", owner: identity) else { throw WorkspaceError.storage }
    check(await entry.openWritingDraft(second.id, appendPhoto: true, session: entrySession),
      "Explicitly attach recent photo to the writing draft")
    guard let third = await entry.stageRecordAttachment(originals[2], mime: "image/png", owner: identity) else { throw WorkspaceError.storage }
    check(await entry.openWritingDraft(third.id, appendPhoto: true, session: entrySession),
      "Append to the same group without repeating its caption")
    let thirdID = third.recordOriginals[0].id
    check(await entry.moveWritingPhoto(thirdID, by: -1, session: entrySession), "Move an additional photo into the first position")
    let moved = try await entryDisk.load(identity: identity)
    check(moved?.mediaDrafts?.first(where: { $0.id == second.id })?.recordOriginals.map(\.filename) == [filenames[2], filenames[1]]
      && moved?.writingDraft?.text == originalWords && moved?.writingDraft?.context.savedLocationLabel == "Synthetic park"
      && moved?.mediaDrafts?.count == 2 && moved?.pending.items.isEmpty == true, "Photo order survives reload with no duplicate draft or delivery")
    for original in entry.recordAttachment?.recordOriginals ?? [] {
      check(await entry.removeWritingAttachment(original.id, owner: identity, session: entrySession), "Remove staged original")
    }
    check(entry.recordDraft == originalWords && entry.recordAttachment == nil && entry.recordContext.savedLocationLabel == "Synthetic park",
      "Removing the last photo keeps text and place intact")
    guard let file = await entry.stageRecordAttachment(stagedFile, mime: "text/plain", owner: identity) else { throw WorkspaceError.storage }
    check(await entry.openWritingDraft(file.id, session: entrySession), "A standalone file opens in the same editor")
    check(entry.recordDraft.isEmpty && entry.recordAttachment?.kind == "file" && entry.recordContext.savedLocationLabel == nil,
      "Files start without another note’s text or place")
    guard let separate = await entry.stageRecordAttachment(originals[3], mime: "image/png", owner: identity) else { throw WorkspaceError.storage }
    let incompatible = await entry.openWritingDraft(separate.id, appendPhoto: true, session: entrySession)
    check(!incompatible && entry.recordAttachment?.id == file.id && entry.captureDrafts.contains(separate),
      "An incompatible photo cannot replace a file or be silently dropped")
    check(await entry.openWritingDraft(nil, session: entrySession), "A fresh picker parks the file draft")
    // Opening a text file promotes its inferred import origin to a durable
    // flag. Parking it must preserve both that privacy boundary and the file.
    var parkedFile = file
    parkedFile.importedText = true
    let parkedState = try await entryDisk.load(identity: identity)
    check(!entry.hasWritingDraft && entry.captureDrafts.contains(parkedFile) &&
      parkedState?.writingDraft == nil && parkedState?.mediaDrafts?.contains(parkedFile) == true,
      "An empty editor leaves the exact parked file and its import origin recoverable on disk")
    check(await entry.openWritingDraft(file.id, session: entrySession),
      "Reopen the parked file by its original identity")
    guard let reopened = entry.recordAttachment, let media = reopened.localMedia else { throw WorkspaceError.storage }
    let restoredFile = try await entry.chatMediaURL(media)
    let restoredBytes = try Data(contentsOf: restoredFile)
    check(reopened == parkedFile && reopened.savesWithoutProcessing &&
      restoredBytes == Data("Synthetic local original".utf8) && entry.recordDraft.isEmpty &&
      entry.recordContext.savedLocationLabel == nil && entry.pending.isEmpty,
      "Reopening keeps the original bytes private and separate from other words and places")
    entry.pause()
    let caption = "  Synthetic photo note\n"
    writing.recordDraft = caption
    let firstPhoto = await writing.stageRecordAttachment(originals[0], mime: "image/png", owner: identity, writingSession: writingSession)
    let stalePhoto = await writing.stageRecordAttachment(originals[1], mime: "image/png", owner: identity, writingSession: UUID())
    let unavailablePhoto = await writing.stageRecordAttachment(root.appendingPathComponent("missing.png"), mime: "image/png", owner: identity, writingSession: writingSession)
    let secondPhoto = await writing.stageRecordAttachment(originals[1], mime: "image/png", owner: identity, writingSession: writingSession)
    let duplicatePhoto = await writing.stageRecordAttachment(originals[1], mime: "image/png", owner: identity, writingSession: writingSession)
    check(firstPhoto?.id == secondPhoto?.id && stalePhoto == nil && unavailablePhoto == nil && duplicatePhoto == nil
      && writing.captureDrafts.count == 1 && writing.recordAttachment?.recordOriginals.map(\.filename) == Array(filenames.prefix(2)),
      "Late, missing and duplicate selections leave the successfully staged photo group intact")
    guard let chosen = secondPhoto?.recordOriginals.last else { throw WorkspaceError.storage }
    let removed = await writing.removeWritingAttachment(chosen.id, owner: identity, session: writingSession)
    check(removed && writing.recordDraft == caption && writing.recordAttachment?.recordOriginals.count == 1,
      "Removing one photo retains the other original and the exact writing draft")
    for original in originals.dropFirst(2) {
      _ = await writing.stageRecordAttachment(original, mime: "image/png", owner: identity, writingSession: writingSession)
    }
    let expectedPhotos = [filenames[0], filenames[2], filenames[3]]
    guard let photoDraft = writing.recordAttachment, let draftCache = try await photoDisk.load(identity: identity) else { throw WorkspaceError.storage }
    check(draftCache.writingDraft?.attachmentID == photoDraft.id && draftCache.mediaDrafts?.first?.recordOriginals.map(\.filename) == expectedPhotos,
      "Reopening the same owner restores one writing draft and all selected photos in order")
    check(await writing.resendCapture(photoDraft, text: caption) && writing.recordAttachment == nil && writing.recordDraft.isEmpty,
      "Saving a photo group admits one local-first record and clears its writing draft")
    _ = await writing.saveWritingDraft()
    guard let queuedPhotos = try await photoDisk.load(identity: identity) else { throw WorkspaceError.storage }
    let deliveryDisk = WorkspaceDisk(cache: photoCache)
    let delivery = WorkspaceStore(cache: deliveryDisk)
    delivery.serverAddress = origin.absoluteString
    delivery.session = ServiceSession(user: user, accessToken: "synthetic-photo-staging", expiresAt: nil)
    delivery.state = queuedPhotos
    let localNote = delivery.localNoteCaptures.first?.localRecord
    check(localNote?.id == photoDraft.id.uuidString.lowercased() && localNote?.assets?.compactMap(\.filename) == expectedPhotos,
      "The offline feed and sharing see every selected original in one card")
    if let localLast = localNote?.assets?.last {
      check(try await delivery.recordPhotoBytes(localLast, owner: identity) == Data(contentsOf: originals[3]),
        "An additional photo is readable from the local pending record before sync")
    }
    await delivery.flush()
    guard let interrupted = try await deliveryDisk.load(identity: identity), let retry = interrupted.pending.items.first else { throw WorkspaceError.storage }
    check(delivery.records.isEmpty && retry.frozenBody == nil && retry.recordOriginals.map { $0.asset != nil } == [true, true, false],
      "A failed third upload preserves the first two durable receipts without publishing a partial note")
    let restartDisk = WorkspaceDisk(cache: photoCache)
    let restartedDelivery = WorkspaceStore(cache: restartDisk)
    restartedDelivery.serverAddress = origin.absoluteString
    restartedDelivery.session = delivery.session
    restartedDelivery.state = interrupted
    await restartedDelivery.flush()
    let syncedPhotos = restartedDelivery.records.first(where: { $0.id == localNote?.id })?.assets
    let acknowledged = try await restartDisk.load(identity: identity)
    check(restartedDelivery.pending.isEmpty && syncedPhotos?.compactMap(\.filename) == expectedPhotos
      && acknowledged?.pending.items.isEmpty == true && acknowledged?.records.first(where: { $0.id == localNote?.id })?.assets == syncedPhotos,
      "Retry resumes the missing upload and syncs the same record with all originals in order")
    if let syncedLast = syncedPhotos?.last {
      check(try await restartedDelivery.recordPhotoBytes(syncedLast, owner: identity) == Data(contentsOf: originals[3]),
        "The final original remains available on-device after its server asset replaces the pending ID")
    }
    restartedDelivery.pause()
    stagedStore.pause()
    audioWorkspace.pause()
    ordering.pause()
    store.pause()
    failed.pause()
    do {
      let phone = WorkspaceStore(cache: WorkspaceDisk(cache: WorkspaceCache(root: root.appendingPathComponent("heartbeat"))))
      phone.serverAddress = origin.absoluteString
      phone.session = ServiceSession(user: user, accessToken: "synthetic-session")
      phone.state = CachedWorkspace(identity: identity, syncCursor: "4516")
      let epoch = phone.writingSessionID
      var cycles = 0
      phone.onSyncCycle = { [weak phone] in
        cycles += 1
        if cycles == 2 {
          // No sleep exists while performSync owns its request. Several
          // path transitions should leave just one follow-up read.
          for _ in 0..<2 {
            phone?.networkPathChanged(available: false, epoch: epoch)
            phone?.networkPathChanged(available: true, epoch: epoch)
          }
        }
      }
      phone.networkPathChanged(available: false, epoch: epoch)
      phone.startSync()
      phone.startSync()
      try await Task.sleep(for: .milliseconds(80))
      phone.networkPathChanged(available: true, epoch: UUID())
      check(cycles == 0 && phone.networkPathOffline, "L-05 stale path changes do not wake offline polling")
      phone.networkPathChanged(available: true, epoch: epoch)
      phone.networkPathChanged(available: true, epoch: epoch)
      let until = ContinuousClock.now.advanced(by: .seconds(1))
      while cycles == 0 && ContinuousClock.now < until { try await Task.sleep(for: .milliseconds(20)) }
      check(cycles == 1, "L-05 one restored path wakes the current account before the normal polling interval")
      phone.networkPathChanged(available: false, epoch: epoch)
      phone.networkPathChanged(available: true, epoch: epoch)
      let followUp = ContinuousClock.now.advanced(by: .milliseconds(1_800))
      while cycles < 3 && ContinuousClock.now < followUp { try await Task.sleep(for: .milliseconds(20)) }
      try await Task.sleep(for: .milliseconds(80))
      check(cycles == 3, "L-05 recovery during an in-flight read coalesces into one immediate follow-up")
      phone.pause()
      phone.networkPathChanged(available: false, epoch: epoch)
      phone.networkPathChanged(available: true, epoch: epoch)
      try await Task.sleep(for: .milliseconds(80))
      check(cycles == 3, "L-05 an inactive workspace never restarts the foreground loop")
      phone.onSyncCycle = nil
    }
    print("\(checks) sync drain checks, \(failures) failures")
    if failures > 0 { exit(1) }
  }
}
extension JSONDecoder {
  fileprivate static var withWireKeys: JSONDecoder {
    let value = JSONDecoder()
    value.keyDecodingStrategy = .convertFromSnakeCase
    return value
  }
}
extension WorkspaceDisk {
  fileprivate func holdSyntheticSave(
    ready: AsyncStream<Void>.Continuation, release: DispatchSemaphore
  ) {
    ready.yield(())
    ready.finish()
    release.wait()
  }
}
