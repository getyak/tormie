import CryptoKit
import Foundation
import Observation

// An open sheet cannot adopt a different service or a later login.
@MainActor
struct WorkspaceSessionAccess {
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

private extension ChatMediaStore {
  func verifiedRecoveryFile(_ draft: ChatMediaDraft, owner: WorkspaceIdentity) throws -> URL {
    let file = try url(draft, owner: owner)
    let info = try file.resourceValues(forKeys: [.isRegularFileKey, .isSymbolicLinkKey])
    guard info.isRegularFile == true, info.isSymbolicLink != true else { throw ChatMediaError.missing }
    _ = try bytes(draft, owner: owner)
    return file
  }
  func recoverRecording(_ location: SavedNoteAudioLocation?, recordID: String, asset: ServiceAsset,
    owner: WorkspaceIdentity) async -> URL? {
    if let location {
      guard location.assetID == asset.id else { return nil }
      if let file = try? originalFile(location.mediaID, fileExtension: location.fileExtension, owner: owner),
        let verified = try? await verifiedRecording(file, asset: asset, owner: owner) { return verified }
    }
    // Older releases retained linked recordings but did not index the
    // staged copy. Do not search other files by name, timestamp or size.
    guard !Task.isCancelled, let id = UUID(uuidString: recordID) else { return nil }
    let drafts = AudioDraftStore(root: originalsRoot.appendingPathComponent("Tormie-Account-Audio"))
    guard let draft = try? drafts.load(identity: owner, id: id), draft.phase == "linked",
      draft.linkedRecordID == recordID, let file = try? drafts.audioURL(identity: owner, draft: draft) else { return nil }
    return try? await verifiedRecording(file, asset: asset, owner: owner)
  }
}

private struct RecordTrashSyncRestart: Error {}

struct AgentPlanRoute: Hashable {
  let agentID: String
  let taskID: String
}

enum WorkspaceSheet: Hashable, Identifiable {
  case capture, attachment, photos, voice, video, settings, syncSettings, privacy, search, conversationAgents, captureDrafts, connections, trash
  case recentPhoto(UUID)
  case library(UUID)
  case places(UUID)
  case placeEditor(recordID: String, epoch: UUID)
  case agentSpace(String)
  case plans(AgentPlanRoute?)
  case personalReplies
  var id: Self { self }
  static func identityButton(onChat: Bool, agentID: String = "tormie") -> Self { .agentSpace(onChat ? agentID : "tormie") }
}

// Undo opens its own durable draft, leaving any newer composer untouched.
enum CaptureEditSelection: Identifiable {
  case record(QueuedCapture)
  case message(QueuedMessage)
  var id: UUID { switch self { case .record(let item): item.id; case .message(let item): item.id } }
  var text: String { switch self { case .record(let item): item.text; case .message(let item): item.displayText } }
}

struct WritingRecordingTarget: Equatable, Sendable {
  let owner: WorkspaceIdentity
  let session: UUID
  let document: UUID
}

struct WritingRecording {
  let target: WritingRecordingTarget
  let id: UUID
  let createdAt: String
  let timezone: String
  let duration: TimeInterval
  let transcript: ChatTranscript?
  let transcribe: Bool
  var recordingBytes: Int? = nil
}

extension QueuedCapture {
  var canResumeWriting: Bool {
    if recordedWhileWriting == true {
      return kind == "audio" && localMedia?.kind == "audio" && recordOriginals.count == 1
    }
    if kind == "text" { return recordOriginals.isEmpty }
    guard transcriptProvider == nil, let media = localMedia else { return false }
    if ["audio", "video"].contains(kind ?? media.kind) {
      return media.recordingID == nil && media.videoDiaryID == nil && media.transcribeOnSend == nil && reviewVoiceNote != true
    }
    return ["image", "file"].contains(kind ?? media.kind)
  }
}

enum SavedVoiceTextState: Equatable {
  case idle, inProgress, waiting(Date), failed, needsReview
  var isPending: Bool {
    if case .waiting = self { return true }
    return self == .inProgress
  }
}

// A sync receipt and permission to start a transcript are separate facts.
// Only show processing once the shared service reports an active job.
enum VoiceCardStatus: Equatable {
  case none, original, requested, processing, waiting(Date), failed, noSpeech, review
  init(_ record: ServiceRecord, state: SavedVoiceTextState) {
    guard record.version > 0, record.hasOriginalAudio else { self = .none; return }
    switch state {
    case .waiting(let date): self = .waiting(date)
    case .inProgress: self = record.voiceProcessing?.status == "processing" ? .processing : .requested
    case .needsReview: self = .review
    case .failed:
      if let job = record.unresolvedVoiceFailure, job.error?.code == "voice_no_speech", !job.sourceAssetIDs.isEmpty,
        Set(job.sourceAssetIDs).isSubset(of: Set(record.recordingIDs)) {
        self = .noSpeech
      } else { self = .failed }
    case .idle:
      if record.meta?.transcriptionFailed == true { self = .failed }
      else if !record.bodyIsDerivedTranscript, record.meta?.transcript == nil, record.voiceProcessing == nil { self = .original }
      else { self = .none }
    }
  }
}

enum VoiceCardAccess: Equatable { case available, choose, off, unverified, unavailable }

// The outbox and the saved recording share one row. Only the source queues
// own work. Opening this list must never submit or retry a request.
struct SyncNoteItem: Identifiable, Equatable {
  enum Group: Int, CaseIterable { case attention, delivery, transcription, held }
  enum Status: Equatable {
    case compare, unavailable, blocked, sending(String), requested, processing, failed, noSpeech, review
    case held(unavailable: Bool)
  }
  let record: ServiceRecord
  let status: Status
  var id: String { record.id }
  var group: Group {
    switch status {
    case .sending: .delivery
    case .held: .held
    case .requested, .processing: .transcription
    default: .attention
    }
  }
  init(capture: QueuedCapture, delivery: String) {
    record = capture.localRecord
    if capture.isHeldVoiceDraft { status = .held(unavailable: capture.waitingForLocalRecording) }
    else if capture.conflictedTextRevision != nil { status = .compare }
    else if capture.waitingForLocalRecording { status = .unavailable }
    else if capture.syncBlocked == true { status = .blocked }
    else { status = .sending(delivery) }
  }
  init?(saved: ServiceRecord, state: SavedVoiceTextState) {
    record = saved
    switch VoiceCardStatus(saved, state: state) {
    case .requested, .waiting: status = .requested
    case .processing: status = .processing
    case .review: status = .review
    case .failed: status = .failed
    case .noSpeech: status = .noSpeech
    case .none, .original: return nil
    }
  }
}

/// Only closed categories, counts, clock values and a fresh ticket can enter
/// the shareable text. Never hold a note, URL, queue ID, free-form error or
/// account identifier in this value, even temporarily.
struct PrivateSyncReport: Identifiable, Sendable {
  enum Category: String, Sendable, CaseIterable {
    case pathOffline = "path.offline", pathAvailable = "path.available", pathUnknown = "path.unknown"
    case refreshIssue = "refresh.unconfirmed", feedIssue = "feed.unconfirmed", deliveryIssue = "delivery.unconfirmed"
    case localWrite = "local.saving", damaged = "local.needs_recovery", missingFile = "local.missing_file"
    case waiting = "delivery.waiting", uploading = "delivery.uploading", sending = "delivery.sending"
    case connection = "delivery.connection", restricted = "delivery.data_restricted"
    case unverified = "delivery.unverified_connection", service = "delivery.service", limited = "delivery.rate_limited"
    case earlier = "delivery.earlier_operation", retry = "delivery.retry", blocked = "delivery.blocked"
    case conflict = "edit.compare", speechWaiting = "speech.waiting", speechProcessing = "speech.processing"
    case speechFailed = "speech.failed", noSpeech = "speech.no_words", speechReview = "speech.review"
    case trashWaiting = "trash.waiting", trashChecking = "trash.checking", trashReview = "trash.review"
    case messages = "messages.pending"
  }
  let id = UUID()
  let generated: Date
  let lastSync: Date?
  let counts: [Category: Int]
  var text: String {
    var rows = ["Tormie Sync 1", "report " + id.uuidString.lowercased(), "generated " + generated.ISO8601Format()]
    if let lastSync { rows.append("last_sync " + lastSync.ISO8601Format()) }
    for key in Category.allCases {
      if let count = counts[key], count > 0 { rows.append(key.rawValue + " " + String(count)) }
    }
    return rows.joined(separator: "\n")
  }
}

enum VoiceProgressCheck: Equatable, Sendable {
  case unchanged, updated, waiting(Date), unavailable, retired
}

// Live diagnostics only. The durable capture and its frozen request remain the
// sole authority for delivery. A network path is a wake-up hint, never proof
// that the service is reachable or that an upload has been acknowledged.
enum CaptureWaitReason: Equatable {
  case connection, dataRestricted, unverifiedConnection, service, rateLimited, earlierCapture, unconfirmed
  init(_ error: Error) {
    if let failure = error as? ServiceRequestError {
      self = failure.status == 429 ? .rateLimited : .service
    } else if let failure = error as? URLError {
      switch failure.code {
      case .dataNotAllowed, .internationalRoamingOff: self = .dataRestricted
      case .notConnectedToInternet, .networkConnectionLost: self = .connection
      case .serverCertificateUntrusted, .serverCertificateHasBadDate, .serverCertificateNotYetValid,
        .serverCertificateHasUnknownRoot, .clientCertificateRequired, .clientCertificateRejected,
        .secureConnectionFailed, .appTransportSecurityRequiresSecureConnection: self = .unverifiedConnection
      case .cannotConnectToHost, .cannotFindHost, .dnsLookupFailed: self = .service
      default: self = .unconfirmed
      }
    } else {
      self = .unconfirmed
    }
  }
}
private struct SavedVoiceTextKey: Hashable {
  let origin: String
  let userID: UUID
  let recordID: String
  let version: Int
  let updatedAt: String?
}

@MainActor @Observable final class WorkspaceStore {
  var onboarding = ConversationOnboardingModel()
  var conversationTargetMessageID: String?
  var conversationEntryRevision = 0
  private var pendingConversationEntry: ConversationEntryIntent?
  var serverAddress: String {
    didSet {
      if oldValue != serverAddress {
        voiceCapabilityProbe = nil
        if config != nil { config = nil }
      }
    }
  }
  private let fixedService: Bool
  var welcomeOffersHostedLogin: Bool { !fixedService && session == nil }
  private var productionWorkspaceNoticePending = false
  var showsProductionWorkspaceNotice: Bool {
    productionWorkspaceNoticePending && serverAddress == ProductionEndpoint.production
  }
  var requestedProcessingPrivacy = false
  var requestedPersonalReplies = false
  var requestedConnectionSetup = false
  @ObservationIgnored private var processingRead: (id: UUID, generation: UUID, task: Task<ProcessingPrivacy, Error>)?
  @ObservationIgnored private var processingRevision = UUID()
  var processingPrivacy: ProcessingPrivacy? {
    didSet {
      processingRevision = UUID()
      processingRead?.task.cancel()
      processingRead = nil
      rememberCaptureCapabilities(); onVoiceProcessingPermissionChange?()
      if let processingPrivacy, processingPrivacy.userId == state?.identity.userID {
        state?.lastVerifiedCardAI = processingPrivacy.aiProcessing
      }
    }
  }
  var aiProcessingAllowed: Bool { processingPrivacy?.userId == session?.user.id && processingPrivacy?.aiProcessing == true }
  var voiceProcessingAllowed: Bool { processingPrivacy?.userId == session?.user.id && processingPrivacy?.voiceTranscription == true }
  // Public discovery cannot grant an account-scoped call. Resolve against
  // the active session, and never accept a result from a retired workspace.
  enum CallAccess { case pending, checking, confirmed, failed }
  private(set) var callAccess: CallAccess = .pending
  @ObservationIgnored private var callProbeID: UUID?
  // The cache is deliberately ignored by Observation. Publish this small part
  // separately, including the first sync of an empty conversation.
  private var callPrimaryID: String?
  private var resolvedCallID: String?
  var hasCallModels: Bool {
    config?.capabilities.liveCalls == true || config?.capabilities.liveSeeduplex == true
  }
  var showsCallEntry: Bool {
    // A preview must explain missing access, even before configuration arrives.
    // Other distribution channels retain their normal capability discovery.
    identity != nil && (hasCallModels || Bundle.main.bundleIdentifier == "com.tormie.prototype")
  }

  func refreshCallAvailability() async {
    guard let owner = identity, let epoch = connectionOwnerEpoch, let client else { return }
    let id = UUID()
    callProbeID = id
    callAccess = .checking
    func current() -> Bool {
      id == callProbeID && owner == identity && epoch == connectionOwnerEpoch
    }
    defer {
      if current(), callAccess == .checking { callAccess = .failed }
    }
    guard let next = try? await readServiceConfiguration(client), !Task.isCancelled, current() else { return }
    if var currentConfig = config {
      if next.capabilities.liveCalls != currentConfig.capabilities.liveCalls ||
          next.capabilities.liveSeeduplex != currentConfig.capabilities.liveSeeduplex ||
          next.capabilities.liveSeeduplexTools != currentConfig.capabilities.liveSeeduplexTools ||
          next.capabilities.liveCallSession != currentConfig.capabilities.liveCallSession {
        currentConfig.capabilities.liveCalls = next.capabilities.liveCalls
        currentConfig.capabilities.liveSeeduplex = next.capabilities.liveSeeduplex
        currentConfig.capabilities.liveSeeduplexTools = next.capabilities.liveSeeduplexTools
        currentConfig.capabilities.liveCallSession = next.capabilities.liveCallSession
        config = currentConfig
      }
    } else {
      config = next
    }
    guard hasCallModels else { resolvedCallID = nil; callAccess = .confirmed; return }
    if callPrimaryID == nil && resolvedCallID == nil {
      // A call can be set up before message history finishes loading. Do not
      // promote another Agent's thread, mutate the draft or fetch its messages.
      guard let primary = try? await client.sharedConversation(), !primary.id.isEmpty,
            !Task.isCancelled, current() else { return }
      if callPrimaryID == nil { resolvedCallID = primary.id }
    }
    callAccess = .confirmed
  }

  var voiceCallConversation: String? {
    guard hasCallModels, selectedConversationAgentID == "tormie",
          connectionOwnerEpoch != nil, !changingConversationAgent else { return nil }
    return callPrimaryID ?? resolvedCallID
  }
  var canUseLiveCaptions: Bool { voiceProcessingAllowed && config?.voice?.liveCaptions == true }
  var config: ServiceConfig? {
    didSet { rememberCaptureCapabilities(); onVoiceProcessingPermissionChange?() }
  }
  private(set) var discoveringConfiguration = false
  var session: ServiceSession?
  private(set) var restoringSession = true
  private var renewalKey: String?
  var needsSessionRenewal: Bool {
    guard session == nil, let url = URL(string: serverAddress) else { return false }
    return renewalKey == offlineAccessKey(url)
  }
  // The durable account snapshot is not a UI dependency. Publish only the
  // collection that actually changed; cursor and draft commits stay invisible
  // to both reading surfaces.
  @ObservationIgnored var state: CachedWorkspace? {
    didSet { publishWorkspace(state, replacing: oldValue) }
  }
  private(set) var identity: WorkspaceIdentity?
  // Opaque activation identity, including a later login to the same account.
  // Connection screens can retire without exposing a credential as a view ID.
  var connectionOwnerEpoch: UUID? {
    guard identity != nil, session != nil, activation == nil else { return nil }
    return generation
  }
  private(set) var records: [ServiceRecord] = []
  private var firstOnboardingOriginalSnapshot: ServiceRecord?
  private var pendingVoiceTranscriptions: [QueuedVoiceTranscription] = []
  @ObservationIgnored private var activeVoiceJobs: [VoiceProcessing] = []
  private var recentVoiceWork: [ServiceRecord] = []
  @ObservationIgnored private var voiceResultRead: Task<Void, Never>?
  @ObservationIgnored private var voiceResultReadID: UUID?
  @ObservationIgnored private var nextVoiceRead: [String: ContinuousClock.Instant] = [:]
  private struct VoiceReadKey: Hashable {
    let record: String
    let job: String
  }
  @ObservationIgnored private var voiceReads: [VoiceReadKey: (id: UUID, task: Task<VoiceJobResponse, Error>)] = [:]
  private struct VoiceGate {
    private let deadline: Date
    private let timer: DeliveryTimer?
    let path: UUID?
    init(_ deadline: Date, path: UUID? = nil) {
      self.deadline = deadline
      self.path = path
      timer = DeliveryTimer(deadline)
    }
    var until: Date { timer?.projected(for: deadline) ?? deadline }
  }
  @ObservationIgnored private var voiceReadBackoff: [VoiceReadKey: VoiceGate] = [:]
  private var voiceCapabilityProbe: VoiceGate?
  @ObservationIgnored private var retiredVoiceReads: Set<VoiceReadKey> = []
  @ObservationIgnored private var voiceRetirements: [String: UUID] = [:]
  @ObservationIgnored private var voiceFeedbackRetirements: [String: UUID] = [:]
  @ObservationIgnored private var reconnectDuringVoiceRead = false
  private var pendingVoiceFeedback: [QueuedVoiceFeedback] = []
  private var recordFeedbackQueue: [String: QueuedRecordFeedback] = [:]
  private var recordFeedbackWork: [String: RecordFeedbackWork] = [:]
  private var cardSessions: [String: CardDiscussion] = [:]
  @ObservationIgnored private var cardDraftTask: Task<Void, Never>?
  func cardSession(_ context: RecordReplyContext) -> CardDiscussion? {
    guard isCurrentRecordReplyContext(context), !recordTrashTombstones.contains(context.record.id) else { return nil }
    let key = CachedCardSession.key(context.record)
    if let session = cardSessions[key], session.context.sessionID == context.sessionID { return session }
    let session = CardDiscussion(context, store: self, saved: state?.cardDiscussions?[key])
    cardSessions[key] = session
    return session
  }
  func releaseDiscussion(_ session: CardDiscussion) {
    guard currentDiscussion(session), !session.visible, !session.busy else { return }
    if let thread = session.binding?.conversation { setDiscussionRuns([], thread: thread.id, context: session.context) }
    if !session.unconfirmed && session.draft.isEmpty { cardSessions[session.key] = nil }
  }
  func currentDiscussion(_ session: CardDiscussion) -> Bool {
    isCurrentRecordReplyContext(session.context) && cardSessions[session.key] === session
  }
  fileprivate func saveCardDraft(_ card: CardDiscussion) {
    guard currentDiscussion(card) else { return }
    if state?.cardDiscussions == nil { state?.cardDiscussions = [:] }
    state?.cardDiscussions?[card.key, default: CachedCardSession(recordID: card.context.record.id)].draft = card.draft
    // All outstanding drafts are in state already. One commit covers rapid
    // switches between notes, and pause/logout checkpoint the same snapshot.
    cardDraftTask?.cancel()
    let stamp = generation
    cardDraftTask = Task { [weak self] in
      do { try await Task.sleep(for: .milliseconds(250)) } catch { return }
      guard let self, stamp == self.generation else { return }
      do { try await self.persist() } catch {
        if stamp == self.generation { self.error = "Couldn’t save the discussion draft on this device." }
      }
    }
  }
  fileprivate func stageCard(_ card: CardDiscussion) {
    guard currentDiscussion(card) else { return }
    var saved = CachedCardSession(recordID: card.context.record.id, draft: card.draft,
      binding: card.binding, shared: card.binding?.reuseAcrossAgents == true, pending: card.pending)
    saved.keepLatest(card.messages)
    if saved.messages.count == card.messages.count { saved.cursor = card.cursor }
    if state?.cardDiscussions == nil { state?.cardDiscussions = [:] }
    state?.cardDiscussions?[card.key] = saved
  }
  fileprivate func saveCard(_ card: CardDiscussion) async throws {
    guard currentDiscussion(card) else { throw CancellationError() }
    stageCard(card)
    try await persist()
    guard currentDiscussion(card) else { throw CancellationError() }
  }
  private func resumeCardDeliveries() {
    guard !syncPaused, let owner = identity, let sessions = state?.cardDiscussions else { return }
    for (key, saved) in sessions {
      guard let turn = saved.pending, turn.blocked == nil,
        key == CachedCardSession.key(turn.record), saved.recordID == turn.record.id,
        let card = cardSession(.init(record: turn.record, owner: owner, sessionID: generation)),
        card.pending?.id == turn.id, card.unconfirmed, card.retryAfter <= Date() else { continue }
      card.perform(.retry, store: self)
    }
  }
  private func syncCards(_ incoming: [ServiceMessage], deleted: Set<String>) {
    guard let saved = state?.cardDiscussions, !incoming.isEmpty || !deleted.isEmpty else { return }
    let grouped = Dictionary(grouping: incoming, by: \.conversationID)
    for (key, var item) in saved {
      guard let thread = item.binding?.conversation, thread.id != state?.primaryConversationID,
        let updates = grouped[thread.id] ?? (deleted.isEmpty ? nil : []) else { continue }
      let rows = mergedMessages(existing: item.messages.filter { !deleted.contains($0.id) }, incoming: updates)
      item.keepLatest(rows)
      if rows.count != item.messages.count { item.cursor = nil }
      state?.cardDiscussions?[key] = item
      if let card = cardSessions[key], card.binding?.conversation?.id == thread.id {
        card.messages = mergedMessages(existing: card.messages.filter { !deleted.contains($0.id) }, incoming: updates)
      }
    }
    // Another device may have established the very first thread.
    for card in cardSessions.values where card.visible && card.binding?.conversation == nil && !card.busy {
      if incoming.contains(where: { $0.conversationID != state?.primaryConversationID }) { card.perform(.open, store: self) }
    }
  }
  private(set) var noteDiscussions: [String: RecordFeedbackWork] = [:]
  private(set) var discussionToolRuns: [String: ServiceRun] = [:]
  func setDiscussionRuns(_ runs: [ServiceRun], thread: String, context: RecordReplyContext) {
    guard isCurrentRecordReplyContext(context), thread != state?.primaryConversationID else { return }
    discussionToolRuns = discussionToolRuns.filter { $0.value.conversationID != thread }
    for run in runs where run.conversationID == thread && run.kind == "conversation" {
      if let id = run.id { discussionToolRuns[id] = run }
    }
  }
  func refreshDiscussion(_ context: RecordReplyContext) async {
    guard isCurrentRecordReplyContext(context) else { return }
    await refreshRecordFeedbackWork([context.record.id])
  }
  private var sentReplyStatuses: [String: SentReplyStatus] = [:]
  private var primaryMessages: [ServiceMessage] = []
  private(set) var recordReplySummaries: [String: RecordReplySummary] = [:]
  private(set) var recordReplyReadIDs: [String: String] = [:]
  private(set) var recordReplyIndex: [String: RecordReplySummary] = [:]
  private var recordReplyMessageSnapshots: [String: [ServiceMessage]] = [:]
  private var agentMessageSnapshots: [String: [ServiceMessage]] = [:]
  var messages: [ServiceMessage] {
    usesSharedConversation || selectedConversationAgentID == "tormie" ? primaryMessages : (agentMessageSnapshots[selectedConversationAgentID] ?? [])
  }
  private(set) var pending: [QueuedCapture] = []
  private var captureCooldowns = CaptureCooldowns()
  private(set) var isolatedCaptures: [IsolatedCapture] = []
  @ObservationIgnored private var isolatedCaptureIDs = Set<UUID>()
  @ObservationIgnored private var isolatedMediaIDs = Set<UUID>()
  private(set) var pendingMessages: [QueuedMessage] = []
  private(set) var captureDrafts: [QueuedCapture] = []
  private(set) var unsentMessageDrafts: [QueuedMessage] = []
  private(set) var recordFeed = RecordFeedSnapshot.empty
  let recordTagScope = RecordTagScope()
  private(set) var trashRecords: [TrashedRecord] = []
  private(set) var nextTrashCursor: String?
  private(set) var loadingRecordTrash = false
  private(set) var hasLoadedRecordTrash = false
  private(set) var recordTrashError: String?
  private(set) var recordTrashNotice: RecordTrashNotice?
  private(set) var recordTrashBusy: Set<String> = []
  @ObservationIgnored private var restoringWords: Set<String> = []
  @ObservationIgnored private var trashLoadID: UUID?
  @ObservationIgnored private var recordTrashMutation = UUID()
  private var recordTrashTombstones: Set<String> = []
  private struct RecordDeleteKey: Equatable {
    let id: UUID
    let voiceJob: String?
    let updatedAt: String?
  }
  @ObservationIgnored private var recordDeleteKeys: [String: RecordDeleteKey] = [:]
  @ObservationIgnored private var recordRestoreKeys: [String: UUID] = [:]
  var supportsRecordTrash: Bool { config?.capabilities.recordTrash == true }
  private(set) var deferredDeletions: [DeferredRecordDeletion] = []
  var canRequestRecordTrash: Bool {
    supportsRecordTrash || (networkPathOffline && config == nil && state?.lastVerifiedTrash == true)
  }
  var showsRecordTrash: Bool { canRequestRecordTrash || !deferredDeletions.isEmpty }
  @ObservationIgnored private var checkingDeletions: UUID?
  private(set) var deferredTrashNotice: UUID?
  private var conversationHistoryErrors: [String: String] = [:]
  private var workspaceError: String?
  private var workspaceNotice: String?
  private var refreshFailure: (message: String, connectionLost: Bool)?
  private var feedFailure: (message: String, connectionLost: Bool)?
  var workspaceRefreshIssue: String? { refreshFailure?.message }
  var syncFeedIssue: String? { feedFailure?.message }
  private(set) var syncDeliveryIssue: String?
  private(set) var lastSuccessfulSync: Date?
  private var scheduledRunSequences: [String: Int] = [:]
  func scheduledRunSequence(for agentID: String) -> Int { scheduledRunSequences[agentID, default: 0] }
  var syncIssue: String? { workspaceRefreshIssue ?? syncFeedIssue ?? syncDeliveryIssue }
  var workspaceActionError: String? { workspaceError }
  var conversationHistoryIssue: String? { conversationHistoryErrors[selectedConversationAgentID] }
  private func resetSyncIssues() {
    refreshFailure = nil
    feedFailure = nil
    syncDeliveryIssue = nil
    lastSuccessfulSync = nil
    scheduledRunSequences = [:]
  }
  var error: String? {
    get { workspaceError ?? conversationHistoryErrors[selectedConversationAgentID] ?? selectedMessageDeliveryFailure }
    set { workspaceError = newValue }
  }
  var notice: String? {
    get {
      if workspaceError != nil { return workspaceNotice }
      return selectedMessageDeliveryFailure == nil ? workspaceNotice : "Pending items remain on this device. Sync retries while Tormie is open."
    }
    set { workspaceNotice = newValue }
  }
  private var selectedMessageDeliveryFailure: String? {
    conversationPendingMessages.lazy.compactMap { self.deliveryFailures[$0.id] }.first
  }
  var busy = false
  var loadingRecords = false
  var recordPageError: String?
  private(set) var recordPageRecovery = UUID()
  @ObservationIgnored private var recordLoadID: UUID?
  @ObservationIgnored private var notesRefreshID: UUID?
  @ObservationIgnored private var lastRecordPageAttempt: RecordPageAttempt?
  @ObservationIgnored private var interruptedRecordPage: RecordPageAttempt?
  private struct RecordPageAttempt: Equatable {
    let generation: UUID
    let cursor: String
    let query: String
  }
  var loadingMessages = false
  private(set) var conversationAgents: [AgentIdentity] = [.init(id: "tormie", name: "Tormie")]
  private(set) var selectedConversationAgentID = "tormie"
  var selectedConversationAgent: AgentIdentity? {
    conversationAgents.first { $0.id == selectedConversationAgentID } ?? state?.agentChats?[selectedConversationAgentID]?.agentIdentity
  }
  var selectedConversationAgentIsMac: Bool { selectedConversationAgent?.isMac == true }
  var selectedConversationAgentName: String {
    conversationAgents.first { $0.id == selectedConversationAgentID }?.name ?? state?.agentChats?[selectedConversationAgentID]?.agentName ?? (selectedConversationAgentID == "tormie" ? "Tormie" : "Agent")
  }
  private(set) var conversationPresentationKey = UUID().uuidString
  private(set) var loadingConversationAgents = false
  private(set) var changingConversationAgent = false
  private(set) var conversationAgentError: String?
  // The composer reports recording/import work that begins before media reaches this store.
  var conversationComposerBusy = false
  private(set) var openingConversationDraft = false
  var selectedAgentSettings: WorkspaceSheet? { .agentSpace(selectedConversationAgentID) }
  private(set) var conversationPresenceNow = Date()
  private(set) var conversationDirectoryRefreshedAt: Date?
  private(set) var conversationDirectoryFailed = false
  func updateConversationPresence(at now: Date = Date()) { conversationPresenceNow = now }
  func conversationAvailability(_ agent: AgentIdentity) -> ConversationAgentAvailability {
    agent.availability(at: conversationPresenceNow, directoryRefreshedAt: conversationDirectoryRefreshedAt,
      directoryFailed: conversationDirectoryFailed)
  }
  var selectedConversationAvailability: ConversationAgentAvailability {
    selectedConversationAgent.map(conversationAvailability) ?? (selectedConversationAgentID == "tormie" ? .online : .unavailable)
  }
  private var continuousChatAvailable: Bool { config?.capabilities.continuousChat == true }
  private var selectedMacCanReply: Bool {
    selectedConversationAvailability.canSend || (continuousChatAvailable && selectedConversationAvailability == .busy)
  }
  var conversationWaitingForReply: Bool {
    !continuousChatAvailable && usesSharedConversation && (!conversationActiveRuns.isEmpty || !conversationPendingMessages.isEmpty)
  }
  var conversationSendDisabledReason: String? {
    if usesSharedConversation && config?.capabilities.sharedAgentConversation != true { return "Connect to a service that supports this shared conversation. Your draft stays here." }
    if config?.capabilities.sharedAgentConversation == true && !usesSharedConversation { return "Connect to open this conversation before sending." }
    if conversationWaitingForReply { return "Wait for the current reply before sending another message." }
    if let target = noteEditTarget {
      return noteEditDraftAvailable
        ? Self.noteEditRequestError(target: target, text: messageDraft, sources: references, hasAttachments: !chatMedia.isEmpty)
        : "Choose Tormie in Main to send this note update."
    }
    if references.count + chatMedia.count > 20 { return "Use at most twenty note references and attachments." }
    return conversationMessageDisabledReason(text: messageDraft, sources: references,
      hasAttachments: !chatMedia.isEmpty, analyzeImages: analyzeChatImages)
  }
  private func conversationMessageDisabledReason(text: String, sources: [SourceReference], hasAttachments: Bool, analyzeImages: Bool) -> String? {
    if sources.contains(where: { !canQueueQuote($0) }) {
      return "This local version can’t be confirmed. Remove the quote and choose the note again."
    }
    if selectedConversationAgentIsMac {
      if !selectedMacCanReply { return selectedConversationAvailability.reason }
      if text.utf8.count > 8_000 { return "This Mac message is too long. Split it into smaller messages." }
      if sources.contains(where: { $0.quote.utf8.count > 16_000 }) { return "This quoted note is too long for a Mac conversation. Choose a shorter excerpt." }
      if sources.count > 20 || sources.reduce(0, { $0 + $1.quote.utf8.count }) > 32_000 { return "Too much quoted text for one Mac message. Choose fewer excerpts." }
      if hasAttachments || analyzeImages { return "Mac conversations support text and quoted notes. Remove attachments to send." }
    } else if selectedConversationAgent == nil, selectedConversationAgentID != "tormie" {
      return "Refresh Agents before sending to this conversation."
    }
    return nil
  }
  func messageRecoveryDisabledReason(_ message: QueuedMessage, text: String) -> String? {
    guard messageBelongsToSelection(message) else { return "Open this Agent’s conversation before sending." }
    let saved = conversationUnsentMessageDrafts.first { $0.id == message.id } ?? message
    if saved.rejectedQuote == true {
      return "This local version can’t be confirmed. Remove the quote and choose the note again."
    }
    if saved.messageOnlyText != nil {
      guard messageOnlyAvailable, saved.agentID == "tormie", saved.conversationID == selectedConversationID else {
        return "Open the main Tormie conversation on a service that can send only this message."
      }
      return Self.validMessageOnlyText(text) ? nil : "Enter message text without a reply quote."
    }
    if let target = saved.noteEditTarget {
      guard noteEditDraftAvailable, saved.agentID == "tormie", saved.conversationID == selectedConversationID else {
        return "Choose Tormie in Main to send this note update."
      }
      if saved.noteEditTargetChanged == true { return "Review the current note version before sending." }
      return Self.noteEditRequestError(target: target, text: text, sources: saved.sources,
        hasAttachments: !(saved.attachments ?? []).isEmpty)
    }
    if saved.noteResearch == true {
      return noteResearchAvailable ? nil : "Ask AI is unavailable on this service."
    }
    return conversationMessageDisabledReason(text: text, sources: saved.sources,
      hasAttachments: !(saved.attachments ?? []).isEmpty, analyzeImages: saved.analyzeImages == true)
  }
  var canAttachChatMedia: Bool {
    noteEditTarget == nil && !selectedConversationAgentIsMac && config?.capabilities.chatMedia != false
  }
  var selectedConversationCanReply: Bool {
    selectedConversationAgentIsMac ? selectedMacCanReply : config?.capabilities.ai == true
  }
  var savesPersonalChatWithoutReplies: Bool {
    !selectedConversationAgentIsMac && config?.capabilities.phoneCodeV1 == true && config?.capabilities.ai == false
  }
  var canSwitchConversationAgent: Bool {
    activation == nil && !openingConversationDraft && state != nil && session != nil && !changingConversationAgent
      && !conversationComposerBusy && !preparingChatMedia && !savingMessage && committingMessages.isEmpty
  }
  // The cached conversation owns local text and references even before public
  // capability discovery. Network authority is checked separately below.
  var usesSharedConversation: Bool { state?.sharedConversationID != nil }
  private var chatDraftStorageID: String { usesSharedConversation ? "conversation:" + state!.sharedConversationID! : selectedConversationAgentID }
  var chatRecordingSource: AudioDraftSource { .chat(chatDraftStorageID) }
  private var selectedConversationID: String? {
    if usesSharedConversation { return state?.sharedConversationID }
    return selectedConversationAgentID == "tormie" ? state?.primaryConversationID : state?.agentChats?[selectedConversationAgentID]?.conversationID
  }
  @ObservationIgnored private var directoryRequestID = UUID()
  @ObservationIgnored private var selectionRequestID = UUID()
  private var runAgentNames: [String: String] = [:]
  @ObservationIgnored private var runAgentIDs: [String: String] = [:]
  @ObservationIgnored private var runConversationIDs: [String: String] = [:]
  private var contextLabels: [String: (time: String, label: String)] = [:]
  var conversationContextLabel: String? {
    guard let selectedConversationID else { return nil }
    return contextLabels[selectedConversationID + "/" + selectedConversationAgentID]?.label
  }
  private func rememberContext(_ run: ServiceRun) {
    guard let thread = run.conversationID, let agent = run.agentID,
          run.kind == "conversation", let time = run.updatedAt else { return }
    let key = thread + "/" + agent
    if let existing = contextLabels[key], existing.time > time { return }
    let language = InterfaceLanguage.resolve(UserDefaults.standard.string(forKey: "tormie.interface.v1." + (identity?.storageKey ?? "")) ?? "system")
    if let label = run.metrics?.label(status: run.status, language: language) { contextLabels[key] = (time, label) }
    else if run.status == "complete" { contextLabels[key] = (time, language.text(.iosContextUnavailable)) }
  }
  var conversationActiveRuns: Set<String> { activeRuns.filter { runBelongsToSelection($0) } }
  var conversationReplyOrder: [String] { replyOrder.filter { runBelongsToSelection($0) } }
  var conversationToolRuns: [String: ServiceRun] { toolRuns.filter { runBelongsToSelection($0.key) } }
  var conversationPendingMessages: [QueuedMessage] { pendingMessages.filter { messageBelongsToSelection($0) } }
  var conversationUnsentMessageDrafts: [QueuedMessage] {
    unsentMessageDrafts.filter { !provisionalVoiceDrafts.contains($0.id) && messageBelongsToSelection($0) }
  }
  var conversationTimelineRows: [ChatTimelineRow] {
    ChatTimeline.rows(messages: messages, pending: conversationPendingMessages, active: conversationActiveRuns,
      drafts: runDrafts.filter { runBelongsToSelection($0.key) }, replyIDs: replyMessageIDs,
      order: conversationReplyOrder, anchors: replyAnchors, errors: replyErrors)
  }
  var recoverableCaptures: [CaptureEditSelection] {
    captureDrafts.map(CaptureEditSelection.record) + conversationUnsentMessageDrafts.map(CaptureEditSelection.message)
  }
  func recoveryRecipient(for message: QueuedMessage) -> String {
    let id = message.agentID ?? "tormie"
    return conversationAgents.first { $0.id == id }?.name ?? state?.agentChats?[id]?.agentName ?? (id == "tormie" ? "Tormie" : id)
  }
  func messageAuthor(_ message: ServiceMessage) -> String {
    if message.role == "user" { return "You" }
    if let name = message.agentName, !name.isEmpty { return name }
    let id = message.agentID ?? "tormie"
    return conversationAgents.first { $0.id == id }?.name ?? state?.agentChats?[id]?.agentName ?? (id == "tormie" ? "Tormie" : "Agent")
  }
  func runAuthor(_ id: String) -> String {
    if let name = runAgentNames[id] ?? toolRuns[id]?.agentName, !name.isEmpty { return name }
    let agent = runAgentIDs[id] ?? toolRuns[id]?.agentID ?? "tormie"
    return conversationAgents.first { $0.id == agent }?.name ?? (agent == "tormie" ? "Tormie" : "Agent")
  }
  private func runBelongsToSelection(_ id: String) -> Bool {
    if usesSharedConversation { return runConversationIDs[id] == selectedConversationID }
    return (runAgentIDs[id] ?? toolRuns[id]?.agentID ?? "tormie") == selectedConversationAgentID
      && (runConversationIDs[id] == nil || runConversationIDs[id] == selectedConversationID)
  }
  private func messageBelongsToSelection(_ message: QueuedMessage) -> Bool {
    if usesSharedConversation { return message.conversationID == selectedConversationID || (message.conversationID == nil && (message.agentID == nil || message.agentID == "tormie")) }
    return (message.agentID ?? "tormie") == selectedConversationAgentID
      && (message.conversationID == nil || message.conversationID == selectedConversationID)
  }
  var savingMessage = false
  var refreshing = false
  var hasLoadedWorkspace = false
  private(set) var hasLoadedRecordPage = false
  private(set) var hasLoadedConversationPage = false
  var syncing = false
  private var captureDeliveryStages: [UUID: VoiceDeliveryStage] = [:]
  private var lastCaptureFailure: [UUID: CaptureWaitReason] = [:]
  private(set) var lastCaptureAttempt: [UUID: Date] = [:]
  private var availableNetworkPath: Bool?
  @ObservationIgnored private var pathRecovery = UUID()
  @ObservationIgnored private var resumedDeliveryPath: UUID?
  private var messageDeliveryStages: [UUID: VoiceDeliveryStage] = [:]
  private(set) var deliveryFailures: [UUID: String] = [:]
  var localNoteCaptures: [QueuedCapture] {
    localFeedCaptures.filter(\.presentsInRecordFeed)
  }
  var localFeedCaptures: [QueuedCapture] {
    pending.compactMap { capture in
      guard capture.presentsInRecordFeed || capture.hasPendingVoicePlayer else { return nil }
      return committingCaptures.contains(capture.id) ? previousLocalEdits[capture.id] : capture
    }
  }
  func isSendingMessage(_ id: UUID) -> Bool { messageDeliveryStages[id] != nil || committingMessages.contains(id) }
  func deliveryStatus(_ id: UUID) -> String {
    if committingCaptures.contains(id) || committingMessages.contains(id) { return "Saving on this device…" }
    if let stage = messageDeliveryStages[id] { return stage.label }
    if let stage = captureDeliveryStages[id] { return stage.label }
    return deliveryFailures[id] == nil && pending.first(where: { $0.id == id })?.syncBlocked != true
      ? "Saved here · waiting to send" : "Saved here · needs attention"
  }
  func captureWaitReason(_ capture: QueuedCapture) -> CaptureWaitReason? {
    let id = capture.id
    guard !committingCaptures.contains(id), captureDeliveryStages[id] == nil,
      capture.syncBlocked != true else { return nil }
    if lastCaptureFailure[id] == .dataRestricted { return .dataRestricted }
    if availableNetworkPath == false { return .connection }
    if captureCooldowns.active(.capture(capture)) != nil { return .rateLimited }
    if deliveryPass?.deferredUpload == id { return lastCaptureFailure[id] }
    if nextCapture(.capture(capture))?.id != id { return .earlierCapture }
    return lastCaptureFailure[id]
  }
  func canRetryCapture(_ capture: QueuedCapture, at now: Date = Date()) -> Bool {
    guard !capture.isHeldVoiceDraft, capture.conflictedTextRevision == nil, !capture.waitingForLocalRecording, !committingCaptures.contains(capture.id),
      captureDeliveryStages[capture.id] == nil,
      capture.undoDeadline.map({ $0 <= now }) ?? true else { return false }
    let lane = DeliveryLane.capture(capture)
    guard captureCooldowns.active(lane, at: now) == nil else { return false }
    if capture.syncBlocked == true {
      return !syncing && pending.first(where: {
        ($0.id == capture.id || $0.syncBlocked != true) && DeliveryLane.capture($0) == lane
      })?.id == capture.id
    }
    if let deadline = capture.retryDeadline, deadline > now { return false }
    return nextCapture(lane)?.id == capture.id && (!syncing || deliveryPass?.canRetry(lane) == true)
  }
  func pendingAudioURL(_ id: UUID) async throws -> URL {
    guard let epoch = connectionOwnerEpoch, let owner = identity, hasCurrentConversationOwner(owner),
      let media = pending.first(where: { $0.id == id })?.localMedia, media.kind == "audio", media.owner == owner
    else { throw ChatMediaError.wrongOwner }
    // A URL alone does not prove that the original survived a disk write.
    _ = try await chatFiles.bytes(media, owner: owner)
    let file = try await chatFiles.url(media, owner: owner)
    guard !Task.isCancelled, epoch == connectionOwnerEpoch, hasCurrentConversationOwner(owner),
      let current = pending.first(where: { $0.id == id }), current.localMedia?.id == media.id,
      current.localMedia?.sha256 == media.sha256, current.localMedia?.size == media.size
    else { throw CancellationError() }
    if current.waitingForLocalRecording {
      await releaseVerifiedRecording(current, owner: owner, epoch: epoch)
      guard !Task.isCancelled, epoch == connectionOwnerEpoch, hasCurrentConversationOwner(owner),
        pending.contains(where: { $0.id == id && $0.localMedia?.id == media.id && $0.localMedia?.sha256 == media.sha256 })
      else { throw CancellationError() }
    }
    return file
  }

  var networkPathOffline: Bool { availableNetworkPath == false }

  // A locator is never a grant. The current account must still be allowed
  // to see this particular recording, before and after asynchronous I/O.
  func savedAudioPreview(recordID: String, asset: ServiceAsset, owner: WorkspaceIdentity,
    session: UUID) async -> NoteAudioPreview? {
    func current() -> Bool {
      guard !Task.isCancelled, connectionOwnerEpoch == session, hasCurrentConversationOwner(owner),
        !recordTrashTombstones.contains(recordID), let note = records.first(where: { $0.id == recordID }),
        let original = note.assets?.first(where: { $0.id == asset.id }) else { return false }
      return original.sha256 == asset.sha256 && original.sizeBytes == asset.sizeBytes &&
        original.mimeType == asset.mimeType && original.userID == asset.userID
    }
    guard current() else { return nil }
    let location = state?.savedNoteAudio?[recordID]
    guard let file = await chatFiles.recoverRecording(location, recordID: recordID, asset: asset, owner: owner),
      current(), state?.savedNoteAudio?[recordID] == location else { return nil }
    return NoteAudioPreview(session: session, recordID: recordID, owner: owner, verified: asset, file: file)
  }

  private struct RecordingReadFailure: LocalizedError {
    let mediaID: UUID
    var errorDescription: String? { ChatMediaError.missing.localizedDescription }
  }

  // Opening a player or Share sheet can prove that the original has returned.
  // Do not initiate a request here. The normal sync cycle owns delivery.
  private func releaseVerifiedRecording(_ item: QueuedCapture, owner: WorkspaceIdentity, epoch: UUID) async {
    let id = item.id
    guard item.waitingForLocalRecording, !committingCaptures.contains(id),
      let index = state?.pending.items.firstIndex(of: item) else { return }
    committingCaptures.insert(id)
    previousLocalEdits[id] = item
    defer {
      if generation == epoch {
        committingCaptures.remove(id)
        previousLocalEdits[id] = nil
      }
    }
    state?.pending.items[index].unreadableRecordingID = nil
    state?.pending.items[index].syncBlocked = nil
    do {
      try await persist()
      guard generation == epoch, state?.identity == owner else { return }
      deliveryFailures[id] = nil
      lastCaptureFailure[id] = nil
    } catch {
      guard generation == epoch, state?.identity == owner,
        let index = state?.pending.items.firstIndex(where: { $0.id == id }) else { return }
      state?.pending.items[index].unreadableRecordingID = item.unreadableRecordingID
      state?.pending.items[index].syncBlocked = true
      self.error = WorkspaceError.storage.localizedDescription
    }
  }
  func sentReplyState(_ message: ServiceMessage) -> ReplyIndicatorState? {
    sentReplyStatuses[message.id.lowercased()]?.indicator
  }
  func sentReplyRun(_ message: ServiceMessage) -> String? { sentReplyStatuses[message.id.lowercased()]?.runID }
  func sentReplyResult(_ message: ServiceMessage) -> String? { sentReplyStatuses[message.id.lowercased()]?.resultID }
  func sentReplyIssue(_ message: ServiceMessage) -> String? { sentReplyStatuses[message.id.lowercased()]?.issue }
  func sentReplyRunStatus(_ message: ServiceMessage) -> String? { sentReplyStatuses[message.id.lowercased()]?.status }
  func canRetrySentReply(_ message: ServiceMessage) -> Bool {
    config?.capabilities.conversationRunRetry == true && sentReplyStatuses[message.id.lowercased()]?.canRetry == true
  }
  func canStopSentReply(_ message: ServiceMessage) -> Bool {
    config?.capabilities.conversationRunRetry == true &&
      ["pending", "running", "awaiting_approval", "waiting_for_agent"].contains(sentReplyStatuses[message.id.lowercased()]?.status ?? "")
  }
  private(set) var replyRunActions: Set<String> = []
  func changeSentReply(_ message: ServiceMessage, retry: Bool) async {
    guard message.role == "user", message.conversationID == selectedConversationID,
      let client, let owner = state?.identity, hasCurrentConversationOwner(owner), let id = sentReplyRun(message),
      !replyRunActions.contains(id), retry ? canRetrySentReply(message) : canStopSentReply(message) else { return }
    let stamp = generation
    replyRunActions.insert(id)
    defer { if stamp == generation { replyRunActions.remove(id) } }
    do {
      let run = try await client.changeReplyRun(id, retry: retry)
      guard stamp == generation, hasCurrentConversationOwner(owner), message.conversationID == selectedConversationID else { return }
      guard run.conversationID == message.conversationID, run.triggerMessageID?.lowercased() == message.id.lowercased(),
        retry ? run.retryOf == id : run.id == id else { throw WorkspaceError.invalidResponse }
      if retry { runDrafts[id] = nil; replyErrors[id] = nil }
      watch(run, after: message.id, agentID: run.agentID, conversationID: run.conversationID)
      if run.status == "complete" { await refresh() }
      else { try await persist() }
    } catch {
      if stamp == generation, message.conversationID == selectedConversationID { composerError = friendly(error) }
    }
  }
  func hasLiveReply(for message: ServiceMessage) -> Bool {
    guard let id = sentReplyRun(message) else { return false }
    return activeRuns.contains(id) && runBelongsToSelection(id)
  }
  func stoppableReplyTrigger(_ runID: String) -> ServiceMessage? {
    guard config?.capabilities.conversationRunRetry == true, let trigger = replyAnchors[runID],
      let message = messages.last(where: { $0.id.lowercased() == trigger.lowercased() }),
      sentReplyRun(message) == runID, canStopSentReply(message) else { return nil }
    return message
  }
  private func updateSentReplyStatus(_ run: ServiceRun, after messageID: String? = nil) {
    rememberContext(run)
    guard let runID = run.id, run.status != "not_requested",
      let id = (messageID ?? run.triggerMessageID)?.lowercased() ?? sentReplyStatuses.first(where: { $0.value.runID == runID })?.key
    else { return }
    let next = SentReplyStatus(runID: runID, status: run.status, resultID: run.messageID, issue: run.error?.message, canRetry: run.canRetry)
    if let previous = sentReplyStatuses[id] {
      if previous == next || (previous.runID != runID && run.retryOf != previous.runID) { return }
      if previous.runID == runID, ["complete", "failed", "cancelled"].contains(previous.status),
        !["complete", "failed", "cancelled"].contains(next.status) { return }
    }
    if state?.sentReplyStatuses == nil { state?.sentReplyStatuses = [:] }
    state?.sentReplyStatuses?[id] = next
  }
  var nextRecordCursor: String?
  var nextMessageCursor: String?
  var totalRecords = 0
  var reference: SourceReference?
  private(set) var noteEditTarget: NoteEditTarget?
  private var additionalReferences: [SourceReference] = []
  var references: [SourceReference] { (reference.map { [$0] } ?? []) + additionalReferences }
  var includeTodayWithReference = false
  var canIncludeTodayWithReference: Bool {
    config?.capabilities.referenceDayContext == true && !selectedConversationAgentIsMac
      && selectedConversationCanReply && noteEditTarget == nil && !references.isEmpty
  }
  private var feedbackReplyID: String?
  private var selectedFeedbackReplyID: String? {
    guard let id = feedbackReplyID, ChatReplyText.split(messageDraft)?.messageID == id else { return nil }
    return id
  }
  // Legacy reference presentation fallback. Attachment sources carry immutable media
  // descriptors; raw media bytes never appear inline in source references.
  var referenceRecordSnapshot: ServiceRecord?
  var referenceSelectionRevision = 0
  private var sentReferenceAssets: [String: [ServiceAsset]] = [:]
  @ObservationIgnored private var sentReferenceOrder: [String] = []
  @ObservationIgnored private var importedWritingText = false
  private var hasImportedWritingText: Bool { importedWritingText || recordAttachment?.hasImportedText == true }
  var recordDraft = "" {
    didSet {
      guard !recordDraft.utf8.elementsEqual(oldValue.utf8) else { return }
      if let location = recordContext.location, !recordDraft.contains(location.markdown) { recordContext.location = nil }
      scheduleWritingDraftSave()
    }
  }
  var recordContext = RecordCaptureContext() { didSet { if recordContext != oldValue { scheduleWritingDraftSave() } } }
  private(set) var recordAttachmentID: UUID? { didSet { if recordAttachmentID != oldValue { scheduleWritingDraftSave() } } }
  var recordAttachment: QueuedCapture? { captureDrafts.first { $0.id == recordAttachmentID } }
  @ObservationIgnored private var recordAttachmentMutation: UUID?
  @ObservationIgnored private var writingRevision = UUID()
  private var writingDocumentID = UUID()
  // The live coordinator owns this binding. A dismissed sheet cannot release
  // a recording that is still in progress or awaiting review.
  func ownsWritingRecording(_ id: UUID, origin: String, userID: UUID) -> Bool {
    guard let owner = state?.identity, owner.origin == origin, owner.userID == userID else { return false }
    if state?.writingRecordingClaims?.contains(id) == true { return true }
    // Also recognize receipts written by the first writer-capable build.
    if captureDrafts.contains(where: { $0.id == id && $0.recordedWhileWriting == true }) ||
      pending.contains(where: { $0.id == id && $0.recordedWhileWriting == true }) { return true }
    return records.contains { $0.meta?.transcriptPlacement == "attachment" && UUID(uuidString: $0.id) == id }
  }
  func finishWritingRecordingClaim(_ id: UUID, origin: String, userID: UUID) {
    guard state?.identity.origin == origin, state?.identity.userID == userID,
      state?.writingRecordingClaims?.contains(id) == true else { return }
    // The manifest has been retired. A crash before the next regular save
    // can leave a redundant ID, never a second saveable original.
    state?.writingRecordingClaims?.remove(id)
  }
  @ObservationIgnored var currentWritingRecorder: (() -> WritingRecordingTarget?)?
  var hasActiveWritingRecording: Bool {
    guard let target = currentWritingRecorder?() else { return false }
    return target.owner == identity && target.session == generation && target.document == writingDocumentID
  }
  var writingRecordingTarget: WritingRecordingTarget? {
    guard let owner = identity, activation == nil, submittingRevision == nil, recordAttachmentID == nil else { return nil }
    return WritingRecordingTarget(owner: owner, session: generation, document: writingDocumentID)
  }
  @ObservationIgnored private var submittingRevision: UUID?
  @ObservationIgnored private var writingDraftTask: Task<Void, Never>?
  private struct EditorWrite {
    let ticket: UUID
    let slot: RecordEditDraft.Slot
    let draft: RecordEditDraft?
    let retiring: [ChatMediaDraft]
    let immediate: Bool
    let task: Task<Bool, Never>
  }
  @ObservationIgnored private var editorWrites: [String: EditorWrite] = [:]
  private struct ActiveEditor {
    let id: UUID
    var checkpointID: UUID
    var operation: UUID?
    var acceptedOperation: UUID?
  }
  @ObservationIgnored private var openEditors: [String: ActiveEditor] = [:]
  var messageDraft = "" {
    didSet {
      if feedbackReplyID != nil && selectedFeedbackReplyID == nil { feedbackReplyID = nil }
    }
  }
  var chatMedia: [ChatMediaDraft] = []
  var preparingChatMedia = false
  var analyzeChatImages = false
  var composerError: String?
  private var chatVoiceActive = false
  private var chatVoiceActivation = UUID()
  @ObservationIgnored private let chatFiles: ChatMediaStore
  @ObservationIgnored private var chatDraftRevision = 0
  @ObservationIgnored private var restoredChatDraftOwner: WorkspaceIdentity?
  @ObservationIgnored private var restoredChatDraftAgentID: String?
  @ObservationIgnored private var chatDraftTaskAgentID: String?
  @ObservationIgnored private var agentDraftMedia: [String: [ChatMediaDraft]] = [:]
  @ObservationIgnored private var chatDraftTask: Task<Void, Never>?
  @ObservationIgnored private var chatDraftTaskOwner: WorkspaceIdentity?
  var aiAfterCapture =
    UserDefaults.standard.object(forKey: "tormie.live.capture-ai") as? Bool ?? false
  private var requestCaptureFeedback: Bool {
    aiAfterCapture && aiProcessingAllowed && !onboarding.awaitingFirstOriginal
  }
  static var storedVoiceTranscriptionPreference: Bool {
    UserDefaults.standard.object(forKey: "tormie.voice.transcribe") as? Bool ?? true
  }
  var transcribeNewVoice = WorkspaceStore.storedVoiceTranscriptionPreference
  var shouldTranscribeNewVoice: Bool { transcribeNewVoice && canQueueVoiceTranscription }
  var voiceCaptionContextKey: String { (identity?.storageKey ?? "") + "|" + String(canUseLiveCaptions) }
  var canTranscribeVoice: Bool { voiceProcessingAllowed && config?.capabilities.voice == true && config?.voice?.provider == "doubao" }
  func voiceCardAccess(for record: ServiceRecord) -> VoiceCardAccess {
    guard record.version > 0, record.hasOriginalAudio, config?.voice?.recordTranscript == true,
      config?.capabilities.supportsVoiceJob(forAttachment: record.meta?.transcriptPlacement == "attachment") == true ||
        record.canTranscribeOriginalAudio else { return .unavailable }
    guard let owner = voiceTranscriptionOwner, config?.capabilities.voice == true,
      config?.voice?.provider == "doubao" else { return .unavailable }
    guard let choices = processingPrivacy else {
      return state?.lastVerifiedVoiceTranscriptionAvailability == nil ? .unverified : .unavailable
    }
    guard choices.userId == owner.userID else { return .unavailable }
    if !choices.voiceTranscription { return .off }
    guard canTranscribeVoice else { return .unavailable }
    if singleVoiceTarget(record) == nil {
      return config?.capabilities.voiceJobs == true ? .choose : .unavailable
    }
    return .available
  }
  private func singleVoiceTarget(_ record: ServiceRecord) -> String? {
    let ids = record.recordingIDs
    guard ids.count == 1, let only = ids.first else { return nil }
    if let failed = record.voiceProcessing, failed.status == "failed" {
      guard failed.expectedVersion > 0, failed.expectedVersion <= record.version, failed.recordID == record.id,
        failed.sourceAssetIDs == [only] else { return nil }
    }
    if pendingVoiceTranscriptions.contains(where: {
      $0.recordID == record.id && $0.expectedVersion == record.version && $0.blocked == true &&
        $0.assetID != nil && $0.assetID != only
    }) { return nil }
    return only
  }
  private var voiceTranscriptionOwner: WorkspaceIdentity? {
    guard let owner = state?.identity, session?.user.id == owner.userID,
      let url = URL(string: serverAddress),
      (try? WorkspaceIdentity(baseURL: url, userID: owner.userID)) == owner else { return nil }
    return owner
  }
  private var knownVoiceTranscriptionAvailability: Bool? {
    guard let owner = voiceTranscriptionOwner else { return nil }
    let supported = config.map { $0.capabilities.voice == true && $0.voice?.provider == "doubao" }
    let allowed = processingPrivacy.flatMap { $0.userId == owner.userID ? $0.voiceTranscription : nil }
    if supported == false || allowed == false { return false }
    return supported == true && allowed == true ? true : nil
  }
  var canQueueVoiceTranscription: Bool {
    voiceTranscriptionOwner != nil &&
      (knownVoiceTranscriptionAvailability ?? state?.lastVerifiedVoiceTranscriptionAvailability ?? false)
  }
  var canQueueAttachmentEdits: Bool {
    guard let owner = state?.identity, hasCurrentConversationOwner(owner) else { return false }
    return config.map { $0.capabilities.noteAttachmentEdits == true }
      ?? state?.lastVerifiedNoteAttachmentEdits ?? false
  }
  private func rememberCaptureCapabilities() {
    guard let owner = state?.identity, hasCurrentConversationOwner(owner) else { return }
    let known = knownVoiceTranscriptionAvailability
    let shared = config.map { $0.capabilities.voiceJobs == true }
    let availability = known ?? state?.lastVerifiedVoiceTranscriptionAvailability
    let sharedJobs = shared ?? state?.lastVerifiedSharedVoiceJobs
    let attachments = config.map { $0.capabilities.noteAttachmentEdits == true }
      ?? state?.lastVerifiedNoteAttachmentEdits
    let trash = config.map { $0.capabilities.recordTrash == true } ?? state?.lastVerifiedTrash
    guard state?.lastVerifiedVoiceTranscriptionAvailability != availability ||
      state?.lastVerifiedTrash != trash ||
      state?.lastVerifiedNoteAttachmentEdits != attachments ||
      state?.lastVerifiedSharedVoiceJobs != sharedJobs else { return }
    state?.lastVerifiedVoiceTranscriptionAvailability = availability
    state?.lastVerifiedSharedVoiceJobs = sharedJobs
    state?.lastVerifiedNoteAttachmentEdits = attachments
    state?.lastVerifiedTrash = trash
    let stamp = generation
    Task { [weak self] in
      guard let self, self.generation == stamp else { return }
      try? await self.persist()
    }
  }
  var activeRuns: Set<String> = []
  private(set) var toolRuns: [String: ServiceRun] = [:]
  private(set) var toolDecisionBusy: Set<String> = []
  private(set) var toolDecisionErrors: [String: String] = [:]
  private(set) var submittedNoteReviews: [String: String] = [:]
  // Local edits belong to the pending tool request, never to the capture composer.
  private(set) var noteReviewDrafts: [String: String] = [:]
  func waitingOnlyForNoteReview(_ runID: String?) -> Bool {
    guard let runID, let run = toolRuns[runID], run.status == "awaiting_approval",
      let pending = run.toolRequests?.filter(\.needsApproval), !pending.isEmpty else { return false }
    return pending.allSatisfy { $0.noteProposal != nil }
  }
  func keepNoteReviewDraft(runID: String, requestID: String, sessionID: UUID, text: String) {
    let key = runID + ":" + requestID
    guard sessionID == generation, submittedNoteReviews[key] == nil,
      let request = (discussionToolRuns[runID] ?? toolRuns[runID])?.toolRequests?.first(where: { $0.id == requestID }),
      request.needsApproval, request.noteProposal != nil else { return }
    noteReviewDrafts[key] = text
  }
  @ObservationIgnored private var toolDecisionKeys: [String: String] = [:]
  var runDrafts: [String: String] = [:]
  var replyRevision = 0
  var selectingMessages = false
  // A run and its completed message share a presentation identity. This map is
  // transient and owner-bound, just like the active polling tasks.
  var replyMessageIDs: [String: String] = [:]
  var replySelectionRevision = 0
  /// Every Reply entrance resolves the current saved message and current draft.
  /// A retained menu or UIKit callback has no authority over a different owner.
  @discardableResult func prepareReply(messageID: String, owner: WorkspaceIdentity) -> Bool {
    guard hasCurrentComposer, state?.identity == owner, let currentSession = session,
      let currentURL = URL(string: serverAddress),
      (try? WorkspaceIdentity(baseURL: currentURL, userID: currentSession.user.id)) == owner,
      !selectingMessages, noteEditTarget == nil,
      let message = messages.first(where: { $0.id.lowercased() == messageID.lowercased() }),
      message.canPrepareReply else { return false }
    let next = ChatReplyText.quoting(id: message.id, text: ChatMessageShare.text(message), draft: messageDraft,
      author: messageAuthor(message))
    messageDraft = next
    replySelectionRevision &+= 1
    return true
  }
  var replyOrder: [String] = []
  var replyAnchors: [String: String] = [:]
  var replyErrors: [String: String] = [:]
  private(set) var reactingMessages: Set<String> = []
  func quickReaction(for message: ServiceMessage) -> ((String) async -> String?)? {
    guard config?.capabilities.messageReactions == true, let epoch = connectionOwnerEpoch else { return nil }
    let presentation = conversationPresentationKey
    return { [weak self] emoji in
      guard let self, self.connectionOwnerEpoch == epoch, self.conversationPresentationKey == presentation,
        let current = self.messages.first(where: { $0.id == message.id }) else { return "Reopen this conversation." }
      return await self.react(to: current, emoji: emoji, requestID: UUID())
    }
  }
  func react(to message: ServiceMessage, emoji: String?, requestID: UUID) async -> String? {
    guard let client, let owner = state?.identity, config?.capabilities.messageReactions == true,
      !reactingMessages.contains(message.id) else { return "Reactions aren’t available right now." }
    let stamp = generation
    reactingMessages.insert(message.id)
    defer { if generation == stamp { reactingMessages.remove(message.id) } }
    do {
      let saved = try await client.react(messageID: message.id, emoji: emoji, id: requestID)
      guard generation == stamp, state?.identity == owner else { return "The account changed. Reopen this conversation." }
      applyMessages([saved])
      try await persist()
      return nil
    } catch { return generation == stamp ? friendly(error) : "The account changed. Reopen this conversation." }
  }
  func failedReplyMessage(_ runID: String) -> ServiceMessage? {
    guard let id = replyAnchors[runID] ?? sentReplyStatuses.first(where: { $0.value.runID == runID })?.key else { return nil }
    return messages.first { message in
      message.id.lowercased() == id.lowercased() && message.role == "user"
        && (!message.text.isEmpty || (message.sources ?? []).contains { $0.purpose != "attachment" })
    }
  }
  func editFailedReply(_ runID: String) {
    guard let message = failedReplyMessage(runID) else { return }
    let savedSources = (message.sources ?? []).filter { $0.purpose != "attachment" }
    if let source = savedSources.first {
      guard references.isEmpty || references == savedSources else {
        composerError = "Remove the current quote before reopening this message."
        return
      }
      reference = source
      additionalReferences = Array(savedSources.dropFirst())
      referenceRecordSnapshot = nil
      referenceSelectionRevision &+= 1
    }
    if !message.text.isEmpty { messageDraft = messageDraft.isEmpty ? message.text : messageDraft + "\n\n" + message.text }
    replySelectionRevision &+= 1
    scheduleChatDraftSave(immediate: true)
  }
  func chatRowID(_ messageID: String) -> String {
    replyMessageIDs[messageID.lowercased()].map { "run:" + $0 } ?? messageID.lowercased()
  }
  var query = ""
  var selectedRecord: ServiceRecord?
  var inspectedRecord: RecordResponse?
  var detailLoading = false
  var detailError: String?
  private var savedVoiceTextStates: [SavedVoiceTextKey: SavedVoiceTextState] = [:]
  @ObservationIgnored private var savedVoiceRequestIDs: [SavedVoiceTextKey: UUID] = [:]
  // Removing a request also happens on rejection or Trash. Only a matching
  // server receipt can dismiss the explicit transcription action as accepted.
  @ObservationIgnored private var acceptedVoiceRequests: [SavedVoiceTextKey: UUID] = [:]
  func voiceTextState(for record: ServiceRecord) -> SavedVoiceTextState {
    guard let owner = identity else { return .idle }
    let current: ServiceRecord
    if let known = records.first(where: { $0.id == record.id }), known != record {
      current = RecordMerge.apply(existing: [known], incoming: [record]).first ?? record
    } else { current = record }
    return voiceTextState(for: record, current: current, owner: owner)
  }
  private func voiceTextState(for record: ServiceRecord, current: ServiceRecord, owner: WorkspaceIdentity) -> SavedVoiceTextState {
    if savedVoiceTextStates.contains(where: { key, phase in
      phase == .inProgress && key.origin == owner.origin && key.userID == owner.userID && key.recordID == record.id
    }) { return .inProgress }
    if let obligation = pendingVoiceTranscriptions.first(where: { $0.recordID == record.id && $0.blocked != true }) {
      if let deadline = obligation.retryDeadline, deadline > Date() { return .waiting(deadline) }
      if let probe = voiceCapabilityProbe, probe.until > Date(), probe.path == nil || config?.capabilities.voiceJobs != true {
        return .waiting(probe.until)
      }
      return .inProgress
    }
    if let job = current.voiceProcessing {
      if job.isActive { return .inProgress }
      if current.unresolvedVoiceFailure != nil { return .failed }
      if job.status == "needs_review" { return .needsReview }
    }
    if let pending = pendingVoiceTranscriptions.first(where: { $0.recordID == record.id && $0.expectedVersion == current.version }) {
      return pending.blocked == true ? .failed : .inProgress
    }
    return savedVoiceTextStates[voiceTextKey(record, owner: owner)] ?? .idle
  }
  private func voiceTextKey(_ record: ServiceRecord, owner: WorkspaceIdentity) -> SavedVoiceTextKey {
    SavedVoiceTextKey(origin: owner.origin, userID: owner.userID, recordID: record.id,
      version: record.version, updatedAt: record.updatedAt)
  }
  @ObservationIgnored var onVoiceProcessingPermissionChange: (() -> Void)?
  @ObservationIgnored private let endpointDefaults: UserDefaults
  @ObservationIgnored private let sessionVault: (String) -> any SessionPersistence
  @ObservationIgnored private let cache: WorkspaceDisk
  @ObservationIgnored var onIdentityChange: ((WorkspaceIdentity?) -> Void)?
  @ObservationIgnored var onReplyChange: (() -> Void)?
  var admittedFeedback: [String: String] { recordFeedbackQueue.compactMapValues { $0.issue == nil ? $0.runID : nil } }
  var awaitingFeedback: Bool { recordFeedbackQueue.values.contains { $0.issue == nil } }
  func completedFeedback(_ id: String, run: String) -> Bool {
    guard let result = recordFeedbackWork[id], result.runID == run, result.indicator == .ready,
      let message = result.messageID, recordReplyReadIDs[id] != message else { return false }
    return !recordTrashTombstones.contains(id)
  }
  func checkBackgroundFeedback() async {
    await refreshRecordFeedbackWork(Array(admittedFeedback.keys))
  }
  @ObservationIgnored var onSyncCycle: (() -> Void)?
  @ObservationIgnored var onRecordDeletion: ((Set<String>) -> Void)?
  @ObservationIgnored private let recordFeedBuilder = RecordFeedBuilder()
  @ObservationIgnored private let cleanup: WorkspaceCleanup
  init(cache: WorkspaceDisk = WorkspaceDisk(), chatFiles: ChatMediaStore? = nil,
    additionalStores: @escaping WorkspaceCleanup.AdditionalStores = { _ in },
    endpointDefaults: UserDefaults = .standard, endpointBundleID: String? = Bundle.main.bundleIdentifier,
    endpointOverride: String? = ProcessInfo.processInfo.environment["TORMIE_SERVICE_URL"],
    sessionVault: @escaping (String) -> any SessionPersistence = { SessionVault(origin: $0) }) {
    let endpoint = ProductionEndpoint.select(bundleID: endpointBundleID,
      environmentOverride: endpointOverride, defaults: endpointDefaults)
    self.fixedService = endpointOverride != nil
    self.endpointDefaults = endpointDefaults
    self.serverAddress = endpoint.address
    self.productionWorkspaceNoticePending = endpoint.showWorkspaceNotice
    self.sessionVault = sessionVault
    self.cache = cache; self.chatFiles = chatFiles ?? ChatMediaStore(root: cache.chatDraftRoot)
    self.cleanup = WorkspaceCleanup(cache: cache, chat: self.chatFiles, additional: additionalStores)
    recordTagScope.onReplyPage = { [weak self] page in
      let ids = page.records.map(\.id)
      self?.receiveRecordReplySummaries(page.replySummaries, recordIDs: ids)
      self?.scheduleRecordFeedbackRead(ids)
    }
  }
  func dismissProductionWorkspaceNotice() {
    productionWorkspaceNoticePending = false
    ProductionEndpoint.acknowledgeNotice(defaults: endpointDefaults)
  }
  @ObservationIgnored private var recordReplyRefreshIDs: Set<String> = []
  @ObservationIgnored private var recordReplyRefreshSession: UUID?
  @ObservationIgnored private var diskRevision = 0
  @ObservationIgnored private var diskDecisions: [UUID: UncommittedWorkspaceDecision] = [:]
  @ObservationIgnored private var generation = UUID()
  @ObservationIgnored private var activation: UUID?
  private(set) var storageRecoveryRequired = false
  @ObservationIgnored private var configuring = false
  @ObservationIgnored private var detailRequestID = UUID()
  // Only a verified result can supersede an older read. Starting another
  // request, losing the connection or cancellation proves nothing.
  @ObservationIgnored private var recordReads: [String: [UUID]] = [:]
  @ObservationIgnored private var syncTask: Task<Void, Never>?
  @ObservationIgnored private var syncWait: Task<Void, Never>?
  @ObservationIgnored private var pollingGeneration: UUID?
  // Pending rows observe these through deliveryStatus. A local commit must
  // refresh its receipt even when an earlier network operation is still held.
  private var committingCaptures: Set<UUID> = []
  // Keep the last durable overlay on screen while its next edit is writing.
  // Exposing the unsaved revision or flashing the older server copy is unsafe.
  private var previousLocalEdits: [UUID: QueuedCapture] = [:]
  @ObservationIgnored private let mediaReceipts = MediaReceipts()
  private var committingMessages: Set<UUID> = []
  private var holdingVoiceMessages: Set<UUID> = []
  private var withdrawingVoiceRoutes: Set<DeliveryLane> = []
  private var provisionalVoiceDrafts: Set<UUID> = []
  @ObservationIgnored private var undoneDraftTask: Task<Void, Never>?
  @ObservationIgnored private var captureDeliveryTask: Task<Void, Never>?
  @ObservationIgnored private var deliveryPass: DeliveryPass?
  @ObservationIgnored private var syncPaused = false
  // A single foreground recording may finish during the time granted by
  // iOS. The durable queue remains the only owner of bytes and request IDs.
  private struct RecordingWindow {
    let id = UUID()
    let epoch: UUID
    let capture: UUID
    let media: UUID
    let release: @MainActor () -> Void
  }
  @ObservationIgnored private var recordingWindow: RecordingWindow?
  @ObservationIgnored private var recordingExpiry: Task<Void, Never>?
  // Remain restricted after expiry until a foreground resume. A task may
  // already own a lane when the scene changes and must consult live state.
  @ObservationIgnored private var recordingRestriction = false
  private var recordingOnly: Bool { syncPaused && recordingRestriction }
  private func mayDeliverCapture(_ id: UUID) -> Bool {
    guard recordingOnly else { return true }
    guard let window = recordingWindow, window.epoch == connectionOwnerEpoch,
      window.capture == id, let capture = pending.first(where: { $0.id == id }) else { return false }
    return capture.localMedia?.id == window.media && !capture.isHeldVoiceDraft && capture.syncBlocked != true
  }
  private func maySubmitSpeech(_ request: QueuedVoiceTranscription) -> Bool {
    guard recordingOnly else { return true }
    guard let window = recordingWindow, window.epoch == connectionOwnerEpoch else { return false }
    return window.media == request.id && window.capture == UUID(uuidString: request.recordID)
  }
  @ObservationIgnored private var pollTasks: [String: Task<Void, Never>] = [:]
  private(set) var searchHistory = RecordSearchHistory()
  var searchDeletedRecordIDs: Set<String> { recordTrashTombstones }
  func rememberSearch(query: String? = nil, openedID: String? = nil, epoch: UUID?) async {
    guard let epoch, connectionOwnerEpoch == epoch else { return }
    var next = searchHistory
    next.remember(query: query, openedID: openedID.flatMap { recordTrashTombstones.contains($0) ? nil : $0 })
    guard next != searchHistory else { return }
    state?.recordSearchHistory = next
    try? await persist()
  }
  func clearSearchHistory(epoch: UUID?) async {
    guard let epoch, connectionOwnerEpoch == epoch else { return }
    state?.recordSearchHistory = nil
    try? await persist()
  }
  var searchPendingCaptures: [QueuedCapture] {
    pending.compactMap { committingCaptures.contains($0.id) ? previousLocalEdits[$0.id] : $0 }
  }
  var hasEarlierRecords: Bool {
    nextRecordCursor != nil && (loadingRecords || recordPageError != nil || totalRecords == 0 || recordFeed.count < totalRecords)
  }
  private func publishWorkspace(_ next: CachedWorkspace?, replacing previous: CachedWorkspace?) {
    if previous?.deferredDeletions != next?.deferredDeletions {
      deferredDeletions = next?.deferredDeletions ?? []
    }
    let primary = next?.primaryConversationID
    let callID = next?.sharedConversationID ?? primary
    if callPrimaryID != callID { callPrimaryID = callID; resolvedCallID = nil }
    let primaryChanged = previous?.primaryConversationID != primary
    var replyInputsChanged = primaryChanged
    if identity != next?.identity {
      firstOnboardingOriginalSnapshot = nil
      cardDraftTask?.cancel()
      cardSessions = [:]
      noteDiscussions = [:]
      discussionToolRuns = [:]
      identity = next?.identity
    }
    if searchHistory != (next?.recordSearchHistory ?? RecordSearchHistory()) {
      searchHistory = next?.recordSearchHistory ?? RecordSearchHistory()
    }
    if previous?.records != next?.records || previous?.identity != next?.identity {
      records = next?.records ?? []
      // Keep the outcome of a job seen in flight. Old failures loaded with
      // history belong on their own cards, not on a permanent menu badge.
      var observed = [String: String]()
      if previous?.identity == next?.identity {
        for note in recentVoiceWork { observed[note.id] = note.voiceProcessing?.id }
      }
      let activity = records.filter { record in
        guard let job = record.voiceProcessing, job.recordID == record.id, record.hasOriginalAudio else { return false }
        return job.isActive || (observed[record.id] == job.id &&
          (record.unresolvedVoiceFailure != nil || job.status == "needs_review"))
      }
      if recentVoiceWork != activity { recentVoiceWork = activity }
      activeVoiceJobs = records.compactMap { record in
        guard let job = record.voiceProcessing, job.isActive, job.recordID == record.id else { return nil }
        return job
      }
      let active = Set(activeVoiceJobs.map(\.recordID))
      nextVoiceRead = nextVoiceRead.filter { active.contains($0.key) }
    }
    if pendingVoiceTranscriptions != (next?.pendingTranscriptions ?? []) { pendingVoiceTranscriptions = next?.pendingTranscriptions ?? [] }
    if pendingVoiceFeedback != next?.pendingVoiceFeedback ?? [] { pendingVoiceFeedback = next?.pendingVoiceFeedback ?? [] }
    let feedbackChanged = recordFeedbackQueue != next?.recordFeedbackQueue ?? [:]
    if feedbackChanged { recordFeedbackQueue = next?.recordFeedbackQueue ?? [:] }
    if recordFeedbackWork != next?.recordFeedbackWork ?? [:] {
      recordFeedbackWork = next?.recordFeedbackWork ?? [:]
      replyInputsChanged = true
    }
    if sentReplyStatuses != next?.sentReplyStatuses ?? [:] { sentReplyStatuses = next?.sentReplyStatuses ?? [:] }
    if previous?.messages != next?.messages || primaryChanged || previous?.sharedConversationID != next?.sharedConversationID {
      let visible = (next?.messages ?? []).filter {
        (primary == nil || $0.conversationID == primary || $0.conversationID == nil) && (next?.sharedConversationID == primary && primary != nil || $0.agentID == nil || $0.agentID == "tormie")
      }
      if primaryMessages != visible {
        if !replyInputsChanged, let primary {
          let citesOriginal = { (message: ServiceMessage) in RecordReplySummary.isCitedReply(message, in: primary) }
          replyInputsChanged = !primaryMessages.lazy.filter(citesOriginal).elementsEqual(visible.lazy.filter(citesOriginal))
        }
        primaryMessages = visible
      }
    }
    if recordReplySummaries != next?.recordReplySummaries ?? [:] {
      recordReplySummaries = next?.recordReplySummaries ?? [:]
      replyInputsChanged = true
    }
    if recordReplyMessageSnapshots != next?.recordReplyMessages ?? [:] {
      recordReplyMessageSnapshots = next?.recordReplyMessages ?? [:]
      replyInputsChanged = true
    }
    if recordReplyReadIDs != next?.recordReplyReadIDs ?? [:] { recordReplyReadIDs = next?.recordReplyReadIDs ?? [:] }
    if replyInputsChanged { publishRecordReplyIndex(primary: primary) }
    if feedbackChanged || previous?.recordReplyReadIDs != next?.recordReplyReadIDs || previous?.records != next?.records {
      onReplyChange?()
    }
    let agentMessages = (next?.agentChats ?? [:]).mapValues(\.messages)
    if agentMessageSnapshots != agentMessages { agentMessageSnapshots = agentMessages }
    if previous?.pending.isolated != next?.pending.isolated {
      isolatedCaptures = next?.pending.isolated ?? []
      let held = isolatedCaptures.map(\.reservedIDs)
      isolatedCaptureIDs = Set(held.flatMap { $0.captures })
      isolatedMediaIDs = Set(held.flatMap { $0.media })
    }
    if previous?.pending.items != next?.pending.items {
      pending = next?.pending.items ?? []
      captureCooldowns = CaptureCooldowns(pending)
    }
    if previous?.pendingMessages != next?.pendingMessages { pendingMessages = next?.pendingMessages ?? [] }
    if previous?.mediaDrafts != next?.mediaDrafts { captureDrafts = next?.mediaDrafts ?? [] }
    if previous?.messageDrafts != next?.messageDrafts { unsentMessageDrafts = next?.messageDrafts ?? [] }
  }
  private func publishRecordReplyIndex(primary: String?) {
    let cached = recordReplyMessageSnapshots.values.flatMap { $0 }
    var index = RecordReplySummary.index(messages: primaryMessages + cached, conversationID: primary, summaries: recordReplySummaries)
    for work in Array(recordFeedbackWork.values) + Array(noteDiscussions.values)
    where work.indicator == .ready && work.conversationID != primary {
      guard let messageID = work.messageID else { continue }
      let previous = index[work.recordID]
      guard previous?.latestMessageID != messageID else { continue }
      let isLatest = work.updatedAt >= (previous?.latestCreatedAt ?? "")
      index[work.recordID] = RecordReplySummary(recordID: work.recordID, count: (previous?.count ?? 0) + 1,
        latestMessageID: isLatest ? messageID : (previous?.latestMessageID ?? messageID),
        latestCreatedAt: isLatest ? work.updatedAt : previous?.latestCreatedAt)
    }
    if recordReplyIndex != index { recordReplyIndex = index; onReplyChange?() }
  }
  func recordFeedbackIndicator(_ recordID: String, local: QueuedCapture? = nil) -> ReplyIndicatorState? {
    if let local, local.requestsCaptureFeedback { return local.syncBlocked == true ? .attention : .queued }
    if let session = cardSessions.values.first(where: { $0.context.record.id == recordID }) {
      if session.problem != nil { return .attention }
      if session.unconfirmed { return .queued }
      if session.busy { return .working }
    }
    if let request = recordFeedbackQueue[recordID] {
      if request.issue != nil || processingPrivacy != nil && !aiProcessingAllowed { return .attention }
      return request.runID == nil ? .queued : .working
    }
    if let voice = pendingVoiceFeedback.first(where: { $0.recordID == recordID }) {
      return voice.needsReview == true ? .attention : (voice.jobID == nil ? .queued : .working)
    }
    return noteDiscussions[recordID]?.indicator ?? recordFeedbackWork[recordID]?.indicator
  }
  func recordFeedbackIssue(_ recordID: String) -> String? {
    if let request = recordFeedbackQueue[recordID] {
      if let issue = request.issue { return issue }
      if processingPrivacy != nil, !aiProcessingAllowed { return "Allow AI processing to resume this reply." }
    }
    if pendingVoiceFeedback.contains(where: { $0.recordID == recordID && $0.needsReview == true }) {
      return "The record changed before Tormie could reply."
    }
    if let work = recordFeedbackWork[recordID], work.indicator == .attention {
      return work.text.isEmpty ? "Tormie couldn’t finish this reply." : work.text
    }
    return nil
  }
  func feedbackCanRetry(_ record: ServiceRecord) -> Bool {
    let id = record.id
    guard aiProcessingAllowed else { return false }
    if let pending = recordFeedbackQueue[id] {
      return pending.issue != nil && pending.version == record.version
    }
    guard config?.capabilities.feedbackRunRetry == true, let work = recordFeedbackWork[id] else { return false }
    return work.status == "failed" && work.version == record.version
  }
  func retryRecordFeedback(_ context: RecordReplyContext) async -> String? {
    let record = context.record
    guard isCurrentRecordReplyContext(context), feedbackCanRetry(record), let client else { return nil }
    if var request = state?.recordFeedbackQueue?[record.id] {
      request.issue = nil
      state?.recordFeedbackQueue?[record.id] = request
      do { try await persist() } catch { return friendly(error) }
      guard isCurrentRecordReplyContext(context) else { return nil }
      await flush()
      return nil
    }
    guard let work = state?.recordFeedbackWork?[record.id] else { return nil }
    do {
      let previous = try await client.run(work.runID)
      guard isCurrentRecordReplyContext(context), previous.status == "failed",
        state?.recordFeedbackWork?[record.id]?.runID == work.runID, aiProcessingAllowed else { return nil }
      let predecessor = previous.error?.retryable == true ? work.runID : nil
      let includeTranscript = predecessor == nil
        ? try await client.feedbackIncludesAttachedTranscript(recordID: record.id, version: record.version, runID: work.runID)
        : false
      guard isCurrentRecordReplyContext(context), recordFeedbackQueue[record.id] == nil,
        recordFeedbackWork[record.id]?.runID == work.runID else { return nil }
      enqueueRecordFeedback(record, id: UUID(), includeTranscript: includeTranscript, retryRunID: predecessor)
      try await persist()
      guard isCurrentRecordReplyContext(context) else { return nil }
      await flush()
    } catch {
      return isCurrentRecordReplyContext(context) ? friendly(error) : nil
    }
    return nil
  }
  private func scheduleRecordFeedbackRead(_ ids: [String]) {
    guard config?.capabilities.recordActivity == true, !ids.isEmpty else { return }
    let stamp = generation
    Task { [weak self] in
      guard let self, generation == stamp else { return }
      await refreshRecordFeedbackWork(ids)
    }
  }
  private func refreshRecordFeedbackWork(_ ids: [String]) async {
    guard config?.capabilities.recordActivity == true, let client, let owner = state?.identity else { return }
    let stamp = generation
    let ids = Array(Set(ids).filter { UUID(uuidString: $0) != nil }.sorted())
    guard !ids.isEmpty else { return }
    var latestWork: [String: RecordFeedbackWork] = [:]
    var finishedRequests: [String: QueuedRecordFeedback] = [:]
    for start in stride(from: 0, to: ids.count, by: 50) {
      let batch = Array(ids[start..<min(start + 50, ids.count)])
      let work = try? await client.recordFeedbackWork(batch)
      guard generation == stamp, state?.identity == owner, !Task.isCancelled else { return }
      guard let work else { break }
      if config?.capabilities.focusedCardDiscussions == true {
        var updated = noteDiscussions.filter { !batch.contains($0.key) }
        for item in work where item.kind == "conversation" && batch.contains(item.recordID)
          && item.conversationID != nil && item.conversationID != state?.primaryConversationID
          && !recordTrashTombstones.contains(item.recordID) {
          let previous = updated[item.recordID]
          if (item.version, item.updatedAt) > (previous?.version ?? 0, previous?.updatedAt ?? "") {
            updated[item.recordID] = item
          }
        }
        if updated != noteDiscussions {
          noteDiscussions = updated
          publishRecordReplyIndex(primary: state?.primaryConversationID)
        }
      }
      let replies = Dictionary(grouping: work.filter {
        $0.kind == "feedback" && $0.agentID == "tormie" && $0.indicator != nil
      }, by: \.recordID)
      for id in batch {
        guard let candidates = replies[id] else { continue }
        latestWork[id] = candidates.max { ($0.version, $0.updatedAt) < ($1.version, $1.updatedAt) }
        guard let pending = state?.recordFeedbackQueue?[id], let runID = pending.runID else { continue }
        let status: String?
        if let entry = candidates.first(where: { $0.runID == runID }) {
          status = entry.status
        } else {
          // Another device can finish a newer attempt before this device
          // reconnects. The projection keeps only the latest terminal attempt.
          status = try? await client.run(runID).status
        }
        guard generation == stamp, state?.identity == owner, !Task.isCancelled else { return }
        if let status, ["complete", "failed", "cancelled"].contains(status) {
          finishedRequests[id] = pending
        }
      }
    }
    guard var workspace = state else { return }
    var changed = false
    // Read the current snapshot after all awaits, so a newer reply or retry
    // published by another request cannot be overwritten by this batch.
    for (id, latest) in latestWork where !recordTrashTombstones.contains(id) {
      let previous = workspace.recordFeedbackWork?[id]
      guard latest != previous, latest.updatedAt >= (previous?.updatedAt ?? "") else { continue }
      if workspace.recordFeedbackWork == nil { workspace.recordFeedbackWork = [:] }
      workspace.recordFeedbackWork?[id] = latest
      changed = true
    }
    for (id, pending) in finishedRequests where workspace.recordFeedbackQueue?[id] == pending {
      workspace.recordFeedbackQueue?[id] = nil
      changed = true
    }
    if changed {
      state = workspace
      try? await persist()
    }
  }
  func isCurrentRecordReplyContext(_ context: RecordReplyContext) -> Bool {
    guard activation == nil, generation == context.sessionID, state?.identity == context.owner,
      let session, let url = URL(string: serverAddress) else { return false }
    return (try? WorkspaceIdentity(baseURL: url, userID: session.user.id)) == context.owner
  }
  func receiveRecordReplySummaries(_ values: [RecordReplySummary]?, recordIDs: [String]) {
    guard let values, let workspace = state else { return }
    let ids = Set(recordIDs)
    var summaries = workspace.recordReplySummaries ?? [:]
    let incoming = Dictionary(values.filter { ids.contains($0.recordID) && $0.count > 0 }.map { ($0.recordID, $0) }, uniquingKeysWith: { _, last in last })
    for id in ids where !recordTrashTombstones.contains(id) {
      let summary = incoming[id] ?? RecordReplySummary(recordID: id, count: 0, latestMessageID: "")
      // Saved messages in a live conversation are append-only. Reject a page
      // captured before a newer completed-reply snapshot, including tag pages.
      if let current = summaries[id] {
        if current.count > summary.count { continue }
        if current.count == summary.count, let date = current.latestCreatedAt,
          summary.latestCreatedAt == nil || date > summary.latestCreatedAt! { continue }
      }
      if summaries[id] != summary { summaries[id] = summary }
    }
    if workspace.recordReplySummaries != summaries { state?.recordReplySummaries = summaries }
  }
  func cachedRecordReplies(_ context: RecordReplyContext) -> [ServiceMessage] {
    guard isCurrentRecordReplyContext(context), let conversation = state?.primaryConversationID else { return [] }
    var unique: [String: ServiceMessage] = [:]
    for message in (recordReplyMessageSnapshots[context.record.id] ?? []) + primaryMessages
    where message.role == "assistant" && (message.status == nil || message.status == "complete")
      && (message.conversationID == conversation || message.id == state?.recordFeedbackWork?[context.record.id]?.messageID)
      && (message.sources ?? []).contains(where: { $0.recordID == context.record.id }) {
      unique[message.id] = message
    }
    return unique.values.sorted { $0.createdAt > $1.createdAt || ($0.createdAt == $1.createdAt && $0.id > $1.id) }
  }
  func loadRecordReplies(_ context: RecordReplyContext, cursor: String? = nil) async throws -> MessagePage {
    guard isCurrentRecordReplyContext(context), let client, let conversation = state?.primaryConversationID else { throw CancellationError() }
    var feedback: [ServiceMessage] = []
    if cursor == nil, config?.capabilities.recordActivity == true {
      let id = context.record.id
      await refreshRecordFeedbackWork([id])
      guard isCurrentRecordReplyContext(context), !Task.isCancelled else { throw CancellationError() }
      if let work = state?.recordFeedbackWork?[id], work.indicator == .ready, work.conversationID != conversation,
        let messageID = work.messageID, !cachedRecordReplies(context).contains(where: { $0.id == messageID }) {
        let message = try await client.inspectedMessage(messageID)
        guard isCurrentRecordReplyContext(context), !Task.isCancelled else { throw CancellationError() }
        guard message.id == messageID, message.role == "assistant", message.status == "complete",
          message.conversationID == work.conversationID,
          (message.sources ?? []).contains(where: { $0.recordID == id && $0.version == work.version }) else { throw WorkspaceError.invalidResponse }
        feedback = [message]
      }
    }
    if state?.recordReplySummaries == nil {
      let messages = RecordReplyTimeline.merging(cachedRecordReplies(context), with: feedback)
      if !feedback.isEmpty {
        if state?.recordReplyMessages == nil { state?.recordReplyMessages = [:] }
        state?.recordReplyMessages?[context.record.id] = messages
        try? await persist()
        guard isCurrentRecordReplyContext(context), !Task.isCancelled else { throw CancellationError() }
      }
      return MessagePage(messages: messages, nextCursor: nil, conversationID: conversation)
    }
    let page = try await client.recordReplies(context.record.id, cursor: cursor)
    guard isCurrentRecordReplyContext(context), !Task.isCancelled else { throw CancellationError() }
    guard page.conversationID == conversation, page.messages.allSatisfy({ message in
      message.conversationID == conversation && message.role == "assistant" && message.status == "complete"
        && (message.sources ?? []).contains { $0.recordID == context.record.id }
    }) else { throw WorkspaceError.invalidResponse }
    if state?.recordReplyMessages == nil { state?.recordReplyMessages = [:] }
    let messages = RecordReplyTimeline.merging(page.messages, with: feedback)
    state?.recordReplyMessages?[context.record.id] = Array(RecordReplyTimeline.merging(cachedRecordReplies(context), with: messages).prefix(200))
    try? await persist()
    guard isCurrentRecordReplyContext(context), !Task.isCancelled else { throw CancellationError() }
    return MessagePage(messages: messages, nextCursor: page.nextCursor, conversationID: conversation)
  }
  func markRecordReplyRead(messageID: String, context: RecordReplyContext) async {
    guard isCurrentRecordReplyContext(context), recordReplyIndex[context.record.id]?.latestMessageID == messageID,
      state?.recordReplyReadIDs?[context.record.id] != messageID else { return }
    if state?.recordReplyReadIDs == nil { state?.recordReplyReadIDs = [:] }
    state?.recordReplyReadIDs?[context.record.id] = messageID
    do { try await persist() } catch { /* The saved reply remains readable; a later checkpoint can retain the dot state. */ }
  }
  @discardableResult func continueRecordReply(_ message: ServiceMessage, context: RecordReplyContext, correction: String? = nil) async -> Bool {
    guard isCurrentRecordReplyContext(context), message.canPrepareReply, message.role == "assistant",
      let primary = state?.primaryConversationID, message.conversationID == primary,
      (message.sources ?? []).contains(where: { $0.recordID == context.record.id }) else { return false }
    guard await selectConversationAgent("tormie"), isCurrentRecordReplyContext(context) else { return false }
    if let correction {
      messageDraft += (messageDraft.isEmpty ? "" : "\n\n") + correction
      scheduleChatDraftSave(immediate: true)
    }
    applyMessages([message])
    conversationTargetMessageID = message.id
    onboarding.choosePage(1)
    conversationEntryRevision += 1
    return true
  }
  func canQuoteRecordFeedback(_ message: ServiceMessage, context: RecordReplyContext) -> Bool {
    guard config?.capabilities.feedbackQuotation == true, isCurrentRecordReplyContext(context),
      let work = state?.recordFeedbackWork?[context.record.id], work.kind == "feedback",
      work.status == "complete", work.messageID == message.id, work.conversationID == message.conversationID,
      message.conversationID != state?.primaryConversationID else { return false }
    return (message.sources ?? []).contains { $0.recordID == context.record.id && $0.version == work.version }
  }
  func quoteRecordFeedback(_ message: ServiceMessage, context: RecordReplyContext) async -> Bool {
    guard canQuoteRecordFeedback(message, context: context),
      let source = message.sources?.first(where: { $0.recordID == context.record.id }),
      UUID(uuidString: message.id) != nil else { return false }
    if !usesSharedConversation, !(await selectConversationAgent("tormie")) { return false }
    guard isCurrentRecordReplyContext(context), selectedConversationID == state?.primaryConversationID else { return false }
    if let quote = ChatReplyText.split(messageDraft), quote.messageID != message.id.lowercased() { return false }
    if !references.contains(where: { $0.citationKey == source.citationKey }) {
      guard references.count < 20 else { return false }
      if reference == nil { reference = source }
      else { additionalReferences.append(source) }
    }
    messageDraft = ChatReplyText.quoting(id: message.id, text: message.text, draft: messageDraft, author: messageAuthor(message))
    feedbackReplyID = message.id.lowercased()
    referenceSelectionRevision &+= 1
    scheduleChatDraftSave(immediate: true)
    onboarding.choosePage(1)
    conversationEntryRevision += 1
    return true
  }
  private func refreshRecordReplySummaries() async {
    guard state?.recordReplySummaries != nil, let client, !recordReplyRefreshIDs.isEmpty,
      recordReplyRefreshSession == generation else { return }
    let stamp = generation
    let ids = Array(recordReplyRefreshIDs.prefix(100))
    do {
      let summaries = try await client.recordReplySummaries(ids)
      guard stamp == generation, !Task.isCancelled else { return }
      receiveRecordReplySummaries(summaries, recordIDs: ids)
      recordReplyRefreshIDs.subtract(ids)
    } catch { /* Keep the IDs for the next foreground sync; retain cached replies. */ }
  }
  var syncingNoteCount: Int {
    pending.filter { !$0.isHeldVoiceDraft && !committingCaptures.contains($0.id) }.count
  }
  var savedPendingCount: Int {
    syncingNoteCount + pendingMessages.filter { !committingMessages.contains($0.id) }.count
  }
  func recoveryContents(_ id: UUID, epoch: UUID) -> IsolatedCapture.Contents? {
    guard let owner = identity, WorkspaceSessionAccess(store: self, epoch: epoch).isCurrent else { return nil }
    return isolatedCaptures.first { $0.id == id }?.contents(for: owner)
  }
  func recoveryFile(_ media: ChatMediaDraft, in id: UUID, epoch: UUID) async -> URL? {
    guard recoveryContents(id, epoch: epoch)?.media.contains(media) == true,
      let file = try? await chatFiles.verifiedRecoveryFile(media, owner: media.owner),
      !Task.isCancelled, recoveryContents(id, epoch: epoch)?.media.contains(media) == true else { return nil }
    return file
  }
  var hasSyncNoteIssue: Bool {
    if !isolatedCaptures.isEmpty { return true }
    let local = searchPendingCaptures
    return local.contains { !$0.isHeldVoiceDraft && ($0.syncBlocked == true || $0.conflictedTextRevision != nil) }
      || syncVoiceItems(excluding: Set(local.map(\.recordID))).contains { $0.group == .attention }
  }
  var hasSyncNoteActivity: Bool {
    !isolatedCaptures.isEmpty || !recentVoiceWork.isEmpty || !previousLocalEdits.isEmpty ||
      ((!pendingVoiceTranscriptions.isEmpty || !savedVoiceTextStates.isEmpty) && !syncVoiceItems(excluding: []).isEmpty)
  }
  // Held recordings are intentionally absent from the delivery count and
  // error badges. They still matter when moving to another phone.
  private func isHeldHere(_ capture: QueuedCapture) -> Bool {
    guard let identity, let media = capture.localMedia else { return false }
    return capture.isHeldVoiceDraft && media.kind == "audio" && media.owner == identity
  }
  var hasHeldRecordings: Bool { searchPendingCaptures.contains { isHeldHere($0) } }
  var heldRecordingItems: [SyncNoteItem] {
    searchPendingCaptures.filter { isHeldHere($0) }.map { SyncNoteItem(capture: $0, delivery: "") }
  }
  var syncNoteItems: [SyncNoteItem] {
    guard identity != nil else { return [] }
    var seen = Set<String>()
    let items = searchPendingCaptures.compactMap { item -> SyncNoteItem? in
      guard seen.insert(item.recordID).inserted, !item.isHeldVoiceDraft else { return nil }
      return SyncNoteItem(capture: item, delivery: deliveryStatus(item.id))
    }
    return items + syncVoiceItems(excluding: seen)
  }
  private func syncVoiceItems(excluding otherNotes: Set<String>) -> [SyncNoteItem] {
    guard let owner = identity else { return [] }
    var seen = otherNotes
    var items = [SyncNoteItem]()
    var candidates = recentVoiceWork
    let requests = Set(pendingVoiceTranscriptions.map(\.recordID)).union(savedVoiceTextStates.keys.compactMap { key in
      key.origin == owner.origin && key.userID == owner.userID ? key.recordID : nil
    })
    if !requests.isEmpty { candidates += records.filter { requests.contains($0.id) } }
    for record in candidates where !recordTrashTombstones.contains(record.id) && seen.insert(record.id).inserted {
      let phase = voiceTextState(for: record, current: record, owner: owner)
      if phase != .idle, let item = SyncNoteItem(saved: record, state: phase) { items.append(item) }
    }
    return items
  }
  func privateSyncReport(epoch: UUID, now: Date = Date()) -> PrivateSyncReport? {
    guard epoch == connectionOwnerEpoch, let owner = identity, hasCurrentConversationOwner(owner) else { return nil }
    typealias Category = PrivateSyncReport.Category
    var counts: [Category: Int] = [:]
    func add(_ key: Category, _ count: Int = 1) {
      if count > 0 { counts[key, default: 0] += count }
    }
    switch availableNetworkPath {
    case .some(true): add(.pathAvailable)
    case .some(false): add(.pathOffline)
    case nil: add(.pathUnknown)
    }
    if workspaceRefreshIssue != nil { add(.refreshIssue) }
    if syncFeedIssue != nil { add(.feedIssue) }
    if syncDeliveryIssue != nil { add(.deliveryIssue) }
    add(.damaged, isolatedCaptures.count)
    add(.messages, pendingMessages.count)
    var seen = Set<String>()
    for item in pending where !item.isHeldVoiceDraft {
      seen.insert(item.recordID)
      if committingCaptures.contains(item.id) { add(.localWrite); continue }
      if item.conflictedTextRevision != nil { add(.conflict); continue }
      if item.waitingForLocalRecording { add(.missingFile); continue }
      if item.syncBlocked == true { add(.blocked); continue }
      if let stage = captureDeliveryStages[item.id] {
        switch stage {
        case .uploading: add(.uploading)
        case .transcribing: add(.speechProcessing)
        case .sending: add(.sending)
        }
        continue
      }
      if let retry = item.retryDeadline, retry > now { add(.limited); continue }
      switch lastCaptureFailure[item.id] {
      case .connection: add(.connection)
      case .dataRestricted: add(.restricted)
      case .unverifiedConnection: add(.unverified)
      case .service: add(.service)
      case .rateLimited: add(.limited)
      case .earlierCapture: add(.earlier)
      case .unconfirmed: add(.retry)
      case nil: add(.waiting)
      }
    }
    for note in syncVoiceItems(excluding: seen) {
      switch note.status {
      case .requested: add(.speechWaiting)
      case .processing: add(.speechProcessing)
      case .failed: add(.speechFailed)
      case .noSpeech: add(.noSpeech)
      case .review: add(.speechReview)
      case .compare, .unavailable, .blocked, .sending, .held: break
      }
    }
    for deletion in deferredDeletions {
      switch deletion.phase {
      case .waiting: add(.trashWaiting)
      case .submitted: add(.trashChecking)
      case .review: add(.trashReview)
      }
    }
    return PrivateSyncReport(generated: now, lastSync: lastSuccessfulSync, counts: counts)
  }

  var hasLocalWork: Bool {
    !isolatedCaptures.isEmpty || !pending.isEmpty || !pendingMessages.isEmpty || !captureDrafts.isEmpty ||
      !unsentMessageDrafts.isEmpty || !pendingVoiceTranscriptions.isEmpty || !pendingVoiceFeedback.isEmpty ||
      !recordDraft.isEmpty || recordAttachmentID != nil || !messageDraft.isEmpty || !chatMedia.isEmpty
  }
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
  private func resetConversationSelection() {
    directoryRequestID = UUID(); selectionRequestID = UUID()
    conversationAgents = [.init(id: "tormie", name: "Tormie")]
    selectedConversationAgentID = "tormie"
    conversationPresentationKey = UUID().uuidString
    loadingConversationAgents = false; changingConversationAgent = false; conversationAgentError = nil
    conversationDirectoryRefreshedAt = nil; conversationDirectoryFailed = false; conversationPresenceNow = Date()
    conversationComposerBusy = false
    runAgentNames = [:]; runAgentIDs = [:]; runConversationIDs = [:]; replyRunActions = []; agentDraftMedia = [:]; conversationHistoryErrors = [:]
    invalidateChatVoice()
  }
  private func hasCurrentConversationOwner(_ owner: WorkspaceIdentity) -> Bool {
    guard state?.identity == owner, let session, let url = URL(string: serverAddress) else { return false }
    return (try? WorkspaceIdentity(baseURL: url, userID: session.user.id)) == owner
  }
  func refreshConversationAgents() async {
    guard let client, let owner = state?.identity, hasCurrentConversationOwner(owner), !loadingConversationAgents else { return }
    let stamp = generation, request = UUID()
    directoryRequestID = request
    loadingConversationAgents = true; conversationAgentError = nil
    defer { if directoryRequestID == request { loadingConversationAgents = false } }
    do {
      let agents = try await client.agentsForConversation()
      guard generation == stamp, hasCurrentConversationOwner(owner), directoryRequestID == request, !Task.isCancelled else { return }
      var seen = Set<String>()
      let incoming = agents.filter { ($0.id == "tormie" || UUID(uuidString: $0.id) != nil) && seen.insert($0.id).inserted }
      let byID = Dictionary(uniqueKeysWithValues: incoming.map { ($0.id, $0) })
      let existing = Set(conversationAgents.map(\.id))
      conversationAgents = conversationAgents.compactMap { byID[$0.id] } + incoming.filter { !existing.contains($0.id) }
      if !seen.contains("tormie") { conversationAgents.insert(.init(id: "tormie", name: "Tormie"), at: 0) }
      conversationDirectoryRefreshedAt = Date(); conversationPresenceNow = Date(); conversationDirectoryFailed = false
      // Retain a selected removed contact for reading, while revoking send.
      if !seen.contains(selectedConversationAgentID), let saved = state?.agentChats?[selectedConversationAgentID]?.agentIdentity {
        var unavailable = saved; unavailable.status = "unavailable"; unavailable.lastSeenAt = nil
        conversationAgents.append(unavailable)
      }
    } catch {
      if generation == stamp, directoryRequestID == request, !Task.isCancelled {
        conversationAgentError = friendly(error); conversationDirectoryFailed = true; conversationPresenceNow = Date()
      }
    }
  }
  /// Adopt only the primary conversation. A legacy Agent composer is first
  /// checkpointed under its own identity; its words never become shared input.
  private func admitSharedConversation(_ conversation: AgentConversation, owner: WorkspaceIdentity, stamp: UUID) async throws -> Bool {
    guard generation == stamp, hasCurrentConversationOwner(owner), !Task.isCancelled else { return false }
    guard state?.primaryConversationID == nil || state?.primaryConversationID == conversation.id else { throw WorkspaceError.invalidResponse }
    if state?.sharedConversationID == conversation.id { return true }
    let previous = selectedConversationAgentID, presentation = conversationPresentationKey
    var saved: ChatDraftSnapshot?
    if previous != "tormie" {
      saved = try await chatFiles.load(owner: owner, agentID: "conversation:" + conversation.id)
      if saved == nil { saved = try await chatFiles.load(owner: owner, agentID: "tormie") }
      guard generation == stamp, hasCurrentConversationOwner(owner), selectedConversationAgentID == previous,
        conversationPresentationKey == presentation, !Task.isCancelled else { return false }
      if state?.sharedConversationID == conversation.id { return true }
      while true {
        let snapshot = ChatDraftSnapshot(owner: owner, text: messageDraft, reference: reference,
          referenceRecord: referenceRecordSnapshot, media: chatMedia, analyzeImages: analyzeChatImages, agentID: previous,
          additionalReferences: additionalReferences, feedbackReplyID: selectedFeedbackReplyID, noteEditTarget: noteEditTarget)
        if snapshot.isEmpty && (restoredChatDraftOwner != owner || restoredChatDraftAgentID != previous) { break }
        chatDraftRevision += 1
        try await chatFiles.save(snapshot, revision: chatDraftRevision)
        guard generation == stamp, hasCurrentConversationOwner(owner), selectedConversationAgentID == previous,
          conversationPresentationKey == presentation, !Task.isCancelled else { return false }
        if state?.sharedConversationID == conversation.id { return true }
        let latest = ChatDraftSnapshot(owner: owner, text: messageDraft, reference: reference,
          referenceRecord: referenceRecordSnapshot, media: chatMedia, analyzeImages: analyzeChatImages, agentID: previous,
          additionalReferences: additionalReferences, feedbackReplyID: selectedFeedbackReplyID, noteEditTarget: noteEditTarget)
        let encoder = JSONEncoder(); encoder.outputFormatting = [.sortedKeys]
        if try encoder.encode(snapshot) == encoder.encode(latest) { break }
      }
    }
    state?.primaryConversationID = conversation.id; state?.sharedConversationID = conversation.id
    if previous != "tormie" {
      applyChatDraft(saved);referenceSelectionRevision &+= 1;replySelectionRevision &+= 1
      conversationPresentationKey = UUID().uuidString;invalidateChatVoice()
    }
    restoredChatDraftOwner = owner; restoredChatDraftAgentID = chatDraftStorageID
    scheduleChatDraftSave(immediate: true)
    return true
  }
  @discardableResult func selectConversationAgent(_ id: String) async -> Bool {
    if id == selectedConversationAgentID && (config?.capabilities.sharedAgentConversation != true || usesSharedConversation) { return true }
    guard !usesSharedConversation || config?.capabilities.sharedAgentConversation == true else {
      conversationAgentError = "This service hasn’t confirmed shared conversations. Your current conversation and draft stay here."
      return false
    }
    guard canSwitchConversationAgent, let client, let owner = state?.identity,
      hasCurrentConversationOwner(owner), conversationAgents.contains(where: { $0.id == id }) else { return false }
    let stamp = generation, request = UUID()
    selectionRequestID = request
    changingConversationAgent = true; conversationAgentError = nil
    defer { if selectionRequestID == request { changingConversationAgent = false } }
    do {
      if config?.capabilities.sharedAgentConversation == true {
        if !usesSharedConversation {
          let conversation = try await client.sharedConversation()
          guard generation == stamp, hasCurrentConversationOwner(owner), selectionRequestID == request, !Task.isCancelled else { return false }
          guard try await admitSharedConversation(conversation, owner: owner, stamp: stamp) else { return false }
        }
        guard generation == stamp, hasCurrentConversationOwner(owner), selectionRequestID == request, !Task.isCancelled else { return false }
        selectedConversationAgentID = id; state?.selectedConversationAgentID = id
        scheduleChatDraftSave(immediate: true)
        try await persist()
        return generation == stamp && hasCurrentConversationOwner(owner) && selectedConversationAgentID == id
      }
      // Resolve ownership and fetch history before disturbing the usable composer.
      let conversation = try await client.agentConversation(agentID: id)
      guard generation == stamp, hasCurrentConversationOwner(owner), selectionRequestID == request, !Task.isCancelled else { return false }
      let page = try await client.messages(conversationID: id == "tormie" ? nil : conversation.id)
      guard generation == stamp, hasCurrentConversationOwner(owner), selectionRequestID == request, !Task.isCancelled else { return false }
      guard page.conversationID == nil || page.conversationID == conversation.id,
        page.messages.allSatisfy({ ($0.conversationID == nil || $0.conversationID == conversation.id) && ($0.agentID == nil || $0.agentID == id) })
      else { throw WorkspaceError.invalidResponse }
      let saved = try await chatFiles.load(owner: owner, agentID: id)
      guard generation == stamp, hasCurrentConversationOwner(owner), selectionRequestID == request, !Task.isCancelled else { return false }
      // Checkpoint again if an edit lands while the filesystem actor is saving.
      // A slow save must not replace a newer draft with the captured snapshot.
      while true {
        let snapshot = ChatDraftSnapshot(owner: owner, text: messageDraft, reference: reference,
          referenceRecord: referenceRecordSnapshot, media: chatMedia, analyzeImages: analyzeChatImages, agentID: selectedConversationAgentID,
          additionalReferences: additionalReferences, feedbackReplyID: selectedFeedbackReplyID, noteEditTarget: noteEditTarget)
        if snapshot.isEmpty && (restoredChatDraftOwner != owner || restoredChatDraftAgentID != selectedConversationAgentID) { break }
        chatDraftRevision += 1
        try await chatFiles.save(snapshot, revision: chatDraftRevision)
        guard generation == stamp, hasCurrentConversationOwner(owner), selectionRequestID == request, !Task.isCancelled else { return false }
        let latest = ChatDraftSnapshot(owner: owner, text: messageDraft, reference: reference,
          referenceRecord: referenceRecordSnapshot, media: chatMedia, analyzeImages: analyzeChatImages, agentID: selectedConversationAgentID,
          additionalReferences: additionalReferences, feedbackReplyID: selectedFeedbackReplyID, noteEditTarget: noteEditTarget)
        let encoder = JSONEncoder(); encoder.outputFormatting = [.sortedKeys]
        if try encoder.encode(snapshot) == encoder.encode(latest) { break }
      }
      agentDraftMedia[selectedConversationAgentID] = chatMedia
      applyConversationPage(page, agentID: id, conversationID: conversation.id)
      conversationHistoryErrors[id] = nil
      selectedConversationAgentID = id
      state?.selectedConversationAgentID = id
      applyChatDraft(saved)
      restoredChatDraftOwner = owner; restoredChatDraftAgentID = id
      if replyErrors.values.contains(where: { $0 == error }) { error = nil }
      composerError = nil; selectingMessages = false; conversationTargetMessageID = nil
      referenceSelectionRevision &+= 1; replySelectionRevision &+= 1
      invalidateChatVoice()
      nextMessageCursor = page.nextCursor
      conversationPresentationKey = UUID().uuidString
      receiveToolRuns(page.runs, agentID: id, conversationID: conversation.id)
      do { try await persist() } catch { if generation == stamp { conversationAgentError = "This conversation is open, but its selection couldn’t be kept on this device." } }
      return generation == stamp && state?.identity == owner && selectedConversationAgentID == id
    } catch {
      if generation == stamp, selectionRequestID == request, !Task.isCancelled { conversationAgentError = friendly(error) }
      return false
    }
  }
  private func conversationMessages(agentID: String) -> [ServiceMessage] {
    usesSharedConversation || agentID == "tormie" ? (state?.messages ?? []) : (state?.agentChats?[agentID]?.messages ?? [])
  }
  private func applyConversationPage(_ page: MessagePage, agentID: String, conversationID: String?, updateCursor: Bool = true) {
    if conversationID == state?.sharedConversationID, state?.sharedConversationID != nil { applyPrimaryMessages(page); return }
    if agentID == "tormie" { applyPrimaryMessages(page); return }
    guard let conversationID, page.conversationID == nil || page.conversationID == conversationID else { return }
    if state?.agentChats == nil { state?.agentChats = [:] }
    if state?.agentChats?[agentID]?.conversationID != conversationID {
      state?.agentChats?[agentID] = CachedAgentConversation(conversationID: conversationID)
    }
    if let agent = conversationAgents.first(where: { $0.id == agentID }) {
      state?.agentChats?[agentID]?.agentName = agent.name
      state?.agentChats?[agentID]?.agentIdentity = agent
    }
    let values = page.messages.filter { ($0.conversationID == nil || $0.conversationID == conversationID) && ($0.agentID == nil || $0.agentID == agentID) }
    let merged = mergedMessages(existing: conversationMessages(agentID: agentID), incoming: values)
    state?.agentChats?[agentID]?.messages = merged
    if updateCursor { state?.agentChats?[agentID]?.nextCursor = page.nextCursor }
  }
  // Discovery, foreground refresh and queued work share the same origin.
  // A server deadline applies to the endpoint, not just one pending job.
  private func readServiceConfiguration(_ service: ServiceClient) async throws -> ServiceConfig {
    let stamp = generation, address = serverAddress
    if let gate = voiceCapabilityProbe, gate.path == nil, gate.until > Date(), session != nil {
      throw ServiceRequestError(status: 503, message: "Configuration is temporarily unavailable.", retryAfter: gate.until)
    }
    do {
      return try await service.config()
    } catch {
      if stamp == generation, serverAddress == address, session != nil,
        let deadline = (error as? ServiceRequestError)?.retryAfter, deadline > Date() {
        if let old = voiceCapabilityProbe, old.path == nil, old.until > deadline { throw error }
        voiceCapabilityProbe = VoiceGate(deadline)
        scheduleCaptureDelivery()
      }
      throw error
    }
  }
  func discoverConfiguration() async {
    guard config == nil, !discoveringConfiguration else { return }
    let address = serverAddress
    guard let url = URL(string: address), let service = try? ServiceClient(baseURL: url) else {
      error = WorkspaceError.invalidServer.localizedDescription
      return
    }
    discoveringConfiguration = true
    defer { discoveringConfiguration = false }
    do {
      let loaded = try await readServiceConfiguration(service)
      // Never let a late anonymous response erase an authenticated result.
      guard serverAddress == address, config == nil else { return }
      config = loaded
    } catch {
      if serverAddress == address, session == nil { self.error = friendly(error) }
    }
  }
  func checkPersonalReplies() async throws -> Bool {
    guard config?.capabilities.phoneCodeV1 == true, let client, let owner = identity else {
      throw WorkspaceError.invalidServer
    }
    let stamp = generation
    let next = try await readServiceConfiguration(client)
    guard stamp == generation, owner == identity, next.capabilities.phoneCodeV1 == true else { throw CancellationError() }
    let privacy = try await readProcessingPermission(client)
    try Task.checkCancellation()
    guard stamp == generation, owner == identity, privacy.userId == session?.user.id else { throw CancellationError() }
    config = next
    return next.capabilities.ai
  }
  func configure() async {
    guard !configuring, !pairingPhone else { return }
    configuring = true
    defer { configuring = false; restoringSession = false }
    guard let url = URL(string: serverAddress), (try? ServiceClient(baseURL: url)) != nil
    else {
      error = WorkspaceError.invalidServer.localizedDescription
      return
    }
    error = nil
    busy = true
    defer { busy = false }
    var stamp = generation
    do { try await cleanup.resume() }
    catch { self.error = "Some data from a deleted account still needs to be removed from this device." }
    guard generation == stamp else { return }
    let vault = sessionVault(url.absoluteString)
    var saved: ServiceSession?
    var requiresSignIn = UserDefaults.standard.bool(forKey: offlineAccessKey(url))
    renewalKey = requiresSignIn && UserDefaults.standard.bool(forKey: offlineAccessKey(url) + ".expired")
      ? offlineAccessKey(url) : nil
    do {
      // Explicit sign-out gates online restoration too, even if Keychain deletion failed.
      if !requiresSignIn { saved = try vault.read() }
      if let candidate = saved, await cleanup.isRetired(try WorkspaceIdentity(baseURL: url, userID: candidate.user.id)) {
        // Crash after acknowledgement but before logout. Never reopen the
        // obsolete offline credential or clear a different account's vault.
        guard generation == stamp else { return }
        requireLogin(url, expired: false)
        requiresSignIn = true
        saved = nil
        try? vault.clear()
      }
      guard generation == stamp else { return }
      if saved != nil && !fixedService { endpointDefaults.set(serverAddress, forKey: ProductionEndpoint.serverKey) }
      if requiresSignIn {
        if session != nil { await logout(revoke: false) }
        stamp = generation
      } else if var next = saved {
        if !next.canRestoreOffline {
          // Legacy/unverified identities still need an online proof before any
          // cached original can appear. Verified owners can enter immediately.
          let proof = try await ServiceClient(baseURL: url, token: next.accessToken, expectedUserID: next.user.id).session()
          guard generation == stamp else { return }
          guard next.matches(proof.user) else { throw WorkspaceError.notAuthenticated }
          next.verifiedEmail = ServiceSession.normalizedEmail(next.user.email)
          next.expiresAt = proof.effectiveExpiresAt ?? next.expiresAt
          try vault.save(next)
        }
        UserDefaults.standard.removeObject(forKey: offlineAccessKey(url))
        try await activate(next)
        stamp = generation
        restoringSession = false
        await refresh()
        return
      }
      restoringSession = false
      // A new or explicitly signed-out phone can choose private hosting offline.
      if fixedService { await discoverConfiguration() }
    } catch {
      guard generation == stamp else { return }
      if case WorkspaceError.notAuthenticated = error {
        requireLogin(url, expired: true)
        try? vault.clear()
        if session != nil { await endSession(revoke: false, expired: true) }
      } else {
        self.error = friendly(error)
      }
      // A rejected session must not strand a fixed-service sign-in screen
      // without provider configuration. Load the public config after clearing
      // the stale credential so the sign-in options become available again.
      if case WorkspaceError.notAuthenticated = error, session == nil, config == nil, fixedService {
        await discoverConfiguration()
      }
    }
  }
  func prepareHostedLogin() async {
    guard session == nil, !pairingPhone else { return }
    if !fixedService && serverAddress != ProductionEndpoint.production {
      serverAddress = ProductionEndpoint.production
      config = nil
    }
    error = nil
    await discoverConfiguration()
  }
  private(set) var pairingPhone = false
  func connectPhone(_ invitation: PhoneInvitation) async throws {
    guard session == nil, !busy, !pairingPhone, !configuring, !discoveringConfiguration else { throw CancellationError() }
    pairingPhone = true
    defer { pairingPhone = false }
    let stamp = generation
    let proof = SHA256.hash(data: Data((UUID().uuidString + UUID().uuidString).utf8)).map { String(format: "%02x", $0) }.joined()
    let origin = invitation.origin.absoluteString
    let previous = serverAddress, previousConfig = config
    let pinKey = PhoneInvitation.trustKey(invitation.origin)
    let oldPin = PhoneInvitation.savedPin(invitation.origin)
    var installedToken: String?
    do {
      let (loaded, result) = try await invitation.connect(proof: proof)
      try Task.checkCancellation()
      guard generation == stamp, serverAddress == previous, session == nil, let user = result.user,
        let token = result.accessToken else { throw CancellationError() }
      let next = ServiceSession(user: user, accessToken: token, expiresAt: result.effectiveExpiresAt,
        verifiedEmail: ServiceSession.normalizedEmail(user.email))
      try sessionVault(origin).save(next)
      installedToken = token
      UserDefaults.standard.set(invitation.pin, forKey: pinKey)
      serverAddress = origin
      config = loaded
      error = nil
      notice = nil
      try await activate(next)
      guard session?.accessToken == token else { throw CancellationError() }
      endpointDefaults.set(origin, forKey: ProductionEndpoint.serverKey)
      UserDefaults.standard.removeObject(forKey: offlineAccessKey(invitation.origin))
      await refresh()
    } catch {
      if let installedToken, serverAddress == origin && (session == nil || session?.accessToken == installedToken) {
        if session != nil { await logout(revoke: false) }
        try? sessionVault(origin).clear()
        UserDefaults.standard.set(oldPin, forKey: pinKey)
        serverAddress = previous
        config = previousConfig
      }
      Task.detached { await invitation.cancel(proof: proof) }
      throw error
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
    let stamp = generation, address = serverAddress
    do {
      let result = try await client.signIn(email: email, password: password, register: register)
      guard generation == stamp, serverAddress == address else { return }
      if result.confirmationRequired == true {
        notice = "Check your email to confirm your account, then sign in."
        return
      }
      try await accept(result)
      await refresh()
    } catch { if generation == stamp { self.error = friendly(error) } }
  }
  func accept(_ response: AuthResponse) async throws {
    guard let user = response.user, let token = response.accessToken, !token.isEmpty,
      let url = URL(string: serverAddress)
    else { throw WorkspaceError.invalidResponse }
    let next = ServiceSession(user: user, accessToken: token, expiresAt: response.effectiveExpiresAt,
      verifiedEmail: ServiceSession.normalizedEmail(user.email))
    try sessionVault(url.absoluteString).save(next)
    try await activate(next)
    if session?.accessToken == token {
      if !fixedService { endpointDefaults.set(serverAddress, forKey: ProductionEndpoint.serverKey) }
      UserDefaults.standard.removeObject(forKey: offlineAccessKey(url))
    }
  }
  func activate(_ next: ServiceSession) async throws {
    let writingCheckpoint = checkpointWritingDraft()
    scheduleChatDraftSave(immediate: true)
    let chatCheckpoint = chatDraftTask
    guard let url = URL(string: serverAddress) else { throw WorkspaceError.invalidServer }
    let identity = try WorkspaceIdentity(baseURL: url, userID: next.user.id)
    let stamp = retireWorkspace(openingAnotherSession: true)
    defer {
      if generation == stamp {
        if state == nil { session = nil }
        activation = nil
        openingConversationDraft = false
      }
    }
    onIdentityChange?(identity)
    await writingCheckpoint?.value
    let local: CachedWorkspace
    do {
      guard !(await cleanup.isRetired(identity)) else { throw WorkspaceError.notAuthenticated }
      local = try await cache.load(identity: identity) ?? CachedWorkspace(identity: identity)
    } catch {
      // activate() rotated the generation. Its callers correctly ignore old
      // generations, so this failure belongs to the new activation itself.
      guard generation == stamp, activation == stamp else { throw CancellationError() }
      storageRecoveryRequired = true
      self.error = "Local data couldn’t be opened. Your drafts and pending changes were left in place."
      throw error
    }
    guard generation == stamp, activation == stamp,
      let currentURL = URL(string: serverAddress),
      (try? WorkspaceIdentity(baseURL: currentURL, userID: next.user.id)) == identity
    else { throw CancellationError() }
    storageRecoveryRequired = false
    importedWritingText = local.writingDraft?.importedText == true
    recordDraft = local.writingDraft?.text ?? ""
    recordContext = local.writingDraft?.context ?? RecordCaptureContext()
    recordAttachmentID = local.writingDraft?.attachmentID
    syncPaused = false
    session = next
    renewalKey = nil
    UserDefaults.standard.removeObject(forKey: offlineAccessKey(url) + ".expired")
    state = local
    rememberCaptureCapabilities()
    conversationAgents += (local.agentChats ?? [:]).values.compactMap(\.agentIdentity).filter { $0.id != "tormie" }
    if let selected = local.selectedConversationAgentID, selected != "tormie", (local.sharedConversationID != nil || local.agentChats?[selected] != nil) {
      selectedConversationAgentID = selected
      conversationPresentationKey = UUID().uuidString
      nextMessageCursor = local.agentChats?[selected]?.nextCursor
    }
    activation = nil
    recordTagScope.bind(owner: identity, client: client)
    onboarding.bind(owner: identity, service: client)
    try await applyRecords([])
    guard generation == stamp, state?.identity == identity else { throw CancellationError() }
    // Retire the old account and its visible consent before waiting on draft
    // storage. A blocked old-owner file actor must not hold session activation.
    await chatCheckpoint?.value
    guard generation == stamp, state?.identity == identity else { throw CancellationError() }
    await restoreChatDraft(replacingPlaceholder: true)
    guard generation == stamp, state?.identity == identity else { throw CancellationError() }
  }
  func exchange(code: String) async {
    guard let client else { return }
    busy = true
    defer { busy = false }
    let stamp = generation, address = serverAddress
    do {
      let result = try await client.exchange(code: code)
      guard generation == stamp, serverAddress == address else { return }
      try await accept(result)
      await refresh()
    } catch { if generation == stamp { self.error = friendly(error) } }
  }
  func completeIdentityLink(code: String, owner: WorkspaceIdentity, expectedToken: String) async -> Bool {
    guard let client, state?.identity == owner, session?.accessToken == expectedToken else { return false }
    let stamp = generation
    do {
      let result = try await client.completeNativeLink(code: code)
      guard generation == stamp, state?.identity == owner, session?.accessToken == expectedToken else { return false }
      guard result.user?.id == owner.userID,
        ServiceSession.normalizedEmail(result.user?.email) == ServiceSession.normalizedEmail(session?.user.email)
      else { throw WorkspaceError.server("This sign-in belongs to a different account. Your current account was kept.") }
      guard var current = session, let updatedUser = result.user,
        let address = URL(string: serverAddress) else { throw WorkspaceError.invalidResponse }
      current.user = updatedUser
      current.expiresAt = result.effectiveExpiresAt ?? current.expiresAt
      try sessionVault(address.absoluteString).save(current)
      session = current
      return session?.user.id == owner.userID
    } catch { if generation == stamp { self.error = friendly(error) }; return false }
  }
  private func offlineAccessKey(_ url: URL) -> String {
    "tormie.session.requires-sign-in:" + ((try? WorkspaceIdentity(baseURL: url, userID: UUID()).origin) ?? url.absoluteString)
  }
  private func requireLogin(_ url: URL, expired: Bool) {
    let key = offlineAccessKey(url)
    UserDefaults.standard.set(true, forKey: key)
    // A launch hint only. Never publish the previous identity, draft counts
    // or any content before a new session has been verified.
    renewalKey = expired ? key : nil
    if expired { UserDefaults.standard.set(true, forKey: key + ".expired") }
    else { UserDefaults.standard.removeObject(forKey: key + ".expired") }
  }
  private func authenticationExpired(_ expected: ServiceSession, generation stamp: UUID) async {
    guard generation == stamp, session?.user.id == expected.user.id,
      session?.accessToken == expected.accessToken else { return }
    await endSession(revoke: false, expired: true)
    // A verified session's online proof can expire while its cached origin is
    // still usable offline. Reload public sign-in configuration so a fixed
    // service does not strand the entrance without providers after sign-out.
    if session == nil, config == nil, fixedService { await discoverConfiguration() }
  }
  func deleteCurrentAccount(confirmation: String) async throws {
    guard let owner = state?.identity, let client, hasCurrentConversationOwner(owner) else {
      throw WorkspaceError.notAuthenticated
    }
    try await client.deleteAccount(confirmation: confirmation)
    // A server-confirmed deletion covers this exact owner even if its token
    // rotated during the request. Never sign out a different workspace.
    var failed = false
    do { try await cleanup.recordDeletion(owner) } catch { failed = true }
    let shouldSignOut = state?.identity == owner
    if shouldSignOut { await logout(revoke: false) }
    let signedOutEpoch = shouldSignOut && session == nil && activation == nil ? generation : nil
    do { try await cleanup.erase(owner) } catch { failed = true }
    if failed {
      if generation == signedOutEpoch, session == nil {
        error = "Your account was deleted. Some data on this device couldn’t be removed."
      }
      throw WorkspaceError.storage
    }
  }
  func logout(revoke: Bool = true) async {
    await endSession(revoke: revoke, expired: false)
  }
  private func endSession(revoke: Bool, expired: Bool) async {
    let previewOwner = identity?.storageKey
    checkpointWritingDraft()
    onIdentityChange?(nil)
    scheduleChatDraftSave(immediate: true)
    let service = client
    let stamp = retireWorkspace(openingAnotherSession: false)
    if let url = URL(string: serverAddress) {
      requireLogin(url, expired: expired)
      // Hide the old workspace even if secure storage cannot confirm deletion.
      try? sessionVault(url.absoluteString).clear()
    }
    session = nil
    pendingConversationEntry = nil
    let checkpoints = editorWrites.values.map { $0.task }
    for task in checkpoints { _ = await task.value }
    if let previewOwner { await MediaPreviewCache.shared.clear(ownerKey: previewOwner) }
    await recordFeedBuilder.clear()
    guard generation == stamp, revoke else { return }
    do { try await service?.logout() }
    catch {
      if generation == stamp {
        self.error = "Signed out on this device. The service could not confirm session revocation."
      }
    }
  }
  /// Call after capturing immutable draft checkpoints. Revoke local authority
  /// and retire request state in one actor turn before touching disk or network.
  private func retireWorkspace(openingAnotherSession: Bool) -> UUID {
    callProbeID = nil
    callAccess = .pending
    resolvedCallID = nil
    callPrimaryID = nil
    if config?.capabilities.liveCallSession == true {
      config?.capabilities.liveCalls = nil
      config?.capabilities.liveSeeduplex = nil
      config?.capabilities.liveSeeduplexTools = nil
    }
    endRecordingWindow()
    recordingRestriction = false
    expediteEditorWrites()
    openEditors.removeAll()
    generation = UUID()
    voiceReads.values.forEach { $0.task.cancel() }
    voiceReads.removeAll()
    voiceReadBackoff.removeAll()
    reviewedRecordingID = nil
    voiceCapabilityProbe = nil
    retiredVoiceReads.removeAll()
    voiceRetirements.removeAll()
    voiceFeedbackRetirements.removeAll()
    activation = openingAnotherSession ? generation : nil
    storageRecoveryRequired = false
    openingConversationDraft = openingAnotherSession
    resetRecordTrash()
    diskDecisions.removeAll()
    resetConversationSelection()
    resetRecordPaging()
    recordTagScope.bind(owner: nil, client: nil)
    resetRecordDetail()
    stopSyncPolling()
    pollingGeneration = nil
    captureDeliveryTask?.cancel(); captureDeliveryTask = nil
    undoneDraftTask?.cancel(); undoneDraftTask = nil
    retireDeliveryPass()
    lastCaptureFailure = [:]
    lastCaptureAttempt = [:]
    availableNetworkPath = nil
    mediaReceipts.retire()
    submittingRevision = nil
    committingCaptures = []; committingMessages = []; previousLocalEdits = [:]
    holdingVoiceMessages = []; withdrawingVoiceRoutes = []; provisionalVoiceDrafts = []
    savedVoiceTextStates = [:]; savedVoiceRequestIDs = [:]; acceptedVoiceRequests = [:]
    reactingMessages = []; deliveryFailures = [:]
    recordReplyRefreshIDs = []; recordReplyRefreshSession = nil
    retireReplyActivity()
    state = nil
    processingPrivacy = nil
    requestedProcessingPrivacy = false
    requestedPersonalReplies = false
    requestedConnectionSetup = false
    onboarding.bind(owner: nil, service: nil)
    recordFeed = .empty
    nextRecordCursor = nil
    nextMessageCursor = nil
    totalRecords = 0
    query = ""
    conversationTargetMessageID = nil
    loadingMessages = false
    savingMessage = false
    selectingMessages = false
    clearReference()
    clearSentReferenceAssets()
    importedWritingText = false
    recordDraft = ""; recordContext = RecordCaptureContext(); recordAttachmentID = nil
    messageDraft = ""
    chatMedia = []; analyzeChatImages = false; restoredChatDraftOwner = nil; restoredChatDraftAgentID = nil
    composerError = nil; preparingChatMedia = false
    hasLoadedWorkspace = false
    hasLoadedRecordPage = false
    hasLoadedConversationPage = false
    refreshing = false
    resetSyncIssues()
    error = nil; notice = nil
    return generation
  }
  private func retireReplyActivity() {
    pollTasks.values.forEach { $0.cancel() }
    pollTasks = [:]
    activeRuns = []
    contextLabels = [:]
    cardDraftTask?.cancel()
    cardSessions = [:]
    discussionToolRuns = [:]
    toolRuns = [:]; toolDecisionBusy = []; toolDecisionErrors = [:]; toolDecisionKeys = [:]; submittedNoteReviews = [:]
    noteReviewDrafts = [:]
    runDrafts = [:]
    replyMessageIDs = [:]
    replyOrder = []; replyAnchors = [:]
    replyErrors = [:]
  }
  // Once the workspace is verified, a pull only needs the latest Notes page.
  // The existing sync loop handles the outbox, deletions and conversation.
  func refreshNotes() async {
    guard !Task.isCancelled, !refreshing, notesRefreshID == nil else { return }
    guard hasLoadedWorkspace, workspaceRefreshIssue == nil else {
      await refresh()
      return
    }
    guard let client, let owner = state?.identity, hasCurrentConversationOwner(owner) else { return }
    let request = UUID(), recordQuery = query
    resetRecordPaging()
    notesRefreshID = request
    defer { if notesRefreshID == request { notesRefreshID = nil } }
    // A full refresh, account switch or trash mutation invalidates paging.
    func isCurrent() -> Bool {
      notesRefreshID == request && query == recordQuery && hasCurrentConversationOwner(owner)
    }
    do {
      let page = try await client.records(query: recordQuery)
      guard isCurrent(), !Task.isCancelled else { return }
      let previous = records
      try await applyRecords(page.records, accepting: isCurrent)
      guard isCurrent() else { return }
      let summaries = state?.recordReplySummaries
      let ids = page.records.map(\.id)
      receiveRecordReplySummaries(page.replySummaries, recordIDs: ids)
      let changed = previous != records
      // Keep the cursor of an already paged list on an unchanged pull.
      if changed || totalRecords != page.total {
        nextRecordCursor = page.nextCursor
        totalRecords = page.total
      }
      if changed || summaries != state?.recordReplySummaries { try await persist() }
      guard isCurrent(), !Task.isCancelled else { return }
      scheduleRecordFeedbackRead(ids)
    } catch {
      guard isCurrent(), !Task.isCancelled, !(error is CancellationError) else { return }
      refreshFailure = (friendly(error), CaptureWaitReason(error) == .connection)
    }
  }
  func refresh() async { await refreshWorkspace(deliver: true) }
  private func refreshWorkspace(deliver: Bool) async {
    guard let client, session != nil, !refreshing else { return }
    let stamp = generation, trashMutation = recordTrashMutation, startPath = pathRecovery
    resetRecordPaging()
    refreshing = true
    defer {
      if stamp == generation {
        refreshing = false
        // An offline first launch must still retry its durable outbox. A failed
        // initial network proof does not invalidate an already verified owner.
        startSync()
      }
    }
    do {
      let proof = try await client.session()
      guard stamp == generation else { return }
      guard var verified = session else { return }
      guard verified.matches(proof.user) else {
        await authenticationExpired(verified, generation: stamp)
        return
      }
      verified.verifiedEmail = ServiceSession.normalizedEmail(verified.user.email)
      verified.expiresAt = proof.effectiveExpiresAt ?? verified.expiresAt
      if let url = URL(string: serverAddress) {
        let vault = sessionVault(url.absoluteString)
        if let persisted = try? vault.read(), persisted.accessToken == verified.accessToken {
          try vault.save(verified)
          UserDefaults.standard.removeObject(forKey: offlineAccessKey(url))
        }
      }
      session = verified
      let recordQuery = query
      async let firstPage = client.records(query: recordQuery)
      if config == nil {
        await discoverConfiguration()
        guard stamp == generation else { return }
      } else if config?.capabilities.phoneCodeV1 == true {
        let next = try? await readServiceConfiguration(client)
        guard stamp == generation else { return }
        if let next, next.capabilities.phoneCodeV1 == true { config = next }
      }
      do { try await readProcessingPermission(client) }
      catch WorkspaceError.notAuthenticated { throw WorkspaceError.notAuthenticated }
      catch { /* Original sync can continue without processing permission. */ }
      guard stamp == generation else { return }
      await onboarding.load(available: config?.capabilities.onboarding == true, resolveEntry: pendingConversationEntry == nil)
      guard stamp == generation else { return }
      var noteReadError: Error?
      do {
        let page: RecordPage
        if query == recordQuery { page = try await firstPage }
        else { page = try await client.records(query: query) }
        try Task.checkCancellation()
        guard stamp == generation, recordTrashMutation == trashMutation else { return }
        try await applyRecords(page.records, accepting: { self.recordTrashMutation == trashMutation })
        guard stamp == generation, recordTrashMutation == trashMutation else { return }
        receiveRecordReplySummaries(page.replySummaries, recordIDs: page.records.map(\.id))
        nextRecordCursor = page.nextCursor
        totalRecords = page.total
        try await persist()
        guard stamp == generation, !Task.isCancelled else { return }
        hasLoadedRecordPage = true
        scheduleRecordFeedbackRead(page.records.map(\.id))
      } catch {
        guard stamp == generation, !Task.isCancelled, !(error is CancellationError) else { return }
        noteReadError = error
      }
      if config?.capabilities.sharedAgentConversation == true {
        let binding = try await client.sharedConversation()
        guard stamp == generation, let owner = state?.identity,
          try await admitSharedConversation(binding, owner: owner, stamp: stamp) else { return }
      }
      let conversation = try await client.messages()
      try Task.checkCancellation()
      guard stamp == generation else { return }
      try await prepareMessagePresentation(conversation.messages, client: client, generation: stamp)
      guard stamp == generation else { return }
      applyPrimaryMessages(conversation)
      receiveToolRuns(conversation.runs)
      if usesSharedConversation || selectedConversationAgentID == "tormie" { nextMessageCursor = conversation.nextCursor }
      if !usesSharedConversation, selectedConversationAgentID != "tormie", let selectedID = selectedConversationID {
        let agentID = selectedConversationAgentID
        let presentation = conversationPresentationKey
        do {
          let selectedPage = try await client.messages(conversationID: selectedID)
          try await prepareMessagePresentation(selectedPage.messages, client: client, generation: stamp)
          guard stamp == generation else { return }
          applyConversationPage(selectedPage, agentID: agentID, conversationID: selectedID)
          receiveToolRuns(selectedPage.runs, agentID: agentID, conversationID: selectedID)
          if selectedConversationAgentID == agentID { nextMessageCursor = selectedPage.nextCursor }
          if conversationPresentationKey == presentation { conversationHistoryErrors[agentID] = nil }
        } catch {
          guard stamp == generation, !Task.isCancelled else { return }
          if conversationPresentationKey == presentation { conversationHistoryErrors[agentID] = friendly(error) }
        }
      }
      try await persist()
      guard stamp == generation, !Task.isCancelled else { return }
      hasLoadedConversationPage = true
      if let noteReadError { throw noteReadError }
      hasLoadedWorkspace = true
      refreshFailure = nil
      if let entry = pendingConversationEntry {
        pendingConversationEntry = nil
        await openConversationEntry(entry)
        guard stamp == generation else { return }
        if config?.capabilities.onboarding == true { onboarding.resolveDefaultEntry() }
        else if onboarding.page == nil { onboarding.allowOfflineEntry() }
      }
      guard stamp == generation, !Task.isCancelled else { return }
    } catch {
      guard stamp == generation, !Task.isCancelled, !(error is CancellationError) else { return }
      refreshFailure = (friendly(error), CaptureWaitReason(error) == .connection)
      onboarding.allowOfflineEntry()
    }
    // Both outcomes still pull the feed. A recovery during the proof may
    // already have tried the write, even if its pass has since finished.
    let resumed = startPath != pathRecovery && resumedDeliveryPath == pathRecovery
    await performSync(waitForWrites: true, deliver: deliver && !resumed)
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
      if selectedConversationAgentID != "tormie", !(await selectConversationAgent("tormie")) { return }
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
  private func resetRecordPaging() {
    notesRefreshID = nil
    recordLoadID = nil; lastRecordPageAttempt = nil; interruptedRecordPage = nil
    loadingRecords = false; recordPageError = nil
  }
  func prefetchRecords(near recordID: String, isActive: Bool) async {
    guard isActive, !Task.isCancelled, !recordTagScope.isActive, recordFeed.identity == state?.identity,
      recordFeed.shouldPrefetch(near: recordID, total: totalRecords) else { return }
    await loadMoreRecords(automatically: true)
  }
  func loadMoreRecords(automatically: Bool = false) async {
    guard session != nil, !refreshing, notesRefreshID == nil, !loadingRecords, let cursor = nextRecordCursor, let client,
      let identity = state?.identity else { return }
    let stamp = generation
    let startPath = pathRecovery
    let attempt = RecordPageAttempt(generation: stamp, cursor: cursor, query: query)
    guard !automatically || (!networkPathOffline && !syncPaused && !recordTagScope.isActive && hasEarlierRecords
      && lastRecordPageAttempt != attempt) else { return }
    let requestID = UUID()
    recordLoadID = requestID
    lastRecordPageAttempt = attempt
    interruptedRecordPage = nil
    loadingRecords = true
    recordPageError = nil
    defer {
      if recordLoadID == requestID { loadingRecords = false; recordLoadID = nil }
    }
    do {
      let page = try await client.records(cursor: cursor, query: query)
      try Task.checkCancellation()
      guard stamp == generation, state?.identity == identity, recordLoadID == requestID,
        query == attempt.query, nextRecordCursor == cursor else { return }
      try await applyRecords(page.records, accepting: {
        self.recordLoadID == requestID && self.query == attempt.query && self.nextRecordCursor == cursor
      })
      guard stamp == generation, state?.identity == identity, recordLoadID == requestID,
        query == attempt.query, nextRecordCursor == cursor, !Task.isCancelled else { return }
      receiveRecordReplySummaries(page.replySummaries, recordIDs: page.records.map(\.id))
      scheduleRecordFeedbackRead(page.records.map(\.id))
      let previousTotal = totalRecords
      nextRecordCursor = page.nextCursor
      totalRecords = page.total
      do { try await persist() } catch {
        if stamp == generation, state?.identity == identity, recordLoadID == requestID,
          nextRecordCursor == page.nextCursor {
          nextRecordCursor = cursor; totalRecords = previousTotal
        }
        throw error
      }
    } catch {
      guard stamp == generation, state?.identity == identity, recordLoadID == requestID,
        query == attempt.query, nextRecordCursor == cursor else { return }
      if Task.isCancelled || error is CancellationError {
        // A recycled row or a page reversal can cancel prefetch. A later
        // visible row is allowed to resume; cancellation is not a load error.
        if lastRecordPageAttempt == attempt { lastRecordPageAttempt = nil }
      } else {
        if Self.canResumeAfterReconnect(error) {
          if startPath != pathRecovery, availableNetworkPath == true {
            // The path came back while the old request still held the page.
            // Notify the visible footer again after releasing this attempt.
            lastRecordPageAttempt = nil
            recordPageRecovery = UUID()
            return
          }
          interruptedRecordPage = attempt
        }
        recordPageError = friendly(error)
      }
    }
  }
  func loadOlderMessages() async {
    guard !loadingMessages, let cursor = nextMessageCursor, let client else { return }
    let stamp = generation, agentID = selectedConversationAgentID, conversationID = selectedConversationID
    let presentation = conversationPresentationKey
    loadingMessages = true
    defer { if generation == stamp { loadingMessages = false } }
    do {
      let page = try await client.messages(cursor: cursor, conversationID: usesSharedConversation ? conversationID : (agentID == "tormie" ? nil : conversationID))
      guard stamp == generation else { return }
      try await self.prepareMessagePresentation(page.messages, client: client, generation: stamp)
      guard stamp == generation else { return }
      applyConversationPage(page, agentID: agentID, conversationID: conversationID)
      receiveToolRuns(page.runs, latestPage: false, agentID: agentID, conversationID: conversationID)
      if conversationPresentationKey == presentation {
        nextMessageCursor = page.nextCursor
        conversationHistoryErrors[agentID] = nil
      }
      try await persist()
    } catch {
      if stamp == generation, conversationPresentationKey == presentation, !Task.isCancelled {
        conversationHistoryErrors[agentID] = friendly(error)
      }
    }
  }
  var hasWritingDraft: Bool { currentWritingDraft != nil }

  // Only an explicit choice may combine a new photo with the active note.
  // Park text-only drafts in the same owner-bound journal as media drafts.
  func openWritingDraft(_ id: UUID?, appendPhoto: Bool = false, session: UUID) async -> Bool {
    guard session == generation, activation == nil, let owner = identity, !hasActiveWritingRecording,
      recordAttachmentMutation == nil, !Task.isCancelled else { return false }
    let incoming = captureDrafts.first { $0.id == id }
    if id != nil {
      guard let incoming, incoming.canResumeWriting,
        incoming.recordOriginals.allSatisfy({ $0.owner == owner }) else { return false }
      if id == recordAttachmentID { return !appendPhoto }
    }
    let previous = currentWritingDraft
    let active = recordAttachment
    guard previous?.attachmentID == active?.id else { return false }
    var updated = captureDrafts
    var next = incoming
    var touched = Set([id, active?.id].compactMap { $0 })
    if appendPhoto {
      guard let incoming, incoming.kind == "image", incoming.recordOriginals.count == 1,
        incoming.text.isEmpty, incoming.captureContext?.savedLocationLabel == nil,
        let photo = incoming.localMedia else { return false }
      if var group = active {
        guard group.kind == "image", group.recordOriginals.count < QueuedCapture.maximumRecordPhotos,
          !group.recordOriginals.contains(where: { $0.sha256 == photo.sha256 }) else { return false }
        if !incoming.requestsCaptureFeedback { group.askFeedback = false }
        group.recordOriginals.append(photo)
        updated.removeAll { $0.id == incoming.id }
        next = group
      }
      next?.text = recordDraft
      if previous?.importedText == true { next?.importedText = true }
      next?.captureContext = recordContext
      if let next { updated = updated.map { $0.id == next.id ? next : $0 } }
    } else {
      if let previous {
        if let active, let i = updated.firstIndex(where: { $0.id == active.id }) {
          updated[i].text = previous.text
          if previous.importedText == true { updated[i].importedText = true }
          updated[i].captureContext = previous.context
        } else {
          let parked = QueuedCapture(text: previous.text, createdAt: Self.timestamp(),
            kind: "text", importedText: previous.importedText, captureContext: previous.context)
          touched.insert(parked.id)
          updated.append(parked)
        }
      }
      if incoming?.kind == "text" { updated.removeAll { $0.id == id } }
    }
    recordAttachmentMutation = session
    defer { if recordAttachmentMutation == session { recordAttachmentMutation = nil } }
    let oldDrafts = captureDrafts
    state?.mediaDrafts = updated
    applyWritingDraft(next.map { RecordWritingDraft(text: $0.text, context: $0.captureContext ?? RecordCaptureContext(),
      attachmentID: $0.kind == "text" ? nil : $0.id, importedText: $0.hasImportedText ? true : nil) })
    do { try await persist() } catch {
      if generation == session {
        // A voice recovery may have been added while disk I/O was suspended.
        state?.mediaDrafts = captureDrafts.filter { !touched.contains($0.id) } + oldDrafts.filter { touched.contains($0.id) }
        applyWritingDraft(previous)
      }
      return false
    }
    return generation == session
  }

  private func applyWritingDraft(_ draft: RecordWritingDraft?) {
    writingDocumentID = UUID()
    importedWritingText = draft?.importedText == true
    recordDraft = draft?.text ?? ""
    recordContext = draft?.context ?? RecordCaptureContext()
    recordAttachmentID = draft?.attachmentID
    writingDraftTask?.cancel()
    state?.writingDraft = draft
  }

  func moveWritingPhoto(_ id: UUID, by offset: Int, session: UUID) async -> Bool {
    guard generation == session, activation == nil, recordAttachmentMutation == nil,
      var draft = recordAttachment, draft.kind == "image",
      let i = draft.recordOriginals.firstIndex(where: { $0.id == id }),
      [-1, 1].contains(offset), draft.recordOriginals.indices.contains(i + offset) else { return false }
    recordAttachmentMutation = session
    defer { if recordAttachmentMutation == session { recordAttachmentMutation = nil } }
    let original = draft.recordOriginals
    draft.recordOriginals.swapAt(i, i + offset)
    draft.asset = draft.localMedia?.asset
    draft.frozenBody = nil
    state?.mediaDrafts = captureDrafts.map { $0.id == draft.id ? draft : $0 }
    do { try await persist() } catch {
      if generation == session, var restored = recordAttachment, restored.id == draft.id {
        restored.recordOriginals = original
        restored.asset = restored.localMedia?.asset
        state?.mediaDrafts = captureDrafts.map { $0.id == draft.id ? restored : $0 }
      }
      return false
    }
    return generation == session
  }

  func beginWriting() {
    guard activation == nil, state != nil, currentWritingDraft == nil else { return }
    importedWritingText = false
    recordContext = RecordCaptureContext()
  }
  // Consume the editor revision in the same snapshot as its outbox entry.
  // The visible editor stays intact until the storage receipt arrives.
  private func beginWritingCommit() {
    writingDraftTask?.cancel(); writingDraftTask = nil
    submittingRevision = writingRevision
    state?.writingDraft = nil
  }
  private func finishWritingCommit(saved: Bool, attachmentID: UUID? = nil) {
    defer { submittingRevision = nil }
    if saved { writingDocumentID = UUID() }
    if submittingRevision == writingRevision {
      if saved { applyWritingDraft(nil) }
      else { state?.writingDraft = currentWritingDraft }
    } else if saved, let attachmentID, recordAttachmentID == attachmentID {
      recordAttachmentID = nil
    }
  }
  func saveRecord() async -> Bool {
    guard submittingRevision == nil, recordAttachmentMutation == nil, !hasActiveWritingRecording else { return false }
    guard let text = OriginalText.validate(recordDraft), let owner = state?.identity,
      validRevisionBody(text, checkingTags: true) else { return false }
    let stamp = generation
    let capture = QueuedCapture(text: text, createdAt: Self.timestamp(), timezone: TimeZone.current.identifier,
      askFeedback: !hasImportedWritingText && requestCaptureFeedback, importedText: hasImportedWritingText ? true : nil,
      captureContext: recordContext, route: .resolve)
    // Escaped control bytes can expand a legal note past the HTTP envelope.
    // Check the actual payload before the first operation becomes immutable.
    guard let body = try? ServiceClient.encodedCapture(capture), body.count <= 4 * 1024 * 1024 else {
      error = "This note exceeds the sync request size limit."
      return false
    }
    beginWritingCommit()
    // The visible in-memory row is not a saved receipt until its journal commits.
    committingCaptures.insert(capture.id)
    state?.pending.enqueue(capture)
    do { try await persist() } catch {
      guard generation == stamp, state?.identity == owner else { return false }
      state?.pending.acknowledge(capture.id)
      finishWritingCommit(saved: false)
      committingCaptures.remove(capture.id)
      self.error = WorkspaceError.storage.localizedDescription
      return false
    }
    guard generation == stamp, state?.identity == owner else { return false }
    committingCaptures.remove(capture.id)
    finishWritingCommit(saved: true)
    notice = "Saved on this device. Waiting to sync."
    Task { [weak self] in
      guard let self, self.generation == stamp, self.state?.identity == owner else { return }
      await self.flush()
    }
    return true
  }
  /// Choosing a photo keeps an unsent, owner-bound original on disk first.
  func stageRecordAttachment(_ url: URL, mime: String, owner: WorkspaceIdentity, writingSession: UUID? = nil,
    input: AttachmentInput = .files) async -> QueuedCapture? {
    guard writingSession == nil || !hasActiveWritingRecording else { return nil }
    return await stageWritingOriginal(url, mime: mime, owner: owner, writingSession: writingSession, input: input, recording: nil)
  }

  // A recorder can be minimized. Never attach its result to a different
  // writer, a later account session or a note that is already being saved.
  func stageWritingRecording(_ url: URL, recording: WritingRecording) async -> Bool {
    let target = recording.target
    guard generation == target.session, identity == target.owner, writingDocumentID == target.document,
      submittingRevision == nil, recordAttachmentMutation == nil, !Task.isCancelled else { return false }
    if let attached = recordAttachment {
      return attached.recordedWhileWriting == true && attached.id == recording.id &&
        attached.localMedia?.owner == target.owner
    }
    guard recording.duration.isFinite, recording.duration > 0, writingRecordingTarget == target,
      state?.writingRecordingClaims?.contains(recording.id) != true,
      !isolatedCaptureIDs.contains(recording.id), !committingCaptures.contains(recording.id),
      !captureDrafts.contains(where: { $0.id == recording.id }), !pending.contains(where: { $0.id == recording.id }),
      !records.contains(where: { $0.id.lowercased() == recording.id.uuidString.lowercased() }) else { return false }
    let staged = await stageWritingOriginal(url, mime: "audio/mp4", owner: target.owner, writingSession: target.session,
      input: nil, recording: recording)
    return staged?.id == recording.id
  }

  private func stageWritingOriginal(_ url: URL, mime: String, owner: WorkspaceIdentity, writingSession: UUID?,
    input: AttachmentInput?, recording: WritingRecording?) async -> QueuedCapture? {
    let stamp = generation
    guard activation == nil, state?.identity == owner, !Task.isCancelled,
      writingSession == nil || writingSession == stamp, recordAttachmentMutation != stamp else { return nil }
    recordAttachmentMutation = stamp
    defer { if recordAttachmentMutation == stamp { recordAttachmentMutation = nil } }
    let previousID = recordAttachmentID
    let existing = writingSession == nil ? nil : recordAttachment
    if let existing {
      guard mime.hasPrefix("image/"), existing.kind == "image" else {
        error = "Remove the current attachment before adding a different kind of original."
        return nil
      }
      guard existing.recordOriginals.count < QueuedCapture.maximumRecordPhotos else {
        error = "You can attach up to \(QueuedCapture.maximumRecordPhotos) photos to one record."
        return nil
      }
    }
    let feedbackChoice = (input == .photoPicker || recording != nil) && requestCaptureFeedback
    do {
      var media = try await chatFiles.stage(url, owner: owner, mime: mime,
        createdAt: recording?.createdAt ?? Self.timestamp(), timezone: recording?.timezone ?? TimeZone.current.identifier,
        recordingBytes: recording?.recordingBytes)
      media.attachmentInput = input
      guard generation == stamp, state?.identity == owner, !Task.isCancelled,
        writingSession == nil || previousID == recordAttachmentID,
        recording == nil || (recording?.target == writingRecordingTarget && media.kind == "audio" &&
          recordDraft.utf8.count <= OriginalText.maximumDraftBytes) else {
        try? await chatFiles.remove(media, owner: owner); return nil
      }
      let previous = writingSession == nil ? nil : recordAttachment
      if let previous, previous.recordOriginals.contains(where: { $0.sha256 == media.sha256 }) {
        try? await chatFiles.remove(media, owner: owner)
        if generation == stamp { error = "That photo is already attached." }
        return nil
      }
      // Independent captures must never inherit another note's words or location.
      let writing = writingSession != nil
      if let recording {
        media.durationSeconds = recording.duration
        media.transcript = recording.transcript
        media.transcribeOnSend = recording.transcript == nil && recording.transcribe &&
          shouldTranscribeNewVoice && !hasImportedWritingText
      }
      var draft = previous ?? QueuedCapture(id: recording?.id ?? UUID(), text: writing ? recordDraft : "",
        createdAt: media.createdAt, kind: media.kind,
        timezone: media.timezone, localMedia: media, askFeedback: feedbackChoice,
        captureContext: writing ? recordContext : RecordCaptureContext())
      if recording != nil {
        draft.recordedWhileWriting = true
        draft.separateVoiceTranscript = media.transcript != nil
        draft.transcriptProvider = media.transcript?.provider
        draft.reviewVoiceNote = !hasImportedWritingText && (media.transcribeOnSend == true || media.transcript != nil)
      }
      if writing && hasImportedWritingText { draft.importedText = true; draft.askFeedback = false }
      if let previous {
        // A Files import anywhere in the note makes delivery save-only.
        if !feedbackChoice { draft.askFeedback = false }
        draft.recordOriginals = previous.recordOriginals + [media]
        draft.text = recordDraft
        draft.captureContext = recordContext
        state?.mediaDrafts = captureDrafts.map { $0.id == draft.id ? draft : $0 }
      } else {
        state?.mediaDrafts = captureDrafts + [draft]
      }
      if writingSession != nil { recordAttachmentID = draft.id }
      if let recording {
        if state?.writingRecordingClaims == nil { state?.writingRecordingClaims = [] }
        state?.writingRecordingClaims?.insert(recording.id)
      }
      do { try await persist() } catch {
        if generation == stamp {
          if let recording { state?.writingRecordingClaims?.remove(recording.id) }
          if var previous {
            previous.text = recordDraft
            previous.captureContext = recordContext
            state?.mediaDrafts = captureDrafts.map { $0.id == draft.id ? previous : $0 }
          } else { state?.mediaDrafts?.removeAll { $0.id == draft.id } }
          if writingSession != nil { recordAttachmentID = previousID }
        }
        await releaseUnreferencedCopies([media], owner: owner)
        throw error
      }
      guard generation == stamp, state?.identity == owner else { return nil }
      return draft
    } catch { if generation == stamp { self.error = "This original couldn’t be saved on this device. Try again." }; return nil }
  }
  func removeWritingAttachment(_ id: UUID, owner: WorkspaceIdentity, session: UUID) async -> Bool {
    guard activation == nil, state?.identity == owner, generation == session,
      recordAttachmentMutation != session, let draft = recordAttachment,
      let removed = draft.recordOriginals.first(where: { $0.id == id && $0.owner == owner }),
      let index = captureDrafts.firstIndex(where: { $0.id == draft.id }) else { return false }
    recordAttachmentMutation = session
    defer { if recordAttachmentMutation == session { recordAttachmentMutation = nil } }
    var revised = draft
    revised.recordOriginals.removeAll { $0.id == id }
    revised.asset = revised.localMedia?.asset
    revised.frozenBody = nil
    if revised.recordOriginals.isEmpty {
      if draft.hasImportedText && !recordDraft.isEmpty { importedWritingText = true }
      state?.mediaDrafts?.remove(at: index)
      recordAttachmentID = nil
    } else {
      state?.mediaDrafts?[index] = revised
    }
    do { try await persist() } catch {
      if generation == session {
        var restored = draft
        restored.text = recordDraft
        restored.captureContext = recordContext
        if revised.recordOriginals.isEmpty {
          state?.mediaDrafts?.insert(restored, at: min(index, captureDrafts.count))
          recordAttachmentID = draft.id
        } else {
          state?.mediaDrafts = captureDrafts.map { $0.id == draft.id ? restored : $0 }
        }
        self.error = "The attachment couldn’t be removed. Try again."
      }
      return false
    }
    await releaseUnreferencedCopies([removed], owner: owner)
    return generation == session && state?.identity == owner
  }
  /// Copy and journal before returning. Network work belongs to the serial
  /// outbox drain, independent of the recording control and next capture.
  func queueMediaCapture(_ url: URL, owner expectedOwner: WorkspaceIdentity, mime: String, id: UUID, createdAt: String, timezone: String,
    text: String = "", transcriptProvider: String? = nil, recordingID: UUID? = nil, recordingBytes: Int? = nil, videoDiaryID: UUID? = nil,
    transcribe: Bool? = nil, duration: Double? = nil, undoWindow: TimeInterval? = nil,
    recoveredCapture: QueuedCapture? = nil, recoveredBody: Data? = nil) async -> Bool {
    guard let owner = state?.identity, owner == expectedOwner, text.utf8.count <= 256_000 else { return false }
    let stamp = generation
    let request = MediaSubmission(url: url, owner: owner, mime: mime, createdAt: createdAt, timezone: timezone,
      text: Data(text.utf8), transcriptProvider: transcriptProvider, recordingID: recordingID, videoDiaryID: videoDiaryID,
      transcribe: transcribe, duration: duration, undoWindow: undoWindow, recoveredCapture: recoveredCapture, recoveredBody: recoveredBody,
      recordingBytes: recordingBytes)
    let saved = await mediaReceipts.submit(id: id, request: request) {
      guard !committingCaptures.contains(id), !isolatedCaptureIDs.contains(id) else { return false }
      if pending.contains(where: { $0.id == id }) || records.contains(where: { $0.id == id.uuidString.lowercased() }) { return true }
      if let draft = captureDrafts.first(where: { $0.id == id }) { return await resendCapture(draft, text: draft.text) }
      return await commitMedia(request, id: id, generation: stamp)
    }
    return saved && stamp == generation && state?.identity == owner
  }
  private func commitMedia(_ request: MediaSubmission, id: UUID, generation stamp: UUID) async -> Bool {
    let owner = request.owner, recordingID = request.recordingID, undoWindow = request.undoWindow
    let recoveredCapture = request.recoveredCapture
    committingCaptures.insert(id)
    defer { if stamp == generation, !pending.contains(where: { $0.id == id }) { committingCaptures.remove(id) } }
    let feedbackChoice = requestCaptureFeedback
    let autoTranscribe = recordingID != nil && shouldTranscribeNewVoice
    let transcribeChoice = request.transcribe ?? autoTranscribe
    do {
      var media = try await chatFiles.stage(request.url, owner: owner, mime: request.mime, createdAt: request.createdAt,
        timezone: request.timezone, recordingBytes: request.recordingBytes)
      guard stamp == generation, state?.identity == owner, !Task.isCancelled else {
        try? await chatFiles.remove(media, owner: owner); return false
      }
      media.recordingID = recordingID
      media.videoDiaryID = request.videoDiaryID
      media.transcribeOnSend = recoveredCapture == nil && media.kind == "audio" && transcribeChoice
      media.durationSeconds = request.duration
      var capture = recoveredCapture ?? QueuedCapture(id: id, text: String(decoding: request.text, as: UTF8.self), createdAt: request.createdAt,
        kind: media.kind, transcriptProvider: request.transcriptProvider,
        timezone: request.timezone, localMedia: media, notBefore: undoWindow.map { _ in .distantFuture },
        askFeedback: feedbackChoice, reviewVoiceNote: media.kind == "audio" &&
          (media.transcribeOnSend == true || request.transcriptProvider != nil))
      guard capture.id == id, capture.kind == media.kind else { throw AudioDraftError.pendingMismatch }
      media.asset = capture.asset
      capture.localMedia = media
      capture.frozenBody = request.recoveredBody ?? capture.frozenBody
      capture.syncBlocked = nil
      capture.exceededServiceLimit = nil
      capture.unreadableRecordingID = nil
      state?.pending.enqueue(capture)
      do { try await persist() } catch {
        if stamp == generation { state?.pending.acknowledge(id) }
        try? await chatFiles.remove(media, owner: owner)
        throw error
      }
      guard stamp == generation else { return false }
      if let undoWindow { armCaptureWindow(id, generation: stamp, duration: undoWindow) }
      else { committingCaptures.remove(id); Task { await flush() } }
      return true
    } catch {
      if stamp == generation { self.error = "Couldn’t queue the original. It remains in this account’s saved recordings; try again." }
      return false
    }
  }
  // Only before the durable asset receipt. Once the next stage has started,
  // a missing note receipt cannot prove that creation or speech was cancelled.
  func canChangeVoiceHold(_ capture: QueuedCapture) -> Bool {
    guard capture.hasPendingVoicePlayer, let media = capture.localMedia, media.owner == identity,
      capture.asset == nil, media.asset == nil, capture.frozenBody == nil, media.recordBody == nil,
      media.transcript == nil, capture.transcriptProvider == nil, capture.notBefore == nil,
      !committingCaptures.contains(capture.id), capture.conflictedTextRevision == nil else { return false }
    if capture.isHeldVoiceDraft { return captureDeliveryStages[capture.id] == nil }
    return capture.syncBlocked != true
  }
  @discardableResult func setVoiceHold(_ held: Bool, capture: QueuedCapture, sessionID: UUID) async -> Bool {
    guard sessionID == generation, let owner = identity, hasCurrentConversationOwner(owner),
      let index = pending.firstIndex(where: { $0.id == capture.id }),
      pending[index].localMedia?.id == capture.localMedia?.id else { return false }
    let previous = pending[index]
    guard previous.isHeldVoiceDraft != held else { return true }
    guard canChangeVoiceHold(previous) else { return false }
    let id = previous.id
    previousLocalEdits[id] = previous
    committingCaptures.insert(id)
    defer {
      if generation == sessionID {
        committingCaptures.remove(id)
        previousLocalEdits[id] = nil
        Task { [weak self] in
          guard let self, self.generation == sessionID else { return }
          await self.flush()
        }
      }
    }
    state?.pending.items[index].heldVoiceDraft = held ? true : nil
    state?.pending.items[index].syncBlocked = held ? true : nil
    let token = UUID()
    diskDecisions[token] = .voiceHold(id: id, held: previous.heldVoiceDraft, blocked: previous.syncBlocked)
    defer { diskDecisions[token] = nil }
    do { try await persist(confirming: token) } catch {
      if generation == sessionID, let position = pending.firstIndex(where: { $0.id == id }) {
        state?.pending.items[position] = previous
      }
      return false
    }
    guard generation == sessionID, hasCurrentConversationOwner(owner) else { return false }
    deliveryFailures[id] = nil
    lastCaptureFailure[id] = nil
    return true
  }
  func retryCapture(_ id: UUID) async {
    guard !syncPaused, let owner = state?.identity, hasCurrentConversationOwner(owner),
      let index = state?.pending.items.firstIndex(where: { $0.id == id }),
      let capture = state?.pending.items[index], canRetryCapture(capture) else { return }
    if capture.syncBlocked != true {
      // An interrupted transfer still owns its original key. Don't clear a
      // receipt or release any unrelated blocked record to start this pass.
      deliveryPass?.retry(.capture(capture))
      await DeliveryPass.wait(for: startDelivery(only: .capture(capture)))
      return
    }
    let stamp = generation
    do {
      previousLocalEdits[id] = capture
      committingCaptures.insert(id)
      defer {
        if generation == stamp {
          committingCaptures.remove(id)
          previousLocalEdits[id] = nil
        }
      }
      if !capture.revisionMedia.isEmpty, let previous = config, previous.capabilities.noteAttachmentEdits != true {
        // An upgrade may have restored support since the last attempt.
        // The committed card stays in Notes and search throughout this read.
        guard let service = client, let current = try? await readServiceConfiguration(service),
          generation == stamp, hasCurrentConversationOwner(owner), !Task.isCancelled else { return }
        config = current
        guard current.capabilities.noteAttachmentEdits == true else { return }
      }
      guard let current = state?.pending.items.firstIndex(where: { $0.id == id }),
        state?.pending.items[current].syncBlocked == true else { return }
      state?.pending.items[current].syncBlocked = nil
      state?.pending.items[current].exceededServiceLimit = nil
      state?.pending.items[current].unreadableRecordingID = nil
      try await persist()
    } catch {
      if generation == stamp, state?.identity == owner {
        if let current = state?.pending.items.firstIndex(where: { $0.id == id }) {
          state?.pending.items[current].syncBlocked = true
          state?.pending.items[current].exceededServiceLimit = capture.exceededServiceLimit
          state?.pending.items[current].unreadableRecordingID = capture.unreadableRecordingID
        }
        self.error = WorkspaceError.storage.localizedDescription
      }
      return
    }
    guard generation == stamp, state?.identity == owner else { return }
    deliveryFailures[id] = nil
    await DeliveryPass.wait(for: startDelivery(only: .capture(capture)))
  }
  func undoCapture(_ id: UUID, at now: Date = Date()) async -> QueuedCapture? {
    guard let capture = pending.first(where: { $0.id == id }), capture.canUndo(at: now) else { return nil }
    let stamp = generation
    state?.pending.acknowledge(id)
    let restoredDrafts = captureDrafts + [capture]
    state?.mediaDrafts = restoredDrafts
    do { try await persist() } catch {
      if stamp == generation {
        state?.mediaDrafts?.removeAll { $0.id == id }
        state?.pending.enqueue(capture)
        self.error = "Undo couldn’t be saved. The original is still waiting to send."
        scheduleCaptureDelivery()
      }
      return nil
    }
    guard stamp == generation else { return nil }
    scheduleCaptureDelivery()
    return capture
  }
  func resendCapture(_ draft: QueuedCapture, text: String, context: RecordCaptureContext? = nil, clearsWritingDraft: Bool = false) async -> Bool {
    guard let saved = captureDrafts.first(where: { $0.id == draft.id }), !saved.recordOriginals.isEmpty,
      saved.recordOriginals.allSatisfy({ $0.owner == state?.identity }),
      recordAttachmentID != saved.id || recordAttachmentMutation != generation,
      !pending.contains(where: { $0.id == draft.id }), !records.contains(where: { $0.id == draft.id.uuidString.lowercased() }) else { return false }
    let stamp = generation
    let closesWritingDraft = clearsWritingDraft || recordAttachmentID == saved.id
    guard !closesWritingDraft || (submittingRevision == nil && !hasActiveWritingRecording),
      validRevisionBody(text, checkingTags: true) else { return false }
    var capture = saved
    if let context { capture.captureContext = context }
    capture.text = text
    if capture.separateVoiceTranscript != true, text != draft.text, let provider = capture.transcriptProvider,
      !provider.hasSuffix("-edited") { capture.transcriptProvider = provider + "-edited" }
    // Original server asset IDs are assigned later. Preflight the payload
    // with staged file metadata before consuming a long writing draft.
    if text.utf8.count > 640_000 {
      var preview = capture
      preview.asset = capture.asset ?? capture.localMedia?.previewAsset
      preview.additionalMedia = capture.additionalMedia?.map { original in
        var copy = original
        copy.asset = original.asset ?? original.previewAsset
        return copy
      }
      guard let payload = try? ServiceClient.encodedCapture(preview),
        payload.count <= 4 * 1024 * 1024 - 1_024 * capture.recordOriginals.count else {
        error = "This note exceeds the sync request size limit."
        return false
      }
    }
    capture.notBefore = nil
    committingCaptures.insert(draft.id)
    capture.frozenBody = nil
    state?.pending.enqueue(capture)
    if closesWritingDraft { beginWritingCommit() }
    state?.mediaDrafts?.removeAll { $0.id == draft.id }
    do { try await persist() } catch {
      if stamp == generation {
        state?.pending.acknowledge(draft.id)
        if closesWritingDraft { finishWritingCommit(saved: false) }
        committingCaptures.remove(draft.id)
        let restoredDrafts = captureDrafts + [saved]
        state?.mediaDrafts = restoredDrafts
        self.error = "Your changes couldn’t be saved. Keep this draft open and try again."
      }
      return false
    }
    guard stamp == generation else { return false }
    if closesWritingDraft { finishWritingCommit(saved: true, attachmentID: saved.id) }
    committingCaptures.remove(draft.id)
    if capture.presentsInRecordFeed { notice = "Saved on this device. Waiting to sync." }
    Task { await flush() }
    return true
  }
  func updateUnsentCapture(_ id: UUID, text: String, immediate: Bool = false, context: RecordCaptureContext? = nil) {
    guard captureDrafts.contains(where: { $0.id == id }) || conversationUnsentMessageDrafts.contains(where: { $0.id == id }) else { return }
    if let index = state?.mediaDrafts?.firstIndex(where: { $0.id == id }) { state?.mediaDrafts?[index].text = text }
    if let context, let index = state?.mediaDrafts?.firstIndex(where: { $0.id == id }) { state?.mediaDrafts?[index].captureContext = context }
    if let index = state?.messageDrafts?.firstIndex(where: { $0.id == id }) { state?.messageDrafts?[index].displayText = text }
    let stamp = generation
    undoneDraftTask?.cancel()
    undoneDraftTask = Task {
      if !immediate { do { try await Task.sleep(for: .milliseconds(250)) } catch { return } }
      guard stamp == generation, !Task.isCancelled else { return }
      do { try await persist() } catch { if stamp == generation { self.error = "Your latest draft edit couldn’t be saved. Keep it open and try again." } }
    }
  }
  func updateUnsentTranscript(_ id: UUID, mediaID: UUID, text: String) {
    guard !provisionalVoiceDrafts.contains(id),
      let index = state?.messageDrafts?.firstIndex(where: { $0.id == id && messageBelongsToSelection($0) }),
      let mediaIndex = state?.messageDrafts?[index].attachments?.firstIndex(where: { $0.id == mediaID }),
      let media = state?.messageDrafts?[index].attachments?[mediaIndex], media.owner == state?.identity,
      media.source == nil, let transcript = media.transcript, transcript.text != text else { return }
    let provider = transcript.provider.hasSuffix("-edited") ? transcript.provider : transcript.provider + "-edited"
    state?.messageDrafts?[index].attachments?[mediaIndex].transcript = ChatTranscript(text: text, provider: provider)
    state?.messageDrafts?[index].attachments?[mediaIndex].recordBody = nil
    let draftText = state?.messageDrafts?[index].text ?? ""
    updateUnsentCapture(id, text: draftText)
  }
  private func armCaptureWindow(_ id: UUID, generation stamp: UUID, duration: TimeInterval = 5) {
    guard let index = state?.pending.items.firstIndex(where: { $0.id == id }) else { committingCaptures.remove(id); return }
    state?.pending.items[index].notBefore = Date().addingTimeInterval(duration)
    Task {
      do { try await persist() } catch { if stamp == generation { self.error = "The original is saved here. Delivery will retry when storage is available." } }
      guard stamp == generation else { return }
      committingCaptures.remove(id)
      scheduleCaptureDelivery()
    }
  }
  private func armMessageWindow(_ id: UUID, generation stamp: UUID, duration: TimeInterval = 5) {
    guard let index = state?.pendingMessages.firstIndex(where: { $0.id == id }) else { committingMessages.remove(id); return }
    state?.pendingMessages[index].notBefore = Date().addingTimeInterval(duration)
    Task {
      do { try await persist() } catch { if stamp == generation { self.error = "The message is saved here. Delivery will retry when storage is available." } }
      guard stamp == generation else { return }
      committingMessages.remove(id)
      scheduleCaptureDelivery()
    }
  }
  private func scheduleCaptureDelivery() {
    captureDeliveryTask?.cancel(); captureDeliveryTask = nil
    let undo = pending.compactMap(\.undoDeadline) + pendingMessages.compactMap(\.undoDeadline)
    let retries = pending.compactMap(\.retryDeadline) + pendingVoiceTranscriptions.compactMap(\.retryDeadline)
    let now = Date()
    let probes = nextVoiceAdmission == nil ? [] : [voiceCapabilityProbe?.until].compactMap { $0 }
    guard let deadline = (undo + retries + probes).filter({ $0 > now && $0 < .distantFuture }).min() else { return }
    let stamp = generation
    let wake = ContinuousClock.now.advanced(by: .seconds(max(0, deadline.timeIntervalSince(now))))
    captureDeliveryTask = Task { [weak self] in
      do { try await Task.sleep(until: wake, clock: .continuous) } catch { return }
      guard let self, self.generation == stamp, !Task.isCancelled else { return }
      self.captureDeliveryTask = nil
      if self.recordingOnly {
        self.continueBackgroundRecording()
        self.scheduleCaptureDelivery()
        return
      }
      if self.syncPaused && !undo.contains(deadline) { return }
      await self.flush()
    }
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
    let tracksReply = capture.requestsCaptureFeedback && config?.capabilities.recordActivity == true
    if tracksReply { enqueueRecordFeedback(response.record, id: capture.id, captureEvent: true) }
    try await persist()
    guard stamp == generation, state?.identity == identity, !Task.isCancelled else {
      throw CancellationError()
    }
    notice = "Saved and synced."
    await onboarding.recordSaved(response.record.id)
    guard stamp == generation, state?.identity == identity else { throw CancellationError() }
    if tracksReply {
      await flush()
    } else if capture.requestsCaptureFeedback, config?.capabilities.ai == true {
      do {
        let run = try await client.feedback(response.record, idempotency: capture.id, captureEvent: true)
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
  private func macTextReferences(_ sources: [SourceReference]) -> [SourceReference] {
    sources.map {
      SourceReference(recordID: $0.recordID, version: $0.version, quote: $0.quote,
        coordinate: $0.coordinate, sourceHash: $0.sourceHash, localOperation: $0.localOperation)
    }
  }
  var noteResearchAvailable: Bool {
    config?.capabilities.noteResearch == true && config?.capabilities.ai == true
      && config?.capabilities.sharedAgentConversation == true
  }
  var separateNoteResearchAvailable: Bool {
    noteResearchAvailable && config?.capabilities.noteResearchSessions == true
  }

  func restoredNoteResearch(scope: NoteResearchScope, epoch: UUID) -> NoteResearchSession? {
    guard connectionOwnerEpoch == epoch, var research = state?.noteResearchSession,
      research.keyword == scope.q else { return nil }
    if let savedScope = research.scope { return savedScope == scope ? research : nil }
    // Older saved sessions tracked only the keyword.
    guard scope.tag == nil, scope.capturedFrom == nil, scope.kind == nil else { return nil }
    research.scope = scope
    return research
  }

  func submitNoteResearch(_ research: NoteResearchSession, text: String, epoch: UUID) async throws -> NoteResearchSession {
    guard connectionOwnerEpoch == epoch, let client else { throw WorkspaceError.notAuthenticated }
    guard separateNoteResearchAvailable else { throw WorkspaceError.server("Notes research is unavailable on this service.") }
    guard aiProcessingAllowed else { throw WorkspaceError.server("Allow AI processing to ask Tormie about your notes.") }
    let scope = config?.capabilities.scopedNoteResearchSessions == true ? research.scope : nil
    let question = research.pending ?? .init(id: UUID(), text: text, scope: scope)
    guard !question.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty, question.text.utf8.count <= 256_000 else {
      throw WorkspaceError.server("Enter a question under 256 KB.")
    }

    var updated = research
    updated.pending = question
    try await persistNoteResearch(updated, epoch: epoch)
    do {
      if updated.conversationID == nil {
        updated.conversationID = try await client.createNoteResearchSession(id: updated.id).id
        try await persistNoteResearch(updated, epoch: epoch)
      }
      guard let conversationID = updated.conversationID else { throw WorkspaceError.invalidResponse }
      let response = try await client.sendNoteResearchQuestion(question, conversationID: conversationID)
      updated.runID = response.run?.id
      updated.pending = nil
      try await persistNoteResearch(updated, epoch: epoch)
      return updated
    } catch let error as ServiceRequestError where [400, 403, 404, 413, 422].contains(error.status) {
      // The service rejected the attempt. Allow editing with a new message key.
      // Keep the persisted key for transport failures and uncertain outcomes.
      updated.pending = nil
      try await persistNoteResearch(updated, epoch: epoch)
      throw error
    }
  }

  func noteResearchPage(_ research: NoteResearchSession, epoch: UUID) async throws -> MessagePage {
    guard connectionOwnerEpoch == epoch, let client,
      let conversationID = research.conversationID else { throw WorkspaceError.notAuthenticated }
    let page = try await client.messages(conversationID: conversationID)
    guard connectionOwnerEpoch == epoch else { throw CancellationError() }
    guard page.conversationID == conversationID,
      page.messages.allSatisfy({ $0.conversationID == conversationID }),
      (page.runs ?? []).allSatisfy({ $0.conversationID == conversationID }) else {
      throw WorkspaceError.invalidResponse
    }
    return page
  }

  func noteResearchRun(_ research: NoteResearchSession, epoch: UUID) async throws -> ServiceRun {
    guard connectionOwnerEpoch == epoch, let client, let conversationID = research.conversationID,
      let id = research.runID, UUID(uuidString: id) != nil else { throw WorkspaceError.notAuthenticated }
    let run = try await client.run(id)
    guard connectionOwnerEpoch == epoch else { throw CancellationError() }
    guard run.id == id, run.conversationID == conversationID else { throw WorkspaceError.invalidResponse }
    return run
  }

  private func persistNoteResearch(_ research: NoteResearchSession, epoch: UUID) async throws {
    guard connectionOwnerEpoch == epoch, !Task.isCancelled else { throw CancellationError() }
    let previous = state?.noteResearchSession
    state?.noteResearchSession = research
    do { try await persist() }
    catch {
      if connectionOwnerEpoch == epoch, state?.noteResearchSession == research { state?.noteResearchSession = previous }
      throw error
    }
    guard connectionOwnerEpoch == epoch, !Task.isCancelled else { throw CancellationError() }
  }

  private var noteEditAvailable: Bool {
    noteResearchAvailable && config?.capabilities.noteEditProposals == true
  }
  var noteEditDraftAvailable: Bool {
    hasCurrentComposer && noteEditAvailable && usesSharedConversation && selectedConversationAgentID == "tormie"
  }
  private static func noteEditRequestError(target: NoteEditTarget, text: String, sources: [SourceReference],
    hasAttachments: Bool) -> String? {
    guard Self.validMessageOnlyText(text) else { return "Enter a request for how to update this note." }
    guard !hasAttachments, sources.count == 1, let source = sources.first, target.matches(source) else {
      return "Keep the written note as the only reference for this update."
    }
    return nil
  }
  func draftNoteEdit(from source: SourceReference, epoch: UUID) throws {
    guard connectionOwnerEpoch == epoch else { throw WorkspaceError.notAuthenticated }
    let target = NoteEditTarget(recordID: source.recordID, version: source.version)
    guard noteEditDraftAvailable, UUID(uuidString: source.recordID) != nil, source.version > 0, target.matches(source) else {
      throw WorkspaceError.server("Open the current written note with Tormie in Main to draft an update.")
    }
    guard !savingMessage, !preparingChatMedia, !selectingMessages, messageDraft.isEmpty,
      chatMedia.isEmpty, noteEditTarget == nil,
      references.allSatisfy({ $0.citationKey == source.citationKey }), references.count <= 1 else {
      throw WorkspaceError.server("Finish or clear the current message draft before starting a note update.")
    }
    reference = source
    referenceRecordSnapshot = nil
    noteEditTarget = target
    includeTodayWithReference = false
    referenceSelectionRevision &+= 1
    messageDraft = "Draft updated wording for this note based on what we just found."
    scheduleChatDraftSave(immediate: true)
  }
  private func noteEditRecoveryDraft(_ id: UUID) -> QueuedMessage? {
    guard noteEditDraftAvailable else { return nil }
    return conversationUnsentMessageDrafts.first {
      $0.id == id && $0.noteEditTargetChanged == true && $0.agentID == "tormie"
        && $0.conversationID == selectedConversationID
    }
  }
  func reviewNoteEditRecovery(_ message: QueuedMessage, epoch: UUID) async throws -> SourceReference {
    guard connectionOwnerEpoch == epoch, let target = noteEditRecoveryDraft(message.id)?.noteEditTarget,
      let client else { throw WorkspaceError.notAuthenticated }
    let record = try await client.record(target.recordID).record
    try Task.checkCancellation()
    guard connectionOwnerEpoch == epoch, noteEditRecoveryDraft(message.id)?.noteEditTarget == target else {
      throw WorkspaceError.notAuthenticated
    }
    guard record.id.lowercased() == target.recordID.lowercased(), record.version > target.version,
      let source = record.noteEditSource else { throw WorkspaceError.server("The current written original is unavailable.") }
    return source
  }
  func useNoteEditRecoverySource(_ source: SourceReference, for message: QueuedMessage, epoch: UUID) async throws {
    guard connectionOwnerEpoch == epoch, let saved = noteEditRecoveryDraft(message.id), let previous = saved.noteEditTarget,
      let index = state?.messageDrafts?.firstIndex(where: { $0.id == saved.id }), !committingMessages.contains(saved.id)
    else { throw WorkspaceError.notAuthenticated }
    let target = NoteEditTarget(recordID: source.recordID, version: source.version)
    guard target.recordID.lowercased() == previous.recordID.lowercased(), target.version > previous.version, target.matches(source)
    else { throw WorkspaceError.server("Open the current written note before sending.") }
    committingMessages.insert(saved.id)
    defer { if connectionOwnerEpoch == epoch { committingMessages.remove(saved.id) } }
    state?.messageDrafts?[index].sources = [source]
    state?.messageDrafts?[index].noteEditTarget = target
    state?.messageDrafts?[index].noteEditTargetChanged = nil
    do { try await persist() } catch {
      if connectionOwnerEpoch == epoch, let index = state?.messageDrafts?.firstIndex(where: { $0.id == saved.id }) {
        state?.messageDrafts?[index].sources = saved.sources
        state?.messageDrafts?[index].noteEditTarget = previous
        state?.messageDrafts?[index].noteEditTargetChanged = true
      }
      throw error
    }
    guard connectionOwnerEpoch == epoch else { throw WorkspaceError.notAuthenticated }
  }
  func canReviewNoteEdit(_ message: ServiceMessage) -> Bool {
    config?.capabilities.noteEditProposals == true && usesSharedConversation && connectionOwnerEpoch != nil
      && message.role == "assistant" && (message.agentID == nil || message.agentID == "tormie")
      && message.noteEditProposal == true && message.conversationID == selectedConversationID
  }
  func reviewNoteEdit(_ message: ServiceMessage, epoch: UUID) async throws -> NoteEditProposal {
    guard connectionOwnerEpoch == epoch, canReviewNoteEdit(message), let client else { throw WorkspaceError.notAuthenticated }
    let proposal = try await client.noteEditProposal(messageID: message.id)
    try Task.checkCancellation()
    guard connectionOwnerEpoch == epoch, canReviewNoteEdit(message) else { throw WorkspaceError.notAuthenticated }
    return proposal
  }
  func saveNoteEdit(_ proposal: NoteEditProposal, for message: ServiceMessage, epoch: UUID) async throws -> ServiceRecord {
    guard connectionOwnerEpoch == epoch, canReviewNoteEdit(message), let owner = identity,
      let conversationID = message.conversationID, let client else { throw WorkspaceError.notAuthenticated }
    let record = try await client.applyNoteEdit(proposal, messageID: message.id, conversationID: conversationID)
    try Task.checkCancellation()
    guard connectionOwnerEpoch == epoch, hasCurrentConversationOwner(owner) else { throw WorkspaceError.notAuthenticated }
    try await applyRecords([record], accepting: { self.connectionOwnerEpoch == epoch && self.hasCurrentConversationOwner(owner) })
    guard connectionOwnerEpoch == epoch, hasCurrentConversationOwner(owner) else { throw WorkspaceError.notAuthenticated }
    try await persist()
    guard connectionOwnerEpoch == epoch, hasCurrentConversationOwner(owner) else { throw WorkspaceError.notAuthenticated }
    return record
  }

  func queueNoteSearchQuestion(_ text: String, epoch: UUID) async throws {
    guard connectionOwnerEpoch == epoch, hasCurrentComposer else { throw WorkspaceError.notAuthenticated }
    guard noteResearchAvailable else { throw WorkspaceError.server("Ask AI is unavailable on this service.") }
    guard aiProcessingAllowed else { throw WorkspaceError.server("Allow AI processing to ask Tormie about your notes.") }
    guard let conversationID = state?.sharedConversationID else {
      throw WorkspaceError.server("Wait for the conversation to sync, then try again.")
    }
    guard !conversationWaitingForReply, !savingMessage else {
      throw WorkspaceError.server("Wait for the current reply before sending another message.")
    }
    guard !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty, text.utf8.count <= 256_000 else {
      throw WorkspaceError.server("Enter a question under 256 KB.")
    }
    let item = QueuedMessage(text: text, sources: [], requestAI: true, createdAt: Self.timestamp(),
      agentID: "tormie", conversationID: conversationID, noteResearch: true)
    guard try await persistChatAdmission(item, generation: epoch) else { throw WorkspaceError.notAuthenticated }
    committingMessages.remove(item.id)
    Task { await flush() }
  }
  private func persistChatAdmission(_ item: QueuedMessage, generation stamp: UUID) async throws -> Bool {
    guard generation == stamp else { return false }
    try Task.checkCancellation()
    let prepared = item.messageOnlyText == nil ? nil : state?.messageDrafts?.first(where: { $0.id == item.id })
    committingMessages.insert(item.id)
    if prepared != nil { state?.messageDrafts?.removeAll { $0.id == item.id } }
    state?.pendingMessages.append(item)
    do { try await persist() } catch {
      if generation == stamp {
        state?.pendingMessages.removeAll { $0.id == item.id }
        if let prepared { state?.messageDrafts?.append(prepared) }
        committingMessages.remove(item.id)
      }
      throw WorkspaceError.storage
    }
    return generation == stamp
  }
  private func prepareMessageOnlyAdmission(_ item: QueuedMessage, generation stamp: UUID) async throws {
    guard let owner = state?.identity, let conversationID = item.conversationID else { throw WorkspaceError.notAuthenticated }
    let draftID = "conversation:" + conversationID
    let revision = fenceChatDraftWrites(owner: owner, agentID: draftID)
    var staged = item
    staged.messageOnlyPreparingAdmission = true
    staged.notBefore = nil
    committingMessages.insert(item.id)
    if state?.messageDrafts == nil { state?.messageDrafts = [] }
    state?.messageDrafts?.append(staged)
    do {
      try await persist()
      try await retireMessageOnlyComposer(item, owner: owner, stamp: stamp, revision: revision)
    } catch {
      if generation == stamp { committingMessages.remove(item.id) }
      throw error
    }
  }
  var firstOnboardingOriginal: ServiceRecord? {
    guard onboarding.isActive, onboarding.progress?.step == .connections,
      let id = onboarding.progress?.firstRecordID, !recordTrashTombstones.contains(id) else { return nil }
    return records.first { $0.id == id && $0.version == 1 }
      ?? (firstOnboardingOriginalSnapshot?.id == id ? firstOnboardingOriginalSnapshot : nil)
  }
  var onboardingOriginalRequestKey: String? {
    guard onboarding.isActive, onboarding.progress?.step == .connections, config?.capabilities.onboarding == true,
      let owner = identity, let id = onboarding.progress?.firstRecordID, !recordTrashTombstones.contains(id),
      firstOnboardingOriginal == nil else { return nil }
    return owner.storageKey + "|" + id
  }
  func loadFirstOnboardingOriginal() async {
    guard let key = onboardingOriginalRequestKey, let id = onboarding.progress?.firstRecordID,
      UUID(uuidString: id) != nil, let client else { return }
    let stamp = generation
    guard let response = try? await client.record(id, version: 1), !Task.isCancelled, generation == stamp,
      onboardingOriginalRequestKey == key, response.record.id == id, response.record.version == 1 else { return }
    firstOnboardingOriginalSnapshot = response.record
  }
  var firstRecordSuggestion: FirstRecordSuggestion? {
    guard selectedConversationAgentID == "tormie", selectedConversationCanReply,
      let original = firstOnboardingOriginal,
      let suggestion = FirstRecordSuggestion(record: original, firstRecordID: original.id),
      !pendingMessages.contains(where: { $0.id == suggestion.requestID }),
      !unsentMessageDrafts.contains(where: { $0.id == suggestion.requestID }),
      !messages.contains(where: { $0.id == suggestion.requestID.uuidString.lowercased() }) else { return nil }
    return suggestion
  }
  func generateFirstRecordSuggestion(_ suggestion: FirstRecordSuggestion) async {
    guard hasCurrentComposer, onboarding.page == 1, !onboarding.busy, !savingMessage,
      !conversationComposerBusy, !selectingMessages, !preparingChatMedia, conversationSendDisabledReason == nil,
      messageDraft.isEmpty, references.isEmpty, chatMedia.isEmpty,
      firstRecordSuggestion == suggestion else { return }
    guard aiProcessingAllowed else { requestedProcessingPrivacy = true; return }
    let stamp = generation
    let item = QueuedMessage(id: suggestion.requestID, text: suggestion.request, sources: [suggestion.source],
      requestAI: true, createdAt: Self.timestamp(), agentID: "tormie", conversationID: selectedConversationID)
    savingMessage = true
    do {
      guard try await persistChatAdmission(item, generation: stamp) else { return }
    } catch {
      guard generation == stamp else { return }
      savingMessage = false
      self.error = error.localizedDescription
      return
    }
    committingMessages.remove(item.id)
    savingMessage = false
    Task { await flush() }
    _ = await onboarding.finish(skipped: false)
  }
  private func localReminderCardStates() -> [[String: Any]] {
    #if os(iOS)
    guard let identity, let account = try? SystemCaptureAccount(origin: identity.origin, userID: identity.userID) else { return [] }
    var cards: [ReminderCard] = []
    for message in messages.reversed() {
      guard let list = message.reminderCards else { continue }
      for card in list {
        cards.append(card)
        if cards.count >= 8 { break }
      }
      if cards.count >= 8 { break }
    }
    guard !cards.isEmpty else { return [] }
    let formatter = ISO8601DateFormatter()
    formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    var states: [[String: Any]] = []
    for card in cards {
      guard let id = UUID(uuidString: card.id) else { continue }
      if let item = RecordReminders.shared.reminders.first(where: { $0.isScheduled(for: id, account: account, recordID: card.source.recordId, version: card.source.version) }) {
        states.append(["card_id": card.id, "state": "saved", "at": formatter.string(from: item.fireAt)])
      } else {
        let dismissed = UserDefaults.standard.bool(forKey: "tormie.reminder-card.dismissed." + account.key + "." + card.id)
        states.append(["card_id": card.id, "state": dismissed ? "dismissed" : "pending"])
      }
    }
    return states
    #else
    return []
    #endif
  }
  func sendMessage(undoWindow: TimeInterval? = nil, deliveryInBackground: Bool = false, messageOnly: Bool = false) async {
    updateConversationPresence()
    guard !savingMessage, !preparingChatMedia, canSendChat else { return }
    guard !messageOnly || canSendMessageOnly else { return }
    let text = messageDraft
    let selectedMedia = chatMedia
    savingMessage = true
    let stamp = generation
    let originalReferences = references
    let selectedReferences = selectedConversationAgentIsMac ? macTextReferences(originalReferences) : originalReferences
    let selectedRevision = referenceSelectionRevision
    let selectedAssets = selectedReferences.map { ($0, referenceAssets(for: $0)) }
    let shareImages = analyzeChatImages && config?.capabilities.vision == true && selectedMedia.contains( where: { $0.supportsPhotoUnderstanding })
    let wantsReply = shareImages || !selectedReferences.isEmpty || !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
      || selectedMedia.contains { !($0.transcript?.text ?? "").isEmpty || $0.transcribeOnSend == true }
    if wantsReply && selectedConversationCanReply && !aiProcessingAllowed { savingMessage=false;requestedProcessingPrivacy=true;return }
    let item = QueuedMessage(
      text: messageOnly ? "" : text, sources: selectedReferences, requestAI: wantsReply && selectedConversationCanReply,
      createdAt: Self.timestamp(), attachments: selectedMedia.isEmpty ? nil : selectedMedia, analyzeImages: shareImages,
      notBefore: undoWindow.map { _ in .distantFuture }, agentID: selectedConversationAgentID, conversationID: selectedConversationID,
      feedbackReplyID: selectedFeedbackReplyID,
      noteResearch: noteEditTarget != nil ? true : nil, noteEditTarget: noteEditTarget,
      referenceDay: includeTodayWithReference && canIncludeTodayWithReference ? ChatReferenceDay() : nil,
      messageOnlyText: messageOnly ? text : nil,
      messageOnlyAcceptWhileReplying: messageOnly ? continuousChatAvailable : nil,
      messageOnlyComposerDigest: messageOnly ? Self.chatDraftDigest(text) : nil)
    do {
      if messageOnly { try await prepareMessageOnlyAdmission(item, generation: stamp) }
      guard try await persistChatAdmission(item, generation: stamp) else { return }
    } catch {
      guard generation == stamp else { return }
      savingMessage = false
      self.error = error.localizedDescription
      return
    }
    if let undoWindow { armMessageWindow(item.id, generation: stamp, duration: undoWindow) }
    else { committingMessages.remove(item.id) }
    // Release local-save exclusion before network delivery; offline sync must not block a new draft.
    savingMessage = false
    for (source, assets) in selectedAssets where !assets.isEmpty { retainSentReferenceAssets(assets, for: source) }
    if messageDraft.utf8.elementsEqual(text.utf8) {
      feedbackReplyID = nil
      messageDraft = ""
      chatMedia.removeAll { media in selectedMedia.contains { $0.id == media.id } }
      analyzeChatImages = false
    }
    scheduleChatDraftSave(immediate: true)
    if referenceSelectionRevision == selectedRevision, references == originalReferences {
      clearReference()
    }
    notice = nil
    scheduleChatDraftSave(immediate: true)
    if deliveryInBackground { Task { await flush() } }
    else { await flush() }
  }
  // A chosen reply is the reader's own message. Keep the typed draft,
  // references and attachments exactly where they are.
  func sendReplyOption(_ text: String) async -> Bool {
    updateConversationPresence()
    let words = text.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !savingMessage, !preparingChatMedia, hasCurrentComposer, usesSharedConversation,
      selectedConversationAgentID == "tormie", selectedConversationCanReply,
      !conversationWaitingForReply, conversationActiveRuns.isEmpty, pendingMessages.isEmpty,
      text.utf8.count <= 256_000, !words.isEmpty else { return false }
    guard aiProcessingAllowed else { requestedProcessingPrivacy = true; return false }
    let stamp = generation
    let item = QueuedMessage(text: text, sources: [], requestAI: true, createdAt: Self.timestamp(),
      agentID: selectedConversationAgentID, conversationID: selectedConversationID)
    savingMessage = true
    do {
      guard try await persistChatAdmission(item, generation: stamp) else { savingMessage = false; return false }
    } catch {
      guard generation == stamp else { return false }
      savingMessage = false
      self.error = error.localizedDescription
      return false
    }
    committingMessages.remove(item.id)
    savingMessage = false
    notice = nil
    Task { await flush() }
    return true
  }
  func hasLaterUserMessage(after message: ServiceMessage) -> Bool {
    guard let index = messages.firstIndex(where: { $0.id == message.id }) else { return false }
    return messages[(index + 1)...].contains { $0.role == "user" }
  }
  func canKeepVoiceMessage(_ message: QueuedMessage) -> Bool {
    message.wireBody == nil && message.messageOnlyText == nil && message.messageOnlyDeliveryAttempted != true
      && messageBelongsToSelection(message) && !committingMessages.contains(message.id)
      && !withdrawingVoiceRoutes.contains(chatDeliveryRoute(message))
      && message.attachments?.contains(where: { $0.kind == "audio" }) == true
  }

  enum VoiceDraftMove: Equatable { case saved(UUID), tooLate, failed }
  func keepVoiceMessage(_ id: UUID) async -> VoiceDraftMove {
    guard let owner = state?.identity, hasCurrentConversationOwner(owner),
      let index = pendingMessages.firstIndex(where: { $0.id == id }) else { return .tooLate }
    let message = pendingMessages[index]
    guard canKeepVoiceMessage(message) else { return .tooLate }
    let route = chatDeliveryRoute(message), stamp = generation, token = UUID()
    let predecessors = Set(pendingMessages.prefix(index).map(\.id))
    // No message body was frozen, so nothing can have been POSTed to Chat.
    // Earlier original uploads and speech admission are separate operations.
    // A new local message ID prevents a late result from finding a subsequent
    // explicit resend. Keep each original's stable idempotency key and bytes.
    var draft = message
    draft.id = UUID(); draft.notBefore = nil
    for i in (message.attachments ?? []).indices where message.attachments?[i].kind == "audio" {
      draft.attachments?[i].transcribeOnSend = false
      draft.attachments?[i].voiceJobID = nil
    }
    holdingVoiceMessages.insert(id); withdrawingVoiceRoutes.insert(route)
    provisionalVoiceDrafts.insert(draft.id)
    committingMessages.insert(draft.id)
    let decision = UncommittedWorkspaceDecision.unsentVoice(message: message, replacement: draft.id, predecessors: predecessors)
    diskDecisions[token] = decision
    defer {
      if stamp == generation {
        diskDecisions[token] = nil
        committingMessages.remove(draft.id)
        withdrawingVoiceRoutes.remove(route)
        provisionalVoiceDrafts.remove(draft.id)
        scheduleCaptureDelivery()
      }
    }
    state?.pendingMessages.remove(at: index)
    state?.messageDrafts = unsentMessageDrafts + [draft]
    do { try await persist(confirming: token) } catch {
      if stamp == generation, state?.identity == owner {
        if var restored = state {
          decision.restorePrevious(in: &restored)
          state = restored
        }
        // Keep this process paused until a deliberate retry. Do not report
        // success: the last durable snapshot may still contain the message.
        deliveryFailures[id] = "The move to drafts couldn’t be saved. Sending is paused here. Try again before closing the app."
      }
      return .failed
    }
    guard generation == stamp, state?.identity == owner else { return .failed }
    holdingVoiceMessages.remove(id)
    deliveryFailures[id] = nil
    deliveryPass?.retry(route)
    return .saved(draft.id)
  }

  func undoMessage(_ id: UUID, at now: Date = Date()) async -> QueuedMessage? {
    guard let message = pendingMessages.first(where: { $0.id == id }), message.canUndo(at: now) else { return nil }
    let stamp = generation
    state?.pendingMessages.removeAll { $0.id == id }
    let restoredDrafts = unsentMessageDrafts + [message]
    state?.messageDrafts = restoredDrafts
    do { try await persist() } catch {
      if stamp == generation {
        state?.messageDrafts?.removeAll { $0.id == id }
        state?.pendingMessages.append(message)
        self.error = "Undo couldn’t be saved. Your message is still waiting to send."
        scheduleCaptureDelivery()
      }
      return nil
    }
    guard stamp == generation else { return nil }
    scheduleCaptureDelivery()
    return message
  }
  func resendMessage(_ draft: QueuedMessage, text: String) async -> Bool {
    updateConversationPresence()
    guard hasCurrentComposer, let owner = state?.identity, let saved = conversationUnsentMessageDrafts.first(where: { $0.id == draft.id }),
      messageRecoveryDisabledReason(saved, text: text) == nil,
      text.utf8.count <= 256_000, (saved.attachments ?? []).allSatisfy({ $0.owner == owner }),
      (saved.attachments ?? []).allSatisfy({ ($0.transcript?.text.utf8.count ?? 0) <= 256_000 }),
      !committingMessages.contains(draft.id), !pendingMessages.contains(where: { $0.id == draft.id }), !messages.contains(where: { $0.id == draft.id.uuidString.lowercased() }) else { return false }
    let stamp = generation
    var message = saved
    let wantsReply = message.analyzeImages == true || !message.sources.isEmpty
      || !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
      || (message.attachments ?? []).contains { !($0.transcript?.text ?? "").isEmpty }
    let isNoteResearch = saved.noteResearch == true
    if isNoteResearch && !wantsReply { return false }
    let requestAI = isNoteResearch || (wantsReply && selectedConversationCanReply)
    if requestAI && !aiProcessingAllowed { requestedProcessingPrivacy = true; return false }
    if selectedConversationAgentIsMac && !isNoteResearch {
      guard (message.attachments ?? []).isEmpty, message.analyzeImages != true else { return false }
      message.sources = macTextReferences(message.sources)
    }
    committingMessages.insert(draft.id)
    var stagedCopies: [ChatMediaDraft] = []
    do {
      if message.messageOnlyText != nil {
        // A previous activation may have stopped before the ordinary draft
        // was retired. Re-establish durable recovery before trying again.
        if message.messageOnlyPreparingAdmission == true { try await persist() }
        try await retireMessageOnlyComposer(message, owner: owner, stamp: stamp)
      }
      for index in (message.attachments ?? []).indices {
        let media = message.attachments![index]
        // Sending a reviewed draft is a fresh choice. It no longer depends
        // on the job that stopped the original automatic delivery.
        if media.transcribeOnSend != true { message.attachments?[index].voiceJobID = nil }
        guard media.source == nil, media.transcript?.provider.hasSuffix("-edited") == true else { continue }
        let file = try await chatFiles.url(media, owner: owner)
        var copy = try await chatFiles.stage(file, owner: owner, mime: media.mime, createdAt: media.createdAt, timezone: media.timezone)
        stagedCopies.append(copy)
        guard stamp == generation, state?.identity == owner else {
          await releaseUnreferencedCopies(stagedCopies, owner: owner); return false
        }
        copy.transcript = media.transcript
        message.attachments![index] = copy
      }
    } catch {
      committingMessages.remove(draft.id)
      if stamp == generation {
        self.error = message.messageOnlyText == nil ? "The corrected transcript couldn’t be prepared. Its original and draft remain here."
          : "This message couldn’t be prepared. The restricted draft is still here."
      }
      await releaseUnreferencedCopies(stagedCopies, owner: owner)
      return false
    }
    guard stamp == generation, state?.identity == owner else { return false }
    message.displayText = text; message.wireBody = nil; message.notBefore = nil
    message.messageOnlyPreparingAdmission = nil
    message.requestAI = requestAI
    message.referenceDay = saved.referenceDay != nil && requestAI && !selectedConversationAgentIsMac
      && config?.capabilities.referenceDayContext == true ? ChatReferenceDay() : nil
    committingMessages.insert(draft.id)
    state?.pendingMessages.append(message)
    state?.messageDrafts?.removeAll { $0.id == draft.id }
    do { try await persist() } catch {
      if stamp == generation {
        state?.pendingMessages.removeAll { $0.id == draft.id }
        committingMessages.remove(draft.id)
        let restoredDrafts = unsentMessageDrafts + [saved]
        state?.messageDrafts = restoredDrafts
        self.error = "Your message draft couldn’t be saved. Keep it open and try again."
      }
      await releaseUnreferencedCopies(stagedCopies, owner: owner)
      return false
    }
    guard stamp == generation else { return false }
    committingMessages.remove(draft.id)
    Task { await flush() }
    return true
  }
  private func releaseUnreferencedCopies(_ copies: [ChatMediaDraft], owner: WorkspaceIdentity) async {
    guard !copies.isEmpty else { return }
    // A filesystem error may happen after an atomic write. Read back the actual
    // journal before reclaiming, and retain bytes when that read is uncertain.
    let saved: CachedWorkspace?
    do { saved = try await cache.load(identity: owner) } catch { return }
    let messages = (saved?.pendingMessages ?? []) + (saved?.messageDrafts ?? [])
    let captures = (saved?.pending.items ?? []) + (saved?.mediaDrafts ?? [])
    let retained = Set(messages.flatMap { $0.attachments ?? [] }.map(\.id) + captures.flatMap(\.retainedMedia).map(\.id))
    for copy in copies where !retained.contains(copy.id) {
      if state?.identity == owner, retainsLocalMedia(copy.id) { continue }
      try? await chatFiles.remove(copy, owner: owner)
    }
  }
  func flush() async {
    await DeliveryPass.wait(for: startDelivery())
  }

  private func startDelivery(only requested: DeliveryLane? = nil) -> [DeliveryPass.Work] {
    guard let client, let owner = state?.identity, hasCurrentConversationOwner(owner),
      !Task.isCancelled, !syncing || deliveryPass != nil else { return [] }
    let stamp = generation
    if deliveryPass == nil { deliveryPass = DeliveryPass(captures: pending); syncing = true }
    if let requested {
      let started = startLanes([requested], client: client, owner: owner, generation: stamp)
      finishPassIfIdle()
      return started
    }
    // A crash between the original journal and receipt activation leaves an
    // unarmed legacy sentinel. Recover its original delivery deadline.
    for capture in pending where capture.notBefore == .distantFuture && !committingCaptures.contains(capture.id) {
      committingCaptures.insert(capture.id); armCaptureWindow(capture.id, generation: stamp)
    }
    for message in pendingMessages where message.notBefore == .distantFuture && !committingMessages.contains(message.id) {
      committingMessages.insert(message.id); armMessageWindow(message.id, generation: stamp)
    }
    resumeCardDeliveries()
    var lanes: [DeliveryLane] = []
    for lane in [DeliveryLane.text, .media] {
      if let head = nextCapture(lane), !committingCaptures.contains(head.id),
        head.undoDeadline.map({ $0 <= Date() }) ?? true { lanes.append(lane) }
    }
    if nextVoiceAdmission != nil || !pendingVoiceFeedback.isEmpty {
      lanes.append(.voice)
    }
    if !recordFeedbackQueue.isEmpty || !recordFeedbackWork.isEmpty { lanes.append(.feedback) }
    lanes += readyChatRoutes()
    let started = startLanes(lanes, client: client, owner: owner, generation: stamp)
    finishPassIfIdle()
    return started
  }

  private func startLanes(_ lanes: [DeliveryLane], client: ServiceClient, owner: WorkspaceIdentity,
    generation stamp: UUID) -> [DeliveryPass.Work] {
    deliveryPass?.start(lanes) { [self] lane, released in
      await drainLane(lane, client: client, owner: owner, generation: stamp, released: &released)
    } onIdle: { [self] in
      if generation == stamp { finishPassIfIdle() }
    } ?? []
  }

  private struct DeliveryAttempt {
    let id: UUID
    let path: UUID
  }
  private func drainLane(_ lane: DeliveryLane, client: ServiceClient, owner: WorkspaceIdentity,
    generation stamp: UUID, released: inout [DeliveryPass.Work]) async {
    var usedRecovery: UUID?
    while generation == stamp, hasCurrentConversationOwner(owner), deliveryPass?.stopped == false, !Task.isCancelled {
      var attempt: DeliveryAttempt?
      do {
        if recordingOnly && lane != .media && lane != .voice { return }
        switch lane {
        case .primary, .conversation:
          await flushChatRoute(lane, client: client, owner: owner, generation: stamp)
        case .voice:
          try await flushVoiceAdmissions(client: client, generation: stamp, attempt: &attempt)
          if recordingOnly { return }
          guard stamp == generation, !Task.isCancelled else { return }
          let wasDrained = recoveryHead(.voice) == nil
          await flushVoiceFeedback(client: client, generation: stamp)
          // An explicit request or new upload can join during feedback.
          if wasDrained, recoveryHead(.voice) != nil { continue }
        case .feedback:
          await flushRecordFeedback(client: client, generation: stamp)
        case .text, .media:
          try await flushCaptures(lane, client: client, owner: owner, generation: stamp, released: &released, attempt: &attempt)
        }
        return
      } catch {
        guard stamp == generation, !Task.isCancelled, !(error is CancellationError) else { return }
        // A path can recover while the old request is still holding its lane.
        // Consume at most one such wake-up, only for the same failed receipt.
        if let attempt, attempt.path != pathRecovery, usedRecovery != pathRecovery,
          !syncPaused || (recordingOnly && recordingWindow != nil),
          availableNetworkPath == true, attempt.id == recoveryHead(lane), Self.canResumeAfterReconnect(error) {
          usedRecovery = pathRecovery
          continue
        }
        recordDeliveryIssue(error, lane: lane, attempted: attempt?.id)
        return
      }
    }
  }

  private func recoveryHead(_ lane: DeliveryLane) -> UUID? {
    switch lane {
    case .text, .media: nextCapture(lane)?.id
    case .voice: nextVoiceAdmission?.id
    default: nil
    }
  }
  private static func canResumeAfterReconnect(_ error: Error) -> Bool {
    if let error = error as? ServiceRequestError {
      return error.retryAfter == nil && (error.status == 408 || (500...599).contains(error.status))
    }
    guard let error = error as? URLError else { return false }
    return [.notConnectedToInternet, .networkConnectionLost, .timedOut, .cannotFindHost,
      .cannotConnectToHost, .dnsLookupFailed, .dataNotAllowed].contains(error.code)
  }

  private func recordDeliveryIssue(_ error: Error, lane: DeliveryLane, attempted: UUID? = nil) {
    syncDeliveryIssue = friendly(error)
    // An endpoint's 5xx is not evidence that the account lost authority.
    let endpointFailure = (error as? ServiceRequestError).map { $0.status >= 500 } ?? false
    let recoverable = Self.canResumeAfterReconnect(error)
    deliveryPass?.fail(lane, reportIssue: true,
      stopAll: !recoverable && !endpointFailure && Self.isAccountWideDeliveryFailure(error),
      reconnectHead: recoverable && attempted == recoveryHead(lane) ? attempted : nil)
  }

  private func nextCapture(_ lane: DeliveryLane) -> QueuedCapture? {
    if let waiting = captureCooldowns.active(lane) { return waiting }
    if let deliveryPass {
      return deliveryPass.captureHead(lane, in: pending, foreground: !syncPaused)
    }
    return pending.first { !$0.isHeldVoiceDraft && $0.syncBlocked != true && DeliveryLane.capture($0) == lane }
  }

  private func flushCaptures(_ lane: DeliveryLane, client: ServiceClient, owner: WorkspaceIdentity,
    generation stamp: UUID, released: inout [DeliveryPass.Work], attempt: inout DeliveryAttempt?) async throws {
    while stamp == generation, hasCurrentConversationOwner(owner), deliveryPass?.stopped == false,
      !Task.isCancelled, var capture = nextCapture(lane) {
      guard mayDeliverCapture(capture.id) else { return }
      if committingCaptures.contains(capture.id) { break }
      if let deadline = capture.undoDeadline, Date() < deadline { break }
      if let deadline = capture.retryDeadline, Date() < deadline { break }
      let id = capture.id
      attempt = DeliveryAttempt(id: id, path: pathRecovery)
      deliveryPass?.activeCaptures[id] = lastCaptureFailure[id] == .connection ? .reconnect : .ordinary
      defer {
        if stamp == generation {
          deliveryPass?.activeCaptures[id] = nil
          captureDeliveryStages[id] = nil
          deliveryPass?.awaitingReceipt.remove(id)
        }
      }
      deliveryFailures[capture.id] = nil
      lastCaptureAttempt[id] = Date()
      lastCaptureFailure[id] = nil
      do {
        var sharedVoiceAdmission = false
        if var media = capture.localMedia {
          guard let owner = state?.identity, media.owner == owner else { throw ChatMediaError.wrongOwner }
          let needsUpload = capture.asset == nil
          if needsUpload {
            captureDeliveryStages[capture.id] = .uploading
            let bytes: Data
            do { bytes = try await chatFiles.bytes(media, owner: owner) }
            catch where media.kind == "audio" && !(error is CancellationError) {
              throw RecordingReadFailure(mediaID: media.id)
            }
            if media.kind == "image" { try await chatFiles.retainRecordPhoto(media, owner: owner) }
            guard stamp == generation else { return }
            if media.kind == "audio", pending.contains(where: { $0.id == id && $0.isHeldVoiceDraft }) { continue }
            guard mayDeliverCapture(id) else { return }
            let asset = try await client.upload(data: bytes, filename: media.filename, contentType: media.mime, sha256: media.sha256, id: media.id)
            guard stamp == generation else { return }
            // A file transport can finish after a person returns this row
            // to Draft. Do not advance to speech or note creation. A manual
            // resume can reconcile the same stable upload identity.
            if media.kind == "audio", pending.contains(where: { $0.id == id && $0.isHeldVoiceDraft }) { continue }
            media.asset = asset; capture.asset = asset; capture.localMedia = media
          } else if media.kind == "image" {
            // An older checkpoint may have uploaded before local retention
            // was introduced. Its acknowledged original can still deliver.
            try? await chatFiles.retainRecordPhoto(media, owner: owner)
            guard stamp == generation else { return }
          }
          // Persist before discovery or recognition. A failed disk write may
          // leave an in-memory receipt, so recheck on an unfrozen voice retry.
          if (needsUpload && (media.kind == "audio" || media.kind == "video" || capture.additionalMedia?.isEmpty == false))
            || (media.transcribeOnSend == true && capture.frozenBody == nil) {
            try await checkpointUploadedCapture(capture)
            guard stamp == generation else { return }
          }
          guard mayDeliverCapture(id) else { return }
          if media.transcribeOnSend == true {
            let attached = capture.recordedWhileWriting == true
            let knownJobs = !attached && state?.lastVerifiedSharedVoiceJobs == true
            if capture.frozenBody == nil, config == nil, !knownJobs {
              await discoverConfiguration()
              guard stamp == generation, mayDeliverCapture(id) else { return }
            }
            // Legacy recognition clears transcribeOnSend before freezing.
            // An already frozen original still carrying that choice owns a
            // separate admission, even during a service downgrade.
            // Older shared services derive even a deliberately empty body
            // from speech. Prepare a separate transcript before creation there.
            sharedVoiceAdmission = capture.frozenBody != nil ||
              (config?.capabilities.supportsVoiceJob(forAttachment: attached) ?? knownJobs)
            if capture.frozenBody == nil, config == nil, !sharedVoiceAdmission {
              throw WorkspaceError.server("The recording is saved here. Try syncing again to finish transcription.")
            }
          }
          if media.transcribeOnSend == true, capture.frozenBody == nil, !sharedVoiceAdmission {
            captureDeliveryStages[capture.id] = .transcribing
            media = try await prepareVoiceTranscript(media, client: client, captureID: id)
            guard stamp == generation, state?.identity == owner else { return }
            // A caption can arrive during upload or recognition. Resolve the
            // writer after the last suspension, before freezing the original.
            guard let current = pending.first(where: { $0.id == capture.id }) else { return }
            capture.textRevisions = current.textRevisions
            let slot = RecordEditDraft.Slot(owner: owner, recordID: capture.recordID, field: .body)
            capture.acceptRecognition(media, writingCaption: openEditors[slot.key] != nil)
          }
        }
        for (index, var original) in (capture.additionalMedia ?? []).enumerated() {
          guard let owner = state?.identity, original.owner == owner, original.kind == "image" else { throw ChatMediaError.wrongOwner }
          guard original.asset == nil else { continue }
          captureDeliveryStages[capture.id] = .uploading
          let bytes = try await chatFiles.bytes(original, owner: owner)
          try await chatFiles.retainRecordPhoto(original, owner: owner)
          guard stamp == generation else { return }
          guard mayDeliverCapture(id) else { return }
          original.asset = try await client.upload(data: bytes, filename: original.filename,
            contentType: original.mime, sha256: original.sha256, id: original.id)
          guard stamp == generation else { return }
          capture.additionalMedia?[index] = original
          // Reuse committed receipts if another original fails or the app restarts.
          try await checkpointUploadedCapture(capture)
          guard stamp == generation else { return }
        }
        guard mayDeliverCapture(id) else { return }
        if capture.route == .resolve {
          if config == nil { await discoverConfiguration() }
          guard stamp == generation else { return }
          guard let config else { throw WorkspaceError.server("This note is saved here. Try syncing again when the service is available.") }
          capture.route = config.capabilities.sharedLibrary == true ? .library : .records
        }
        let original: ServiceRecord
        if let acknowledged = capture.acknowledgedOriginal {
          original = acknowledged
        } else {
          // Freeze the original, route and bytes before a retry can lose its receipt.
          if capture.frozenBody == nil { capture.frozenBody = try client.captureBody(capture) }
          try await checkpointUploadedCapture(capture)
          guard stamp == generation, mayDeliverCapture(id) else { return }
          captureDeliveryStages[capture.id] = .sending
          original = try await client.create(capture, frozenBody: capture.frozenBody).record
        }
        guard stamp == generation else { return }
        guard original.id == capture.recordID else { throw WorkspaceError.invalidResponse }
        if capture.acknowledgedOriginal == nil, original.version == 1 {
          confirmLocalQuote(capture.id, text: capture.text, record: original)
        }
        guard let completed = try await finishCaptureRevisions(original, for: capture.id,
          lane: lane, client: client, generation: stamp) else {
          // An edit added files while a text request was already in flight.
          // Release the text lane and replay the unchanged receipt on media.
          guard generation == stamp, lane == .text, !committingCaptures.contains(id),
            let current = pending.first(where: { $0.id == id }), DeliveryLane.capture(current) == .media else { return }
          released += startLanes([.media], client: client, owner: owner, generation: stamp)
          continue
        }
        let savedRecord = completed.record
        guard stamp == generation, !committingCaptures.contains(capture.id) else { return }
        guard let acknowledgedIndex = state?.pending.items.firstIndex(where: { $0.id == capture.id }) else { throw CancellationError() }
        capture.textRevisions = state?.pending.items[acknowledgedIndex].textRevisions
        guard capture.textRevisions?.last?.id == completed.lastRevision else { continue }
        // The original and its follow-up work share one local checkpoint.
        // Keep the exact earlier requests in case only this write fails.
        let priorVoice = sharedVoiceAdmission ? pendingVoiceTranscriptions.filter {
          $0.recordID == savedRecord.id && $0.expectedVersion == savedRecord.version
        } : []
        let priorVoiceFeedback = pendingVoiceFeedback.first { $0.id == capture.id }
        let priorFeedback = state?.recordFeedbackQueue?[savedRecord.id]
        let priorAudio = state?.savedNoteAudio?[savedRecord.id]
        let location = capture.localMedia.flatMap { media in
          savedRecord.assets?.first(where: { $0.id == media.asset?.id }).flatMap { asset in
            SavedNoteAudioLocation(media: media, asset: asset, owner: owner)
          }
        }
        if let location, !recordTrashTombstones.contains(savedRecord.id) {
          if state?.savedNoteAudio == nil { state?.savedNoteAudio = [:] }
          state?.savedNoteAudio?[savedRecord.id] = location
        }
        // A later edit is never a new capture event. It must not schedule
        // another reply or leave a permanently rejected note.created request.
        let newNoteFeedback = capture.requestsCaptureFeedback && savedRecord.version == 1 &&
          capture.textRevisions?.isEmpty != false
        if sharedVoiceAdmission {
          guard let selectedAssetID = capture.asset?.id else { throw WorkspaceError.invalidResponse }
          enqueueVoiceAdmission(savedRecord, assetID: selectedAssetID, id: capture.localMedia!.id,
            writingAttachment: capture.recordedWhileWriting == true)
          if newNoteFeedback {
            if state?.pendingVoiceFeedback == nil { state?.pendingVoiceFeedback = [] }
            if state?.pendingVoiceFeedback?.contains(where: { $0.id == capture.id }) != true {
              state?.pendingVoiceFeedback?.append(.init(id: capture.id, recordID: savedRecord.id,
                expectedVersion: savedRecord.version, includeTranscript: true))
            }
          }
        }
        let feedbackRequested = !sharedVoiceAdmission && newNoteFeedback &&
          (capture.kind != "audio" || !savedRecord.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
        let tracksReply = feedbackRequested && config?.capabilities.recordActivity == true
        if tracksReply { enqueueRecordFeedback(savedRecord, id: capture.id, captureEvent: true) }
        let stagedFeedback = state?.recordFeedbackQueue?[savedRecord.id]
        deliveryPass?.awaitingReceipt.insert(capture.id)
        state?.pending.items.remove(at: acknowledgedIndex)
        do { try await persist() } catch {
          if generation == stamp, !pending.contains(where: { $0.id == capture.id }) {
            let restoreIndex = min(acknowledgedIndex, pending.count)
            state?.pending.items.insert(capture, at: restoreIndex)
            if let location, state?.savedNoteAudio?[savedRecord.id] == location {
              state?.savedNoteAudio?[savedRecord.id] = priorAudio
            }
            // Do not erase a concurrent manual request, another capture's
            // work, or a later decision to retire this recording.
            if sharedVoiceAdmission, let mediaID = capture.localMedia?.id,
              let index = state?.pendingTranscriptions?.firstIndex(where: {
                $0.id == mediaID && $0.recordID == savedRecord.id && $0.expectedVersion == savedRecord.version &&
                  $0.blocked != true && $0.expectedUpdatedAt == savedRecord.updatedAt
              }), !priorVoice.contains(where: { $0.id == mediaID && $0.blocked != true }) {
              state?.pendingTranscriptions?.replaceSubrange(index...index, with: priorVoice)
            }
            if sharedVoiceAdmission, priorVoiceFeedback == nil {
              state?.pendingVoiceFeedback?.removeAll { $0.id == capture.id && $0.jobID == nil && $0.recordID == savedRecord.id }
            }
            if tracksReply, stagedFeedback?.id == capture.id,
              state?.recordFeedbackQueue?[savedRecord.id] == stagedFeedback {
              state?.recordFeedbackQueue?[savedRecord.id] = priorFeedback
            }
          }
          throw error
        }
        guard stamp == generation else { return }
        deliveryPass?.awaitingReceipt.remove(capture.id)
        deliveryPass?.savedCapture(id, lane: lane, in: pending, committing: committingCaptures)
        lastCaptureAttempt[id] = nil
        lastCaptureFailure[id] = nil
        if recordingOnly {
          if sharedVoiceAdmission, let window = recordingWindow, nextVoiceAdmission?.id == window.media {
            released += startLanes([.voice], client: client, owner: owner, generation: stamp)
          }
        } else {
          var ready = readyChatRoutes()
          if sharedVoiceAdmission { ready.append(.voice) }
          if tracksReply {
            // The feedback lane can outlive this original's acknowledgement.
            // Keep its recovery window until the handed-off request settles.
            deliveryPass?.handingOffFeedback(for: id)
            ready.append(.feedback)
          }
          released += startLanes(ready, client: client, owner: owner, generation: stamp)
        }
        deliveryFailures[capture.id] = nil
        if !capture.revisionMedia.isEmpty {
          await releaseUnreferencedCopies(capture.revisionMedia, owner: owner)
          guard stamp == generation else { return }
        }
        if let media = capture.localMedia, let owner = state?.identity {
          if let id = media.recordingID { try? AudioDraftStore().confirmLinked(identity: owner, id: id, recordID: savedRecord.id) }
          if let id = media.videoDiaryID { try? await VideoDiaryStore.shared.confirmQueued(id, recordID: savedRecord.id, owner: owner) }
          guard stamp == generation else { return }
          // The outbox copy is retained after acknowledgement for local recovery;
          // it is never removed by a failed network or metadata checkpoint.
        }
        notice = "Saved and synced."
        if capture.acknowledgedOriginal == nil { await onboarding.recordSaved(savedRecord.id) }
        guard stamp == generation else { return }
        if !recordingOnly, feedbackRequested, !tracksReply, config?.capabilities.ai == true {
          do {
            let run = try await client.feedback(savedRecord, idempotency: capture.id, captureEvent: true)
            guard stamp == generation else { return }
            watch(run)
          } catch {
            self.error = "Record synced. AI feedback did not start. You can request it later."
          }
        }
      } catch {
        guard stamp == generation, !Task.isCancelled else { return }
        if pending.contains(where: { $0.id == id && $0.isHeldVoiceDraft }) { continue }
        // A transfer timeout need not mean the whole media endpoint is
        // unavailable. A 503, rate limit, or authority failure never yields.
        let missingOriginal = pending.first(where: { $0.id == id })?.originalUnavailable == true
        guard missingOriginal || Self.isIndependentCaptureFailure(error) else {
          if pending.contains(where: { $0.id == id }) { lastCaptureFailure[id] = CaptureWaitReason(error) }
          if let deadline = (error as? ServiceRequestError)?.retryAfter,
            let index = state?.pending.items.firstIndex(where: { $0.id == id }) {
            state?.pending.items[index].retryAfter = deadline
            try await persist()
            guard generation == stamp else { throw CancellationError() }
          }
          let timedOut = (error as? URLError)?.code == .timedOut ||
            (error as? ServiceRequestError).map { [408, 504].contains($0.status) } == true
          if timedOut, lane == .media, captureDeliveryStages[id] == .uploading,
            availableNetworkPath != false,
            pending.contains(where: { $0.id != id && $0.syncBlocked != true && DeliveryLane.capture($0) == .media }),
            deliveryPass?.deferUpload(id) == true {
            syncDeliveryIssue = friendly(error)
            continue
          }
          throw error
        }
        deliveryFailures[capture.id] = friendly(error)
        if let index = state?.pending.items.firstIndex(where: { $0.id == capture.id }) {
          state?.pending.items[index].syncBlocked = true
          state?.pending.items[index].exceededServiceLimit = (error as? ServiceRequestError)?.status == 413 ? true : nil
          state?.pending.items[index].unreadableRecordingID = (error as? RecordingReadFailure)?.mediaID
          try await persist()
          guard stamp == generation else { return }
          if !recordingOnly {
            released += startLanes(readyChatRoutes(), client: client, owner: owner, generation: stamp)
          }
        }
      }
    }
  }
  private func retireDeliveryPass() {
    deliveryPass?.cancel()
    deliveryPass = nil
    messageDeliveryStages = [:]
    captureDeliveryStages = [:]
    syncing = false
  }
  private func chatDeliveryRoute(_ item: QueuedMessage) -> DeliveryLane {
    // Requests without an explicit conversation still use the account's Main
    // timeline. Keep those requests in the primary lane even after it resolves.
    guard let id = item.conversationID, id != state?.primaryConversationID, id != state?.sharedConversationID else { return .primary }
    return .conversation(id.lowercased())
  }
  private func chatHeadReady(_ item: QueuedMessage, on route: DeliveryLane) -> Bool {
    guard !holdingVoiceMessages.contains(item.id), !withdrawingVoiceRoutes.contains(route) else { return false }
    if !continuousChatAvailable, route == .primary, let shared = state?.sharedConversationID,
      activeRuns.contains(where: { runConversationIDs[$0] == shared }) { return false }
    return DeliveryLane.canSend(item, now: Date(), committing: committingMessages, pending: pending,
      awaitingReceipt: (deliveryPass?.awaitingReceipt ?? []).union(committingCaptures))
  }
  private func readyChatRoutes() -> [DeliveryLane] {
    var seen: Set<DeliveryLane> = []
    var routes: [DeliveryLane] = []
    for item in pendingMessages {
      let route = chatDeliveryRoute(item)
      if seen.insert(route).inserted, chatHeadReady(item, on: route) { routes.append(route) }
    }
    return routes
  }
  private func flushChatRoute(_ route: DeliveryLane, client: ServiceClient, owner: WorkspaceIdentity, generation stamp: UUID) async {
    while !recordingOnly, generation == stamp, hasCurrentConversationOwner(owner), deliveryPass?.stopped == false, !Task.isCancelled,
      let item = pendingMessages.first(where: { chatDeliveryRoute($0) == route }), chatHeadReady(item, on: route) {
      defer { if generation == stamp { messageDeliveryStages[item.id] = nil } }
      do {
        do {
          try await deliverMessage(item, client: client, generation: stamp)
        } catch let review as LocalQuoteReview {
          // A previous POST may have succeeded before its response was lost.
          // Do not turn an unknown send into an editable draft under the same
          // key. Only a typed absence from this owner's message endpoint lets
          // recovery proceed; transport and authorization errors keep it frozen.
          if item.wireBody != nil {
            do {
              let accepted = try await client.inspectedMessage(item.id.uuidString.lowercased())
              guard accepted.role == "user" else { throw WorkspaceError.invalidResponse }
              try await acceptChatReceipt(SendResponse(message: accepted, run: nil),
                for: item, owner: owner, generation: stamp)
              continue
            } catch let failure as ServiceRequestError where failure.status == 404 &&
                failure.code == "not_found" && failure.message == "Message not found." {
              try Task.checkCancellation()
            }
          }
          try await retainMessageForReview(review.message, owner: owner, generation: stamp)
          guard generation == stamp else { return }
          if messageBelongsToSelection(item) {
            composerError = "Review this question in Unsent captures before sending."
          }
          // The original question is durable in recovery. Continue the lane.
        }
      } catch {
        guard generation == stamp, hasCurrentConversationOwner(owner), !Task.isCancelled, !(error is CancellationError) else { return }
        guard !holdingVoiceMessages.contains(item.id) else { return }
        if Self.isAccountWideDeliveryFailure(error) {
          recordDeliveryIssue(error, lane: route)
        } else {
          deliveryPass?.fail(route)
          deliveryFailures[item.id] = friendly(error)
        }
        return
      }
    }
  }
  private func finishPassIfIdle() {
    guard let pass = deliveryPass, pass.isIdle else { return }
    deliveryPass = nil
    if !pass.hadIssue { syncDeliveryIssue = nil }
    syncing = false
    scheduleCaptureDelivery()
    if recordingOnly, let window = recordingWindow,
      !pending.contains(where: { $0.id == window.capture }),
      !pendingVoiceTranscriptions.contains(where: { $0.id == window.media }) {
      endRecordingWindow(window.id)
    }
  }
  func retryMessage(_ id: UUID) async {
    guard let item = pendingMessages.first(where: { $0.id == id }), deliveryFailures[id] != nil else { return }
    holdingVoiceMessages.remove(id)
    deliveryPass?.retry(chatDeliveryRoute(item))
    await flush()
  }
  private func checkpointUploadedCapture(_ capture: QueuedCapture) async throws {
    guard let index = state?.pending.items.firstIndex(where: { $0.id == capture.id }) else { throw CancellationError() }
    guard state?.pending.items[index].isHeldVoiceDraft == false else { throw CancellationError() }
    var checkpoint = capture
    checkpoint.textRevisions = state?.pending.items[index].textRevisions
    checkpoint.conflictedTextRevision = state?.pending.items[index].conflictedTextRevision
    checkpoint.revokedQuoteOperations = state?.pending.items[index].revokedQuoteOperations
    state?.pending.items[index] = checkpoint
    try await persist()
  }
  private enum AttachmentDeliveryError: LocalizedError {
    case unavailable, incomplete, differentTranscript, captionUnavailable
    var errorDescription: String? {
      switch self {
      case .unavailable: "This server cannot add attachments yet. Your edit is saved here."
      case .incomplete: "The server did not confirm all attachments. Your edit is saved here."
      case .differentTranscript: "The recordings for this transcript changed. Compare the note before syncing this correction."
      case .captionUnavailable: "This server cannot save captions separately yet. Your edit is saved here."
      }
    }
  }
  private func uploadRevisionMedia(_ revision: QueuedCaptureRevision, for id: UUID,
    client: ServiceClient, generation stamp: UUID) async throws -> QueuedCaptureRevision {
    guard let owner = state?.identity, var additions = revision.appendedMedia else { throw CancellationError() }
    if config == nil { await discoverConfiguration() }
    guard stamp == generation, hasCurrentConversationOwner(owner) else { throw CancellationError() }
    guard let config else { throw WorkspaceError.invalidResponse }
    guard config.capabilities.noteAttachmentEdits == true else { throw AttachmentDeliveryError.unavailable }
    for (offset, media) in additions.enumerated() {
      guard media.owner == owner else { throw ChatMediaError.wrongOwner }
      guard media.asset == nil else { continue }
      try Task.checkCancellation()
      guard generation == stamp, hasCurrentConversationOwner(owner) else { throw CancellationError() }
      captureDeliveryStages[id] = .uploading
      let data = try await chatFiles.bytes(media, owner: owner)
      if media.kind == "image" { try await chatFiles.retainRecordPhoto(media, owner: owner) }
      guard generation == stamp, hasCurrentConversationOwner(owner), !Task.isCancelled else { throw CancellationError() }
      guard mayDeliverCapture(id) else { throw CancellationError() }
      let receipt = try await client.upload(data: data, filename: media.filename,
        contentType: media.mime, sha256: media.sha256, id: media.id)
      guard !receipt.id.isEmpty, receipt.sha256 == media.sha256, receipt.sizeBytes == media.size,
        receipt.userID.map({ UUID(uuidString: $0) == owner.userID }) ?? true else { throw WorkspaceError.invalidResponse }
      // An editor may have appended more revisions during the request. Only
      // checkpoint this one receipt, preserving the current tail verbatim.
      guard generation == stamp, hasCurrentConversationOwner(owner), !committingCaptures.contains(id),
        let item = pending.firstIndex(where: { $0.id == id }),
        let index = pending[item].textRevisions?.firstIndex(where: { $0.id == revision.id }),
        let current = pending[item].textRevisions?[index].appendedMedia,
        current.indices.contains(offset), current[offset].id == media.id else { throw CancellationError() }
      additions[offset].asset = receipt
      state?.pending.items[item].textRevisions?[index].appendedMedia = additions
      try await persist()
    }
    var ready = revision
    ready.appendedMedia = additions
    return ready
  }
  // Previous phone builds dropped original_asset_ids. A provider name
  // cannot identify a combined transcript: one service may own every part.
  // Recover the exact historical version before sending even a preceding
  // caption. Any conflict must retain the sources for later comparison.
  private func migrateTranscriptGroup(_ revisions: [QueuedCaptureRevision], startingAt start: Int,
    from basis: ServiceRecord, captureID: UUID, client: ServiceClient, generation stamp: UUID,
    comparing frozen: QueuedCapture? = nil) async throws -> Bool {
    guard basis.recordingIDs.count > 1 || basis.meta?.transcript?.provider == "multiple" else { return false }
    let end = revisions.dropFirst(start + 1).firstIndex { $0.comparisonSource != nil } ?? revisions.count
    let legacy = (start..<end).filter { index in
      let item = revisions[index]
      return item.transcriptText != nil && item.transcriptAssetID == nil && item.transcriptAssetIDs == nil
    }
    guard !legacy.isEmpty else { return false }
    let detail = try await client.record(basis.id)
    guard stamp == generation, !Task.isCancelled, !committingCaptures.contains(captureID),
      let item = pending.firstIndex(where: { $0.id == captureID }) else { throw CancellationError() }
    if let frozen, pending[item] != frozen { throw CancellationError() }
    guard pending[item].textRevisions == revisions else { return true }
    guard let ids = basis.verifiedTranscriptSources(in: detail) else {
      throw AttachmentDeliveryError.differentTranscript
    }
    var upgraded = revisions
    for index in legacy { upgraded[index].transcriptAssetIDs = ids }
    if upgraded[start].comparisonSource != nil {
      upgraded[start].comparisonSource?.meta?.transcript?.originalAssetIDs = ids
    } else {
      state?.pending.items[item].acknowledgedOriginal?.meta?.transcript?.originalAssetIDs = ids
    }
    state?.pending.items[item].textRevisions = upgraded
    let updated = pending[item]
    try await persist()
    if frozen != nil, stamp != generation || !pending.contains(updated) { throw CancellationError() }
    return true
  }
  private func finishCaptureRevisions(_ original: ServiceRecord, for id: UUID,
    lane: DeliveryLane, client: ServiceClient, generation stamp: UUID) async throws -> (record: ServiceRecord, lastRevision: UUID?)? {
    var latest = original
    var applied = 0
    while generation == stamp, !committingCaptures.contains(id),
      let capture = pending.first(where: { $0.id == id }) {
      let revisions = capture.textRevisions ?? []
      if applied < revisions.count {
        guard mayDeliverCapture(id) else { throw CancellationError() }
        guard DeliveryLane.capture(capture) == lane else { return nil }
        var revision = revisions[applied]
        if revision.appendedMedia != nil {
          revision = try await uploadRevisionMedia(revision, for: id, client: client, generation: stamp)
          guard generation == stamp, !committingCaptures.contains(id) else { return nil }
        }
        do {
          captureDeliveryStages[id] = .sending
          let removed = try uploadedImageIDs(for: Set(revision.removedImageIDs ?? []), in: capture)
          if let source = revision.comparisonSource {
            guard source.id == latest.id, source.version == revision.comparedVersion,
              source.version >= latest.version else { throw WorkspaceError.invalidResponse }
            latest = source
          }
          if applied == 0 || revision.comparisonSource != nil {
            if applied == 0, revision.comparisonSource == nil, let confirmed = capture.acknowledgedOriginal {
              latest = confirmed
            }
            if try await migrateTranscriptGroup(revisions, startingAt: applied, from: latest, captureID: id,
              client: client, generation: stamp) { continue }
            guard generation == stamp, !Task.isCancelled, !committingCaptures.contains(id) else { return nil }
          }
          if revision.transcriptText != nil,
            latest.editableTranscript == nil || revision.transcriptSourceIDs != latest.transcriptSourceIDs {
            throw AttachmentDeliveryError.differentTranscript
          }
          if revision.acceptsComparisonOnly == true {
            guard revision.comparisonSource != nil, revision.transcriptText == nil,
              revision.removedImageIDs == nil, revision.appendedMedia == nil,
              revision.text.utf8.elementsEqual(latest.text.utf8) else { throw WorkspaceError.invalidResponse }
            let current = try await client.record(latest.id).record
            guard current.id == latest.id, current.version == latest.version, current.updatedAt == latest.updatedAt,
              current.text.utf8.elementsEqual(latest.text.utf8), current.assets?.map(\.id) == latest.assets?.map(\.id) else {
              throw ServiceRequestError(status: 409, message: "Compare the latest version.", code: "version_conflict")
            }
            latest = current
            applied += 1
            continue
          }
          if let source = revision.captionAssetID {
            guard latest.derivedCaptionSource == source, revision.transcriptText == nil else {
              throw AttachmentDeliveryError.differentTranscript
            }
            if config == nil { await discoverConfiguration() }
            guard generation == stamp, !Task.isCancelled, !committingCaptures.contains(id) else { return nil }
            guard config?.capabilities.voiceCaptionEdits == true else { throw AttachmentDeliveryError.captionUnavailable }
          }
          guard mayDeliverCapture(id) else { throw CancellationError() }
          let result = try await client.replayCaptureRevision(revision, of: latest, removingImages: removed).record
          let expected = revision.comparedVersion ?? latest.version
          guard result.id == latest.id, result.version == expected + 1 else { throw WorkspaceError.invalidResponse }
          if let source = revision.captionAssetID {
            guard result.text.utf8.elementsEqual(revision.text.utf8), !result.bodyIsDerivedTranscript,
              result.editableTranscript?.utf8.elementsEqual(latest.text.utf8) == true,
              result.transcriptSourceIDs == [source] else { throw AttachmentDeliveryError.differentTranscript }
          }
          // Older servers can acknowledge a text PATCH while ignoring unknown
          // attachment fields. Keep the only local bytes until every ID matches.
          guard revision.confirmsAttachments(result, from: latest, uploadedIDs: removed)
          else { throw AttachmentDeliveryError.incomplete }
          guard generation == stamp else { throw CancellationError() }
          confirmLocalQuote(revision.id, text: revision.text, record: result)
          latest = result
        } catch AttachmentDeliveryError.differentTranscript {
          if generation == stamp, let index = pending.firstIndex(where: { $0.id == id }) {
            state?.pending.items[index].conflictedTextRevision = revision.id
            state?.pending.items[index].comparisonBaseText = latest.text
          }
          throw AttachmentDeliveryError.differentTranscript
        } catch let error as ServiceRequestError where error.code == "version_conflict" ||
          (error.status == 400 && error.code == "invalid_tags") ||
          (error.status == 404 && error.code == "not_found") {
          let missing = error.status == 404
          guard generation == stamp, !Task.isCancelled else { throw CancellationError() }
          if !missing, let peer = try? await client.record(latest.id).record,
            peer.id == latest.id, peer.version > (revision.comparedVersion ?? latest.version)
              || (peer.version == latest.version && peer.updatedAt != latest.updatedAt && peer.updatedAt != nil) {
            guard generation == stamp, !Task.isCancelled else { throw CancellationError() }
            try await applyRecords([peer])
            guard generation == stamp, !committingCaptures.contains(id) else { return nil }
            // Equal words only settle a final, text-only correction.
            if latest.kind == "text", peer.kind == "text", latest.assets?.isEmpty != false,
              peer.version > (revision.comparedVersion ?? latest.version),
              peer.assets?.isEmpty != false, revision.appendedMedia == nil, revision.transcriptText == nil,
              revision.removedImageIDs == nil, peer.text.utf8.elementsEqual(revision.text.utf8),
              pending.first(where: { $0.id == id })?.textRevisions?.last?.id == revision.id {
              latest = peer
              applied += 1
              continue
            }
          }
          if generation == stamp, let index = pending.firstIndex(where: { $0.id == id }) {
            state?.pending.items[index].conflictedTextRevision = revision.id
            state?.pending.items[index].rejectedTagsRevision = error.code == "invalid_tags" ? revision.id : nil
            state?.pending.items[index].originalUnavailable = missing ? true : nil
            if revision.comparedVersion == nil || revision.comparedVersion == latest.version {
              state?.pending.items[index].comparisonBaseText = latest.text
            }
          }
          throw error
        }
        applied += 1
        continue
      }
      try await applyRecords([latest], restoring: [latest.id])
      guard generation == stamp, !committingCaptures.contains(id),
        let current = pending.first(where: { $0.id == id }) else { return nil }
      if (current.textRevisions ?? []) == revisions { return (latest, revisions.last?.id) }
    }
    return nil
  }
  private func uploadedImageIDs(for selected: Set<String>, in capture: QueuedCapture) throws -> Set<String> {
    let originals = capture.retainedMedia
    return try Set(selected.map { id in
      if let local = originals.first(where: { $0.kind == "image" && $0.id.uuidString.lowercased() == id }),
        let uploaded = local.asset ?? (capture.localMedia?.id == local.id ? capture.asset : nil), uploaded.isImage {
        return uploaded.id
      }
      if capture.acknowledgedOriginal?.assets?.contains(where: { $0.isImage && $0.id == id }) == true { return id }
      if capture.textRevisions?.contains(where: { revision in
        revision.comparedRemainingAssets?.contains(where: { $0.isImage && $0.id == id }) == true
      }) == true { return id }
      throw WorkspaceError.invalidResponse
    })
  }
  private func rebaseRevisions(_ revisions: ArraySlice<QueuedCaptureRevision>, on compared: ServiceRecord,
    in capture: QueuedCapture, text: String, removingImages: [String], addingMedia: [ChatMediaDraft],
    omittingAdditions: Set<String>) throws -> [QueuedCaptureRevision] {
    var remaining = compared.assets ?? []
    var rebased: [QueuedCaptureRevision] = []
    var caption = compared.text
    // A capture can acquire its first transcript while an older caption
    // PATCH is waiting for a receipt. Only the first authored body change
    // needs to separate speech. Following changes edit that caption.
    let priorBasis = revisions.first?.comparisonSource ?? capture.acknowledgedOriginal ?? capture.localRecord
    let arrivedDuringEdit = priorBasis.kind == "audio" && !priorBasis.bodyIsDerivedTranscript
    var bodyIsSpeech = compared.bodyIsDerivedTranscript
    // A second comparison may start with one or more photo-only edits.
    // Bind the intent at its own operation, never to the first queued edit.
    var requestedCaptionSource: String?
    let preceding = revisions.startIndex > 0 ? capture.textRevisions?[revisions.startIndex - 1].text : nil
    var previousLocalText = capture.comparisonBaseText ?? preceding ?? capture.acknowledgedOriginal?.text ?? capture.text
    // Remove only local previews explicitly deselected in the editor.
    // A matching digest or upload receipt may also belong to a peer photo.
    let pendingMedia = revisions.flatMap { $0.appendedMedia ?? [] }
    let pendingIDs = Set(pendingMedia.map { $0.previewAsset.id })
    guard omittingAdditions.isSubset(of: pendingIDs) else { throw WorkspaceError.invalidResponse }
    var dropped = omittingAdditions.union(Set(removingImages).intersection(pendingIDs))
    // A second offline save may already have removed the addition. Preserve
    // each revision where possible, but collapse a cancelled pair when the
    // intermediate addition can no longer fit or now duplicates a peer asset.
    let removedLater = Set(revisions.flatMap { $0.removedImageIDs ?? [] })
    let hashes = Set(remaining.compactMap(\.sha256))
    let overLimit = remaining.count + pendingMedia.count > 100 ||
      remaining.filter(\.isImage).count + pendingMedia.filter { $0.kind == "image" }.count > QueuedCapture.maximumRecordPhotos
    for media in pendingMedia where removedLater.contains(media.previewAsset.id) &&
      (overLimit || hashes.contains(media.sha256)) {
      dropped.insert(media.previewAsset.id)
    }
    let remoteRemovals = removingImages.filter { !dropped.contains($0) }
    var localIDs = Set<String>()
    var usedReviewedCaption = false
    func append(_ revision: QueuedCaptureRevision, mediaOnly: Bool = false) throws {
      let version = compared.version + rebased.count
      if let words = revision.transcriptText {
        // Keep a peer's caption and other attachments. A correction can
        // only be replayed against its own original recording.
        let sources = revision.transcriptSourceIDs
        // Earlier operations in this replay may already have moved the
        // spoken body into its separate layer on this exact source.
        guard !sources.isEmpty, !bodyIsSpeech, compared.editableTranscript != nil || compared.bodyIsDerivedTranscript,
          compared.transcriptSourceIDs == sources, Set(sources).count == sources.count,
          Set(sources).isSubset(of: Set(remaining.map(\.id))) else {
          throw WorkspaceError.server("This note changed on another device. Compare the latest version before syncing your edits.")
        }
        rebased.append(QueuedCaptureRevision(id: UUID(), text: caption, transcriptText: words,
          transcriptAssetID: revision.transcriptAssetID, transcriptAssetIDs: revision.transcriptAssetIDs,
          comparedVersion: version, comparedRemainingAssets: remaining))
        return
      }
      let selected = Set(revision.removedImageIDs ?? [])
      // A photo introduced by an earlier unsent revision still has a
      // preview ID. Resolve that ID at delivery after its upload completes.
      let local = selected.intersection(localIDs)
      let uploaded = try uploadedImageIDs(for: selected.subtracting(local), in: capture)
      let removed = remaining.filter { $0.isImage && uploaded.contains($0.id) }.map(\.id)
      let removedIDs = Set(removed).union(local)
      remaining.removeAll { removedIDs.contains($0.id) }
      if let media = revision.appendedMedia {
        let additions = media.map(\.previewAsset)
        guard RecordAttachmentCapacity(retaining: remaining).accepts(media),
          Set(remaining.compactMap(\.sha256)).isDisjoint(with: media.map(\.sha256)) else {
          throw WorkspaceError.server("Remove an attachment before adding more to this record.")
        }
        remaining += additions
        localIDs.formUnion(additions.map(\.id))
      }
      // A peer's intervening removal can make a photo-only revision empty.
      // An attachment edit carries the then-visible body in its PATCH. If
      // those bytes did not change locally, use the reviewed peer's body,
      // including a transcript that arrived while the phone was offline.
      let nextText = mediaOnly ? caption : revision.text
      if OriginalText.canSaveEdit(nextText, hasSavedAttachment: !remaining.isEmpty) {
        caption = nextText
      } else {
        caption = text
        // The reviewed words already complete this final photo removal.
        // Appending them again would create a second identical version.
        usedReviewedCaption = revision.id == revisions.last?.id
      }
      guard OriginalText.canSaveEdit(caption, hasSavedAttachment: !remaining.isEmpty) else {
        throw WorkspaceError.server("Add text before saving a version without attachments.")
      }
      var captionSource: String?
      if bodyIsSpeech && !mediaOnly && (arrivedDuringEdit || requestedCaptionSource != nil) {
        guard let source = compared.captionSource(from: priorBasis, existing: requestedCaptionSource) else {
          throw AttachmentDeliveryError.differentTranscript
        }
        captionSource = source
        bodyIsSpeech = false
      }
      if !mediaOnly { requestedCaptionSource = nil }
      rebased.append(QueuedCaptureRevision(id: UUID(), text: caption, captionAssetID: captionSource, comparedVersion: version,
        removedImageIDs: revision.removedImageIDs, comparedRemovedImageIDs: local.isEmpty ? removed : nil,
        comparedRemainingAssets: remaining, appendedMedia: revision.appendedMedia))
    }
    for var revision in revisions {
      defer { previousLocalText = revision.text }
      if revision.acceptsComparisonOnly == true { continue }
      if let source = revision.captionAssetID {
        guard compared.recordingIDs == [source], compared.transcriptSourceIDs == [source],
          compared.bodyIsDerivedTranscript || compared.editableTranscript != nil else {
          throw AttachmentDeliveryError.differentTranscript
        }
        requestedCaptionSource = source
      }
      let mediaOnly = revision.captionAssetID == nil &&
        (revision.appendedMedia != nil || revision.removedImageIDs != nil)
        && revision.text.utf8.elementsEqual(previousLocalText.utf8)
      if let media = revision.appendedMedia, !dropped.isEmpty {
        let kept = media.filter { !dropped.contains($0.previewAsset.id) }
        revision.appendedMedia = kept.isEmpty ? nil : kept
      }
      if let images = revision.removedImageIDs, !dropped.isEmpty {
        let kept = images.filter { !dropped.contains($0) }
        revision.removedImageIDs = kept.isEmpty ? nil : kept
      }
      if mediaOnly && revision.appendedMedia == nil && revision.removedImageIDs == nil && revision.transcriptText == nil { continue }
      if revision.id == capture.rejectedTagsRevision {
        // A confirmed rejection created no version. Replace its invalid
        // words only after explicit review, preserving its attachment work.
        if revisions.count == 1 {
          try append(QueuedCaptureRevision(id: UUID(), text: text, removedImageIDs: revision.removedImageIDs,
            appendedMedia: revision.appendedMedia))
          usedReviewedCaption = true
        } else if revision.removedImageIDs != nil || revision.appendedMedia != nil {
          try append(QueuedCaptureRevision(id: UUID(), text: caption, removedImageIDs: revision.removedImageIDs,
            appendedMedia: revision.appendedMedia), mediaOnly: true)
        }
        continue
      }
      try append(revision, mediaOnly: mediaOnly)
    }
    let editedBody = !capture.localRecord.text.utf8.elementsEqual(text.utf8)
    if (!usedReviewedCaption && editedBody) || !remoteRemovals.isEmpty || !addingMedia.isEmpty {
      try append(QueuedCaptureRevision(id: UUID(), text: text, removedImageIDs: remoteRemovals.isEmpty ? nil : remoteRemovals,
        appendedMedia: addingMedia.isEmpty ? nil : addingMedia), mediaOnly: !editedBody)
    }
    if rebased.isEmpty, !dropped.isEmpty || revisions.first?.acceptsComparisonOnly == true {
      return [QueuedCaptureRevision(id: UUID(), text: compared.text, comparedVersion: compared.version,
        comparisonSource: compared, acceptsComparisonOnly: true, comparedRemainingAssets: remaining)]
    }
    guard !rebased.isEmpty else { throw WorkspaceError.invalidResponse }
    rebased[0].comparisonSource = compared
    return rebased
  }
  private struct LocalQuoteReview: Error { let message: QueuedMessage }
  private func confirmedChatSources(_ item: QueuedMessage) throws -> [SourceReference] {
    guard item.canReviewQuotes || item.sources.contains(where: { $0.version <= 0 }) else { return item.sources }
    let exact = item.sources.compactMap { confirmedReference($0) }
    guard exact.count == item.sources.count, !item.requestAI || aiProcessingAllowed,
      !exact.contains(where: { recordTrashTombstones.contains($0.recordID) })
    else { throw LocalQuoteReview(message: item) }
    return exact
  }
  private func checkChatRequest(_ item: QueuedMessage, owner: WorkspaceIdentity, generation stamp: UUID) throws {
    guard !holdingVoiceMessages.contains(item.id), pendingMessages.contains(where: { $0.id == item.id }) else {
      throw CancellationError()
    }
    guard !recordingOnly, stamp == generation, hasCurrentConversationOwner(owner), deliveryPass?.stopped == false else {
      throw CancellationError()
    }
    try Task.checkCancellation()
    _ = try confirmedChatSources(item)
  }
  private func deliverMessage(_ queued: QueuedMessage, client: ServiceClient, generation stamp: UUID) async throws {
    var item = queued
    guard let owner = state?.identity else { throw WorkspaceError.notAuthenticated }
    // Resolve every dependency before uploading even the first attachment.
    // An absent receipt (discard, conflict or missing history) keeps the
    // question private and recoverable instead of targeting the latest note.
    // Keep local identities through every checkpoint, including retries of
    // a frozen request. Convert only the copy used to construct the wire body.
    _ = try confirmedChatSources(item)
    if let text = item.messageOnlyText {
      guard item.text.isEmpty, item.wireBody == nil, item.requestAI, item.agentID == "tormie",
        let conversationID = item.conversationID, conversationID == state?.sharedConversationID,
        Self.validMessageOnlyText(text), item.sources.isEmpty, (item.attachments ?? []).isEmpty,
        item.analyzeImages != true, item.feedbackReplyID == nil, item.noteResearch != true, item.noteEditTarget == nil, item.referenceDay == nil else {
        throw WorkspaceError.server("This draft can’t be sent without notes. It’s still saved on this device.")
      }
    }
    if let shared = state?.sharedConversationID, item.conversationID == shared {
      if config == nil { await discoverConfiguration() }
      guard generation == stamp, hasCurrentConversationOwner(owner) else { return }
      guard config?.capabilities.sharedAgentConversation == true else {
        throw WorkspaceError.server("Shared conversation delivery is unavailable. This message stays on this device.")
      }
    }
    if let target = item.noteEditTarget {
      guard noteEditAvailable else {
        throw WorkspaceError.server("Note updates are unavailable on this service. Your draft stays on this device.")
      }
      guard item.agentID == "tormie", item.conversationID != nil, item.conversationID == state?.sharedConversationID,
        item.requestAI, item.noteResearch == true, item.analyzeImages != true, item.feedbackReplyID == nil,
        item.referenceDay == nil, item.noteEditTargetChanged != true,
        Self.noteEditRequestError(target: target, text: item.text, sources: item.sources,
          hasAttachments: !(item.attachments ?? []).isEmpty) == nil else {
        throw WorkspaceError.server("Review the note update before sending.")
      }
    }
    if item.noteResearch == true {
      guard noteResearchAvailable else {
        throw WorkspaceError.server("Ask AI is unavailable on this service. Your question stays on this device.")
      }
      guard aiProcessingAllowed else { throw WorkspaceError.server("Allow AI processing to send this question.") }
    }
    let targetIdentity = conversationAgents.first { $0.id == item.agentID } ?? item.agentID.flatMap { state?.agentChats?[$0]?.agentIdentity }
    if targetIdentity?.isMac == true {
      guard (item.attachments ?? []).isEmpty, item.analyzeImages != true,
        item.sources.allSatisfy({ ($0.assets ?? []).isEmpty && $0.viewingAsset == nil }) else {
        throw WorkspaceError.server("Mac conversations support text and quoted notes. Review this unsent message.")
      }
    }
    for index in (item.attachments ?? []).indices {
      guard stamp == generation, state?.identity == owner else { return }
      var media = item.attachments![index]
      guard media.owner == owner else { throw ChatMediaError.wrongOwner }
      if media.transcribeOnSend == true {
        // This obligation may already own a saved source and admitted job
        // after restart. Missing capabilities cannot silently send v1.
        if config == nil { await discoverConfiguration() }
        guard stamp == generation, state?.identity == owner else { return }
        guard config != nil else { throw WorkspaceError.server("Audio saved. Its transcription request is waiting for the service.") }
        if (media.source != nil || media.recordBody != nil), config?.capabilities.voiceJobs != true {
          throw WorkspaceError.server("Audio saved. Its shared transcription service is temporarily unavailable.")
        }
      }
      if media.asset == nil {
        messageDeliveryStages[item.id] = .uploading
        let bytes = try await chatFiles.bytes(media, owner: owner)
        try checkChatRequest(item, owner: owner, generation: stamp)
        media.asset = try await client.upload(data: bytes, filename: media.filename, contentType: media.mime, sha256: media.sha256, id: media.id)
        guard stamp == generation else { return }
        item.attachments![index] = media
        try await checkpointChatMessage(item)
      }
      if media.kind == "image", media.viewingMime != nil, media.visionAsset == nil {
        messageDeliveryStages[item.id] = .uploading
        let bytes = try await chatFiles.viewingBytes(media, owner: owner)
        try checkChatRequest(item, owner: owner, generation: stamp)
        media.visionAsset = try await client.upload(data: bytes,
          filename: media.id.uuidString.lowercased() + "-view." + (media.viewingMime == "image/png" ? "png" : "jpg"),
          contentType: media.viewingMime!, sha256: media.viewingSHA!, id: media.id)
        guard stamp == generation else { return }
        item.attachments![index] = media; try await checkpointChatMessage(item)
      }
      if media.source == nil {
        if media.transcribeOnSend == true, media.recordBody == nil, config == nil {
          await discoverConfiguration()
          guard stamp == generation, state?.identity == owner else { return }
          guard config != nil else { throw WorkspaceError.server("The recording is saved here. Try syncing again to finish transcription.") }
        }
        if media.transcribeOnSend == true, media.recordBody == nil, config?.capabilities.voiceJobs != true {
          messageDeliveryStages[item.id] = .transcribing
          try checkChatRequest(item, owner: owner, generation: stamp)
          media = try await prepareVoiceTranscript(media, client: client, message: item)
          guard stamp == generation, state?.identity == owner else { return }
          item.attachments![index] = media
          try await checkpointChatMessage(item)
        }
        let capture = QueuedCapture(id: media.id, text: media.transcript?.text ?? "", createdAt: media.createdAt,
          kind: media.kind, asset: media.asset, transcriptProvider: media.transcript?.provider, timezone: media.timezone, viewingAsset: media.visionAsset, localMedia: media)
        if media.recordBody == nil {
          media.recordBody = try client.captureBody(capture)
          item.attachments![index] = media; try await checkpointChatMessage(item)
        }
        try await checkpointChatMessage(item)
        try checkChatRequest(item, owner: owner, generation: stamp)
        let original: RecordResponse
        do {
          original = try await client.create(capture, frozenBody: media.recordBody)
        } catch let error as ServiceRequestError where error.rejectedOriginal {
          try await retainMessageForReview(item, owner: owner, generation: stamp)
          throw error
        }
        guard stamp == generation else { return }
        try await applyRecords([original.record])
        guard stamp == generation else { return }
        var source = original.record.attachmentReference; source.viewingAsset = media.visionAsset
        if media.transcribeOnSend == true { media.voiceJobExpectedUpdatedAt = original.record.updatedAt }
        media.source = source; item.attachments![index] = media
        try await checkpointChatMessage(item)
        if let id = media.recordingID { try? AudioDraftStore().confirmLinked(identity: owner, id: id, recordID: original.record.id) }
      }
      if media.transcribeOnSend == true, config?.capabilities.voiceJobs == true, let source = media.source {
        // The original is already saved and its exact-version admission
        // identity is in the message outbox before provider work begins.
        if media.voiceJobExpectedVersion == nil {
          guard let selectedAssetID = media.asset?.id else { throw WorkspaceError.invalidResponse }
          media.voiceJobExpectedVersion = source.version
          media.voiceJobAssetID = selectedAssetID
          item.attachments![index] = media; try await checkpointChatMessage(item)
        }
        messageDeliveryStages[item.id] = .transcribing
        let result: VoiceJobResponse
        do {
          try checkChatRequest(item, owner: owner, generation: stamp)
          if media.voiceJobID == nil {
            result = try await client.requestTranscription(recordID: source.recordID,
              expectedVersion: media.voiceJobExpectedVersion!, assetID: media.voiceJobAssetID, id: media.id,
              expectedUpdatedAt: media.voiceJobExpectedUpdatedAt)
          } else if let jobID = media.voiceJobID {
            result = try await readVoiceJob(source.recordID, job: jobID, client: client)
          } else { throw WorkspaceError.invalidResponse }
        } catch let error as ServiceRequestError where [400, 404, 409, 415, 422].contains(error.status) || error.voiceDenied {
          guard stamp == generation, state?.identity == owner else { return }
          observeVoiceDenial(error, generation: stamp)
          media.transcribeOnSend = false; media.transcriptionFailed = true
          item.attachments![index] = media
          try await retainMessageForReview(item, owner: owner, generation: stamp)
          throw WorkspaceError.server("The original couldn’t be transcribed. Review your unsent message before sending.")
        }
        guard stamp == generation, state?.identity == owner else { return }
        try checkChatRequest(item, owner: owner, generation: stamp)
        try await applyRecords([result.record])
        guard stamp == generation, state?.identity == owner else { return }
        try checkChatRequest(item, owner: owner, generation: stamp)
        guard let job = result.job, job.status != "cancelled" else {
          // The same original may have returned from Trash without the
          // previously admitted job. Preserve the message without sending it.
          media.transcribeOnSend = false; media.transcriptionFailed = true
          item.attachments![index] = media
          try await retainMessageForReview(item, owner: owner, generation: stamp)
          throw WorkspaceError.server("Transcription stopped. Review your unsent message before sending.")
        }
        let expected = media.voiceJobExpectedVersion!
        let selectedAssetID = media.voiceJobAssetID ?? media.asset?.id
        let sameSource = job.recordID == source.recordID && job.assetID == selectedAssetID
          && job.sourceAssetIDs == selectedAssetID.map { [$0] } && job.expectedVersion == expected
          && result.record.id == source.recordID && result.record.assets?.contains(where: { $0.id == job.assetID }) == true
        let sameJob = media.voiceJobID == nil || media.voiceJobID == job.id
        let exactVersion = result.record.version == (job.status == "complete" ? expected + 1 : expected)
        let exactTranscript = job.status != "complete" || result.record.meta?.transcript?.originalAssetID == job.assetID
        guard sameSource, sameJob, exactVersion, exactTranscript, job.status != "needs_review" else {
          // GET returns the latest job, which may belong to another device's
          // later action. Never substitute its words into this frozen send.
          media.transcribeOnSend = false; media.transcriptionFailed = true
          item.attachments![index] = media
          try await retainMessageForReview(item, owner: owner, generation: stamp)
          throw WorkspaceError.server("The original changed while text was being prepared. Review your unsent message before sending.")
        }
        media.voiceJobID = job.id
        item.attachments![index] = media; try await checkpointChatMessage(item)
        if job.isActive { throw WorkspaceError.server("Audio saved. Its text is still being prepared.") }
        media.transcribeOnSend = false
        if job.status == "complete" {
          let words = result.record.attachedTranscriptText ?? (result.record.bodyIsDerivedTranscript ? result.record.text : "")
          if !words.isEmpty {
            media.transcript = ChatTranscript(text: words, provider: result.record.meta?.transcript?.provider ?? "speech-to-text")
            var latest = result.record.attachmentReference; latest.viewingAsset = media.visionAsset; media.source = latest
          }
        } else { media.transcriptionFailed = true }
        item.attachments![index] = media; try await checkpointChatMessage(item)
      }
    }
    let sources = try confirmedChatSources(item) + (item.attachments ?? []).compactMap(\.source)
    if item.wireBody == nil, item.messageOnlyText == nil {
      // Failed ASR never pretends that a model heard an empty original.
      if item.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty, item.sources.isEmpty, item.analyzeImages != true,
        !(item.attachments ?? []).contains(where: { !($0.transcript?.text ?? "").isEmpty }) { item.requestAI = false }
      let quote = ChatReplyText.split(item.text)
      let replyID = quote?.messageID == item.feedbackReplyID ? item.feedbackReplyID : nil
      let words = replyID == nil ? item.text : quote?.body ?? item.text
      item.wireBody = try client.messageBody(text: words, sources: sources, requestAI: item.requestAI, id: item.id,
        analyzeImages: item.analyzeImages == true, allowReaction: config?.capabilities.messageReactions == true,
        agentID: item.agentID, conversationID: item.conversationID, replyTo: replyID, noteResearch: item.noteResearch == true,
        acceptWhileReplying: continuousChatAvailable, referenceDay: item.referenceDay,
        noteCreateReview: config?.capabilities.noteCreateReview == true, noteEditTarget: item.noteEditTarget,
        reminderCardStates: localReminderCardStates())
      try await checkpointChatMessage(item)
    }
    let firstMessageOnlyAttempt = item.messageOnlyText != nil && item.messageOnlyDeliveryAttempted != true
    if firstMessageOnlyAttempt { item.messageOnlyDeliveryAttempted = true }
    try await checkpointChatMessage(item)
    try checkChatRequest(item, owner: owner, generation: stamp)
    messageDeliveryStages[item.id] = .sending
    let response: SendResponse
    if let text = item.messageOnlyText {
      guard let conversationID = item.conversationID else { throw WorkspaceError.invalidResponse }
      do {
        response = try await client.sendMessageOnly(text: text, id: item.id, conversationID: conversationID,
          acceptWhileReplying: item.messageOnlyAcceptWhileReplying == true)
      } catch let error as ServiceRequestError where error.status == 404 && firstMessageOnlyAttempt {
        // A first, definitive rejection frees this lane. Once acknowledgement
        // was ever uncertain, only the original request can resolve its receipt.
        item.messageOnlyDeliveryAttempted = nil
        try await retainMessageForReview(item, owner: owner, generation: stamp)
        if generation == stamp, selectedConversationID == conversationID, selectedConversationAgentID == "tormie" {
          composerError = "Send without Notes is unavailable. Your message is saved as a draft."
        }
        return
      }
      guard let run = response.run, run.contextMode == "message_only", let runID = run.id, UUID(uuidString: runID) != nil,
        run.triggerMessageID?.lowercased() == item.id.uuidString.lowercased(), run.conversationID == conversationID else {
        throw WorkspaceError.invalidResponse
      }
    } else {
      do {
        response = try await client.send(
          text: item.text, sources: sources, requestAI: item.requestAI, id: item.id, frozenBody: item.wireBody,
          agentID: item.agentID, conversationID: item.conversationID,
          voiceJobIDs: (item.attachments ?? []).compactMap(\.voiceJobID))
      } catch let error as ServiceRequestError where item.canReviewQuotes && error.rejectedQuote {
        // This refusal is definitive. A timeout or unknown response must
        // keep the original bytes and key in the queue instead.
        item.rejectedQuote = true
        throw LocalQuoteReview(message: item)
      } catch let error as ServiceRequestError where error.code == "voice_source_changed" {
        try await retainMessageForReview(item, owner: owner, generation: stamp)
        if connectionOwnerEpoch == stamp { composerError = "A recording changed. Review your unsent message before sending." }
        return
      } catch let error as ServiceRequestError where item.noteEditTarget != nil && error.code == "note_edit_target_changed" {
        item.noteEditTargetChanged = true
        try await retainMessageForReview(item, owner: owner, generation: stamp)
        if connectionOwnerEpoch == stamp { composerError = "The note changed. Review the current version in Unsent captures." }
        return
      }
    }
    try await acceptChatReceipt(response, for: item, owner: owner, generation: stamp)
  }
  private func acceptChatReceipt(_ response: SendResponse, for item: QueuedMessage,
    owner: WorkspaceIdentity, generation stamp: UUID) async throws {
    guard stamp == generation, hasCurrentConversationOwner(owner) else { return }
    let targetAgent = item.agentID ?? "tormie"
    guard response.message.id.lowercased() == item.id.uuidString.lowercased(),
      let acknowledgedIndex = state?.pendingMessages.firstIndex(where: { $0.id == item.id }),
      response.message.agentID == nil || response.message.agentID == targetAgent,
      item.conversationID == nil || response.message.conversationID == item.conversationID,
      targetAgent != "tormie" || state?.primaryConversationID == nil || response.message.conversationID == nil || response.message.conversationID == state?.primaryConversationID
    else { throw WorkspaceError.invalidResponse }
    applyConversationPage(MessagePage(messages: [response.message], nextCursor: nil,
      conversationID: response.message.conversationID), agentID: targetAgent,
      conversationID: item.conversationID ?? response.message.conversationID, updateCursor: false)
    let successors = Set(pendingMessages.dropFirst(acknowledgedIndex + 1).map(\.id))
    state?.pendingMessages.remove(at: acknowledgedIndex)
    // Register the run before yielding to disk: a concurrent sync/refresh
    // can already contain its completed assistant message.
    if let run = response.run { watch(run, after: response.message.id, agentID: targetAgent, conversationID: item.conversationID ?? response.message.conversationID) }
    do { try await persist() } catch {
      if generation == stamp, !pendingMessages.contains(where: { $0.id == item.id }) {
        restoreChatHead(item, formerSuccessors: successors)
      }
      throw error
    }
    guard stamp == generation else { return }
    deliveryFailures[item.id] = nil
    for media in item.attachments ?? [] {
      if !retainsLocalMedia(media.id) {
        try? await chatFiles.remove(media, owner: owner)
        guard stamp == generation else { return }
      }
    }
  }
  private static func isAccountWideDeliveryFailure(_ error: Error) -> Bool {
    if error is URLError { return true }
    if let request = error as? ServiceRequestError {
      if ["remote_chat_backlog_full", "voice_busy", "voice_provider_busy", "voice_queue_full", "voice_unavailable"].contains(request.code) {
        return false
      }
      return request.status == 401 || request.status == 429 || request.status >= 500
    }
    if case WorkspaceError.notAuthenticated = error { return true }
    if case WorkspaceError.storage = error { return true }
    let cocoa = error as NSError
    return cocoa.domain == NSCocoaErrorDomain && cocoa.code != NSFileReadNoSuchFileError
  }
  private static func isIndependentCaptureFailure(_ error: Error) -> Bool {
    if error is ChatMediaError || error is AttachmentDeliveryError || error is RecordingReadFailure { return true }
    if let error = error as? ServiceRequestError {
      return error.rejectedOriginal || [400, 409, 413, 415, 422].contains(error.status)
    }
    let cocoa = error as NSError
    return cocoa.domain == NSCocoaErrorDomain && cocoa.code == NSFileReadNoSuchFileError
  }
  private func retainMessageForReview(_ message: QueuedMessage, owner: WorkspaceIdentity, generation stamp: UUID) async throws {
    guard generation == stamp, state?.identity == owner, !holdingVoiceMessages.contains(message.id),
      let index = state?.pendingMessages.firstIndex(where: { $0.id == message.id }) else { throw CancellationError() }
    let original = state!.pendingMessages[index]
    let successors = Set(pendingMessages.dropFirst(index + 1).map(\.id))
    var draft = message; draft.wireBody = nil; draft.notBefore = nil
    state?.pendingMessages.remove(at: index)
    if state?.messageDrafts == nil { state?.messageDrafts = [] }
    state?.messageDrafts?.append(draft)
    do { try await persist() } catch {
      if generation == stamp, state?.identity == owner {
        state?.messageDrafts?.removeAll { $0.id == draft.id }
        if state?.pendingMessages.contains(where: { $0.id == original.id }) != true {
          restoreChatHead(original, formerSuccessors: successors)
        }
      }
      throw error
    }
  }
  private func restoreChatHead(_ item: QueuedMessage, formerSuccessors: Set<UUID>) {
    let route = chatDeliveryRoute(item)
    let index = pendingMessages.firstIndex { formerSuccessors.contains($0.id) || chatDeliveryRoute($0) == route } ?? pendingMessages.count
    state?.pendingMessages.insert(item, at: index)
  }
  // Refresh and both voice delivery paths share one account-bound read.
  // An intervening permission change invalidates that read, including when
  // the old response has already left the server and cancellation is late.
  @discardableResult
  func readProcessingPermission(_ client: ServiceClient) async throws -> ProcessingPrivacy {
    guard let user = session?.user.id else { throw WorkspaceError.notAuthenticated }
    if processingRead?.generation != generation {
      processingRead?.task.cancel()
      processingRead = (UUID(), generation, Task { try await client.processingPrivacy() })
    }
    guard let read = processingRead else { throw CancellationError() }
    let result = await read.task.result
    guard generation == read.generation, session?.user.id == user else { throw CancellationError() }
    guard processingRead?.id == read.id else {
      // A coalesced reader may already have published the response. Never
      // return the old payload after a write, revocation or session change.
      guard let current = processingPrivacy, current.userId == user else { throw CancellationError() }
      return current
    }
    processingRead = nil
    do {
      let privacy = try result.get()
      guard privacy.userId == user else { throw WorkspaceError.invalidResponse }
      processingPrivacy = privacy
      return privacy
    } catch {
      processingPrivacy = nil
      throw error
    }
  }

  func updateProcessingPermission(ai: Bool, voice: Bool, model: String?) async throws {
    guard let user = session?.user.id, let client, let current = processingPrivacy,
      current.userId == user else { throw WorkspaceError.notAuthenticated }
    let stamp = generation, revision = processingRevision
    let next: ProcessingPrivacy
    do {
      next = try await client.updateProcessingPrivacy(ai: ai, voice: voice,
        disclosureVersion: current.disclosure.version, model: model, previous: current.chatModel, observed: current)
    } catch let failure as ServiceRequestError where failure.status == 409 && failure.code == "privacy_disclosure_changed" {
      guard stamp == generation, session?.user.id == user else { throw CancellationError() }
      if revision == processingRevision {
        state?.lastVerifiedVoiceTranscriptionAvailability = false
        state?.lastVerifiedCardAI = false
        processingPrivacy = nil
        try? await persist()
        if stamp == generation { _ = try? await readProcessingPermission(client) }
      }
      throw failure
    }
    guard stamp == generation, session?.user.id == user, next.userId == user else { throw CancellationError() }
    guard revision == processingRevision else {
      // A newer read or explicit denial wins over a late PUT response.
      // Reconcile with a new server read before displaying a saved choice.
      try await readProcessingPermission(client)
      return
    }
    processingPrivacy = next
  }

  private func observeVoiceDenial(_ error: Error, generation stamp: UUID) {
    guard (error as? ServiceRequestError)?.voiceDenied == true, generation == stamp,
      let owner = voiceTranscriptionOwner else { return }
    state?.lastVerifiedVoiceTranscriptionAvailability = false
    var current = processingPrivacy.flatMap { $0.userId == owner.userID ? $0 : nil }
    current?.voiceTranscription = false
    // Even nil -> nil retires an outstanding allow read and old settings PUT.
    processingPrivacy = current
    Task { [weak self] in
      guard let self, generation == stamp, state?.identity == owner else { return }
      try? await persist()
    }
  }

  private func prepareVoiceTranscript(_ media: ChatMediaDraft, client: ServiceClient, captureID: UUID? = nil,
    message: QueuedMessage? = nil) async throws -> ChatMediaDraft {
    let stamp = generation
    if config == nil { await discoverConfiguration() }
    guard stamp == generation else { throw CancellationError() }
    if recordingOnly, captureID.map(mayDeliverCapture) != true { throw CancellationError() }
    if config != nil, knownVoiceTranscriptionAvailability == nil, let owner = voiceTranscriptionOwner {
      try await readProcessingPermission(client)
      guard stamp == generation, voiceTranscriptionOwner == owner else { throw CancellationError() }
    }
    try Task.checkCancellation()
    // Foreground recovery may run before this account's permission refresh.
    // Retain the uploaded asset and its choice until support and permission
    // are known. An explicit denial still delivers only the original.
    guard config != nil, knownVoiceTranscriptionAvailability != nil else {
      throw WorkspaceError.server("The recording is saved here. Try syncing again to finish transcription.")
    }
    var result = media
    result.transcribeOnSend = false
    if recordingOnly, captureID.map(mayDeliverCapture) != true { throw CancellationError() }
    // Both configuration discovery and permission reads can outlive the
    // queued message. Revalidate outside the provider failure fallback.
    if let message { try checkChatRequest(message, owner: media.owner, generation: stamp) }
    // A provider failure sends the original and exposes explicit retry in its
    // inspector. Sync retries never create a recognition storm or substitute
    // device captions for a Doubao transcript.
    do {
      guard canTranscribeVoice, let asset = media.asset else { throw WorkspaceError.providerUnavailable }
      let response = try await client.transcribe(asset: asset, id: media.id)
      guard response.transcript.provider == "doubao", response.transcript.derived,
        !response.transcript.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { throw WorkspaceError.invalidResponse }
      result.transcript = ChatTranscript(text: response.transcript.text, provider: response.transcript.provider)
      result.transcriptionFailed = false
    } catch {
      observeVoiceDenial(error, generation: stamp)
      result.transcript = nil
      result.transcriptionFailed = true
    }
    return result
  }
  private func enqueueVoiceAdmission(_ record: ServiceRecord, assetID: String, id: UUID, writingAttachment: Bool = false) {
    if state?.pendingTranscriptions == nil { state?.pendingTranscriptions = [] }
    state?.pendingTranscriptions?.removeAll { $0.recordID == record.id && $0.expectedVersion == record.version && $0.blocked == true }
    guard state?.pendingTranscriptions?.contains(where: { $0.recordID == record.id && $0.expectedVersion == record.version }) != true else { return }
    state?.pendingTranscriptions?.append(.init(id: id, recordID: record.id, expectedVersion: record.version,
      assetID: assetID, requiresAttachmentPlacement: (writingAttachment || record.meta?.transcriptPlacement == "attachment") ? true : nil,
      expectedUpdatedAt: record.updatedAt))
  }
  private func needsAttachmentPlacement(_ request: QueuedVoiceTranscription) -> Bool {
    request.requiresAttachmentPlacement == true ||
      records.contains { $0.id == request.recordID && $0.meta?.transcriptPlacement == "attachment" }
  }
  private var nextVoiceAdmission: QueuedVoiceTranscription? {
    let candidates = pendingVoiceTranscriptions.filter { request in
      guard request.blocked != true else { return false }
      if let original = UUID(uuidString: request.recordID), deliveryPass?.awaitingReceipt.contains(original) == true { return false }
      return true
    }
    // A queued writing attachment awaiting a service upgrade must not block
    // unrelated voice cards. Return it last so its own probe is still armed.
    if config?.capabilities.voiceAttachmentTranscripts != true,
      let first = candidates.first, needsAttachmentPlacement(first) {
      return candidates.first { !needsAttachmentPlacement($0) } ?? first
    }
    return candidates.first
  }
  private func refreshSharedVoiceCapability(_ client: ServiceClient, owner: WorkspaceIdentity, stamp: UUID) async throws {
    if let gate = voiceCapabilityProbe, gate.until > Date(), gate.path == nil { return }
    let attached = nextVoiceAdmission.map { needsAttachmentPlacement($0) } ?? false
    guard config?.capabilities.supportsVoiceJob(forAttachment: attached) != true else { voiceCapabilityProbe = nil; return }
    if let gate = voiceCapabilityProbe, gate.until > Date(), gate.path == pathRecovery { return }
    // Missing configuration is not an observed downgrade. Propagate transport
    // failures to the delivery lane so manual retry and reconnect can act now.
    let path = pathRecovery
    voiceCapabilityProbe = nil
    do {
      let current = try await readServiceConfiguration(client)
      guard generation == stamp, state?.identity == owner, !Task.isCancelled else { throw CancellationError() }
      if config == nil || (current.capabilities.supportsVoiceJob(forAttachment: attached) &&
        (config?.capabilities.phoneCodeV1 != true || current.capabilities.phoneCodeV1 == true)) {
        config = current
      }
      if config?.capabilities.supportsVoiceJob(forAttachment: attached) != true, voiceCapabilityProbe == nil {
        voiceCapabilityProbe = VoiceGate(Date().addingTimeInterval(60), path: path)
        scheduleCaptureDelivery()
      }
    } catch {
      // A cooldown is not a failed lane. Its timer can fire while another
      // attachment is still uploading in this same delivery pass.
      if generation == stamp, state?.identity == owner, let gate = voiceCapabilityProbe,
        gate.path == nil, gate.until > Date() { return }
      throw error
    }
  }
  private func flushVoiceAdmissions(client: ServiceClient, generation stamp: UUID, attempt: inout DeliveryAttempt?) async throws {
    guard let owner = state?.identity, let first = nextVoiceAdmission else { return }
    guard maySubmitSpeech(first) else { return }
    attempt = DeliveryAttempt(id: first.id, path: pathRecovery)
    try await refreshSharedVoiceCapability(client, owner: owner, stamp: stamp)
    guard generation == stamp, state?.identity == owner else { throw CancellationError() }
    if let gate = voiceCapabilityProbe, gate.until > Date(), gate.path == nil { return }
    guard config?.capabilities.voiceJobs == true else {
      // Leave this lane available to the next probe, including during an
      // unrelated long upload. The card exposes the next check time.
      if voiceCapabilityProbe != nil { return }
      throw WorkspaceError.server("Audio saved. Its shared transcription request is waiting for the service.")
    }
    while let obligation = nextVoiceAdmission {
      guard maySubmitSpeech(obligation) else { return }
      guard generation == stamp, state?.identity == owner, !Task.isCancelled,
        deliveryPass?.stopped != true else { throw CancellationError() }
      if let deadline = obligation.retryDeadline, deadline > Date() { return }
      let retirement = voiceRetirements[obligation.recordID]
      // Reaffirm durability even after a previous failed checkpoint.
      try await persist()
      guard generation == stamp, state?.identity == owner, !Task.isCancelled,
        deliveryPass?.stopped != true else { throw CancellationError() }
      guard retirement == voiceRetirements[obligation.recordID], state?.pendingTranscriptions?.contains(obligation) == true
      else { continue }
      guard maySubmitSpeech(obligation) else { return }
      if config?.capabilities.supportsVoiceJob(forAttachment: needsAttachmentPlacement(obligation)) != true {
        try await refreshSharedVoiceCapability(client, owner: owner, stamp: stamp)
        guard generation == stamp, state?.identity == owner else { throw CancellationError() }
        guard config?.capabilities.supportsVoiceJob(forAttachment: needsAttachmentPlacement(obligation)) == true else { return }
        continue // Recheck the owner, retirement and selected request after suspension.
      }
      do {
        attempt = DeliveryAttempt(id: obligation.id, path: pathRecovery)
        let response = try await client.requestTranscription(recordID: obligation.recordID,
          expectedVersion: obligation.expectedVersion, assetID: obligation.assetID, id: obligation.id,
          expectedUpdatedAt: obligation.expectedUpdatedAt, attachmentOnly: needsAttachmentPlacement(obligation))
        guard generation == stamp, state?.identity == owner else { throw CancellationError() }
        guard retirement == voiceRetirements[obligation.recordID] else { continue }
        guard response.record.id == obligation.recordID, let admitted = response.job,
          admitted.recordID == obligation.recordID, admitted.expectedVersion == obligation.expectedVersion,
          obligation.assetID.map({ admitted.sourceAssetIDs == [$0] }) ?? true else { throw WorkspaceError.invalidResponse }
        try await applyRecords([response.record], accepting: { self.voiceRetirements[obligation.recordID] == retirement })
        guard generation == stamp else { throw CancellationError() }
        guard retirement == voiceRetirements[obligation.recordID] else { continue }
        // A replay can be the first receipt seen after reconnect. A completed
        // failure or review belongs to this request even without a live poll.
        if let saved = records.first(where: { $0.id == obligation.recordID }),
          let result = saved.voiceProcessing, result.id == admitted.id, result.recordID == saved.id,
          saved.hasOriginalAudio, saved.unresolvedVoiceFailure != nil || result.status == "needs_review",
          !recentVoiceWork.contains(where: { $0.id == saved.id }) {
          recentVoiceWork.append(saved)
        }
        if let index = state?.pendingVoiceFeedback?.firstIndex(where: { $0.recordID == obligation.recordID && $0.expectedVersion == obligation.expectedVersion }) {
          state?.pendingVoiceFeedback?[index].jobID = response.job?.id
        }
        state?.pendingTranscriptions?.removeAll { $0.id == obligation.id }
        do { try await persist() } catch {
          if generation == stamp, state?.identity == owner, retirement == voiceRetirements[obligation.recordID] {
            state?.pendingTranscriptions?.append(obligation)
          }
          throw error
        }
        guard generation == stamp, state?.identity == owner else { throw CancellationError() }
        let key = SavedVoiceTextKey(origin: owner.origin, userID: owner.userID, recordID: obligation.recordID,
          version: obligation.expectedVersion, updatedAt: obligation.expectedUpdatedAt)
        if retirement == voiceRetirements[obligation.recordID], savedVoiceRequestIDs[key] == obligation.id {
          acceptedVoiceRequests[key] = obligation.id
        }
      } catch let error as ServiceRequestError where error.retryAfter != nil {
        guard generation == stamp, state?.identity == owner else { throw CancellationError() }
        guard retirement == voiceRetirements[obligation.recordID] else { continue }
        if let index = state?.pendingTranscriptions?.firstIndex(where: { $0.id == obligation.id }) {
          state?.pendingTranscriptions?[index].retryAfter = error.retryAfter
          try await persist()
        }
        // The recording is already acknowledged. Do not pause independent
        // original uploads while the speech service is rate limited.
        return
      } catch let error as ServiceRequestError where error.status == 404 &&
        error.code != "attachment_original_missing" && needsAttachmentPlacement(obligation) {
        guard generation == stamp, state?.identity == owner else { throw CancellationError() }
        guard retirement == voiceRetirements[obligation.recordID] else { continue }
        // A stale capability after reconnect must never fall back to a
        // body-writing endpoint. Keep the original request and let other
        // recordings pass while the attachment endpoint is unavailable.
        config?.capabilities.voiceAttachmentTranscripts = false
        voiceCapabilityProbe = VoiceGate(Date().addingTimeInterval(60), path: pathRecovery)
        scheduleCaptureDelivery()
        continue
      } catch let error as ServiceRequestError where [400, 404, 409, 415, 422].contains(error.status) ||
        (error.status == 403 && error.code == "voice_consent_required") {
        guard generation == stamp, state?.identity == owner else { throw CancellationError() }
        observeVoiceDenial(error, generation: stamp)
        guard retirement == voiceRetirements[obligation.recordID] else { continue }
        state?.pendingVoiceFeedback?.removeAll { $0.recordID == obligation.recordID && $0.expectedVersion == obligation.expectedVersion }
        if let index = state?.pendingTranscriptions?.firstIndex(where: { $0.id == obligation.id }) {
          if error.code == "voice_source_changed" || error.code == "transcription_receipt_missing" {
            state?.pendingTranscriptions?.remove(at: index)
          } else {
            state?.pendingTranscriptions?[index].blocked = true
          }
          try await persist()
        }
        // A changed/deleted source is a terminal admission failure. It cannot
        // be retried against the edited version without a fresh user action.
        detailError = error.code == "voice_consent_required"
          ? "Audio saved. Review transcription permission before trying again."
          : "The original changed. Review it before transcribing again."
      }
    }
  }
  // The Notes card, a requested follow-up and a chat attachment can observe
  // the same job. Use one GET and one server cooldown across all three.
  private func readVoiceJob(_ recordID: String, job: String, client: ServiceClient) async throws -> VoiceJobResponse {
    guard let owner = voiceTranscriptionOwner, !Task.isCancelled else { throw CancellationError() }
    let key = VoiceReadKey(record: recordID, job: job), stamp = generation
    let now = Date()
    voiceReadBackoff = voiceReadBackoff.filter { $0.value.until > now }
    if let deadline = voiceReadBackoff[key]?.until {
      throw ServiceRequestError(status: 429, message: "Waiting to check this recording.", retryAfter: deadline)
    }
    if voiceReads[key] == nil {
      voiceReads[key] = (UUID(), Task { try await client.transcription(recordID) })
    }
    guard let read = voiceReads[key] else { throw CancellationError() }
    let result = await read.task.result
    guard generation == stamp, voiceTranscriptionOwner == owner else { throw CancellationError() }
    if voiceReads[key]?.id == read.id {
      voiceReads[key] = nil
      if case let .failure(error) = result {
        if let deadline = (error as? ServiceRequestError)?.retryAfter { voiceReadBackoff[key] = VoiceGate(deadline) }
        observeVoiceDenial(error, generation: stamp)
      }
    }
    try Task.checkCancellation()
    return try result.get()
  }

  private func flushVoiceFeedback(client: ServiceClient, generation stamp: UUID) async {
    guard let owner = state?.identity,
      state?.pendingVoiceFeedback?.contains(where: { $0.needsReview != true }) == true else { return }
    if config == nil { await discoverConfiguration() }
    guard generation == stamp, state?.identity == owner, config?.capabilities.voiceJobs == true else { return }
    for request in state?.pendingVoiceFeedback ?? [] {
      guard !recordingOnly else { return }
      guard request.needsReview != true, let jobID = request.jobID, generation == stamp, state?.identity == owner else { continue }
      if request.expectedVersion != 1 {
        // Restored requests for an already edited capture require a fresh
        // decision. They can never satisfy the creation-only contract.
        await retainFeedbackForReview(request, owner: owner, generation: stamp)
        continue
      }
      let retirement = voiceFeedbackRetirements[request.recordID]
      guard state?.pendingVoiceFeedback?.contains(request) == true else { continue }
      do {
        let result = try await readVoiceJob(request.recordID, job: jobID, client: client)
        guard !recordingOnly else { return }
        guard generation == stamp, state?.identity == owner else { return }
        guard retirement == voiceFeedbackRetirements[request.recordID], state?.pendingVoiceFeedback?.contains(request) == true else { continue }
        guard let job = result.job else {
          state?.pendingVoiceFeedback?.removeAll { $0.id == request.id }
          try await persist()
          continue
        }
        if job.id == jobID, job.isActive { continue }
        if job.id != jobID || job.status == "needs_review" || (job.status == "complete" && result.record.version != request.expectedVersion + 1) {
          await retainFeedbackForReview(request, owner: owner, generation: stamp)
          continue
        }
        if job.status == "complete", config?.capabilities.ai != true { continue }
        var run: ServiceRun?
        // This queue contains a deliberate per-capture AI choice, checkpointed
        // before save acknowledgement. Ordinary reads never manufacture it.
        if job.id == jobID, job.status == "complete", result.record.version == request.expectedVersion + 1,
          !result.record.text.isEmpty, config?.capabilities.ai == true,
          result.record.recordingIDs.count == 1, result.record.assets?.count == 1 {
          if config?.capabilities.recordActivity == true {
            enqueueRecordFeedback(result.record, id: request.id, includeTranscript: request.includeTranscript == true, captureEvent: true)
          } else {
            run = try await client.feedback(result.record, idempotency: request.id, includeTranscript: request.includeTranscript == true, captureEvent: true)
            guard generation == stamp, state?.identity == owner else { return }
            guard retirement == voiceFeedbackRetirements[request.recordID],
              state?.pendingVoiceFeedback?.contains(request) == true else { continue }
          }
        }
        state?.pendingVoiceFeedback?.removeAll { $0.id == request.id }
        do { try await persist() } catch {
          if generation == stamp, state?.identity == owner, retirement == voiceFeedbackRetirements[request.recordID] {
            state?.pendingVoiceFeedback?.append(request)
          }
          throw error
        }
        guard generation == stamp, state?.identity == owner, !Task.isCancelled else { return }
        if let run, retirement == voiceFeedbackRetirements[request.recordID] { watch(run) }
      } catch let error as ServiceRequestError where error.status == 409 {
        await retainFeedbackForReview(request, owner: owner, generation: stamp)
      } catch {
        guard generation == stamp, state?.identity == owner else { return }
        guard retirement == voiceFeedbackRetirements[request.recordID] else { continue }
        detailError = "Audio saved. Your requested AI feedback is still waiting to sync."
      }
    }
  }
  func voiceFeedbackNeedsReview(for record: ServiceRecord) -> Bool {
    state?.pendingVoiceFeedback?.contains { $0.recordID == record.id && $0.needsReview == true } == true
  }
  private func retainFeedbackForReview(_ request: QueuedVoiceFeedback, owner: WorkspaceIdentity, generation stamp: UUID) async {
    guard generation == stamp, state?.identity == owner,
      let index = state?.pendingVoiceFeedback?.firstIndex(where: { $0.id == request.id }) else { return }
    state?.pendingVoiceFeedback?[index].needsReview = true
    do { try await persist() } catch { }
    guard generation == stamp else { return }
    detailError = "The record changed before your requested AI feedback. Review it and ask again when ready."
  }
  func transcribeSavedVoice(_ record: ServiceRecord, requestID: UUID, assetID: String? = nil) async -> Bool {
    let supportsJobs = config?.capabilities.supportsVoiceJob(forAttachment: record.meta?.transcriptPlacement == "attachment") == true
    func eligible(_ value: ServiceRecord) -> Bool {
      if !supportsJobs { return value.canTranscribeOriginalAudio }
      return value.hasOriginalAudio &&
        config?.capabilities.supportsVoiceJob(forAttachment: value.meta?.transcriptPlacement == "attachment") == true
    }
    guard let owner = state?.identity, eligible(record) else { return false }
    let cached = currentSavedRecord(record.id, owner: owner)
    let inspected = selectedRecord?.id == record.id && inspectedRecord?.record.id == record.id ? inspectedRecord?.record : nil
    guard !recordTrashTombstones.contains(record.id),
      let current = RecordMerge.apply(existing: [cached].compactMap({ $0 }), incoming: [inspected].compactMap({ $0 })).first,
      current.version == record.version, current.updatedAt == record.updatedAt, eligible(current) else { return false }
    // A failed job can belong to another original (or several). Never
    // reinterpret "retry" as permission to send whichever file is first.
    let target: String
    if let assetID {
      guard supportsJobs, record.recordingIDs.contains(assetID), current.recordingIDs.contains(assetID) else { return false }
      target = assetID
    } else {
      guard let only = singleVoiceTarget(record), singleVoiceTarget(current) == only else { return false }
      target = only
    }
    let key = voiceTextKey(record, owner: owner)
    guard !voiceTextState(for: record).isPending else { return false }
    guard let client, canTranscribeVoice, config?.voice?.recordTranscript == true else {
      savedVoiceTextStates[key] = .failed
      return false
    }
    // For shared jobs the outbox owns the retry key. A distinct explicit
    // selection must never inherit another original's idempotency body.
    let stableID = supportsJobs ? requestID : (savedVoiceRequestIDs[key] ?? requestID)
    savedVoiceRequestIDs[key] = stableID
    savedVoiceTextStates[key] = .inProgress
    let stamp = generation
    do {
      if supportsJobs {
        defer {
          if generation == stamp, acceptedVoiceRequests[key] == stableID { acceptedVoiceRequests[key] = nil }
        }
        if !records.contains(current) {
          // A filtered page or inspector may be the only place this restored
          // edition has appeared. Pin that verified snapshot with the request
          // so sync can check it even after the filter closes or we relaunch.
          try await applyRecords([current], accepting: {
            self.generation == stamp && self.voiceTranscriptionOwner == owner &&
              self.savedVoiceRequestIDs[key] == stableID && !self.recordTrashTombstones.contains(record.id)
          })
          guard generation == stamp, voiceTranscriptionOwner == owner,
            savedVoiceRequestIDs[key] == stableID, records.contains(current),
            canTranscribeVoice, config?.capabilities.voiceJobs == true,
            config?.voice?.recordTranscript == true else { throw CancellationError() }
        }
        enqueueVoiceAdmission(record, assetID: target, id: stableID)
        // Manual and automatic work share one writer. Join without inheriting
        // cancellation from an inspector that the user has already dismissed.
        let writer = deliveryPass?.voiceWork ?? startDelivery(only: .voice).first
        try await persist()
        guard generation == stamp, state?.identity == owner else { return false }
        await writer?.value
        guard generation == stamp, state?.identity == owner, savedVoiceRequestIDs[key] == stableID else { return false }
        savedVoiceTextStates.removeValue(forKey: key); savedVoiceRequestIDs.removeValue(forKey: key)
        return acceptedVoiceRequests[key] == stableID
      }
      let result = try await client.transcribe(record: record, id: stableID)
      guard generation == stamp, state?.identity == owner, savedVoiceRequestIDs[key] == stableID else { return false }
      try await applyRecords([result.record], accepting: { self.savedVoiceRequestIDs[key] == stableID })
      try await persist()
      guard generation == stamp, state?.identity == owner, savedVoiceRequestIDs[key] == stableID else { return false }
      savedVoiceTextStates.removeValue(forKey: key); savedVoiceRequestIDs.removeValue(forKey: key)
      if selectedRecord?.id == record.id { await open(result.record) }
      return true
    } catch {
      if generation == stamp, state?.identity == owner {
        observeVoiceDenial(error, generation: stamp)
        guard savedVoiceRequestIDs[key] == stableID else { return false }
        savedVoiceTextStates[key] = .failed
        detailError = "The recording is saved. Transcription didn’t finish; try again."
      }
      return false
    }
  }
  private func ownsRecordTrash(_ owner: WorkspaceIdentity) -> Bool {
    guard activation == nil, state?.identity == owner, let session,
      let url = URL(string: serverAddress) else { return false }
    return (try? WorkspaceIdentity(baseURL: url, userID: session.user.id)) == owner
  }
  private func resetRecordTrash() {
    checkingDeletions = nil
    deferredTrashNotice = nil
    recordReads.removeAll()
    invalidateTrashLoad()
    trashRecords = []; nextTrashCursor = nil; hasLoadedRecordTrash = false
    recordTrashError = nil; recordTrashNotice = nil; recordTrashBusy = []
    restoringWords.removeAll()
    recordDeleteKeys = [:]; recordRestoreKeys = [:]; recordTrashTombstones = []; recordTrashMutation = UUID()
  }
  private func invalidateTrashLoad(reload: Bool = false) {
    let wasLoading = loadingRecordTrash
    trashLoadID = nil; loadingRecordTrash = false
    if reload && wasLoading {
      Task { @MainActor [weak self] in await self?.loadRecordTrash() }
    }
  }
  private func beginRecordTrashMutation(_ id: String) {
    recordReads[id] = nil
    recordTrashMutation = UUID()
    resetRecordPaging()
  }
  private func recordTrashBoundary(_ id: String, sequence: Int?) -> [String: Int] {
    guard let sequence, sequence > 0 else { return [:] }
    return [id: sequence]
  }
  private func recordTrashAcknowledgmentIsObsolete(_ id: String, sequence: Int?) -> Bool {
    guard let sequence else { return false }
    return (state?.recordTrashSyncBarriers?[id] ?? 0) > sequence
  }
  private func checkRecordTrashSync(_ stamp: UUID, mutation: UUID) throws {
    guard generation == stamp, !syncPaused else { throw CancellationError() }
    guard recordTrashMutation == mutation else { throw RecordTrashSyncRestart() }
  }
  func dismissRecordTrashError() { recordTrashError = nil }
  func expireRecordTrashNotice(_ id: UUID, now: Date = Date()) {
    guard let notice = recordTrashNotice, notice.id == id,
      now.timeIntervalSince(notice.shownAt) >= 6 else { return }
    recordTrashNotice = nil
  }
  func loadRecordTrash(more: Bool = false) async {
    guard !networkPathOffline, supportsRecordTrash, let owner = state?.identity, ownsRecordTrash(owner),
      let client, !loadingRecordTrash else { return }
    let cursor = more ? nextTrashCursor : nil
    guard !more || cursor != nil else { return }
    let stamp = generation, request = UUID()
    trashLoadID = request; loadingRecordTrash = true
    defer { if trashLoadID == request { trashLoadID = nil; loadingRecordTrash = false } }
    do {
      let page = try await client.recordTrash(cursor: cursor)
      guard generation == stamp, ownsRecordTrash(owner), trashLoadID == request else { return }
      var values = more ? trashRecords : []
      for value in page.records {
        values.removeAll { $0.id == value.id }; values.append(value)
      }
      trashRecords = values; nextTrashCursor = page.nextCursor
      hasLoadedRecordTrash = true; recordTrashError = nil
    } catch {
      if generation == stamp, ownsRecordTrash(owner), trashLoadID == request {
        recordTrashError = friendly(error)
      }
    }
  }
  private func reconcileRecordTrashConflict(_ id: String, client: ServiceClient,
    owner: WorkspaceIdentity, stamp: UUID) async {
    await loadRecordTrash()
    guard generation == stamp, ownsRecordTrash(owner) else { return }
    let knownSequence = state?.recordTrashSyncBarriers?[id] ?? 0
    let knownMutation = recordTrashMutation
    do {
      let current = try await client.record(id).record
      guard generation == stamp, ownsRecordTrash(owner), current.id == id,
        (state?.recordTrashSyncBarriers?[id] ?? 0) == knownSequence,
        recordTrashMutation == knownMutation else { return }
      beginRecordTrashMutation(id)
      let readbackMutation = recordTrashMutation
      recordTrashTombstones.remove(id)
      try await applyRecords([current], restoring: [id],
        accepting: { (self.state?.recordTrashSyncBarriers?[id] ?? 0) == knownSequence
          && self.recordTrashMutation == readbackMutation })
      guard generation == stamp, ownsRecordTrash(owner),
        (state?.recordTrashSyncBarriers?[id] ?? 0) == knownSequence,
        recordTrashMutation == readbackMutation else { return }
      if recordTrashNotice?.receipt.recordID == id { recordTrashNotice = nil }
      try await persist()
    } catch let failure as ServiceRequestError where failure.recordReadUnavailable {
      guard generation == stamp, ownsRecordTrash(owner),
        (state?.recordTrashSyncBarriers?[id] ?? 0) == knownSequence,
        recordTrashMutation == knownMutation else { return }
      beginRecordTrashMutation(id)
      let readbackMutation = recordTrashMutation
      try? await applyRecords([], deleting: [id],
        accepting: { (self.state?.recordTrashSyncBarriers?[id] ?? 0) == knownSequence
          && self.recordTrashMutation == readbackMutation })
      if generation == stamp, ownsRecordTrash(owner) { try? await persist() }
    } catch { /* Keep the original operation error and loaded recovery state. */ }
  }
  func expireDeferredTrashNotice(_ id: UUID) {
    if deferredTrashNotice == id { deferredTrashNotice = nil }
  }
  private func hasNoLocalRecordEdits(_ id: String, owner: WorkspaceIdentity, stamp: UUID) async -> Bool {
    let slots = [RecordEditDraft.Field.body, .transcript].map {
      RecordEditDraft.Slot(owner: owner, recordID: id, field: $0)
    }
    func noActiveEdits() -> Bool {
      generation == stamp && ownsRecordTrash(owner) && !pending.contains { $0.recordID == id } &&
        !slots.contains { openEditors[$0.key] != nil || editorWrites[$0.key] != nil }
    }
    guard noActiveEdits() else { return false }
    for slot in slots {
      do {
        if let saved = try await cache.editorDraft(slot), state?.acceptedEditorDrafts?[slot.key] != saved.localID {
          return false
        }
      } catch { return false }
    }
    return noActiveEdits()
  }
  @discardableResult func keepDeferredRecord(_ item: DeferredRecordDeletion, owner: WorkspaceIdentity) async -> Bool {
    guard ownsRecordTrash(owner), item.phase != .submitted, deferredDeletions.contains(item),
      !recordTrashBusy.contains(item.recordID) else { return false }
    let stamp = generation, token = UUID()
    recordTrashBusy.insert(item.recordID)
    defer {
      diskDecisions[token] = nil
      if generation == stamp { recordTrashBusy.remove(item.recordID) }
    }
    diskDecisions[token] = .cancelledDeletion(item)
    state?.deferredDeletions?.removeAll { $0.id == item.id }
    do { try await persist(confirming: token) } catch {
      if generation == stamp, ownsRecordTrash(owner) {
        state?.deferredDeletions = deferredDeletions + [item]
        recordTrashError = "Couldn’t save Undo. The request is still pending."
      }
      return false
    }
    guard generation == stamp, ownsRecordTrash(owner) else { return false }
    expireDeferredTrashNotice(item.id)
    return true
  }
  private func queueDeletion(_ record: ServiceRecord, owner: WorkspaceIdentity) async -> Bool {
    guard let item = DeferredRecordDeletion(record),
      let current = currentSavedRecord(record.id, owner: owner), item.matches(current),
      recordDeleteKeys[record.id + ":" + String(record.version)] == nil else {
      recordTrashError = "Check this note online before deleting it."
      return false
    }
    let stamp = generation, token = UUID()
    recordTrashBusy.insert(record.id)
    defer {
      diskDecisions[token] = nil
      if generation == stamp { recordTrashBusy.remove(record.id) }
    }
    diskDecisions[token] = .queuedDeletion(item.id)
    state?.deferredDeletions = deferredDeletions + [item]
    do { try await persist(confirming: token) } catch {
      if generation == stamp, ownsRecordTrash(owner) {
        state?.deferredDeletions?.removeAll { $0.id == item.id }
        recordTrashError = "Couldn’t save the deletion request. The note is still here."
      }
      return false
    }
    guard generation == stamp, ownsRecordTrash(owner), deferredDeletions.contains(item) else { return false }
    recordTrashError = nil
    deferredTrashNotice = item.id
    if !networkPathOffline { Task { [weak self] in await self?.reconcileDeferredDeletions() } }
    return true
  }
  private func requireTrashReview(_ item: DeferredRecordDeletion) async {
    guard let index = deferredDeletions.firstIndex(where: { $0.id == item.id }) else { return }
    state?.deferredDeletions?[index].phase = .review
    deferredTrashNotice = item.id
    try? await persist()
  }
  func reconcileDeferredDeletions() async {
    guard !networkPathOffline, !syncPaused, checkingDeletions == nil,
      let owner = identity, ownsRecordTrash(owner), let client else { return }
    let work = deferredDeletions.filter { $0.phase != .review }
    guard !work.isEmpty else { return }
    let stamp = generation
    checkingDeletions = stamp
    defer { if checkingDeletions == stamp { checkingDeletions = nil } }
    if config == nil { await discoverConfiguration() }
    for item in work {
      guard generation == stamp, ownsRecordTrash(owner), !Task.isCancelled, !syncPaused,
        !networkPathOffline, supportsRecordTrash else { return }
      let id = item.recordID
      guard deferredDeletions.contains(item), !recordTrashBusy.contains(id), !restoringWords.contains(id) else { continue }
      let remote: ServiceRecord
      do { remote = try await client.record(id).record }
      catch {
        guard generation == stamp, ownsRecordTrash(owner), deferredDeletions.contains(item) else { continue }
        if let error = error as? ServiceRequestError, error.recordReadUnavailable {
          // A committed deletion makes the preflight read return 404. Replay
          // only its durable key and exact basis to recover the Undo receipt.
          // Never offer "keep" while the server may already have moved it.
          if error.status == 404, item.phase == .submitted,
            let saved = currentSavedRecord(id, owner: owner), item.matches(saved),
            await hasNoLocalRecordEdits(id, owner: owner, stamp: stamp),
            generation == stamp, ownsRecordTrash(owner), !syncPaused, !networkPathOffline,
            !Task.isCancelled, supportsRecordTrash, deferredDeletions.contains(item),
            !recordTrashBusy.contains(id), !recordTrashTombstones.contains(id),
            currentSavedRecord(id, owner: owner).map(item.matches) == true {
            _ = await sendRecordDeletion(saved, owner: owner, client: client, deferred: item)
          } else if generation == stamp, ownsRecordTrash(owner), deferredDeletions.contains(item) {
            await reconcileRecordTrashConflict(id, client: client, owner: owner, stamp: stamp)
          }
        }
        continue
      }
      guard generation == stamp, ownsRecordTrash(owner), deferredDeletions.contains(item),
        !recordTrashBusy.contains(id) else { continue }
      guard item.matches(remote), !recordTrashTombstones.contains(id),
        currentSavedRecord(id, owner: owner).map(item.matches) != false,
        await hasNoLocalRecordEdits(id, owner: owner, stamp: stamp) else {
        if generation == stamp, ownsRecordTrash(owner) { await requireTrashReview(item) }
        continue
      }
      guard generation == stamp, ownsRecordTrash(owner), !syncPaused, !networkPathOffline,
        !Task.isCancelled, supportsRecordTrash, deferredDeletions.contains(item),
        !recordTrashBusy.contains(id) else { continue }
      _ = await sendRecordDeletion(remote, owner: owner, client: client, deferred: item)
    }
  }
  @discardableResult func deleteRecord(_ record: ServiceRecord, owner: WorkspaceIdentity) async -> Bool {
    guard canRequestRecordTrash, ownsRecordTrash(owner), let client, !restoringWords.contains(record.id),
      (records.contains(where: { $0.id == record.id })
        || (recordTagScope.snapshot.identity == owner
          && recordTagScope.snapshot.rows.contains(where: { $0.id == record.id }))),
      !recordTrashBusy.contains(record.id), !deferredDeletions.contains(where: { $0.recordID == record.id }) else { return false }
    let epoch = generation
    guard await hasNoLocalRecordEdits(record.id, owner: owner, stamp: epoch) else {
      if generation == epoch, ownsRecordTrash(owner) {
        recordTrashError = "Finish or keep your local edits before deleting this note."
      }
      return false
    }
    guard generation == epoch, ownsRecordTrash(owner), !recordTrashBusy.contains(record.id), !restoringWords.contains(record.id),
      !deferredDeletions.contains(where: { $0.recordID == record.id }) else { return false }
    if networkPathOffline { return await queueDeletion(record, owner: owner) }
    guard supportsRecordTrash else { return false }
    return await sendRecordDeletion(record, owner: owner, client: client, deferred: nil)
  }
  private func sendRecordDeletion(_ record: ServiceRecord, owner: WorkspaceIdentity,
    client: ServiceClient, deferred: DeferredRecordDeletion?) async -> Bool {
    let stamp = generation, key = record.id + ":" + String(record.version)
    let request: RecordDeleteKey
    if let deferred {
      request = RecordDeleteKey(id: deferred.id, voiceJob: deferred.voiceJob, updatedAt: deferred.updatedAt)
    } else if let previous = recordDeleteKeys[key], previous.voiceJob == record.voiceJobToRetire,
      previous.updatedAt == record.updatedAt {
      request = previous
    } else {
      request = RecordDeleteKey(id: UUID(), voiceJob: record.voiceJobToRetire, updatedAt: record.updatedAt)
    }
    recordDeleteKeys[key] = request
    beginRecordTrashMutation(record.id)
    recordTrashBusy.insert(record.id); recordTrashError = nil
    defer { if generation == stamp { recordTrashBusy.remove(record.id) } }
    var acknowledgedSequence: Int?
    do {
      if let deferred, deferred.phase == .waiting {
        guard let index = deferredDeletions.firstIndex(of: deferred) else { return false }
        let token = UUID()
        diskDecisions[token] = .submittedDeletion(deferred.id)
        defer { diskDecisions[token] = nil }
        state?.deferredDeletions?[index].phase = .submitted
        do { try await persist(confirming: token) } catch {
          if generation == stamp, let row = deferredDeletions.firstIndex(where: { $0.id == deferred.id && $0.phase == .submitted }) {
            state?.deferredDeletions?[row].phase = .waiting
            if recordDeleteKeys[key] == request { recordDeleteKeys[key] = nil }
          }
          throw error
        }
        guard await hasNoLocalRecordEdits(record.id, owner: owner, stamp: stamp),
          generation == stamp, ownsRecordTrash(owner), !Task.isCancelled, supportsRecordTrash,
          !syncPaused, !networkPathOffline,
          deferredDeletions.contains(where: { $0.id == deferred.id && $0.phase == .submitted }) else { return false }
      }
      let receipt = try await client.deleteRecord(record, requestID: request.id)
      guard generation == stamp, ownsRecordTrash(owner) else { return false }
      guard receipt.deleted, receipt.recordID == record.id, receipt.version == record.version,
        RecordTimestamp.date(receipt.deletedAt) != nil, RecordTimestamp.date(receipt.expiresAt) != nil
      else { throw WorkspaceError.invalidResponse }
      acknowledgedSequence = receipt.syncSeq
      if recordTrashAcknowledgmentIsObsolete(record.id, sequence: receipt.syncSeq) {
        if recordDeleteKeys[key] == request { recordDeleteKeys[key] = nil }
        if recordTrashNotice?.receipt.recordID == record.id { recordTrashNotice = nil }
        if generation == stamp, ownsRecordTrash(owner) {
          recordTrashError = "This note changed on another device. Reopen it before deleting."
        }
        return false
      }
      beginRecordTrashMutation(record.id)
      invalidateTrashLoad()
      if let job = request.voiceJob { retiredVoiceReads.insert(.init(record: record.id, job: job)) }
      try await applyRecords([], deleting: [record.id],
        accepting: { !self.recordTrashAcknowledgmentIsObsolete(record.id, sequence: receipt.syncSeq) },
        syncSequences: recordTrashBoundary(record.id, sequence: receipt.syncSeq))
      guard generation == stamp, ownsRecordTrash(owner) else { return false }
      guard !recordTrashAcknowledgmentIsObsolete(record.id, sequence: receipt.syncSeq) else { throw RecordTrashSyncRestart() }
      trashRecords.removeAll { $0.id == record.id }
      var original = record
      if original.voiceJobToRetire != nil { original.voiceProcessing = nil }
      trashRecords.insert(TrashedRecord(record: original, deletedAt: receipt.deletedAt, expiresAt: receipt.expiresAt), at: 0)
      if selectedRecord?.id == record.id { resetRecordDetail() }
      recordTrashNotice = RecordTrashNotice(owner: owner, receipt: receipt, shownAt: Date())
      totalRecords = max(records.count, totalRecords - 1)
      try await persist()
      return generation == stamp && ownsRecordTrash(owner)
    } catch {
      guard generation == stamp, ownsRecordTrash(owner) else { return false }
      if recordTrashAcknowledgmentIsObsolete(record.id, sequence: acknowledgedSequence) {
        if recordDeleteKeys[key] == request { recordDeleteKeys[key] = nil }
        if recordTrashNotice?.receipt.recordID == record.id { recordTrashNotice = nil }
        if generation == stamp, ownsRecordTrash(owner) {
          recordTrashError = "This note changed on another device. Reopen it before deleting."
        }
        return false
      }
      let message = friendly(error)
      if let deferred, let failure = error as? ServiceRequestError,
        (400..<500).contains(failure.status), ![408, 429].contains(failure.status),
        !failure.recordReadUnavailable, failure.status != 409 {
        await requireTrashReview(deferred)
        guard generation == stamp, ownsRecordTrash(owner) else { return false }
      }
      if let service = error as? ServiceRequestError, [409, 410].contains(service.status)
        || (deferred != nil && service.recordReadUnavailable) {
        // A proved obsolete operation is retired only for the next independent
        // user action. This call never retries with a new deletion identity.
        if service.code == "stale_deletion", recordDeleteKeys[key] == request {
          recordDeleteKeys[key] = nil
        }
        await reconcileRecordTrashConflict(record.id, client: client, owner: owner, stamp: stamp)
        if let deferred, service.status == 409, generation == stamp, ownsRecordTrash(owner) {
          await requireTrashReview(deferred)
        }
      }
      if generation == stamp, ownsRecordTrash(owner) { recordTrashError = message }
      return false
    }
  }
  @discardableResult func restoreRecord(_ receipt: RecordDeletionReceipt, owner: WorkspaceIdentity) async -> Bool {
    guard supportsRecordTrash, ownsRecordTrash(owner), let client,
      !recordTrashBusy.contains(receipt.recordID) else { return false }
    let stamp = generation, key = receipt.recordID + ":" + receipt.deletedAt
    let request = recordRestoreKeys[key] ?? UUID()
    recordRestoreKeys[key] = request
    beginRecordTrashMutation(receipt.recordID)
    recordTrashBusy.insert(receipt.recordID); recordTrashError = nil
    defer { if generation == stamp { recordTrashBusy.remove(receipt.recordID) } }
    var acknowledgedSequence: Int?
    do {
      let restored = try await client.restoreRecord(receipt, requestID: request)
      guard generation == stamp, ownsRecordTrash(owner) else { return false }
      guard restored.restored, restored.record.id == receipt.recordID,
        restored.record.version >= receipt.version else { throw WorkspaceError.invalidResponse }
      acknowledgedSequence = restored.syncSeq
      if recordTrashAcknowledgmentIsObsolete(receipt.recordID, sequence: restored.syncSeq) {
        if recordRestoreKeys[key] == request { recordRestoreKeys[key] = nil }
        if recordTrashNotice?.receipt.recordID == receipt.recordID { recordTrashNotice = nil }
        if generation == stamp, ownsRecordTrash(owner) {
          recordTrashError = "This note changed on another device. Open Trash to review its current state."
        }
        return false
      }
      beginRecordTrashMutation(receipt.recordID)
      invalidateTrashLoad()
      let wasMissing = !records.contains(where: { $0.id == receipt.recordID })
      recordTrashTombstones.remove(receipt.recordID)
      try await applyRecords([restored.record], restoring: [receipt.recordID],
        accepting: { !self.recordTrashAcknowledgmentIsObsolete(receipt.recordID, sequence: restored.syncSeq) },
        syncSequences: recordTrashBoundary(receipt.recordID, sequence: restored.syncSeq))
      guard generation == stamp, ownsRecordTrash(owner) else { return false }
      guard !recordTrashAcknowledgmentIsObsolete(receipt.recordID, sequence: restored.syncSeq) else { throw RecordTrashSyncRestart() }
      trashRecords.removeAll { $0.id == receipt.recordID && $0.deletedAt == receipt.deletedAt }
      recordDeleteKeys[receipt.recordID + ":" + String(receipt.version)] = nil
      if recordTrashNotice?.receipt.recordID == receipt.recordID,
        recordTrashNotice?.receipt.deletedAt == receipt.deletedAt { recordTrashNotice = nil }
      if wasMissing { totalRecords += 1 }
      try await persist()
      return generation == stamp && ownsRecordTrash(owner)
    } catch {
      guard generation == stamp, ownsRecordTrash(owner) else { return false }
      if recordTrashAcknowledgmentIsObsolete(receipt.recordID, sequence: acknowledgedSequence) {
        if recordRestoreKeys[key] == request { recordRestoreKeys[key] = nil }
        if recordTrashNotice?.receipt.recordID == receipt.recordID { recordTrashNotice = nil }
        if generation == stamp, ownsRecordTrash(owner) {
          recordTrashError = "This note changed on another device. Open Trash to review its current state."
        }
        return false
      }
      let message = friendly(error)
      if let service = error as? ServiceRequestError, [409, 410].contains(service.status) {
        await reconcileRecordTrashConflict(receipt.recordID, client: client, owner: owner, stamp: stamp)
      }
      if generation == stamp, ownsRecordTrash(owner) { recordTrashError = message }
      return false
    }
  }
  var requestedNoteChat: RecordReplyContext?
  func requestNoteChat(_ record: ServiceRecord) {
    guard let owner = identity else { return }
    requestedNoteChat = RecordReplyContext(record: record, owner: owner, sessionID: writingSessionID)
  }
  private func confirmLocalQuote(_ operation: UUID, text: String, record: ServiceRecord) {
    guard !recordTrashTombstones.contains(record.id),
      let capture = pending.first(where: { $0.recordID == record.id }),
      capture.originalUnavailable != true, capture.revokedQuoteOperations?.contains(operation) != true,
      let receipt = NoteQuoteReceipt(operation: operation, record: record, text: text) else { return }
    let active = references
    state?.rememberQuote(receipt, protecting: active)
  }
  func confirmedReference(_ source: SourceReference) -> SourceReference? {
    guard source.localOperation != nil else { return source.version > 0 ? source : nil }
    guard !recordTrashTombstones.contains(source.recordID),
      !pending.contains(where: { $0.recordID == source.recordID }) else { return nil }
    return state?.confirmedQuote(source)
  }
  func canQueueQuote(_ source: SourceReference) -> Bool {
    guard !recordTrashTombstones.contains(source.recordID) else { return false }
    guard let operation = source.localOperation else { return source.version > 0 }
    guard source.version == 0, !recordTrashTombstones.contains(source.recordID) else { return false }
    if pending.contains(where: { $0.recordID == source.recordID &&
      ($0.syncBlocked == true || $0.revokedQuoteOperations?.contains(operation) == true) }) { return false }
    if state?.confirmedQuote(source) != nil { return true }
    guard let capture = pending.first(where: { $0.recordID == source.recordID }),
      capture.syncBlocked != true, capture.originalUnavailable != true else { return false }
    if capture.id == operation, capture.acknowledgedOriginal == nil {
      return capture.text.utf8.elementsEqual(source.quote.utf8)
    }
    return capture.textRevisions?.contains {
      $0.id == operation && $0.text.utf8.elementsEqual(source.quote.utf8)
    } == true
  }
  func changeRecoveredQuote(_ source: SourceReference, in draft: QueuedMessage,
    to replacement: ServiceRecord?, epoch: UUID) async throws {
    guard epoch == connectionOwnerEpoch, draft.canReviewQuotes,
      let saved = conversationUnsentMessageDrafts.first(where: { $0.id == draft.id }),
      saved.canReviewQuotes, saved.sources == draft.sources, saved.noteEditTarget == nil, saved.messageOnlyText == nil,
      saved.wireBody == nil, saved.noteResearch != true, !committingMessages.contains(saved.id),
      let index = state?.messageDrafts?.firstIndex(where: { $0.id == saved.id }),
      let position = saved.sources.firstIndex(of: source) else { throw CancellationError() }
    var next = saved.sources
    if let record = replacement {
      guard record.version > 0, !recordTrashTombstones.contains(record.id),
        !pending.contains(where: { $0.recordID == record.id }),
        !next.contains(where: { $0.citationKey == record.reference.citationKey }) else {
        throw WorkspaceError.server("This version changed. Open the note to quote it again.")
      }
      next[position] = record.reference
    } else { next.remove(at: position) }
    committingMessages.insert(saved.id)
    defer { if generation == epoch { committingMessages.remove(saved.id) } }
    state?.messageDrafts?[index].sources = next
    state?.messageDrafts?[index].reviewingQuotes = next.isEmpty ? nil : true
    state?.messageDrafts?[index].rejectedQuote = nil
    if next.isEmpty { state?.messageDrafts?[index].referenceDay = nil }
    do { try await persist() }
    catch {
      if generation == epoch, let i = state?.messageDrafts?.firstIndex(where: { $0.id == saved.id }),
        state?.messageDrafts?[i].sources == next {
        state?.messageDrafts?[i].sources = saved.sources
        state?.messageDrafts?[i].reviewingQuotes = saved.reviewingQuotes
        state?.messageDrafts?[i].rejectedQuote = saved.rejectedQuote
        state?.messageDrafts?[i].referenceDay = saved.referenceDay
      }
      throw error
    }
  }
  func localQuote(for capture: QueuedCapture) -> SourceReference? {
    guard hasCurrentComposer, !savingMessage, noteEditTarget == nil, !selectingMessages,
      !recordTrashTombstones.contains(capture.recordID), capture.syncBlocked != true,
      capture.id.uuidString.lowercased() == capture.recordID, capture.originalUnavailable != true,
      capture.conflictedTextRevision == nil, !committingCaptures.contains(capture.id),
      capture.asset == nil, capture.retainedMedia.isEmpty,
      capture.acknowledgedOriginal == nil || capture.textRevisions?.last != nil,
      capture.textRevisions?.last?.acceptsComparisonOnly != true,
      references.isEmpty || (config?.capabilities.focusedCardDiscussions == true && references.count < 20),
      !references.contains(where: { $0.recordID == capture.recordID }) else { return nil }
    let record = capture.localRecord
    guard record.kind == "text", record.assets?.isEmpty != false, record.meta?.transcript == nil,
      !record.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
      record.text.utf8.count <= 16_000 else { return nil }
    let operation = capture.textRevisions?.last?.id ?? capture.id
    guard capture.revokedQuoteOperations?.contains(operation) != true else { return nil }
    return SourceReference(recordID: capture.recordID, version: 0, quote: record.text, localOperation: operation)
  }
  func selectLocalQuote(_ source: SourceReference, epoch: UUID?) {
    guard let epoch, epoch == connectionOwnerEpoch else { return }
    guard let current = pending.first(where: { $0.recordID == source.recordID }),
      let live = localQuote(for: current), live == source, live.quote.utf8.elementsEqual(source.quote.utf8)
    else {
      error = "This version changed. Open the note to quote it again."
      return
    }
    if reference == nil {
      reference = live
      referenceRecordSnapshot = nil
    } else { additionalReferences.append(live) }
    referenceSelectionRevision &+= 1
    scheduleChatDraftSave(immediate: true)
  }
  func referenceRecord(_ record: ServiceRecord) {
    guard record.version > 0 else { return }
    referenceSelectionRevision &+= 1
    if let existing = reference, existing.contextKey == record.reference.contextKey {
      // Reopening an immutable cited version reuses its first quote and presentation snapshot.
      if referenceRecordSnapshot?.reference.contextKey != existing.contextKey,
        existing.quote == record.text {
        referenceRecordSnapshot = record
      }
      return
    }
    if config?.capabilities.focusedCardDiscussions == true, reference != nil {
      guard !references.contains(where: { $0.citationKey == record.reference.citationKey }),
        references.count < 20 else { return }
      var source = record.reference
      source.assets = record.assets
      additionalReferences.append(source)
    } else {
      reference = record.reference
      referenceRecordSnapshot = record
    }
    scheduleChatDraftSave()
    // A selected original is context, never a fabricated user message or automatic AI call.
  }
  func clearReference() {
    noteEditTarget = nil
    includeTodayWithReference = false
    reference = nil
    referenceRecordSnapshot = nil
    additionalReferences.removeAll()
  }
  func removeReference(_ source: SourceReference) {
    if noteEditTarget?.matches(source) == true { noteEditTarget = nil }
    if reference?.citationKey == source.citationKey {
      reference = additionalReferences.first
      if !additionalReferences.isEmpty { additionalReferences.removeFirst() }
      referenceRecordSnapshot = nil
    } else { additionalReferences.removeAll { $0.citationKey == source.citationKey } }
    if references.isEmpty { includeTodayWithReference = false }
    referenceSelectionRevision &+= 1
    scheduleChatDraftSave(immediate: true)
  }
  func referenceAssets(for source: SourceReference) -> [ServiceAsset] {
    guard source.localOperation == nil, !recordTrashTombstones.contains(source.recordID) else { return [] }
    let linked = references + messages.flatMap { $0.sources ?? [] }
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
  // Detail, search, place links and reminders can all start with an offline
  // snapshot. Only a denial from this owner's current record endpoint can
  // evict it. An unavailable network or a bad response leaves it readable.
  // A reminder names a committed version. Pending edits and a newer version
  // of the same note cannot stand in for what the reader chose to revisit.
  func cachedReminderOriginal(_ id: String, version: Int, accountKey: String, epoch: UUID?) -> ServiceRecord? {
    guard version > 0, let epoch, epoch == connectionOwnerEpoch, let owner = identity,
      owner.storageKey == accountKey, hasCurrentConversationOwner(owner),
      !recordTrashBusy.contains(id), let saved = currentSavedRecord(id, owner: owner),
      saved.version == version else { return nil }
    return saved
  }

  func readRecordForDisplay(_ id: String, epoch: UUID?) async throws -> RecordResponse {
    guard let epoch, epoch == connectionOwnerEpoch, let owner = identity,
      hasCurrentConversationOwner(owner), let client, !recordTrashTombstones.contains(id)
      else { throw CancellationError() }
    let barrier = state?.recordTrashSyncBarriers?[id]
    let previous = currentSavedRecord(id, owner: owner)
    let request = UUID()
    recordReads[id, default: []].append(request)
    defer {
      recordReads[id]?.removeAll { $0 == request }
      if recordReads[id]?.isEmpty == true { recordReads[id] = nil }
    }
    do {
      let result = try await client.record(id)
      guard !Task.isCancelled, epoch == connectionOwnerEpoch, hasCurrentConversationOwner(owner),
        barrier == state?.recordTrashSyncBarriers?[id], !recordTrashTombstones.contains(id)
        else { throw CancellationError() }
      guard result.record.id == id, result.record.version > 0
        else { throw WorkspaceError.invalidResponse }
      guard let index = recordReads[id]?.firstIndex(of: request) else { throw CancellationError() }
      recordReads[id]?.removeFirst(index)
      return result
    } catch let failure as ServiceRequestError where failure.recordReadUnavailable {
      // Removing a search result can cancel its SwiftUI task. Complete the
      // accepted cache mutation independently, still bound to the login.
      await Task { @MainActor in
        let current = self.currentSavedRecord(id, owner: owner)
        guard self.recordReads[id]?.contains(request) == true, epoch == self.connectionOwnerEpoch,
          self.hasCurrentConversationOwner(owner), !self.recordTrashTombstones.contains(id),
          self.state?.recordTrashSyncBarriers?[id] == barrier,
          current?.version == previous?.version, current?.updatedAt == previous?.updatedAt else { return }
        self.beginRecordTrashMutation(id)
        self.recordTrashTombstones.insert(id)
        do {
          try await self.applyRecords([], deleting: [id], accepting: {
            self.connectionOwnerEpoch == epoch && self.hasCurrentConversationOwner(owner)
              && self.recordTrashTombstones.contains(id)
          })
          if self.connectionOwnerEpoch == epoch && self.hasCurrentConversationOwner(owner) { try await self.persist() }
        } catch is CancellationError { return }
        catch {
          if self.connectionOwnerEpoch == epoch && self.hasCurrentConversationOwner(owner) {
            self.error = "This device could not save the record. Keep your draft and try again."
          }
        }
      }.value
      throw failure
    }
  }
  enum WordRestoreResult: Equatable {
    case applied, offline, localWork, reviewLatest, unconfirmed, unavailable
  }
  var supportsWordRestoration: Bool { config?.capabilities.recordLayerRestoration == true }

  func restoreWords(_ plan: WordRestoration, owner: WorkspaceIdentity, epoch: UUID) async -> WordRestoreResult {
    let id = plan.basis.id
    guard !networkPathOffline else { return .offline }
    guard supportsWordRestoration, let client, !restoringWords.contains(id),
      generation == epoch, ownsRecordTrash(owner), selectedRecord?.id == id else { return .unavailable }
    let barrier = state?.recordTrashSyncBarriers?[id]
    func canRead() -> Bool {
      generation == epoch && ownsRecordTrash(owner) && !syncPaused && !Task.isCancelled
        && !recordTrashTombstones.contains(id) && !recordTrashBusy.contains(id)
        && state?.recordTrashSyncBarriers?[id] == barrier
        && !deferredDeletions.contains { $0.recordID == id }
    }
    func stillReviewing() -> Bool {
      guard canRead(), selectedRecord?.id == id, let detail = inspectedRecord,
        plan.matches(detail.record), let snapshot = detail.versions?.first(where: { $0.version == plan.fromVersion }),
        let checked = WordRestoration(plan.layer, current: detail.record, source: snapshot),
        plan.previous.utf8.elementsEqual(checked.previous.utf8), plan.current.utf8.elementsEqual(checked.current.utf8),
        plan.audioID == checked.audioID else { return false }
      if let saved = currentSavedRecord(id, owner: owner), saved.version >= plan.basis.version {
        return plan.matches(saved)
      }
      return true
    }
    guard stillReviewing() else { return .reviewLatest }
    restoringWords.insert(id)
    defer { if generation == epoch { restoringWords.remove(id) } }
    guard await hasNoLocalRecordEdits(id, owner: owner, stamp: epoch),
      !pendingVoiceTranscriptions.contains(where: { $0.recordID == id }),
      !activeVoiceJobs.contains(where: { $0.recordID == id }) else { return .localWork }
    guard stillReviewing(), supportsWordRestoration else { return .reviewLatest }
    guard !networkPathOffline else { return .offline }
    do {
      let receipt = try await client.restoreWords(plan).record
      guard canRead(), plan.confirms(receipt) else { return .unconfirmed }
      // An idempotent reply may belong to an earlier delivery. Read current
      // visibility and version before exposing it or changing the local feed.
      let result = try await readRecordForDisplay(id, epoch: epoch)
      let latest = result.record
      guard canRead(), latest.version >= receipt.version else { return .unconfirmed }
      guard latest.version > receipt.version || plan.confirms(latest) else { return .unconfirmed }
      func canAccept() -> Bool {
        guard canRead() else { return false }
        guard let saved = currentSavedRecord(id, owner: owner) else { return true }
        return saved.version < latest.version ||
          (saved.version == latest.version && saved.updatedAt == latest.updatedAt)
      }
      guard canAccept() else { return .reviewLatest }
      try await applyRecords([latest], accepting: canAccept)
      guard canAccept() else { return .reviewLatest }
      if selectedRecord?.id == id {
        detailRequestID = UUID()
        detailLoading = false
        inspectedRecord = result
        detailError = nil
      }
      try await persist()
      guard canAccept(), latest.version == receipt.version,
        latest.updatedAt == receipt.updatedAt else { return .reviewLatest }
      return .applied
    } catch let failure as ServiceRequestError where failure.status == 409 || failure.recordReadUnavailable {
      if canRead() { await refreshDisplayedRecord(id, epoch: epoch) }
      return failure.status == 409 ? .reviewLatest : .unavailable
    } catch { return .unconfirmed }
  }

  func refreshDisplayedRecord(_ id: String, epoch: UUID) async {
    let requestID = detailRequestID
    guard selectedRecord?.id == id, epoch == connectionOwnerEpoch,
      let result = try? await readRecordForDisplay(id, epoch: epoch),
      detailRequestID == requestID, selectedRecord?.id == id,
      epoch == connectionOwnerEpoch, !recordTrashTombstones.contains(id) else { return }
    detailRequestID = UUID()
    detailLoading = false
    inspectedRecord = result
    detailError = nil
  }
  func open(_ record: ServiceRecord) async {
    guard let epoch = connectionOwnerEpoch, record.version == 0 || !recordTrashTombstones.contains(record.id) else { return }
    let stamp = generation
    let requestID = UUID()
    detailRequestID = requestID
    selectedRecord = record
    inspectedRecord = nil
    detailError = nil
    detailLoading = record.version > 0
    guard record.version > 0 else { return }
    Task { await rememberSearch(openedID: record.id, epoch: epoch) }
    defer {
      if generation == stamp, detailRequestID == requestID { detailLoading = false }
    }
    do {
      let result = try await readRecordForDisplay(record.id, epoch: epoch)
      guard generation == stamp, detailRequestID == requestID else { return }
      inspectedRecord = result
    } catch is CancellationError {
      return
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
  func canEditPendingRecord(_ capture: QueuedCapture) -> Bool {
    if capture.acknowledgedOriginal != nil {
      return !committingCaptures.contains(capture.id)
    }
    if capture.kind == "audio" {
      return !committingCaptures.contains(capture.id) && (capture.canWriteAudioCaption ||
        (capture.transcriptProvider != nil && capture.localMedia?.transcribeOnSend != true))
    }
    if capture.kind == "image" {
      let originals = capture.recordOriginals
      return (!originals.isEmpty && originals.allSatisfy { $0.kind == "image" })
        || capture.acknowledgedOriginal?.assets?.contains(where: \.isImage) == true
    }
    return (capture.kind == nil || capture.kind == "text") && capture.recordOriginals.isEmpty && capture.asset == nil
  }
  func recordForEditing(_ record: ServiceRecord) -> ServiceRecord {
    guard let capture = localFeedCaptures.first(where: { $0.recordID == record.id }),
      canEditPendingRecord(capture) else { return record }
    return capture.localRecord
  }
  func pendingTextEditNeedsComparison(_ record: ServiceRecord) -> Bool {
    record.version == 0 && pending.contains {
      $0.recordID == record.id && $0.conflictedTextRevision != nil
    }
  }
  func noteEditComparison(_ record: ServiceRecord) -> NoteEditComparison? {
    guard record.version == 0, let capture = pending.first(where: { $0.recordID == record.id }),
      let changes = capture.textRevisions, let first = changes.firstIndex(where: { $0.id == capture.conflictedTextRevision })
      else { return nil }
    let baseline = capture.comparisonBaseText ?? (first > 0 ? changes[first - 1].text : capture.text)
    let canCopy = (capture.kind ?? "text") == "text" && capture.retainedMedia.isEmpty &&
      capture.asset == nil && capture.acknowledgedOriginal?.assets?.isEmpty != false &&
      changes.allSatisfy { $0.transcriptText == nil && $0.removedImageIDs == nil && $0.comparedRemainingAssets?.isEmpty != false }
    return NoteEditComparison(base: baseline, local: capture.localRecord.text, canCopyText: canCopy,
      unavailable: capture.originalUnavailable == true || recordTrashTombstones.contains(record.id),
      rejectedTagsText: changes[first].id == capture.rejectedTagsRevision ? changes[first].text : nil)
  }
  // An explicit denial establishes unavailability at that moment. Only a read
  // from the same account may reopen comparison after Trash or access changes.
  // The conflict stays blocked until a person confirms the new basis.
  func reloadMissingOriginal(_ local: ServiceRecord, sessionID: UUID) async throws -> ServiceRecord {
    guard generation == sessionID, let owner = identity, hasCurrentConversationOwner(owner),
      let client, let item = pending.first(where: { $0.recordID == local.id }),
      item.originalUnavailable == true || recordTrashTombstones.contains(local.id),
      item.syncBlocked == true, item.conflictedTextRevision != nil,
      item.localRecord == local, !committingCaptures.contains(item.id) else { throw CancellationError() }
    let mutation = recordTrashMutation
    let barrier = state?.recordTrashSyncBarriers?[local.id]
    let restored = try await client.record(local.id).record
    guard restored.id == local.id, restored.version > 0, restored.version >= (item.acknowledgedOriginal?.version ?? 1),
      !Task.isCancelled, generation == sessionID, hasCurrentConversationOwner(owner),
      recordTrashMutation == mutation, state?.recordTrashSyncBarriers?[local.id] == barrier,
      pending.contains(item), !committingCaptures.contains(item.id) else { throw CancellationError() }
    beginRecordTrashMutation(local.id)
    let readback = recordTrashMutation
    recordTrashTombstones.remove(local.id)
    try await applyRecords([restored], restoring: [local.id], accepting: {
      self.recordTrashMutation == readback && self.state?.recordTrashSyncBarriers?[local.id] == barrier
    })
    guard generation == sessionID, hasCurrentConversationOwner(owner), !Task.isCancelled,
      recordTrashMutation == readback, state?.recordTrashSyncBarriers?[local.id] == barrier,
      let index = state?.pending.items.firstIndex(of: item), !committingCaptures.contains(item.id),
      let current = records.first(where: { $0.id == local.id }), current.version == restored.version,
      current.updatedAt == restored.updatedAt else { throw CancellationError() }
    state?.pending.items[index].originalUnavailable = nil
    trashRecords.removeAll { $0.id == local.id }
    if recordTrashNotice?.receipt.recordID == local.id { recordTrashNotice = nil }
    do { try await persist() }
    catch {
      if generation == sessionID, state?.identity == owner,
        let ix = pending.firstIndex(where: { $0.id == item.id && $0.conflictedTextRevision == item.conflictedTextRevision }) {
        state?.pending.items[ix].originalUnavailable = true
      }
      throw error
    }
    guard generation == sessionID, hasCurrentConversationOwner(owner), !Task.isCancelled,
      pending.contains(where: { $0.id == item.id && $0.conflictedTextRevision == item.conflictedTextRevision }),
      !recordTrashTombstones.contains(local.id) else { throw CancellationError() }
    return current
  }
  func keepDraftAsSeparateNote(_ record: ServiceRecord, text: String, sessionID: UUID, requestID: UUID = UUID()) async -> Bool {
    guard generation == sessionID, let owner = state?.identity, hasCurrentConversationOwner(owner),
      let review = noteEditComparison(record), review.canCopyText, review.local.utf8.elementsEqual(record.text.utf8),
      let index = pending.firstIndex(where: { $0.recordID == record.id && $0.syncBlocked == true }),
      !committingCaptures.contains(pending[index].id),
      let revisions = pending[index].textRevisions,
      let first = revisions.firstIndex(where: { $0.id == pending[index].conflictedTextRevision }),
      OriginalText.validate(text) != nil, validRevisionBody(text, checkingTags: true) else { return false }
    let existing = pending[index]
    let id = existing.id
    // Use a new identity for the explicit copy. Preserve each local version,
    // including any correction typed while reviewing. Never copy a media
    // reference or create a processing request for the withdrawn note.
    var copy = QueuedCapture(text: revisions[first].text, createdAt: Self.timestamp(), kind: "text",
      timezone: TimeZone.current.identifier, askFeedback: false, importedText: existing.hasImportedText ? true : nil,
      recoveryCopy: true, route: .records)
    var remaining = revisions.dropFirst(first + 1).map { QueuedCaptureRevision(id: UUID(), text: $0.text) }
    if !text.utf8.elementsEqual(review.local.utf8) {
      remaining.append(QueuedCaptureRevision(id: UUID(), text: text))
    }
    copy.textRevisions = remaining.isEmpty ? nil : remaining
    committingCaptures.insert(id)
    committingCaptures.insert(copy.id)
    previousLocalEdits[copy.id] = existing
    state?.pending.items[index] = copy
    defer {
      if generation == sessionID {
        committingCaptures.remove(id)
        committingCaptures.remove(copy.id)
        previousLocalEdits[copy.id] = nil
      }
    }
    do {
      try await persistEditorAcceptance(record.id, field: .body, requestID: requestID)
    } catch {
      if generation == sessionID, let current = pending.firstIndex(where: { $0.id == copy.id }) {
        state?.pending.items[current] = existing
        self.error = WorkspaceError.storage.localizedDescription
      }
      return false
    }
    guard generation == sessionID, state?.identity == owner else { return false }
    deliveryFailures[id] = nil
    notice = "Saved on this device. Waiting to sync."
    Task { [weak self] in
      guard let self, self.generation == sessionID else { return }
      await self.flush()
    }
    return true
  }
  func reviewableAdditions(_ record: ServiceRecord) -> [ChatMediaDraft] {
    guard record.version == 0, let capture = pending.first(where: { $0.recordID == record.id }),
      capture.syncBlocked == true, let revisions = capture.textRevisions,
      let first = revisions.firstIndex(where: { $0.id == capture.conflictedTextRevision }) else { return [] }
    let visible = Set((record.assets ?? []).map(\.id))
    return revisions[first...].flatMap { $0.appendedMedia ?? [] }.filter { visible.contains($0.previewAsset.id) }
  }
  func newerNoteForComparison(than compared: ServiceRecord) -> ServiceRecord? {
    guard let owner = identity, hasCurrentConversationOwner(owner),
      let current = currentSavedRecord(compared.id, owner: owner) else { return nil }
    if current.version != compared.version { return current.version > compared.version ? current : nil }
    // Undo can restore an original at the same version with a new timestamp.
    guard let previous = compared.updatedAt.flatMap(RecordTimestamp.date),
      let updated = current.updatedAt.flatMap(RecordTimestamp.date), updated > previous else { return nil }
    return current
  }
  func rebasePendingText(_ record: ServiceRecord, after compared: ServiceRecord, text: String,
    removingImages: Set<String> = [], addingMedia: [ChatMediaDraft] = [], omittingAdditions: Set<String> = [],
    sessionID: UUID, requestID: UUID = UUID()) async -> Bool {
    guard sessionID == generation, record.id == compared.id, compared.version > 0 else { return false }
    guard omittingAdditions.isSubset(of: Set(reviewableAdditions(record).map { $0.previewAsset.id })) else { return false }
    // A conflict saved by an older app is intentionally skipped by the
    // delivery lane. Recover its sources only on explicit comparison.
    if let queued = pending.first(where: { $0.recordID == record.id && $0.syncBlocked == true }),
      let revisions = queued.textRevisions,
      let conflict = revisions.firstIndex(where: { $0.id == queued.conflictedTextRevision }),
      revisions[conflict...].contains(where: {
        $0.transcriptText != nil && $0.transcriptAssetID == nil && $0.transcriptAssetIDs == nil
      }) {
      let start = revisions[...conflict].lastIndex { $0.comparisonSource != nil } ?? 0
      guard let client, let source = revisions[start].comparisonSource ?? queued.acknowledgedOriginal,
        source.id == compared.id else { return false }
      do {
        _ = try await migrateTranscriptGroup(revisions, startingAt: start, from: source, captureID: queued.id,
          client: client, generation: sessionID, comparing: queued)
      } catch {
        if sessionID == generation { self.error = friendly(error) }
        return false
      }
      guard sessionID == generation, !Task.isCancelled else { return false }
    }
    if recordTrashTombstones.contains(record.id) || newerNoteForComparison(than: compared) != nil {
      error = "This note changed on another device. Compare the latest version before syncing your edits."
      return false
    }
    return await editPendingRecord(record, text: text, removingImages: removingImages, compared: compared,
      requestID: requestID, addingMedia: addingMedia, omittingAdditions: omittingAdditions)
  }
  private func canAppend(_ additions: [ChatMediaDraft], to retained: [ServiceAsset]) -> Bool {
    guard !additions.isEmpty else { return true }
    guard canQueueAttachmentEdits, let owner = identity,
      additions.allSatisfy({ $0.owner == owner && $0.asset == nil }),
      Set(additions.map(\.id)).count == additions.count,
      Set(additions.map(\.sha256)).count == additions.count,
      Set(retained.compactMap(\.sha256)).isDisjoint(with: additions.map(\.sha256)) else { return false }
    guard RecordAttachmentCapacity(retaining: retained).accepts(additions) else {
      error = "Remove an attachment before adding more to this record."
      return false
    }
    return true
  }
  private func editPendingRecord(_ record: ServiceRecord, text: String, removingImages: Set<String>, compared: ServiceRecord? = nil,
    acknowledged: ServiceRecord? = nil, requestID: UUID = UUID(), transcriptText: String? = nil,
    addingMedia: [ChatMediaDraft] = [], omittingAdditions: Set<String> = [], captionAssetID: String? = nil) async -> Bool {
    // A delayed reader response can revoke access after the editor opened.
    // Checking here also covers a Save action already dispatched to the actor.
    guard !recordTrashTombstones.contains(record.id) else {
      error = "This note is no longer available."
      return false
    }
    if let captionAssetID {
      guard record.derivedCaptionSource == captionAssetID, transcriptText == nil else { return false }
    }
    let assets = record.assets ?? []
    let retained = assets.filter { !removingImages.contains($0.id) && !omittingAdditions.contains($0.id) }
    guard removingImages.isSubset(of: Set(assets.filter(\.isImage).map(\.id))),
      compared != nil || OriginalText.canSaveEdit(text, hasSavedAttachment: !retained.isEmpty || !addingMedia.isEmpty) else { return false }
    guard validRevisionBody(text, checkingTags: transcriptText == nil, basis: compared ?? acknowledged ?? record) else { return false }
    guard let owner = state?.identity, hasCurrentConversationOwner(owner),
      let parsed = UUID(uuidString: record.id) else { return false }
    let index = pending.firstIndex { $0.recordID == record.id }
    let id = index.map { pending[$0].id } ?? (record.id == parsed.uuidString.lowercased() &&
      !pending.contains(where: { $0.id == parsed }) ? parsed : UUID())
    guard !committingCaptures.contains(id) else { return false }
    let original: QueuedCapture
    if let index, canEditPendingRecord(pending[index]) {
      original = pending[index]
      if let prior = original.textRevisions?.first(where: { $0.id == requestID }) {
        let sameTranscript = prior.transcriptText.map { Data($0.utf8) } == transcriptText.map { Data($0.utf8) }
        return sameTranscript && prior.captionAssetID == captionAssetID && prior.text.utf8.elementsEqual(text.utf8)
          && Set(prior.removedImageIDs ?? []) == removingImages
          && (prior.appendedMedia ?? []).map(\.previewAsset) == addingMedia.map(\.previewAsset)
          && addingMedia.allSatisfy { $0.owner == owner }
      }
      guard record.version == 0 else {
        error = "This note already has a newer local edit. Reopen it before editing."
        return false
      }
    } else if index == nil, let acknowledged, acknowledged.id == record.id {
      original = QueuedCapture(id: id, text: acknowledged.text, createdAt: record.capturedAt,
        kind: acknowledged.kind, timezone: record.meta?.timezone, askFeedback: false, captureContext: record.meta?.captureContext,
        route: .records, acknowledgedOriginal: acknowledged)
    } else {
      error = "This note is no longer waiting to sync. Reopen it before editing."
      return false
    }
    guard canAppend(addingMedia, to: retained),
      Set(original.retainedMedia.map(\.id)).isDisjoint(with: addingMedia.map(\.id)) else { return false }
    let local = original.localRecord
    if let transcriptText {
      guard transcriptText.utf8.count <= 256_000, removingImages.isEmpty, addingMedia.isEmpty, let basis = record.editableTranscript,
        local.editableTranscript?.utf8.elementsEqual(basis.utf8) == true,
        record.transcriptSourceIDs == local.transcriptSourceIDs else {
        error = "This note already has a newer local edit. Reopen it before editing."
        return false
      }
    }
    let localAssets = local.assets ?? []
    let paired = Array(zip(assets, localAssets))
    guard local.text.utf8.elementsEqual(record.text.utf8),
      assets.count == localAssets.count,
      paired.allSatisfy({ first, second in
        first.id == second.id || (index == nil && first.representsSameUpload(as: second))
      }) else {
      error = "This note already has a newer local edit. Reopen it before editing."
      return false
    }
    let removed = paired.compactMap { first, second in removingImages.contains(first.id) ? second.id : nil }
    var revisions = original.textRevisions ?? []
    if let compared {
      guard original.originalUnavailable != true,
        let conflict = revisions.firstIndex(where: { $0.id == original.conflictedTextRevision }) else {
        error = "This note’s sync status changed. Reopen it before saving."
        return false
      }
      do {
        let replay = try rebaseRevisions(revisions[conflict...], on: compared, in: original,
          text: text, removingImages: removed, addingMedia: addingMedia, omittingAdditions: omittingAdditions)
        revisions.replaceSubrange(conflict..., with: replay)
      } catch {
        self.error = friendly(error)
        return false
      }
    } else if original.conflictedTextRevision != nil {
      error = "This note changed on another device. Compare the latest version before syncing your edits."
      return false
    }
    if let words = transcriptText {
      if local.editableTranscript?.utf8.elementsEqual(words.utf8) == true { return true }
      revisions.append(QueuedCaptureRevision(id: requestID, text: local.text, transcriptText: words,
        transcriptAssetID: local.meta?.transcript?.originalAssetID,
        transcriptAssetIDs: local.meta?.transcript?.originalAssetIDs))
    } else if compared == nil, captionAssetID != nil || !local.text.utf8.elementsEqual(text.utf8) || !removed.isEmpty || !addingMedia.isEmpty {
      revisions.append(QueuedCaptureRevision(id: requestID, text: text, captionAssetID: captionAssetID,
        removedImageIDs: removed.isEmpty ? nil : removed,
        appendedMedia: addingMedia.isEmpty ? nil : addingMedia))
    }
    let stamp = generation
    if index != nil { previousLocalEdits[id] = original }
    committingCaptures.insert(id)
    if let index {
      state?.pending.items[index].textRevisions = revisions
      if let compared {
        state?.pending.items[index].comparisonBaseText = compared.text
        state?.pending.items[index].conflictedTextRevision = nil
        state?.pending.items[index].rejectedTagsRevision = nil
        state?.pending.items[index].syncBlocked = nil
        state?.pending.items[index].exceededServiceLimit = nil
      }
    } else {
      var queued = original
      queued.textRevisions = revisions
      state?.pending.enqueue(queued)
    }
    defer {
      if generation == stamp, state?.identity == owner {
        committingCaptures.remove(id)
        previousLocalEdits[id] = nil
        Task { [weak self] in
          guard let self, self.generation == stamp else { return }
          await self.flush()
        }
      }
    }
    do {
      try await persistEditorAcceptance(record.id, field: transcriptText == nil ? .body : .transcript, requestID: requestID)
      guard generation == stamp, state?.identity == owner else { return false }
      if compared != nil, !original.revisionMedia.isEmpty {
        let retainedIDs = Set(revisions.flatMap { $0.appendedMedia ?? [] }.map(\.id))
        let dropped = original.revisionMedia.filter { !retainedIDs.contains($0.id) }
        await releaseUnreferencedCopies(dropped, owner: owner)
        guard generation == stamp, state?.identity == owner else { return false }
      }
      notice = original.isHeldVoiceDraft ? "Draft saved here" : "Changes saved on this device. Waiting to sync."
      return true
    } catch {
      if generation == stamp, state?.identity == owner,
        let current = pending.firstIndex(where: { $0.id == id }) {
        if index == nil { state?.pending.acknowledge(id) }
        else {
          state?.pending.items[current].textRevisions = original.textRevisions
          if compared != nil {
            state?.pending.items[current].comparisonBaseText = original.comparisonBaseText
            state?.pending.items[current].conflictedTextRevision = original.conflictedTextRevision
            state?.pending.items[current].rejectedTagsRevision = original.rejectedTagsRevision
            state?.pending.items[current].syncBlocked = original.syncBlocked
          }
        }
        self.error = WorkspaceError.storage.localizedDescription
      }
      return false
    }
  }
  private func validRevisionBody(_ text: String, checkingTags: Bool, basis: ServiceRecord? = nil) -> Bool {
    guard text.utf8.count <= OriginalText.maximumBytes else {
      error = "Record text must be at most 1 MiB."
      return false
    }
    guard let body = try? JSONSerialization.data(withJSONObject: ["text": text, "expected_version": Int.max]),
      body.count <= 4 * 1024 * 1024 else {
      error = "This note exceeds the sync request size limit."
      return false
    }
    guard !checkingTags || RecordTags.edited(text, original: basis?.text ?? "", tags: basis?.tags ?? []).count <= 200 else {
      error = "A record can have at most 200 tags."
      return false
    }
    return true
  }
  func stageEditAttachment(_ url: URL, mime: String, owner: WorkspaceIdentity, sessionID: UUID) async throws -> ChatMediaDraft {
    guard generation == sessionID, identity == owner else { throw CancellationError() }
    let media = try await chatFiles.stage(url, owner: owner, mime: mime)
    guard generation == sessionID, identity == owner, !Task.isCancelled else {
      try? await chatFiles.remove(media, owner: owner)
      throw CancellationError()
    }
    return media
  }

  func releaseEditAttachments(_ media: [ChatMediaDraft], owner: WorkspaceIdentity) async {
    await releaseUnreferencedCopies(media, owner: owner)
  }

  /// Tags from local notes first, then the newest cached originals, for
  /// editor highlighting and the caret's suggestion rail.
  var writingTagCatalog: [String] {
    var tags: [String] = []
    var seen = Set<Data>()
    func append(_ raw: String) {
      guard let value = RecordTags.normalize(raw), seen.insert(Data(value.utf8)).inserted else { return }
      tags.append(value)
    }
    let local = localFeedCaptures.map(\.localRecord)
    let localIDs = Set(local.map(\.id))
    for record in local + records.prefix(300).filter({ !localIDs.contains($0.id) }) {
      if tags.count >= 120 { break }
      let known = record.tags ?? []
      for tag in known { append(tag); if tags.count == 120 { break } }
      guard tags.count < 120, record.text.utf8.count <= 256_000 else { continue }
      for span in RecordTags.spans(record.text, catalog: known, distinct: true) {
        append(span.tag)
        if tags.count == 120 { break }
      }
    }
    return tags
  }
  /// A connectivity failure keeps a text-only edit on this device as a pending
  /// local revision, so later offline edits can stack instead of being refused.
  func edit(record: ServiceRecord, text: String, removingImages: Set<String> = [],
    addingMedia: [ChatMediaDraft] = [], requestID: UUID = UUID(), sessionID: UUID? = nil,
    captionAssetID: String? = nil) async -> Bool {
    let assets = record.assets ?? []
    let removed = assets.filter { $0.isImage && removingImages.contains($0.id) }.map(\.id)
    guard sessionID == nil || sessionID == generation,
      removed.count == removingImages.count,
      OriginalText.canSaveEdit(text, hasSavedAttachment: !addingMedia.isEmpty || assets.contains { !removingImages.contains($0.id) }) else { return false }
    if record.version == 0 {
      if pending.contains(where: { $0.recordID == record.id }) {
        return await editPendingRecord(record, text: text, removingImages: removingImages, requestID: requestID,
          addingMedia: addingMedia, captionAssetID: captionAssetID)
      }
      // Delivery can finish while the local editor is open. An unchanged
      // acknowledgement supplies its version without discarding the draft.
      if record.text.isEmpty, !text.isEmpty, removingImages.isEmpty, assets.count == 1,
        let synced = records.first(where: { $0.id == record.id }), synced.version == 2,
        synced.meta?.transcript?.edited != true, synced.assets?.count == 1,
        let captured = RecordTimestamp.date(record.capturedAt), RecordTimestamp.date(synced.capturedAt) == captured,
        let source = synced.captionSource(from: record) {
        return await editPendingRecord(synced, text: text, removingImages: [], acknowledged: synced,
          requestID: requestID, addingMedia: addingMedia, captionAssetID: source)
      }
      guard let synced = records.first(where: { $0.id == record.id }),
        synced.text.utf8.elementsEqual(record.text.utf8),
        let captured = RecordTimestamp.date(record.capturedAt),
        RecordTimestamp.date(synced.capturedAt) == captured else {
        error = "This note changed while you were editing. Compare the latest version before saving."
        return false
      }
      return await editPendingRecord(record, text: text, removingImages: removingImages,
        acknowledged: synced, requestID: requestID, addingMedia: addingMedia)
    }
    if let newer = records.first(where: { $0.id == record.id }), newer.version > record.version {
      error = "This note changed while you were editing. Compare the latest version before saving."
      return false
    }
    // Every saved note, including videos and files, uses one durable
    // operation for the first PATCH and every retry.
    return await editPendingRecord(record, text: text, removingImages: removingImages,
      acknowledged: record, requestID: requestID, addingMedia: addingMedia, captionAssetID: captionAssetID)
  }
  func editTranscript(record: ServiceRecord, text: String, sessionID: UUID? = nil, requestID: UUID = UUID()) async -> Bool {
    guard sessionID == nil || sessionID == generation,
      text.utf8.count <= 256_000, record.editableTranscript != nil else { return false }
    let latest = records.first(where: { $0.id == record.id })
    var acknowledged: ServiceRecord?
    if record.version > 0 {
      guard (latest?.version ?? 0) <= record.version else {
        error = "This note changed while you were editing. Compare the latest version before saving."
        return false
      }
      acknowledged = record
    } else if !pending.contains(where: { $0.localRecord.id == record.id }) {
      guard let latest, latest.version > 0, latest.capturedAt == record.capturedAt else { return false }
      acknowledged = latest
    }
    return await editPendingRecord(record, text: record.text, removingImages: [],
      acknowledged: acknowledged, requestID: requestID, transcriptText: text)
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
  private func enqueueRecordFeedback(_ record: ServiceRecord, id: UUID, includeTranscript: Bool = false, captureEvent: Bool = false, retryRunID: String? = nil) {
    if let existing = state?.recordFeedbackQueue?[record.id], existing.version == record.version,
      existing.expectedUpdatedAt == nil || existing.expectedUpdatedAt == record.updatedAt { return }
    if state?.recordFeedbackQueue == nil { state?.recordFeedbackQueue = [:] }
    state?.recordFeedbackQueue?[record.id] = QueuedRecordFeedback(id: id, recordID: record.id,
      version: record.version, includeTranscript: includeTranscript, captureEvent: captureEvent ? true : nil,
      retryRunID: retryRunID, expectedUpdatedAt: record.updatedAt, verifiedCaptureSource: captureEvent ? true : nil)
  }
  private func flushRecordFeedback(client: ServiceClient, generation stamp: UUID) async {
    guard !recordingOnly, generation == stamp, let owner = state?.identity, config?.capabilities.recordActivity == true else { return }
    let queued = Array(state?.recordFeedbackQueue?.values ?? [:].values)
    if aiProcessingAllowed, config?.capabilities.ai == true {
      for var request in queued where request.runID == nil && request.issue == nil {
        guard generation == stamp, state?.identity == owner, !Task.isCancelled else { return }
        if deliveryPass?.awaitingReceipt.contains(request.id) == true { continue }
        guard state?.recordFeedbackQueue?[request.recordID] == request, aiProcessingAllowed else { continue }
        do {
          // The intent and idempotency key must survive a lost admission response.
          try await persist()
          guard generation == stamp, state?.identity == owner, aiProcessingAllowed, !Task.isCancelled else { return }
          guard !recordingOnly else { return }
          guard state?.recordFeedbackQueue?[request.recordID] == request else { continue }
          let result = try await client.feedback(recordID: request.recordID, version: request.version,
            idempotency: request.id, includeTranscript: request.includeTranscript, captureEvent: request.isCaptureFeedback,
            retryRunID: request.retryRunID, expectedUpdatedAt: request.expectedUpdatedAt)
          guard generation == stamp, state?.identity == owner, state?.recordFeedbackQueue?[request.recordID]?.id == request.id else { return }
          guard let runID = result.id else { throw WorkspaceError.invalidResponse }
          request.runID = runID
          state?.recordFeedbackQueue?[request.recordID] = request
          try await persist()
        } catch let error as ServiceRequestError where (400..<500).contains(error.status) && error.status != 401 && error.status != 429 {
          guard generation == stamp, state?.identity == owner, state?.recordFeedbackQueue?[request.recordID]?.id == request.id else { return }
          if error.code == "feedback_source_changed" ||
            (request.isCaptureFeedback && error.code == "version_conflict") {
            state?.recordFeedbackQueue?[request.recordID] = nil
            try? await persist()
            continue
          }
          request.issue = friendly(error)
          state?.recordFeedbackQueue?[request.recordID] = request
          try? await persist()
        } catch { /* Keep the same durable request for the next connection. */ }
      }
    }
    guard !recordingOnly, generation == stamp, state?.identity == owner else { return }
    let active = recordFeedbackQueue.values.filter { $0.runID != nil }.map(\.recordID)
      + recordFeedbackWork.values.filter { $0.indicator == .working }.map(\.recordID)
      + noteDiscussions.values.filter { $0.indicator == .working }.map(\.recordID)
    await refreshRecordFeedbackWork(active)
  }
  func requestFeedback(_ record: ServiceRecord) async {
    guard let client, let owner = state?.identity else { return }
    let stamp = generation
    guard aiProcessingAllowed else { requestedProcessingPrivacy = true; return }
    if config?.capabilities.recordActivity == true {
      enqueueRecordFeedback(record, id: UUID())
      state?.pendingVoiceFeedback?.removeAll { $0.recordID == record.id && $0.needsReview == true }
      do { try await persist() } catch { detailError = friendly(error); return }
      guard generation == stamp, state?.identity == owner else { return }
      await flush()
      return
    }
    do {
      let run = try await client.feedback(record)
      guard generation == stamp, state?.identity == owner else { return }
      watch(run)
      state?.pendingVoiceFeedback?.removeAll { $0.recordID == record.id && $0.needsReview == true }
      try await persist()
    } catch { if generation == stamp { self.error = friendly(error) } }
  }
  private func receiveToolRuns(_ runs: [ServiceRun]?, latestPage: Bool = true, agentID: String = "tormie", conversationID: String? = nil) {
    guard let runs else { return }
    if latestPage, config?.capabilities.chatTools == true {
      // The service returns a bounded recent run window. Keep that window plus
      // active requests; browsing a long-lived account cannot retain every result.
      let retained = Set(runs.compactMap(\.id)).union(activeRuns)
      toolRuns = toolRuns.filter { (runAgentIDs[$0.key] ?? $0.value.agentID ?? "tormie") != agentID || retained.contains($0.key) }
      let requestKeys = Set(toolRuns.merging(discussionToolRuns) { _, card in card }.flatMap { runID, run in
        (run.toolRequests ?? []).map { runID + ":" + $0.id }
      })
      toolDecisionErrors = toolDecisionErrors.filter { requestKeys.contains($0.key) }
      submittedNoteReviews = submittedNoteReviews.filter { requestKeys.contains($0.key) }
      noteReviewDrafts = noteReviewDrafts.filter { requestKeys.contains($0.key) }
      toolDecisionKeys = toolDecisionKeys.filter { key, _ in
        requestKeys.contains(String(key.dropLast(key.hasSuffix(":true") ? 5 : 6)))
      }
    }
    for run in runs.reversed() where usesSharedConversation || run.agentID == nil || run.agentID == agentID { watch(run, agentID: run.agentID ?? agentID, conversationID: conversationID ?? (usesSharedConversation ? state?.sharedConversationID : nil)) }
  }
  func decideTool(runID: String, requestID: String, approved: Bool, noteText: String? = nil) async {
    let identity = runID + ":" + requestID
    let card = discussionToolRuns[runID]
    guard config?.capabilities.chatTools == true, let client, session != nil,
      card != nil || runBelongsToSelection(runID), let request = (card ?? toolRuns[runID])?.toolRequests?.first(where: { $0.id == requestID && $0.needsApproval }),
      !toolDecisionBusy.contains(identity) else { return }
    let confirmation: String?
    if !approved, submittedNoteReviews[identity] != nil { return }
    if approved, request.noteProposal != nil {
      guard let exact = submittedNoteReviews[identity] ?? noteText,
        !exact.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty, exact.utf8.count <= 16384 else { return }
      submittedNoteReviews[identity] = exact
      confirmation = exact
    } else { confirmation = nil }
    let agentID = runAgentIDs[runID] ?? toolRuns[runID]?.agentID ?? "tormie"
    let conversationID = runConversationIDs[runID]
    let stamp = generation, operation = identity + ":" + String(approved)
    let key = toolDecisionKeys[operation] ?? UUID().uuidString
    toolDecisionKeys[operation] = key
    toolDecisionBusy.insert(identity); toolDecisionErrors[identity] = nil
    defer { if stamp == generation { toolDecisionBusy.remove(identity) } }
    do {
      let run = try await client.decideTool(runID: runID, requestID: requestID, approved: approved, key: key, noteText: confirmation)
      guard stamp == generation else { return }
      if let card {
        guard run.id == runID, run.conversationID == card.conversationID,
          discussionToolRuns[runID]?.conversationID == card.conversationID else { return }
        discussionToolRuns[runID] = run
        return
      }
      watch(run, agentID: agentID, conversationID: conversationID)
      if run.status == "complete" {
        let page = try await client.messages(conversationID: usesSharedConversation ? conversationID : (agentID == "tormie" ? nil : conversationID))
        try await prepareMessagePresentation(page.messages, client: client, generation: stamp)
        guard stamp == generation else { return }
        applyConversationPage(page, agentID: agentID, conversationID: conversationID); receiveToolRuns(page.runs, agentID: agentID, conversationID: conversationID)
      }
    } catch {
      guard stamp == generation else { return }
      toolDecisionErrors[identity] = "Decision not confirmed. Refresh to check its current state. Retrying reuses this decision."
    }
  }
  private func watch(_ run: ServiceRun, after messageID: String? = nil, agentID: String? = nil, conversationID: String? = nil) {
    guard let runID = run.id,
      run.conversationID == nil || conversationID == nil || run.conversationID == conversationID else { return }
    let messageID = messageID ?? run.triggerMessageID
    if let predecessor = run.retryOf {
      runDrafts[predecessor] = nil; replyErrors[predecessor] = nil
      replyOrder.removeAll { $0 == predecessor }
    }
    updateSentReplyStatus(run, after: messageID)
    if runAgentNames[runID] == nil, let name = run.agentName, !name.isEmpty { runAgentNames[runID] = name }
    let agentID = runAgentIDs[runID] ?? agentID ?? run.agentID ?? "tormie"
    let conversationID = runConversationIDs[runID] ?? run.conversationID ?? conversationID ?? (usesSharedConversation ? state?.sharedConversationID : (agentID == "tormie" ? state?.primaryConversationID : state?.agentChats?[agentID]?.conversationID))
    runAgentIDs[runID] = agentID
    if let conversationID { runConversationIDs[runID] = conversationID }
    guard agentID == "tormie" || conversationID != nil else { return }
    if config?.capabilities.chatTools == true, toolRuns[runID] != nil || !(run.toolRequests ?? []).isEmpty { toolRuns[runID] = run }
    for request in run.toolRequests ?? [] where request.noteProposal != nil && !request.needsApproval {
      noteReviewDrafts[runID + ":" + request.id] = nil
    }
    // History can learn the final state before the dedicated poll. Release its
    // send exclusion immediately, retaining the tracked reply's own failure.
    if ["complete", "failed", "cancelled"].contains(run.status) {
      pollTasks[runID]?.cancel()
      activeRuns.remove(runID)
      if replyOrder.contains(runID) {
        if run.status == "failed" {
          replyErrors[runID] = run.error?.message ?? (agentID == "tormie" ? "Tormie couldn’t finish this reply." : "The Agent couldn’t finish this reply.")
          runDrafts[runID] = runDrafts[runID] ?? ""
        } else if run.status == "cancelled" {
          runDrafts[runID] = nil; replyErrors[runID] = nil
        } else if let messageID = run.messageID,
          conversationMessages(agentID: agentID).contains(where: { $0.id == messageID && $0.role == "assistant" }) {
          replyMessageIDs[messageID.lowercased()] = runID
          runDrafts[runID] = nil; replyErrors[runID] = nil
        }
        // A completed tool decision may precede its message download. Keep the
        // visible partial until that exact assistant has actually arrived.
      }
      return
    }
    guard ["pending", "running", "awaiting_approval", "waiting_for_agent"].contains(run.status), let client else {
      return
    }
    guard pollTasks[runID] == nil else { return }
    if !replyOrder.contains(runID) {
      replyOrder.append(runID)
      replyAnchors[runID] = messageID ?? conversationMessages(agentID: agentID).last?.id
    }
    activeRuns.insert(runID)
    let stamp = generation
    pollTasks[runID] = Task { @MainActor [weak self] in
      defer {
        if self?.generation == stamp {
          self?.pollTasks[runID] = nil
          self?.activeRuns.remove(runID)
        }
      }
      do {
        for _ in 0..<90 {
          try await Task.sleep(for: .seconds(2))
          guard let self, self.generation == stamp, !Task.isCancelled else { return }
          let result = try await client.run(runID)
          guard self.generation == stamp, !Task.isCancelled else { return }
          self.updateSentReplyStatus(result)
          if self.runAgentNames[runID] == nil, let name = result.agentName, !name.isEmpty { self.runAgentNames[runID] = name }
          if self.config?.capabilities.chatTools == true, !(result.toolRequests ?? []).isEmpty { self.toolRuns[runID] = result }
          if self.activeRuns.contains(runID), let partial = result.partialText,
            !partial.isEmpty, partial != self.runDrafts[runID] {
            _ = await Task.detached(priority: .userInitiated) { ChatMarkdown.document(partial) }.value
            guard self.generation == stamp, self.activeRuns.contains(runID), !Task.isCancelled else { return }
            self.runDrafts[runID] = partial
            self.replyRevision += 1
          }
          if result.status == "failed" {
            let failure = result.error?.message ?? "AI could not finish. Your original and message are retained."
            if self.runBelongsToSelection(runID) { self.error = failure }
            self.replyErrors[runID] = failure
            self.runDrafts[runID] = self.runDrafts[runID] ?? ""
            try? await self.persist()
            return
          }
          if ["complete", "cancelled"].contains(result.status) {
            let page = try await client.messages(conversationID: usesSharedConversation ? conversationID : (agentID == "tormie" ? nil : conversationID))
            try await self.prepareMessagePresentation(page.messages, client: client, generation: stamp)
            guard self.generation == stamp, !Task.isCancelled else { return }
            if result.status == "complete", let messageID = result.messageID,
              page.messages.contains(where: { $0.id == messageID && $0.role == "assistant" }) {
              self.replyMessageIDs[messageID.lowercased()] = runID
            }
            self.applyConversationPage(page, agentID: agentID, conversationID: conversationID)
            self.activeRuns.remove(runID)
            self.runDrafts[runID] = nil
            self.replyErrors[runID] = nil
            self.receiveToolRuns(page.runs, agentID: agentID, conversationID: conversationID)
            try await self.persist()
            return
          }
        }
        if let self, self.toolRuns[runID]?.status != "awaiting_approval" {
          let failure = "The reply is taking longer than expected. Refresh to check it again."
          self.replyErrors[runID] = failure
          if self.runBelongsToSelection(runID) { self.error = failure }
        }
        self?.runDrafts[runID] = self?.runDrafts[runID] ?? ""
      } catch {
        if !Task.isCancelled, self?.generation == stamp {
          if let self {
            let failure = self.friendly(error)
            self.replyErrors[runID] = failure
            if self.runBelongsToSelection(runID) { self.error = failure }
            self.runDrafts[runID] = self.runDrafts[runID] ?? ""
          }
        }
      }
    }
  }
  func startSync() {
    guard syncTask == nil, !syncPaused, session != nil, state != nil else { return }
    recheckUnavailableRecordings()
    let initialPath = pathRecovery
    syncTask = Task { @MainActor [weak self] in
      var cadence = ForegroundSyncCadence()
      var observedPath = initialPath
      while !Task.isCancelled {
        // A restoration during a pending read has no sleeper to cancel.
        // Observe its generation here and repoll once before backing off.
        guard let current = self?.pathRecovery else { return }
        if current == observedPath {
          guard let delay = self?.nextSyncDelay(cadence) else { return }
          let wait = Task<Void, Never> {
            do { try await Task.sleep(for: .seconds(delay)) } catch { return }
          }
          self?.syncWait = wait
          await wait.value
        }
        guard let self, !Task.isCancelled, !self.syncPaused, self.session != nil else { return }
        self.syncWait = nil
        let restored = observedPath != self.pathRecovery
        observedPath = self.pathRecovery
        guard !self.networkPathOffline else { continue }
        if restored { cadence = ForegroundSyncCadence() }
        let before = self.state?.syncCursor
        let deliver = !restored || self.resumedDeliveryPath != observedPath
        if self.workspaceRefreshIssue != nil {
          await self.refreshWorkspace(deliver: deliver)
        } else {
          await self.performSync(waitForWrites: false, deliver: deliver)
        }
        cadence.observe(progressed: before != self.state?.syncCursor, failed: self.syncIssue != nil)
      }
    }
  }
  func nextSyncDelay(_ cadence: ForegroundSyncCadence) -> Int {
    let busy = syncing || !activeRuns.isEmpty || !activeVoiceJobs.isEmpty ||
      !pendingMessages.isEmpty || !pendingVoiceFeedback.isEmpty ||
      pendingVoiceTranscriptions.contains { $0.blocked != true } ||
      pending.contains { !$0.isHeldVoiceDraft && $0.syncBlocked != true }
    let disconnected = busy && !networkPathOffline && syncIssue != nil && hasDisconnectedOutbox
    return cadence.delay(offline: networkPathOffline, failed: syncIssue != nil, busy: busy,
      disconnectedOutbox: disconnected)
  }
  private var hasDisconnectedOutbox: Bool {
    // A cold launch can lose both the session refresh and the change feed
    // without ever losing the network path. Keep other read failures backed off.
    guard refreshFailure?.connectionLost != false, feedFailure?.connectionLost != false else { return false }
    // A feed read may finish before the restarted upload. Do not put the
    // heartbeat to sleep for a minute while waiting for its acknowledgement.
    if deliveryPass?.retryingDisconnectedCapture == true { return true }
    let interruptedRead = refreshFailure != nil || feedFailure != nil
    let now = Date()
    for lane in [DeliveryLane.text, .media] {
      guard let head = nextCapture(lane), captureCooldowns.active(lane) == nil,
        head.retryDeadline.map({ $0 <= now }) ?? true else { continue }
      if let failure = lastCaptureFailure[head.id] {
        if failure == .connection { return true }
      } else if interruptedRead { return true }
    }
    guard interruptedRead, let request = nextVoiceAdmission else { return false }
    return request.retryDeadline.map({ $0 <= now }) ?? true
  }
  // Reserve a short opportunity while the scene is still leaving the
  // foreground. Never skip a queued photo, a held draft or service backoff.
  func beginRecordingWindow(release: @escaping @MainActor () -> Void) -> UUID? {
    guard recordingWindow == nil, !syncPaused, captureCooldowns.active(.media) == nil,
      let epoch = connectionOwnerEpoch,
      let owner = identity, hasCurrentConversationOwner(owner),
      let first = pending.first(where: { !$0.isHeldVoiceDraft && $0.syncBlocked != true &&
        DeliveryLane.capture($0) == .media }),
      first.hasPendingVoicePlayer, let audio = first.localMedia, audio.owner == owner,
      first.originalUnavailable != true,
      first.retryDeadline.map({ $0 <= Date() }) ?? true else { return nil }
    let window = RecordingWindow(epoch: epoch, capture: first.id, media: audio.id, release: release)
    recordingRestriction = true
    recordingWindow = window
    let id = window.id
    recordingExpiry = Task { [weak self] in
      do { try await Task.sleep(for: .seconds(20)) } catch { return }
      self?.endRecordingWindow(id)
    }
    return id
  }
  func endRecordingWindow(_ id: UUID? = nil) {
    guard let window = recordingWindow, id == nil || id == window.id else { return }
    recordingWindow = nil
    recordingExpiry?.cancel()
    recordingExpiry = nil
    window.release()
  }
  private func continueBackgroundRecording() {
    guard syncPaused, let window = recordingWindow, connectionOwnerEpoch == window.epoch,
      !networkPathOffline, !Task.isCancelled else { return }
    guard let capture = pending.first(where: { $0.id == window.capture }) else {
      // Creation and speech have separate durable receipts. A fresh path
      // can arrive after creation but before the speech request is admitted.
      guard let request = nextVoiceAdmission, maySubmitSpeech(request),
        request.retryDeadline.map({ $0 <= Date() }) ?? true else { return }
      deliveryPass?.reconnect(.voice, head: request.id)
      _ = startDelivery(only: .voice)
      return
    }
    guard mayDeliverCapture(capture.id), nextCapture(.media)?.id == capture.id, !committingCaptures.contains(capture.id),
      capture.undoDeadline.map({ $0 <= Date() }) ?? true,
      capture.retryDeadline.map({ $0 <= Date() }) ?? true else { return }
    deliveryPass?.reconnect(.media, head: window.capture)
    _ = startDelivery(only: .media)
  }
  func pause() {
    expediteEditorWrites()
    checkpointWritingDraft()
    scheduleChatDraftSave(immediate: true)
    syncPaused = true
    stopSyncPolling()
    continueBackgroundRecording()
  }
  private func stopSyncPolling() {
    syncTask?.cancel()
    syncTask = nil
    syncWait?.cancel()
    syncWait = nil
    recordingRecheck?.task.cancel()
    recordingRecheck = nil
    voiceResultRead?.cancel()
    voiceResultRead = nil
    voiceResultReadID = nil
    reconnectDuringVoiceRead = false
    nextVoiceRead.removeAll()
  }
  func resume() async {
    endRecordingWindow()
    recordingRestriction = false
    syncPaused = false
    let resumed = resumePendingDelivery()
    refreshActiveVoiceResults(reconnected: true)
    async let calls: Void = refreshCallAvailability()
    await refreshWorkspace(deliver: !resumed)
    await calls
  }
  func networkPathChanged(available: Bool, epoch: UUID) {
    guard connectionOwnerEpoch == epoch else { return }
    let restored = available && availableNetworkPath == false
    availableNetworkPath = available
    if restored {
      pathRecovery = UUID()
      recordPageRecovery = UUID()
      // Release only a transient miss on this exact page, once per path
      // recovery. Storage failures and explicit service waits stay manual.
      if let interrupted = interruptedRecordPage, interrupted == lastRecordPageAttempt,
        interrupted.generation == generation, interrupted.query == query,
        interrupted.cursor == nextRecordCursor {
        interruptedRecordPage = nil; lastRecordPageAttempt = nil; recordPageError = nil
      }
      if syncPaused { continueBackgroundRecording(); return }
      syncWait?.cancel()
      resumedDeliveryPath = resumePendingDelivery() ? pathRecovery : nil
      refreshActiveVoiceResults(reconnected: true)
    }
  }
  private func currentSavedRecord(_ id: String, owner: WorkspaceIdentity) -> ServiceRecord? {
    guard state?.identity == owner, !recordTrashTombstones.contains(id) else { return nil }
    let cached = records.first { $0.id == id }
    guard recordTagScope.isActive, recordTagScope.snapshot.identity == owner,
      let filtered = recordTagScope.snapshot.rows.first(where: { $0.id == id })?.record else { return cached }
    return RecordMerge.apply(existing: [cached].compactMap { $0 }, incoming: [filtered]).first
  }
  func canReadVoiceProgress(_ job: VoiceProcessing) -> Bool {
    guard job.isActive, let owner = voiceTranscriptionOwner,
      !recordTrashTombstones.contains(job.recordID),
      !retiredVoiceReads.contains(.init(record: job.recordID, job: job.id)) else { return false }
    if !recordTagScope.isActive { return activeVoiceJobs.contains(job) }
    return currentSavedRecord(job.recordID, owner: owner)?.voiceProcessing == job
  }

  // A completed job can outlive its lost change event. Read the existing
  // job only. A read never enqueues transcription, feedback, or a new job.
  // Both a manual check and a missed-event repair inspect the existing job.
  // Neither operation enters the admission or upload queues.
  private func inspectVoiceProgress(_ job: VoiceProcessing, client: ServiceClient,
    accepting: () -> Bool) async throws -> VoiceProgressCheck {
    guard accepting(), canReadVoiceProgress(job) else { return .retired }
    let response = try await readVoiceJob(job.recordID, job: job.id, client: client)
    guard accepting(), canReadVoiceProgress(job) else { return .retired }
    guard let result = response.job, result.id == job.id, result.recordID == job.recordID,
      result.expectedVersion == job.expectedVersion, result.sourceAssetIDs == job.sourceAssetIDs,
      response.record.id == job.recordID, response.record.voiceProcessing == result,
      response.record.version >= job.expectedVersion else { return .unavailable }
    let sources = Set((response.record.assets ?? []).map(\.id))
    guard !result.sourceAssetIDs.isEmpty, Set(result.sourceAssetIDs).isSubset(of: sources) else { return .unavailable }
    guard result != job else { return .unchanged }
    try await applyRecords([response.record], accepting: {
      accepting() && self.canReadVoiceProgress(job)
    })
    guard accepting() else { return .retired }
    try await persist()
    return .updated
  }

  func checkTranscriptionStatus(_ job: VoiceProcessing, sessionID: UUID) async -> VoiceProgressCheck {
    guard generation == sessionID, !syncPaused, !Task.isCancelled,
      let owner = voiceTranscriptionOwner, let client, canReadVoiceProgress(job) else { return .retired }
    do {
      let result = try await inspectVoiceProgress(job, client: client) {
        self.generation == sessionID && self.voiceTranscriptionOwner == owner && !self.syncPaused && !Task.isCancelled
      }
      if generation == sessionID, activeVoiceJobs.contains(job), result == .unchanged {
        nextVoiceRead[job.recordID] = ContinuousClock.now + .seconds(20)
      }
      return result
    } catch is CancellationError { return .retired }
    catch {
      guard generation == sessionID, voiceTranscriptionOwner == owner, canReadVoiceProgress(job) else { return .retired }
      if let retry = (error as? ServiceRequestError)?.retryAfter { return .waiting(retry) }
      return .unavailable
    }
  }

  private func refreshActiveVoiceResults(reconnected: Bool = false) {
    guard !syncPaused, !Task.isCancelled, !activeVoiceJobs.isEmpty,
      let owner = voiceTranscriptionOwner, let client else { return }
    if voiceResultRead != nil {
      if reconnected { reconnectDuringVoiceRead = true }
      return
    }
    let now = ContinuousClock.now
    let due = activeVoiceJobs.filter { job in
      if let wait = voiceReadBackoff[.init(record: job.recordID, job: job.id)], wait.until > Date() { return false }
      return reconnected || nextVoiceRead[job.recordID].map { $0 <= now } ?? true
    }.sorted { lhs, rhs in
      (nextVoiceRead[lhs.recordID] ?? now) < (nextVoiceRead[rhs.recordID] ?? now)
    }.prefix(3)
    guard !due.isEmpty else { return }
    let stamp = generation
    let readID = UUID()
    voiceResultReadID = readID
    voiceResultRead = Task { [weak self] in
      guard let self else { return }
      defer {
        if voiceResultReadID == readID {
          voiceResultRead = nil
          voiceResultReadID = nil
          let missed = reconnectDuringVoiceRead
          reconnectDuringVoiceRead = false
          if missed { refreshActiveVoiceResults(reconnected: true) }
        }
      }
      for job in due {
        guard voiceResultReadID == readID, !Task.isCancelled, !syncPaused,
          generation == stamp, voiceTranscriptionOwner == owner else { return }
        guard activeVoiceJobs.contains(job) else { continue }
        // The normal sync feed remains primary. Bound fallback traffic by
        // record and keep requests off the write and feed tasks.
        nextVoiceRead[job.recordID] = ContinuousClock.now + .seconds(20)
        do {
          _ = try await inspectVoiceProgress(job, client: client) {
            self.generation == stamp && self.voiceTranscriptionOwner == owner && self.voiceResultReadID == readID
              && !self.syncPaused && !Task.isCancelled
          }
        } catch is CancellationError {
          if Task.isCancelled { return }
        } catch {
          // A missed read leaves the existing card and its job untouched.
          // Authentication and feed errors are handled by normal sync.
          guard generation == stamp, voiceResultReadID == readID, !Task.isCancelled else { return }
          if let request = error as? ServiceRequestError {
            if request.retryAfter != nil { return }
            if [401, 429].contains(request.status) { return }
          }
        }
      }
    }
  }
  @ObservationIgnored private var recordingRecheck: (id: UUID, task: Task<Void, Never>)?
  private func recheckUnavailableRecordings() {
    guard !syncPaused, !Task.isCancelled, recordingRecheck == nil, let epoch = connectionOwnerEpoch else { return }
    let waiting = pending.filter(\.waitingForLocalRecording)
    guard !waiting.isEmpty else { return }
    let token = UUID()
    let task = Task { @MainActor [weak self] in
      guard let self else { return }
      defer { if recordingRecheck?.id == token { recordingRecheck = nil } }
      for item in waiting {
        guard !Task.isCancelled, !syncPaused, connectionOwnerEpoch == epoch else { return }
        guard pending.contains(where: { $0.id == item.id && $0.waitingForLocalRecording &&
          $0.unreadableRecordingID == item.unreadableRecordingID }),
          (try? await pendingAudioURL(item.id)) != nil else { continue }
        guard !Task.isCancelled, !syncPaused, connectionOwnerEpoch == epoch else { return }
        if pending.contains(where: { $0.id == item.id && $0.syncBlocked != true }) {
          _ = startDelivery(only: .media)
        }
      }
    }
    recordingRecheck = (token, task)
  }
  private func resumePendingDelivery() -> Bool {
    recheckUnavailableRecordings()
    if !deferredDeletions.isEmpty, !syncPaused, !networkPathOffline {
      let epoch = generation
      Task { [weak self] in
        guard let self, self.generation == epoch else { return }
        await self.reconcileDeferredDeletions()
      }
    }
    guard !syncPaused, !Task.isCancelled,
      pending.contains(where: { $0.syncBlocked != true }) ||
      pendingVoiceTranscriptions.contains(where: { $0.blocked != true }) ||
      !pendingVoiceFeedback.isEmpty || !pendingMessages.isEmpty else { return false }
    // Don't wait behind a slow first page, session refresh, or sync cursor.
    // The pass already coalesces overlapping automatic and manual attempts.
    if let pass = deliveryPass {
      for lane in [DeliveryLane.text, .media, .voice] {
        pass.reconnect(lane, head: recoveryHead(lane))
      }
    }
    let activePass = deliveryPass != nil
    let started = startDelivery()
    return activePass || !started.isEmpty
  }
  func synchronize(waitForWrites: Bool = true) async {
    await performSync(waitForWrites: waitForWrites, deliver: true)
  }
  private func performSync(waitForWrites: Bool, deliver: Bool) async {
    let stamp = generation
    guard !syncPaused, pollingGeneration != stamp, let client, state != nil else {
      return
    }
    pollingGeneration = stamp
    onSyncCycle?()
    // Polling owns the feed only. Explicit callers can wait for writes they
    // started, never for a pre-existing upload or a different conversation.
    let started = deliver ? startDelivery() : []
    await pullChanges(client, generation: stamp)
    if stamp == generation, !deferredDeletions.isEmpty { await reconcileDeferredDeletions() }
    if stamp == generation { refreshActiveVoiceResults() }
    if pollingGeneration == stamp { pollingGeneration = nil }
    if waitForWrites { await DeliveryPass.wait(for: started) }
  }
  private func pullChanges(_ client: ServiceClient, generation stamp: UUID) async {
    guard generation == stamp, !syncPaused, !Task.isCancelled else { return }
    do {
      var cursor = state!.syncCursor
      while true {
        var pageMutation = recordTrashMutation
        var beforeRequest = records
        let progress: SyncDrainProgress
        do {
          progress = try await SyncDrain.pass(
            cursor: cursor,
            isCurrent: {
              self.generation == stamp && !self.syncPaused && self.session != nil
            }, fetch: { cursor in
              let mutation = self.recordTrashMutation
              // Arrays share storage until another read publishes a snapshot.
              beforeRequest = self.records
              let page = try await client.sync(cursor: cursor)
              try self.checkRecordTrashSync(stamp, mutation: mutation)
              pageMutation = mutation
              return page
            }, apply: { page in
              do {
                // A server may have serialized a deletion before another
                // device restored the note. A newer record read can win the
                // race back to this phone. Refetch at the same cursor before
                // retiring that record's work, never discard unrelated pages.
                let deletions = Set(page.changes.lazy.filter {
                  $0.entity == "record" && $0.operation == "delete"
                }.map(\.id))
                if !deletions.isEmpty {
                  let prior = beforeRequest.filter { deletions.contains($0.id) }
                  let current = self.records.filter { deletions.contains($0.id) }
                  if prior != current { throw RecordTrashSyncRestart() }
                }
                try await self.applySyncPage(page, client: client, generation: stamp, mutation: pageMutation)
              } catch {
                if error is CancellationError { try self.checkRecordTrashSync(stamp, mutation: pageMutation) }
                throw error
              }
            })
        } catch is RecordTrashSyncRestart {
          guard generation == stamp, !syncPaused, !Task.isCancelled, let current = state?.syncCursor else { return }
          cursor = current
          continue
        }
        guard generation == stamp, !syncPaused, !Task.isCancelled else { return }
        cursor = progress.cursor
        if progress.caughtUp {
          await refreshRecordReplySummaries()
          guard generation == stamp, !syncPaused, !Task.isCancelled else { return }
          feedFailure = nil
          lastSuccessfulSync = Date()
          if config?.capabilities.chatTools == true {
            // Tool receipts are supplementary to the already applied change feed.
            if let messages = try? await client.messages(), generation == stamp, !syncPaused, !Task.isCancelled {
              receiveToolRuns(messages.runs)
            }
          }
          return
        }
        // Yield after the bounded unit, then continue immediately. No two-second
        // poll delay is inserted while the server still advertises another page.
        await Task.yield()
      }
    } catch is CancellationError {} catch {
      if !Task.isCancelled, generation == stamp {
        feedFailure = (friendly(error), CaptureWaitReason(error) == .connection)
      }
    }
  }
  private func applySyncPage(_ page: SyncPage, client: ServiceClient, generation stamp: UUID,
    mutation: UUID) async throws
  {
    try checkRecordTrashSync(stamp, mutation: mutation)
    try Task.checkCancellation()
    if page.changes.isEmpty && page.cursor == state?.syncCursor { return }
    if !page.changes.isEmpty {
      // A page may contain several events for the same entity. Its final event
      // wins; grouping every delete before every upsert would resurrect a record
      // whose later event is a deletion.
      var recordChanges: [String: SyncChange] = [:]
      var crossedDeletions = Set<String>()
      var messageChanges: [String: SyncChange] = [:]
      for change in page.changes {
        if change.entity == "record", change.seq > (state?.recordTrashSyncBarriers?[change.id] ?? 0) {
          if change.operation == "delete" {
            crossedDeletions.insert(change.id)
            // The records page may already have shown the restored original.
            // An older cursor must not cancel work explicitly started from
            // that snapshot while we wait for the next page's upsert.
            if let stamp = change.restoredAt.flatMap(RecordTimestamp.date),
              let observed = records.first(where: { $0.id == change.id }),
              let current = observed.updatedAt.flatMap(RecordTimestamp.date), current >= stamp {
              var confirmed = change
              confirmed.operation = "upsert"
              confirmed.record = observed
              recordChanges[change.id] = confirmed
              continue
            }
          }
          recordChanges[change.id] = change
        }
        if change.entity == "message" { messageChanges[change.id] = change }
      }
      let deleted = Set(recordChanges.values.filter { $0.operation == "delete" }.map(\.id))
      let deletedMessages = Set(messageChanges.values.filter { $0.operation == "delete" }.map(\.id))
      if !deletedMessages.isEmpty {
        state?.messages.removeAll { deletedMessages.contains($0.id) }
        for agent in Array(state?.agentChats?.keys ?? Dictionary<String, CachedAgentConversation>().keys) {
          state?.agentChats?[agent]?.messages.removeAll { deletedMessages.contains($0.id) }
        }
      }
      if !recordChanges.isEmpty {
        invalidateTrashLoad(reload: true)
        let restoredIDs = Set(recordChanges.values.compactMap(\.record).map(\.id)).intersection(recordTrashTombstones)
        recordTrashTombstones.subtract(restoredIDs)
        for change in recordChanges.values where change.record != nil {
          trashRecords.removeAll { $0.id == change.id }
          if let record = change.record, !records.contains(where: { $0.id == record.id }) {
            recordDeleteKeys[record.id + ":" + String(record.version)] = nil
          }
          if recordTrashNotice?.receipt.recordID == change.id { recordTrashNotice = nil }
        }
        try await applyRecords(recordChanges.values.compactMap(\.record), deleting: deleted, restoring: restoredIDs,
          crossedDeletions: crossedDeletions,
          accepting: { self.recordTrashMutation == mutation },
          syncSequences: recordChanges.mapValues(\.seq))
        try checkRecordTrashSync(stamp, mutation: mutation)
      }
      // Sync is account-wide; its other Agent conversations are not this chat.
      // Older services may omit the primary ID, so resolve it through the
      // authoritative /messages page before admitting any sync message.
      let needsPrimary = state?.primaryConversationID == nil && !messageChanges.isEmpty
      let incomingMessages = messageChanges.values.compactMap(\.message)
      try await prepareMessagePresentation(incomingMessages, client: client, generation: stamp)
      try checkRecordTrashSync(stamp, mutation: mutation)
      for run in page.changes.compactMap(\.run) {
        if run.status == "complete", run.delivery == "sent", run.taskTrigger?.hasPrefix("proactive.") == true,
           let timestamp = run.updatedAt, let id = run.messageID, !deletedMessages.contains(id) {
          if let noteID = run.proactiveRecordID {
            scheduleRecordFeedbackRead([noteID])
          } else if run.conversationID == state?.primaryConversationID {
            onboarding.receivedUpdate(timestamp)
          }
        }
        if run.status == "complete", let id = run.id, let messageID = run.messageID, activeRuns.contains(id) {
          replyMessageIDs[messageID.lowercased()] = id
        }
      }
      syncCards(incomingMessages, deleted: deletedMessages)
      if !needsPrimary { applyMessages(messageChanges.values.compactMap(\.message)) }
      else { applyMessages(incomingMessages.filter { $0.agentID != nil && $0.agentID != "tormie" }) }
      // Account-wide changes update their own Agent caches while retaining one cursor.
      let changedRuns = page.changes.compactMap(\.run)
      for run in changedRuns { updateSentReplyStatus(run) }
      let agentIDs = Set(changedRuns.compactMap { run -> String? in
        let agent = run.id.flatMap { runAgentIDs[$0] } ?? run.agentID ?? "tormie"
        return agent == "tormie" ? nil : agent
      })
      for agentID in agentIDs {
        guard let conversationID = state?.agentChats?[agentID]?.conversationID else { continue }
        let agentPage = try await client.messages(conversationID: conversationID)
        try await prepareMessagePresentation(agentPage.messages, client: client, generation: stamp)
        guard generation == stamp, !syncPaused else { throw CancellationError() }
        applyConversationPage(agentPage, agentID: agentID, conversationID: conversationID)
        for run in changedRuns where (run.id.flatMap { runAgentIDs[$0] } ?? run.agentID) == agentID {
          guard let id = run.id, ["complete", "failed", "cancelled"].contains(run.status) else { continue }
          if run.status == "complete", let messageID = run.messageID,
            agentPage.messages.contains(where: { $0.id == messageID && $0.role == "assistant" }) { replyMessageIDs[messageID.lowercased()] = id }
          activeRuns.remove(id)
          if run.status == "failed", replyOrder.contains(id) {
            replyErrors[id] = run.error?.message ?? "The Agent couldn’t finish this reply."
            runDrafts[id] = runDrafts[id] ?? ""
          } else { runDrafts[id] = nil; replyErrors[id] = nil }
        }
        receiveToolRuns(agentPage.runs, agentID: agentID, conversationID: conversationID)
      }
      let primaryRuns = changedRuns.filter { usesSharedConversation || ($0.id.flatMap { runAgentIDs[$0] } ?? $0.agentID ?? "tormie") == "tormie" }
      if needsPrimary || !primaryRuns.isEmpty {
        let messages = try await client.messages()
        try await prepareMessagePresentation(messages.messages, client: client, generation: stamp)
        try checkRecordTrashSync(stamp, mutation: mutation)
        try Task.checkCancellation()
        // Keep the visible partial until the authoritative message fetch has
        // succeeded. Replace both states in one actor turn, before disk awaits.
        for run in primaryRuns
        where ["complete", "failed", "cancelled"].contains(run.status) {
          if let id = run.id {
            if (activeRuns.contains(id) || runDrafts[id] != nil), run.status == "complete", let messageID = run.messageID,
              messages.messages.contains(where: { $0.id == messageID && $0.role == "assistant" }) {
              replyMessageIDs[messageID.lowercased()] = id
            }
            activeRuns.remove(id)
            if run.status == "failed", replyOrder.contains(id) {
              replyErrors[id] = run.error?.message ?? "Tormie couldn’t finish this reply."
              runDrafts[id] = runDrafts[id] ?? ""
            } else {
              runDrafts[id] = nil
              replyErrors[id] = nil
            }
          }
        }
        applyPrimaryMessages(messages)
        receiveToolRuns(messages.runs)
      }
    }
    try checkRecordTrashSync(stamp, mutation: mutation)
    let oldCursor = state!.syncCursor
    state?.syncCursor = page.cursor
    do {
      try await persist()
      try checkRecordTrashSync(stamp, mutation: mutation)
    } catch {
      // Applied data is safe to replay, but a cursor whose disk commit failed
      // must never skip those events on the next attempt.
      if generation == stamp, state?.syncCursor == page.cursor {
        state?.syncCursor = oldCursor
        if error is RecordTrashSyncRestart { try await persist() }
      }
      throw error
    }
    // Wake the visible task history after a committed, account-scoped change.
    // Empty feeds and ordinary conversation runs do not need another request.
    for change in page.changes {
      guard let run = change.run, run.kind == "scheduled" else { continue }
      let agent = run.agentID ?? "tormie"
      if change.seq > scheduledRunSequence(for: agent) { scheduledRunSequences[agent] = change.seq }
    }
  }
  private func retireVoiceWork(_ id: String, in workspace: inout CachedWorkspace, keeping restored: ServiceRecord? = nil) {
    // Undo may bring the same version back while a provider response is
    // still in flight. Only a fresh explicit request may start speech again.
    voiceRetirements[id] = UUID()
    voiceFeedbackRetirements[id] = UUID()
    for job in activeVoiceJobs where job.recordID == id && job.id != restored?.voiceProcessing?.id {
      retiredVoiceReads.insert(.init(record: id, job: job.id))
    }
    for key in voiceReads.keys.filter({ $0.record == id }) {
      voiceReads.removeValue(forKey: key)?.task.cancel()
    }
    voiceReadBackoff = voiceReadBackoff.filter { $0.key.record != id }
    nextVoiceRead[id] = nil
    savedVoiceTextStates = savedVoiceTextStates.filter { $0.key.recordID != id }
    savedVoiceRequestIDs = savedVoiceRequestIDs.filter { $0.key.recordID != id }
    acceptedVoiceRequests = acceptedVoiceRequests.filter { $0.key.recordID != id }
    workspace.pendingTranscriptions?.removeAll { request in
      guard request.recordID == id else { return false }
      return request.expectedUpdatedAt == nil || request.expectedUpdatedAt != restored?.updatedAt ||
        request.expectedVersion != restored?.version
    }
    workspace.pendingVoiceFeedback?.removeAll { request in
      request.recordID == id && (request.jobID == nil || request.jobID != restored?.voiceProcessing?.id)
    }
  }
  private func applyRecords(_ values: [ServiceRecord], deleting: Set<String> = [],
    restoring: Set<String> = [], crossedDeletions: Set<String> = [], accepting: () -> Bool = { true },
    syncSequences: [String: Int] = [:]) async throws {
    guard let identity = state?.identity, accepting() else { throw CancellationError() }
    let stamp = generation
    recordTrashTombstones.formUnion(deleting)
    for id in deleting { recordReads[id] = nil }
    // A sync deletion can beat the detail GET. Invalidate the read before
    // suspending so a late response cannot reopen the captured snapshot.
    // Device-only drafts have their own owner-scoped recovery path.
    if let selectedRecord, selectedRecord.version > 0, deleting.contains(selectedRecord.id) {
      resetRecordDetail()
      if error == nil && !recordTrashBusy.contains(selectedRecord.id) {
        error = "This note is no longer available."
      }
    }
    while true {
      guard generation == stamp, state?.identity == identity, accepting() else { throw CancellationError() }
      let original = records
      let tombstones = recordTrashTombstones
      let retired = retiredVoiceReads
      let prepared = await recordFeedBuilder.merge(existing: original,
        incoming: values.filter { record in
          guard !tombstones.contains(record.id) else { return false }
          guard let job = record.voiceProcessing, job.isActive else { return true }
          return !retired.contains(.init(record: record.id, job: job.id))
        },
        deleting: deleting.union(tombstones), identity: identity)
      guard generation == stamp, state?.identity == identity, accepting() else { throw CancellationError() }
      try Task.checkCancellation()
      // Refresh, paging and sync may finish while preparation is off the UI
      // actor. Retry against the newest collection instead of losing a write.
      guard records == original, tombstones == recordTrashTombstones, retired == retiredVoiceReads else { continue }
      if !syncSequences.isEmpty || records != prepared.records || !deleting.isEmpty {
        guard var workspace = state else { throw CancellationError() }
        // A page can cross an old deletion after the records page already
        // showed its restoration. Keep requests authored on that restored
        // version. A genuinely different basis must be reviewed.
        if !deleting.isEmpty { workspace.deferredDeletions?.removeAll { deleting.contains($0.recordID) } }
        if !crossedDeletions.isEmpty, var requests = workspace.deferredDeletions {
          for (index, request) in requests.enumerated() where crossedDeletions.contains(request.recordID) {
            if !prepared.records.contains(where: request.matches) { requests[index].phase = .review }
          }
          workspace.deferredDeletions = requests
        }
        if !syncSequences.isEmpty {
          var barriers = workspace.recordTrashSyncBarriers ?? [:]
          for (id, sequence) in syncSequences { barriers[id] = max(barriers[id] ?? 0, sequence) }
          workspace.recordTrashSyncBarriers = barriers
        }
        // The last event controls visibility. An intervening deletion still
        // retires pre-Undo work, even when both changes share one sync page.
        for id in crossedDeletions.subtracting(deleting) {
          let before = original.first { $0.id == id }
          let after = prepared.records.first { $0.id == id }
          if let request = workspace.recordFeedbackQueue?[id],
            request.expectedUpdatedAt == nil || request.expectedUpdatedAt != after?.updatedAt {
            workspace.recordFeedbackQueue?[id] = nil
            workspace.recordFeedbackWork?[id] = nil
          }
          if let current = after, let updatedAt = current.updatedAt,
            before?.updatedAt == updatedAt, before?.version == current.version {
            let staleSpeech = (workspace.pendingTranscriptions ?? []).contains {
              $0.recordID == id && ($0.expectedUpdatedAt != updatedAt || $0.expectedVersion != current.version)
            }
            let staleFeedback = (workspace.pendingVoiceFeedback ?? []).contains {
              $0.recordID == id && ($0.jobID == nil || $0.jobID != current.voiceProcessing?.id)
            }
            if !staleSpeech {
              // Dropping an earlier feedback request must not invalidate the
              // separate manual transcription already in flight after Undo.
              if staleFeedback {
                voiceFeedbackRetirements[id] = UUID()
                workspace.pendingVoiceFeedback?.removeAll {
                  $0.recordID == id && ($0.jobID == nil || $0.jobID != current.voiceProcessing?.id)
                }
              }
              continue
            }
          }
          retireVoiceWork(id, in: &workspace, keeping: after)
        }
        workspace.records = prepared.records
        if !deleting.isEmpty {
          workspace.noteQuoteReceipts?.removeAll { deleting.contains($0.recordID) }
          workspace.recordSearchHistory?.openedIDs.removeAll { deleting.contains($0) }
          for index in workspace.pending.items.indices {
            let item = workspace.pending.items[index]
            guard deleting.contains(item.recordID) else { continue }
            var revoked = item.revokedQuoteOperations ?? []
            revoked.insert(item.id)
            revoked.formUnion((item.textRevisions ?? []).map(\.id))
            workspace.pending.items[index].revokedQuoteOperations = revoked
            if item.syncBlocked == true, item.conflictedTextRevision != nil {
              workspace.pending.items[index].originalUnavailable = true
            }
          }
        }
        for id in deleting {
          // Keep only the staged-file locator through Trash. No URL resolves
          // without a visible note and its matching asset. Undo can then
          // verify imported audio too, even without an AudioDraft manifest.
          retireVoiceWork(id, in: &workspace)
          workspace.recordReplySummaries?[id] = nil; workspace.recordReplyReadIDs?[id] = nil; workspace.recordReplyMessages?[id] = nil
          cardSessions = cardSessions.filter { $0.value.context.record.id != id }
          workspace.cardDiscussions = workspace.cardDiscussions?.filter { $0.value.recordID != id }
          workspace.recordFeedbackQueue?[id] = nil; workspace.recordFeedbackWork?[id] = nil
        }
        state = workspace
      }
      if recordFeed != prepared.snapshot { recordFeed = prepared.snapshot }
      if !deleting.isEmpty {
        recordReplyRefreshIDs.subtract(deleting)
        onRecordDeletion?(deleting)
      }
      await recordTagScope.updateCache(prepared.records, deleting: deleting, restoring: restoring)
      return
    }
  }
  private func applyPrimaryMessages(_ page: MessagePage) {
    // A populated legacy page also proves its primary conversation. Empty
    // legacy pages deliberately cannot infer it from an arbitrary sync event.
    if let primary = page.conversationID ?? page.messages.compactMap(\.conversationID).first {
      state?.primaryConversationID = primary
      state?.messages.removeAll { $0.conversationID != nil && $0.conversationID != primary }
    } else if state?.primaryConversationID == nil, page.messages.isEmpty, page.nextCursor == nil {
      // A proven empty legacy primary page cannot validate an old unscoped
      // cache. Pending sends are separate, and an acknowledged concurrent send
      // establishes its conversation above before this can clear that cache.
      state?.messages = []
    }
    applyMessages(page.messages)
  }
  private func prepareMessagePresentation(_ values: [ServiceMessage], client: ServiceClient, generation stamp: UUID) async throws {
    guard generation == stamp else { throw CancellationError() }
    try Task.checkCancellation()
    let known = Set(((state?.messages ?? []) + (state?.agentChats?.values.flatMap(\.messages) ?? [])).map { $0.id.lowercased() })
    let incoming = values.filter { $0.role == "assistant" }
    // Runs and their messages can cross sync pages or arrive through Refresh.
    // Include interrupted partials, whose polling task has already stopped.
    if incoming.contains(where: { !known.contains($0.id.lowercased()) && replyMessageIDs[$0.id.lowercased()] == nil }) {
      for id in activeRuns.union(runDrafts.keys).subtracting(replyErrors.keys).sorted() {
        let run = try await client.run(id)
        guard generation == stamp else { throw CancellationError() }
        if run.status == "complete", let messageID = run.messageID,
          incoming.contains(where: { $0.id.lowercased() == messageID.lowercased() }) {
          replyMessageIDs[messageID.lowercased()] = id
        }
      }
    }
    await Self.warmMarkdown(incoming.map(\.text))
    guard generation == stamp else { throw CancellationError() }
  }
  func prepareOpeningConversation() async -> Bool {
    guard let owner = state?.identity else { return false }
    let stamp = generation, presentation = conversationPresentationKey
    await Self.warmMarkdown(messages.filter { $0.role == "assistant" }.suffix(60).map(\.text), priority: .utility)
    return !Task.isCancelled && generation == stamp && state?.identity == owner && conversationPresentationKey == presentation
  }
  private static func warmMarkdown(_ texts: [String], priority: TaskPriority = .userInitiated) async {
    let work = Task.detached(priority: priority) {
      for text in texts { if Task.isCancelled { return }; _ = ChatMarkdown.document(text) }
    }
    await withTaskCancellationHandler(operation: { await work.value }, onCancel: { work.cancel() })
  }
  private func mergedMessages(existing: [ServiceMessage], incoming: [ServiceMessage]) -> [ServiceMessage] {
    var map = Dictionary(uniqueKeysWithValues: existing.map { ($0.id, $0) })
    for var value in incoming {
      if let current = map[value.id], (current.reactionVersion ?? 0) > (value.reactionVersion ?? 0) {
        value.reactions = current.reactions; value.reactionVersion = current.reactionVersion
      }
      map[value.id] = value
    }
    return map.values.sorted {
      $0.createdAt < $1.createdAt || ($0.createdAt == $1.createdAt && $0.id < $1.id)
    }
  }
  private func applyMessages(_ values: [ServiceMessage]) {
    let primary = state?.primaryConversationID
    let secondaryIDs = Set(state?.agentChats?.values.map(\.conversationID) ?? [])
    let primaryValues = values.filter {
      (state?.sharedConversationID == primary && primary != nil || $0.agentID == nil || $0.agentID == "tormie") && (primary == nil || $0.conversationID == primary || $0.conversationID == nil)
        && $0.conversationID.map { !secondaryIDs.contains($0) } != false
    }
    if !primaryValues.isEmpty {
      if recordReplyRefreshSession != generation { recordReplyRefreshSession = generation; recordReplyRefreshIDs = [] }
      for value in primaryValues where value.role == "assistant" && value.status == "complete" {
        recordReplyRefreshIDs.formUnion((value.sources ?? []).map(\.recordID).filter { recordReplySummaries[$0] != nil })
      }
      let merged = mergedMessages(existing: state?.messages ?? [], incoming: primaryValues)
      state?.messages = merged
    }
    for message in values {
      guard let conversationID = message.conversationID, conversationID != primary,
        let agentID = state?.agentChats?.first(where: { $0.value.conversationID == conversationID })?.key,
        message.agentID == nil || message.agentID == agentID else { continue }
      applyConversationPage(MessagePage(messages: [message], nextCursor: nil, conversationID: conversationID),
        agentID: agentID, conversationID: conversationID, updateCursor: false)
    }
  }
  /// Sign-out must revoke visible authority immediately, even during slow disk
  /// I/O. Enqueue an immutable old-owner snapshot without awaiting its receipt.
  @discardableResult private func checkpointWritingDraft() -> Task<Void, Never>? {
    writingDraftTask?.cancel(); writingDraftTask = nil
    guard activation == nil, let snapshot = state else { return nil }
    diskRevision += 1
    let revision = diskRevision, stamp = generation
    let decisions = diskDecisions
    return Task { [cache, weak self] in
      do { try await cache.save(snapshot, revision: revision, decisions: decisions) } catch {
        guard let self, self.generation == stamp else { return }
        self.error = "Your latest writing couldn’t be saved on this device."
      }
    }
  }
  private func persistEditorAcceptance(_ id: String, field: RecordEditDraft.Field, requestID: UUID) async throws {
    guard let owner = identity else { throw CancellationError() }
    let key = RecordEditDraft.Slot(owner: owner, recordID: id, field: field).key
    guard let editor = openEditors[key], editor.operation == requestID else { try await persist(); return }
    let stamp = generation, previous = state?.acceptedEditorDrafts?[key]
    if state?.acceptedEditorDrafts == nil { state?.acceptedEditorDrafts = [:] }
    state?.acceptedEditorDrafts?[key] = editor.checkpointID
    do { try await persist() }
    catch {
      if generation == stamp, state?.acceptedEditorDrafts?[key] == editor.checkpointID {
        state?.acceptedEditorDrafts?[key] = previous
      }
      throw error
    }
    // A failed file cleanup can leave this editor visible. The durable
    // receipt covers only input up to the save, never subsequent typing.
    if generation == stamp, let current = openEditors[key], current.id == editor.id,
      current.operation == requestID, current.checkpointID == editor.checkpointID {
      openEditors[key] = ActiveEditor(id: editor.id, checkpointID: UUID(), acceptedOperation: requestID)
    }
  }
  // The outbox receipt is durable. Close the editor against its old basis
  // even if the obsolete file cannot be removed until the next open.
  func finishAcceptedEditor(in slot: RecordEditDraft.Slot, editor: UUID, sessionID: UUID,
    operation: UUID, retiring: [ChatMediaDraft] = []) -> Bool {
    guard generation == sessionID, hasCurrentConversationOwner(slot.owner),
      let access = openEditors[slot.key], access.id == editor, access.acceptedOperation == operation else { return false }
    openEditors[slot.key] = nil
    _ = enqueueEditorWrite(nil, slot: slot, retiring: retiring, immediate: true)
    return true
  }
  // Draft writes are serialized by the same disk actor as account erasure.
  // Replacing a keystroke cancels the older delayed write. Signing out drains
  // the last accepted snapshot, but invalidates all future editor callbacks.
  private func enqueueEditorWrite(_ draft: RecordEditDraft?, slot: RecordEditDraft.Slot,
    retiring: [ChatMediaDraft], immediate: Bool) -> Task<Bool, Never> {
    let key = slot.key, ticket = UUID(), stamp = generation
    let accepted = state?.acceptedEditorDrafts?[key]
    let prior = editorWrites[key]
    prior?.task.cancel()
    let media = (prior?.retiring ?? []) + retiring
    let task = Task { [weak self, cache] in
      defer {
        if self?.editorWrites[key]?.ticket == ticket { self?.editorWrites[key] = nil }
      }
      do {
        if !immediate { try await Task.sleep(for: .milliseconds(180)) }
        try Task.checkCancellation()
        try await cache.writeEditorDraft(draft, in: slot)
        if let self, self.generation == stamp, self.editorWrites[key]?.ticket == ticket,
          let accepted, self.state?.acceptedEditorDrafts?[key] == accepted, draft?.localID != accepted {
          self.state?.acceptedEditorDrafts?[key] = nil
        }
        if !media.isEmpty {
          let keep = Set((draft?.additions ?? []).map(\.id))
          let retired = media.filter { $0.owner == slot.owner && !keep.contains($0.id) }
          await self?.releaseUnreferencedCopies(retired, owner: slot.owner)
        }
        return true
      } catch is CancellationError { return false }
      catch {
        if let self, self.generation == stamp, self.editorWrites[key]?.ticket == ticket,
          draft != nil || accepted == nil {
          self.error = "Your latest writing couldn’t be saved on this device."
        }
        return false
      }
    }
    editorWrites[key] = EditorWrite(ticket: ticket, slot: slot, draft: draft,
      retiring: media, immediate: immediate, task: task)
    return task
  }
  private func expediteEditorWrites() {
    for write in Array(editorWrites.values) where !write.immediate {
      _ = enqueueEditorWrite(write.draft, slot: write.slot, retiring: [], immediate: true)
    }
  }
  func closeEditorSession(in slot: RecordEditDraft.Slot, editor: UUID, sessionID: UUID) {
    guard generation == sessionID, identity == slot.owner, openEditors[slot.key]?.id == editor else { return }
    openEditors[slot.key] = nil
    // Pending writes remain registered independently until their receipts.
  }
  func openEditorDraft(in slot: RecordEditDraft.Slot, editor: UUID, sessionID: UUID) async throws -> RecordEditDraft? {
    guard generation == sessionID, hasCurrentConversationOwner(slot.owner) else { throw CancellationError() }
    let key = slot.key
    openEditors[key] = ActiveEditor(id: editor, checkpointID: UUID())
    if let pending = editorWrites[key] { _ = await pending.task.value }
    let saved = try await cache.editorDraft(slot)
    guard generation == sessionID, hasCurrentConversationOwner(slot.owner), openEditors[key]?.id == editor
    else { throw CancellationError() }
    // An acknowledged local save may have been interrupted immediately before
    // retiring the checkpoint. Never offer it again as an additional edit.
    if let saved, state?.acceptedEditorDrafts?[key] == saved.localID || pending.contains(where: {
      $0.recordID == slot.recordID && $0.textRevisions?.contains(where: { $0.id == saved.operation }) == true
    }) {
      _ = enqueueEditorWrite(nil, slot: slot, retiring: [], immediate: true)
      return nil
    }
    if let saved {
      openEditors[key] = ActiveEditor(id: editor, checkpointID: saved.localID, operation: saved.operation)
    }
    return saved
  }
  @discardableResult func checkpointEditorDraft(_ draft: RecordEditDraft?, in slot: RecordEditDraft.Slot,
    editor: UUID, sessionID: UUID, retiring: [ChatMediaDraft] = [], immediate: Bool = false) -> Task<Bool, Never>? {
    guard generation == sessionID, hasCurrentConversationOwner(slot.owner),
      let access = openEditors[slot.key], access.id == editor, draft?.validates(slot) != false else { return nil }
    var scoped = draft
    scoped?.checkpointID = access.checkpointID
    openEditors[slot.key]?.operation = draft?.operation
    openEditors[slot.key]?.acceptedOperation = nil
    return enqueueEditorWrite(scoped, slot: slot, retiring: retiring, immediate: immediate)
  }
  // Only completion of an explicit Notes recording review requests a reveal.
  // Incoming sync, automatic retry, imports and Chat never move the reader.
  var reviewedRecordingID: String?
  var writingSessionID: UUID { generation }
  private var currentWritingDraft: RecordWritingDraft? {
    guard !recordDraft.isEmpty || recordContext.savedLocationLabel != nil
      || recordAttachmentID != nil else { return nil }
    return RecordWritingDraft(text: recordDraft, context: recordContext, attachmentID: recordAttachmentID,
      importedText: hasImportedWritingText ? true : nil)
  }
  private func scheduleWritingDraftSave() {
    writingRevision = UUID()
    guard activation == nil, state != nil, recordDraft.utf8.count <= OriginalText.maximumDraftBytes else { return }
    state?.writingDraft = currentWritingDraft
    writingDraftTask?.cancel()
    let stamp = generation
    writingDraftTask = Task { [weak self] in
      do { try await Task.sleep(for: .milliseconds(250)) } catch { return }
      guard let self, stamp == self.generation, !Task.isCancelled else { return }
      self.writingDraftTask = nil
      await self.saveWritingDraft()
    }
  }
  @discardableResult func saveWritingDraft() async -> Bool {
    writingDraftTask?.cancel(); writingDraftTask = nil
    guard activation == nil, state != nil else { return false }
    guard recordDraft.utf8.count <= OriginalText.maximumDraftBytes else {
      error = "Your latest writing couldn’t be saved on this device. Keep the editor open and try again."
      return false
    }
    if submittingRevision == writingRevision { return false }
    state?.writingDraft = currentWritingDraft
    let stamp = generation
    guard let snapshot = state else { return false }
    diskRevision += 1
    do {
      try await cache.saveWriting(snapshot, revision: diskRevision, decisions: diskDecisions)
      return stamp == generation
    } catch {
      if stamp == generation { self.error = "Your latest writing couldn’t be saved on this device. Keep the editor open and try again." }
      return false
    }
  }
  private func persist(confirming decision: UUID? = nil) async throws {
    if let state {
      diskRevision += 1
      try await cache.save(state, revision: diskRevision, decisions: diskDecisions, confirming: decision)
    } else if decision != nil { throw CancellationError() }
  }
  private var hasCurrentComposer: Bool {
    guard !openingConversationDraft, !changingConversationAgent, activation == nil,
      let owner = state?.identity, hasCurrentConversationOwner(owner) else { return false }
    return selectedConversationAgentID == "tormie" || selectedConversationID != nil
  }
  var canSendChat: Bool {
    let words = selectedFeedbackReplyID == nil ? messageDraft : (ChatReplyText.split(messageDraft)?.body ?? "")
    return hasCurrentComposer && conversationSendDisabledReason == nil && chatMedia.allSatisfy { $0.owner == state?.identity } && messageDraft.utf8.count <= 256_000 && protectedComposerDigest(for: messageDraft) == nil && (!words.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || !chatMedia.isEmpty || reference != nil)
  }
  private var messageOnlyAvailable: Bool {
    config?.capabilities.messageOnlyChat == true && selectedConversationCanReply
      && selectedConversationAgentID == "tormie" && !selectedConversationAgentIsMac && usesSharedConversation
  }
  private static func validMessageOnlyText(_ text: String) -> Bool {
    !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && ChatReplyText.split(text) == nil
  }
  var canSendMessageOnly: Bool {
    messageOnlyAvailable && canSendChat && Self.validMessageOnlyText(messageDraft)
      && references.isEmpty && chatMedia.isEmpty && !analyzeChatImages && selectedFeedbackReplyID == nil
  }
  var chatVoiceContext: ChatVoiceContext? {
    guard hasCurrentComposer, chatVoiceActive, !selectingMessages, activation == nil, let owner = state?.identity, let session, let url = URL(string: serverAddress),
      (try? WorkspaceIdentity(baseURL: url, userID: session.user.id)) == owner else { return nil }
    return ChatVoiceContext(owner: owner, activation: chatVoiceActivation, workspaceGeneration: generation,
      text: messageDraft, reference: reference,
      referenceRevision: referenceSelectionRevision, replyRevision: replySelectionRevision,
      media: chatMedia, analyzeImages: analyzeChatImages)
  }
  var canRecordChatVoice: Bool { chatVoiceContext != nil && canAttachChatMedia }
  // Rendering a button must not encode the draft's complete source and media
  // snapshots. Exact byte-bound context is created only for an Emoji action.
  var canUseChatEmoji: Bool {
    !savingMessage && !preparingChatMedia && chatVoiceContext != nil
  }
  var chatEmojiContext: ChatEmojiContext? {
    guard !savingMessage, !preparingChatMedia, let current = chatVoiceContext, let session else { return nil }
    let encoder = JSONEncoder(); encoder.outputFormatting = [.sortedKeys]
    guard let reference = try? encoder.encode(current.reference),
      let media = try? encoder.encode(current.media) else { return nil }
    return ChatEmojiContext(owner: current.owner, activation: current.activation,
      generation: current.workspaceGeneration,
      sessionFingerprint: Data(SHA256.hash(data: Data(session.accessToken.utf8))),
      draft: Data(messageDraft.utf8), reference: reference, media: media,
      referenceRevision: current.referenceRevision, replyRevision: current.replyRevision,
      analyzeImages: current.analyzeImages)
  }
  @discardableResult func insertChatEmoji(_ emoji: String, anchor: ChatEmojiAnchor,
    context: ChatEmojiContext) -> ChatEmojiEdit? {
    guard chatEmojiContext == context, let edit = anchor.replacing(with: emoji, in: messageDraft) else { return nil }
    messageDraft = edit.draft
    scheduleChatDraftSave()
    return edit
  }
  func setChatVoiceActive(_ active: Bool) {
    if chatVoiceActive != active { chatVoiceActive = active; invalidateChatVoice() }
  }
  func invalidateChatVoice() { chatVoiceActivation = UUID() }
  func acceptsChatVoice(_ context: ChatVoiceContext) -> Bool {
    guard let current = chatVoiceContext else { return false }
    return current.owner == context.owner && current.activation == context.activation
      && current.workspaceGeneration == context.workspaceGeneration
  }
  /// Stage first, then revalidate the starting context before accepting any
  /// delayed Send. A changed draft keeps the audio for the next explicit Send.
  func finishChatVoice(_ handoff: ChatVoiceHandoff, original: URL, draft: AudioDraft,
    duration: Double, transcribe: Bool, transcript: ChatTranscript? = nil) async -> ChatVoiceFinishResult {
    let context = handoff.context
    guard !Task.isCancelled, acceptsChatVoice(context), draft.finishedCleanly, draft.source == chatRecordingSource,
      handoff.canFinish(recordingID: draft.id, owner: draft.identity) else { return .retained }
    guard await stageChatMedia(original, mime: "audio/mp4", createdAt: draft.createdAt, timezone: draft.timezone,
      recordingID: draft.id, recordingBytes: draft.handoffBytes, transcript: transcript, transcribe: transcribe, duration: duration) else { return .retained }
    guard let current = chatVoiceContext, current.owner == context.owner,
      let audio = current.media.first(where: { $0.recordingID == draft.id }) else { return .retained }
    let withoutAudio = ChatVoiceContext(owner: current.owner, activation: current.activation,
      workspaceGeneration: current.workspaceGeneration, text: current.text, reference: current.reference,
      referenceRevision: current.referenceRevision, replyRevision: current.replyRevision,
      media: current.media.filter { $0.id != audio.id }, analyzeImages: current.analyzeImages)
    guard !Task.isCancelled, handoff.canFinish(recordingID: draft.id, owner: draft.identity),
      withoutAudio == context, handoff.submit() else { return .attached }
    await sendMessage(deliveryInBackground: true)
    return chatMedia.contains(where: { $0.id == audio.id }) ? .attached : .sent
  }
  func scheduleChatDraftSave(immediate: Bool = false) {
    guard activation == nil, !openingConversationDraft, let owner = state?.identity else { return }
    guard protectedComposerDigest(for: messageDraft) == nil else { return }
    agentDraftMedia[chatDraftStorageID] = chatMedia
    let snapshot = ChatDraftSnapshot(owner: owner, text: messageDraft, reference: reference,
      referenceRecord: referenceRecordSnapshot, media: chatMedia, analyzeImages: analyzeChatImages, agentID: chatDraftStorageID,
      additionalReferences: additionalReferences, feedbackReplyID: selectedFeedbackReplyID, noteEditTarget: noteEditTarget)
    // An initial empty UI is not a user clearing a draft that has not loaded.
    guard !snapshot.isEmpty || (restoredChatDraftOwner == owner && restoredChatDraftAgentID == chatDraftStorageID) else { return }
    restoredChatDraftOwner = owner
    restoredChatDraftAgentID = chatDraftStorageID
    chatDraftRevision += 1
    let revision = chatDraftRevision, stamp = generation
    if chatDraftTaskOwner == owner && chatDraftTaskAgentID == chatDraftStorageID { chatDraftTask?.cancel() }
    chatDraftTaskOwner = owner
    chatDraftTaskAgentID = chatDraftStorageID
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
  private static func chatDraftDigest(_ text: String) -> Data { Data(SHA256.hash(data: Data(text.utf8))) }
  private func protectedComposerDigest(for text: String, draftID: String? = nil) -> Data? {
    guard !text.isEmpty, let conversationID = state?.sharedConversationID else { return nil }
    let storageID = draftID ?? chatDraftStorageID
    guard storageID == "conversation:" + conversationID || storageID == "tormie" else { return nil }
    let messages = (pendingMessages + unsentMessageDrafts).filter {
      $0.conversationID == conversationID && $0.messageOnlyText != nil
    }
    guard !messages.isEmpty else { return nil }
    let digest = Self.chatDraftDigest(text)
    return messages.contains { item in
      guard let text = item.messageOnlyText else { return false }
      return (item.messageOnlyComposerDigest ?? Self.chatDraftDigest(text)) == digest
    } ? digest : nil
  }
  private func fenceChatDraftWrites(owner: WorkspaceIdentity, agentID: String) -> Int {
    if chatDraftTaskOwner == owner && (chatDraftTaskAgentID == agentID || chatDraftTaskAgentID == "tormie") { chatDraftTask?.cancel() }
    chatDraftRevision += 1
    return chatDraftRevision
  }
  private func retireMessageOnlyComposer(_ item: QueuedMessage, owner: WorkspaceIdentity, stamp: UUID, revision: Int? = nil) async throws {
    guard generation == stamp, state?.identity == owner, let conversationID = item.conversationID,
      let text = item.messageOnlyText else { throw CancellationError() }
    let agentID = "conversation:" + conversationID
    let digest = item.messageOnlyComposerDigest ?? Self.chatDraftDigest(text)
    let fence = revision ?? fenceChatDraftWrites(owner: owner, agentID: agentID)
    var newerDraft: Task<Void, Never>?
    if chatDraftStorageID == agentID, !messageDraft.isEmpty, Self.chatDraftDigest(messageDraft) != digest {
      // Recovery can race a distinct edit that is still waiting to checkpoint.
      // Write it with a newer revision than the retirement fence.
      scheduleChatDraftSave(immediate: true)
      newerDraft = chatDraftTask
    }
    try await chatFiles.retireDraftText(owner: owner, agentID: agentID, digest: digest, revision: fence)
    await newerDraft?.value
    guard generation == stamp, state?.identity == owner else { throw CancellationError() }
    try Task.checkCancellation()
    if chatDraftStorageID == agentID, Self.chatDraftDigest(messageDraft) == digest { messageDraft = "" }
  }
  func prepareChatDraft() async {
    guard !openingConversationDraft, !changingConversationAgent, let owner = state?.identity else { return }
    let presentation = conversationPresentationKey
    await restoreChatDraft()
    guard state?.identity == owner, conversationPresentationKey == presentation else { return }
    scheduleChatDraftSave(immediate: true)
    await chatDraftTask?.value
  }
  private func applyChatDraft(_ saved: ChatDraftSnapshot?) {
    includeTodayWithReference = false
    messageDraft = saved?.text ?? ""
    reference = saved?.reference
    referenceRecordSnapshot = saved?.referenceRecord
    additionalReferences = saved?.additionalReferences ?? []
    feedbackReplyID = saved?.feedbackReplyID
    noteEditTarget = saved?.noteEditTarget
    chatMedia = saved?.media ?? []
    agentDraftMedia[chatDraftStorageID] = chatMedia
    analyzeChatImages = saved?.analyzeImages ?? false
  }
  func restoreChatDraft(replacingPlaceholder: Bool = false) async {
    guard !changingConversationAgent, let owner = state?.identity,
      replacingPlaceholder || (messageDraft.isEmpty && reference == nil && chatMedia.isEmpty) else { return }
    let revision = chatDraftRevision, stamp = generation, agentID = chatDraftStorageID
    do {
      var saved = try await chatFiles.load(owner: owner, agentID: agentID)
      guard stamp == generation, revision == chatDraftRevision, state?.identity == owner, chatDraftStorageID == agentID else { return }
      if let text = saved?.text, let digest = protectedComposerDigest(for: text, draftID: agentID) {
        saved?.text = ""
        let fence = fenceChatDraftWrites(owner: owner, agentID: agentID)
        try await chatFiles.retireDraftText(owner: owner, agentID: agentID, digest: digest, revision: fence)
        guard stamp == generation, fence == chatDraftRevision, state?.identity == owner, chatDraftStorageID == agentID else { return }
      }
      restoredChatDraftOwner = owner
      restoredChatDraftAgentID = agentID
      if replacingPlaceholder || saved != nil { applyChatDraft(saved) }
    } catch {
      guard stamp == generation, chatDraftStorageID == agentID else { return }
      if replacingPlaceholder { applyChatDraft(nil) }
      composerError = "Your draft couldn’t be reopened. Local originals remain on this device."
    }
  }
  func stageChatMedia(_ url: URL, mime: String, createdAt: String? = nil, timezone: String? = nil, recordingID: UUID? = nil,
    recordingBytes: Int? = nil, transcript: ChatTranscript? = nil, transcribe: Bool = false, duration: Double? = nil, keepDraft: Bool = false) async -> Bool {
    guard hasCurrentComposer, canAttachChatMedia, let owner = state?.identity, !preparingChatMedia else { return false }
    guard chatMedia.count < ChatMediaStore.maximumItems else { composerError = "Attach up to four originals in one message."; return false }
    let stamp = generation, presentation = conversationPresentationKey
    preparingChatMedia = true; composerError = nil
    defer { if stamp == generation { preparingChatMedia = false } }
    var staged: ChatMediaDraft?
    do {
      var media = try await chatFiles.stage(url, owner: owner, mime: mime, createdAt: createdAt, timezone: timezone,
        recordingBytes: recordingBytes)
      media.recordingID = recordingID; media.transcript = transcript; staged = media
      media.transcribeOnSend = transcribe
      media.durationSeconds = duration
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
      guard stamp == generation, state?.identity == owner, presentation == conversationPresentationKey, !Task.isCancelled else { try? await chatFiles.remove(media, owner: owner); return false }
      if chatMedia.contains(where: { $0.sha256 == media.sha256 }) {
        try? await chatFiles.remove(media, owner: owner); composerError = "That original is already attached."; return false
      }
      if keepDraft {
        guard protectedComposerDigest(for: messageDraft) == nil else {
          try? await chatFiles.remove(media, owner: owner); return false
        }
        let draftID = chatDraftStorageID
        let snapshot = ChatDraftSnapshot(owner: owner, text: messageDraft, reference: reference,
          referenceRecord: referenceRecordSnapshot, media: chatMedia + [media], analyzeImages: analyzeChatImages,
          agentID: draftID, additionalReferences: additionalReferences,
          feedbackReplyID: selectedFeedbackReplyID, noteEditTarget: noteEditTarget)
        let revision = fenceChatDraftWrites(owner: owner, agentID: draftID)
        try await chatFiles.save(snapshot, revision: revision)
        // The saved snapshot belongs to the initiating conversation even if it
        // was closed while the file was being committed.
        guard stamp == generation, state?.identity == owner else { return false }
        agentDraftMedia[draftID, default: []].append(media)
        guard presentation == conversationPresentationKey, draftID == chatDraftStorageID else { return true }
      }
      chatMedia.append(media)
      scheduleChatDraftSave(immediate: true)
      return true
    } catch {
      if let staged { try? await chatFiles.remove(staged, owner: owner) }
      if stamp == generation { composerError = error.localizedDescription }; return false
    }
  }
  private func retainsLocalMedia(_ id: UUID) -> Bool {
    isolatedMediaIDs.contains(id) || chatMedia.contains { $0.id == id }
      || agentDraftMedia.values.contains { $0.contains { $0.id == id } }
      || pendingMessages.contains { ($0.attachments ?? []).contains { $0.id == id } }
      || unsentMessageDrafts.contains { ($0.attachments ?? []).contains { $0.id == id } }
      || pending.contains { $0.retainedMedia.contains { $0.id == id } }
      || captureDrafts.contains { $0.retainedMedia.contains { $0.id == id } }
  }
  func removeChatMedia(_ id: UUID) {
    guard let owner = state?.identity, let media = chatMedia.first(where: { $0.id == id }) else { return }
    chatMedia.removeAll { $0.id == id }
    if !chatMedia.contains(where: { $0.kind == "image" }) { analyzeChatImages = false }
    scheduleChatDraftSave(immediate: true)
    if !retainsLocalMedia(id) {
      Task { try? await chatFiles.remove(media, owner: owner) }
    }
  }
  func recordPhotoBytes(_ asset: ServiceAsset, owner: WorkspaceIdentity) async throws -> Data? {
    guard state?.identity == owner, activation == nil else { throw CancellationError() }
    let stamp = generation
    let localDraft = pending.lazy.flatMap(\.retainedMedia).first {
      $0.id.uuidString.lowercased() == asset.id && $0.sha256 == asset.sha256 && $0.size == asset.sizeBytes
    }
    let data: Data?
    if let localDraft { data = try await chatFiles.bytes(localDraft, owner: owner) }
    else { data = try await chatFiles.recordPhotoBytes(asset, owner: owner) }
    guard generation == stamp, state?.identity == owner else { throw CancellationError() }
    return data
  }
  func retainSystemPhoto(_ data: Data, asset: ServiceAsset, owner: WorkspaceIdentity) async throws {
    guard state?.identity == owner, activation == nil else { throw CancellationError() }
    try await chatFiles.retainRecordPhoto(data, asset: asset, owner: owner)
  }
  func acceptSystemRecord(_ record: ServiceRecord, owner: WorkspaceIdentity, transcribeOriginal: UUID? = nil) async throws {
    guard state?.identity == owner, activation == nil else { throw CancellationError() }
    let stamp = generation
    try await applyRecords([record])
    guard generation == stamp, state?.identity == owner else { throw CancellationError() }
    let shouldTranscribe = transcribeOriginal != nil && shouldTranscribeNewVoice && (config?.capabilities.voiceJobs ?? true)
    if shouldTranscribe, let transcribeOriginal, let original = record.assets?.first,
      record.assets?.count == 1, original.mimeType?.hasPrefix("audio/") == true {
      enqueueVoiceAdmission(record, assetID: original.id, id: transcribeOriginal)
    }
    try await persist()
    guard generation == stamp, state?.identity == owner else { throw CancellationError() }
    if shouldTranscribe { Task { await flush() } }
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
    let stamp = generation, presentation = conversationPresentationKey
    preparingChatMedia = true; composerError = nil
    defer { if stamp == generation { preparingChatMedia = false } }
    do {
      let bytes = try await chatFiles.bytes(media, owner: owner)
      let result = try await client.transcribe(data: bytes, filename: media.filename)
      guard stamp == generation, state?.identity == owner, presentation == conversationPresentationKey, !Task.isCancelled, let index = chatMedia.firstIndex(where: { $0.id == id }) else { return false }
      chatMedia[index].asset = result.asset
      chatMedia[index].transcript = ChatTranscript(text: result.transcript.text, provider: result.transcript.provider)
      scheduleChatDraftSave(immediate: true); return true
    } catch {
      observeVoiceDenial(error, generation: stamp)
      if stamp == generation { composerError = "The recording is still here. Transcription didn’t finish; retry only when you choose." }
      return false
    }
  }
  private func checkpointChatMessage(_ item: QueuedMessage) async throws {
    guard !holdingVoiceMessages.contains(item.id),
      let index = state?.pendingMessages.firstIndex(where: { $0.id == item.id }) else { throw CancellationError() }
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
    if CaptureWaitReason(error) == .unverifiedConnection {
      return "Could not verify a secure connection to this service."
    }
    if error is URLError {
      return
        "Cannot reach the service. Saved items remain on this device. Try again when connected."
    }
    return error.localizedDescription
  }
  static func timestamp() -> String { ISO8601DateFormatter().string(from: Date()) }
}

// The card owns its draft and request receipt independently of Main Chat.
// A swipe can start work while Notes remains visible. Opening only reads.
@MainActor @Observable final class CardDiscussion {
  let context: RecordReplyContext
  @ObservationIgnored private weak var workspace: WorkspaceStore?
  var key: String { CachedCardSession.key(context.record) }
  var draft = "" {
    didSet { if !draft.utf8.elementsEqual(oldValue.utf8) { workspace?.saveCardDraft(self) } }
  }
  var visible = false
  private(set) var binding: NoteDiscussionBinding?
  fileprivate(set) var messages: [ServiceMessage] = []
  private(set) var runs: [ServiceRun] = []
  private(set) var cursor: String?
  private(set) var busy = false
  private(set) var requestingAI = false
  private(set) var problem: String?
  fileprivate var pending: CachedCardSession.Turn?
  fileprivate var retryAfter = Date.distantPast
  private(set) var reading = false
  private var operation = UUID()
  var canStage: Bool { binding != nil && pending == nil && activeRun == nil && (!busy || reading) }
  var queuedText: String? {
    guard let pending, !pending.insight, !messages.contains(where: { $0.id.lowercased() == pending.id.uuidString.lowercased() }) else { return nil }
    return pending.text
  }
  var unconfirmed: Bool { pending != nil && !busy }
  var canEditRejected: Bool { unconfirmed && pending?.blocked != nil && pending?.insight == false && draft.isEmpty }

  func editRejected(store: WorkspaceStore) {
    guard store.currentDiscussion(self), canEditRejected, let text = pending?.text else { return }
    pending = nil
    problem = nil
    draft = text
    store.stageCard(self)
    perform(.refresh, store: store)
  }
  var activeRun: ServiceRun? {
    runs.first { ["pending", "running", "waiting_for_agent", "awaiting_approval"].contains($0.status) }
  }
  init(_ context: RecordReplyContext, store: WorkspaceStore, saved: CachedCardSession?) {
    self.context = context
    workspace = store
    guard let saved, saved.recordID == context.record.id else { return }
    draft = saved.draft
    guard var local = saved.binding, local.anchor.matches(context.record) else { return }
    if let thread = local.conversation {
      guard thread.id != store.state?.primaryConversationID, thread.kind == "card", thread.archivedAt == nil,
        thread.anchor.matches(context.record), UUID(uuidString: thread.id) != nil else { return }
      messages = saved.messages.filter { $0.conversationID == thread.id }
      cursor = saved.cursor
    }
    local.reuseAcrossAgents = saved.shared
    binding = local
    if let turn = saved.pending, CachedCardSession.key(turn.record) == CachedCardSession.key(context.record) {
      pending = turn
      problem = turn.blocked
    }
  }

  enum Action { case open, refresh, insight(String), send, retry }
  func perform(_ action: Action, store: WorkspaceStore) {
    guard store.currentDiscussion(self), let client = store.client else { return }
    if busy {
      guard case .send = action, canStage else { return }
    }
    let text: String?
    let insight: Bool
    switch action {
    case .open, .refresh: text = nil; insight = false
    case .insight(let label): text = label; insight = true
    case .send: text = draft; insight = false
    case .retry:
      guard let pending else { return }
      text = pending.text; insight = pending.insight
    }
    if let text {
      guard !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return }
      if pending != nil { guard case .retry = action else { return } }
      let previouslyAllowed = store.processingPrivacy == nil && store.state?.lastVerifiedCardAI == true
      guard store.aiProcessingAllowed || previouslyAllowed || pending != nil else {
        problem = "Allow AI processing in Settings to ask Tormie."; return
      }
      guard store.config?.capabilities.ai != false, !insight || store.config?.capabilities.cardReflection == true
      else { problem = "This server doesn’t have Insight available."; return }
    }
    let ticket = UUID()
    operation = ticket
    busy = true
    reading = text == nil && activeRun == nil && pending == nil
    requestingAI = text != nil
    let previousProblem: String?
    if case .open = action { previousProblem = problem } else { previousProblem = nil }
    problem = nil
    Task {
      defer {
        if operation == ticket {
          busy = false
          reading = false
          requestingAI = false
          store.releaseDiscussion(self)
        }
      }
      do {
        // Send from the revision displayed in Chat. A swipe has no open
        // composer, so resolve its current binding before preparing the turn.
        if case .send = action {
          guard binding != nil else { throw WorkspaceError.invalidResponse }
        } else {
          try await lookup(client, store: store, ticket: ticket)
        }
        guard operation == ticket, store.currentDiscussion(self), let binding else { return }
        reading = false
        let recovered: Bool
        if case .retry = action { recovered = pending == nil } else { recovered = false }
        if let text, !recovered, activeRun == nil || pending != nil {
          let hasImages = context.record.assets?.contains(where: { $0.isImage }) == true
          let images = hasImages && store.config?.capabilities.imageTools == true
          if insight && !images && context.record.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            problem = "Add text or finish transcription before requesting an insight."
            return
          }
          if pending == nil {
            let id = UUID()
            let body = try client.discussionBody(binding, text: text, id: id, insight: insight,
              imageTools: images, noteCreateReview: store.config?.capabilities.noteCreateReview == true)
            pending = .init(id: id, body: body, text: text, insight: insight, record: context.record)
            if !insight && draft.utf8.elementsEqual(text.utf8) { draft = "" }
          }
          guard let request = pending else { return }
          // The immutable turn must survive a crash before the first POST.
          // A cached permission permits staging only, never actual delivery.
          do { try await store.saveCard(self) }
          catch {
            guard store.currentDiscussion(self) else { return }
            problem = "Couldn’t save the message on this device. Try again."
            pending?.blocked = problem
            store.stageCard(self)
            return
          }
          try await store.readProcessingPermission(client)
          guard store.currentDiscussion(self), pending?.id == request.id else { return }
          guard store.aiProcessingAllowed else {
            pending?.blocked = "Allow AI processing in Settings before retrying."
            problem = pending?.blocked
            try await store.saveCard(self)
            return
          }
          let receipt = try await client.send(text: request.text, sources: [], requestAI: true,
            id: request.id, frozenBody: request.body)
          guard store.currentDiscussion(self) else { return }
          guard receipt.message.id.lowercased() == request.id.uuidString.lowercased(),
            let threadID = receipt.message.conversationID, threadID != store.state?.primaryConversationID else {
            throw WorkspaceError.invalidResponse
          }
          if self.binding?.conversation?.id == threadID {
            try accept(receipt.message, store: store)
            if !messages.contains(where: { $0.id == receipt.message.id }) { messages.append(receipt.message) }
            try await store.saveCard(self)
          }
          if let run = receipt.run { runs.insert(run, at: 0) }
          try await lookup(client, store: store, ticket: ticket)
          requestingAI = false
        }
        while operation == ticket, store.currentDiscussion(self), let activeRun {
          if activeRun.status == "awaiting_approval" && !visible { break }
          try await Task.sleep(for: .seconds(1))
          guard store.currentDiscussion(self), let thread = self.binding?.conversation else { return }
          try await read(thread, client: client, store: store, ticket: ticket)
        }
      } catch {
        guard operation == ticket, store.currentDiscussion(self) else { return }
        if let failure = error as? ServiceRequestError, (400..<500).contains(failure.status), ![408,429].contains(failure.status) {
          if pending?.insight == true { pending = nil }
          pending?.blocked = failure.message
          problem = failure.message
          if [403,404,410].contains(failure.status) { messages = []; runs = []; cursor = nil }
          try? await store.saveCard(self)
          if failure.status == 409 {
            try? await lookup(client, store: store, ticket: ticket)
            if failure.code == "reflection_exists" { problem = nil }
          }
        } else {
          // A lost response may already have created the first discussion.
          // Reconcile the original message ID before offering a replay.
          if pending != nil {
            retryAfter = Date().addingTimeInterval(8)
            if text != nil { try? await lookup(client, store: store, ticket: ticket) }
          } else if binding == nil || !reading {
            problem = "Couldn’t load this discussion. Try refreshing."
          }
        }
      }
      guard operation == ticket, store.currentDiscussion(self) else { return }
      if problem == nil && pending != nil { problem = pending?.blocked ?? previousProblem }
      await store.refreshDiscussion(context)
    }
  }

  private func accept(_ message: ServiceMessage, store: WorkspaceStore) throws {
    guard let request = pending, message.id.lowercased() == request.id.uuidString.lowercased(),
      let id = message.conversationID, id != store.state?.primaryConversationID,
      binding?.conversation == nil || binding?.conversation?.id == id else { throw WorkspaceError.invalidResponse }
    pending = nil
  }

  private func lookup(_ client: ServiceClient, store: WorkspaceStore, ticket: UUID) async throws {
    let result = try await client.discussionBinding(context.record, shared: store.config?.capabilities.sharedCardDiscussions ?? binding?.reuseAcrossAgents ?? false)
    guard operation == ticket, store.currentDiscussion(self) else { throw CancellationError() }
    if let thread = result.conversation, thread.id == store.state?.primaryConversationID { throw WorkspaceError.invalidResponse }
    if pending != nil, let expected = binding?.conversation?.id, expected != result.conversation?.id {
      pending?.blocked = "The discussion changed. Review your message before sending."
      problem = pending?.blocked
      try await store.saveCard(self)
      throw WorkspaceError.invalidResponse
    }
    if binding?.conversation?.id != result.conversation?.id {
      messages = []; runs = []; cursor = nil
    }
    binding = result
    if let thread = result.conversation {
      try await read(thread, client: client, store: store, ticket: ticket)
    } else { try await store.saveCard(self) }
  }

  private func read(_ thread: NoteDiscussionPage.Thread, client: ServiceClient, store: WorkspaceStore, ticket: UUID) async throws {
    let page = try await client.discussionPage(thread)
    guard operation == ticket, store.currentDiscussion(self) else { throw CancellationError() }
    guard page.conversation.archivedAt == nil else { throw WorkspaceError.invalidResponse }
    let changed = messages != page.messages || binding?.conversation?.contextRevision != page.conversation.contextRevision || pending != nil || cursor != page.nextCursor
    let first = page.messages.first.flatMap { item in messages.firstIndex { $0.id == item.id } } ?? 0
    messages = Array(messages.prefix(first)) + page.messages
    if first == 0 { cursor = page.nextCursor }
    binding?.conversation = page.conversation
    runs = page.runs
    store.setDiscussionRuns(runs, thread: thread.id, context: context)
    if let pending, let delivered = messages.first(where: { $0.id.lowercased() == pending.id.uuidString.lowercased() }) {
      try accept(delivered, store: store)
    }
    if changed || reading { try await store.saveCard(self) }
  }

  func earlier(store: WorkspaceStore) async {
    guard let cursor, let client = store.client, let thread = binding?.conversation, store.currentDiscussion(self) else { return }
    do {
      let page = try await client.discussionPage(thread, cursor: cursor)
      guard store.currentDiscussion(self), binding?.conversation?.id == thread.id, self.cursor == cursor else { return }
      let known = Set(messages.map(\.id))
      messages.insert(contentsOf: page.messages.filter { !known.contains($0.id) }, at: 0)
      self.cursor = page.nextCursor
    } catch { problem = "Couldn’t load earlier messages." }
  }
}
