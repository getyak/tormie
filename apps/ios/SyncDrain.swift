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
