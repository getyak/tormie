import CryptoKit
import Foundation
import Observation

@MainActor @Observable final class WorkspaceStore {
  var onboarding = ConversationOnboardingModel()
  var conversationTargetMessageID: String?
  var conversationEntryRevision = 0
  private var pendingConversationEntry: ConversationEntryIntent?
  var serverAddress =
    ProcessInfo.processInfo.environment["TORMIE_SERVICE_URL"] ?? UserDefaults.standard.string(
      forKey: "tormie.live.server") ?? "https://smile-m4-minimac-mini.tail25e61f.ts.net:18443"
  var config: ServiceConfig?
  var session: ServiceSession?
  var state: CachedWorkspace?
  private(set) var recordFeed = RecordFeedSnapshot.empty
  let recordTagScope = RecordTagScope()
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
  // Legacy reference presentation fallback. Attachment sources carry immutable media
  // descriptors; raw media bytes never appear inline in source references.
  var referenceRecordSnapshot: ServiceRecord?
  var referenceSelectionRevision = 0
  private var sentReferenceAssets: [String: [ServiceAsset]] = [:]
  @ObservationIgnored private var sentReferenceOrder: [String] = []
  var recordDraft = ""
  var messageDraft = ""
  var chatMedia: [ChatMediaDraft] = []
  var preparingChatMedia = false
  var analyzeChatImages = false
  var composerError: String?
  @ObservationIgnored private let chatFiles: ChatMediaStore
  @ObservationIgnored private var chatDraftRevision = 0
  @ObservationIgnored private var restoredChatDraftOwner: WorkspaceIdentity?
  @ObservationIgnored private var chatDraftTask: Task<Void, Never>?
  @ObservationIgnored private var chatDraftTaskOwner: WorkspaceIdentity?
  var aiAfterCapture =
    UserDefaults.standard.object(forKey: "tormie.live.capture-ai") as? Bool ?? true
  var activeRuns: Set<String> = []
  private(set) var toolRuns: [String: ServiceRun] = [:]
  private(set) var toolDecisionBusy: Set<String> = []
  private(set) var toolDecisionErrors: [String: String] = [:]
  @ObservationIgnored private var toolDecisionKeys: [String: String] = [:]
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
  init(cache: WorkspaceDisk = WorkspaceDisk(), chatFiles: ChatMediaStore? = nil) {
    self.cache = cache; self.chatFiles = chatFiles ?? ChatMediaStore(root: cache.chatDraftRoot)
  }
  @ObservationIgnored private var diskRevision = 0
  @ObservationIgnored private var generation = UUID()
  @ObservationIgnored private var activation: UUID?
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
    guard activation == nil else { return nil }
    let snapshot = session, stamp = generation
    return try? ServiceClient(
      baseURL: URL(string: serverAddress) ?? URL(fileURLWithPath: "/"), token: snapshot?.accessToken,
      expectedUserID: snapshot?.user.id,
      onAuthenticationFailure: { [weak self] in
        guard let snapshot else { return }
        await self?.authenticationExpired(snapshot, generation: stamp)
      })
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
    let stamp = generation
    let vault = SessionVault(origin: url.absoluteString)
    var saved: ServiceSession?
    let requiresSignIn = UserDefaults.standard.bool(forKey: offlineAccessKey(url))
    do {
      // Explicit sign-out gates online restoration too, even if Keychain deletion failed.
      if !requiresSignIn { saved = try vault.read() }
      let loaded = try await service.config()
      guard generation == stamp else { return }
      config = loaded
      UserDefaults.standard.set(serverAddress, forKey: "tormie.live.server")
      if requiresSignIn {
        if session != nil { await logout(revoke: false) }
        return
      }
      if var next = saved {
        let proof = try await ServiceClient(baseURL: url, token: next.accessToken).session()
        guard generation == stamp else { return }
        guard next.matches(proof.user) else { throw WorkspaceError.notAuthenticated }
        next.verifiedEmail = ServiceSession.normalizedEmail(next.user.email)
        try vault.save(next)
        UserDefaults.standard.removeObject(forKey: offlineAccessKey(url))
        try await activate(next)
      }
      if session != nil { await refresh() }
    } catch {
      guard generation == stamp else { return }
      if case WorkspaceError.notAuthenticated = error {
        UserDefaults.standard.set(true, forKey: offlineAccessKey(url))
        try? vault.clear()
        if session != nil { await logout(revoke: false) }
      } else if error is URLError, let saved, saved.canRestoreOffline,
        !UserDefaults.standard.bool(forKey: offlineAccessKey(url)) {
        // Only a previously verified UUID/email pair can reopen its own originals offline.
        do { try await activate(saved) } catch { self.error = friendly(error); return }
      }
      self.error = friendly(error)
      if session != nil { onboarding.allowOfflineEntry() }
    }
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
    scheduleChatDraftSave(immediate: true)
    guard let url = URL(string: serverAddress) else { throw WorkspaceError.invalidServer }
    let identity = try WorkspaceIdentity(baseURL: url, userID: next.user.id)
    generation = UUID()
    let stamp = generation
    activation = stamp
    defer { if activation == stamp { activation = nil } }
    syncTask?.cancel()
    syncTask = nil
    pollTasks.values.forEach { $0.cancel() }
    pollTasks = [:]
    let local = try await cache.load(identity: identity) ?? CachedWorkspace(identity: identity)
    guard generation == stamp, activation == stamp,
      let currentURL = URL(string: serverAddress),
      (try? WorkspaceIdentity(baseURL: currentURL, userID: next.user.id)) == identity
    else { throw CancellationError() }
    syncing = false
    savingMessage = false
    resetRecordDetail()
    activeRuns = []
    toolRuns = [:]; toolDecisionBusy = []; toolDecisionErrors = [:]; toolDecisionKeys = [:]
    runDrafts = [:]
    recordFeed = .empty
    recordTagScope.bind(owner: nil, client: nil)
    publishedRecordCalendar = nil
    clearReference()
    clearSentReferenceAssets()
    recordDraft = ""
    messageDraft = ""
    chatMedia = []; analyzeChatImages = false; restoredChatDraftOwner = nil; composerError = nil; preparingChatMedia = false
    nextRecordCursor = nil
    nextMessageCursor = nil
    query = ""
    hasLoadedWorkspace = false
    refreshing = false
    session = next
    syncPaused = false
    state = local
    activation = nil
    recordTagScope.bind(owner: identity, client: client)
    conversationTargetMessageID = nil
    onboarding.bind(owner: identity, service: client)
    try await applyRecords([])
    guard generation == stamp, state?.identity == identity else { throw CancellationError() }
    await restoreChatDraft()
    guard generation == stamp, state?.identity == identity else { throw CancellationError() }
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
  private func offlineAccessKey(_ url: URL) -> String {
    "tormie.session.requires-sign-in:" + ((try? WorkspaceIdentity(baseURL: url, userID: UUID()).origin) ?? url.absoluteString)
  }
  private func authenticationExpired(_ expected: ServiceSession, generation stamp: UUID) async {
    guard generation == stamp, session?.user.id == expected.user.id,
      session?.accessToken == expected.accessToken else { return }
    await logout(revoke: false)
    if session == nil { error = WorkspaceError.notAuthenticated.localizedDescription }
  }
  func logout(revoke: Bool = true) async {
    scheduleChatDraftSave(immediate: true)
    let service = client
    generation = UUID()
    activation = nil
    let stamp = generation
    recordTagScope.bind(owner: nil, client: nil)
    savingMessage = false
    resetRecordDetail()
    syncTask?.cancel()
    syncTask = nil
    pollTasks.values.forEach { $0.cancel() }
    activeRuns = []
    toolRuns = [:]; toolDecisionBusy = []; toolDecisionErrors = [:]; toolDecisionKeys = [:]
    runDrafts = [:]
    do {
      if let url = URL(string: serverAddress) {
        UserDefaults.standard.set(true, forKey: offlineAccessKey(url))
        // Hide the old workspace even if secure storage cannot confirm deletion.
        try? SessionVault(origin: url.absoluteString).clear()
      }
      session = nil
      state = nil
      pendingConversationEntry = nil
      conversationTargetMessageID = nil
      onboarding.bind(owner: nil, service: nil)
      recordFeed = .empty
      publishedRecordCalendar = nil
      await recordFeedBuilder.clear()
      guard generation == stamp else { return }
      clearReference()
      clearSentReferenceAssets()
      recordDraft = ""
      messageDraft = ""
      chatMedia = []; analyzeChatImages = false; restoredChatDraftOwner = nil; composerError = nil; preparingChatMedia = false
      error = nil
      notice = nil
      refreshing = false
      if revoke { try await service?.logout() }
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
      guard var verified = session else { return }
      guard verified.matches(proof.user) else {
        await authenticationExpired(verified, generation: stamp)
        return
      }
      verified.verifiedEmail = ServiceSession.normalizedEmail(verified.user.email)
      if let url = URL(string: serverAddress) {
        let vault = SessionVault(origin: url.absoluteString)
        if let persisted = try? vault.read(), persisted.accessToken == verified.accessToken {
          try vault.save(verified)
          UserDefaults.standard.removeObject(forKey: offlineAccessKey(url))
        }
      }
      session = verified
      if config == nil {
        let loaded = try await client.config()
        guard stamp == generation else { return }
        config = loaded
      }
      await onboarding.load(available: config?.capabilities.onboarding == true, resolveEntry: pendingConversationEntry == nil)
      guard stamp == generation else { return }
      async let notes = client.records(query: query)
      async let chat = client.messages()
      let (page, conversation) = try await (notes, chat)
      guard stamp == generation else { return }
      try await applyRecords(page.records)
      guard stamp == generation else { return }
      nextRecordCursor = page.nextCursor
      totalRecords = page.total
      applyMessages(conversation.messages)
      receiveToolRuns(conversation.runs)
      nextMessageCursor = conversation.nextCursor
      hasLoadedWorkspace = true
      try await persist()
      if let entry = pendingConversationEntry {
        pendingConversationEntry = nil
        await openConversationEntry(entry)
        guard stamp == generation else { return }
        if config?.capabilities.onboarding == true { onboarding.resolveDefaultEntry() }
        else if onboarding.page == nil { onboarding.allowOfflineEntry() }
      }
      error = nil
      notice = "Checking for changes…"
      await flush()
      guard stamp == generation, !Task.isCancelled else { return }
      await synchronize()
      startSync()
    } catch { if stamp == generation { self.error = friendly(error) } }
  }
  func receiveConversationEntry(_ url: URL) async {
    guard let entry = ConversationEntryIntent(url: url) else { return }
    guard session != nil, hasLoadedWorkspace else { pendingConversationEntry = entry; return }
    await openConversationEntry(entry)
  }
  private func openConversationEntry(_ entry: ConversationEntryIntent) async {
    guard let client, session != nil else { return }
    let stamp = generation
    struct OwnedConversation: Decodable, Sendable {
      struct Conversation: Decodable, Sendable { var id: String }
      var conversation: Conversation
    }
    do {
      let target: OwnedConversation = try await client.request("agents/tormie/conversation")
      guard stamp == generation else { return }
      guard target.conversation.id.lowercased() == entry.conversationID else {
        notice = "This conversation isn’t available in the current workspace."
        return
      }
      if let id = entry.messageID {
        var pages = 0
        while !messages.contains(where: { $0.id.lowercased() == id }), nextMessageCursor != nil, pages < 20 {
          await loadOlderMessages(); pages += 1
          guard stamp == generation else { return }
        }
        guard messages.contains(where: { $0.id.lowercased() == id && $0.conversationID?.lowercased() == entry.conversationID }) else {
          notice = "This reply couldn’t be opened. You can browse the conversation."
          onboarding.choosePage(1)
          return
        }
      }
      conversationTargetMessageID = entry.messageID
      onboarding.choosePage(1)
      conversationEntryRevision += 1
    } catch { if stamp == generation { notice = "The conversation link couldn’t be checked. Try again when connected." } }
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
      receiveToolRuns(page.runs)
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
    await onboarding.recordSaved(response.record.id)
    guard stamp == generation, state?.identity == identity else { throw CancellationError() }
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
  func confirmVideoDiary(_ capture: QueuedCapture, frozenBody: Data, identity: WorkspaceIdentity) async throws -> ServiceRecord {
    guard state?.identity == identity, capture.kind == "video", let client else { throw ChatMediaError.wrongOwner }
    let stamp = generation
    let response = try await client.create(capture, frozenBody: frozenBody)
    guard stamp == generation, state?.identity == identity, !Task.isCancelled else { throw CancellationError() }
    try await applyRecords([response.record])
    guard stamp == generation, state?.identity == identity else { throw CancellationError() }
    try await persist()
    guard stamp == generation, state?.identity == identity, !Task.isCancelled else { throw CancellationError() }
    notice = "Video saved and synced."
    await onboarding.recordSaved(response.record.id)
    guard stamp == generation, state?.identity == identity else { throw CancellationError() }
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
    guard !savingMessage, !preparingChatMedia, canSendChat, state != nil else { return }
    let text = messageDraft
    let selectedMedia = chatMedia
    savingMessage = true
    let stamp = generation
    let selectedReference = reference
    let selectedRevision = referenceSelectionRevision
    let selectedAssets = selectedReference.map { referenceAssets(for: $0) } ?? []
    let shareImages = analyzeChatImages && config?.capabilities.vision == true && selectedMedia.contains( where: { $0.supportsPhotoUnderstanding })
    let wantsReply = shareImages || !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || selectedMedia.contains { !($0.transcript?.text ?? "").isEmpty }
    let item = QueuedMessage(
      text: text, sources: selectedReference.map { [$0] } ?? [], requestAI: wantsReply && config?.capabilities.ai == true,
      createdAt: Self.timestamp(), attachments: selectedMedia.isEmpty ? nil : selectedMedia, analyzeImages: shareImages)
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
    if messageDraft == text {
      messageDraft = ""
      chatMedia.removeAll { media in selectedMedia.contains { $0.id == media.id } }
      analyzeChatImages = false
    }
    scheduleChatDraftSave(immediate: true)
    if referenceSelectionRevision == selectedRevision, reference == selectedReference {
      clearReference()
    }
    notice = nil
    scheduleChatDraftSave(immediate: true)
    await flush()
  }
  func flush() async {
    guard !syncing, let client, state != nil else { return }
    syncing = true
    let stamp = generation
    defer { if generation == stamp { syncing = false } }
    do {
      while let capture = state?.pending.items.first {
        guard stamp == generation else { return }
        let response = try await client.create(capture)
        guard stamp == generation else { return }
        try await applyRecords([response.record])
        guard stamp == generation else { return }
        state?.pending.acknowledge(capture.id)
        try await persist()
        guard stamp == generation else { return }
        notice = "Saved and synced."
        await onboarding.recordSaved(response.record.id)
        guard stamp == generation else { return }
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
      while var item = state?.pendingMessages.first {
        guard stamp == generation else { return }
        guard let owner = state?.identity else { throw WorkspaceError.notAuthenticated }
        for index in (item.attachments ?? []).indices {
          guard stamp == generation, state?.identity == owner else { return }
          var media = item.attachments![index]
          guard media.owner == owner else { throw ChatMediaError.wrongOwner }
          if media.asset == nil {
            let bytes = try await chatFiles.bytes(media, owner: owner)
            media.asset = try await client.upload(data: bytes, filename: media.filename, contentType: media.mime, sha256: media.sha256, id: media.id)
            guard stamp == generation else { return }
            item.attachments![index] = media
            try await checkpointChatMessage(item)
          }
          if media.kind == "image", media.viewingMime != nil, media.visionAsset == nil {
            let bytes = try await chatFiles.viewingBytes(media, owner: owner)
            media.visionAsset = try await client.upload(data: bytes,
              filename: media.id.uuidString.lowercased() + "-view." + (media.viewingMime == "image/png" ? "png" : "jpg"),
              contentType: media.viewingMime!, sha256: media.viewingSHA!, id: media.id)
            guard stamp == generation else { return }
            item.attachments![index] = media; try await checkpointChatMessage(item)
          }
          if media.source == nil {
            let capture = QueuedCapture(id: media.id, text: media.transcript?.text ?? "", createdAt: media.createdAt,
              kind: media.kind, asset: media.asset, transcriptProvider: media.transcript?.provider, timezone: media.timezone, viewingAsset: media.visionAsset)
            if media.recordBody == nil {
              media.recordBody = try client.captureBody(capture)
              item.attachments![index] = media; try await checkpointChatMessage(item)
            }
            let original = try await client.create(capture, frozenBody: media.recordBody)
            guard stamp == generation else { return }
            try await applyRecords([original.record])
            guard stamp == generation else { return }
            var source = original.record.attachmentReference; source.viewingAsset = media.visionAsset
            media.source = source; item.attachments![index] = media
            try await checkpointChatMessage(item)
            if let id = media.recordingID { try? AudioDraftStore().confirmLinked(identity: owner, id: id, recordID: original.record.id) }
          }
        }
        let sources = item.sources + (item.attachments ?? []).compactMap(\.source)
        if item.wireBody == nil {
          item.wireBody = try client.messageBody(text: item.text, sources: sources, requestAI: item.requestAI, id: item.id, analyzeImages: item.analyzeImages == true)
          try await checkpointChatMessage(item)
        }
        let response = try await client.send(
          text: item.text, sources: sources, requestAI: item.requestAI, id: item.id, frozenBody: item.wireBody)
        guard stamp == generation else { return }
        applyMessages([response.message])
        state?.pendingMessages.removeAll { $0.id == item.id }
        try await persist()
        guard stamp == generation else { return }
        if let run = response.run { watch(run) }
        for media in item.attachments ?? [] {
          if !chatMedia.contains(where: { $0.id == media.id }),
            !pendingMessages.contains(where: { ($0.attachments ?? []).contains { $0.id == media.id } }) {
            try? await chatFiles.remove(media, owner: owner)
            guard stamp == generation else { return }
          }
        }
      }
      guard stamp == generation else { return }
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
    let linked = messages.flatMap { $0.sources ?? [] }
      + pendingMessages.flatMap { $0.sources + ($0.attachments ?? []).compactMap(\.source) }
    if let owner = state?.identity, session?.user.id == owner.userID,
      let canonical = linked.first(where: { $0.contextKey == source.contextKey && $0.quote == source.quote }),
      let assets = canonical.assets, !assets.isEmpty,
      assets.allSatisfy({ $0.userID?.lowercased() == owner.userID.uuidString.lowercased() }) { return assets }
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
      if selectedRecord?.id == record.id { selectedRecord = result.record }
      try await persist()
      guard stamp == generation else { return false }
      notice = "New version saved; previous versions retained."
      return true
    } catch {
      guard stamp == generation else { return false }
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
  private func receiveToolRuns(_ runs: [ServiceRun]?) {
    guard config?.capabilities.chatTools == true else { return }
    for run in runs ?? [] { watch(run) }
  }
  func decideTool(runID: String, requestID: String, approved: Bool) async {
    let identity = runID + ":" + requestID
    guard config?.capabilities.chatTools == true, let client, session != nil,
      toolRuns[runID]?.toolRequests?.contains(where: { $0.id == requestID && $0.needsApproval }) == true,
      !toolDecisionBusy.contains(identity) else { return }
    let stamp = generation, operation = identity + ":" + String(approved)
    let key = toolDecisionKeys[operation] ?? UUID().uuidString
    toolDecisionKeys[operation] = key
    toolDecisionBusy.insert(identity); toolDecisionErrors[identity] = nil
    defer { if stamp == generation { toolDecisionBusy.remove(identity) } }
    do {
      let run = try await client.decideTool(runID: runID, requestID: requestID, approved: approved, key: key)
      guard stamp == generation else { return }
      watch(run)
      if run.status == "complete" { let page = try await client.messages(); guard stamp == generation else { return }; applyMessages(page.messages); receiveToolRuns(page.runs) }
    } catch {
      guard stamp == generation else { return }
      toolDecisionErrors[identity] = "Decision not confirmed. Refresh to check its current state. Retrying reuses this decision."
    }
  }
  private func watch(_ run: ServiceRun) {
    guard let runID = run.id else { return }
    if config?.capabilities.chatTools == true, !(run.toolRequests ?? []).isEmpty { toolRuns[runID] = run }
    guard ["pending", "running", "awaiting_approval"].contains(run.status), let client, pollTasks[runID] == nil else { return }
    activeRuns.insert(runID)
    let stamp = generation
    pollTasks[runID] = Task { @MainActor [weak self] in
      defer {
        if self?.generation == stamp {
          self?.pollTasks[runID] = nil
          self?.activeRuns.remove(runID)
          self?.runDrafts[runID] = nil
        }
      }
      do {
        for _ in 0..<90 {
          try await Task.sleep(for: .seconds(2))
          guard let self, self.generation == stamp, !Task.isCancelled else { return }
          let result = try await client.run(runID)
          guard self.generation == stamp else { return }
          if self.config?.capabilities.chatTools == true, !(result.toolRequests ?? []).isEmpty { self.toolRuns[runID] = result }
          if let partial = result.partialText, !partial.isEmpty, partial != self.runDrafts[runID] {
            self.runDrafts[runID] = partial
            self.replyRevision += 1
          }
          if result.status == "failed" {
            self.error = result.error?.message ?? "AI could not finish. Your original and message are retained."
            return
          }
          if ["complete", "cancelled"].contains(result.status) {
            let page = try await client.messages()
            guard self.generation == stamp else { return }
            self.applyMessages(page.messages)
            self.receiveToolRuns(page.runs)
            try await self.persist()
            return
          }
        }
        if self?.generation == stamp, self?.toolRuns[runID]?.status != "awaiting_approval" { self?.error = "The reply is taking longer than expected. Refresh to check it again." }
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
    scheduleChatDraftSave(immediate: true)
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
          if config?.capabilities.chatTools == true {
            let messages = try await client.messages()
            guard generation == stamp, !syncPaused else { return }
            receiveToolRuns(messages.runs)
          }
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
        receiveToolRuns(messages.runs)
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
      await recordTagScope.updateCache(prepared.records, calendar: calendar, deleting: deleting)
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
  var canSendChat: Bool {
    messageDraft.utf8.count <= 256_000 && (!messageDraft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || !chatMedia.isEmpty || reference != nil)
  }
  func scheduleChatDraftSave(immediate: Bool = false) {
    guard let owner = state?.identity else { return }
    let snapshot = ChatDraftSnapshot(owner: owner, text: messageDraft, reference: reference,
      referenceRecord: referenceRecordSnapshot, media: chatMedia, analyzeImages: analyzeChatImages)
    // An initial empty UI is not a user clearing a draft that has not loaded.
    guard !snapshot.isEmpty || restoredChatDraftOwner == owner else { return }
    restoredChatDraftOwner = owner
    chatDraftRevision += 1
    let revision = chatDraftRevision, stamp = generation
    if chatDraftTaskOwner == owner { chatDraftTask?.cancel() }
    chatDraftTaskOwner = owner
    chatDraftTask = Task {
      do {
        if !immediate { try await Task.sleep(for: .milliseconds(250)) }
        try Task.checkCancellation()
        try await chatFiles.save(snapshot, revision: revision)
      } catch is CancellationError {} catch {
        if stamp == generation { composerError = "This draft couldn’t be kept on this device. Keep it open and try again." }
      }
    }
  }
  func prepareChatDraft() async {
    guard let owner = state?.identity else { return }
    await restoreChatDraft()
    guard state?.identity == owner else { return }
    scheduleChatDraftSave(immediate: true)
    await chatDraftTask?.value
  }
  func restoreChatDraft() async {
    guard let owner = state?.identity, messageDraft.isEmpty, reference == nil, chatMedia.isEmpty else { return }
    let revision = chatDraftRevision, stamp = generation
    do {
      let saved = try await chatFiles.load(owner: owner)
      guard stamp == generation, revision == chatDraftRevision, state?.identity == owner else { return }
      restoredChatDraftOwner = owner
      guard let saved else { return }
      messageDraft = saved.text; reference = saved.reference; referenceRecordSnapshot = saved.referenceRecord
      chatMedia = saved.media; analyzeChatImages = saved.media.contains(where: \.supportsPhotoUnderstanding) && (saved.analyzeImages ?? false)
    } catch { if stamp == generation { composerError = "Your draft couldn’t be reopened. Local originals remain on this device." } }
  }
  func stageChatMedia(_ url: URL, mime: String, createdAt: String? = nil, timezone: String? = nil, recordingID: UUID? = nil) async -> Bool {
    guard let owner = state?.identity, !preparingChatMedia else { return false }
    guard chatMedia.count < ChatMediaStore.maximumItems else { composerError = "Attach up to four originals in one message."; return false }
    let stamp = generation
    preparingChatMedia = true; composerError = nil
    defer { if stamp == generation { preparingChatMedia = false } }
    var staged: ChatMediaDraft?
    do {
      var media = try await chatFiles.stage(url, owner: owner, mime: mime, createdAt: createdAt, timezone: timezone)
      media.recordingID = recordingID; staged = media
      if media.kind == "image" {
        do {
          let bytes = try await chatFiles.bytes(media, owner: owner)
          let thumbnail = try await Task.detached(priority: .userInitiated) { try MediaPreviewDecoder.thumbnail(from: bytes) }.value
          let type = thumbnail.data.starts(with: [137, 80, 78, 71]) ? "image/png" : "image/jpeg"
          media = try await chatFiles.saveViewingCopy(thumbnail.data, mime: type, media: media, owner: owner)
        } catch {
          if stamp == generation { composerError = "A preview couldn’t be prepared. You can still send the unchanged original." }
        }
      }
      guard stamp == generation, state?.identity == owner, !Task.isCancelled else { try? await chatFiles.remove(media, owner: owner); return false }
      if chatMedia.contains(where: { $0.sha256 == media.sha256 }) {
        try? await chatFiles.remove(media, owner: owner); composerError = "That original is already attached."; return false
      }
      chatMedia.append(media)
      scheduleChatDraftSave(immediate: true); return true
    } catch {
      if let staged { try? await chatFiles.remove(staged, owner: owner) }
      if stamp == generation { composerError = error.localizedDescription }; return false
    }
  }
  func removeChatMedia(_ id: UUID) {
    guard let owner = state?.identity, let media = chatMedia.first(where: { $0.id == id }) else { return }
    chatMedia.removeAll { $0.id == id }
    if !chatMedia.contains(where: { $0.kind == "image" }) { analyzeChatImages = false }
    scheduleChatDraftSave(immediate: true)
    if !pendingMessages.contains(where: { ($0.attachments ?? []).contains { $0.id == id } }) {
      Task { try? await chatFiles.remove(media, owner: owner) }
    }
  }
  func chatMediaURL(_ media: ChatMediaDraft) async throws -> URL {
    guard let owner = state?.identity else { throw WorkspaceError.notAuthenticated }
    return try await chatFiles.url(media, owner: owner)
  }
  func transcribeChatMedia(_ id: UUID) async -> Bool {
    guard let owner = state?.identity, let client, !preparingChatMedia,
      let media = chatMedia.first(where: { $0.id == id }), media.kind == "audio" else { return false }
    if media.transcript != nil { return true }
    guard media.source == nil,
      !pendingMessages.contains(where: { ($0.attachments ?? []).contains { $0.id == id } }) else {
      composerError = "This original is already being sent. Keep its saved version intact."; return false
    }
    let stamp = generation
    preparingChatMedia = true; composerError = nil
    defer { if stamp == generation { preparingChatMedia = false } }
    do {
      let bytes = try await chatFiles.bytes(media, owner: owner)
      let result = try await client.transcribe(data: bytes, filename: media.filename)
      guard stamp == generation, state?.identity == owner, !Task.isCancelled, let index = chatMedia.firstIndex(where: { $0.id == id }) else { return false }
      chatMedia[index].asset = result.asset
      chatMedia[index].transcript = ChatTranscript(text: result.transcript.text, provider: result.transcript.provider)
      scheduleChatDraftSave(immediate: true); return true
    } catch { if stamp == generation { composerError = "The recording is still here. Transcription didn’t finish; retry only when you choose." }; return false }
  }
  private func checkpointChatMessage(_ item: QueuedMessage) async throws {
    guard let index = state?.pendingMessages.firstIndex(where: { $0.id == item.id }) else { throw CancellationError() }
    let stamp = generation
    state?.pendingMessages[index] = item
    for media in item.attachments ?? [] {
      if let draftIndex = chatMedia.firstIndex(where: { $0.id == media.id && $0.transcript == media.transcript }) {
        chatMedia[draftIndex] = media
      }
    }
    try await persist()
    guard stamp == generation else { throw CancellationError() }
    if !chatMedia.isEmpty { scheduleChatDraftSave(immediate: true) }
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
