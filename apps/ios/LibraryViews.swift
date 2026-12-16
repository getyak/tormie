import SwiftUI

@MainActor
struct LibraryAccess {
  let store: WorkspaceStore
  let epoch: UUID

  var isCurrent: Bool {
    guard store.connectionOwnerEpoch == epoch, let owner = store.identity, let user = store.session?.user.id,
      let origin = URL(string: store.serverAddress) else { return false }
    return (try? WorkspaceIdentity(baseURL: origin, userID: user)) == owner
  }
  var client: ServiceClient? { isCurrent ? store.client : nil }

  func checkCurrent() throws {
    try Task.checkCancellation()
    guard isCurrent else { throw CancellationError() }
  }
}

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
    default: "Object"
    }
  }
}

private extension LibraryEntry {
  func eventLabel(_ language: InterfaceLanguage) -> String {
    switch type {
    case "film.watch": language.text(.iosLibraryWatch)
    case "person.observation": language.text(.iosLibraryObservation)
    case "book.reading": language.text(.iosLibraryRead)
    default: "Library entry"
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
          if let moreError { Text(moreError).font(.footnote).foregroundStyle(.secondary) }
          if loadingMore { ProgressView("Loading more…") }
          else if cursorExpired { Button("Refresh results") { reload += 1 } }
          else { Button(moreError == nil ? "Load more" : "Retry loading more") { Task { await loadMore() } } }
        }
      } else if let error, presentedScope == scope {
        WorkspaceStateView(kind: .error, title: "Couldn’t open the Library", message: error,
          compact: true, actionTitle: "Try again", action: { reload += 1 })
      } else {
        ProgressView("Loading Library…")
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
      ContentUnavailableView("No entries for this object", systemImage: "books.vertical")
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
        } header: { Text("Interpretation") }
        if !entry.entities.isEmpty {
          Section(language.text(.iosLibraryObjects)) {
            ForEach(entry.entities) { object in
              NavigationLink { LibraryFeed(access: access, entity: object) } label: { LibraryObjectRow(entity: object) }
            }
          }
        }
        Section("Source") {
          NavigationLink { LibrarySourceDetail(access: access, source: entry.source) } label: {
            VStack(alignment: .leading, spacing: 6) {
              Text("Original · version \(entry.source.version)")
              if !entry.source.quote.isEmpty {
                Text(entry.source.quote).font(.footnote).foregroundStyle(.secondary).lineLimit(3)
              }
            }
          }.accessibilityIdentifier("library-entry-source")
        }
      }
      .workspaceList()
      .navigationTitle("Library entry")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItemGroup(placement: .topBarTrailing) {
          Button("Share this entry", systemImage: "square.and.arrow.up") { share = .libraryEntry(entry) }
            .labelStyle(.iconOnly).accessibilityIdentifier("library-entry-share")
          Menu {
            Button("Correct interpretation", systemImage: "pencil") { change = .correct }
            if !entry.relinkTypes.isEmpty { Button("Change linked object", systemImage: "link") { change = .relink } }
          } label: { Label("Entry actions", systemImage: "ellipsis.circle") }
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
  let access: LibraryAccess
  let source: LibrarySource
  @State private var snapshot: LibrarySourceSnapshot?
  @State private var failed = false
  @State private var reload = 0

  var body: some View {
    if access.isCurrent {
      ScrollView {
        VStack(alignment: .leading, spacing: 16) {
          Text("Version \(source.version)").font(.headline)
          if let snapshot {
            Text(snapshot.text).font(.body).lineSpacing(5).textSelection(.enabled)
            ForEach(snapshot.assets) { asset in
              LiveAssetView(client: access.client, asset: asset, identity: access.store.identity)
            }
          } else if failed {
            WorkspaceStateView(kind: .error, title: "Couldn’t open this version", compact: true,
              actionTitle: "Try again", action: { reload += 1 })
          } else {
            ProgressView("Loading source…")
          }
        }.padding(24).frame(maxWidth: .infinity, alignment: .leading)
      }.navigationTitle(source.coordinate == "derived_transcript" ? "Transcript" : "Original")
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
  @Environment(\.scenePhase) private var phase
  @State private var organization: LibraryRecordOrganization?
  @State private var error: String?
  @State private var resultNotice: String?
  @State private var retry = 0
  @State private var review: Review?

  private var status: String? { organization?.organization.status }
  private var statusTitle: String {
    if organization?.organization.excluded == true { return "Hidden from Agents" }
    return switch status {
    case "queued": "Waiting to organize"
    case "processing": "Organizing this note…"
    case "ready": organization?.organization.entries.isEmpty == true ? "No Library entries for this note" : "Organized"
    case "needs_review": "Needs review"
    case "failed": "Couldn’t organize this note"
    case "not_requested": "No organization requested"
    default: "Checking organization…"
    }
  }

  var body: some View {
    if access.isCurrent {
      List {
        Section {
          if let error {
            WorkspaceStateView(kind: .error, title: "Couldn’t check organization", message: error,
              compact: true, actionTitle: "Try again", action: { retry += 1 })
          } else if status == nil || status == "processing" || status == "queued" {
            ProgressView(statusTitle)
          } else {
            Text(statusTitle)
          }
          if let resultNotice { Text(resultNotice).font(.footnote).foregroundStyle(.secondary) }
        }
        if let entries = organization?.organization.entries, !entries.isEmpty {
          Section("Entries") { LibraryEntryLinks(access: access, entries: entries, onChange: { retry += 1 }) }
        }
        if let organization {
          ForEach(Array((organization.organization.review ?? []).enumerated()), id: \.offset) { item in
            if let entry = organization.organization.entries.first(where: { $0.id == item.element.entryId }),
              !item.element.candidates.isEmpty {
              Section {
                ForEach(item.element.candidates) { entity in
                  Button { review = .association(entry, entity) } label: { LibraryObjectRow(entity: entity) }
                }
              } header: { Text("Which object matches \(item.element.name)?") }
            }
          }
          if organization.organization.excluded != true && resultNotice == nil {
            Section {
              Button("Hide this note from Agents", systemImage: "eye.slash") { review = .exclude(organization.version) }
            } footer: { Text("The original remains in your Notes.") }
          }
        }
      }
      .workspaceList()
      .navigationTitle("Library organization")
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
  @State private var settings: LibrarySettings?
  @State private var saving = false
  @State private var error: String?
  @State private var reload = 0

  var body: some View {
    if access.isCurrent {
      List {
        Section {
          if let settings {
            Toggle(isOn: Binding(get: { settings.enabled }, set: { value in Task { await save(.organization, enabled: value) } })) {
              VStack(alignment: .leading, spacing: 4) {
                Text(settings.organization == nil ? "Organize new notes" : language.text(.prefsOrganizeNewTextNotesWithTormie))
                if let organization = settings.organization {
                  Text(organizationDetail(organization))
                    .font(.footnote)
                    .foregroundStyle(.secondary)
                }
              }
            }
            .disabled(saving || (!settings.enabled && settings.organization.map { !$0.supported || !$0.aiAllowed } == true))
            if let agentReadEnabled = settings.agentReadEnabled {
              Toggle(language.text(.prefsUseLibraryInAgentReplies), isOn: Binding(get: { agentReadEnabled }, set: { value in Task { await save(.agentReplies, enabled: value) } }))
                .disabled(saving)
            }
          } else if error == nil {
            ProgressView(language.text(.prefsReadingLibrarySettings))
          }
          if let error {
            WorkspaceStateView(kind: .error, title: "Couldn’t update Library settings", message: error,
              compact: true, actionTitle: "Reload settings", action: { reload += 1 })
          }
        } footer: { Text("These settings apply across devices signed into this account.") }
      }
      .workspaceList()
      .navigationTitle(language.text(.iosLibraryManage))
      .navigationBarTitleDisplayMode(.inline)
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
    case .correct: "Correct interpretation"
    case .relink: "Change linked object"
    case .excludeSource: "Hide note from Agents"
    }
  }

  var body: some View {
    NavigationStack {
      if access.isCurrent {
        Form {
          if reviewStarted {
            Section("Review change") {
              if let frozenSummary { Text(frozenSummary).textSelection(.enabled) }
              if let frozenEntity { LibraryObjectRow(entity: frozenEntity) }
              if operation == .excludeSource {
                Text("Agents will no longer use this note. The original stays in your Notes.")
                Text("Note version \(revision)").font(.footnote).foregroundStyle(.secondary)
              }
            }
          } else {
            switch operation {
            case .correct:
              Section("Interpretation") {
                TextEditor(text: $summary).frame(minHeight: 160).accessibilityLabel("Corrected interpretation")
              }
            case .relink:
              Section("Linked object") {
                if let initialEntity {
                  LibraryObjectRow(entity: initialEntity)
                } else {
                  if let types = entry?.relinkTypes, types.count > 1 {
                    Picker("Replace", selection: $relinkType) {
                      ForEach(types, id: \.self) { Text(LibraryObjectFilter.name(for: $0, language: language)).tag(Optional($0)) }
                    }
                  }
                  TextField("Search objects", text: $query)
                  if let searchError, searched == objectLookup {
                    Text(searchError).font(.footnote).foregroundStyle(.secondary)
                  } else if searched != objectLookup {
                    ProgressView("Looking up objects…")
                  } else if suggestions.isEmpty {
                    Text("No matching objects").foregroundStyle(.secondary)
                  } else {
                    ForEach(suggestions) { item in
                      Button { entity = item } label: {
                        HStack {
                          LibraryObjectRow(entity: item)
                          Spacer()
                          if entity?.id == item.id { Image(systemName: "checkmark").accessibilityLabel("Selected") }
                        }
                      }.buttonStyle(.plain)
                    }
                  }
                }
              }
            case .excludeSource:
              Section { Text("Hide this note from future Agent recall. You can still read it in Notes.") }
            }
          }
          if let error { Section { Text(error).font(.footnote).foregroundStyle(.secondary) } }
          Section {
            if let proposal {
              Button("Confirm change") { Task { await confirm(proposal) } }.disabled(busy)
            } else {
              Button(reviewStarted ? "Retry review" : "Review change") { Task { await propose() } }
                .disabled(busy || (!reviewStarted && !canReview))
            }
            if busy { ProgressView() }
          }
        }
        .navigationTitle(title)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() }.disabled(busy) } }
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
