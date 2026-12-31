import SwiftUI

typealias LibraryAccess = WorkspaceSessionAccess

private enum LibraryObjectFilter: String, CaseIterable, Identifiable {
  case all, film, person, book

  var id: Self { self }
  var type: String? { self == .all ? nil : rawValue }
  var title: InterfaceMessage {
    switch self {
    case .all: .iosLibraryAll
    case .film: .iosLibraryFilms
    case .person: .iosLibraryPeople
    case .book: .iosLibraryBooks
    }
  }
  static func symbol(for type: String) -> String {
    switch type {
    case "film": "film"
    case "person": "person"
    case "book": "book"
    default: "square.stack"
    }
  }
  static func name(for type: String, language: InterfaceLanguage) -> String {
    switch type {
    case "film": language.text(.iosLibraryFilm)
    case "person": language.text(.iosLibraryPerson)
    case "book": language.text(.iosLibraryBook)
    default: language.text(.iosLibraryObject)
    }
  }
}

private extension LibraryEntry {
  func eventLabel(_ language: InterfaceLanguage) -> String {
    switch type {
    case "film.watch": language.text(.iosLibraryWatch)
    case "person.observation": language.text(.iosLibraryObservation)
    case "book.reading": language.text(.iosLibraryRead)
    default: language.text(.libraryEntry)
    }
  }
  var relinkTypes: [String] {
    guard let primary = entities.first(where: { $0.role == "primary" })?.type else { return [] }
    let participants = Dictionary(grouping: entities.filter { $0.role == "participant" && $0.type != primary }, by: \.type)
    return [primary] + participants.keys.filter { participants[$0]?.count == 1 }.sorted()
  }
  func recordedDate(_ language: InterfaceLanguage) -> String? {
    if let day = fields?.occurredOn { return day }
    guard let occurredAt else { return nil }
    let label = RecordTimestamp.date(occurredAt)?.formatted(date: .abbreviated, time: .omitted) ?? occurredAt
    return fields?.datePrecision == "capture"
      ? language.text(.iosLibraryCaptured).replacingOccurrences(of: "{date}", with: label) : label
  }
  func evidenceLabel(_ language: InterfaceLanguage) -> String? {
    switch evidenceKind {
    case "direct_experience": language.text(.iosLibraryDirect)
    case "self_report": language.text(.iosLibraryReported)
    default: nil
    }
  }
}

struct SharedLibrarySheet: View {
  let access: LibraryAccess
  @Environment(\.dismiss) private var dismiss

  var body: some View {
    NavigationStack {
      if access.isCurrent {
        LibraryFeed(access: access)
          .toolbar { ToolbarItem(placement: .cancellationAction) { WorkspaceCloseButton { dismiss() } } }
      }
    }.tint(liveGreen)
      .onChange(of: access.isCurrent, initial: true) { _, current in if !current { dismiss() } }
  }
}

private struct LibraryFeed: View {
  private struct Scope: Equatable {
    var query: String
    var filter: LibraryObjectFilter
    var reload: Int
  }
  let access: LibraryAccess
  var entity: LibraryEntity? = nil
  @Environment(\.interfaceLanguage) private var language
  @Environment(\.dynamicTypeSize) private var typeSize
  @State private var query = ""
  @State private var filter: LibraryObjectFilter = .all
  @State private var reload = 0
  @State private var showSettings = false
  @State private var requestID = UUID()
  @State private var result: LibrarySearchPage?
  @State private var presentedScope: Scope?
  @State private var error: String?
  @State private var moreError: String?
  @State private var cursorExpired = false
  @State private var loadingMore = false

  private var scope: Scope { Scope(query: query.trimmingCharacters(in: .whitespacesAndNewlines), filter: filter, reload: reload) }

  var body: some View {
    if access.isCurrent {
      if entity == nil {
        results.safeAreaInset(edge: .bottom) { searchBar }
      } else {
        results
      }
    }
  }

  private var searchBar: some View {
    TormieSearchBar(prompt: language.text(.iosLibraryQuery), query: $query, identifier: "library-search", background: notesCanvas)
  }

  private var showObjectPicker: Bool {
    if filter != .all || !scope.query.isEmpty { return true }
    guard let result else { return false }
    return !result.entities.isEmpty || !result.entries.isEmpty
  }

  private var objectPicker: some View {
    Picker(language.text(.iosLibraryType), selection: $filter) {
      ForEach(LibraryObjectFilter.allCases) { Text(language.text($0.title)).tag($0) }
    }
    .accessibilityIdentifier("library-object-filter")
  }

  private var results: some View {
    List {
      if entity == nil, scope.query.isEmpty, access.store.config?.capabilities.contactCards == true {
        NavigationLink {
          PeopleDirectoryView(access: access)
        } label: {
          Label(language.text(.contactPeople), systemImage: "person.crop.rectangle.stack")
        }.accessibilityIdentifier("library-contacts")
      }
      if entity == nil, scope.query.isEmpty, access.store.config?.capabilities.personalContextV1 == true {
        NavigationLink {
          PersonalMemoryPage(access: access)
        } label: {
          Label(language.text(.personalTitle), systemImage: "book.closed")
        }.accessibilityIdentifier("library-personal-memory")
      }
      if entity == nil, showObjectPicker {
        if typeSize >= .xxLarge {
          objectPicker.pickerStyle(.menu)
        } else {
          objectPicker.pickerStyle(.segmented)
            .listRowInsets(EdgeInsets()).listRowBackground(Color.clear)
        }
      }
      if let result, presentedScope == scope {
        if !result.entities.isEmpty {
          Section {
            ForEach(result.entities) { object in
              NavigationLink { LibraryFeed(access: access, entity: object) } label: { LibraryObjectRow(entity: object) }
            }
          }
        }
        if !result.entries.isEmpty {
          Section(language.text(.iosLibraryTimeline)) {
            LibraryEntryLinks(access: access, entries: result.entries, onChange: { reload += 1 })
          }
        }
        if result.entities.isEmpty && result.entries.isEmpty {
          emptyResults.listRowBackground(Color.clear).padding(.vertical, 32)
        }
        if result.nextCursor != nil {
          if let moreError { Text(language.libraryMessage(moreError)).font(.footnote).foregroundStyle(.secondary) }
          if loadingMore { ProgressView(language.text(.iosLibraryLoadingMore)) }
          else if cursorExpired { Button(language.text(.iosLibraryRefreshResults)) { reload += 1 } }
          else { Button(language.text(moreError == nil ? .libraryLoadMore : .iosLibraryRetryMore)) { Task { await loadMore() } } }
        }
      } else if let error, presentedScope == scope {
        WorkspaceStateView(kind: .error, title: language.text(.iosLibraryOpenError), message: language.libraryMessage(error),
          compact: true, actionTitle: language.text(.libraryTryAgain), action: { reload += 1 })
      } else {
        ProgressView(language.text(.iosLibraryLoading))
      }
    }
    .workspaceList()
    .scrollDismissesKeyboard(.interactively)
    .navigationTitle(entity?.name ?? language.text(.navLibrary))
    .navigationBarTitleDisplayMode(.inline)
    .toolbar {
      if entity == nil {
        ToolbarItem(placement: .topBarTrailing) {
          Button(language.text(.iosLibraryManage), systemImage: "gearshape") { showSettings = true }
            .labelStyle(.iconOnly).accessibilityIdentifier("library-settings")
        }
      }
    }
    .navigationDestination(isPresented: $showSettings) { LibraryOrganizationSettings(access: access) }
    .task(id: scope) { await load(scope, debounce: !scope.query.isEmpty) }
    .refreshable { await load(scope) }
  }

  @ViewBuilder private var emptyResults: some View {
    if entity != nil {
      ContentUnavailableView(language.text(.iosLibraryObjectEmpty), systemImage: "books.vertical")
    } else if scope.query.isEmpty && filter == .all {
      ContentUnavailableView(language.text(.iosLibraryEmpty), systemImage: "books.vertical",
        description: Text(language.text(.iosLibraryEmptyHint)))
    } else {
      ContentUnavailableView {
        Label(language.text(.iosLibraryNoResults), systemImage: "magnifyingglass")
      } actions: {
        Button(language.text(.iosLibraryReset)) { query = ""; filter = .all }
          .buttonStyle(.bordered).tint(liveGreen).controlSize(.large)
      }
    }
  }

  private func fetch(_ scope: Scope, cursor: String? = nil) async throws -> LibrarySearchPage {
    guard let client = access.client else { throw CancellationError() }
    if let entity {
      let result = try await client.libraryEntity(entity.id, cursor: cursor)
      return LibrarySearchPage(entities: [], entries: result.entries, nextCursor: result.nextCursor)
    }
    return try await client.librarySearch(query: scope.query, entityType: scope.filter.type, cursor: cursor)
  }

  private func load(_ requestedScope: Scope, debounce: Bool = false) async {
    let stamp = UUID()
    requestID = stamp; error = nil; moreError = nil; loadingMore = false; cursorExpired = false
    do {
      if debounce { try await Task.sleep(for: .milliseconds(250)) }
      let page = try await fetch(requestedScope)
      try access.checkCurrent()
      guard requestID == stamp, scope == requestedScope else { return }
      result = page
      presentedScope = requestedScope
    } catch {
      guard !Task.isCancelled, access.isCurrent, requestID == stamp, scope == requestedScope else { return }
      result = nil
      presentedScope = requestedScope
      self.error = "Check your connection and try again."
    }
  }

  private func loadMore() async {
    guard !loadingMore, presentedScope == scope, let base = result, let cursor = base.nextCursor else { return }
    let requestedScope = scope, stamp = requestID
    loadingMore = true; moreError = nil
    defer { if requestID == stamp { loadingMore = false } }
    do {
      let page = try await fetch(requestedScope, cursor: cursor)
      try access.checkCurrent()
      guard requestID == stamp, scope == requestedScope else { return }
      let entityIDs = Set(base.entities.map(\.id)), entryIDs = Set(base.entries.map(\.id))
      result = LibrarySearchPage(entities: base.entities + page.entities.filter { !entityIDs.contains($0.id) },
        entries: base.entries + page.entries.filter { !entryIDs.contains($0.id) }, nextCursor: page.nextCursor == cursor ? nil : page.nextCursor)
    } catch {
      guard !Task.isCancelled, access.isCurrent, requestID == stamp, scope == requestedScope else { return }
      let code = (error as? ServiceRequestError)?.code
      cursorExpired = code == "cursor_expired" || code == "invalid_cursor"
      moreError = cursorExpired ? "The Library changed." : "Couldn’t load more entries."
    }
  }
}

private struct LibraryObjectRow: View {
  @Environment(\.interfaceLanguage) private var language
  let entity: LibraryEntity
  var body: some View {
    HStack(spacing: 12) {
      Image(systemName: LibraryObjectFilter.symbol(for: entity.type))
        .font(.body.weight(.medium)).foregroundStyle(liveGreen)
        .frame(width: 26).accessibilityHidden(true)
      LabeledContent {
        let type = LibraryObjectFilter.name(for: entity.type, language: language)
        Text(entity.qualifier.map { type + " · " + $0 } ?? type)
          .font(.footnote).foregroundStyle(liveReadingAnnotation)
      } label: {
        Text(entity.name).font(.body.weight(.medium))
      }
    }.frame(minHeight: 36, alignment: .leading)
  }
}

private struct LibraryEntryLinks: View {
  let access: LibraryAccess
  let entries: [LibraryEntry]
  let onChange: () -> Void

  var body: some View {
    ForEach(entries) { entry in
      NavigationLink {
        LibraryEntryDetail(access: access, entry: entry, onChange: onChange)
      } label: {
        VStack(alignment: .leading, spacing: 5) {
          Text(entry.summary).font(.body)
          LibraryEntryDate(entry: entry)
        }.padding(.vertical, 3).frame(minHeight: 44, alignment: .leading)
      }.accessibilityIdentifier("library-entry-" + entry.id)
    }
  }
}

private struct LibraryEntryDate: View {
  @Environment(\.interfaceLanguage) private var language
  let entry: LibraryEntry
  var body: some View {
    VStack(alignment: .leading, spacing: 2) {
      Text([entry.eventLabel(language), entry.evidenceLabel(language)].compactMap { $0 }.joined(separator: " · "))
      if let date = entry.recordedDate(language) { Text(date).monospacedDigit() }
    }.font(.footnote).foregroundStyle(liveReadingAnnotation)
  }
}

private struct LibraryEntryDetail: View {
  @Environment(\.interfaceLanguage) private var language
  let access: LibraryAccess
  let entry: LibraryEntry
  let onChange: () -> Void
  @Environment(\.dismiss) private var dismiss
  @State private var change: LibraryChange.Operation?
  @State private var appliedChange = false
  @State private var share: ShareCardDocument?

  var body: some View {
    if access.isCurrent {
      List {
        Section {
          VStack(alignment: .leading, spacing: 10) {
            Text(entry.summary).font(.title3.weight(.medium)).textSelection(.enabled)
            LibraryEntryDate(entry: entry)
          }.padding(.vertical, 6)
        } header: { Text(language.text(.iosLibraryInterpretation)) }
        if !entry.entities.isEmpty {
          Section(language.text(.iosLibraryObjects)) {
            ForEach(entry.entities) { object in
              NavigationLink { LibraryFeed(access: access, entity: object) } label: { LibraryObjectRow(entity: object) }
            }
          }
        }
        Section(language.text(.librarySource)) {
          NavigationLink { LibrarySourceDetail(access: access, source: entry.source) } label: {
            VStack(alignment: .leading, spacing: 6) {
              Text(language.text(.iosLibraryOriginalVersion).replacingOccurrences(of: "{version}", with: "\(entry.source.version)"))
              if !entry.source.quote.isEmpty {
                Text(entry.source.quote).font(.footnote).foregroundStyle(.secondary).lineLimit(3)
              }
            }
          }.accessibilityIdentifier("library-entry-source")
        }
      }
      .workspaceList()
      .navigationTitle(language.text(.libraryEntry))
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItemGroup(placement: .topBarTrailing) {
          Button(language.text(.iosLibraryShareEntry), systemImage: "square.and.arrow.up") { share = .libraryEntry(entry) }
            .labelStyle(.iconOnly).accessibilityIdentifier("library-entry-share")
          Menu {
            Button(language.text(.viewCorrect), systemImage: "pencil") { change = .correct }
            if !entry.relinkTypes.isEmpty { Button(language.text(.iosLibraryChangeObject), systemImage: "link") { change = .relink } }
          } label: { Label(language.text(.iosLibraryEntryActions), systemImage: "ellipsis.circle") }
        }
      }
      .sheet(item: $share) { document in
        if access.isCurrent { ShareCardStudio(document: document, owner: access.store.identity, isCurrent: { access.isCurrent }) }
      }
      .sheet(item: $change, onDismiss: { if appliedChange { onChange(); dismiss() } }) { operation in
        LibraryChangeReview(access: access, operation: operation, targetID: entry.id,
          revision: entry.revision, entry: entry) { appliedChange = true }
      }
    }
  }
}

private struct LibrarySourceDetail: View {
  @Environment(\.interfaceLanguage) private var language
  let access: LibraryAccess
  let source: LibrarySource
  @State private var snapshot: LibrarySourceSnapshot?
  @State private var failed = false
  @State private var reload = 0

  var body: some View {
    if access.isCurrent {
      ScrollView {
        VStack(alignment: .leading, spacing: 16) {
          Text(language.text(.iosVersionNumber).replacingOccurrences(of: "{version}", with: "\(source.version)")).font(.headline)
          if let snapshot {
            Text(snapshot.text).font(.body).lineSpacing(5).textSelection(.enabled)
            ForEach(snapshot.assets) { asset in
              LiveAssetView(client: access.client, asset: asset, identity: access.store.identity)
            }
          } else if failed {
            WorkspaceStateView(kind: .error, title: language.text(.iosLibraryOpenVersionError), compact: true,
              actionTitle: language.text(.libraryTryAgain), action: { reload += 1 })
          } else {
            ProgressView(language.text(.iosLibraryLoadingSource))
          }
        }.padding(24).frame(maxWidth: .infinity, alignment: .leading)
      }.navigationTitle(language.text(source.coordinate == "derived_transcript" ? .libraryTranscript : .agentOriginal))
      .navigationBarTitleDisplayMode(.inline)
      .task(id: reload) {
        guard let client = access.client else { return }
        failed = false
        do {
          let result = try await client.librarySource(source)
          try access.checkCurrent()
          snapshot = result
        } catch {
          if !Task.isCancelled, access.isCurrent { failed = true }
        }
      }
    }
  }
}

struct LibraryOrganizationDetail: View {
  private enum Review: Identifiable {
    case exclude(Int)
    case association(LibraryEntry, LibraryEntity)

    var id: String {
      switch self {
      case .exclude(let version): "exclude-\(version)"
      case .association(let entry, let entity): entry.id + "-" + entity.id
      }
    }
  }
  let access: LibraryAccess
  let record: ServiceRecord
  @Environment(\.interfaceLanguage) private var language
  @Environment(\.scenePhase) private var phase
  @State private var organization: LibraryRecordOrganization?
  @State private var error: String?
  @State private var resultNotice: String?
  @State private var retry = 0
  @State private var review: Review?

  private var status: String? { organization?.organization.status }
  private var statusTitle: String {
    if organization?.organization.excluded == true { return language.text(.iosLibraryHiddenFromAgents) }
    return switch status {
    case "queued": language.text(.iosLibraryWaitingOrganize)
    case "processing": language.text(.iosLibraryOrganizing)
    case "ready": organization?.organization.entries.isEmpty == true
      ? language.text(.iosLibraryNoEntriesForNote) : language.text(.iosLibraryOrganized)
    case "needs_review": language.text(.iosLibraryNeedsReview)
    case "failed": language.text(.iosLibraryOrganizeFailed)
    case "not_requested": language.text(.iosLibraryNotRequested)
    default: language.text(.iosLibraryCheckingOrganization)
    }
  }

  var body: some View {
    if access.isCurrent {
      List {
        Section {
          if let error {
            WorkspaceStateView(kind: .error, title: language.text(.iosLibraryCheckOrganizationError), message: language.libraryMessage(error),
              compact: true, actionTitle: language.text(.libraryTryAgain), action: { retry += 1 })
          } else if status == nil || status == "processing" || status == "queued" {
            ProgressView(statusTitle)
          } else {
            Text(statusTitle)
          }
          if let resultNotice { Text(language.libraryMessage(resultNotice)).font(.footnote).foregroundStyle(.secondary) }
        }
        if let entries = organization?.organization.entries, !entries.isEmpty {
          Section(language.text(.iosLibraryEntries)) { LibraryEntryLinks(access: access, entries: entries, onChange: { retry += 1 }) }
        }
        if let organization {
          ForEach(Array((organization.organization.review ?? []).enumerated()), id: \.offset) { item in
            if let entry = organization.organization.entries.first(where: { $0.id == item.element.entryId }),
              !item.element.candidates.isEmpty {
              Section {
                ForEach(item.element.candidates) { entity in
                  Button { review = .association(entry, entity) } label: { LibraryObjectRow(entity: entity) }
                }
              } header: {
                Text(language.text(.iosLibraryWhichObject).replacingOccurrences(of: "{name}", with: item.element.name))
              }
            }
          }
          if organization.organization.excluded != true && resultNotice == nil {
            Section {
              Button(language.text(.iosLibraryHideNote), systemImage: "eye.slash") { review = .exclude(organization.version) }
            } footer: { Text(language.text(.iosLibraryOriginalStays)) }
          }
        }
      }
      .workspaceList()
      .navigationTitle(language.text(.iosLibraryOrganization))
      .navigationBarTitleDisplayMode(.inline)
      .task(id: "\(phase)-\(record.version)-\(retry)") {
        guard phase == .active else { return }
        await checkStatus()
      }
      .refreshable { retry += 1 }
      .sheet(item: $review) { selection in
        switch selection {
        case .exclude(let version):
          LibraryChangeReview(access: access, operation: .excludeSource, targetID: record.id, revision: version) {
            resultNotice = "Hidden from Agents."
            retry += 1
          }
        case .association(let entry, let entity):
          LibraryChangeReview(access: access, operation: .relink, targetID: entry.id,
            revision: entry.revision, entry: entry, initialEntity: entity) { retry += 1 }
        }
      }
    }
  }

  private func checkStatus() async {
    guard let client = access.client else { return }
    error = nil
    do {
      repeat {
        let result = try await client.libraryOrganization(recordID: record.id)
        try access.checkCurrent()
        organization = result
        if result.organization.excluded == true { resultNotice = nil }
        guard result.organization.status == "queued" || result.organization.status == "processing" else { return }
        try await Task.sleep(for: .seconds(3))
      } while !Task.isCancelled
    } catch {
      if !Task.isCancelled, access.isCurrent { self.error = "Check your connection to see the latest status." }
    }
  }
}

private struct LibraryOrganizationSettings: View {
  @Environment(\.interfaceLanguage) private var language
  let access: LibraryAccess
  var body: some View {
    List { LibraryOrganizationSection(access: access) }
      .workspaceList()
      .navigationTitle(language.text(.iosLibraryManage))
      .navigationBarTitleDisplayMode(.inline)
  }
}

struct LibraryOrganizationSection: View {
  @Environment(\.interfaceLanguage) private var language
  let access: LibraryAccess
  var showAccess = true
  @State private var settings: LibrarySettings?
  @State private var saving = false
  @State private var error: String?
  @State private var reload = 0

  var body: some View {
    if access.isCurrent {
        Section {
          if let settings {
            Toggle(isOn: Binding(get: { settings.enabled }, set: { value in Task { await save(.organization, enabled: value) } })) {
              VStack(alignment: .leading, spacing: 4) {
                Text(language.text(settings.organization == nil ? .iosLibraryOrganizeNewNotes : .prefsOrganizeNewTextNotesWithTormie))
                if let organization = settings.organization {
                  Text(organizationDetail(organization))
                    .font(.footnote)
                    .foregroundStyle(.secondary)
                }
              }
            }
            .disabled(saving || (!settings.enabled && settings.organization.map { !$0.supported || !$0.aiAllowed } == true))
            if showAccess, let agentReadEnabled = settings.agentReadEnabled {
              Toggle(language.text(.prefsUseLibraryInAgentReplies), isOn: Binding(get: { agentReadEnabled }, set: { value in Task { await save(.agentReplies, enabled: value) } }))
                .disabled(saving)
            }
          } else if error == nil {
            ProgressView(language.text(.prefsReadingLibrarySettings))
          }
          if let error {
            WorkspaceStateView(kind: .error, title: language.text(.iosLibrarySettingsError), message: language.libraryMessage(error),
              compact: true, actionTitle: language.text(.iosLibraryReloadSettings), action: { reload += 1 })
          }
        } footer: { Text(language.text(.iosLibrarySettingsFooter)) }
      .task(id: reload) {
        guard let client = access.client else { return }
        error = nil
        do {
          let settings = try await client.librarySettings()
          try access.checkCurrent()
          self.settings = settings
        } catch { if !Task.isCancelled, access.isCurrent { self.error = "Try again to see your account setting." } }
      }
    }
  }

  private func organizationDetail(_ organization: LibrarySettings.Organization) -> String {
    guard organization.supported else { return language.text(.prefsLibraryNeedsProvider) }
    guard organization.aiAllowed else { return language.text(.prefsAllowAiProcessingInPrivacyToUse) }
    return language.text(.prefsTormieSendsTextFromNewNotesTo).replacingOccurrences(of: "{provider}", with: organization.provider)
  }

  private func save(_ preference: LibrarySettings.Preference, enabled: Bool) async {
    guard let client = access.client, !saving else { return }
    saving = true; error = nil
    defer { saving = false }
    do {
      let disclosure = preference == .organization && enabled ? settings?.organization?.disclosureVersion : nil
      let settings = try await client.setLibraryPreference(preference, enabled: enabled, disclosureVersion: disclosure)
      try access.checkCurrent()
      self.settings = settings
    } catch { if !Task.isCancelled, access.isCurrent { self.error = "The service didn’t confirm the new setting." } }
  }
}

extension LibraryChange.Operation: Identifiable {
  var id: Self { self }
}

private struct LibraryChangeReview: View {
  @Environment(\.interfaceLanguage) private var language
  private struct ObjectLookup: Equatable {
    var query: String
    var type: String?
  }
  let access: LibraryAccess
  let operation: LibraryChange.Operation
  let targetID: String
  let revision: Int
  var entry: LibraryEntry? = nil
  var initialEntity: LibraryEntity? = nil
  let onApplied: () -> Void
  @Environment(\.dismiss) private var dismiss
  @State private var summary = ""
  @State private var entity: LibraryEntity?
  @State private var query = ""
  @State private var relinkType: String?
  @State private var suggestions: [LibraryEntity] = []
  @State private var searchError: String?
  @State private var searched: ObjectLookup?
  @State private var proposal: LibraryChange?
  @State private var frozenSummary: String?
  @State private var frozenEntity: LibraryEntity?
  @State private var reviewStarted = false
  @State private var proposalKey = UUID()
  @State private var confirmationKey = UUID()
  @State private var busy = false
  @State private var error: String?

  private var candidate: String { summary.trimmingCharacters(in: .whitespacesAndNewlines) }
  private var objectLookup: ObjectLookup {
    .init(query: query.trimmingCharacters(in: .whitespacesAndNewlines), type: relinkType ?? entry?.relinkTypes.first)
  }
  private var canReview: Bool {
    switch operation {
    case .correct: !candidate.isEmpty && candidate != entry?.summary && candidate.utf16.count <= 600
    case .relink: initialEntity != nil || (entity != nil && searched == objectLookup)
    case .excludeSource: true
    }
  }
  private var title: String {
    switch operation {
    case .correct: language.text(.viewCorrect)
    case .relink: language.text(.iosLibraryChangeObject)
    case .excludeSource: language.text(.iosLibraryHideNote)
    }
  }

  var body: some View {
    NavigationStack {
      if access.isCurrent {
        Form {
          if reviewStarted {
            Section(language.text(.iosLibraryReviewChange)) {
              if let frozenSummary { Text(frozenSummary).textSelection(.enabled) }
              if let frozenEntity { LibraryObjectRow(entity: frozenEntity) }
              if operation == .excludeSource {
                Text(language.text(.iosLibraryExcludeReviewBody))
                Text(language.text(.libraryNoteVersion).replacingOccurrences(of: "{version}", with: "\(revision)"))
                  .font(.footnote).foregroundStyle(.secondary)
              }
            }
          } else {
            switch operation {
            case .correct:
              Section(language.text(.iosLibraryInterpretation)) {
                TextEditor(text: $summary).frame(minHeight: 160)
                  .accessibilityLabel(language.text(.iosLibraryCorrectedInterpretation))
              }
            case .relink:
              Section(language.text(.iosLibraryLinkedObject)) {
                if let initialEntity {
                  LibraryObjectRow(entity: initialEntity)
                } else {
                  if let types = entry?.relinkTypes, types.count > 1 {
                    Picker(language.text(.iosLibraryReplace), selection: $relinkType) {
                      ForEach(types, id: \.self) { Text(LibraryObjectFilter.name(for: $0, language: language)).tag(Optional($0)) }
                    }
                  }
                  TextField(language.text(.iosLibrarySearchObjects), text: $query)
                  if let searchError, searched == objectLookup {
                    Text(language.libraryMessage(searchError)).font(.footnote).foregroundStyle(.secondary)
                  } else if searched != objectLookup {
                    ProgressView(language.text(.iosLibraryLookingUpObjects))
                  } else if suggestions.isEmpty {
                    Text(language.text(.iosLibraryNoMatchingObjects)).foregroundStyle(.secondary)
                  } else {
                    ForEach(suggestions) { item in
                      Button { entity = item } label: {
                        HStack {
                          LibraryObjectRow(entity: item)
                          Spacer()
                          if entity?.id == item.id {
                            Image(systemName: "checkmark").accessibilityLabel(language.text(.iosPlacesSelected))
                          }
                        }
                      }.buttonStyle(.plain)
                    }
                  }
                }
              }
            case .excludeSource:
              Section { Text(language.text(.iosLibraryExcludeHint)) }
            }
          }
          if let error { Section { Text(language.libraryMessage(error)).font(.footnote).foregroundStyle(.secondary) } }
          Section {
            if let proposal {
              Button(language.text(.libraryConfirmChange)) { Task { await confirm(proposal) } }.disabled(busy)
            } else {
              Button(language.text(reviewStarted ? .iosLibraryRetryReview : .iosLibraryReviewChange)) { Task { await propose() } }
                .disabled(busy || (!reviewStarted && !canReview))
            }
            if busy { ProgressView() }
          }
        }
        .navigationTitle(title)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar { ToolbarItem(placement: .cancellationAction) { Button(language.text(.libraryCancel)) { dismiss() }.disabled(busy) } }
        .task { summary = entry?.summary ?? ""; relinkType = entry?.relinkTypes.first }
        .task(id: objectLookup) { if operation == .relink && initialEntity == nil { await lookup(objectLookup) } }
      }
    }.tint(liveGreen).interactiveDismissDisabled(busy)
  }

  private func lookup(_ requested: ObjectLookup) async {
    guard let client = access.client, let entry, let type = requested.type, !reviewStarted else { return }
    entity = nil
    do {
      if !requested.query.isEmpty { try await Task.sleep(for: .milliseconds(250)) }
      let page = try await client.librarySearch(query: requested.query, entityType: type)
      try access.checkCurrent()
      guard objectLookup == requested, !reviewStarted else { return }
      let linked = Set(entry.entities.map(\.id))
      suggestions = page.entities.filter { $0.type == type && !linked.contains($0.id) }
      searched = requested
      searchError = nil
    } catch {
      if !Task.isCancelled, access.isCurrent, objectLookup == requested, !reviewStarted {
        suggestions = []; searched = requested; searchError = "Couldn’t find objects. Change the search to try again."
      }
    }
  }

  private func propose() async {
    guard !busy, let client = access.client, reviewStarted || canReview else { return }
    if !reviewStarted {
      frozenSummary = operation == .correct ? candidate : nil
      frozenEntity = operation == .relink ? initialEntity ?? entity : nil
      reviewStarted = true
    }
    busy = true; error = nil
    defer { busy = false }
    do {
      let result = try await client.proposeLibraryChange(operation, targetID: targetID, revision: revision,
        entityID: frozenEntity?.id, summary: frozenSummary, requestID: proposalKey)
      try access.checkCurrent()
      proposal = result
    } catch { showError(error) }
  }

  private func confirm(_ proposal: LibraryChange) async {
    guard !busy, let client = access.client else { return }
    busy = true; error = nil
    defer { busy = false }
    do {
      let result = try await client.confirmLibraryChange(proposal, requestID: confirmationKey)
      try access.checkCurrent()
      guard result.status == "applied" || result.status == "confirmed" else { throw WorkspaceError.invalidResponse }
      dismiss()
      onApplied()
    } catch { showError(error) }
  }

  private func showError(_ failure: Error) {
    guard !Task.isCancelled, access.isCurrent else { return }
    if let service = failure as? ServiceRequestError {
      error = service.message
    } else {
      error = "The service didn’t confirm this change. Try again."
    }
  }
}

extension InterfaceLanguage {
  func libraryMessage(_ message: String) -> String {
    switch message {
    case "Check your connection and try again.": return text(.iosLibraryConnectionHint)
    case "The Library changed.": return text(.iosLibraryChanged)
    case "Couldn’t load more entries.": return text(.iosLibraryLoadMoreError)
    case "Hidden from Agents.": return text(.iosLibraryHiddenNotice)
    case "Check your connection to see the latest status.": return text(.iosLibraryStatusConnection)
    case "Try again to see your account setting.": return text(.iosLibrarySettingLoadError)
    case "The service didn’t confirm the new setting.": return text(.iosLibrarySettingConfirmError)
    case "Couldn’t find objects. Change the search to try again.": return text(.iosLibraryLookupError)
    case "The service didn’t confirm this change. Try again.": return text(.iosLibraryChangeConfirmError)
    default: return message
    }
  }
}

// The account is pinned to the sheet's original epoch. No notes, credentials
// or memory projections are put into the offline records cache.
private struct PersonalMemoryPage: View {
  struct Item: Identifiable, Decodable {
    let id, section, value, basis, updated: String
    let revision: Int
    let until, scope, topic: String?
    var needsReview: Bool { !["owner", "stated"].contains(basis) }
  }
  struct Conflict: Identifiable, Decodable {
    struct Side: Decodable { let value: String; let scope: String? }
    struct Source: Decodable { let type, time, quote: String; let id: String?; let version: Int? }
    let id: String
    let revision: Int
    let value: String
    let scope: String?
    let source: Source
    let current: Side
  }
  struct Retired: Identifiable, Decodable {
    let id, section, basis, value, updated: String
    let revision: Int
    let scope, retiredAt, until: String?
  }
  struct Stopped: Decodable { let topic: String }
  struct Settings: Decodable {
    var notes = false
    var messages = false
    var chat = false
  }
  struct Grant: Decodable, Identifiable {
    struct Rule: Decodable { let id: String; let revision: Int; let follow: Bool }
    let id, name, expiresAt: String
    let lastReadAt: String?
    let selection: [Rule]
    func includes(_ item: Item) -> Bool {
      selection.contains { $0.id == item.id && ($0.revision == item.revision || ($0.follow && item.basis == "owner")) }
    }
  }
  struct History: Decodable { let queued, processing: Int }
  struct Last: Decodable { let status: String }
  struct Snapshot: Decodable {
    let settings: Settings
    let items: [Item]
    let configured, aiAllowed, paused: Bool
    let provider: String
    let jobs: [String: Int]
    let history: History?
    let last: Last?
    let grants: [Grant]
    let conflicts: [Conflict]?
    let retired: [Retired]?
    let stopped: [Stopped]?
  }
  struct Proof: Decodable {
    struct Revision: Decodable {
      struct Source: Decodable { let type, quote, time: String; let id: String?; let version: Int? }
      let value, updated: String
      let source: Source?
    }
    struct Candidate: Identifiable, Decodable {
      struct Source: Decodable { let type, quote, time: String }
      let id: String
      let revision: Int
      let value: String
      let scope: String?
      let source: Source?
    }
    let history: [Revision]
    let merged, similar: [Candidate]?
  }
  struct SharePreview: Decodable {
    struct Entry: Decodable { let section, value: String; let scope, validUntil: String? }
    let revision: String
    let items: [Entry]
  }
  struct Past: Decodable {
    struct Range: Decodable { let from, to: String }
    struct Sample: Decodable { let capturedAt, preview: String }
    let eligible, batch: Int
    let range: Range?
    let sample: [Sample]?
  }
  struct Token: Decodable { let token: String }
  enum Panel: String, Identifiable {
    case learning, edit, access
    var id: String { rawValue }
  }
  let access: LibraryAccess
  @Environment(\.interfaceLanguage) private var language
  @State private var snapshot: Snapshot?
  @State private var settings = Settings()
  @State private var selected: Item?
  @State private var panel: Panel?
  @State private var proof: Proof?
  @State private var text = ""
  @State private var scope = ""
  @State private var forgettingRetired: Retired?
  @State private var temporary = false
  @State private var end = Date()
  @State private var failed = false
  @State private var saving = false
  @State private var forget = false
  @State private var recipient = ""
  @State private var days = 30
  @State private var shared = Set<String>()
  @State private var following = Set<String>()
  @State private var secret: String?
  @State private var query = ""
  @State private var sharedPreview: SharePreview?
  @State private var past: Past?
  @State private var generation = UUID()

  private func stamp(_ time: String) -> String {
    RecordTimestamp.date(time)?.formatted(date: .abbreviated, time: .shortened) ?? time
  }
  private func label(_ value: String, _ scope: String?) -> String {
    [value, scope].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · ")
  }
  private var trimmedQuery: String { query.trimmingCharacters(in: .whitespacesAndNewlines) }
  private func matches(_ values: String?...) -> Bool {
    let q = trimmedQuery
    if q.isEmpty { return true }
    return values.contains { ($0 ?? "").localizedCaseInsensitiveContains(q) }
  }
  private func edit(_ item: Item?) {
    selected = item
    text = item?.value ?? ""
    scope = item?.scope ?? ""
    temporary = item?.section == "now"
    end = item?.until.flatMap { RecordTimestamp.date($0) } ?? Date().addingTimeInterval(86400)
    proof = nil
    panel = .edit
  }

  var body: some View {
    if access.isCurrent {
      List {
        if failed { retry }
        if let state = snapshot {
          if state.paused { Text(language.text(.personalPaused)).foregroundStyle(.secondary) }
          if state.jobs["failed"] != nil {
            Button(language.text(.personalRetry)) { submit(["action": "retry"]) }
          }
          if state.jobs["processing"] != nil || state.jobs["queued"] != nil {
            ProgressView(language.text(.personalProcessing))
          }
          let noMatches = !trimmedQuery.isEmpty
            && !state.items.contains { matches($0.value, $0.scope) }
            && !(state.conflicts ?? []).contains { matches($0.value, $0.scope, $0.current.value, $0.current.scope, $0.source.quote) }
            && !(state.retired ?? []).contains { matches($0.value, $0.scope) }
          if state.items.isEmpty, state.retired?.isEmpty != false, trimmedQuery.isEmpty {
            Section {
              Text(language.text(.personalEmpty)).font(.headline)
              Text(language.text(state.last?.status == "skipped" ? .personalSkipped : .personalHint)).foregroundStyle(.secondary)
            }
          }
          if noMatches {
            Section {
              Text(language.text(.personalSearchEmpty)).font(.headline)
              Text(language.text(.personalSearchEmptyHint)).foregroundStyle(.secondary)
            }
          }
          conflictsSection(state)
          rows(state, "now")
          rows(state, "ongoing")
          reviewSection(state)
          retiredSection(state)
          Section {
            Button(language.text(.personalControls)) { settings = state.settings; past = nil; panel = .learning }
            Button(language.text(.personalAccess)) { panel = .access }
          }
        } else if !failed { ProgressView() }
      }.navigationTitle(language.text(.personalTitle))
        .searchable(text: $query, prompt: language.text(.personalSearchHint))
        .toolbar {
          ToolbarItem(placement: .primaryAction) {
            Button { edit(nil) } label: { Label(language.text(.personalAdd), systemImage: "plus") }
          }
        }
        .refreshable { await load() }
        .task {
          await load()
          while !Task.isCancelled && access.isCurrent {
            let waiting = snapshot?.jobs.isEmpty == false
            do { try await Task.sleep(for: .seconds(waiting ? 2 : 30)) } catch { break }
            if panel == nil && !saving { await load() }
          }
        }
        .sheet(item: $panel, onDismiss: {
          secret = nil; shared.removeAll(); following.removeAll(); recipient = ""; proof = nil; sharedPreview = nil; past = nil
          Task { await load() }
        }) { presented in
          if access.isCurrent { editor(presented).interactiveDismissDisabled(saving) }
        }
    }
  }

  @ViewBuilder private func itemRow(_ item: Item, _ state: Snapshot, reviewCaption: Bool = true) -> some View {
    let timing = item.until.map { language.text(.personalUntil) + " " + stamp($0) } ?? stamp(item.updated)
    let owner: String? = item.basis == "owner" ? language.text(.personalOwner) : nil
    Button { edit(item) } label: {
      VStack(alignment: .leading, spacing: 5) {
        Text(item.value).foregroundStyle(.primary)
        Text([item.scope, timing, owner].compactMap { $0 }.joined(separator: " · "))
          .font(.caption).foregroundStyle(.secondary)
        if reviewCaption && item.needsReview { Text(language.text(.personalPrivate)).font(.caption) }
        ForEach(state.grants.filter { $0.includes(item) }) { grant in
          Text(language.text(.personalSharing) + " " + grant.name).font(.caption)
        }
      }
    }.buttonStyle(.plain)
  }

  @ViewBuilder private func rows(_ state: Snapshot, _ section: String) -> some View {
    let items = state.items.filter { $0.section == section && !$0.needsReview && matches($0.value, $0.scope) }
    if !items.isEmpty {
      Section(language.text(section == "now" ? .personalNow : .personalOngoing)) {
        ForEach(items) { item in itemRow(item, state) }
      }
    }
  }

  @ViewBuilder private func reviewSection(_ state: Snapshot) -> some View {
    let items = state.items.filter { $0.needsReview && matches($0.value, $0.scope) }
    if !items.isEmpty {
      Section(language.text(.personalPrivate)) {
        ForEach(items) { item in itemRow(item, state, reviewCaption: false) }
      }
    }
  }

  @ViewBuilder private func conflictsSection(_ state: Snapshot) -> some View {
    let conflicts = (state.conflicts ?? []).filter { matches($0.value, $0.scope, $0.current.value, $0.current.scope, $0.source.quote) }
    if !conflicts.isEmpty {
      Section {
        Text(language.text(.personalConflictExplain)).font(.footnote).foregroundStyle(.secondary)
        ForEach(conflicts) { conflict in
          VStack(alignment: .leading, spacing: 6) {
            Text(language.text(.personalCurrent) + ": " + label(conflict.current.value, conflict.current.scope)).font(.subheadline)
            Text(language.text(.personalProposed) + ": " + label(conflict.value, conflict.scope)).font(.subheadline)
            Text(conflict.source.quote).font(.footnote).foregroundStyle(.secondary)
            if conflict.source.type == "notes", let id = conflict.source.id, let version = conflict.source.version {
              NavigationLink {
                LibrarySourceDetail(access: access,
                  source: LibrarySource(recordID: id, version: version, coordinate: "original_text", sourceHash: "", quote: conflict.source.quote))
              } label: {
                Label(language.text(.personalOriginal), systemImage: "doc.text")
              }.font(.footnote)
            }
            HStack {
              Button(language.text(.personalUseNew)) {
                submit(["action": "resolve", "id": conflict.id, "revision": conflict.revision, "resolution": "replace"])
              }
              Button(language.text(.personalKeepBoth)) {
                submit(["action": "resolve", "id": conflict.id, "revision": conflict.revision, "resolution": "keep"])
              }
              Button(language.text(.personalDiscard), role: .destructive) {
                submit(["action": "resolve", "id": conflict.id, "revision": conflict.revision, "resolution": "discard"])
              }
            }.font(.footnote).buttonStyle(.borderless)
          }
        }
      } header: { Text(language.text(.personalConflicts)) }.disabled(saving)
    }
  }
  @ViewBuilder private func retiredSection(_ state: Snapshot) -> some View {
    let retired = (state.retired ?? []).filter { matches($0.value, $0.scope) }
    if !retired.isEmpty {
      Section(language.text(.personalArchived)) {
        ForEach(retired) { item in
          let closed = item.retiredAt.map { language.text(.personalRetiredAt).replacingOccurrences(of: "{time}", with: stamp($0)) } ?? stamp(item.updated)
          let deadline = item.until.map { language.text(.personalUntil) + " " + stamp($0) }
          let expired = item.section == "now" && item.until.flatMap { RecordTimestamp.date($0) }.map { $0 <= Date() } == true
          VStack(alignment: .leading, spacing: 6) {
            Text(item.value).foregroundStyle(.secondary)
            Text([item.scope, deadline, closed].compactMap { $0 }.joined(separator: " · ")).font(.caption).foregroundStyle(.secondary)
            HStack {
              if !expired {
                Button(language.text(.personalRestore)) {
                  submit(["action": "reopen", "id": item.id, "revision": item.revision])
                }
              }
              Button(language.text(.personalForget), role: .destructive) { forgettingRetired = item }
            }.font(.footnote).buttonStyle(.borderless)
          }
        }
      }.disabled(saving)
      .confirmationDialog(language.text(.personalForgetAsk), isPresented: Binding(
        get: { forgettingRetired != nil },
        set: { if !$0 { forgettingRetired = nil } }
      ), titleVisibility: .visible) {
        Button(language.text(.personalForget), role: .destructive) {
          if let item = forgettingRetired {
            forgettingRetired = nil
            submit(["action": "forget", "id": item.id, "revision": item.revision])
          }
        }
      }
    }
  }

  private var retry: some View {
    Text(language.text(.personalError)).foregroundStyle(.secondary)
  }

  private func editor(_ presented: Panel) -> some View {
    NavigationStack {
      Form {
        if failed { retry }
        if presented == .learning, let state = snapshot {
          Section {
            Text(language.text(.personalEnable).replacingOccurrences(of: "{provider}", with: state.provider))
            if !state.configured || !state.aiAllowed { Text(language.text(.personalNeedAI)) }
            Toggle(language.text(.personalLearnNotes), isOn: $settings.notes)
            Toggle(language.text(.personalLearnMessages), isOn: $settings.messages)
            Toggle(language.text(.personalUseChat), isOn: $settings.chat)
            Button(language.text(.personalSave)) {
              submit(["action": "settings", "settings": ["notes": settings.notes, "messages": settings.messages,
                "chat": settings.chat, "timezone": TimeZone.current.identifier] as [String: Any]])
            }
          } footer: { Text(language.text(.personalExplain)) }
          .disabled(!state.configured || !state.aiAllowed)
          pastNotes(state)
          if let stopped = state.stopped, !stopped.isEmpty {
            Section {
              Text(language.text(.personalStoppedHint)).font(.footnote).foregroundStyle(.secondary)
              ForEach(stopped, id: \.topic) { entry in
                HStack {
                  Text(entry.topic).font(.footnote.monospaced())
                  Spacer()
                  Button(language.text(.personalAllowTopic)) {
                    submit(["action": "allow_topic", "topic": entry.topic])
                  }
                }
              }
            } header: { Text(language.text(.personalStopped)) }
          }
        } else if presented == .edit {
          editFields
        } else if let state = snapshot { sharing(state) }
      }.disabled(saving)
        .navigationTitle(language.text(presented == .access ? .personalAccess : presented == .learning ? .personalControls : .personalTitle))
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
          ToolbarItem(placement: .cancellationAction) {
            Button(language.text(.personalClose)) { panel = nil }.disabled(saving)
          }
        }
    }
    .task(id: presented.rawValue) {
      guard presented == .learning else { return }
      while !Task.isCancelled && access.isCurrent {
        do { try await Task.sleep(for: .seconds(4)) } catch { break }
        guard panel == .learning, !saving, let client = access.client else { continue }
        do {
          let latest: Snapshot = try await client.request("personal-memory")
          try access.checkCurrent()
          if panel == .learning, !saving { snapshot = latest }
        } catch { }
      }
    }
  }

  @ViewBuilder private var editFields: some View {
    Section {
      TextField(language.text(.personalValue), text: $text, axis: .vertical)
      TextField(language.text(.personalScope), text: $scope)
      Picker(language.text(.personalTitle), selection: $temporary) {
        Text(language.text(.personalOngoing)).tag(false)
        Text(language.text(.personalNow)).tag(true)
      }.pickerStyle(.segmented)
      if temporary { DatePicker(language.text(.personalUntil), selection: $end, in: Date()...) }
      Button(language.text(selected?.needsReview == true ? .personalConfirm : .personalSave)) {
        var data: [String: Any] = ["action": "save", "value": text, "scope": scope.trimmingCharacters(in: .whitespacesAndNewlines),
          "section": temporary ? "now" : "ongoing"]
        if let selected { data["id"] = selected.id; data["revision"] = selected.revision }
        if temporary { data["until"] = ISO8601DateFormatter().string(from: end) }
        submit(data)
      }.disabled(text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || text.utf16.count > 500 || (temporary && end <= Date()))
    }
    if let selected {
      Section {
        if let proof {
          ForEach(Array(proof.history.enumerated()), id: \.offset) { index, revision in
            VStack(alignment: .leading, spacing: 6) {
              if index > 0 { Text(language.text(.personalHistory)).font(.caption); Text(revision.value) }
              if let source = revision.source {
                Text(language.text(source.type == "notes" ? .personalNotes : .personalMessages) + " · " + stamp(source.time))
                  .font(.footnote).foregroundStyle(.secondary)
                Text(source.quote).textSelection(.enabled)
                if source.type == "notes", let id = source.id, let version = source.version {
                  NavigationLink {
                    LibrarySourceDetail(access: access,
                      source: LibrarySource(recordID: id, version: version, coordinate: "original_text", sourceHash: "", quote: source.quote))
                  } label: {
                    Label(language.text(.personalOriginal), systemImage: "doc.text")
                  }.font(.footnote)
                }
              } else { Text(language.text(.personalOwner) + " · " + stamp(revision.updated)) }
            }
          }
        } else if !failed { ProgressView() }
      }.task(id: selected.id) {
        guard let client = access.client else { return }
        do {
          let result: Proof = try await client.request("personal-memory/" + selected.id)
          try access.checkCurrent()
          proof = result
        } catch { if !Task.isCancelled && access.isCurrent { failed = true } }
      }
      if let proof {
        if let merged = proof.merged, !merged.isEmpty {
          Section(language.text(.personalMerged)) {
            ForEach(merged) { item in
              VStack(alignment: .leading, spacing: 5) {
                HStack {
                  Text(label(item.value, item.scope))
                  Spacer()
                  Button(language.text(.personalSplit)) {
                    submit(["action": "split", "id": item.id, "revision": item.revision])
                  }
                }.buttonStyle(.borderless)
                if let source = item.source {
                  Text(language.text(source.type == "notes" ? .personalNotes : .personalMessages) + " · " + stamp(source.time))
                    .font(.caption).foregroundStyle(.secondary)
                  Text(source.quote).font(.footnote).foregroundStyle(.secondary)
                }
              }
            }
          }.disabled(saving)
        }
        if let similar = proof.similar, !similar.isEmpty {
          Section {
            ForEach(similar) { item in
              HStack {
                Text(label(item.value, item.scope))
                Spacer()
                Button(language.text(.personalMerge)) {
                  submit(["action": "merge", "id": item.id, "revision": item.revision,
                    "into": selected.id, "into_revision": selected.revision])
                }
              }.buttonStyle(.borderless)
            }
            Text(language.text(.personalMergeHelp)).font(.footnote).foregroundStyle(.secondary)
          } header: { Text(language.text(.personalSimilar)) }.disabled(saving)
        }
      }
      Button(language.text(.personalForget), role: .destructive) { forget = true }
        .confirmationDialog(language.text(.personalForgetAsk), isPresented: $forget, titleVisibility: .visible) {
          Button(language.text(.personalForget), role: .destructive) {
            submit(["action": "forget", "id": selected.id, "revision": selected.revision])
          }
          if selected.topic != nil {
            Button(language.text(.personalForgetAgain), role: .destructive) {
              submit(["action": "forget", "id": selected.id, "revision": selected.revision, "prevent_again": true])
            }
          }
        }
    }
  }

  private func binding(_ id: String, _ ids: Binding<Set<String>>) -> Binding<Bool> {
    Binding(get: { ids.wrappedValue.contains(id) }, set: { on in
      if on { ids.wrappedValue.insert(id) } else { ids.wrappedValue.remove(id) }
      sharedPreview = nil
    })
  }

  @ViewBuilder private func sharing(_ state: Snapshot) -> some View {
    if let secret {
      Text(language.text(.personalSecret))
      Text(access.store.serverAddress).textSelection(.enabled)
      Text(access.store.session?.user.id.uuidString ?? "").textSelection(.enabled)
      Text(secret).textSelection(.enabled).privacySensitive()
    } else {
      ForEach(state.grants) { grant in
        Section(grant.name) {
          Text(stamp(grant.expiresAt)).font(.footnote)
          Text(grant.lastReadAt.map { language.text(.personalLastRead).replacingOccurrences(of: "{time}", with: stamp($0)) } ?? language.text(.personalNeverRead))
            .font(.caption).foregroundStyle(.secondary)
          ForEach(state.items.filter { grant.includes($0) }) { item in Text(label(item.value, item.scope)) }
          Button(language.text(.personalRevoke), role: .destructive) { submit(["action": "revoke", "id": grant.id]) }
        }
      }
      Section {
        Text(language.text(.personalChoose))
        ForEach(state.items.filter { !$0.needsReview }) { item in
          Toggle(label(item.value, item.scope), isOn: binding(item.id, $shared))
          if shared.contains(item.id) {
            Toggle(language.text(.personalFollow), isOn: binding(item.id, $following)).font(.footnote)
          }
        }
        TextField(language.text(.personalRecipient), text: $recipient)
        Stepper(language.text(.personalDays) + " · \(days)", value: $days, in: 1...90)
        Button(language.text(.personalPreview)) { loadPreview(state) }.disabled(shareable(state).isEmpty)
        Button(language.text(.personalGrant)) {
          let selection = shareable(state).map { item -> [String: Any] in
            ["id": item.id, "revision": item.revision, "follow": following.contains(item.id)]
          }
          submit(["action": "grant", "selection": selection, "name": recipient, "days": days])
        }.disabled(shareable(state).isEmpty || recipient.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
      }
      let chosen = shareable(state)
      if !chosen.isEmpty {
        Section {
          ShareLink(item: exportMarkdown(chosen)) {
            Label(language.text(.personalExport), systemImage: "square.and.arrow.up")
          }
        }
      }
      if let preview = sharedPreview {
        Section(language.text(.personalSharePreview)) {
          ForEach(Array(preview.items.enumerated()), id: \.offset) { _, entry in
            VStack(alignment: .leading, spacing: 3) {
              Text(label(entry.value, entry.scope))
              if let until = entry.validUntil {
                Text(language.text(.personalValidUntil) + " · " + stamp(until)).font(.caption).foregroundStyle(.secondary)
              }
            }
          }
          Text(language.text(.personalSharePreviewNote)).font(.footnote).foregroundStyle(.secondary)
        }
      }
    }
  }

  private func shareable(_ state: Snapshot) -> [Item] {
    state.items.filter { shared.contains($0.id) && !$0.needsReview }
  }

  private func exportMarkdown(_ items: [Item]) -> String {
    var blocks = ["# About me"]
    for (section, title) in [("now", language.text(.personalNow)), ("ongoing", language.text(.personalOngoing))] {
      let rows = items.filter { $0.section == section }
      guard !rows.isEmpty else { continue }
      let lines = rows.map { item -> String in
        var line = "- " + item.value.replacingOccurrences(of: "\\s+", with: " ", options: .regularExpression)
        if let scope = item.scope, !scope.isEmpty { line += " [" + scope + "]" }
        if let until = item.until, !until.isEmpty { line += " (" + until + ")" }
        return line
      }.joined(separator: "\n")
      blocks.append("## " + title)
      blocks.append(lines)
    }
    return blocks.joined(separator: "\n\n")
  }

  private func loadPreview(_ state: Snapshot) {
    guard !saving, let client = access.client else { return }
    let selection = shareable(state).map { item -> [String: Any] in
      ["id": item.id, "revision": item.revision]
    }
    guard !selection.isEmpty else { return }
    saving = true
    Task { @MainActor in
      defer { saving = false }
      do {
        let data = try client.json(["action": "preview_grant", "selection": selection])
        let result: SharePreview = try await client.request("personal-memory", method: "POST", body: data)
        try access.checkCurrent()
        sharedPreview = result; failed = false
      } catch { if !Task.isCancelled && access.isCurrent { failed = true } }
    }
  }

  private func day(_ time: String) -> String {
    RecordTimestamp.date(time)?.formatted(date: .abbreviated, time: .omitted) ?? time
  }

  private func historyFound(_ past: Past) -> String {
    language.text(.personalHistoryFound)
      .replacingOccurrences(of: "{count}", with: String(past.eligible))
      .replacingOccurrences(of: "{from}", with: past.range.map { day($0.from) } ?? "")
      .replacingOccurrences(of: "{to}", with: past.range.map { day($0.to) } ?? "")
      .replacingOccurrences(of: "{batch}", with: String(past.batch))
  }

  @ViewBuilder private func pastNotes(_ state: Snapshot) -> some View {
    if state.configured, state.aiAllowed, state.settings.notes, !state.paused {
      let work = (state.history?.queued ?? 0) + (state.history?.processing ?? 0)
      Section {
        Text(language.text(.personalHistoryHint)
          .replacingOccurrences(of: "{provider}", with: state.provider.isEmpty ? "AI" : state.provider)
          .replacingOccurrences(of: "{count}", with: "20"))
          .font(.footnote).foregroundStyle(.secondary)
        if work > 0 {
          HStack(spacing: 8) {
            ProgressView()
            Text(language.text(.personalHistoryProgress).replacingOccurrences(of: "{count}", with: String(work)))
          }
          Button(language.text(.personalHistoryStop), role: .destructive) {
            past = nil
            submit(["action": "cancel_history"])
          }
        } else {
          Button(language.text(.personalHistoryReview)) { loadPast() }
          if let preview = past {
            if preview.eligible == 0 {
              Text(language.text(.personalHistoryNone)).font(.footnote).foregroundStyle(.secondary)
            } else {
              Text(historyFound(preview)).font(.footnote)
              if let sample = preview.sample, !sample.isEmpty {
                Text(language.text(.personalHistorySamples)).font(.caption).foregroundStyle(.secondary)
                ForEach(Array(sample.enumerated()), id: \.offset) { _, item in
                  VStack(alignment: .leading, spacing: 2) {
                    Text(item.preview).font(.footnote)
                    Text(day(item.capturedAt)).font(.caption2).foregroundStyle(.secondary)
                  }
                }
              }
              Button(language.text(.personalHistoryStart)) {
                past = nil
                submit(["action": "backfill"])
              }
            }
          }
        }
      } header: { Text(language.text(.personalPastNotes)) }
    }
  }

  private func loadPast() {
    guard !saving, let client = access.client else { return }
    saving = true
    Task { @MainActor in
      defer { saving = false }
      do {
        let data = try client.json(["action": "history_preview"])
        let result: Past = try await client.request("personal-memory", method: "POST", body: data)
        try access.checkCurrent()
        past = result; failed = false
      } catch { if !Task.isCancelled && access.isCurrent { failed = true } }
    }
  }

  private func load() async {
    guard let client = access.client else { return }
    let request = UUID()
    generation = request
    do {
      let latest: Snapshot = try await client.request("personal-memory")
      try access.checkCurrent()
      guard generation == request, panel == nil else { return }
      snapshot = latest; failed = false
    } catch { if !Task.isCancelled && access.isCurrent && generation == request { failed = true } }
  }

  private func submit(_ payload: [String: Any]) {
    guard !saving, let client = access.client else { return }
    saving = true; generation = UUID()
    Task { @MainActor in
      defer { saving = false }
      do {
        let data = try client.json(payload)
        if payload["action"] as? String == "grant" {
          let result: Token = try await client.request("personal-memory", method: "POST", body: data)
          try access.checkCurrent()
          secret = result.token
        } else {
          let result: Snapshot = try await client.request("personal-memory", method: "POST", body: data)
          try access.checkCurrent()
          snapshot = result
          let action = payload["action"] as? String
          if ["backfill", "cancel_history"].contains(action ?? "") { past = nil }
          if !["allow_topic", "backfill", "cancel_history"].contains(action ?? "") { panel = nil }
        }
        failed = false
      } catch { if !Task.isCancelled && access.isCurrent { failed = true } }
    }
  }
}

private struct PersonHeader: View {
  let profile: PersonProfile
  let status: String
  @Environment(\.interfaceLanguage) private var language
  var body: some View {
    HStack(spacing: 12) {
      Text(profile.name.first.map { String($0).uppercased() } ?? "＋")
        .font(.title3.weight(.medium)).foregroundStyle(liveGreen)
        .frame(width: 46, height: 46).background(liveGreen.opacity(0.1), in: Circle())
      VStack(alignment: .leading, spacing: 3) {
        if !status.isEmpty { Text(status).font(.caption).foregroundStyle(.secondary) }
        Text(profile.name.isEmpty ? language.text(.contactName) : profile.name).font(.headline)
        let subtitle = [profile.relationship, profile.company, profile.alias].filter { !$0.isEmpty }.joined(separator: " · ")
        if !subtitle.isEmpty { Text(subtitle).font(.subheadline).foregroundStyle(.secondary) }
      }
      Spacer(minLength: 0)
    }
  }
}

private struct PersonMemoryField: View {
  @Binding var text: String
  let previous: String?
  @Environment(\.interfaceLanguage) private var language
  var body: some View {
    VStack(alignment: .leading, spacing: 6) {
      Text(language.text(.contactMemory)).font(.subheadline.weight(.medium))
      TextField(language.text(.contactMemoryHint), text: $text, axis: .vertical)
        .lineLimit(3...9).font(.body).padding(10)
        .background(Color(uiColor: .systemBackground), in: RoundedRectangle(cornerRadius: 10))
        .overlay(RoundedRectangle(cornerRadius: 10).stroke(.secondary.opacity(0.25)))
        .accessibilityLabel(language.text(.contactMemory)).accessibilityIdentifier("contact-memory")
      if text.utf16.count > 8000 { Text(language.text(.contactMemoryFull)).font(.footnote).foregroundStyle(.red) }
      if let previous, !previous.isEmpty, previous != text {
        DisclosureGroup(language.text(.contactOldMemory)) {
          Text(previous).textSelection(.enabled).frame(maxWidth: .infinity, alignment: .leading)
        }.font(.footnote)
      }
    }
  }
}

struct ChatPersonCard: View {
  let store: WorkspaceStore
  let card: PersonCard
  @Environment(\.interfaceLanguage) private var language
  @State private var receipt: PersonCard?
  @State private var editing = false
  @State private var memory: String
  @State private var busy = false
  @State private var failure: String?
  @State private var key = UUID()
  init(store: WorkspaceStore, card: PersonCard) {
    self.store = store
    self.card = card
    _memory = State(initialValue: card.profile?.notes ?? "")
  }
  private var draft: PersonCard {
    var copy = card
    copy.profile?.notes = memory
    return copy
  }
  var body: some View {
    let current = receipt ?? card
    if let profile = current.profile {
      let pending = current.state == "pending"
      let details = [profile.phone, profile.email, profile.tags.joined(separator: " · ")]
      VStack(alignment: .leading, spacing: 9) {
        PersonHeader(profile: profile, status: language.text(pending ? (current.target == nil ? .contactCreate : .contactUpdate) : .contactSaved))
        ForEach(details.indices, id: \.self) { i in
          if !details[i].isEmpty { Text(details[i]).font(.subheadline).lineLimit(3) }
        }
        if pending {
          PersonMemoryField(text: $memory, previous: card.previous?.notes)
          if let failure { Text(failure).font(.footnote).foregroundStyle(.red) }
          ViewThatFits(in: .horizontal) {
            HStack { actions(profile) }
            VStack { actions(profile) }
          }
        } else {
          if !profile.notes.isEmpty {
            Text(language.text(.contactMemory)).font(.caption).foregroundStyle(.secondary)
            Text(profile.notes).textSelection(.enabled)
          }
          if let failure { Text(failure).font(.footnote).foregroundStyle(.red) }
          ViewThatFits(in: .horizontal) {
            HStack { savedActions(current) }
            VStack(alignment: .leading) { savedActions(current) }
          }
        }
      }
      .disabled(busy).tint(liveGreen)
      .onChange(of: memory) { key = UUID() }
      .padding(14).background(liveGreen.opacity(0.06), in: RoundedRectangle(cornerRadius: 16))
      .sheet(isPresented: $editing) {
        if let epoch = store.connectionOwnerEpoch {
          let source = (receipt ?? card).state == "pending" ? draft : (receipt ?? card)
          PersonEditor(access: LibraryAccess(store: store, epoch: epoch), card: source) { result in
            receipt = result
            if let notes = result.profile?.notes { memory = notes }
          }
        }
      }
    } else if current.state == "dismissed" {
      Text(language.text(.contactDismissed)).font(.caption).foregroundStyle(.secondary)
    }
  }
  @ViewBuilder private func actions(_ profile: PersonProfile) -> some View {
    Button(language.text(.contactEdit)) { editing = true }
      .buttonStyle(.bordered).accessibilityIdentifier("contact-review")
    Button(language.text(.contactSave)) { Task { await save() } }
      .buttonStyle(.borderedProminent).accessibilityIdentifier("contact-save")
      .disabled(profile.name.isEmpty || memory.utf16.count > 8000)
  }
  @ViewBuilder private func savedActions(_ current: PersonCard) -> some View {
    if current.previous != nil {
      Button(language.text(.trashUndo)) { Task { await undo() } }
        .buttonStyle(.bordered).accessibilityIdentifier("contact-undo")
    }
    Button(language.text(.contactEdit)) { editing = true }
      .buttonStyle(.bordered).accessibilityIdentifier("contact-review")
  }
  private func undo() async {
    guard !busy, let epoch = store.connectionOwnerEpoch else { return }
    let access = LibraryAccess(store: store, epoch: epoch)
    guard let client = access.client else { return }
    busy = true
    failure = nil
    defer { busy = false }
    do {
      let result = try await client.undoPerson(receipt ?? card, key: UUID())
      try access.checkCurrent()
      receipt = result
      if let notes = result.profile?.notes { memory = notes }
    } catch {
      if let service = error as? ServiceRequestError, service.status == 409 {
        failure = language.text(.desktopSavedVersionChanged)
      } else { failure = error.localizedDescription }
    }
  }
  private func save() async {
    guard !busy, let epoch = store.connectionOwnerEpoch, let profile = draft.profile else { return }
    let access = LibraryAccess(store: store, epoch: epoch)
    guard let client = access.client else { return }
    busy = true
    failure = nil
    defer { busy = false }
    do {
      let result = try await client.reviewPerson(card, profile: profile, key: key)
      try access.checkCurrent()
      receipt = result
    } catch { failure = error.localizedDescription }
  }
}

struct ChatMemoryCard: View {
  let store: WorkspaceStore
  let card: MemoryCard
  @Environment(\.interfaceLanguage) private var language
  @State private var receipt: MemoryCard?
  @State private var editing: Bool
  @State private var value: String
  @State private var section: String
  @State private var until: Date
  @State private var busy = false
  @State private var failure: String?
  @State private var key = UUID()
  private static let iso: ISO8601DateFormatter = {
    let formatter = ISO8601DateFormatter()
    formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    return formatter
  }()
  init(store: WorkspaceStore, card: MemoryCard) {
    self.store = store
    self.card = card
    _receipt = State(initialValue: card)
    _editing = State(initialValue: card.state == "pending")
    let profile = card.profile
    _value = State(initialValue: profile?.value ?? "")
    _section = State(initialValue: profile?.section == "now" ? "now" : "ongoing")
    let parsed = profile?.until.flatMap { RecordTimestamp.date($0) }
    _until = State(initialValue: parsed.map { max($0, Date().addingTimeInterval(60)) } ?? Date().addingTimeInterval(3600))
  }
  private var current: MemoryCard { receipt ?? card }
  private var trimmed: String { value.trimmingCharacters(in: .whitespacesAndNewlines) }
  private func syncDraft(_ profile: MemoryCardProfile?) {
    value = profile?.value ?? ""
    section = profile?.section == "now" ? "now" : "ongoing"
    let parsed = profile?.until.flatMap { RecordTimestamp.date($0) }
    until = parsed.map { max($0, Date().addingTimeInterval(60)) } ?? Date().addingTimeInterval(3600)
  }
  private func meta(_ profile: MemoryCardProfile) -> String {
    var parts = [language.text(profile.section == "now" ? .personalNow : .personalOngoing)]
    if let raw = profile.until, let date = RecordTimestamp.date(raw) {
      parts.append(language.text(.personalUntil) + " · " + date.formatted(date: .abbreviated, time: .shortened))
    }
    return parts.joined(separator: " · ")
  }
  var body: some View {
    let current = self.current
    if current.state == "dismissed" {
      Text(language.text(.contactDismissed)).font(.caption).foregroundStyle(.secondary)
        .accessibilityIdentifier("memory-card-dismissed")
    } else if let profile = current.profile {
      VStack(alignment: .leading, spacing: 9) {
        HStack {
          Text(language.text(.personalTitle)).font(.subheadline.weight(.semibold))
          Spacer(minLength: 0)
          if current.state == "saved" && !editing {
            Text(language.text(.contactSaved)).font(.caption).foregroundStyle(.secondary)
          }
        }
        if editing {
          Text(language.text(.personalHint)).font(.caption).foregroundStyle(.secondary)
          TextField(language.text(.personalHint), text: $value, axis: .vertical)
            .lineLimit(2...6).font(.body).padding(10)
            .background(Color(uiColor: .systemBackground), in: RoundedRectangle(cornerRadius: 10))
            .overlay(RoundedRectangle(cornerRadius: 10).stroke(.secondary.opacity(0.25)))
            .accessibilityLabel(language.text(.personalValue))
            .accessibilityIdentifier("memory-card-value")
          Picker(language.text(.personalTitle), selection: $section) {
            Text(language.text(.personalOngoing)).tag("ongoing")
            Text(language.text(.personalNow)).tag("now")
          }.pickerStyle(.segmented).accessibilityIdentifier("memory-card-section")
          if section == "now" {
            DatePicker(language.text(.personalUntil), selection: $until, in: Date()..., displayedComponents: [.date, .hourAndMinute])
              .font(.subheadline).accessibilityIdentifier("memory-card-until")
          }
          if let failure { Text(failure).font(.footnote).foregroundStyle(.red) }
          ViewThatFits(in: .horizontal) {
            HStack { editActions(current) }
            VStack(alignment: .leading) { editActions(current) }
          }
        } else {
          Text(profile.value).font(.body).textSelection(.enabled)
          Text(meta(profile)).font(.caption).foregroundStyle(.secondary)
          if let failure { Text(failure).font(.footnote).foregroundStyle(.red) }
          ViewThatFits(in: .horizontal) {
            HStack { savedActions(current) }
            VStack(alignment: .leading) { savedActions(current) }
          }
        }
      }
      .disabled(busy).tint(liveGreen)
      .onChange(of: value) { key = UUID() }
      .onChange(of: section) { key = UUID() }
      .onChange(of: until) { key = UUID() }
      .onChange(of: card) { _, next in
        guard !busy, !editing else { return }
        receipt = next
        syncDraft(next.profile)
      }
      .padding(14).background(liveGreen.opacity(0.06), in: RoundedRectangle(cornerRadius: 16))
      .accessibilityIdentifier("memory-card")
    }
  }
  @ViewBuilder private func editActions(_ current: MemoryCard) -> some View {
    if current.state == "pending" {
      Button(language.text(.contactDismiss)) { Task { await decide("dismiss", profile: nil) } }
        .buttonStyle(.bordered).accessibilityIdentifier("memory-card-dismiss")
    } else {
      Button(language.text(.personalCancel)) { cancelEdit() }
        .buttonStyle(.bordered).accessibilityIdentifier("memory-card-cancel")
    }
    Button(language.text(.personalSave)) { Task { await save() } }
      .buttonStyle(.borderedProminent).accessibilityIdentifier("memory-card-save")
      .disabled(trimmed.isEmpty || trimmed.utf16.count > 500 || (section == "now" && until <= Date()))
  }
  @ViewBuilder private func savedActions(_ current: MemoryCard) -> some View {
    if current.previous != nil {
      Button(language.text(.trashUndo)) { Task { await decide("undo", profile: nil) } }
        .buttonStyle(.bordered).accessibilityIdentifier("memory-card-undo")
    }
    Button(language.text(.personalEdit)) { startEdit(current) }
      .buttonStyle(.bordered).accessibilityIdentifier("memory-card-edit")
  }
  private func startEdit(_ target: MemoryCard) {
    failure = nil
    receipt = target
    syncDraft(target.profile)
    editing = true
    key = UUID()
  }
  private func cancelEdit() {
    failure = nil
    if (card.target?.revision ?? 0) > (current.target?.revision ?? 0) { receipt = card }
    syncDraft(current.profile)
    editing = false
    key = UUID()
  }
  private func save() async {
    guard !busy, let profile = draftProfile() else { return }
    await decide("save", profile: profile)
  }
  private func draftProfile() -> MemoryCardProfile? {
    guard !trimmed.isEmpty, trimmed.utf16.count <= 500 else {
      failure = language.text(.personalError)
      return nil
    }
    if section == "now" {
      guard until > Date() else { failure = language.text(.personalError); return nil }
      return MemoryCardProfile(value: trimmed, section: section, scope: current.profile?.scope, until: Self.iso.string(from: until))
    }
    return MemoryCardProfile(value: trimmed, section: section, scope: current.profile?.scope, until: nil)
  }
  private func decide(_ action: String, profile: MemoryCardProfile?) async {
    guard !busy, let epoch = store.connectionOwnerEpoch else { return }
    let access = LibraryAccess(store: store, epoch: epoch)
    guard let client = access.client else { return }
    busy = true
    failure = nil
    defer { busy = false }
    do {
      let result = try await client.reviewMemoryCard(current, action: action, profile: profile, key: key)
      try access.checkCurrent()
      receipt = result
      editing = false
      syncDraft(result.profile)
      key = UUID()
    } catch {
      if let service = error as? ServiceRequestError, service.status == 409 {
        failure = language.text(.desktopSavedVersionChanged)
      } else { failure = error.localizedDescription }
    }
  }
}

struct ChatReminderCard: View {
  let store: WorkspaceStore
  let card: ReminderCard
  let onSource: (SourceReference) -> Void
  @Environment(\.interfaceLanguage) private var language
  @State private var reminders = RecordReminders.shared
  @State private var editing = false
  @State private var date: Date
  @State private var busy = false
  @State private var failure: String?
  @State private var note = ""
  @State private var dismissed: Bool
  @State private var loaded = false
  init(store: WorkspaceStore, card: ReminderCard, onSource: @escaping (SourceReference) -> Void) {
    self.store = store
    self.card = card
    self.onSource = onSource
    let fallback = Date().addingTimeInterval(3600)
    let suggested = card.at.flatMap { RecordTimestamp.date($0) }
    _date = State(initialValue: suggested.map { $0 > Date() ? $0 : fallback } ?? fallback)
    let key: String? = store.identity.flatMap { identity in
      guard let account = try? SystemCaptureAccount(origin: identity.origin, userID: identity.userID) else { return nil }
      return "tormie.reminder-card.dismissed." + account.key + "." + card.id
    }
    _dismissed = State(initialValue: key.map { UserDefaults.standard.bool(forKey: $0) } ?? false)
  }
  private var account: SystemCaptureAccount? {
    guard let identity = store.identity else { return nil }
    return try? SystemCaptureAccount(origin: identity.origin, userID: identity.userID)
  }
  private var reminderID: UUID? { UUID(uuidString: card.id) }
  private var reminderSource: SourceReference {
    var ref = SourceReference(recordID: card.source.recordId, version: card.source.version, quote: card.source.quote ?? "")
    ref.coordinate = card.source.coordinate
    return ref
  }
  private var preview: String {
    if let text = card.preview, !text.isEmpty { return text }
    return card.source.quote ?? ""
  }
  private var scheduled: RecordReminder? {
    guard let account, let reminderID else { return nil }
    return reminders.reminders.first { $0.isScheduled(for: reminderID, account: account, recordID: card.source.recordId, version: card.source.version) }
  }
  private var dismissKey: String? {
    guard let account else { return nil }
    return "tormie.reminder-card.dismissed." + account.key + "." + card.id
  }
  private var header: some View {
    HStack(spacing: 10) {
      Image(systemName: "bell").font(.body.weight(.medium)).foregroundStyle(liveGreen)
        .frame(width: 34, height: 34).background(liveGreen.opacity(0.1), in: RoundedRectangle(cornerRadius: 10))
        .accessibilityHidden(true)
      VStack(alignment: .leading, spacing: 1) {
        Text(language.text(.iosReminderVersion).replacingOccurrences(of: "{version}", with: String(card.source.version)))
          .font(.caption).foregroundStyle(.secondary)
        Text(language.text(.iosReminderTitle)).font(.subheadline.weight(.semibold))
      }
      Spacer(minLength: 0)
    }
  }
  private var previewView: some View {
    Text(preview.isEmpty ? language.text(.placesUntitledNote) : preview)
      .font(.subheadline).frame(maxWidth: .infinity, alignment: .leading)
      .padding(10).background(liveGreen.opacity(0.06), in: RoundedRectangle(cornerRadius: 10))
      .overlay(RoundedRectangle(cornerRadius: 10).stroke(.secondary.opacity(0.15)))
      .accessibilityIdentifier("reminder-card-preview")
  }
  private func save() async {
    guard !busy else { return }
    guard let account, let reminderID else {
      failure = language.text(.iosReminderErrorStale)
      return
    }
    busy = true
    failure = nil
    note = ""
    defer { busy = false }
    do {
      try await reminders.schedule(id: reminderID, account: account, recordID: card.source.recordId,
        version: card.source.version, fireAt: date, sound: false)
      editing = false
      note = language.text(.iosReminderNoticeSet)
    } catch {
      failure = language.reminderMessageText(error.localizedDescription)
    }
  }
  private func cancelReminder(_ item: RecordReminder) async {
    guard !busy else { return }
    busy = true
    failure = nil
    note = ""
    defer { busy = false }
    do {
      try reminders.complete(item)
      if date <= Date().addingTimeInterval(5) { date = Date().addingTimeInterval(3600) }
      editing = true
      note = language.text(.recordReminderCancelled)
    } catch {
      failure = language.reminderMessageText(error.localizedDescription)
    }
  }
  private func dismissCard() {
    if let key = dismissKey { UserDefaults.standard.set(true, forKey: key) }
    dismissed = true
    editing = false
    failure = nil
    note = ""
  }
  private func changeTime(_ item: RecordReminder) {
    date = max(item.fireAt, Date().addingTimeInterval(60))
    editing = true
    failure = nil
    note = ""
  }
  @ViewBuilder private var messages: some View {
    if let failure {
      Text(failure).font(.footnote).foregroundStyle(.red)
        .fixedSize(horizontal: false, vertical: true).accessibilityIdentifier("reminder-card-error")
    }
    if !note.isEmpty {
      Text(note).font(.footnote).foregroundStyle(.secondary)
        .fixedSize(horizontal: false, vertical: true).accessibilityIdentifier("reminder-card-note")
    }
  }
  @ViewBuilder private var content: some View {
    let item = scheduled
    if dismissed && item == nil {
      Text(language.text(.contactDismissed)).font(.caption).foregroundStyle(.secondary)
        .accessibilityIdentifier("reminder-card-dismissed")
    } else if let item, !editing {
      VStack(alignment: .leading, spacing: 9) {
        header
        previewView
        HStack(spacing: 6) {
          Circle().fill(liveGreen).frame(width: 8, height: 8).accessibilityHidden(true)
          Text(language.text(.iosReminderScheduled)).font(.subheadline)
          Text("· " + item.fireAt.formatted(date: .abbreviated, time: .shortened))
            .font(.subheadline.weight(.semibold))
        }.accessibilityElement(children: .combine).accessibilityIdentifier("reminder-card-scheduled")
        messages
        HStack(spacing: 8) {
          Button(language.text(.iosReminderCancel)) { Task { await cancelReminder(item) } }
            .buttonStyle(.bordered).accessibilityIdentifier("reminder-card-cancel")
          Spacer(minLength: 0)
          Button(language.text(.iosReminderChangeTime)) { changeTime(item) }
            .buttonStyle(.bordered).accessibilityIdentifier("reminder-card-change")
        }
        Button(language.text(.iosReminderViewRecord)) { onSource(reminderSource) }
          .buttonStyle(.borderless).accessibilityIdentifier("reminder-card-source")
      }
      .disabled(busy).tint(liveGreen)
      .padding(14).background(liveGreen.opacity(0.06), in: RoundedRectangle(cornerRadius: 16))
      .accessibilityIdentifier("reminder-card")
    } else {
      VStack(alignment: .leading, spacing: 9) {
        header
        previewView
        DatePicker(language.text(.recordReminderTime), selection: $date, in: Date()..., displayedComponents: [.date, .hourAndMinute])
          .font(.subheadline).accessibilityIdentifier("reminder-card-date")
        Text(language.text(.iosReminderEditorNote)).font(.caption).foregroundStyle(.secondary)
        messages
        HStack(spacing: 8) {
          if item != nil {
            Button(language.text(.iosCancel)) { editing = false; failure = nil; note = "" }
              .buttonStyle(.bordered).accessibilityIdentifier("reminder-card-edit-cancel")
          } else {
            Button(language.text(.contactDismiss)) { dismissCard() }
              .buttonStyle(.borderless).accessibilityIdentifier("reminder-card-dismiss")
          }
          Spacer(minLength: 0)
          Button(language.text(.recordSaveReminder)) { Task { await save() } }
            .buttonStyle(.borderedProminent).disabled(busy)
            .accessibilityIdentifier("reminder-card-save")
        }
        if item == nil {
          Button(language.text(.iosReminderViewRecord)) { onSource(reminderSource) }
            .buttonStyle(.borderless).accessibilityIdentifier("reminder-card-source")
        }
      }
      .disabled(busy).tint(liveGreen)
      .padding(14).background(liveGreen.opacity(0.06), in: RoundedRectangle(cornerRadius: 16))
      .accessibilityIdentifier("reminder-card")
    }
  }
  var body: some View {
    content.task {
      guard !loaded else { return }
      loaded = true
      if let account { await reminders.bind(account) }
      if let key = dismissKey, UserDefaults.standard.bool(forKey: key), scheduled == nil { dismissed = true }
    }
  }
}

private struct CollectionExtraDisplay: Identifiable {
  let field: CollectionCardSchemaField
  let value: MCPJSON
  var id: String { field.key }
}

struct ChatCollectionCard: View {
  let store: WorkspaceStore
  let card: CollectionCard
  let onSource: (SourceReference) -> Void
  @Environment(\.interfaceLanguage) private var language
  @State private var receipt: CollectionCard?
  @State private var editing = false
  @State private var titleDraft = ""
  @State private var summaryDraft = ""
  @State private var fieldText: [String: String] = [:]
  @State private var fieldBool: [String: Bool] = [:]
  @State private var busy = false
  @State private var note = ""
  @State private var noteError = false
  @State private var conflict = false
  private var current: CollectionCard { receipt ?? card }
  private var categoryID: String { current.category?.id ?? "" }
  private var isFilm: Bool { categoryID == "film" }
  private var isBook: Bool { categoryID == "book" }
  private var active: Bool { current.state != "dismissed" }
  private var titleLabel: String { language.text(isFilm ? .collectionsFilmTitle : .collectionsEntryLabel) }
  private func field(_ key: String) -> CollectionCardSchemaField? {
    (current.schema ?? []).first { $0.key == key }
  }
  private func fieldLabel(_ item: CollectionCardSchemaField) -> String {
    if isFilm {
      switch item.key {
      case "status": return language.text(.filmViewingStatus)
      case "impression": return language.text(.collectionsImpression)
      case "stars": return language.text(.collectionsYourRating)
      case "artwork": return language.text(.filmCoverIllustration)
      default: break
      }
    } else if isBook && item.key == "impression" {
      return language.text(.collectionsImpression)
    }
    return item.label.isEmpty ? item.key : item.label
  }
  private func statusLabel(_ status: String) -> String {
    switch status {
    case "Want to watch": return language.text(.filmStatusWant)
    case "Watching": return language.text(.filmStatusWatching)
    case "Watched": return language.text(.filmStatusWatched)
    default: return status.isEmpty ? "—" : status
    }
  }
  private func jsonText(_ value: MCPJSON) -> String {
    let encoder = JSONEncoder()
    encoder.outputFormatting = [.sortedKeys]
    guard let data = try? encoder.encode(value), let text = String(data: data, encoding: .utf8) else { return "" }
    return text
  }
  private func prettyJSON(_ value: MCPJSON) -> String {
    let encoder = JSONEncoder()
    encoder.outputFormatting = [.prettyPrinted, .sortedKeys]
    if let data = try? encoder.encode(value), let text = String(data: data, encoding: .utf8) { return text }
    return jsonText(value)
  }
  private func scalarText(_ value: MCPJSON?) -> String {
    switch value {
    case .string(let text)?: return text
    case .number(let number)?:
      return number == number.rounded() && abs(number) < 1e15 ? String(Int(number)) : String(number)
    case .bool(let flag)?: return language.text(flag ? .collectionsYes : .collectionsNo)
    case .null, .none: return ""
    case .some(let other): return jsonText(other)
    }
  }
  private func starCount(_ value: MCPJSON?) -> Int {
    if let value, case .number(let number) = value { return Int(number) }
    return 0
  }
  private func mcpJSON(_ value: Any) -> MCPJSON? {
    if value is NSNull { return .null }
    if let number = value as? NSNumber {
      if CFGetTypeID(number) == CFBooleanGetTypeID() { return .bool(number.boolValue) }
      return .number(number.doubleValue)
    }
    if let text = value as? String { return .string(text) }
    if let array = value as? [Any] { return .array(array.compactMap { mcpJSON($0) }) }
    if let object = value as? [String: Any] { return .object(object.compactMapValues { mcpJSON($0) }) }
    return nil
  }
  private func parseJSON(_ raw: String) -> MCPJSON? {
    guard let data = raw.data(using: .utf8) else { return nil }
    if let value = try? JSONDecoder().decode(MCPJSON.self, from: data) { return value }
    guard let any = try? JSONSerialization.jsonObject(with: data, options: [.fragmentsAllowed]) else { return nil }
    return mcpJSON(any)
  }
  private func loadDraft(_ profile: CollectionCardProfile) {
    titleDraft = profile.title
    summaryDraft = profile.summary
    var texts: [String: String] = [:]
    var bools: [String: Bool] = [:]
    for item in current.schema ?? [] {
      let value = profile.fields[item.key]
      if item.type == "boolean" {
        bools[item.key] = value == .bool(true)
      } else if item.type == "json" {
        if let value, value != .null { texts[item.key] = prettyJSON(value) } else { texts[item.key] = "" }
      } else if item.type == "number" {
        texts[item.key] = scalarText(value)
      } else {
        texts[item.key] = scalarText(value)
      }
    }
    fieldText = texts
    fieldBool = bools
  }
  private func iconName(_ id: String?) -> String {
    switch id {
    case "film": return "film"
    case "book": return "book"
    default: return "books.vertical"
    }
  }
  private func extraFields(_ current: CollectionCard) -> [CollectionExtraDisplay] {
    let hidden: Set<String> = isFilm ? ["status", "impression", "stars", "artwork"] : isBook ? ["status", "impression"] : []
    let fields = current.profile?.fields ?? [:]
    return (current.schema ?? []).compactMap { item in
      guard !hidden.contains(item.key), let value = fields[item.key], value != .null else { return nil }
      if case .string(let text) = value, text.isEmpty { return nil }
      return CollectionExtraDisplay(field: item, value: value)
    }
  }
  private func formatValue(_ item: CollectionCardSchemaField, _ value: MCPJSON) -> String {
    item.type == "json" ? jsonText(value) : scalarText(value)
  }
  private func textBinding(_ key: String) -> Binding<String> {
    Binding(get: { fieldText[key] ?? "" }, set: { fieldText[key] = $0 })
  }
  private func formFailure(_ message: String) -> CollectionCardProfile? {
    note = message
    noteError = true
    return nil
  }
  private func readForm() -> CollectionCardProfile? {
    let title = titleDraft.trimmingCharacters(in: .whitespacesAndNewlines)
    if title.isEmpty {
      return formFailure(language.text(.collectionsEnterValue).replacingOccurrences(of: "{label}", with: titleLabel))
    }
    var fields: [String: MCPJSON] = [:]
    for item in current.schema ?? [] {
      let label = fieldLabel(item)
      if item.type == "boolean" {
        fields[item.key] = .bool(fieldBool[item.key] ?? false)
        continue
      }
      let raw = (fieldText[item.key] ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
      if raw.isEmpty {
        if item.isRequired == true {
          return formFailure(language.text(.collectionsEnterValue).replacingOccurrences(of: "{label}", with: label))
        }
        continue
      }
      if item.type == "number" {
        guard let value = Double(raw), value.isFinite else {
          return formFailure(language.text(.collectionsCheckValue).replacingOccurrences(of: "{label}", with: label))
        }
        if isFilm && item.key == "stars" && (value < 1 || value > 5 || value != value.rounded()) {
          return formFailure(language.text(.collectionsCheckValue).replacingOccurrences(of: "{label}", with: label))
        }
        fields[item.key] = .number(value)
      } else if item.type == "json" {
        guard let value = parseJSON(raw) else {
          return formFailure(language.text(.collectionsCheckValue).replacingOccurrences(of: "{label}", with: label))
        }
        fields[item.key] = value
      } else {
        fields[item.key] = .string(raw)
      }
    }
    return CollectionCardProfile(title: title, summary: summaryDraft.isEmpty ? title : summaryDraft, fields: fields)
  }
  private func startEdit() {
    guard active, let profile = current.profile else { return }
    conflict = false
    note = ""
    noteError = false
    receipt = current
    loadDraft(profile)
    editing = true
  }
  private func cancelEdit() {
    if (card.target?.revision ?? 0) > (current.target?.revision ?? 0) { receipt = card }
    conflict = false
    note = ""
    noteError = false
    editing = false
  }
  private func decide(_ action: String, profile: CollectionCardProfile? = nil) async {
    guard !busy, let epoch = store.connectionOwnerEpoch else { return }
    let access = LibraryAccess(store: store, epoch: epoch)
    guard let client = access.client else { return }
    busy = true
    note = ""
    noteError = false
    defer { busy = false }
    do {
      let result = try await client.reviewCollectionCard(current, action: action, profile: profile, key: UUID())
      try access.checkCurrent()
      receipt = result
      conflict = false
      if action == "save" {
        editing = false
        if let saved = result.profile { loadDraft(saved) }
        note = language.text(.prefsSaved)
        noteError = false
      } else if action == "undo" {
        editing = false
        if let saved = result.profile { loadDraft(saved) }
        note = language.text(.prefsSaved)
        noteError = false
      } else if action == "refresh" {
        conflict = false
        note = ""
        noteError = false
        if editing, let saved = result.profile { loadDraft(saved) }
      } else if action == "dismiss" {
        editing = false
        note = ""
        noteError = false
      }
    } catch {
      if let service = error as? ServiceRequestError, service.status == 409 {
        conflict = true
        note = language.text(.desktopSavedVersionChanged)
      } else {
        note = error.localizedDescription
      }
      noteError = true
    }
  }
  private func saveDraft() async {
    guard let profile = readForm() else { return }
    await decide("save", profile: profile)
  }
  private func quickSave(_ key: String, _ value: String) async {
    guard active, !busy, let profile = current.profile else { return }
    var fields = profile.fields
    if key == "status" { fields["status"] = .string(value) }
    if key == "stars" {
      let number = Double(value) ?? 0
      if let existing = fields["stars"], case .number(let old) = existing, old == number { fields.removeValue(forKey: "stars") }
      else { fields["stars"] = .number(number) }
    }
    await decide("save", profile: CollectionCardProfile(title: profile.title, summary: profile.summary, fields: fields))
  }
  private func openSource(_ current: CollectionCard) {
    guard let source = current.source else { return }
    var ref = SourceReference(recordID: source.recordId, version: source.version, quote: source.quote ?? "")
    ref.coordinate = source.coordinate
    onSource(ref)
  }
  private func header(_ current: CollectionCard, profile: CollectionCardProfile) -> some View {
    HStack(spacing: 10) {
      Image(systemName: iconName(current.category?.id)).font(.body.weight(.medium)).foregroundStyle(liveGreen)
        .frame(width: 34, height: 34).background(liveGreen.opacity(0.1), in: RoundedRectangle(cornerRadius: 10))
        .accessibilityHidden(true)
      VStack(alignment: .leading, spacing: 1) {
        HStack(spacing: 4) {
          Text(current.category?.name ?? "").font(.caption).foregroundStyle(.secondary)
          if let occurred = current.occurredAt, let date = RecordTimestamp.date(occurred) {
            Text("· " + date.formatted(date: .abbreviated, time: .omitted)).font(.caption).foregroundStyle(.secondary)
          }
        }
        Text(profile.title).font(.subheadline.weight(.semibold)).lineLimit(3)
      }
      Spacer(minLength: 0)
    }
  }
  @ViewBuilder private func statusButtons(_ fields: [String: MCPJSON]) -> some View {
    let selected = scalarText(fields["status"])
    ViewThatFits(in: .horizontal) {
      HStack(spacing: 4) { statusChoices(selected) }
      VStack(alignment: .leading, spacing: 4) { statusChoices(selected) }
    }
    .accessibilityElement(children: .contain)
    .accessibilityLabel(language.text(.filmViewingStatus))
    .accessibilityIdentifier("collection-card-status")
  }
  @ViewBuilder private func statusChoices(_ selected: String) -> some View {
    ForEach(["Want to watch", "Watching", "Watched"], id: \.self) { value in
      let isSelected = selected == value
      Button { Task { await quickSave("status", value) } } label: {
        Text(statusLabel(value)).font(.caption.weight(isSelected ? .semibold : .regular))
          .padding(.horizontal, 8).frame(minHeight: 36)
          .foregroundStyle(isSelected ? Color.white : Color.primary)
          .background(isSelected ? liveGreen : Color.gray.opacity(0.12), in: Capsule())
      }
      .buttonStyle(.plain).disabled(busy)
      .accessibilityIdentifier("collection-status-" + value)
    }
  }
  @ViewBuilder private func starsRow(_ fields: [String: MCPJSON]) -> some View {
    let stars = starCount(fields["stars"])
    HStack(spacing: 2) {
      ForEach(1...5, id: \.self) { value in
        Button { Task { await quickSave("stars", String(value)) } } label: {
          Text("★").font(.title3)
            .foregroundStyle(stars >= value ? liveGreen : liveGreen.opacity(0.25))
            .frame(minWidth: 34, minHeight: 44)
        }
        .buttonStyle(.plain).disabled(busy)
        .accessibilityLabel(language.text(.filmOutOfFive).replacingOccurrences(of: "{value}", with: String(value)))
      }
      if stars == 0 { Text(language.text(.collectionsUnrated)).font(.caption).foregroundStyle(.secondary) }
    }
    .accessibilityElement(children: .contain)
    .accessibilityLabel(language.text(.collectionsYourRating))
    .accessibilityIdentifier("collection-card-stars")
  }
  @ViewBuilder private func summary(_ current: CollectionCard, profile: CollectionCardProfile) -> some View {
    let fields = profile.fields
    if isFilm {
      if field("status") != nil { statusButtons(fields) }
      if field("stars") != nil { starsRow(fields) }
    } else {
      let status = scalarText(fields["status"]).trimmingCharacters(in: .whitespacesAndNewlines)
      if !status.isEmpty { Text(statusLabel(status)).font(.subheadline.weight(.medium)).foregroundStyle(liveGreen) }
    }
    let impression = scalarText(fields["impression"]).trimmingCharacters(in: .whitespacesAndNewlines)
    if !impression.isEmpty {
      Text(impression).font(.body).fixedSize(horizontal: false, vertical: true)
    } else if !profile.summary.isEmpty && profile.summary != profile.title {
      Text(profile.summary).font(.body).fixedSize(horizontal: false, vertical: true)
    }
    let extras = extraFields(current)
    if !extras.isEmpty {
      VStack(alignment: .leading, spacing: 6) {
        ForEach(extras) { entry in
          VStack(alignment: .leading, spacing: 1) {
            Text(fieldLabel(entry.field)).font(.caption).foregroundStyle(.secondary)
            Text(formatValue(entry.field, entry.value)).font(.subheadline).fixedSize(horizontal: false, vertical: true)
          }
        }
      }
    }
    if conflict {
      VStack(alignment: .leading, spacing: 8) {
        Text(language.text(.desktopSavedVersionChanged)).font(.footnote).foregroundStyle(.secondary)
        Button(language.text(.prefsRefresh)) { Task { await decide("refresh") } }
          .buttonStyle(.bordered).accessibilityIdentifier("collection-card-refresh")
      }.padding(10).background(Color.gray.opacity(0.1), in: RoundedRectangle(cornerRadius: 10))
    }
    footer(current)
  }
  @ViewBuilder private func footer(_ current: CollectionCard) -> some View {
    VStack(alignment: .leading, spacing: 6) {
      HStack(spacing: 8) {
        if current.source != nil {
          Button(language.text(.collectionsOpenNote)) { openSource(current) }
            .buttonStyle(.borderless).accessibilityIdentifier("collection-card-source")
        }
        Button(language.text(.contactDismiss)) { Task { await decide("dismiss") } }
          .buttonStyle(.borderless).accessibilityIdentifier("collection-card-dismiss")
        Spacer(minLength: 0)
      }
      HStack(spacing: 8) {
        Spacer(minLength: 0)
        if current.previous != nil {
          Button(language.text(.trashUndo)) { Task { await decide("undo") } }
            .buttonStyle(.bordered).accessibilityIdentifier("collection-card-undo")
        }
        Button(language.text(.collectionsEditEntry)) { startEdit() }
          .buttonStyle(.bordered).accessibilityIdentifier("collection-card-edit")
      }
    }
  }
  private func statusOptions(_ currentValue: String) -> [String] {
    var list = isFilm ? ["", "Want to watch", "Watching", "Watched"] : ["", "Want to read", "Reading", "Read"]
    if !currentValue.isEmpty && !list.contains(currentValue) { list.append(currentValue) }
    return list
  }
  @ViewBuilder private func editorLabel(_ text: String) -> some View {
    Text(text).font(.caption).foregroundStyle(.secondary)
  }
  @ViewBuilder private func statusEditor() -> some View {
    let value = fieldText["status"] ?? ""
    Picker(language.text(.filmViewingStatus), selection: Binding(get: { fieldText["status"] ?? "" }, set: { fieldText["status"] = $0 })) {
      ForEach(statusOptions(value), id: \.self) { option in
        Text(option.isEmpty ? "—" : statusLabel(option)).tag(option)
      }
    }.pickerStyle(.menu).accessibilityIdentifier("collection-card-field-status")
  }
  @ViewBuilder private func starsEditor() -> some View {
    Picker(language.text(.collectionsYourRating), selection: Binding(get: { fieldText["stars"] ?? "" }, set: { fieldText["stars"] = $0 })) {
      Text(language.text(.collectionsUnrated)).tag("")
      ForEach(1...5, id: \.self) { value in Text(String(value) + " ★").tag(String(value)) }
    }.pickerStyle(.menu).accessibilityIdentifier("collection-card-field-stars")
  }
  @ViewBuilder private func artworkEditor() -> some View {
    let options = ["Eclipse", "Rain", "Summit", "Noir", "Forest", "Summer", "Portrait", "Neon"]
    Picker(language.text(.filmCoverIllustration), selection: Binding(get: { fieldText["artwork"] ?? "" }, set: { fieldText["artwork"] = $0 })) {
      Text(language.text(.filmAuto)).tag("")
      ForEach(options, id: \.self) { value in Text(value).tag(value) }
    }.pickerStyle(.menu).accessibilityIdentifier("collection-card-field-artwork")
  }
  @ViewBuilder private func editorField(_ item: CollectionCardSchemaField) -> some View {
    let label = fieldLabel(item) + (item.isRequired == true ? " *" : "")
    if item.type == "boolean" {
      Toggle(label, isOn: Binding(get: { fieldBool[item.key] ?? false }, set: { fieldBool[item.key] = $0 }))
        .font(.subheadline).accessibilityIdentifier("collection-card-field-" + item.key)
    } else if item.type == "json" {
      editorLabel(label)
      TextField(label, text: textBinding(item.key), axis: .vertical)
        .lineLimit(2...6).textFieldStyle(.roundedBorder).font(.system(.footnote, design: .monospaced))
        .autocorrectionDisabled().textInputAutocapitalization(.never)
        .accessibilityIdentifier("collection-card-field-" + item.key)
    } else {
      editorLabel(label)
      TextField(label, text: textBinding(item.key))
        .textFieldStyle(.roundedBorder)
        .keyboardType(item.type == "number" ? .decimalPad : (item.type == "date" ? .numbersAndPunctuation : .default))
        .autocorrectionDisabled(item.type != "text")
        .accessibilityIdentifier("collection-card-field-" + item.key)
    }
  }
  @ViewBuilder private func editor(_ current: CollectionCard, profile: CollectionCardProfile) -> some View {
    VStack(alignment: .leading, spacing: 8) {
      editorLabel(titleLabel)
      TextField(titleLabel, text: $titleDraft).textFieldStyle(.roundedBorder)
        .accessibilityIdentifier("collection-card-title")
      if isFilm || isBook {
        if let item = field("status") {
          editorLabel(fieldLabel(item) + (item.isRequired == true ? " *" : ""))
          statusEditor()
        }
        if isFilm, let item = field("stars") {
          editorLabel(fieldLabel(item) + (item.isRequired == true ? " *" : ""))
          starsEditor()
        }
        if let item = field("impression") {
          editorLabel(fieldLabel(item) + (item.isRequired == true ? " *" : ""))
          TextField(language.text(.collectionsImpressionPlaceholder), text: textBinding("impression"), axis: .vertical)
            .lineLimit(2...5).textFieldStyle(.roundedBorder)
            .accessibilityIdentifier("collection-card-field-impression")
        }
        if isFilm, let item = field("artwork") {
          editorLabel(fieldLabel(item) + (item.isRequired == true ? " *" : ""))
          artworkEditor()
        }
      }
      let special: Set<String> = isFilm ? ["status", "impression", "stars", "artwork"] : isBook ? ["status", "impression"] : []
      ForEach((current.schema ?? []).filter { !special.contains($0.key) }) { item in
        editorField(item)
      }
      if conflict {
        Text(language.text(.desktopSavedVersionChanged)).font(.footnote).foregroundStyle(.secondary)
        Button(language.text(.prefsRefresh)) { Task { await decide("refresh") } }
          .buttonStyle(.bordered).accessibilityIdentifier("collection-card-refresh")
      }
      HStack(spacing: 8) {
        Button(language.text(.iosCancel)) { cancelEdit() }
          .buttonStyle(.bordered).accessibilityIdentifier("collection-card-cancel")
        Spacer(minLength: 0)
        Button(language.text(.iosSave)) { Task { await saveDraft() } }
          .buttonStyle(.borderedProminent).disabled(busy)
          .accessibilityIdentifier("collection-card-save")
      }
    }
  }
  var body: some View {
    let current = self.current
    if current.state == "dismissed" {
      HStack(spacing: 8) {
        Image(systemName: iconName(current.category?.id)).font(.caption).foregroundStyle(.secondary)
        Text(current.category?.name ?? "").font(.caption).foregroundStyle(.secondary)
        if let title = current.profile?.title ?? current.title, !title.isEmpty {
          Text(title).font(.subheadline.weight(.medium))
        }
      }.accessibilityIdentifier("collection-card-dismissed")
    } else if let profile = current.profile, current.category != nil {
      VStack(alignment: .leading, spacing: 9) {
        header(current, profile: profile)
        if editing {
          editor(current, profile: profile)
        } else {
          summary(current, profile: profile)
        }
        if !note.isEmpty {
          if noteError {
            Text(note).font(.footnote).foregroundStyle(.red)
              .fixedSize(horizontal: false, vertical: true)
              .accessibilityIdentifier("collection-card-note")
          } else {
            Text(note).font(.footnote).foregroundStyle(.secondary)
              .fixedSize(horizontal: false, vertical: true)
              .accessibilityIdentifier("collection-card-note")
          }
        }
      }
      .disabled(busy).tint(liveGreen)
      .onChange(of: card) { _, next in
        guard !busy, !editing, !conflict else { return }
        if next != current {
          receipt = next
          if let saved = next.profile { loadDraft(saved) }
          note = ""
          noteError = false
        }
      }
      .padding(14).background(liveGreen.opacity(0.06), in: RoundedRectangle(cornerRadius: 16))
      .accessibilityIdentifier("collection-card")
    }
  }
}

struct ChatPlaceCard: View {
  let card: PlaceCard
  let onSource: (SourceReference) -> Void
  @Environment(\.interfaceLanguage) private var language
  @State private var expanded = Set<String>()
  private var places: [PlaceCardPlace] { card.places ?? [] }
  private func countLabel(_ count: Int, one: InterfaceMessage, many: InterfaceMessage) -> String {
    language.text(count == 1 ? one : many).replacingOccurrences(of: "{count}", with: count.formatted())
  }
  private func subtitle() -> String {
    if let query = card.query?.trimmingCharacters(in: .whitespacesAndNewlines), !query.isEmpty { return query }
    return countLabel(places.count, one: .placesPlaceOne, many: .placesPlaceMany)
  }
  private func noteCount(_ place: PlaceCardPlace) -> String {
    countLabel(place.count ?? place.notes?.count ?? 0, one: .placesNoteOne, many: .placesNoteMany)
  }
  private func toggle(_ id: String) {
    if expanded.contains(id) { expanded.remove(id) } else { expanded.insert(id) }
  }
  @ViewBuilder private func noteContent(_ note: PlaceCardNote) -> some View {
    VStack(alignment: .leading, spacing: 1) {
      Text(note.title?.isEmpty == false ? note.title! : language.text(.placesUntitledNote)).font(.subheadline)
      if let captured = note.capturedAt, let date = RecordTimestamp.date(captured) {
        Text(date.formatted(date: .abbreviated, time: .omitted)).font(.caption).foregroundStyle(.secondary)
      }
    }
  }
  @ViewBuilder private func noteRow(_ note: PlaceCardNote) -> some View {
    if let version = note.version, version > 0 {
      Button {
        var ref = SourceReference(recordID: note.id, version: version, quote: note.quote ?? "")
        ref.coordinate = note.coordinate
        onSource(ref)
      } label: {
        noteContent(note).frame(maxWidth: .infinity, alignment: .leading).contentShape(Rectangle())
      }
      .buttonStyle(.plain).frame(minHeight: 36)
      .accessibilityIdentifier("place-card-note-" + note.id)
    } else {
      noteContent(note)
    }
  }
  var body: some View {
    if !places.isEmpty {
      VStack(alignment: .leading, spacing: 8) {
        HStack(spacing: 10) {
          Image(systemName: "mappin.and.ellipse").font(.body.weight(.medium)).foregroundStyle(liveGreen)
            .frame(width: 34, height: 34).background(liveGreen.opacity(0.1), in: RoundedRectangle(cornerRadius: 10))
            .accessibilityHidden(true)
          VStack(alignment: .leading, spacing: 1) {
            Text(subtitle()).font(.caption).foregroundStyle(.secondary)
            Text(language.text(.navPlaces)).font(.subheadline.weight(.semibold))
          }
          Spacer(minLength: 0)
        }
        ForEach(Array(places.enumerated()), id: \.element.id) { index, place in
          let open = expanded.contains(place.id)
          VStack(alignment: .leading, spacing: 0) {
            Button { toggle(place.id) } label: {
              HStack(alignment: .center, spacing: 10) {
                Image(systemName: "mappin").font(.subheadline).foregroundStyle(liveGreen).accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 2) {
                  Text(place.label).font(.subheadline.weight(.medium)).foregroundStyle(.primary)
                  let detail = [place.category, place.detail].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · ")
                  if !detail.isEmpty { Text(detail).font(.caption).foregroundStyle(.secondary) }
                }
                Spacer(minLength: 8)
                Text(noteCount(place)).font(.caption).foregroundStyle(.secondary)
                Image(systemName: "chevron.right").font(.caption.weight(.semibold)).foregroundStyle(.tertiary)
                  .rotationEffect(.degrees(open ? 90 : 0)).accessibilityHidden(true)
              }
              .frame(minHeight: 44).contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityValue(language.text(open ? .iosPlacesExpanded : .iosPlacesCollapsed))
            .accessibilityIdentifier("place-card-row-" + place.id)
            if open {
              VStack(alignment: .leading, spacing: 6) {
                ForEach(place.notes ?? []) { note in noteRow(note) }
              }.padding(.leading, 26).padding(.bottom, 10)
            }
            if index < places.count - 1 { Divider().opacity(0.6) }
          }
        }
      }
      .tint(liveGreen)
      .padding(14).background(liveGreen.opacity(0.06), in: RoundedRectangle(cornerRadius: 16))
      .accessibilityIdentifier("place-card")
    }
  }
}

private struct PersonEditor: View {
  let access: LibraryAccess
  @State private var card: PersonCard
  let applied: (PersonCard) -> Void
  @Environment(\.interfaceLanguage) private var language
  @Environment(\.dismiss) private var dismiss
  @State private var profile: PersonProfile
  @State private var tags: String
  @State private var busy = false
  @State private var failure: String?
  @State private var key = UUID()
  init(access: LibraryAccess, card: PersonCard, applied: @escaping (PersonCard) -> Void) {
    self.access = access
    _card = State(initialValue: card)
    self.applied = applied
    _profile = State(initialValue: card.profile ?? PersonProfile())
    _tags = State(initialValue: card.profile?.tags.joined(separator: ", ") ?? "")
  }
  @ViewBuilder private func field(_ label: InterfaceMessage, _ binding: Binding<String>, _ old: String?) -> some View {
    VStack(alignment: .leading, spacing: 4) {
      Text(language.text(label)).font(.caption).foregroundStyle(.secondary)
      TextField("", text: binding).accessibilityLabel(language.text(label))
      if let old, !old.isEmpty, old != binding.wrappedValue {
        Text(language.text(.contactPrevious).replacingOccurrences(of: "{value}", with: old))
          .font(.footnote).foregroundStyle(.secondary)
      }
    }
  }
  var body: some View {
    NavigationStack {
      Form {
        Section {
          field(.contactName, $profile.name, card.previous?.name)
          field(.contactAlias, $profile.alias, card.previous?.alias)
          field(.contactRelationship, $profile.relationship, card.previous?.relationship)
          field(.contactCompany, $profile.company, card.previous?.company)
        }
        Section { PersonMemoryField(text: $profile.notes, previous: card.previous?.notes) }
        Section {
          field(.contactPhone, $profile.phone, card.previous?.phone).keyboardType(.phonePad)
          field(.contactEmail, $profile.email, card.previous?.email).keyboardType(.emailAddress).textInputAutocapitalization(.never)
          field(.contactTags, $tags, card.previous?.tags.joined(separator: ", "))
        }
        if let failure { Text(failure).foregroundStyle(.red) }
        if !card.id.isEmpty && card.state == "pending" {
          Button(language.text(.contactDismiss), role: .destructive) { Task { await submit(false) } }
        }
      }.disabled(busy)
        .navigationTitle(language.text(card.target == nil ? .contactCreate : .contactUpdate))
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
          ToolbarItem(placement: .cancellationAction) { Button(language.text(.iosCancel)) { dismiss() }.disabled(busy) }
          ToolbarItem(placement: .confirmationAction) {
            Button(language.text(.iosNoteAccessSave)) { Task { await submit(true) } }
              .disabled(busy || profile.notes.utf16.count > 8000 || profile.name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
          }
        }
    }.interactiveDismissDisabled(busy).tint(liveGreen)
      .onChange(of: profile) { key = UUID() }.onChange(of: tags) { key = UUID() }
      .onChange(of: access.isCurrent) { if !access.isCurrent { dismiss() } }
  }
  private func submit(_ save: Bool) async {
    guard !busy, let client = access.client else { return }
    busy = true; failure = nil
    defer { busy = false }
    var data = profile
    data.tags = tags.components(separatedBy: CharacterSet(charactersIn: ",，、")).map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }.filter { !$0.isEmpty }
    do {
      let result = try await client.reviewPerson(card, profile: save ? data : nil, key: save ? key : UUID())
      try access.checkCurrent()
      applied(result); dismiss()
    } catch { failure = error.localizedDescription }
  }
}

private struct PeopleDirectoryView: View {
  let access: LibraryAccess
  @Environment(\.interfaceLanguage) private var language
  @State private var query = ""
  @State private var list: [PersonDirectory.Item] = []
  @State private var next: Int?
  @State private var draft: PersonCard?
  @State private var busy = false
  @State private var failure: String?
  @State private var request = UUID()
  var body: some View {
    List {
      ForEach(list) { item in
        Button {
          draft = PersonCard(id:"",state:"pending",profile:item.profile,previous:item.profile,target:item.target)
        } label: {
          PersonHeader(profile:item.profile,status:item.observation ?? item.profile.tags.joined(separator:" · "))
        }.foregroundStyle(.primary)
      }
      if busy { ProgressView() }
      if let failure { Text(failure) }
      if let next, !busy {
        Button(language.text(.shareNext)) { Task { await load(next) } }
      }
      if list.isEmpty && !busy && failure == nil { Text(language.text(.contactEmpty)).foregroundStyle(.secondary) }
    }
    .navigationTitle(language.text(.contactPeople))
    .searchable(text: $query, prompt: language.text(.contactFind))
    .toolbar {
      Button(language.text(.contactCreate), systemImage:"plus") {
        draft = PersonCard(id:"",state:"pending",profile:PersonProfile())
      }
    }
    .task(id: query) { await load(0) }
    .sheet(item: $draft) { item in
      PersonEditor(access:access,card:item) { _ in Task { await load(0) } }
    }
  }
  private func load(_ offset: Int) async {
    guard let client = access.client else { return }
    let token = UUID(); request = token; busy = true; failure = nil
    if offset == 0 { list = []; next = nil }
    defer { if token == request { busy = false } }
    do {
      if !query.isEmpty { try await Task.sleep(for: .milliseconds(180)) }
      let page = try await client.searchPeople(query,offset:offset)
      try access.checkCurrent()
      guard token == request else { return }
      list += page.items; next = page.nextOffset
    } catch { if !Task.isCancelled && token == request { failure = error.localizedDescription } }
  }
}
