import Foundation
import Observation

/// Month markers and the feed use the same local midnights, including on DST transitions.
struct NoteMonth: Equatable {
  let start: Date
  let boundaries: [Date]
  let offset: Int
  let calendar: Calendar
  var dayCount: Int { boundaries.count - 1 }
  var weekCount: Int { (offset + dayCount + 6) / 7 }

  init(containing date: Date, timeZone: TimeZone = .current) {
    var calendar = Calendar(identifier: .gregorian)
    calendar.timeZone = timeZone
    self.calendar = calendar
    let start = calendar.dateInterval(of: .month, for: date)!.start
    self.start = start
    offset = (calendar.component(.weekday, from: start) + 5) % 7
    let count = calendar.range(of: .day, in: .month, for: start)!.count
    boundaries = (0...count).map { calendar.startOfDay(for: calendar.date(byAdding: .day, value: $0, to: start)!) }
  }

  func day(_ index: Int) -> DateInterval {
    DateInterval(start: boundaries[index], end: boundaries[index + 1])
  }

  // The preview and month share the same Monday-first columns. At month
  // boundaries a preview can include days from the adjacent month.
  func week(containing date: Date) -> Range<Int> {
    let index = calendar.component(.day, from: date) - 1
    let start = index - (offset + index) % 7
    return start..<(start + 7)
  }

  func gridDay(_ index: Int) -> DateInterval {
    if (0..<dayCount).contains(index) { return day(index) }
    let date = calendar.date(byAdding: .day, value: index, to: start)!
    return calendar.dateInterval(of: .day, for: date)!
  }
}

/// A server page is a result set, never the account's accumulated original cache.
@MainActor @Observable final class RecordTagScope {
  private(set) var selectedTag: String?
  private(set) var selectedDay: DateInterval?
  private(set) var kind = NoteMediaKind.all
  private(set) var oldestFirst = false
  var filterCount: Int { (selectedTag == nil ? 0 : 1) + (selectedDay == nil ? 0 : 1) + (kind == .all ? 0 : 1) }
  var isActive: Bool { filterCount > 0 || oldestFirst }
  var scopeKey: String {
    guard isActive else { return "" }
    return [oldestFirst ? "asc" : "desc", kind.rawValue, selectedDay?.start.ISO8601Format() ?? "",
      selectedTag ?? ""].joined(separator: "|")
  }
  var query = ""
  private(set) var snapshot = RecordFeedSnapshot.empty
  private(set) var loading = false
  private(set) var cachedOnly = false
  private(set) var error: String?
  private(set) var nextCursor: String?
  private(set) var total: Int?
  @ObservationIgnored private var owner: WorkspaceIdentity?
  @ObservationIgnored private var client: ServiceClient?
  @ObservationIgnored private var cache: [ServiceRecord] = []
  @ObservationIgnored private var canonicalRecords: [ServiceRecord] = []
  @ObservationIgnored private var hasScopedPages = false
  @ObservationIgnored private var results: [ServiceRecord] = []
  @ObservationIgnored private var loadedQuery: String?
  @ObservationIgnored private var requestID = UUID()
  @ObservationIgnored private var presentationID = UUID()
  @ObservationIgnored private let builder = RecordFeedBuilder()
  @ObservationIgnored var onReplyPage: ((RecordPage) -> Void)?

  func bind(owner: WorkspaceIdentity?, client: ServiceClient?) {
    requestID = UUID(); presentationID = UUID()
    self.owner = owner; self.client = client
    cache = []; canonicalRecords = []; hasScopedPages = false; clear()
  }
  func clear() {
    requestID = UUID(); presentationID = UUID()
    kind = .all; oldestFirst = false
    selectedTag = nil; selectedDay = nil; query = ""; snapshot = .empty
    results = []; loadedQuery = nil; nextCursor = nil; total = nil
    loading = false; cachedOnly = false; error = nil
  }
  func clearFilters() async {
    selectedTag = nil; selectedDay = nil; kind = .all
    await applySelection()
  }
  func setKind(_ next: NoteMediaKind) async {
    guard kind != next else { return }
    kind = next
    await applySelection()
  }
  func setOldestFirst(_ next: Bool) async {
    guard oldestFirst != next else { return }
    oldestFirst = next
    await applySelection()
  }
  private func applySelection() async {
    if filterCount == 0 { query = "" }
    if isActive { await reload() } else { clear() }
  }
  func select(_ tag: String) async {
    guard let value = RecordTags.normalize(tag) else { return }
    selectedTag = value
    await reload()
  }
  func toggleTag(_ tag: String) async {
    guard let value = RecordTags.normalize(tag) else { return }
    if let selectedTag, RecordTags.same(selectedTag, value) {
      await clearTag()
    } else {
      await select(value)
    }
  }
  func clearTag() async {
    selectedTag = nil
    await applySelection()
  }
  func toggleDay(_ day: DateInterval) async {
    await selectDay(selectedDay == day ? nil : day)
  }
  func selectDay(_ day: DateInterval?) async {
    selectedDay = day
    await applySelection()
  }
  func updateCache(_ records: [ServiceRecord], deleting: Set<String> = [],
    restoring: Set<String> = []) async {
    if !isActive && !hasScopedPages {
      // Until a filtered page arrives, both caches can share the original array.
      canonicalRecords = records
      cache = records
      return
    }
    if !isActive, deleting.isEmpty, restoring.isEmpty, records == canonicalRecords { return }
    let ids = Set(records.map(\.id))
    let removed = Set(canonicalRecords.lazy.map(\.id).filter { !ids.contains($0) }).union(deleting)
    canonicalRecords = records
    if hasScopedPages {
      cache = RecordMerge.apply(existing: cache.filter { !removed.contains($0.id) }, incoming: records)
    } else { cache = records }
    guard isActive else { return }
    let tag = selectedTag
    if !deleting.isEmpty || !restoring.isEmpty {
      // A page fetched before this acknowledged mutation cannot replay an old
      // result over the current saved-note state.
      requestID = UUID(); loading = false
    }
    if !cachedOnly {
      let ids = Set(results.map(\.id))
      // Newer sync/edit versions may replace an already-loaded result, but an
      // unrelated cached original cannot turn into another server result page.
      let restored = records.filter {
        restoring.contains($0.id) && !ids.contains($0.id) && matches($0, tag: tag, query: query)
      }
      let removedCount = results.filter { removed.contains($0.id) }.count
      results = RecordMerge.apply(existing: results,
        incoming: records.filter { ids.contains($0.id) } + restored)
      results.removeAll { removed.contains($0.id) }
      if let total { self.total = max(0, total - removedCount + restored.count) }
    }
    await render()
  }
  func reload(pulling: Bool = false) async {
    guard isActive, let owner else { return }
    let tag = selectedTag
    if pulling && loading { return }
    let requested = UUID(); requestID = requested
    let search = query
    let keepVisible = pulling && !cachedOnly && loadedQuery == search
    defer { if isBound(requested, owner: owner, tag: tag, query: search) { loading = false } }
    loading = true; error = nil
    if !keepVisible {
      nextCursor = nil; total = nil; loadedQuery = nil
      results = []; cachedOnly = true; snapshot = .empty
      await render()
    }
    guard requestID == requested else { return }
    guard let client else {
      loading = false; error = "Connect to load all matching notes. Only cached records are shown."
      return
    }
    do {
      let page = try await matchingPage(client, cursor: nil, request: requested)
      guard isCurrent(requested, owner: owner, tag: tag, query: search) else { return }
      guard RecordTags.same(page.tagScope ?? "", tag ?? "") else {
        loading = false; cachedOnly = true
        error = "This service doesn’t support tag filtering yet. Showing cached records only."
        await render()
        return
      }
      if keepVisible, kind == .all, total == page.total,
        (oldestFirst ? snapshot.rows.map(\.record) : results).starts(with: page.records),
        page.nextCursor != nil || results.count == page.records.count { return }
      loadedQuery = search
      results = page.records; nextCursor = page.nextCursor
      total = kind == .all ? page.total : (nextCursor == nil ? results.count : nil)
      hasScopedPages = true
      cache = RecordMerge.apply(existing: cache, incoming: page.records)
      cachedOnly = false; error = nil
      await render()
      guard requestID == requested else { return }
      loading = false
    } catch {
      guard isCurrent(requested, owner: owner, tag: tag, query: search) else { return }
      loading = false; cachedOnly = true; nextCursor = nil; total = nil
      self.error = "Couldn’t load matching notes. Only cached records are shown."
      await render()
    }
  }
  func loadMore() async {
    guard !loading, !cachedOnly, let cursor = nextCursor, isActive,
      let owner, let client else { return }
    let tag = selectedTag
    let requested = requestID, search = query
    defer { if isBound(requested, owner: owner, tag: tag, query: search) { loading = false } }
    loading = true; error = nil
    do {
      let page = try await matchingPage(client, cursor: cursor, request: requested)
      guard isCurrent(requested, owner: owner, tag: tag, query: search) else { return }
      guard RecordTags.same(page.tagScope ?? "", tag ?? "") else {
        loading = false
        error = "This service couldn’t confirm the tag filter. Your loaded results are still here."
        return
      }
      results = RecordMerge.apply(existing: results, incoming: page.records)
      hasScopedPages = true
      cache = RecordMerge.apply(existing: cache, incoming: page.records)
      nextCursor = page.nextCursor
      total = kind == .all ? page.total : (nextCursor == nil ? results.count : nil)
      await render()
      guard requestID == requested else { return }
      loading = false
    } catch {
      guard isCurrent(requested, owner: owner, tag: tag, query: search) else { return }
      loading = false; self.error = "Couldn’t load more records. Your loaded results are still here."
    }
  }
  // The server owns ordering, date and tag bounds. Like search, look ahead
  // across sparse media pages, retaining a real cursor instead of reporting zero.
  private func matchingPage(_ client: ServiceClient, cursor: String?, request: UUID) async throws -> RecordPage {
    var position = cursor
    var visited = Set<String>()
    var remainingLookahead = 2
    if let cursor { visited.insert(cursor) }
    while true {
      try Task.checkCancellation()
      guard request == requestID else { throw CancellationError() }
      var page = try await client.records(cursor: position, query: query, tag: selectedTag,
        day: selectedDay, oldestFirst: oldestFirst)
      try Task.checkCancellation()
      guard request == requestID else { throw CancellationError() }
      guard RecordTags.same(page.tagScope ?? "", selectedTag ?? "") else { return page }
      if let next = page.nextCursor, !visited.insert(next).inserted { throw WorkspaceError.invalidSyncCursor }
      if kind != .all { page.records = page.records.filter(kind.matches) }
      if !page.records.isEmpty || page.nextCursor == nil || remainingLookahead == 0 {
        onReplyPage?(page)
        return page
      }
      remainingLookahead -= 1
      position = page.nextCursor
    }
  }
  private func isCurrent(_ requested: UUID, owner: WorkspaceIdentity, tag: String?, query: String) -> Bool {
    isBound(requested, owner: owner, tag: tag, query: query) && !Task.isCancelled
  }
  private func isBound(_ requested: UUID, owner: WorkspaceIdentity, tag: String?, query: String) -> Bool {
    requestID == requested && self.owner == owner && RecordTags.same(selectedTag ?? "", tag ?? "")
      && RecordTags.same(self.query, query)
  }
  // Pending changes shadow the saved row even when the new body no longer
  // satisfies this scope. Keep server paging and totals independent.
  func rows(including local: [ServiceRecord], replacing ids: Set<String>) -> [RecordCardItem] {
    let visible = local.filter { matches($0, tag: selectedTag, query: query) }
    return snapshot.rows(including: visible.map(RecordCardItem.init), replacingWithLocal: ids, oldestFirst: oldestFirst)
  }
  private func matches(_ record: ServiceRecord, tag: String?, query: String) -> Bool {
    guard kind.matches(record) else { return false }
    if let day = selectedDay {
      guard let date = RecordTimestamp.date(record.capturedAt), date >= day.start, date < day.end else { return false }
    }
    if tag == nil && query.isEmpty { return true }
    var tags = (record.tags ?? []).compactMap(RecordTags.normalize)
    if record.meta?.source != "flomo" { tags += RecordTags.spans(record.text, catalog: tags).map(\.tag) }
    if let tag, !tags.contains(where: { RecordTags.contains($0, in: tag) }) { return false }
    return query.isEmpty || record.text.localizedCaseInsensitiveContains(query)
      || tags.contains(where: { $0.localizedCaseInsensitiveContains(query) })
  }
  private func render() async {
    guard let owner, isActive else { return }
    let tag = selectedTag
    let requested = UUID(); presentationID = requested
    let search = query
    let values = (cachedOnly ? cache : results).filter { matches($0, tag: tag, query: search) }
    let prepared = await builder.merge(existing: [], incoming: values, deleting: [], identity: owner)
    guard presentationID == requested, self.owner == owner,
      RecordTags.same(selectedTag ?? "", tag ?? ""), RecordTags.same(query, search) else { return }
    let next = oldestFirst
      ? RecordFeedSnapshot(identity: owner, rows: Array(prepared.snapshot.rows.reversed()))
      : prepared.snapshot
    if snapshot != next { snapshot = next }
  }
}
