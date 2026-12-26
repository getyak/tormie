import Foundation

struct SyncDrainProgress: Sendable {
  var cursor: String
  var caughtUp: Bool
  var pagesApplied: Int
}

// One bounded unit of catch-up. The caller immediately continues another unit
// while caughtUp is false; its normal poll interval belongs only between drains.
@MainActor enum SyncDrain {
  static func pass(
    cursor: String, pageLimit: Int = 12, timeLimit: Duration = .seconds(1),
    isCurrent: () -> Bool,
    fetch: (String) async throws -> SyncPage,
    apply: (SyncPage) async throws -> Void
  ) async throws -> SyncDrainProgress {
    let began = ContinuousClock.now
    var cursor = cursor
    for index in 0..<max(1, pageLimit) {
      try checkpoint(isCurrent)
      let page = try await fetch(cursor)
      try checkpoint(isCurrent)
      try validate(page, after: cursor)
      try await apply(page)
      // Only the committed cursor may be handed to a continuation or fetch.
      cursor = page.cursor
      try checkpoint(isCurrent)
      if !page.hasMore {
        return SyncDrainProgress(cursor: cursor, caughtUp: true, pagesApplied: index + 1)
      }
      if began.duration(to: .now) >= timeLimit {
        return SyncDrainProgress(cursor: cursor, caughtUp: false, pagesApplied: index + 1)
      }
    }
    return SyncDrainProgress(cursor: cursor, caughtUp: false, pagesApplied: max(1, pageLimit))
  }
  private static func checkpoint(_ isCurrent: () -> Bool) throws {
    try Task.checkCancellation()
    guard isCurrent() else { throw CancellationError() }
  }
  private static func validate(_ page: SyncPage, after cursor: String) throws {
    guard let previous = UInt64(cursor), let next = UInt64(page.cursor), next >= previous else {
      throw WorkspaceError.invalidSyncCursor
    }
    if page.changes.isEmpty {
      guard !page.hasMore, next == previous else { throw WorkspaceError.invalidSyncCursor }
      return
    }
    var sequence = previous
    for change in page.changes {
      guard change.seq > 0, UInt64(change.seq) > sequence, UInt64(change.seq) <= next else {
        throw WorkspaceError.invalidSyncCursor
      }
      sequence = UInt64(change.seq)
    }
    guard next > previous, next == sequence else { throw WorkspaceError.invalidSyncCursor }
  }
}

// Scheduling is per workspace generation. Only heads of the same lane compete.
// A media upload, an unrelated text note and separate conversations can progress together.
enum DeliveryLane: Hashable {
  case text, media, voice, feedback, primary, conversation(String)

  static func capture(_ item: QueuedCapture) -> Self {
    item.localMedia == nil && item.additionalMedia?.isEmpty != false
      && item.textRevisions?.contains(where: { $0.appendedMedia?.isEmpty == false }) != true ? .text : .media
  }

  static func canSend(_ message: QueuedMessage, now: Date, committing: Set<UUID>,
    pending: [QueuedCapture], awaitingReceipt: Set<UUID>) -> Bool {
    guard !committing.contains(message.id), message.undoDeadline.map({ $0 <= now }) ?? true else { return false }
    func waiting(_ key: String, local: Bool) -> Bool {
      guard let id = UUID(uuidString: key) else { return false }
      if awaitingReceipt.contains(id) { return true }
      return pending.contains {
        guard $0.recordID == key || $0.id == id else { return false }
        // A terminally blocked local dependency must enter recovery. It
        // cannot be delivered or hold every later message indefinitely.
        return awaitingReceipt.contains($0.id) || !local || $0.syncBlocked != true
      }
    }
    if let target = message.noteEditTarget, waiting(target.recordID, local: false) { return false }
    return !message.sources.contains { waiting($0.recordID, local: $0.localOperation != nil) }
  }
}

// The pass owns task lifetimes. Network and disk operations remain injectable
// through the drain closure, without making the scheduler a workspace observer.
@MainActor final class DeliveryPass {
  typealias Work = Task<Void, Never>

  // Leave the journal in arrival order. During a long replay, after four
  // committed receipts reserve one turn for a newly written original. Never
  // split a note from its revisions or reorder conversations and speech work.
  private let initial: Set<UUID>
  private var completed: [DeliveryLane: Int] = [:]
  private var reserved: [DeliveryLane: UUID] = [:]
  init(captures: [QueuedCapture]) {
    initial = Set(captures.map(\.id))
    // A rate-limited turn might not have been the oldest item. Respect the
    // server's pause across a new pass or relaunch as well.
    let now = Date()
    for row in captures where row.syncBlocked != true && !row.isHeldVoiceDraft {
      guard let deadline = row.retryDeadline, deadline > now else { continue }
      reserved[.capture(row)] = row.id
    }
  }
  func captureHead(_ lane: DeliveryLane, in queue: [QueuedCapture], foreground: Bool) -> QueuedCapture? {
    func eligible(_ row: QueuedCapture) -> Bool {
      !row.isHeldVoiceDraft && row.syncBlocked != true && row.id != deferredUpload
        && !activeCaptures.contains(row.id) && DeliveryLane.capture(row) == lane
    }
    guard let first = queue.first(where: eligible) else { return nil }
    guard let id = reserved[lane], id != first.id,
      let next = queue.first(where: { $0.id == id && eligible($0) }) else { return first }
    if let deadline = first.retryDeadline, deadline > Date() { return first }
    if !foreground && next.retryDeadline == nil { return first }
    return next
  }
  func savedCapture(_ id: UUID, lane: DeliveryLane, in queue: [QueuedCapture], committing: Set<UUID>) {
    reserved[lane] = nil
    guard initial.contains(id) else { completed[lane] = 0; return }
    completed[lane] = min(4, (completed[lane] ?? 0) + 1)
    guard completed[lane] == 4, queue.count > 1,
      let last = queue.last, !initial.contains(last.id) else { return }
    let now = Date()
    guard let fresh = queue.first(where: { row in
      !initial.contains(row.id) && row.id != deferredUpload && !activeCaptures.contains(row.id)
        && !row.isHeldVoiceDraft && row.syncBlocked != true && DeliveryLane.capture(row) == lane
        && row.acknowledgedOriginal == nil && row.frozenBody == nil && row.retryAfter == nil
        && row.importedText != true && row.recoveryCopy != true
    }), !committing.contains(fresh.id), fresh.undoDeadline.map({ $0 <= now }) ?? true else { return }
    reserved[lane] = fresh.id
    completed[lane] = 0
  }
  private var tasks: [DeliveryLane: Work] = [:]
  private var failed: Set<DeliveryLane> = []
  private(set) var stopped = false
  private var reported: Set<DeliveryLane> = []
  private var reconnectHeads: [DeliveryLane: UUID] = [:]
  var hadIssue: Bool { deferredUpload != nil || !reported.isEmpty }
  // At most one timed-out upload steps aside per pass. Its durable order
  // and upload key remain unchanged for the next automatic retry.
  private(set) var deferredUpload: UUID?
  func deferUpload(_ id: UUID) -> Bool {
    guard deferredUpload == nil, !stopped else { return false }
    deferredUpload = id
    return true
  }
  var awaitingReceipt: Set<UUID> = []
  // Adding a photo while a create is in flight can move a note between lanes.
  var activeCaptures: Set<UUID> = []
  var isIdle: Bool { tasks.isEmpty }
  var voiceWork: Work? { tasks[.voice] }
  func canRetry(_ lane: DeliveryLane) -> Bool {
    !stopped && tasks[lane] == nil
  }

  func fail(_ lane: DeliveryLane, reportIssue: Bool = false, stopAll: Bool = false, reconnectHead: UUID? = nil) {
    failed.insert(lane)
    if reportIssue { reported.insert(lane) }
    reconnectHeads[lane] = reconnectHead
    stopped = stopped || stopAll
  }
  func retry(_ lane: DeliveryLane) {
    failed.remove(lane)
    reported.remove(lane)
    reconnectHeads[lane] = nil
  }
  func reconnect(_ lane: DeliveryLane, head: UUID?) {
    // Other lanes may still own this pass. Only release the failed receipt
    // that was waiting for connectivity, never a replacement or blocked item.
    guard let head, canRetry(lane), reconnectHeads[lane] == head else { return }
    retry(lane)
  }

  func start(_ lanes: [DeliveryLane],
    drain: @escaping @MainActor (DeliveryLane, inout [Work]) async -> Void,
    onIdle: @escaping @MainActor () -> Void) -> [Work] {
    guard !stopped else { return [] }
    var started: [Work] = []
    for lane in lanes where canRetry(lane) && !failed.contains(lane) {
      let task = Task { @MainActor in
        var released: [Work] = []
        await drain(lane, &released)
        tasks[lane] = nil
        if isIdle { onIdle() }
        // A note can unblock a citation. Await it for the caller, but let
        // subsequent notes proceed while that conversation is in flight.
        await Self.wait(for: released)
      }
      tasks[lane] = task
      started.append(task)
    }
    return started
  }
  func cancel() {
    stopped = true
    tasks.values.forEach { $0.cancel() }
    tasks.removeAll()
  }
  static func wait(for started: [Work]) async {
    await withTaskCancellationHandler {
      for task in started { await task.value }
    } onCancel: {
      for task in started { task.cancel() }
    }
  }
}
