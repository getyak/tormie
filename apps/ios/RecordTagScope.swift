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
}

/// A server page is a result set, never the account's accumulated original cache.
@MainActor @Observable final class RecordTagScope {
  private(set) var selectedTag: String?
  private(set) var selectedDay: DateInterval?
  var isActive: Bool { selectedTag != nil || selectedDay != nil }
  var scopeKey: String { (selectedTag ?? "") + (selectedDay.map { " " + $0.start.ISO8601Format() } ?? "") }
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
    selectedTag = nil; selectedDay = nil; query = ""; snapshot = .empty
    results = []; loadedQuery = nil; nextCursor = nil; total = nil
    loading = false; cachedOnly = false; error = nil
  }
  func select(_ tag: String) async {
    guard let value = RecordTags.normalize(tag) else { return }
    selectedTag = value
    await reload()
  }
  func selectDay(_ day: DateInterval?) async {
    selectedDay = day
    if isActive { await reload() } else { clear() }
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
      let page = try await client.records(query: search, tag: tag, day: selectedDay)
      guard isCurrent(requested, owner: owner, tag: tag, query: search) else { return }
      guard RecordTags.same(page.tagScope ?? "", tag ?? "") else {
        loading = false; cachedOnly = true
        error = "This service doesn’t support tag filtering yet. Showing cached records only."
        await render()
        return
      }
      onReplyPage?(page)
      if keepVisible, total == page.total, results.starts(with: page.records),
        page.nextCursor != nil || results.count == page.records.count { return }
      loadedQuery = search
      results = page.records; total = page.total; nextCursor = page.nextCursor
      hasScopedPages = true
      cache = RecordMerge.apply(existing: cache, incoming: page.records)
      cachedOnly = false; error = nil
      await render()
      guard requestID == requested else { return }
      loading = false
    } catch {
      guard isCurrent(requested, owner: owner, tag: tag, query: search) else { return }
      loading = false; cachedOnly = true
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
      let page = try await client.records(cursor: cursor, query: search, tag: tag, day: selectedDay)
      guard isCurrent(requested, owner: owner, tag: tag, query: search) else { return }
      guard RecordTags.same(page.tagScope ?? "", tag ?? "") else {
        loading = false
        error = "This service couldn’t confirm the tag filter. Your loaded results are still here."
        return
      }
      onReplyPage?(page)
      results = RecordMerge.apply(existing: results, incoming: page.records)
      hasScopedPages = true
      cache = RecordMerge.apply(existing: cache, incoming: page.records)
      total = page.total; nextCursor = page.nextCursor
      await render()
      guard requestID == requested else { return }
      loading = false
    } catch {
      guard isCurrent(requested, owner: owner, tag: tag, query: search) else { return }
      loading = false; self.error = "Couldn’t load more records. Your loaded results are still here."
    }
  }
  private func isCurrent(_ requested: UUID, owner: WorkspaceIdentity, tag: String?, query: String) -> Bool {
    isBound(requested, owner: owner, tag: tag, query: query) && !Task.isCancelled
  }
  private func isBound(_ requested: UUID, owner: WorkspaceIdentity, tag: String?, query: String) -> Bool {
    requestID == requested && self.owner == owner && RecordTags.same(selectedTag ?? "", tag ?? "")
      && RecordTags.same(self.query, query)
  }
  private func matches(_ record: ServiceRecord, tag: String?, query: String) -> Bool {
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
    if snapshot != prepared.snapshot { snapshot = prepared.snapshot }
  }
}
