import CryptoKit
import Foundation
import Observation

@MainActor @Observable final class WorkspaceStore {
  var serverAddress =
    ProcessInfo.processInfo.environment["TORMIE_SERVICE_URL"] ?? UserDefaults.standard.string(
      forKey: "tormie.live.server") ?? "https://smile-m4-minimac-mini.tail25e61f.ts.net:18443"
  var config: ServiceConfig?
  var session: ServiceSession?
  var state: CachedWorkspace?
  private(set) var recordFeed = RecordFeedSnapshot.empty
  var error: String?
  var notice: String?
  var busy = false
  var loadingRecords = false
  var loadingMessages = false
  var savingMessage = false
  var refreshing = false
  var hasLoadedWorkspace = false
  var syncing = false
  var nextRecordCursor: String?
  var nextMessageCursor: String?
  var totalRecords = 0
  var reference: SourceReference?
  // In-memory presentation only; neither wire sources nor the durable outbox includes media.
  var referenceRecordSnapshot: ServiceRecord?
  var referenceSelectionRevision = 0
  private var sentReferenceAssets: [String: [ServiceAsset]] = [:]
  @ObservationIgnored private var sentReferenceOrder: [String] = []
  var recordDraft = ""
  var messageDraft = ""
  var aiAfterCapture =
    UserDefaults.standard.object(forKey: "tormie.live.capture-ai") as? Bool ?? true
  var activeRuns: Set<String> = []
  var runDrafts: [String: String] = [:]
  var replyRevision = 0
  var query = ""
  var searching = false
  var selectedRecord: ServiceRecord?
  var inspectedRecord: RecordResponse?
  var detailLoading = false
  var detailError: String?
  @ObservationIgnored private let cache: WorkspaceDisk
  @ObservationIgnored private let recordFeedBuilder = RecordFeedBuilder()
  @ObservationIgnored private var recordCalendar = Calendar.current
  @ObservationIgnored private var publishedRecordCalendar: Calendar?
  init(cache: WorkspaceDisk = WorkspaceDisk()) { self.cache = cache }
  @ObservationIgnored private var diskRevision = 0
  @ObservationIgnored private var generation = UUID()
  @ObservationIgnored private var detailRequestID = UUID()
  @ObservationIgnored private var syncTask: Task<Void, Never>?
  @ObservationIgnored private var pollingGeneration: UUID?
  @ObservationIgnored private var syncPaused = false
  @ObservationIgnored private var pollTasks: [String: Task<Void, Never>] = [:]
  var records: [ServiceRecord] { state?.records ?? [] }
  var messages: [ServiceMessage] { state?.messages ?? [] }
  var pending: [QueuedCapture] { state?.pending.items ?? [] }
  var pendingMessages: [QueuedMessage] { state?.pendingMessages ?? [] }
  var client: ServiceClient? {
    try? ServiceClient(
      baseURL: URL(string: serverAddress) ?? URL(fileURLWithPath: "/"), token: session?.accessToken)
  }
  var userID: String { session?.user.id.uuidString.lowercased() ?? "" }
  func configure() async {
    guard let url = URL(string: serverAddress), let service = try? ServiceClient(baseURL: url)
    else {
      error = WorkspaceError.invalidServer.localizedDescription
      return
    }
    error = nil
    busy = true
    defer { busy = false }
    do {
      // A known Keychain owner can reopen their local originals while offline.
      // Network configuration and server authentication still gate all sync.
      if let saved = try SessionVault(origin: url.absoluteString).read() {
        try await activate(saved)
      }
      let loaded = try await service.config()
      config = loaded
      UserDefaults.standard.set(serverAddress, forKey: "tormie.live.server")
      if session != nil { await refresh() }
    } catch { self.error = friendly(error) }
  }
  func login(email: String, password: String, register: Bool) async {
    guard let client else {
      error = WorkspaceError.invalidServer.localizedDescription
      return
    }
    busy = true
    error = nil
    notice = nil
    defer { busy = false }
    do {
      let result = try await client.signIn(email: email, password: password, register: register)
      if result.confirmationRequired == true {
        notice = "Check your email to confirm your account, then sign in."
        return
      }
      try await accept(result)
      await refresh()
    } catch { self.error = friendly(error) }
  }
  func accept(_ response: AuthResponse) async throws {
    guard let user = response.user, let token = response.accessToken, !token.isEmpty,
      let url = URL(string: serverAddress)
    else { throw WorkspaceError.invalidResponse }
    let next = ServiceSession(user: user, accessToken: token, expiresAt: response.expiresAt)
    try SessionVault(origin: url.absoluteString).save(next)
    try await activate(next)
  }
  func activate(_ next: ServiceSession) async throws {
    guard let url = URL(string: serverAddress) else { throw WorkspaceError.invalidServer }
    let identity = try WorkspaceIdentity(baseURL: url, userID: next.user.id)
    let local = try await cache.load(identity: identity) ?? CachedWorkspace(identity: identity)
    generation = UUID()
    savingMessage = false
    resetRecordDetail()
    syncTask?.cancel()
    syncTask = nil
    pollTasks.values.forEach { $0.cancel() }
    pollTasks = [:]
    activeRuns = []
    runDrafts = [:]
    recordFeed = .empty
    publishedRecordCalendar = nil
    clearReference()
    clearSentReferenceAssets()
    recordDraft = ""
    messageDraft = ""
    nextRecordCursor = nil
    nextMessageCursor = nil
    query = ""
    hasLoadedWorkspace = false
    refreshing = false
    session = next
    syncPaused = false
    state = local
    try await applyRecords([])
  }
  func exchange(code: String) async {
    guard let client else { return }
    busy = true
    defer { busy = false }
    do {
      try await accept(try await client.exchange(code: code))
      await refresh()
    } catch { self.error = friendly(error) }
  }
  func logout() async {
    let service = client
    generation = UUID()
    let stamp = generation
    savingMessage = false
    resetRecordDetail()
    syncTask?.cancel()
    syncTask = nil
    pollTasks.values.forEach { $0.cancel() }
    activeRuns = []
    runDrafts = [:]
    do {
      if let url = URL(string: serverAddress) {
        try SessionVault(origin: url.absoluteString).clear()
      }
      session = nil
      state = nil
      recordFeed = .empty
      publishedRecordCalendar = nil
      await recordFeedBuilder.clear()
      guard generation == stamp else { return }
      clearReference()
      clearSentReferenceAssets()
      recordDraft = ""
      messageDraft = ""
      error = nil
      notice = nil
      refreshing = false
      try await service?.logout()
    } catch {
      self.error = "Signed out on this device. The service could not confirm session revocation."
    }
  }
  func refresh() async {
    guard let client, session != nil, !refreshing else { return }
    let stamp = generation
    refreshing = true
    error = nil
    defer { if stamp == generation { refreshing = false } }
    do {
      let proof = try await client.session()
      guard stamp == generation else { return }
      guard proof.user?.id == session?.user.id else { throw WorkspaceError.notAuthenticated }
      if config == nil {
        let loaded = try await client.config()
        guard stamp == generation else { return }
        config = loaded
      }
      async let notes = client.records(query: query)
      async let chat = client.messages()
      let (page, conversation) = try await (notes, chat)
      guard stamp == generation else { return }
      try await applyRecords(page.records)
      guard stamp == generation else { return }
      nextRecordCursor = page.nextCursor
      totalRecords = page.total
      applyMessages(conversation.messages)
      nextMessageCursor = conversation.nextCursor
      hasLoadedWorkspace = true
      try await persist()
      error = nil
      notice = "Checking for changes…"
      await flush()
      guard stamp == generation, !Task.isCancelled else { return }
      await synchronize()
      startSync()
    } catch { if stamp == generation { self.error = friendly(error) } }
  }
  func loadMoreRecords() async {
    guard !loadingRecords, let cursor = nextRecordCursor, let client else { return }
    loadingRecords = true
    defer { loadingRecords = false }
    let stamp = generation
    do {
      let page = try await client.records(cursor: cursor, query: query)
      guard stamp == generation else { return }
      try await applyRecords(page.records)
      guard stamp == generation else { return }
      nextRecordCursor = page.nextCursor
      totalRecords = page.total
      try await persist()
    } catch { if stamp == generation { self.error = friendly(error) } }
  }
  func loadOlderMessages() async {
    guard !loadingMessages, let cursor = nextMessageCursor, let client else { return }
    loadingMessages = true
    defer { loadingMessages = false }
    let stamp = generation
    do {
      let page = try await client.messages(cursor: cursor)
      guard stamp == generation else { return }
      applyMessages(page.messages)
      nextMessageCursor = page.nextCursor
      try await persist()
    } catch { if stamp == generation { self.error = friendly(error) } }
  }
  func search() async -> [ServiceRecord] {
    guard let client else { return [] }
    searching = true
    defer { searching = false }
    let stamp = generation
    do {
      let page = try await client.records(query: query)
      guard stamp == generation else { return [] }
      return page.records
    } catch {
      self.error = friendly(error)
      return []
    }
  }
  func saveRecord() async -> Bool {
    guard let text = OriginalText.validate(recordDraft), state != nil else { return false }
    let capture = QueuedCapture(text: text, createdAt: Self.timestamp())
    state?.pending.enqueue(capture)
    do { try await persist() } catch {
      state?.pending.acknowledge(capture.id)
      self.error = WorkspaceError.storage.localizedDescription
      return false
    }
    recordDraft = ""
    notice = "Saved on this device. Waiting to sync."
    await flush()
    return true
  }
  func confirmAudioCapture(_ capture: QueuedCapture, identity: WorkspaceIdentity) async throws
    -> ServiceRecord
  {
    guard state?.identity == identity, let client else { throw AudioDraftError.wrongOwner }
    let stamp = generation
    let response = try await client.create(capture)
    guard stamp == generation, state?.identity == identity, !Task.isCancelled else {
      throw CancellationError()
    }
    try await applyRecords([response.record])
    guard stamp == generation, state?.identity == identity else { throw AudioDraftError.wrongOwner }
    try await persist()
    guard stamp == generation, state?.identity == identity, !Task.isCancelled else {
      throw CancellationError()
    }
    notice = "Saved and synced."
    if aiAfterCapture, config?.capabilities.ai == true {
      do {
        let run = try await client.feedback(response.record, idempotency: capture.id)
        guard stamp == generation, state?.identity == identity, !Task.isCancelled else {
          throw CancellationError()
        }
        watch(run)
      } catch is CancellationError { throw CancellationError() } catch {
        if stamp == generation {
          self.error = "Recording synced. AI feedback did not start; you can request it later."
        }
      }
    }
    return response.record
  }
  func saveVoice(_ response: VoiceResponse) async throws {
    let capture = QueuedCapture(
      text: response.transcript.text, createdAt: Self.timestamp(), kind: "audio",
      asset: response.asset, transcriptProvider: response.transcript.provider)
    state?.pending.enqueue(capture)
    try await persist()
    notice = "Audio retained. Transcript is derived from the recording."
    await flush()
  }
  func saveAttachment(asset: ServiceAsset, kind: String) async throws {
    let capture = QueuedCapture(text: "", createdAt: Self.timestamp(), kind: kind, asset: asset)
    state?.pending.enqueue(capture)
    try await persist()
    notice = "Saved on this device. Waiting to sync."
    await flush()
  }
  func sendMessage() async {
    guard !savingMessage, let text = OriginalText.validate(messageDraft), state != nil else { return }
    savingMessage = true
    let stamp = generation
    let selectedReference = reference
    let selectedRevision = referenceSelectionRevision
    let selectedAssets = selectedReference.map { referenceAssets(for: $0) } ?? []
    let item = QueuedMessage(
      text: text, sources: selectedReference.map { [$0] } ?? [], requestAI: config?.capabilities.ai == true,
      createdAt: Self.timestamp())
    state?.pendingMessages.append(item)
    do { try await persist() } catch {
      guard generation == stamp else { return }
      savingMessage = false
      state?.pendingMessages.removeAll { $0.id == item.id }
      self.error = WorkspaceError.storage.localizedDescription
      return
    }
    guard generation == stamp else { return }
    // Release local-save exclusion before network delivery; offline sync must not block a new draft.
    savingMessage = false
    if let selectedReference, !selectedAssets.isEmpty {
      retainSentReferenceAssets(selectedAssets, for: selectedReference)
    }
    if messageDraft == text { messageDraft = "" }
    if referenceSelectionRevision == selectedRevision, reference == selectedReference {
      clearReference()
    }
    notice = nil
    await flush()
  }
  func flush() async {
    guard !syncing, let client, state != nil else { return }
    syncing = true
    defer { syncing = false }
    let stamp = generation
    do {
      while let capture = state?.pending.items.first {
        let response = try await client.create(capture)
        guard stamp == generation else { return }
        try await applyRecords([response.record])
        guard stamp == generation else { return }
        state?.pending.acknowledge(capture.id)
        try await persist()
        notice = "Saved and synced."
        if aiAfterCapture, config?.capabilities.ai == true {
          do {
            let run = try await client.feedback(response.record)
            guard stamp == generation else { return }
            watch(run)
          } catch {
            self.error = "Record synced. AI feedback did not start. You can request it later."
          }
        }
      }
      while let item = state?.pendingMessages.first {
        let response = try await client.send(
          text: item.text, sources: item.sources, requestAI: item.requestAI, id: item.id)
        guard stamp == generation else { return }
        applyMessages([response.message])
        state?.pendingMessages.removeAll { $0.id == item.id }
        try await persist()
        if let run = response.run { watch(run) }
      }
      error = nil
    } catch {
      if stamp == generation {
        self.error = friendly(error)
        notice = "Pending items remain on this device. Tap Retry to sync."
      }
    }
  }
  func referenceRecord(_ record: ServiceRecord) {
    referenceSelectionRevision &+= 1
    if let existing = reference, existing.contextKey == record.reference.contextKey {
      // Reopening an immutable cited version reuses its first quote and presentation snapshot.
      if referenceRecordSnapshot?.reference.contextKey != existing.contextKey,
        existing.quote == record.text {
        referenceRecordSnapshot = record
      }
      return
    }
    reference = record.reference
    referenceRecordSnapshot = record
    // A selected original is context, never a fabricated user message or automatic AI call.
  }
  func clearReference() {
    reference = nil
    referenceRecordSnapshot = nil
  }
  func referenceAssets(for source: SourceReference) -> [ServiceAsset] {
    if reference?.contextKey == source.contextKey,
      let snapshot = referenceRecordSnapshot, snapshot.reference.contextKey == source.contextKey {
      return snapshot.assets ?? []
    }
    if let assets = sentReferenceAssets[source.contextKey],
      pendingMessages.contains(where: { $0.sources.contains(where: { $0.contextKey == source.contextKey }) })
        || messages.contains(where: { $0.sources?.contains(where: { $0.contextKey == source.contextKey }) == true }) {
      return assets
    }
    // Current record assets cannot stand in for an older cited version.
    return records.first(where: { $0.id == source.recordID && $0.version == source.version })?
      .assets ?? []
  }
  private func retainSentReferenceAssets(_ assets: [ServiceAsset], for source: SourceReference) {
    guard sentReferenceAssets[source.contextKey] == nil else { return }
    if sentReferenceOrder.count >= 32 {
      sentReferenceAssets.removeValue(forKey: sentReferenceOrder.removeFirst())
    }
    sentReferenceAssets[source.contextKey] = assets
    sentReferenceOrder.append(source.contextKey)
  }
  private func clearSentReferenceAssets() {
    sentReferenceAssets = [:]
    sentReferenceOrder = []
  }
  func open(_ record: ServiceRecord) async {
    let stamp = generation
    let requestID = UUID()
    detailRequestID = requestID
    selectedRecord = record
    inspectedRecord = nil
    detailError = nil
    detailLoading = true
    defer {
      if generation == stamp, detailRequestID == requestID { detailLoading = false }
    }
    do {
      let result = try await client?.record(record.id)
      guard generation == stamp, detailRequestID == requestID else { return }
      inspectedRecord = result
    } catch {
      guard generation == stamp, detailRequestID == requestID else { return }
      detailError = friendly(error)
    }
  }
  private func resetRecordDetail() {
    detailRequestID = UUID()
    selectedRecord = nil
    inspectedRecord = nil
    detailError = nil
    detailLoading = false
  }
  func edit(record: ServiceRecord, text: String) async -> Bool {
    guard OriginalText.validate(text) != nil, let client else { return false }
    let stamp = generation
    do {
      let result = try await client.edit(record, text: text)
      guard stamp == generation else { return false }
      try await applyRecords([result.record])
      guard stamp == generation else { return false }
      selectedRecord = result.record
      try await persist()
      notice = "New version saved; previous versions retained."
      return true
    } catch {
      self.error = friendly(error)
      return false
    }
  }
  func setPassword(_ password: String) async -> Bool {
    guard let client else { return false }
    do {
      try await client.setPassword(password)
      notice = "Password saved for this account."
      return true
    } catch {
      self.error = friendly(error)
      return false
    }
  }
  func requestFeedback(_ record: ServiceRecord) async {
    guard let client else { return }
    do { watch(try await client.feedback(record)) } catch { self.error = friendly(error) }
  }
  private func watch(_ run: ServiceRun) {
    guard run.status == "pending" || run.status == "running", let client, let runID = run.id else {
      return
    }
    activeRuns.insert(runID)
    let stamp = generation
    pollTasks[runID] = Task { @MainActor [weak self] in
      defer {
        self?.pollTasks[runID] = nil
        self?.activeRuns.remove(runID)
        self?.runDrafts[runID] = nil
      }
      do {
        for _ in 0..<90 {
          try await Task.sleep(for: .seconds(2))
          guard let self, self.generation == stamp, !Task.isCancelled else { return }
          let result = try await client.run(runID)
          guard self.generation == stamp else { return }
          if let partial = result.partialText, !partial.isEmpty, partial != self.runDrafts[runID] {
            self.runDrafts[runID] = partial
            self.replyRevision += 1
          }
          if result.status == "failed" {
            self.error =
              result.error?.message
              ?? "AI could not finish. Your original and message are retained."
            return
          }
          if result.status == "complete" || result.status == "cancelled" {
            let page = try await client.messages()
            guard self.generation == stamp else { return }
            self.applyMessages(page.messages)
            try await self.persist()
            return
          }
        }
        self?.error = "The reply is taking longer than expected. Refresh to check it again."
      } catch {
        if !Task.isCancelled, self?.generation == stamp { self?.error = self?.friendly(error) }
      }
    }
  }
  func startSync() {
    guard syncTask == nil, !syncPaused else { return }
    syncTask = Task { @MainActor [weak self] in
      while !Task.isCancelled {
        do {
          try await Task.sleep(for: .seconds(2))
          guard let self, self.session != nil, !Task.isCancelled else { return }
          await self.synchronize()
        } catch { return }
      }
    }
  }
  func pause() {
    syncPaused = true
    syncTask?.cancel()
    syncTask = nil
  }
  func resume() async {
    syncPaused = false
    await refresh()
  }
  func synchronize() async {
    let stamp = generation
    guard !syncing, !syncPaused, pollingGeneration != stamp, let client, state != nil else {
      return
    }
    pollingGeneration = stamp
    defer { if pollingGeneration == stamp { pollingGeneration = nil } }
    do {
      var cursor = state!.syncCursor
      while true {
        let progress = try await SyncDrain.pass(
          cursor: cursor,
          isCurrent: {
            self.generation == stamp && !self.syncPaused && self.session != nil
          }, fetch: { cursor in try await client.sync(cursor: cursor) },
          apply: { page in
            try await self.applySyncPage(page, client: client, generation: stamp)
          })
        guard generation == stamp, !syncPaused, !Task.isCancelled else { return }
        cursor = progress.cursor
        if progress.caughtUp {
          if error == nil && pending.isEmpty && pendingMessages.isEmpty { notice = "Up to date" }
          await flush()
          return
        }
        notice = "Syncing earlier changes…"
        // Yield after the bounded unit, then continue immediately. No two-second
        // poll delay is inserted while the server still advertises another page.
        await Task.yield()
      }
    } catch is CancellationError {} catch {
      if !Task.isCancelled, generation == stamp { self.error = friendly(error) }
    }
  }
  private func applySyncPage(_ page: SyncPage, client: ServiceClient, generation stamp: UUID)
    async throws
  {
    guard generation == stamp, !syncPaused else { throw CancellationError() }
    try Task.checkCancellation()
    if page.changes.isEmpty && page.cursor == state?.syncCursor { return }
    if page.hasMore { notice = "Syncing earlier changes…" }
    if !page.changes.isEmpty {
      // A page may contain several events for the same entity. Its final event
      // wins; grouping every delete before every upsert would resurrect a record
      // whose later event is a deletion.
      var recordChanges: [String: SyncChange] = [:]
      var messageChanges: [String: SyncChange] = [:]
      for change in page.changes {
        if change.entity == "record" { recordChanges[change.id] = change }
        if change.entity == "message" { messageChanges[change.id] = change }
      }
      let deleted = Set(recordChanges.values.filter { $0.operation == "delete" }.map(\.id))
      let deletedMessages = Set(messageChanges.values.filter { $0.operation == "delete" }.map(\.id))
      if !deletedMessages.isEmpty { state?.messages.removeAll { deletedMessages.contains($0.id) } }
      if !recordChanges.isEmpty {
        try await applyRecords(recordChanges.values.compactMap(\.record), deleting: deleted)
        guard generation == stamp, !syncPaused else { throw CancellationError() }
      }
      applyMessages(messageChanges.values.compactMap(\.message))
      for run in page.changes.compactMap(\.run)
      where ["complete", "failed", "cancelled"].contains(run.status) {
        if let id = run.id { runDrafts[id] = nil }
      }
      if page.changes.contains(where: { $0.entity == "run" }) {
        let messages = try await client.messages()
        guard generation == stamp, !syncPaused else { throw CancellationError() }
        try Task.checkCancellation()
        applyMessages(messages.messages)
      }
    }
    guard generation == stamp, !syncPaused else { throw CancellationError() }
    let oldCursor = state!.syncCursor
    state?.syncCursor = page.cursor
    do { try await persist() } catch {
      // Applied data is safe to replay, but a cursor whose disk commit failed
      // must never skip those events on the next attempt.
      if generation == stamp, state?.syncCursor == page.cursor { state?.syncCursor = oldCursor }
      throw error
    }
  }
  func updateRecordCalendar(_ calendar: Calendar, timeZone: TimeZone) async {
    var next = calendar
    next.timeZone = timeZone
    guard next != recordCalendar || next != publishedRecordCalendar else { return }
    recordCalendar = next
    guard state != nil else { return }
    do { try await applyRecords([]) }
    catch is CancellationError {} catch { self.error = friendly(error) }
  }
  private func applyRecords(_ values: [ServiceRecord], deleting: Set<String> = []) async throws {
    guard let identity = state?.identity else { throw CancellationError() }
    let stamp = generation
    while true {
      guard generation == stamp, state?.identity == identity else { throw CancellationError() }
      let original = records
      let calendar = recordCalendar
      let prepared = await recordFeedBuilder.merge(existing: original, incoming: values,
        deleting: deleting, identity: identity, calendar: calendar)
      guard generation == stamp, state?.identity == identity else { throw CancellationError() }
      try Task.checkCancellation()
      // Refresh, paging and sync may finish while preparation is off the UI
      // actor. Retry against the newest collection instead of losing a write.
      guard records == original, calendar == recordCalendar else { continue }
      if records != prepared.records { state?.records = prepared.records }
      if recordFeed != prepared.snapshot { recordFeed = prepared.snapshot }
      publishedRecordCalendar = calendar
      return
    }
  }
  private func applyMessages(_ values: [ServiceMessage]) {
    guard !values.isEmpty else { return }
    var map = Dictionary(uniqueKeysWithValues: messages.map { ($0.id, $0) })
    for value in values { map[value.id] = value }
    state?.messages = map.values.sorted {
      $0.createdAt < $1.createdAt || ($0.createdAt == $1.createdAt && $0.id < $1.id)
    }
  }
  private func persist() async throws {
    if let state {
      diskRevision += 1
      try await cache.save(state, revision: diskRevision)
    }
  }
  private func friendly(_ error: Error) -> String {
    if error is URLError {
      return
        "Cannot reach the service. Saved items remain on this device. Try again when connected."
    }
    return error.localizedDescription
  }
  static func timestamp() -> String { ISO8601DateFormatter().string(from: Date()) }
}
