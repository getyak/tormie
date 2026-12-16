import MapKit
import SwiftUI

@MainActor
struct NotePlacesAccess {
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

private extension NotePlaceRole {
  var title: String {
    switch self {
    case .captured: "Captured here"
    case .mentioned: "Mentioned"
    }
  }
  var explanation: String {
    switch self {
    case .captured: "Where you captured this note."
    case .mentioned: "A place mentioned in this note."
    }
  }
}

private extension NotePlace {
  var coordinate: CLLocationCoordinate2D? {
    guard let latitude, let longitude else { return nil }
    let value = CLLocationCoordinate2D(latitude: latitude, longitude: longitude)
    return CLLocationCoordinate2DIsValid(value) ? value : nil
  }
  var symbol: String { precision == .area ? "circle.dotted" : "mappin" }
  var precisionTitle: InterfaceMessage { precision == .area ? .iosPlacesArea : .iosPlacesPoint }
  func subtitle(_ language: InterfaceLanguage) -> String {
    [detail, language.text(precisionTitle), coordinate == nil ? language.text(.iosPlacesUnmapped) : ""]
      .filter { !$0.isEmpty }.joined(separator: " · ")
  }
}

private enum NotesMapStyle: String, CaseIterable, Identifiable {
  case standard = "Standard"
  case terrain = "Terrain"
  case satellite = "Satellite"

  var id: Self { self }
  var mapStyle: MapStyle {
    switch self {
    case .standard: .standard(emphasis: .muted, pointsOfInterest: .excludingAll)
    case .terrain: .standard(elevation: .realistic)
    case .satellite: .imagery
    }
  }
}

private struct SavedPlaceQuery: Equatable {
  let text: String
  let revision: Int
  let retry: Int
}

struct NotePlacesSheet: View {
  let access: NotePlacesAccess
  @Environment(\.dismiss) private var dismiss
  @Environment(\.timeZone) private var timeZone
  @Environment(\.interfaceLanguage) private var language
  @State private var page: NotePlacesPage?
  @State private var pageRevision = 0
  @State private var issue: String?
  @State private var loading = false
  @State private var selectedPlaceID: String?
  @State private var markerSelection: String?
  @State private var camera: MapCameraPosition = .automatic
  @AppStorage("tormie.places.map-style") private var style: NotesMapStyle = .standard
  @State private var queryInput = ""
  @State private var searchedQuery = ""
  @State private var searchMatchIDs: Set<String> = []
  @State private var searchIssue = false
  @State private var searchRetry = 0
  @ScaledMetric(relativeTo: .body) private var noteRowHeight = 46

  private var query: SavedPlaceQuery {
    SavedPlaceQuery(text: queryInput.trimmingCharacters(in: .whitespacesAndNewlines),
      revision: pageRevision, retry: searchRetry)
  }

  var body: some View {
    let request = query
    NavigationStack {
      Group {
        if access.isCurrent {
          ScrollViewReader { reader in
            List {
              if let issue {
                WorkspaceStateView(kind: .error, title: "Couldn’t load Places", message: issue, compact: true,
                  actionTitle: "Try again", action: { Task { await load() } })
              }
              if let page {
                places(page)
              } else if issue == nil {
                ProgressView("Loading Places…").frame(maxWidth: .infinity, minHeight: 88)
              }
            }.workspaceList()
              .onChange(of: markerSelection) { _, id in
                guard let id else { return }
                reader.scrollTo(id, anchor: .center)
                markerSelection = nil
              }
          }
          .searchable(text: $queryInput, placement: .navigationBarDrawer(displayMode: .always), prompt: language.text(.iosPlacesQuery))
          .refreshable { await load() }
        }
      }
      .navigationTitle(language.text(.navPlaces)).navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { WorkspaceCloseButton { dismiss() } }
        if page?.places.contains(where: { $0.place.coordinate != nil }) == true {
          ToolbarItem(placement: .topBarTrailing) {
            Menu {
              Picker("Map style", selection: $style) {
                ForEach(NotesMapStyle.allCases) { style in Text(style.rawValue).tag(style) }
              }
            } label: {
              Label("Map style", systemImage: "map").labelStyle(.iconOnly)
            }.accessibilityIdentifier("places-map-style")
          }
        }
      }
      .navigationDestination(for: NotePlaceReference.self) { note in
        PlaceOriginalReader(access: access, note: note, onReference: {
          access.store.referenceRecord($0)
          dismiss()
        }, onPlacesChanged: replacePage)
      }
    }.tint(liveGreen)
      .accessibilityIdentifier("notes-places")
      .task { await load() }
      .task(id: request) { await search(request) }
      .onChange(of: access.isCurrent) { _, current in if !current { dismiss() } }
  }

  @ViewBuilder private func places(_ page: NotePlacesPage) -> some View {
    let filtering = !query.text.isEmpty
    let groups = filtering ? page.places.filter { searchMatchIDs.contains($0.id) } : page.places
    if filtering && searchedQuery != query.text {
      ProgressView("Searching saved places…").frame(maxWidth: .infinity, minHeight: 70)
    } else if filtering && searchIssue {
      WorkspaceStateView(kind: .error, title: "Couldn’t search saved places", compact: true,
        actionTitle: "Try again", action: { searchRetry += 1 })
    } else if filtering && groups.isEmpty {
      ContentUnavailableView.search(text: query.text).listRowBackground(Color.clear)
    } else if groups.isEmpty {
      ContentUnavailableView(language.text(.iosPlacesEmpty), systemImage: "mappin.and.ellipse",
        description: Text(language.text(.iosPlacesHint)))
        .listRowBackground(Color.clear)
    } else {
      let mapped = groups.filter { $0.place.coordinate != nil }
      if !mapped.isEmpty {
        Section {
          map(mapped)
            .listRowInsets(EdgeInsets())
            .listRowBackground(Color.clear)
        } footer: {
          if mapped.contains(where: { $0.place.precision == .area }) {
            Label(language.text(.iosPlacesArea), systemImage: "circle.dotted").font(.footnote)
          }
        }
      }

      Section {
        ForEach(groups) { entry in
          let expanded = selectedPlaceID == entry.id
          let count = Set(entry.notes.map(\.id)).count
          Button {
            if expanded {
              selectedPlaceID = nil
              camera = overview(of: mapped)
            } else {
              choose(entry, center: true)
            }
          } label: {
            HStack(spacing: 10) {
              PlaceName(place: entry.place)
              Spacer(minLength: 0)
              Text(count.formatted()).font(.subheadline.monospacedDigit()).foregroundStyle(liveReadingAnnotation)
                .accessibilityLabel(count == 1 ? "1 note" : "\(count) notes")
              Image(systemName: expanded ? "chevron.up" : "chevron.down")
                .font(.caption.weight(.semibold)).foregroundStyle(liveGreen).accessibilityHidden(true)
            }.frame(minHeight: noteRowHeight).contentShape(Rectangle())
          }.buttonStyle(.plain)
            .accessibilityValue(expanded ? "Expanded" : "Collapsed")
            .accessibilityAddTraits(expanded ? .isSelected : [])
            .accessibilityIdentifier("places-saved-" + entry.id)
            .id(entry.id)
          if expanded {
            ForEach(entry.notes, id: \.self) { note in
              noteLink(note, showsRole: true).padding(.leading, 32)
                .listRowBackground(liveSurface)
            }
          }
        }
      } header: {
        Text(language.text(.iosPlacesSaved))
      }
    }

    if !filtering && !page.unlocated.isEmpty {
      Section {
        ForEach(page.unlocated, id: \.self) { noteLink($0, showsRole: false) }
      } header: {
        Text(language.text(.iosPlacesRecent))
      }
    }
  }

  private func map(_ groups: [NotePlaceGroup]) -> some View {
    Map(position: $camera, interactionModes: [.pan, .zoom, .pitch, .rotate]) {
      ForEach(groups) { group in
        if let coordinate = group.place.coordinate {
          Annotation(group.place.label, coordinate: coordinate) {
            Button {
              choose(group, center: false)
              markerSelection = group.id
            } label: {
              Image(systemName: group.place.symbol).font(.body.weight(.semibold))
                .foregroundStyle(selectedPlaceID == group.id ? Color(.systemBackground) : liveGreen)
                .frame(width: 34, height: 34)
                .background(selectedPlaceID == group.id ? liveGreen : livePaper,
                  in: .circle)
                .overlay { Circle().strokeBorder(liveGreen.opacity(0.32)) }
                .frame(width: 44, height: 44)
                .contentShape(Rectangle())
            }.buttonStyle(.plain)
              .accessibilityLabel(group.place.label)
              .accessibilityValue(language.text(group.place.precisionTitle))
              .accessibilityAddTraits(selectedPlaceID == group.id ? .isSelected : [])
          }.annotationTitles(groups.count == 1 ? .visible : .hidden)
        }
      }
    }
    .mapStyle(style.mapStyle)
    .mapControls { MapCompass(); MapScaleView() }
    .frame(height: 232)
    .clipShape(.rect(cornerRadius: 20))
    .overlay(alignment: .topLeading) {
      Button {
        camera = overview(of: groups)
        selectedPlaceID = nil
      } label: {
        Image(systemName: "viewfinder").font(.body.weight(.semibold))
          .frame(width: 44, height: 44).background(.regularMaterial, in: .circle)
      }.buttonStyle(.plain).foregroundStyle(.primary).padding(10)
        .accessibilityLabel("Show all places")
    }
    .accessibilityIdentifier("notes-places-map")
  }

  private func noteLink(_ note: NotePlaceReference, showsRole: Bool) -> some View {
    NavigationLink(value: note) {
      VStack(alignment: .leading, spacing: 4) {
        Text(note.title).font(.body).lineLimit(3)
        let timestamp = RecordTimestamp.date(note.capturedAt).map { RecordTimestamp.cardLabel($0, timeZone: timeZone) }
        let metadata = [timestamp, showsRole ? note.role?.title : nil].compactMap { $0 }.joined(separator: " · ")
        if !metadata.isEmpty { Text(metadata).font(.caption).foregroundStyle(.secondary) }
      }.frame(minHeight: noteRowHeight, alignment: .leading)
    }.accessibilityIdentifier("place-note-" + note.id)
  }

  private func choose(_ group: NotePlaceGroup, center: Bool) {
    selectedPlaceID = group.id
    if center, group.place.coordinate != nil { camera = overview(of: [group]) }
  }

  // MapKit zooms a lone annotation down to a building, even for a city-level place.
  private func overview(of groups: [NotePlaceGroup]) -> MapCameraPosition {
    let mapped = groups.map(\.place).filter { $0.coordinate != nil }
    guard let place = mapped.first, let coordinate = place.coordinate,
      mapped.allSatisfy({ $0.latitude == place.latitude && $0.longitude == place.longitude })
    else { return .automatic }
    let distance = mapped.contains { $0.precision == .area } ? 24_000.0 : 2_400.0
    return .region(MKCoordinateRegion(center: coordinate, latitudinalMeters: distance, longitudinalMeters: distance))
  }

  private func replacePage(_ result: NotePlacesPage) {
    guard access.isCurrent else { return }
    let locationsChanged = page?.places.map(\.place) != result.places.map(\.place)
    pageRevision += 1
    page = result
    issue = nil
    if let selectedPlaceID, !result.places.contains(where: { $0.id == selectedPlaceID }) {
      self.selectedPlaceID = nil
    }
    if locationsChanged && selectedPlaceID == nil {
      camera = overview(of: result.places)
    }
  }

  private func load() async {
    guard !loading, let client = access.client else { return }
    let revision = pageRevision
    loading = true
    defer { loading = false }
    issue = nil
    do {
      let result = try await client.notePlaces()
      try access.checkCurrent()
      guard pageRevision == revision else { return }
      replacePage(result)
    } catch {
      if access.isCurrent && !Task.isCancelled && pageRevision == revision {
        issue = placeLoadMessage(error)
      }
    }
  }

  private func search(_ request: SavedPlaceQuery) async {
    guard query == request, !Task.isCancelled else { return }
    guard !request.text.isEmpty else {
      if !searchedQuery.isEmpty { camera = overview(of: page?.places ?? []); selectedPlaceID = nil }
      searchedQuery = ""
      searchMatchIDs = []
      searchIssue = false
      return
    }
    guard let client = access.client else { return }
    do {
      try await Task.sleep(for: .milliseconds(300))
      try access.checkCurrent()
      guard query == request else { return }
      let results = try await client.searchSavedNotePlaces(query: request.text)
      try access.checkCurrent()
      guard query == request else { return }
      let matches = Set(results.places.map(\.id))
      if matches != searchMatchIDs || searchedQuery != request.text {
        selectedPlaceID = nil
        camera = overview(of: (page?.places ?? []).filter { matches.contains($0.id) })
      }
      searchMatchIDs = matches
      searchedQuery = request.text
      searchIssue = false
    } catch {
      if access.isCurrent && !Task.isCancelled && query == request {
        searchedQuery = request.text
        searchIssue = true
      }
    }
  }
}

private struct PlaceName: View {
  @Environment(\.interfaceLanguage) private var language
  let place: NotePlace
  var body: some View {
    HStack(spacing: 10) {
      Image(systemName: place.symbol).font(.body).foregroundStyle(liveGreen)
        .frame(width: 22).accessibilityHidden(true)
      VStack(alignment: .leading, spacing: 4) {
        Text(place.label).font(.body.weight(.medium)).foregroundStyle(liveInk)
        Text(place.subtitle(language)).font(.footnote).foregroundStyle(liveReadingAnnotation)
      }
    }.accessibilityElement(children: .combine)
  }
}

private struct PlaceOriginalReader: View {
  let access: NotePlacesAccess
  let note: NotePlaceReference
  let onReference: (ServiceRecord) -> Void
  let onPlacesChanged: (NotePlacesPage) -> Void
  @State private var record: ServiceRecord?
  @State private var issue: String?
  @State private var reload = 0
  @State private var editingPlaces = false

  var body: some View {
    Group {
      if access.isCurrent {
        if let record {
          RecordSearchReader(store: access.store, epoch: access.epoch, snapshot: record, onReference: onReference,
            onManagePlaces: { editingPlaces = true })
        } else if let issue {
          WorkspaceStateView(kind: .error, title: "Couldn’t open this note", message: issue,
            actionTitle: "Try again", action: { reload += 1 }).navigationTitle("Note")
        } else {
          WorkspaceStateView(kind: .loading, title: "Opening the original…").navigationTitle("Note")
        }
      }
    }.navigationBarTitleDisplayMode(.inline)
      .sheet(isPresented: $editingPlaces) {
        NotePlaceEditor(access: access, recordID: note.id, onSaved: onPlacesChanged)
      }.task(id: reload) { await load() }
  }

  private func load() async {
    guard let client = access.client else { return }
    issue = nil
    do {
      let result = try await client.record(note.id).record
      try access.checkCurrent()
      guard result.id.caseInsensitiveCompare(note.id) == .orderedSame else {
        throw WorkspaceError.invalidResponse
      }
      record = result
    } catch {
      if access.isCurrent && !Task.isCancelled {
        if (error as? ServiceRequestError)?.status == 404 {
          issue = "This note may have been deleted. Return to Places to refresh the map."
        } else {
          issue = "Check your connection to Tormie and try again."
        }
      }
    }
  }
}

private struct PlaceSearchRequest: Hashable {
  let query: String
  let discover: Bool
  let revision: Int
}

struct NotePlaceEditor: View {
  let access: NotePlacesAccess
  let recordID: String
  var onSaved: (NotePlacesPage) -> Void = { _ in }
  @Environment(\.dismiss) private var dismiss
  @State private var page: NotePlacesPage?
  @State private var pageIssue: String?
  @State private var loadRevision = 0
  @State private var role: NotePlaceRole = .mentioned
  @State private var query = ""
  @State private var discover = false
  @State private var searchRevision = 0
  @State private var searchResult: NotePlaceSearchResponse?
  @State private var completedSearch: PlaceSearchRequest?
  @State private var discoveryAvailable = false
  @State private var searchIssue: String?
  @State private var selectedPlace: NotePlace?
  @State private var saving = false
  @State private var saveIssue: String?

  private var searchRequest: PlaceSearchRequest {
    PlaceSearchRequest(query: query.trimmingCharacters(in: .whitespacesAndNewlines),
      discover: discover, revision: searchRevision)
  }
  private var currentPlace: NotePlace? {
    page?.places.first { group in
      group.notes.contains { $0.id.caseInsensitiveCompare(recordID) == .orderedSame && $0.role == role }
    }?.place
  }
  private var searchIsPending: Bool { completedSearch != searchRequest }
  private var canDiscover: Bool { discoveryAvailable && searchRequest.query.count >= 2 }
  private var canSave: Bool {
    access.isCurrent && !saving && selectedPlace?.selectionToken != nil && selectedPlace?.id != currentPlace?.id
  }
  private var queryInput: Binding<String> {
    Binding(get: { query }, set: { value in
      guard value != query else { return }
      let previousQuery = searchRequest.query
      query = value
      guard searchRequest.query != previousQuery else { return }
      discover = false
      searchRevision += 1
      searchResult = nil
      searchIssue = nil
      selectedPlace = nil
      saveIssue = nil
    })
  }

  var body: some View {
    let request = page != nil ? searchRequest : nil
    NavigationStack {
      Group {
        if access.isCurrent {
          List {
            if page != nil {
              fields
            } else if let pageIssue {
              WorkspaceStateView(kind: .error, title: "Couldn’t load places for this note", message: pageIssue,
                compact: true, actionTitle: "Try again", action: { loadRevision += 1 })
            } else {
              ProgressView("Loading places for this note…").frame(maxWidth: .infinity, minHeight: 88)
            }
          }.listStyle(.insetGrouped).scrollDismissesKeyboard(.interactively)
        }
      }
      .navigationTitle("Manage Places").navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() }.disabled(saving) }
        ToolbarItem(placement: .confirmationAction) {
          Button("Save") {
            guard let token = selectedPlace?.selectionToken else { return }
            let chosenRole = role
            Task { await save(token: token, role: chosenRole) }
          }.disabled(!canSave).accessibilityIdentifier("note-place-save")
        }
      }
    }.tint(liveGreen).interactiveDismissDisabled(saving)
      .task(id: loadRevision) { await load() }
      .task(id: request) { if let request { await search(request) } }
      .onChange(of: access.isCurrent) { _, current in if !current { dismiss() } }
  }

  @ViewBuilder private var fields: some View {
    Section {
      Picker("Place in this note", selection: $role) {
        ForEach(NotePlaceRole.allCases) { role in Text(role.title).tag(role) }
      }
      if let currentPlace {
        PlaceName(place: currentPlace)
        Button("Remove place", systemImage: "minus.circle", role: .destructive) {
          let chosenRole = role
          Task { await save(token: nil, role: chosenRole) }
        }.frame(minHeight: 44).accessibilityIdentifier("note-place-remove")
      }
    } footer: {
      Text(role.explanation)
    }.disabled(saving)

    Section {
      TextField("Search by place name", text: queryInput)
        .textContentType(.location).submitLabel(.search)
        .accessibilityIdentifier("note-place-query")
      if canDiscover {
        Button {
          discover = true
          searchRevision += 1
          searchIssue = nil
        } label: {
          Label("Find New Places", systemImage: "magnifyingglass")
            .frame(minHeight: 44)
        }.disabled(discover && searchIsPending)
          .accessibilityIdentifier("note-place-discover")
      }
    } footer: {
      if canDiscover {
        Text("Find New Places sends the text in this field to public map sources.")
      }
    }.disabled(saving)

    Section {
      if searchIsPending { ProgressView("Finding places…") }
      if let searchIssue {
        Text(searchIssue).font(.footnote).foregroundStyle(.secondary)
        Button("Retry place search") { searchRevision += 1 }.frame(minHeight: 44)
      }
      if searchResult?.discoveryUnavailable == true {
        Text("New place search is temporarily unavailable. Saved matches are shown here.")
          .font(.footnote).foregroundStyle(.secondary)
      }
      if let searchResult {
        if searchResult.places.isEmpty && !searchIsPending && searchIssue == nil {
          Text(searchRequest.query.isEmpty ? "Enter a place name to search saved places." : "No matching places.")
            .foregroundStyle(.secondary)
        }
        ForEach(searchResult.places) { place in
          Button {
            selectedPlace = place
            saveIssue = nil
          } label: {
            HStack {
              PlaceName(place: place).foregroundStyle(.primary)
              Spacer(minLength: 8)
              if selectedPlace?.id == place.id || (selectedPlace == nil && currentPlace?.id == place.id) {
                Image(systemName: "checkmark").foregroundStyle(liveGreen).accessibilityHidden(true)
              }
            }.frame(minHeight: 44)
          }.disabled(place.selectionToken == nil)
            .accessibilityValue(selectedPlace?.id == place.id ? "Selected" : "")
            .accessibilityIdentifier("note-place-candidate-" + place.id)
        }
      }
    } header: {
      Text(searchRequest.query.isEmpty ? "Suggestions" : "Matches")
    }.disabled(saving)

    if let saveIssue {
      Section {
        Text(saveIssue).font(.footnote).foregroundStyle(.secondary)
      }
    }
    if saving { ProgressView("Saving place…") }
  }

  private func load() async {
    guard let client = access.client else { return }
    pageIssue = nil
    do {
      let snapshot = try await client.notePlaces(recordID: recordID)
      try access.checkCurrent()
      let roles = snapshot.places.flatMap(\.notes).compactMap(\.role)
      if roles.contains(.captured) && !roles.contains(.mentioned) { role = .captured }
      page = snapshot
    } catch {
      if access.isCurrent && !Task.isCancelled { pageIssue = placeLoadMessage(error) }
    }
  }

  private func search(_ request: PlaceSearchRequest) async {
    guard let client = access.client else { return }
    do {
      if !request.discover && !request.query.isEmpty { try await Task.sleep(for: .milliseconds(300)) }
      try access.checkCurrent()
      guard searchRequest == request else { return }
      let result = try await client.searchNotePlaces(query: request.query,
        recordID: request.query.isEmpty ? recordID : nil, discover: request.discover)
      try access.checkCurrent()
      guard searchRequest == request else { return }
      searchResult = result
      discoveryAvailable = result.discoveryAvailable
      searchIssue = nil
      completedSearch = request
    } catch {
      if access.isCurrent && !Task.isCancelled && searchRequest == request {
        searchIssue = "Couldn’t search places. Check your connection and try again."
        completedSearch = request
      }
    }
  }

  private func save(token: String?, role: NotePlaceRole) async {
    guard !saving, let client = access.client else { return }
    saving = true
    saveIssue = nil
    defer { saving = false }
    do {
      let updated = try await client.setNotePlace(recordID: recordID, role: role, selectionToken: token)
      try access.checkCurrent()
      onSaved(updated)
      dismiss()
    } catch {
      guard access.isCurrent && !Task.isCancelled else { return }
      if token != nil, (error as? ServiceRequestError)?.code == "invalid_place_selection" {
        selectedPlace = nil
        discover = false
        searchRevision += 1
        saveIssue = "This place choice may have expired. Search for it and choose it again."
      } else if (error as? ServiceRequestError)?.status == 404 {
        saveIssue = "This note is no longer available."
      } else {
        saveIssue = "Couldn’t confirm the place change. Try again when you’re connected."
      }
    }
  }
}

private func placeLoadMessage(_ error: Error) -> String {
  if let response = error as? ServiceRequestError, [404, 405, 501].contains(response.status) {
    return "Places isn’t available on this Tormie service."
  }
  return "Check your connection to Tormie and try again."
}
