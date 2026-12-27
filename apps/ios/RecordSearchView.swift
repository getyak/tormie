import SwiftUI
import UIKit

private struct NoteSearchRequest: Hashable, Sendable {
  let query: String
  let filter: RecordSearchFilter
  var isIdle: Bool { query.isEmpty && !filter.isActive }

  static func == (lhs: Self, rhs: Self) -> Bool {
    lhs.filter.kind == rhs.filter.kind && lhs.filter.age == rhs.filter.age
      && lhs.filter.day == rhs.filter.day && lhs.filter.oldestFirst == rhs.filter.oldestFirst
      && RecordTags.same(lhs.filter.tag ?? "", rhs.filter.tag ?? "")
      && RecordTags.same(lhs.query, rhs.query)
  }

  func hash(into hasher: inout Hasher) {
    hasher.combine(filter.kind)
    hasher.combine(filter.age)
    hasher.combine(filter.day)
    hasher.combine(filter.oldestFirst)
    hasher.combine(Data((filter.tag ?? "").utf8))
    hasher.combine(Data(query.utf8))
  }
}

private struct NoteSearchSelection: Hashable {
  let record: ServiceRecord
  static func == (lhs: Self, rhs: Self) -> Bool { lhs.record.id == rhs.record.id }
  func hash(into hasher: inout Hasher) { hasher.combine(record.id) }
}

@MainActor private func searchSystemNotes(in store: WorkspaceStore) -> [ServiceRecord] {
  let bridge = SystemCaptureBridge.shared
  guard let owner = store.identity, bridge.context?.account.key == owner.storageKey else { return [] }
  return bridge.pending.compactMap(\.localRecord)
}

struct LiveSearch: View {
  @Environment(\.interfaceLanguage) private var language
  let store: WorkspaceStore
  let epoch: UUID?
  enum Destination {
    case browse(onReference: (ServiceRecord) -> Void)
    case choose(onSelect: (ServiceRecord) -> Void)
  }

  let destination: Destination
  var onSearchQuestionSent: () -> Void = {}
  @Environment(\.dismiss) private var dismiss
  @Environment(\.calendar) private var calendar
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @Environment(\.timeZone) private var timeZone
  @Environment(\.dynamicTypeSize) private var typeSize
  @FocusState private var searchFocused: Bool
  @State private var query = ""
  @State private var questionSeed: NoteResearchScope?
  @State private var filter = RecordSearchFilter()
  @State private var initializedScope = false
  @State private var showingFilters = false
  @State private var selected: NoteSearchSelection?
  @State private var recentRemote: [String: ServiceRecord] = [:]
  @State private var queuedDuringSearch: Set<String> = []
  @State private var initialVersions: [String: Int] = [:]
  @State private var local: [ServiceRecord] = []
  @State private var pages = RecordSearchPages()
  @State private var activeRequest: NoteSearchRequest?
  @State private var requestID = UUID()
  @State private var waitingForRemote = false
  @State private var remoteIssue = false
  @State private var reloadRevision = 0
  @State private var moreRequest: PageRequest?
  @State private var submitCount = 0

  private var ownsSearch: Bool { epoch != nil && store.connectionOwnerEpoch == epoch }
  private var choosingSource: Bool { if case .choose = destination { true } else { false } }
  private func showsRecord(_ record: ServiceRecord) -> Bool {
    !store.searchDeletedRecordIDs.contains(record.id) && (!choosingSource || record.version > 0)
  }
  private var request: NoteSearchRequest { NoteSearchRequest(query: RecordSearchHit.query(query), filter: filter) }
  private var visibleTag: String? { store.recordTagScope.selectedTag }
  private var queuedRecords: [ServiceRecord] {
    RecordMerge.apply(existing: searchSystemNotes(in: store), incoming: store.searchPendingCaptures.map(\.localRecord))
  }
  private var searchCalendar: Calendar {
    var copy = calendar
    copy.timeZone = timeZone
    return copy
  }
  private var optionsCount: Int { filter.conditions.count }

  var body: some View {
    NavigationStack {
      if ownsSearch {
        VStack(spacing: 0) {
          searchBar
          content
        }
        .background(notesCanvas)
        .toolbar(.hidden, for: .navigationBar)
        .sheet(isPresented: $showingFilters) {
          RecordSearchFilters(filter: $filter, currentTag: visibleTag)
        }
        .navigationDestination(item: $questionSeed) { seed in
          if let epoch {
            if store.separateNoteResearchAvailable {
              NoteResearchConversation(store: store, epoch: epoch, scope: seed,
                restored: store.restoredNoteResearch(scope: seed, epoch: epoch))
            } else {
              NoteSearchQuestion(store: store, epoch: epoch, question: seed.question, onSent: onSearchQuestionSent)
            }
          }
        }
        .navigationDestination(item: $selected) { selection in
          if case .browse(let onReference) = destination {
            RecordSearchReader(store: store, epoch: epoch, snapshot: selection.record, onReference: onReference,
              onTag: { tag in filter.tag = tag; selected = nil }, searchTerm: request.query)
          }
        }
      }
    }
    .onAppear {
      if !initializedScope {
        filter.tag = visibleTag
        if !choosingSource {
          filter.day = store.recordTagScope.selectedDay
          filter.kind = store.recordTagScope.kind
          filter.oldestFirst = store.recordTagScope.oldestFirst
        }
        initializedScope = true
      }
      queuedDuringSearch.formUnion(queuedRecords.map(\.id))
      searchFocused = true
    }
    .onChange(of: queuedRecords.map(\.id)) { previous, next in
      queuedDuringSearch.formUnion(previous)
      queuedDuringSearch.formUnion(next)
    }
    .onChange(of: store.connectionOwnerEpoch) { _, _ in if !ownsSearch { dismiss() } }
    .task { await loadRecentlyOpened() }
    .task(id: SearchTaskKey(request: request, reload: reloadRevision)) {
      await run(request)
    }
    .task(id: PageTaskKey(search: request, page: moreRequest)) {
      guard let moreRequest, let cursor = pages.cursor, current(moreRequest.search, id: moreRequest.searchID),
        !waitingForRemote else { return }
      await load(moreRequest.search, id: moreRequest.searchID, cursor: cursor)
    }
  }

  private struct PageRequest: Hashable {
    let search: NoteSearchRequest
    let searchID: UUID
    let id = UUID()
  }

  private struct PageTaskKey: Hashable {
    let search: NoteSearchRequest
    let page: PageRequest?
  }

  private struct SearchTaskKey: Hashable {
    let request: NoteSearchRequest
    let reload: Int
  }

  private var searchBar: some View {
    VStack(alignment: .leading, spacing: 8) {
      if typeSize >= .xxLarge {
        HStack {
          closeSearch
          Spacer()
          filterButton
        }
        searchField
      } else {
        HStack(spacing: 10) {
          closeSearch
          searchField
          filterButton
        }
      }
      if filter.isActive { RecordSearchFilterBar(filter: $filter) }
      if !choosingSource, !request.query.isEmpty, store.noteResearchAvailable { askButton }
    }.padding(.horizontal, 16).padding(.top, 14)
  }

  // An icon-only system glass button can measure 43 pt with the filter symbol.
  private struct SearchControlStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
      configuration.label.font(.body.weight(.medium))
        .frame(minWidth: 46, minHeight: 46).contentShape(Rectangle())
        .opacity(configuration.isPressed ? 0.7 : 1)
        .glassEffect(.regular.interactive(), in: .capsule)
    }
  }

  private var closeSearch: some View {
    WorkspaceCloseButton { dismiss() }
      .buttonStyle(SearchControlStyle()).foregroundStyle(liveGreen)
      .accessibilityIdentifier("record-search-done")
  }

  private var searchField: some View {
    TormieSearchField(prompt: language.text(.iosSearch), query: $query, identifier: "record-search-query",
      focused: $searchFocused, clearIdentifier: "record-search-clear")
      .onSubmit {
        let term = request.query
        searchFocused = false
        submitCount += 1
        Task { await store.rememberSearch(query: term, epoch: epoch) }
      }
  }

  private var filterButton: some View {
    Button {
      searchFocused = false
      showingFilters = true
    } label: {
      HStack(spacing: 4) {
        Image(systemName: "line.3.horizontal.decrease")
        if optionsCount > 0 { Text("\(optionsCount)").monospacedDigit() }
      }.padding(.horizontal, optionsCount > 0 ? 12 : 0)
    }.buttonStyle(SearchControlStyle())
      .foregroundStyle(filter.isActive ? liveGreen : liveInk)
      .accessibilityLabel(language.text(.notesFilter))
      .accessibilityValue(optionsCount == 0 ? "" : language.text(.iosFilterActive).replacingOccurrences(of: "{count}", with: "\(optionsCount)"))
      .accessibilityIdentifier("record-search-filters")
  }

  private var askButton: some View {
    Button {
      searchFocused = false
      let kind: String? = switch request.filter.kind {
      case .all: nil
      case .text: "text"
      case .photo: "image"
      case .audio: "audio"
      case .video: "video"
      }
      questionSeed = NoteResearchScope(q: request.query, tag: request.filter.tag,
        capturedFrom: (request.filter.day?.start ?? request.filter.cutoff(in: searchCalendar))?.ISO8601Format(), kind: kind,
        capturedBefore: request.filter.day?.end.ISO8601Format())
    } label: {
      Label(language.text(.notesAskAI), systemImage: "sparkles")
        .font(.subheadline.weight(.semibold)).frame(minHeight: 44)
        .frame(maxWidth: .infinity).contentShape(Rectangle())
    }.buttonStyle(.plain).foregroundStyle(liveGreen)
      .accessibilityIdentifier("record-search-ask-ai")
  }

  private var content: some View {
    ScrollViewReader { proxy in
      ScrollView {
        LazyVStack(alignment: .leading, spacing: 0) {
          Color.clear.frame(height: 0).id("search-top").accessibilityHidden(true)
          if request.isIdle {
            recents
          } else if activeRequest == request {
            searchResults
          } else {
            progress
          }
        }.padding(.horizontal, 20).padding(.vertical, 12)
      }
      .scrollDismissesKeyboard(.interactively)
      .defaultScrollAnchor(.top)
      .id(request)
      .accessibilityIdentifier("record-search-results")
      .onChange(of: submitCount) { _, _ in
        withAnimation(reduceMotion ? nil : .smooth(duration: 0.25)) { proxy.scrollTo("search-top", anchor: .top) }
      }
    }
  }

  /// Tags from the newest notes first, so a search can start from what the
  /// person just wrote instead of typing a tag out by hand.
  private var recentTags: [String] {
    var seen: Set<Data> = []
    var values: [String] = []
    let records = RecordSearchResults.effective(cached: store.records, pending: queuedRecords).filter(showsRecord).map {
      (record: $0, date: RecordTimestamp.date($0.capturedAt) ?? .distantPast)
    }.sorted { $0.date > $1.date }
    for entry in records.prefix(100) {
      let record = entry.record
      for tag in record.tags ?? RecordTags.spans(record.text).map(\.tag) {
        guard let value = RecordTags.normalize(tag), seen.insert(Data(value.utf8)).inserted else { continue }
        values.append(value)
        if values.count == 8 { return values }
      }
    }
    return values
  }

  @ViewBuilder private var recents: some View {
    let records = recentlyOpened
    let queries = store.searchHistory.queries
    let tags = recentTags
    if !tags.isEmpty {
      sectionTitle(language.text(.iosRecentTags))
      ScrollView(.horizontal, showsIndicators: false) {
        HStack(spacing: 8) {
          ForEach(tags.indices, id: \.self) { index in
            let tag = tags[index]
            Button { searchFocused = false; filter.tag = tag } label: {
              Text(tag).font(.subheadline.weight(.medium)).foregroundStyle(liveGreen)
                .padding(.horizontal, 12).frame(minHeight: 36)
                .background(liveGreen.opacity(0.09), in: Capsule())
                .frame(minWidth: 44, minHeight: 44).contentShape(Rectangle())
            }.buttonStyle(.plain)
              .accessibilityLabel(language.text(.iosSearchFilterBy).replacingOccurrences(of: "{tag}", with: tag))
              .accessibilityIdentifier("record-search-recent-tag-" + tag)
          }
        }.padding(.vertical, 2)
      }.scrollClipDisabled().padding(.bottom, 6)
    }
    if !records.isEmpty || !queries.isEmpty {
      HStack {
        Text(records.isEmpty ? language.text(.iosRecentSearches) : language.text(.iosRecentOpened)).font(.subheadline.weight(.semibold))
          .accessibilityAddTraits(.isHeader)
        Spacer()
        Button {
          recentRemote = [:]
          Task { await store.clearSearchHistory(epoch: epoch) }
        } label: {
          Image(systemName: "trash").frame(width: 44, height: 44).contentShape(Rectangle())
        }.buttonStyle(.plain).foregroundStyle(.secondary)
          .accessibilityLabel(language.text(.iosSearchClearHistory)).accessibilityIdentifier("record-search-clear-history")
      }
      ForEach(records) { record in hitRow(record, query: "") }
      if !records.isEmpty && !queries.isEmpty { sectionTitle(language.text(.iosRecentSearches)) }
      ForEach(queries, id: \.self) { term in
        Button {
          query = term
          searchFocused = true
        } label: {
          HStack(spacing: 12) {
            Image(systemName: "clock").foregroundStyle(.secondary).accessibilityHidden(true)
            Text(term).lineLimit(2).foregroundStyle(.primary)
            Spacer()
            Image(systemName: "arrow.up.left").font(.caption).foregroundStyle(.secondary).accessibilityHidden(true)
          }.frame(minHeight: 44).contentShape(Rectangle())
        }.buttonStyle(.plain)
        Divider().padding(.leading, 26).accessibilityHidden(true)
      }
    } else if tags.isEmpty {
      searchState(language.text(.iosSearchEmptyHint), symbol: "text.magnifyingglass")
    }
  }

  private var recentlyOpened: [ServiceRecord] {
    let ids = store.searchHistory.openedIDs
    guard !ids.isEmpty else { return [] }
    let owned = RecordSearchResults.effective(cached: store.records, pending: queuedRecords)
      .filter { ids.contains($0.id) }
    let recent = ids.compactMap { id in owned.first { $0.id == id } ?? recentRemote[id] }
    return recent.filter(showsRecord)
  }

  @ViewBuilder private var searchResults: some View {
    let matches = currentMatches
    let provisional = (remoteIssue || waitingForRemote) && pages.records.isEmpty
    let incomplete = waitingForRemote || remoteIssue || pages.cursor != nil
    let count = language.text(matches.count == 1 ? .iosResultOne : .iosResultMany)
      .replacingOccurrences(of: "{count}", with: matches.count.formatted())
    let title = provisional ? language.text(.iosSearchOnDevice) : (incomplete ? language.text(.iosSearchMatches) : count)
    if !matches.isEmpty {
      HStack {
        sectionTitle(title)
        Spacer()
        if waitingForRemote { ProgressView().controlSize(.small).accessibilityLabel(language.text(.iosSearchSearchingMore)) }
      }
      ForEach(matches) { record in hitRow(record, query: request.query) }
    }
    if remoteIssue {
      if pages.records.isEmpty {
        if matches.isEmpty {
          searchState(language.text(.iosSearchCachedEmpty), symbol: "magnifyingglass",
            detail: language.text(.iosSearchCachedOnly))
            .accessibilityIdentifier("record-search-cached-empty")
        } else {
          Text(language.text(.iosSearchCachedOnly)).font(.footnote).foregroundStyle(.secondary)
            .fixedSize(horizontal: false, vertical: true).padding(.top, 10)
        }
      }
      WorkspaceRetryControl(title: language.text(matches.isEmpty || !pages.records.isEmpty ? .iosSearchRetry : .iosSearchAll), symbol: "icloud.slash") {
        if pages.cursor != nil { requestMore() } else { reloadRevision += 1 }
      }.accessibilityIdentifier("record-search-retry").padding(.vertical, 5)
    } else if waitingForRemote && matches.isEmpty {
      progress
    } else if !waitingForRemote, pages.cursor != nil {
      WorkspaceRetryControl(title: matches.isEmpty ? language.text(.notesKeepSearching) : language.text(.iosSearchMore), symbol: "arrow.down") {
        requestMore()
      }.accessibilityIdentifier("record-search-more").padding(.vertical, 5)
    } else if matches.isEmpty {
      searchState(language.text(.iosSearchNoMatches), symbol: "magnifyingglass",
        detail: language.text(filter.isActive ? .iosSearchTryDifferent : .iosSearchTryShorter))
      if filter.isActive {
        WorkspaceRetryControl(title: language.text(.iosSearchClearFilters), symbol: "line.3.horizontal.decrease") { filter = .init() }
          .frame(maxWidth: .infinity)
      }
    }
  }

  private func requestMore() {
    moreRequest = PageRequest(search: request, searchID: requestID)
  }

  private var currentMatches: [ServiceRecord] {
    // Cached results are provisional until the first complete remote pass.
    let remote = pages.records
    let fallback = remote.isEmpty && (waitingForRemote || remoteIssue)
    let synced = fallback ? (filter.oldestFirst ? Array(local.reversed()) : local) : remote
    return RecordSearchResults.resolve(matches: synced, cached: store.records, pending: queuedRecords,
      initialVersions: initialVersions, seenPending: queuedDuringSearch, query: request.query, filter: filter,
      cutoff: filter.cutoff(in: searchCalendar), deleted: store.searchDeletedRecordIDs, choosingSource: choosingSource)
  }

  private func hitRow(_ record: ServiceRecord, query: String) -> some View {
    let hit = RecordSearchHit(record, query: query)
    return VStack(spacing: 0) {
      Button {
        guard ownsSearch, showsRecord(record) else { return }
        searchFocused = false
        switch destination {
        case .browse:
          if record.version > 0 { recentRemote[record.id] = record }
          selected = NoteSearchSelection(record: record)
          Task { await store.rememberSearch(query: query, openedID: record.id, epoch: epoch) }
        case .choose(let onSelect):
          guard !queuedRecords.contains(where: { $0.id == record.id }) else { return }
          Task { await store.rememberSearch(query: query, epoch: epoch) }
          onSelect(record)
        }
      } label: {
        RecordSearchRow(hit: hit, query: query)
      }.buttonStyle(.plain)
        .accessibilityHint(language.text(choosingSource ? .iosSearchSelectNote : .iosSearchOpenNote))
        .accessibilityIdentifier("record-search-hit-" + record.id)
      Divider().padding(.leading, 44).accessibilityHidden(true)
    }
  }

  private func sectionTitle(_ title: String) -> some View {
    Text(title).font(.subheadline.weight(.semibold)).foregroundStyle(liveReadingAnnotation)
      .padding(.vertical, 12).accessibilityAddTraits(.isHeader)
  }

  private func searchState(_ title: String, symbol: String, detail: String? = nil) -> some View {
    VStack(spacing: 8) {
      Image(systemName: symbol).font(.title2).foregroundStyle(liveGreen).accessibilityHidden(true)
      Text(title).font(.subheadline.weight(.medium)).foregroundStyle(liveInk)
      if let detail { Text(detail).font(.footnote).foregroundStyle(.secondary) }
    }.multilineTextAlignment(.center).frame(maxWidth: .infinity).padding(.top, 32).padding(.bottom, 8)
      .accessibilityElement(children: .combine)
  }

  private var progress: some View {
    ProgressView().frame(maxWidth: .infinity).padding(.vertical, 32).accessibilityLabel(language.text(.chatToolSearchingNotes))
  }

  private func loadRecentlyOpened() async {
    guard ownsSearch, !store.networkPathOffline else { return }
    let alreadyCached = Set(store.records.map(\.id) + queuedRecords.map(\.id))
    for id in store.searchHistory.openedIDs where !alreadyCached.contains(id) && !store.searchDeletedRecordIDs.contains(id) {
      guard !Task.isCancelled, ownsSearch, store.searchHistory.openedIDs.contains(id) else { return }
      guard let detail = try? await store.readRecordForDisplay(id, epoch: epoch), detail.record.id == id else { continue }
      guard !Task.isCancelled, ownsSearch, store.searchHistory.openedIDs.contains(id) else { return }
      recentRemote[id] = detail.record
    }
  }

  private func run(_ next: NoteSearchRequest) async {
    guard ownsSearch, !Task.isCancelled else { return }
    let id = UUID()
    requestID = id
    activeRequest = next
    local = []
    pages = RecordSearchPages()
    waitingForRemote = !next.isIdle
    remoteIssue = false
    guard !next.isIdle else { return }
    let cached = store.records
    initialVersions = Dictionary(cached.map { ($0.id, $0.version) }, uniquingKeysWith: max)
    let deleted = store.searchDeletedRecordIDs
    let cutoff = next.filter.cutoff(in: searchCalendar)
    let matches = await Self.matchCache(cached, next, cutoff, deleted)
    guard current(next, id: id) else { return }
    local = matches
    do { try await Task.sleep(for: .milliseconds(180)) } catch { return }
    await load(next, id: id, cursor: nil)
  }

  private nonisolated static func matchCache(_ records: [ServiceRecord], _ key: NoteSearchRequest,
    _ cutoff: Date?, _ deleted: Set<String>) async -> [ServiceRecord] {
    RecordSearchHit.local(records, query: key.query, filter: key.filter, cutoff: cutoff, excluding: deleted)
  }

  private func current(_ next: NoteSearchRequest, id: UUID) -> Bool {
    !Task.isCancelled && ownsSearch && request == next && requestID == id
  }

  private func load(_ next: NoteSearchRequest, id: UUID, cursor: String?) async {
    guard current(next, id: id) else { return }
    waitingForRemote = true
    remoteIssue = false
    defer {
      if requestID == id, ownsSearch { waitingForRemote = false }
    }
    guard let client = store.client else { remoteIssue = true; return }
    let cutoff = next.filter.cutoff(in: searchCalendar)
    var position = cursor
    // Look through a few pages when an attachment filter is sparse. Leave the
    // remaining cursor available for the person to continue the search.
    for _ in 0..<3 {
      do {
        let previousCount = pages.records.count
        let page = try await client.records(cursor: position, query: next.query, tag: next.filter.tag,
          day: next.filter.day, oldestFirst: next.filter.oldestFirst, includeReplies: false, timeout: 8)
        guard current(next, id: id) else { return }
        try pages.append(page, filter: next.filter, cutoff: cutoff)
        guard pages.records.count == previousCount, let more = pages.cursor else { return }
        position = more
      } catch {
        if current(next, id: id) { remoteIssue = true }
        return
      }
    }
  }
}

private struct NoteResearchConversation: View {
  let store: WorkspaceStore
  let epoch: UUID
  @Environment(\.interfaceLanguage) private var language
  @State private var research: NoteResearchSession
  @State private var draft: String
  @State private var messages: [ServiceMessage] = []
  @State private var run: ServiceRun?
  @State private var source: SourceReference?
  @State private var sending = false
  @State private var updating = false
  @State private var sendIssue: String?
  @State private var readIssue: String?
  @State private var updateRevision = 0
  @State private var submitOnEntry: Bool
  let scope: NoteResearchScope
  let initialQuery: String

  init(store: WorkspaceStore, epoch: UUID, scope: NoteResearchScope, restored: NoteResearchSession?) {
    self.store = store
    self.epoch = epoch
    self.scope = scope
    let capabilities = store.config?.capabilities
    let query = scope.researchText(verbatim: capabilities?.scopedNoteResearchSessions == true &&
      capabilities?.verbatimNoteResearch == true)
    self.initialQuery = query
    self._research = State(initialValue: restored ?? NoteResearchSession(id: UUID(), keyword: scope.q, scope: scope))
    self._draft = State(initialValue: restored?.pending?.text ?? (restored == nil ? query : ""))
    self._submitOnEntry = State(initialValue: restored == nil)
  }

  private var ownsResearch: Bool { store.connectionOwnerEpoch == epoch }
  private var awaitingReply: Bool {
    guard let id = research.runID else { return false }
    return run?.id != id || ["pending", "running", "awaiting_approval", "waiting_for_agent"].contains(run?.status ?? "")
  }
  private func canSubmit(_ text: String) -> Bool {
    ownsResearch && !sending && !awaitingReply && store.aiProcessingAllowed && store.separateNoteResearchAvailable
      && !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
  }
  private var canSend: Bool { canSubmit(draft) }
  private func hasLaterUserMessage(after message: ServiceMessage) -> Bool {
    guard let index = messages.firstIndex(where: { $0.id == message.id }) else { return false }
    return messages[(index + 1)...].contains { $0.role == "user" }
  }

  var body: some View {
    Group {
      if ownsResearch {
        Form {
          ForEach(messages) { message in
            Section(message.role == "user" ? language.text(.iosResearchYou) : "Tormie") {
              if message.role == "user" {
                Text(message.text).textSelection(.enabled)
              } else {
                AssistantMarkdown(text: message.text, sources: message.inlineCitationSources, onSource: { source = $0 })
                if message.answerView != nil {
                  AnswerView(message: message, onSource: { source = $0 }, draft: $draft,
                    onReply: { await submit($0) }, settled: hasLaterUserMessage(after: message)).id(message.id)
                }
                ForEach(message.replySourceList.filter { !message.answerViewHandles.contains($0.citationKey) }) { reference in
                  Button { source = reference } label: {
                    ReferencePreviewContent(store: store, reference: reference)
                  }.buttonStyle(.plain)
                    .accessibilityLabel(language.text(.iosResearchOpenSource).replacingOccurrences(of: "{version}", with: "\(reference.version)"))
                }
              }
            }
          }
          if awaitingReply {
            Section {
              if updating { ProgressView(language.text(.iosResearchProgress)) }
              else { Button(language.text(.iosResearchCheck)) { updateRevision += 1 } }
            }
          }
          if let run, run.status == "failed" || run.status == "cancelled" {
            Section { Text(run.error?.message ?? language.text(.iosResearchNoReply)).foregroundStyle(.secondary) }
          }
          if run?.status == "complete", let coverage = run?.analysisCoverage {
            Section {
              Text(language.text(.iosResearchReviewed)
                .replacingOccurrences(of: "{inspected}", with: "\(coverage.inspectedRecords)")
                .replacingOccurrences(of: "{matched}", with: "\(coverage.matchedRecords)"))
              if let supplied = coverage.suppliedRecords {
                Text(language.text(.iosResearchIncluded).replacingOccurrences(of: "{count}", with: "\(supplied)"))
              }
            }.font(.footnote).foregroundStyle(.secondary)
          }
          Section {
            TextField(messages.isEmpty ? language.text(.iosResearchAsk) : language.text(.iosResearchFollowUp), text: $draft, axis: .vertical)
              .lineLimit(3...8)
              .disabled(sending || research.pending != nil)
              .accessibilityIdentifier("record-search-ai-question")
          } footer: {
            Text(language.text(.iosResearchStays))
          }
          if !store.aiProcessingAllowed {
            Section {
              NavigationLink(language.text(.iosCaptureReviewProcessing)) {
                PrivacyAccountSettings(store: store, processingOnly: true, showsDone: false)
              }.accessibilityIdentifier("record-search-ai-privacy")
            }
          }
          if let sendIssue { Section { Text(language.workspaceMessageText(sendIssue)).foregroundStyle(.secondary) } }
          if let readIssue {
            Section {
              Text(language.workspaceMessageText(readIssue)).foregroundStyle(.secondary)
              if !awaitingReply { Button(language.text(.iosResearchRefresh)) { updateRevision += 1 } }
            }
          }
          if research.conversationID != nil, research.pending == nil, !awaitingReply {
            Section {
              Button(language.text(.iosResearchNew)) {
                research = NoteResearchSession(id: UUID(), keyword: scope.q, scope: scope)
                draft = initialQuery
                messages = []
                run = nil
                readIssue = nil
                sendIssue = nil
                updateRevision += 1
              }
            }
          }
        }
        .sheet(item: $source) { reference in
          LiveSourceSheet(store: store, source: reference, presentedFromChat: true)
        }
      }
    }
    .navigationTitle(language.text(.notesInquiry))
    .navigationBarTitleDisplayMode(.inline)
    .toolbar(.visible, for: .navigationBar)
    .navigationBarBackButtonHidden(sending)
    .interactiveDismissDisabled(sending)
    .toolbar {
      ToolbarItem(placement: .confirmationAction) {
        Button(research.pending == nil ? language.text(.chatSend) : language.text(.iosResearchRetrySend)) { Task { await submit() } }
          .disabled(!canSend).accessibilityIdentifier("record-search-ai-send")
      }
    }
    .task {
      guard submitOnEntry else { return }
      submitOnEntry = false
      await submit()
    }
    .task(id: updateRevision) { await readConversation() }
  }

  @discardableResult private func submit(_ chosen: String? = nil) async -> Bool {
    let text = chosen ?? draft
    guard canSubmit(text) else { return false }
    sending = true
    sendIssue = nil
    defer { sending = false }
    do {
      research = try await store.submitNoteResearch(research, text: text, epoch: epoch)
      if chosen == nil { draft = "" }
      updateRevision += 1
      return true
    } catch is CancellationError {
      return false
    } catch {
      guard ownsResearch else { return false }
      if let saved = store.restoredNoteResearch(scope: scope, epoch: epoch), saved.id == research.id {
        research = saved
      }
      sendIssue = error.localizedDescription
      return false
    }
  }

  private func readConversation() async {
    let current = research
    guard current.conversationID != nil, ownsResearch else { return }
    updating = true
    readIssue = nil
    defer { if research.id == current.id, !Task.isCancelled { updating = false } }
    func stillCurrent() -> Bool {
      !Task.isCancelled && ownsResearch && research.id == current.id && research.runID == current.runID
    }
    do {
      let page = try await store.noteResearchPage(current, epoch: epoch)
      guard stillCurrent() else { return }
      messages = page.messages
      run = page.runs?.first { $0.id == current.runID }
      for _ in 0..<35 where awaitingReply {
        try await Task.sleep(for: .seconds(2))
        let latest = try await store.noteResearchRun(current, epoch: epoch)
        guard stillCurrent() else { return }
        if latest.status == "complete" {
          let final = try await store.noteResearchPage(current, epoch: epoch)
          guard stillCurrent() else { return }
          guard final.messages.contains(where: { $0.id == latest.messageID && $0.role == "assistant" }) else {
            throw WorkspaceError.invalidResponse
          }
          messages = final.messages
        }
        run = latest
      }
    } catch is CancellationError {
      return
    } catch {
      guard stillCurrent() else { return }
      readIssue = error.localizedDescription
    }
  }
}

private struct NoteSearchQuestion: View {
  let store: WorkspaceStore
  let epoch: UUID
  @Environment(\.interfaceLanguage) private var language
  @State var question: String
  let onSent: () -> Void
  @State private var sending = false
  @State private var errorMessage: String?
  @State private var submitOnEntry = true

  private var isBlank: Bool { question.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }

  var body: some View {
    Form {
      Section {
        TextField(language.text(.iosResearchAsk), text: $question, axis: .vertical)
          .lineLimit(3...8)
          .accessibilityIdentifier("record-search-ai-question")
      } footer: {
        Text(language.text(.iosResearchAskHint))
      }
      if !store.aiProcessingAllowed {
        Section {
          NavigationLink(language.text(.iosCaptureReviewProcessing)) {
            PrivacyAccountSettings(store: store, processingOnly: true, showsDone: false)
          }.accessibilityIdentifier("record-search-ai-privacy")
        }
      }
      if let errorMessage {
        Section { Text(language.workspaceMessageText(errorMessage)).foregroundStyle(.secondary) }
      }
    }
    .navigationTitle(language.text(.notesAsk))
    .navigationBarTitleDisplayMode(.inline)
    .toolbar(.visible, for: .navigationBar)
    .navigationBarBackButtonHidden(sending)
    .interactiveDismissDisabled(sending)
    .toolbar {
      ToolbarItem(placement: .confirmationAction) {
        Button(language.text(.chatSend)) { Task { await sendQuestion() } }
          .disabled(sending || isBlank || !store.aiProcessingAllowed || !store.noteResearchAvailable)
          .accessibilityIdentifier("record-search-ai-send")
      }
    }
    .task {
      guard submitOnEntry else { return }
      submitOnEntry = false
      await sendQuestion()
    }
  }

  private func sendQuestion() async {
    guard !sending, !isBlank, store.aiProcessingAllowed, store.noteResearchAvailable else { return }
    sending = true
    errorMessage = nil
    do {
      try await store.queueNoteSearchQuestion(question, epoch: epoch)
      onSent()
    } catch {
      errorMessage = error.localizedDescription
      sending = false
    }
  }
}

private struct RecordSearchRow: View {
  let hit: RecordSearchHit
  let query: String
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @Environment(\.dynamicTypeSize) private var typeSize
  @Environment(\.interfaceLanguage) private var language
  @Environment(\.timeZone) private var timeZone
  @Environment(\.calendar) private var calendar

  var body: some View {
    HStack(alignment: .top, spacing: 12) {
      Image(systemName: RecordSearchFilter.kind(of: hit.record).symbol)
        .font(.body.weight(.medium)).foregroundStyle(liveGreen)
        .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
        .frame(width: 32, height: 34)
        .background(liveGreen.opacity(0.08), in: RoundedRectangle(cornerRadius: 8))
        .accessibilityHidden(true)
      VStack(alignment: .leading, spacing: 4) {
        Text(highlight(displayTitle(hit.title))).font(.body.weight(.medium)).foregroundStyle(.primary)
          .lineLimit(2)
        if let excerpt = hit.excerpt {
          Text(highlight(ChatMarkdown.previewText(excerpt))).font(.subheadline).foregroundStyle(.secondary)
            .lineLimit(2)
        }
        Text(metadata).font(.caption).foregroundStyle(.secondary)
          .lineLimit(typeSize.isAccessibilitySize ? nil : 2)
          .contentTransition(reduceMotion ? .identity : .opacity)
          .animation(reduceMotion ? nil : .easeOut(duration: 0.16), value: hit.record.version == 0)
      }.frame(maxWidth: .infinity, alignment: .leading)
      Image(systemName: "chevron.right").font(.caption2.weight(.semibold))
        .foregroundStyle(.tertiary).padding(.top, 7).accessibilityHidden(true)
    }.padding(.vertical, 11).frame(minHeight: 54)
      .contentShape(Rectangle()).accessibilityElement(children: .combine)
      .accessibilityValue({
        let kind = RecordSearchFilter.kind(of: hit.record)
        return kind == .all ? language.text(.calendarAttachment) : kind.title(language)
      }())
  }

  private func displayTitle(_ raw: String) -> String {
    switch raw {
    case "Attachment": return language.text(.calendarAttachment)
    case "Photo": return language.text(.notesTypePhoto)
    case "Voice": return language.text(.notesTypeAudio)
    case "Video": return language.text(.notesTypeVideo)
    case "Text": return language.text(.notesTypeText)
    default: return ChatMarkdown.previewText(raw)
    }
  }

  private var metadata: String {
    let date = RecordTimestamp.date(hit.record.capturedAt)?.formatted(Date.FormatStyle(date: .abbreviated, time: .omitted,
      locale: Locale(identifier: language.rawValue), calendar: calendar, timeZone: timeZone))
    let status = hit.record.version == 0 ? language.text(.iosSearchUnsynced) : nil
    let source = hit.inBothLayers ? language.text(.iosSearchBothLayers)
      : (hit.context == "Transcript" ? language.text(.iosRecText) : hit.context ?? hit.record.tags?.first)
    return [status, source, date].compactMap { $0 }.joined(separator: " · ")
  }

  private func highlight(_ text: String) -> AttributedString {
    AttributedString(text).markingSearch(query)
  }
}

// The search bar stays pinned. Wrap whole buttons so removal never requires
// scrolling sideways or opening the filter sheet again.
struct FilterRows: Layout {
  func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
    arrange(width: proposal.width, subviews: subviews).size
  }

  func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
    for (view, frame) in zip(subviews, arrange(width: bounds.width, subviews: subviews).frames) {
      view.place(at: CGPoint(x: bounds.minX + frame.minX, y: bounds.minY + frame.minY),
        anchor: .topLeading, proposal: ProposedViewSize(frame.size))
    }
  }

  private func arrange(width: CGFloat?, subviews: Subviews) -> (size: CGSize, frames: [CGRect]) {
    let limit = width ?? .infinity
    var frames: [CGRect] = []
    var x: CGFloat = 0, y: CGFloat = 0, bottom: CGFloat = 0, right: CGFloat = 0
    for view in subviews {
      let size = view.sizeThatFits(ProposedViewSize(width: width, height: nil))
      if x > 0 && x + size.width > limit { x = 0; y = bottom }
      let frame = CGRect(origin: CGPoint(x: x, y: y), size: size)
      frames.append(frame)
      bottom = max(bottom, frame.maxY)
      right = max(right, frame.maxX)
      x = frame.maxX + 6
    }
    return (CGSize(width: width ?? right, height: bottom), frames)
  }
}

struct RecordSearchFilterBar: View {
  @Environment(\.interfaceLanguage) private var language
  @Binding var filter: RecordSearchFilter

  var body: some View {
    FilterRows {
      ForEach(filter.conditions, id: \.self) { condition in
        let item = details(condition)
        NoteFilterButton(title: item.title, symbol: item.symbol, actionLabel: item.action) {
          filter.clear(condition)
        }
        .accessibilityIdentifier("record-search-clear-" + condition.rawValue)
      }
    }
  }

  private func details(_ condition: RecordSearchFilter.Condition) -> (title: String, symbol: String, action: String) {
    switch condition {
    case .tag: (String((filter.tag ?? "").dropFirst()), "number", language.text(.iosFilterRemoveTag))
    case .day: (filter.day?.start.formatted(Date.FormatStyle(date: .abbreviated, time: .omitted,
      locale: Locale(identifier: language.rawValue))) ?? "", "calendar", language.text(.iosFilterClearDate))
    case .age: (filter.age.title(language), "calendar", language.text(.notesClearDate))
    case .kind: (filter.kind.title(language), filter.kind.symbol, language.text(.notesClearType))
    }
  }
}

struct NoteFilterButton: View {
  let title: String
  let symbol: String
  let actionLabel: String
  let remove: () -> Void

  var body: some View {
    Button(action: remove) {
      HStack(spacing: 6) {
        Image(systemName: symbol).imageScale(.small)
        Text(verbatim: title).lineLimit(1).truncationMode(.middle)
        Image(systemName: "xmark").font(.caption2.weight(.semibold)).opacity(0.8)
      }
      .font(.subheadline.weight(.medium)).foregroundStyle(liveGreen)
      .padding(.horizontal, 10).padding(.vertical, 7)
      .background(liveGreen.opacity(0.07), in: RoundedRectangle(cornerRadius: 10))
      .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(liveGreen.opacity(0.14)))
      .frame(minWidth: 44, minHeight: 44).contentShape(Rectangle())
    }
    .buttonStyle(.plain)
    .accessibilityLabel(Text(verbatim: actionLabel + " " + title))
  }
}

private struct RecordSearchFilters: View {
  @Environment(\.interfaceLanguage) private var language
  @Binding var filter: RecordSearchFilter
  let currentTag: String?
  @Environment(\.dismiss) private var dismiss
  @State private var draft = RecordSearchFilter()
  @State private var tagInput = ""

  private var cleanedTag: String { tagInput.trimmingCharacters(in: .whitespacesAndNewlines) }
  private var tag: String? { RecordTags.normalize(cleanedTag) }

  var body: some View {
    NavigationStack {
      Form {
        Section {
          Picker(language.text(.iosFilterType), selection: $draft.kind) {
            ForEach(RecordSearchFilter.Kind.allCases) { kind in
              Label(kind.title(language), systemImage: kind.symbol).tag(kind)
            }
          }
          if let day = draft.day {
            Button { draft.day = nil } label: {
              HStack {
                Text(day.start.formatted(Date.FormatStyle(date: .abbreviated, time: .omitted,
                  locale: Locale(identifier: language.rawValue))))
                Spacer()
                Image(systemName: "xmark.circle.fill")
              }
            }
          } else {
            Picker(language.text(.iosFilterCaptured), selection: $draft.age) {
              ForEach(RecordSearchFilter.Age.allCases) { age in Text(age.title(language)).tag(age) }
            }
          }
        }
        Section {
          TextField(language.text(.iosFilterAnyTag), text: $tagInput, prompt: Text(language.text(.iosFilterAnyTag)))
            .textInputAutocapitalization(.never).autocorrectionDisabled()
            .accessibilityLabel(language.text(.iosFilterTag))
            .accessibilityIdentifier("record-search-filter-tag")
          if let currentTag, !RecordTags.same(currentTag, cleanedTag) {
            Button(currentTag, systemImage: "number") { tagInput = currentTag }
          }
        } header: { Text(language.text(.iosFilterTag)) }
        if draft.kind != .all || draft.day != nil || draft.age != .all || !cleanedTag.isEmpty {
          Button(language.text(.iosFilterReset)) { draft = .init(); tagInput = "" }
        }
      }.scrollContentBackground(.hidden).background(notesCanvas)
        .navigationTitle(language.text(.notesFilter)).navigationBarTitleDisplayMode(.inline)
        .toolbar {
          ToolbarItem(placement: .cancellationAction) { Button(language.text(.prefsCancel)) { dismiss() } }
          ToolbarItem(placement: .confirmationAction) {
            Button(language.text(.notesApply)) {
              draft.tag = tag
              filter = draft
              dismiss()
            }.disabled(!cleanedTag.isEmpty && tag == nil)
              .accessibilityIdentifier("record-search-apply-filters")
          }
        }
    }.onAppear { draft = filter; tagInput = filter.tag ?? "" }
  }
}

struct RecordSearchReader: View {
  let store: WorkspaceStore
  let epoch: UUID?
  let snapshot: ServiceRecord
  let onReference: (ServiceRecord) -> Void
  var onManagePlaces: (() -> Void)? = nil
  var onTag: ((String) -> Void)? = nil
  var searchTerm = ""
  @State private var refreshed: ServiceRecord?
  @State private var opened = false
  @State private var editing: ServiceRecord?
  @State private var registration = RecordEditorRegistration()
  @Environment(\.scenePhase) private var scene
  @Environment(\.interfaceLanguage) private var language
  @Environment(\.timeZone) private var timeZone
  @Environment(\.calendar) private var calendar

  private var pending: QueuedCapture? {
    store.searchPendingCaptures.first { $0.recordID == snapshot.id }
  }
  private var editable: ServiceRecord? {
    // The Places reader manages associations. Only browse results open
    // the Notes editor. A shared-extension receipt is not an editor slot.
    guard onManagePlaces == nil, let record = current else { return nil }
    if let pending {
      return store.canEditPendingRecord(pending) ? pending.localRecord : nil
    }
    guard record.version > 0, !store.pending.contains(where: { $0.recordID == record.id }) else { return nil }
    return record
  }
  private var current: ServiceRecord? {
    guard let epoch, epoch == store.connectionOwnerEpoch, !store.searchDeletedRecordIDs.contains(snapshot.id) else { return nil }
    if let local = pending?.localRecord ?? searchSystemNotes(in: store).first(where: { $0.id == snapshot.id }) { return local }
    let cached = store.records.first { $0.id == snapshot.id && $0.version >= snapshot.version }
    let basis = cached ?? (snapshot.version > 0 ? snapshot : nil)
    guard let refreshed, refreshed.id == snapshot.id else { return basis }
    return RecordMerge.apply(existing: [basis].compactMap { $0 }, incoming: [refreshed]).first
  }

  var body: some View {
    ScrollView {
      if let record = current {
        VStack(alignment: .leading, spacing: 17) {
          if let date = RecordTimestamp.date(record.capturedAt) {
            Text(date.formatted(Date.FormatStyle(date: .long, time: .shortened,
              locale: Locale(identifier: language.rawValue), calendar: calendar, timeZone: timeZone))).font(.subheadline).foregroundStyle(.secondary)
          }
          if record.bodyIsDerivedTranscript {
            Label(language.text(.iosRecText), systemImage: "waveform").font(.caption).foregroundStyle(.secondary)
          }
          if !record.text.isEmpty {
            // Selecting text here would swallow tag taps, so tags stay tappable
            // and the toolbar carries Copy instead.
            RecordTaggedText(text: record.text, catalog: record.tags ?? [], onTag: onTag, searchTerm: searchTerm)
          }
          if let words = record.attachedTranscriptText {
            VStack(alignment: .leading, spacing: 6) {
              Label(language.text(.iosRecText), systemImage: "waveform").font(.caption).foregroundStyle(.secondary)
              Text(AttributedString(words).markingSearch(searchTerm)).textSelection(.enabled)
            }
          }
          if record.version == 0, let media = pending?.localMedia, media.kind == "audio" {
            LocalVoicePlayer(store: store, media: media)
          } else if record.version == 0, let media = pending?.localMedia, media.kind == "video" {
            PendingVideoPlayer(store: store, media: media)
          } else {
            ForEach(record.assets ?? []) { asset in
              LiveAssetView(client: store.client, asset: asset, identity: store.identity)
            }
          }
        }.padding(22).frame(maxWidth: 680, alignment: .leading)
          .frame(maxWidth: .infinity, alignment: .center)
      } else {
        VStack(spacing: 12) {
          Image(systemName: "doc").font(.title2).foregroundStyle(.secondary).accessibilityHidden(true)
          Text(language.text(.iosPlacesNoteGone)).font(.body)
            .multilineTextAlignment(.center).accessibilityIdentifier("record-search-unavailable")
        }.padding(32).frame(maxWidth: .infinity)
      }
    }.navigationTitle(language.text(.iosPlacesNoteTitle)).navigationBarTitleDisplayMode(.inline)
      .toolbar(.visible, for: .navigationBar)
      .toolbar {
        if editable != nil {
          ToolbarItem(placement: .topBarTrailing) {
            Button {
              // Sync may have acknowledged the edit while the button was
              // visible. Resolve the current basis again at the actual tap.
              guard editing == nil, let latest = editable else { return }
              editing = latest
            } label: { Label(language.text(.iosCardEditRecord), systemImage: "pencil") }
              .labelStyle(.iconOnly)
              .accessibilityIdentifier("record-search-edit")
          }
        }
        if let onManagePlaces, (current?.version ?? 0) > 0 {
          ToolbarItem(placement: .topBarTrailing) {
            Button(language.text(.iosPlacesManage), systemImage: "mappin.and.ellipse", action: onManagePlaces)
              .labelStyle(.iconOnly).accessibilityIdentifier("place-note-manage-places")
          }
        }
        if let record = current, !record.text.isEmpty {
          ToolbarItem(placement: .topBarTrailing) {
            Button { UIPasteboard.general.string = record.text } label: { Label(language.text(.iosSearchCopyNote), systemImage: "doc.on.doc") }
              .labelStyle(.iconOnly)
              .accessibilityIdentifier("record-search-copy")
          }
        }
        if let record = current, record.version > 0 {
          ToolbarItem(placement: .topBarTrailing) {
            Button {
              guard let latest = current, latest.version == record.version else { return }
              onReference(latest)
            } label: { Label(language.text(.iosSearchReferenceNote), systemImage: "quote.bubble") }
              .labelStyle(.iconOnly)
              .accessibilityIdentifier("record-search-reference")
          }
        }
      }.accessibilityIdentifier("record-search-reader")
      .sheet(item: $editing, onDismiss: { registration.close() }) { record in
        LiveRecordEditor(store: store, record: record, registration: registration)
          .presentationDragIndicator(.visible)
      }
      .onChange(of: store.connectionOwnerEpoch) {
        registration.close()
        editing = nil
      }
      .task(id: scene == .active && !store.networkPathOffline) {
        guard scene == .active, !store.networkPathOffline, let epoch, epoch == store.connectionOwnerEpoch,
          snapshot.version > 0, pending == nil else { return }
        // Places has just read this record. Recheck it only on subsequent
        // foreground or network transitions, as for a search result.
        let justLoaded = !opened && onManagePlaces != nil
        opened = true
        guard !justLoaded, let result = try? await store.readRecordForDisplay(snapshot.id, epoch: epoch),
          !Task.isCancelled, epoch == store.connectionOwnerEpoch else { return }
        refreshed = result.record
      }
  }
}
