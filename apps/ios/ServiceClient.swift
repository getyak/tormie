import CryptoKit
import Security
import Foundation
#if canImport(UIKit)
import UIKit
#endif

struct ServiceUser: Codable, Equatable, Sendable {
  var id: UUID
  var email: String?
  var providers: [String]?
}
struct ServiceSession: Codable, Sendable {
  var user: ServiceUser
  var accessToken: String
  var expiresAt: String?
  // Old sessions have no proof marker and must verify online before reopening a cache.
  var verifiedEmail: String?
  static func normalizedEmail(_ value: String?) -> String? {
    guard let email = value?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased(),
      !email.isEmpty else { return nil }
    return email
  }
  func matches(_ candidate: ServiceUser?) -> Bool {
    candidate?.id == user.id
      && Self.normalizedEmail(candidate?.email) == Self.normalizedEmail(user.email)
  }
  var canRestoreOffline: Bool {
    guard let email = Self.normalizedEmail(user.email), verifiedEmail == email else { return false }
    if let expiresAt {
      let fractional = ISO8601DateFormatter()
      fractional.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
      guard let expiry = fractional.date(from: expiresAt) ?? ISO8601DateFormatter().date(from: expiresAt)
      else { return false }
      return expiry > Date()
    }
    return true
  }
}
struct AuthResponse: Decodable, Sendable {
  struct Session: Decodable, Sendable { var expiresAt: String?; var realm: String? = nil }
  var user: ServiceUser?
  var accessToken: String?
  var expiresAt: String?
  var confirmationRequired: Bool?
  var session: Session?
  var effectiveExpiresAt: String? { session?.expiresAt ?? expiresAt }
}
struct ServiceConfig: Decodable, Sendable {
  struct Auth: Decodable, Sendable {
    var mode: String
    var providers: [String: Bool]
    var identityLinking: Bool?
    var nativeIdentityLinking: Bool? = nil
  }
  struct Capabilities: Decodable, Sendable {
    var liveCalls: Bool? = nil
    var liveSeeduplex: Bool? = nil
    var liveSeeduplexTools: Bool? = nil
    var liveCallSession: Bool? = nil
    var phoneCodeV1: Bool? = nil
    var ai: Bool
    var voice: Bool
    var sync: Bool
    var vision: Bool? = nil
    var chatMedia: Bool? = nil
    var messageReactions: Bool? = nil
    var onboarding: Bool? = nil
    var mcpConnections: Bool? = nil
    var unifiedCapabilities: Bool? = nil
    var portableSkills: Bool? = nil
    var workspaceSetup: Bool? = nil
    var setupSuggestions: Bool? = nil
    var chatTools: Bool? = nil
    var sharedAgentConversation: Bool? = nil
    var continuousChat: Bool? = nil
    var messageOnlyChat: Bool? = nil
    var recordTrash: Bool? = nil
    var recordTags: Bool? = nil
    var notePlaces: Bool? = nil
    var noteAttachmentEdits: Bool? = nil
    var voiceCaptionEdits: Bool? = nil
    var recordLayerRestoration: Bool? = nil
    var voiceJobs: Bool? = nil
    var voiceAttachmentTranscripts: Bool? = nil
    func supportsVoiceJob(forAttachment: Bool) -> Bool {
      voiceJobs == true && (!forAttachment || voiceAttachmentTranscripts == true)
    }
    var voiceWaveforms: Bool? = nil
    var sharedLibrary: Bool? = nil
    var contactCards: Bool? = nil
    var readingLinks: Bool? = nil
    var personalContextV1: Bool? = nil
    var recordActivity: Bool? = nil
    var feedbackRunRetry: Bool? = nil
    var focusedCardDiscussions: Bool? = nil
    var cardReflection: Bool? = nil
    var sharedCardDiscussions: Bool? = nil
    var imageTools: Bool? = nil
    var conversationRunRetry: Bool? = nil
    var feedbackQuotation: Bool? = nil
    var noteResearch: Bool? = nil
    var noteResearchSessions: Bool? = nil
    var scopedNoteResearchSessions: Bool? = nil
    var verbatimNoteResearch: Bool? = nil
    var referenceDayContext: Bool? = nil
    var noteCreateReview: Bool? = nil
    var noteEditProposals: Bool? = nil
    var agentMarkdownWorkspace: Bool? = nil
    var agentMarkdownMemorySafeEdits: Bool? = nil
    var cliKnowledgeRead: Bool? = nil
    var cliDeviceLogin: Bool? = nil
    var externalNoteActions: Bool? = nil
    var connectorCredentialsV1: Bool? = nil
  }
  var product: String? = nil
  var apiVersion: String? = nil
  var auth: Auth
  var capabilities: Capabilities
  struct Voice: Decodable, Sendable { var provider: String; var recordTranscript: Bool?; var liveCaptions: Bool? = nil }
  var voice: Voice? = nil
}
enum NativeIdentityLink {
  static func url(_ value: String, baseURL: URL) throws -> URL {
    guard let parts = URLComponents(string: value), let target = parts.url,
      let base = URLComponents(url: baseURL, resolvingAgainstBaseURL: false),
      parts.scheme == base.scheme, parts.host?.lowercased() == base.host?.lowercased(), parts.port == base.port,
      parts.user == nil, parts.password == nil, parts.fragment == nil,
      parts.path == "/api/v1/auth/link/native/start",
      let query = parts.queryItems, query.count == 1, query[0].name == "ticket",
      let ticket = query[0].value, ticket.count == 43,
      ticket.range(of: "^[A-Za-z0-9_-]{43}$", options: .regularExpression) != nil
    else { throw WorkspaceError.invalidResponse }
    return target
  }
}
struct RecordMetadata: Codable, Equatable, Sendable {
  var captureContext: RecordCaptureContext? = nil
  var systemCapture: SystemCaptureProvenance? = nil
  var source: String?
  var sourceID: String?
  var timezone: String?
  var originalHTML: String?
  var sourceHash: String?
  var schemaVersion: Int?
  var textSha256: String?
  var transcript: TranscriptProvenance?
  var transcripts: [String: TranscriptProvenance]? = nil
  var textLayer: String?
  var transcriptPlacement: String? = nil
  var transcriptionFailed: Bool? = nil
  var audioDurationSeconds: Double? = nil
  var noteEdit: NoteEditProvenance? = nil
  var textRestoration: RestoredWords? = nil
  var transcriptRestoration: RestoredWords? = nil
  enum CodingKeys: String, CodingKey {
    case textRestoration, transcriptRestoration, transcriptPlacement, transcripts
    case source, sourceHash, schemaVersion, textSha256, transcript, textLayer, systemCapture, transcriptionFailed, audioDurationSeconds, captureContext, noteEdit
    case sourceID = "sourceId"
    case timezone
    case originalHTML = "originalHtml"
  }
}
// Arbitrary metadata from another client must not make an original record
// unreadable merely because its optional capture context is a future schema.
extension RecordMetadata {
  // Desktop captures can contain a place without any writing-session metadata.
  private struct PlaceOnly: Decodable {
    let place: CapturePlace?
    let selectedPlace: SelectedCapturePlace?
    let placeText: String?
  }

  init(from decoder: Decoder) throws {
    let values = try decoder.container(keyedBy: CodingKeys.self)
    var context = try? values.decodeIfPresent(RecordCaptureContext.self, forKey: .captureContext)
    if context == nil, let fields = try? values.decode(PlaceOnly.self, forKey: .captureContext),
      fields.selectedPlace != nil || fields.place != nil || fields.placeText != nil {
      context = RecordCaptureContext(format: "", writingStartedAt: "", timezone: "", locale: "",
        place: fields.place, selectedPlace: fields.selectedPlace, placeText: fields.placeText)
    }
    self.init(captureContext: context,
      systemCapture: try values.decodeIfPresent(SystemCaptureProvenance.self, forKey: .systemCapture),
      source: try values.decodeIfPresent(String.self, forKey: .source),
      sourceID: try values.decodeIfPresent(String.self, forKey: .sourceID),
      timezone: try values.decodeIfPresent(String.self, forKey: .timezone),
      originalHTML: try values.decodeIfPresent(String.self, forKey: .originalHTML),
      sourceHash: try values.decodeIfPresent(String.self, forKey: .sourceHash),
      schemaVersion: try values.decodeIfPresent(Int.self, forKey: .schemaVersion),
      textSha256: try values.decodeIfPresent(String.self, forKey: .textSha256),
      transcript: try values.decodeIfPresent(TranscriptProvenance.self, forKey: .transcript),
      transcripts: try? values.decodeIfPresent([String: TranscriptProvenance].self, forKey: .transcripts),
      textLayer: try values.decodeIfPresent(String.self, forKey: .textLayer),
      transcriptPlacement: try? values.decodeIfPresent(String.self, forKey: .transcriptPlacement),
      transcriptionFailed: try values.decodeIfPresent(Bool.self, forKey: .transcriptionFailed),
      audioDurationSeconds: try values.decodeIfPresent(Double.self, forKey: .audioDurationSeconds),
      noteEdit: try? values.decodeIfPresent(NoteEditProvenance.self, forKey: .noteEdit),
      textRestoration: try? values.decodeIfPresent(RestoredWords.self, forKey: .textRestoration),
      transcriptRestoration: try? values.decodeIfPresent(RestoredWords.self, forKey: .transcriptRestoration))
  }
}
struct RestoredWords: Codable, Equatable, Sendable {
  let fromVersion: Int
  let toVersion: Int
  var originalAssetId: String? = nil
}
struct NoteEditProvenance: Codable, Equatable, Sendable {
  let messageId: String
  let conversationId: String
  let fromVersion: Int
  let toVersion: Int
}

struct SystemCaptureProvenance: Codable, Equatable, Sendable {
  var channel: String
  var sourceURLs: [String]
  var suppliedText: String?
  enum CodingKeys: String, CodingKey { case channel, suppliedText; case sourceURLs = "sourceUrls" }
}
/// Optional timing is not part of the original text. Bad provider data must
/// not prevent decoding a note or make a future sentence look trustworthy.
struct TranscriptTiming: Codable, Equatable, Sendable {
  private(set) var rows: [[Int]] = []
  init(from decoder: Decoder) throws {
    guard var values = try? decoder.unkeyedContainer() else { return }
    var accepted: [[Int]] = []
    while !values.isAtEnd {
      guard accepted.count < 2_000, var row = try? values.nestedUnkeyedContainer(), row.count == 4,
        let start = try? row.decode(Int.self), let end = try? row.decode(Int.self),
        let from = try? row.decode(Int.self), let to = try? row.decode(Int.self),
        start >= (accepted.last?[1] ?? 0), end > start,
        from >= (accepted.last?[3] ?? 0), to > from, to <= 86_400_000 else { return }
      accepted.append([start, end, from, to])
    }
    rows = accepted
  }
  func encode(to encoder: Encoder) throws {
    var container = encoder.singleValueContainer()
    try container.encode(rows)
  }
}

struct RecordingPassage: Equatable, Identifiable, Sendable {
  let id: Int
  let text: String
  let start: Double
  let end: Double
}

extension ServiceRecord {
  func recordingPassages(for asset: ServiceAsset, owner: WorkspaceIdentity?) -> [RecordingPassage] {
    guard let owner, version > 0, let meta, meta.transcriptRestoration == nil,
      let aggregate = meta.transcript, aggregate.derived, aggregate.edited != true,
      let words = aggregate.text, !words.isEmpty,
      !bodyIsDerivedTranscript || words.utf8.elementsEqual(text.utf8),
      asset.mimeType?.lowercased().hasPrefix("audio/") == true,
      asset.userID.map({ UUID(uuidString: $0) == owner.userID }) ?? true,
      assets?.filter({ $0.id == asset.id }) == [asset] else { return [] }
    let ids = aggregate.sourceAssetIDs
    guard ids.contains(asset.id), Set(recordingIDs).count == recordingIDs.count,
      recordingIDs.filter({ ids.contains($0) }) == ids else { return [] }

    let track: TranscriptProvenance
    if recordingIDs.count == 1 {
      guard aggregate.originalAssetID == asset.id, aggregate.originalAssetIDs == nil else { return [] }
      track = aggregate
    } else {
      // The combined paragraph offsets are not offsets within an individual
      // recording. Require matching sources, ordering and exact wording.
      guard let parts = meta.transcripts, let selected = parts[asset.id], parts.count == ids.count,
        ids.allSatisfy({ id in
          guard let part = parts[id] else { return false }
          return part.originalAssetID == id && part.originalAssetIDs == nil &&
            part.edited != true && part.derived && part.text != nil
        }),
        ids.compactMap({ parts[$0]?.text }).joined(separator: "\n\n").utf8.elementsEqual(words.utf8)
      else { return [] }
      track = selected
    }
    guard let source = track.text, let rows = track.cues?.rows, !rows.isEmpty else { return [] }
    // Service offsets are UTF-16, but a playable sentence must start and end
    // on whole characters. Walk forward once, including gaps between cues.
    guard let last = rows.last, last[1] <= source.utf16.count else { return [] }
    var cursor = source.startIndex
    var offset = 0
    func advance(to requested: Int) -> String.Index? {
      while offset < requested, cursor < source.endIndex {
        let next = source.index(after: cursor)
        offset += source[cursor..<next].utf16.count
        cursor = next
      }
      return offset == requested ? cursor : nil
    }
    var passages: [RecordingPassage] = []
    for row in rows {
      guard let start = advance(to: row[0]), let end = advance(to: row[1]) else { return [] }
      let sentence = String(source[start..<end])
      guard !sentence.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return [] }
      passages.append(RecordingPassage(id: row[0], text: sentence,
        start: Double(row[2]) / 1_000, end: Double(row[3]) / 1_000))
    }
    return passages
  }
}

struct TranscriptProvenance: Codable, Equatable, Sendable {
  var provider: String
  var derived: Bool
  var originalAssetID: String?
  var originalAssetIDs: [String]? = nil
  var sourceAssetIDs: [String] { originalAssetIDs ?? originalAssetID.map { [$0] } ?? [] }
  var text: String? = nil
  var edited: Bool? = nil
  var cues: TranscriptTiming? = nil
  enum CodingKeys: String, CodingKey {
    case provider, derived, text, edited, cues
    case originalAssetID = "originalAssetId"
    case originalAssetIDs = "originalAssetIds"
  }
}
struct ServiceAsset: Codable, Equatable, Identifiable, Sendable {
  var id: String
  var sha256: String?
  var filename: String?
  var mimeType: String?
  var sizeBytes: Int?
  var url: String?
  var userID: String? = nil
  var isImage: Bool { mimeType?.lowercased().hasPrefix("image/") == true }
  func representsSameUpload(as other: ServiceAsset) -> Bool {
    guard let sha256, let filename, let otherFilename = other.filename else { return false }
    return other.sha256 == sha256 && filename.utf8.elementsEqual(otherFilename.utf8)
  }
  enum CodingKeys: String, CodingKey {
    case id, sha256, filename, mimeType, sizeBytes, url
    case userID = "userId"
  }
}
extension RecordMetadata {
  // Mirror recordBodyLayer in record-text-layer.mjs. Compare bytes so that
  // canonically equivalent spellings cannot silently merge distinct inputs.
  func bodyIsDerived(kind: String?, text: String) -> Bool {
    if let textLayer, !textLayer.isEmpty { return textLayer == "derived_transcript" }
    guard kind == "audio", source == "ios", transcript?.derived == true else { return false }
    if let words = transcript?.text, !text.isEmpty { return words.utf8.elementsEqual(text.utf8) }
    return true
  }
}

struct ServiceRecord: Codable, Equatable, Identifiable, Sendable {
  var id: String
  var text: String
  var kind: String
  var capturedAt: String
  var createdAt: String?
  var updatedAt: String?
  var version: Int
  var tags: [String]?
  var assets: [ServiceAsset]?
  var meta: RecordMetadata?
  var voiceProcessing: VoiceProcessing? = nil
  var attachedTranscriptText: String? {
    guard !bodyIsDerivedTranscript, let text = meta?.transcript?.text, !text.isEmpty else { return nil }
    return text
  }
  var editableTranscript: String? {
    guard !bodyIsDerivedTranscript, let transcript = meta?.transcript, transcript.derived else { return nil }
    return transcript.text
  }
  var transcriptSourceIDs: [String] { meta?.transcript?.sourceAssetIDs ?? [] }
  var unresolvedVoiceFailure: VoiceProcessing? {
    guard let job = voiceProcessing, job.status == "failed", job.recordID == id else { return nil }
    if job.expectedVersion == version { return job }
    // Adding a photo alone leaves the very same recording without words.
    guard job.expectedVersion > 0, job.expectedVersion < version, meta?.transcript == nil,
      text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty, !job.sourceAssetIDs.isEmpty,
      Set(job.sourceAssetIDs).isSubset(of: Set(recordingIDs)) else { return nil }
    return job
  }
  var voiceJobToRetire: String? {
    guard let job = voiceProcessing, job.isActive, job.recordID == id, job.expectedVersion == version,
      job.reviewOnly != true, UUID(uuidString: job.id) != nil else { return nil }
    return job.id
  }
  var recordingIDs: [String] {
    (assets ?? []).filter {
      let mime = $0.mimeType?.lowercased() ?? ""
      return mime.hasPrefix("audio/") || mime.hasPrefix("video/")
    }.map(\.id)
  }
  func verifiedTranscriptSources(in detail: RecordResponse) -> [String]? {
    guard detail.record.id == id, let words = editableTranscript else { return nil }
    var exact = detail.record
    if exact.version != version {
      guard let snapshot = detail.versions?.first(where: { $0.version == version }) else { return nil }
      exact.version = snapshot.version
      exact.meta = snapshot.meta; exact.assets = snapshot.assets; exact.text = snapshot.text
      exact.kind = snapshot.kind ?? kind
    }
    let confirmed = Set(exact.transcriptSourceIDs)
    guard exact.editableTranscript?.utf8.elementsEqual(words.utf8) == true, !confirmed.isEmpty,
      exact.recordingIDs == recordingIDs, exact.transcriptSourceIDs == recordingIDs.filter({ confirmed.contains($0) }),
      transcriptSourceIDs.isEmpty || transcriptSourceIDs == exact.transcriptSourceIDs,
      !recordingIDs.isEmpty, Set(recordingIDs).count == recordingIDs.count else { return nil }
    return exact.transcriptSourceIDs
  }
  func canRebaseCorrection(from previous: ServiceRecord) -> Bool {
    let ids = previous.transcriptSourceIDs
    guard id == previous.id, editableTranscript != nil, previous.editableTranscript != nil,
      !ids.isEmpty, ids == transcriptSourceIDs, Set(ids).count == ids.count else { return false }
    let available = Set((assets ?? []).map(\.id))
    return ids.allSatisfy { !$0.isEmpty && available.contains($0) }
  }
  var bodyIsDerivedTranscript: Bool {
    meta?.bodyIsDerived(kind: kind, text: text) == true
  }
  var derivedCaptionSource: String? {
    guard kind == "audio", bodyIsDerivedTranscript, recordingIDs.count == 1,
      let asset = recordingIDs.first, transcriptSourceIDs == [asset],
      assets?.contains(where: { $0.id == asset && $0.mimeType?.hasPrefix("audio/") == true }) == true else { return nil }
    return asset
  }
  func captionSource(from earlier: ServiceRecord, existing: String? = nil) -> String? {
    guard earlier.id == id, earlier.kind == "audio", earlier.recordingIDs.count == 1,
      let source = derivedCaptionSource, let audio = assets?.first(where: { $0.id == source }),
      let original = earlier.assets?.first(where: { $0.id == earlier.recordingIDs.first }),
      !earlier.bodyIsDerivedTranscript || existing == original.id else { return nil }
    if original.id == source { return source }
    // Only the local preview changes identity when the server acknowledges
    // it. Never substitute a second uploaded recording with equal bytes.
    guard earlier.version == 0, original.sizeBytes != nil, original.sizeBytes == audio.sizeBytes,
      original.representsSameUpload(as: audio) else { return nil }
    return source
  }
  var reference: SourceReference { SourceReference(recordID: id, version: version, quote: text) }
  var noteEditSource: SourceReference? {
    guard version > 0, !bodyIsDerivedTranscript, !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return nil }
    return SourceReference(recordID: id, version: version, quote: text, purpose: "reference",
      kind: kind, coordinate: "original_text")
  }
  var attachmentReference: SourceReference {
    SourceReference(recordID: id, version: version, quote: text, purpose: "attachment", kind: kind,
      assets: assets, coordinate: bodyIsDerivedTranscript ? "derived_transcript" : "original_text",
      attachmentUpdatedAt: updatedAt)
  }
}
struct VoiceProcessing: Codable, Equatable, Identifiable, Sendable {
  var id: String
  var recordID: String
  var assetID: String
  var expectedVersion: Int
  var status: String
  var attempt: Int
  var updatedAt: String
  var error: VoiceServiceError? = nil
  var resultText: String? = nil
  var assetIDs: [String]? = nil
  var reviewOnly: Bool? = nil
  var sourceAssetIDs: [String] { assetIDs ?? [assetID] }
  var isActive: Bool { status == "queued" || status == "processing" }
  enum CodingKeys: String, CodingKey {
    case id, expectedVersion, status, attempt, updatedAt, error, resultText, reviewOnly
    case recordID = "recordId", assetID = "assetId", assetIDs = "assetIds"
  }
}
struct VoiceServiceError: Codable, Equatable, Sendable {
  var code: String?
  var message: String
  var retryable: Bool?
  enum CodingKeys: String, CodingKey { case code, message, retryable }
  init(code: String?, message: String, retryable: Bool?) { self.code = code; self.message = message; self.retryable = retryable }
  init(from decoder: Decoder) throws {
    if let message = try? decoder.singleValueContainer().decode(String.self) {
      self.init(code: nil, message: message, retryable: nil)
    } else {
      let values = try decoder.container(keyedBy: CodingKeys.self)
      self.init(code: try values.decodeIfPresent(String.self, forKey: .code),
        message: try values.decode(String.self, forKey: .message),
        retryable: try values.decodeIfPresent(Bool.self, forKey: .retryable))
    }
  }
}
struct VoiceJobResponse: Decodable, Sendable { var job: VoiceProcessing?; var record: ServiceRecord }
struct VoiceWaveformResponse: Decodable, Sendable { var waveform: VoiceWaveform }
struct VoiceAudioRange: Sendable { let data: Data; let totalBytes: Int64 }
struct VoiceWaveform: Codable, Equatable, Sendable {
  var schemaVersion: Int
  var status: String
  var durationSeconds: Double?
  var startSeconds: Double
  var endSeconds: Double?
  var peaks: [Double]
  var rms: [Double]
  var error: VoiceServiceError? = nil
  var isValid: Bool {
    schemaVersion == 1 && ["queued", "processing", "complete", "failed"].contains(status)
      && peaks.count <= 256 && rms.count <= 256 && peaks.count == rms.count
      && (peaks + rms).allSatisfy { $0.isFinite && (0...1).contains($0) }
      && startSeconds.isFinite && startSeconds >= 0
      && (durationSeconds == nil || (durationSeconds!.isFinite && durationSeconds! >= 0))
      && (endSeconds == nil || (endSeconds!.isFinite && endSeconds! >= startSeconds))
  }
}
struct ServiceShareStats: Decodable, Equatable, Sendable {
  let total: Int
  let firstCapturedAt: String?
  let asOf: String
}
struct RecordPage: Decodable, Sendable {
  var records: [ServiceRecord]
  var nextCursor: String?
  var total: Int
  struct CaptureScope: Decodable, Sendable {
    let from: String?
    let before: String?
  }
  var captureScope: CaptureScope? = nil
  var tagScope: String? = nil
  var sortScope: String? = nil
  var replySummaries: [RecordReplySummary]? = nil
}

enum NotePlaceRole: String, CaseIterable, Decodable, Identifiable, Sendable {
  case captured, mentioned
  var id: Self { self }
}

struct NotePlace: Decodable, Equatable, Identifiable, Sendable {
  enum Precision: String, Decodable, Sendable { case place, area }

  let id: String
  let label: String
  let detail: String
  let latitude: Double?
  let longitude: Double?
  let precision: Precision
  var aliases: [String]? = nil
  var category: String? = nil
  let selectionToken: String?
}

struct NotePlaceReference: Decodable, Hashable, Sendable {
  let id: String
  let title: String
  let capturedAt: String
  let kind: String
  let role: NotePlaceRole?
}

struct NotePlaceGroup: Decodable, Identifiable, Sendable {
  let place: NotePlace
  let notes: [NotePlaceReference]
  var id: String { place.id }

  init(from decoder: any Decoder) throws {
    place = try NotePlace(from: decoder)
    notes = try decoder.container(keyedBy: CodingKeys.self).decode([NotePlaceReference].self, forKey: .notes)
  }

  private enum CodingKeys: String, CodingKey { case notes }
}

struct NotePlacesPage: Decodable, Sendable {
  let places: [NotePlaceGroup]
  let unlocated: [NotePlaceReference]
}

struct NotePlaceSearchResponse: Decodable, Sendable {
  let places: [NotePlace]
  let discoveryAvailable: Bool
  let discoveryUnavailable: Bool?
}
struct RecordDeletionReceipt: Decodable, Equatable, Sendable {
  var deleted: Bool
  var recordID: String
  var version: Int
  var deletedAt: String
  var expiresAt: String
  var syncSeq: Int? = nil
  enum CodingKeys: String, CodingKey {
    case deleted, version, deletedAt, expiresAt, syncSeq
    case recordID = "recordId"
  }
}
struct TrashedRecord: Decodable, Identifiable, Sendable {
  let record: ServiceRecord
  let deletedAt: String
  let expiresAt: String
  var id: String { record.id }
  var receipt: RecordDeletionReceipt {
    RecordDeletionReceipt(deleted: true, recordID: id, version: record.version,
      deletedAt: deletedAt, expiresAt: expiresAt)
  }
  enum CodingKeys: String, CodingKey { case deletedAt, expiresAt }
  init(record: ServiceRecord, deletedAt: String, expiresAt: String) {
    self.record = record; self.deletedAt = deletedAt; self.expiresAt = expiresAt
  }
  init(from decoder: Decoder) throws {
    record = try ServiceRecord(from: decoder)
    let values = try decoder.container(keyedBy: CodingKeys.self)
    deletedAt = try values.decode(String.self, forKey: .deletedAt)
    expiresAt = try values.decode(String.self, forKey: .expiresAt)
  }
}
struct RecordTrashPage: Decodable, Sendable {
  var records: [TrashedRecord]
  var nextCursor: String?
  var total: Int
  var retentionDays: Int
}
struct RecordRestoreResponse: Decodable, Sendable { var restored: Bool; var record: ServiceRecord; var syncSeq: Int? = nil }
struct RecordTrashNotice: Identifiable, Sendable {
  let id = UUID()
  let owner: WorkspaceIdentity
  let receipt: RecordDeletionReceipt
  let shownAt: Date
}
struct RecordReplySummaryPage: Decodable, Sendable { var replySummaries: [RecordReplySummary] }
struct RecordResponse: Decodable, Sendable {
  var record: ServiceRecord
  var versions: [RecordVersion]?
}
struct NoteEditProposal: Decodable, Sendable {
  let recordId: String
  let baseVersion: Int
  var currentVersion: Int
  let currentText: String
  var text: String
  let appliedVersion: Int?

  var canSave: Bool {
    appliedVersion == nil && baseVersion == currentVersion && baseVersion < Int.max
      && !currentText.utf8.elementsEqual(text.utf8)
  }
}

struct RecordVersion: Decodable, Identifiable, Sendable {
  var version: Int
  var text: String
  var createdAt: String?
  var updatedAt: String? = nil
  var assets: [ServiceAsset]? = nil
  var meta: RecordMetadata? = nil
  var kind: String? = nil
  var recordID: String? = nil
  enum CodingKeys: String, CodingKey {
    case version, text, createdAt, updatedAt, assets, meta, kind
    case recordID = "id"
  }
  var id: Int { version }
  func text(for source: SourceReference) -> String {
    guard version == source.version else { return source.quote }
    let bodyIsTranscript = meta?.bodyIsDerived(kind: kind ?? source.kind, text: text) == true
    switch source.coordinate {
    case "derived_transcript": return bodyIsTranscript ? text : (meta?.transcript?.text ?? source.quote)
    case "original_text": return bodyIsTranscript ? source.quote : text
    default: return text
    }
  }
}

/// Freezes the exact pair of revisions on display. Only revision identifiers
/// cross the wire. The service supplies the words from its immutable snapshot.
struct WordRestoration: Identifiable, Sendable {
  enum Layer: String, Sendable { case text, transcript }
  let id = UUID()
  let basis: ServiceRecord
  let updatedAt: String
  let fromVersion: Int
  let layer: Layer
  let current: String
  let previous: String
  let audioID: String?

  init?(_ layer: Layer, current note: ServiceRecord, source: RecordVersion) {
    guard source.recordID == note.id, source.version > 0, source.version < note.version,
      note.version < Int.max, let stamp = note.updatedAt, RecordTimestamp.date(stamp) != nil,
      note.voiceProcessing?.isActive != true else { return nil }
    let derived = source.meta?.bodyIsDerived(kind: source.kind ?? note.kind, text: source.text) == true
    switch layer {
    case .text:
      guard !derived, !note.bodyIsDerivedTranscript,
        !source.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || note.assets?.isEmpty == false else { return nil }
      current = note.text
      previous = source.text
      audioID = nil
    case .transcript:
      guard let earlier = source.meta?.transcript, earlier.derived, earlier.originalAssetIDs == nil,
        let latest = note.meta?.transcript, latest.derived, latest.originalAssetIDs == nil,
        let asset = earlier.originalAssetID, UUID(uuidString: asset) != nil, latest.originalAssetID == asset,
        Self.singleAudio(source.assets) == asset, Self.singleAudio(note.assets) == asset,
        let before = derived ? source.text : earlier.text,
        let now = note.bodyIsDerivedTranscript ? note.text : latest.text else { return nil }
      current = now
      previous = before
      audioID = asset
    }
    guard !current.utf8.elementsEqual(previous.utf8) else { return nil }
    basis = note
    updatedAt = stamp
    fromVersion = source.version
    self.layer = layer
  }

  private static func singleAudio(_ assets: [ServiceAsset]?) -> String? {
    let media = (assets ?? []).filter { asset in
      let mime = asset.mimeType ?? ""
      return mime.hasPrefix("audio/") || mime.hasPrefix("video/")
    }
    guard media.count == 1, media[0].mimeType?.hasPrefix("audio/") == true else { return nil }
    return media[0].id
  }

  func matches(_ record: ServiceRecord) -> Bool {
    record.id == basis.id && record.version == basis.version && record.updatedAt == updatedAt
      && record.capturedAt == basis.capturedAt && record.voiceProcessing?.isActive != true
  }

  func confirms(_ record: ServiceRecord) -> Bool {
    guard record.id == basis.id, record.version == basis.version + 1, record.capturedAt == basis.capturedAt,
      record.kind == basis.kind, (record.assets ?? []).map(\.id) == (basis.assets ?? []).map(\.id),
      record.bodyIsDerivedTranscript == basis.bodyIsDerivedTranscript else { return false }
    let marker = RestoredWords(fromVersion: fromVersion, toVersion: record.version, originalAssetId: audioID)
    switch layer {
    case .text:
      return record.meta?.textRestoration == marker && record.text.utf8.elementsEqual(previous.utf8)
        && record.meta?.transcript == basis.meta?.transcript
    case .transcript:
      guard record.meta?.transcriptRestoration == marker, let audioID,
        record.transcriptSourceIDs == [audioID], record.meta?.transcript?.derived == true,
        record.meta?.transcript?.text?.utf8.elementsEqual(previous.utf8) == true else { return false }
      return record.text.utf8.elementsEqual(basis.bodyIsDerivedTranscript ? previous.utf8 : basis.text.utf8)
    }
  }
}

struct LibrarySource: Decodable, Hashable, Sendable {
  var recordID: String
  var version: Int
  var coordinate: String
  var sourceHash: String
  var quote: String

  enum CodingKeys: String, CodingKey {
    case recordID = "recordId"
    case version, coordinate, sourceHash, quote
  }
}

struct LibraryEntity: Decodable, Hashable, Identifiable, Sendable {
  var id: String
  var type: String
  var name: String
  var revision: Int
  var role: String?
  var qualifier: String?
}

struct LibraryEntry: Decodable, Identifiable, Sendable {
  struct Fields: Decodable, Sendable {
    var datePrecision: String?
    var occurredOn: String?
  }
  var id: String
  var type: String
  var revision: Int
  var summary: String
  var occurredAt: String?
  var evidenceKind: String
  var entities: [LibraryEntity]
  var source: LibrarySource
  var fields: Fields?
}

struct LibrarySearchPage: Decodable, Sendable {
  var entities: [LibraryEntity]
  var entries: [LibraryEntry]
  var nextCursor: String?
}

struct LibraryEntityPage: Decodable, Sendable {
  var entity: LibraryEntity
  var entries: [LibraryEntry]
  var nextCursor: String?
}

struct LibraryRecordOrganization: Decodable, Sendable {
  struct Review: Decodable, Sendable {
    var entryId: String
    var type: String
    var name: String
    var role: String
    var candidates: [LibraryEntity]
  }
  struct Result: Decodable, Sendable {
    var status: String
    var entries: [LibraryEntry]
    var excluded: Bool?
    var review: [Review]?
  }
  var recordId: String
  var version: Int
  var organization: Result
}

struct LibrarySettings: Decodable, Sendable {
  enum Preference: String, Sendable {
    case organization = "enabled"
    case agentReplies = "agent_read_enabled"
  }
  struct Organization: Decodable, Sendable {
    var supported: Bool
    var aiAllowed: Bool
    var provider: String
    var disclosureVersion: String
  }
  var enabled: Bool
  var agentReadEnabled: Bool?
  var organization: Organization?
}

struct LibrarySourceSnapshot: Sendable {
  var text: String
  var assets: [ServiceAsset]
}

struct LibraryChange: Decodable, Sendable {
  enum Operation: String, Decodable, Sendable {
    case correct, relink
    case excludeSource = "exclude_source"
  }
  var id: String
  var status: String
  var operation: Operation
  var targetId: String
  var expectedRevision: Int
  var entityId: String?
  var summary: String?
}
struct MessageReaction: Codable, Equatable, Sendable {
  var actor: String
  var emoji: String?
  var updatedAt: String
}
struct MessageReactionResponse: Decodable, Sendable { var message: ServiceMessage }
struct PersonProfile: Codable, Equatable, Sendable {
  var name = "", alias = "", relationship = "", company = "", phone = "", email = "", notes = ""
  var tags: [String] = []
}
struct PersonTarget: Codable, Equatable, Sendable {
  var id: String
  var revision: Int
  var title: String
}
struct PersonCard: Codable, Equatable, Identifiable, Sendable {
  var id: String
  var state: String
  var profile: PersonProfile?
  var previous: PersonProfile?
  var target: PersonTarget?
}
struct MemoryCardProfile: Codable, Equatable, Sendable {
  var value: String
  var section: String
  var scope: String?
  var until: String?
}
struct MemoryCardTarget: Codable, Equatable, Sendable {
  var id: String
  var revision: Int
}
struct MemoryCard: Codable, Equatable, Identifiable, Sendable {
  var id: String
  var state: String
  var profile: MemoryCardProfile?
  var previous: MemoryCardProfile?
  var target: MemoryCardTarget?
}
struct ReminderCardSource: Codable, Equatable, Sendable {
  var recordId: String
  var version: Int
  var coordinate: String?
  var quote: String?
}
struct ReminderCard: Codable, Equatable, Identifiable, Sendable {
  var id: String
  var state: String?
  var source: ReminderCardSource
  var preview: String?
  var at: String?
}
struct CollectionCardCategory: Codable, Equatable, Sendable {
  var id: String
  var name: String
  var layout: String?
}
struct CollectionCardSchemaField: Codable, Equatable, Identifiable, Sendable {
  var key: String
  var label: String
  var type: String
  var isRequired: Bool?
  var id: String { key }
  enum CodingKeys: String, CodingKey { case key, label, type, isRequired = "required" }
}
struct CollectionCardTarget: Codable, Equatable, Sendable {
  var id: String
  var revision: Int
  var title: String?
}
struct CollectionCardSource: Codable, Equatable, Sendable {
  var recordId: String
  var version: Int
  var quote: String?
  var coordinate: String?
}
struct CollectionCardProfile: Codable, Equatable, Sendable {
  var title: String
  var summary: String
  var fields: [String: MCPJSON]
  enum CodingKeys: String, CodingKey { case title, summary, fields }
  init(title: String, summary: String, fields: [String: MCPJSON] = [:]) {
    self.title = title; self.summary = summary; self.fields = fields
  }
  init(from decoder: Decoder) throws {
    let c = try decoder.container(keyedBy: CodingKeys.self)
    title = try c.decode(String.self, forKey: .title)
    summary = try c.decodeIfPresent(String.self, forKey: .summary) ?? ""
    fields = try c.decodeIfPresent([String: MCPJSON].self, forKey: .fields) ?? [:]
  }
}
struct CollectionCard: Codable, Equatable, Identifiable, Sendable {
  var id: String
  var state: String
  var category: CollectionCardCategory?
  var schema: [CollectionCardSchemaField]?
  var target: CollectionCardTarget?
  var profile: CollectionCardProfile?
  var previous: CollectionCardProfile?
  var occurredAt: String?
  var source: CollectionCardSource?
  var title: String?
}
struct PlaceCardNote: Codable, Equatable, Identifiable, Sendable {
  var id: String
  var title: String?
  var capturedAt: String?
  var version: Int?
  var quote: String?
  var coordinate: String?
}
struct PlaceCardPlace: Codable, Equatable, Identifiable, Sendable {
  var id: String
  var label: String
  var category: String?
  var detail: String?
  var count: Int?
  var notes: [PlaceCardNote]?
}
struct PlaceCard: Codable, Equatable, Identifiable, Sendable {
  var id: String
  var state: String?
  var query: String?
  var places: [PlaceCardPlace]?
}
struct PersonDirectory: Decodable, Sendable {
  struct Item: Decodable, Identifiable, Sendable {
    var profile: PersonProfile
    var target: PersonTarget
    var observation: String?
    var id: String { target.id }
  }
  var items: [Item]
  var nextOffset: Int?
}
struct ChatScheduleCard: Codable, Equatable, Identifiable, Sendable {
  var id: String
  var title: String
  var timezone: String
  var rrule: String
  var version: Int
  var state: String
  var scheduledAt: String?
}

struct ServiceMessage: Codable, Equatable, Identifiable, Sendable {
  var id: String
  var conversationID: String?
  var role: String
  var text: String
  var sources: [SourceReference]?
  var memorySources: [SourceReference]? = nil
  var citationSources: [SourceReference]? = nil
  var agentID: String? = nil
  var agentName: String? = nil
  var spaceVersion: Int? = nil
  var reactions: [MessageReaction]? = nil
  var reactionVersion: Int? = nil
  struct Reply: Codable, Equatable, Sendable {
    var messageId: String
    var role: String
    var author: String?
    var quote: String
  }
  var replyTo: Reply? = nil
  var contactCards: [PersonCard]? = nil
  var memoryCards: [MemoryCard]? = nil
  var collectionCards: [CollectionCard]? = nil
  var placeCards: [PlaceCard]? = nil
  var reminderCards: [ReminderCard]? = nil
  var scheduleCards: [ChatScheduleCard]? = nil
  var answerView: MCPJSON? = nil
  var noteEditProposal: Bool? = nil
  var createdAt: String
  var status: String?
  enum CodingKeys: String, CodingKey {
    case id
    case conversationID = "conversationId"
    case agentID = "agentId"
    case role, text, sources, answerView, contactCards, memoryCards, collectionCards, placeCards, reminderCards, scheduleCards, memorySources, citationSources, agentName, spaceVersion, reactions, reactionVersion, replyTo, noteEditProposal, createdAt, status
  }
}
// Shared conversation identities must remain available to lightweight client
// and WorkspaceStore builds that do not include Agent space administration.
struct AgentIdentity: Codable, Equatable, Identifiable, Sendable {
  var id: String
  var name: String
  var location: String? = nil
  var hostName: String? = nil
  var status: String? = nil
  var lastSeenAt: String? = nil
  var kind: String? = nil
  var isMac: Bool { location == "mac" }
  func availability(at now: Date, directoryRefreshedAt: Date?, directoryFailed: Bool) -> ConversationAgentAvailability {
    guard isMac else { return .online }
    guard !directoryFailed, let directoryRefreshedAt,
      (0..<45).contains(now.timeIntervalSince(directoryRefreshedAt)), let lastSeenAt else { return .offline }
    let fractional = ISO8601DateFormatter()
    fractional.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    guard let seen = fractional.date(from: lastSeenAt) ?? ISO8601DateFormatter().date(from: lastSeenAt),
      (-5..<45).contains(now.timeIntervalSince(seen)) else { return .offline }
    switch status {
    case "online": return .online
    case "busy": return .busy
    case "paused": return .paused
    case "offline": return .offline
    default: return .unavailable
    }
  }
}
enum ConversationAgentAvailability: String, Sendable {
  case online, offline, busy, paused, unavailable
  var label: String { rawValue.capitalized }
  var canSend: Bool { self == .online }
  var reason: String? {
    switch self {
    case .online: nil
    case .offline: "This Mac is offline. You can still read this conversation."
    case .busy: "This Mac is busy. Wait for its current reply."
    case .paused: "This Mac Agent is paused."
    case .unavailable: "This Mac Agent is unavailable."
    }
  }
}
struct AgentListResponse: Decodable, Sendable { var agents: [AgentIdentity] }
struct AgentIdentityResponse: Decodable, Sendable { var agent: AgentIdentity }
struct AgentConversation: Decodable, Identifiable, Sendable {
  var id: String
  var title: String? = nil
}
struct AgentConversationResponse: Decodable, Sendable { var conversation: AgentConversation }

// Looking up a card is read-only. Its first explicit turn creates the thread.
struct NoteDiscussionBinding: Codable, Sendable {
  let anchor: NoteDiscussionPage.Thread.Anchor
  var conversation: NoteDiscussionPage.Thread?
  let latestSpaceVersion: Int
  let messageCount: Int
  var reuseAcrossAgents = false
  enum CodingKeys: String, CodingKey { case anchor, conversation, latestSpaceVersion, messageCount }
}

struct NoteDiscussionPage: Decodable, Sendable {
  struct Thread: Codable, Sendable {
    struct Anchor: Codable, Sendable {
      let recordId: String
      let version: Int
      let coordinate: String?
      func matches(_ record: ServiceRecord) -> Bool {
        recordId == record.id && version == record.version &&
          coordinate == (record.bodyIsDerivedTranscript ? "derived_transcript" : "original_text")
      }
    }
    let id: String
    let kind: String
    let anchor: Anchor
    let contextRevision: Int
    let archivedAt: String?
  }
  let conversation: Thread
  let messages: [ServiceMessage]
  let runs: [ServiceRun]
  let nextCursor: String?

  func matches(_ work: RecordFeedbackWork) -> Bool {
    conversation.kind == "card" && conversation.id == work.conversationID &&
      conversation.anchor.recordId == work.recordID && conversation.anchor.version == work.version &&
      messages.allSatisfy { $0.conversationID == conversation.id } &&
      runs.allSatisfy { $0.conversationID == conversation.id }
  }
}

struct MessagePage: Decodable, Sendable {
  var messages: [ServiceMessage]
  var nextCursor: String?
  var conversationID: String? = nil
  enum CodingKeys: String, CodingKey {
    case messages, nextCursor, runs
    case conversationID = "conversationId"
  }
  var runs: [ServiceRun]? = nil
}
indirect enum MCPJSON:Codable,Equatable,Sendable {
 case object([String:MCPJSON]),array([MCPJSON]),string(String),number(Double),bool(Bool),null
 init(from decoder:Decoder)throws {
  let c=try decoder.singleValueContainer()
  if c.decodeNil(){self = .null}
  else if let x=try? c.decode(Bool.self){self = .bool(x)}
  else if let x=try? c.decode(Double.self){self = .number(x)}
  else if let x=try? c.decode(String.self){self = .string(x)}
  else if let x=try? c.decode([String:MCPJSON].self){self = .object(x)}
  else{self = .array(try c.decode([MCPJSON].self))}
 }
 func encode(to encoder:Encoder)throws {
  var c=encoder.singleValueContainer()
  switch self{case .object(let x):try c.encode(x);case .array(let x):try c.encode(x);case .string(let x):try c.encode(x);case .number(let x):try c.encode(x);case .bool(let x):try c.encode(x);case .null:try c.encodeNil()}
 }
 var pretty:String {let e=JSONEncoder();e.outputFormatting = [.prettyPrinted,.sortedKeys,.withoutEscapingSlashes];return (try? String(decoding:e.encode(self),as:UTF8.self)) ?? "null"}
}
struct NoteResearchCoverage: Decodable, Sendable {
  let matchedRecords: Int
  let inspectedRecords: Int
  var suppliedRecords: Int?
}

struct ChatContextMetrics: Decodable, Sendable {
  var contextInputLimit: Int?
  var lastInputTokens: Int?
  var historyCompacted: Bool?
  var historyOmitted: Int?
  var contextCompacting: Bool?
  var contextRecoveryFailed: Bool?
  var contextReductions: Int?
  var summarizedMessages: Int?
  var retainedTurns: Int?
  var pagedReadResults: Int?

  func label(status: String, language: InterfaceLanguage = .english) -> String? {
    if contextRecoveryFailed == true && status == "failed" { return language.text(.iosContextCompressionInterrupted) }
    if contextCompacting == true && status == "running" { return language.text(.iosContextCondensing) }
    var parts: [String] = []
    if let used = lastInputTokens, used > 0, let limit = contextInputLimit, limit > 0 {
      let percent = min(100, Int((100 * Double(used) / Double(limit)).rounded()))
      parts.append(language.text(.chatLastInput).replacingOccurrences(of: "{percent}", with: percent == 0 ? "<1" : String(percent)))
      if Double(used) >= Double(limit) * 0.9 { parts.append(language.text(.iosContextNearLimit)) }
    }
    if historyCompacted == true || (contextReductions ?? 0) > 0 || (summarizedMessages ?? 0) > 0 {
      parts.append(language.text(.iosContextHistoryCondensed))
    }
    if let omitted = historyOmitted, omitted > 0 { parts.append(language.text(.iosContextOmitted).replacingOccurrences(of: "{count}", with: String(omitted))) }
    if (pagedReadResults ?? 0) > 0 { parts.append(language.text(.iosContextPagedOut)) }
    if parts.isEmpty, let retainedTurns, retainedTurns > 0 { return language.text(.iosContextUnavailable) }
    return parts.isEmpty ? nil : parts.joined(separator: " · ")
  }
}

struct ServiceRun: Decodable, Sendable {
  var metrics: ChatContextMetrics? = nil
  var id: String?
  var status: String
  var kind: String? = nil
  var contextMode: String? = nil
  var messageID: String?
  var partialText: String?
  var memorySources: [SourceReference]? = nil
  var agentID: String? = nil
  var agentName: String? = nil
  var spaceVersion: Int? = nil
  var error: RunError?
  var toolRequests: [ChatToolRequest]? = nil
  var conversationID: String? = nil
  var triggerMessageID: String? = nil
  var retryOf: String? = nil
  var canRetry: Bool? = nil
  var analysisCoverage: NoteResearchCoverage? = nil
  var taskTrigger: String? = nil
  var proactiveRecordID: String? = nil
  var delivery: String? = nil
  var updatedAt: String? = nil
  enum CodingKeys: String, CodingKey {
    case metrics, taskTrigger, delivery, updatedAt
    case proactiveRecordID = "proactiveRecordId"
    case id, status, kind, contextMode, partialText, memorySources, agentName, spaceVersion, toolRequests, retryOf, canRetry, analysisCoverage
    case conversationID = "conversationId"
    case triggerMessageID = "triggerMessageId"
    case messageID = "messageId"
    case agentID = "agentId"
    case error
  }
}
struct RunError: Decodable, Sendable {
  var code: String?
  var message: String?
  var retryable: Bool? = nil
}
struct RunResponse: Decodable, Sendable { var run: ServiceRun }
struct SendResponse: Decodable, Sendable {
  var message: ServiceMessage
  var run: ServiceRun?
}
struct VoiceResponse: Decodable, Sendable {
  struct Transcript: Decodable, Sendable {
    var text: String
    var provider: String
    var derived: Bool
  }
  var asset: ServiceAsset
  var transcript: Transcript
}
struct AssetResponse: Decodable, Sendable { var asset: ServiceAsset }
struct EmptyResponse: Decodable, Sendable { var ok: Bool? }
struct SyncPage: Decodable, Sendable {
  var changes: [SyncChange]
  var cursor: String
  var hasMore: Bool
}
struct SyncChange: Decodable, Sendable {
  var seq: Int
  var entity: String
  var id: String
  var operation: String
  // A historical delete can be followed by a restore outside this page.
  // This marker alone cannot restore a note or grant access to a record.
  var restoredAt: String?
  private struct Deletion: Decodable { let id: String?; let restoredAt: String? }
  var record: ServiceRecord?
  var message: ServiceMessage?
  var run: ServiceRun?
  enum CodingKeys: String, CodingKey { case seq, entity, id, operation, data }
  init(from decoder: Decoder) throws {
    let values = try decoder.container(keyedBy: CodingKeys.self)
    seq = try values.decode(Int.self, forKey: .seq)
    entity = try values.decode(String.self, forKey: .entity)
    id = try values.decode(String.self, forKey: .id)
    operation = try values.decode(String.self, forKey: .operation)
    if entity == "record", operation == "delete",
      let deletion = try? values.decode(Deletion.self, forKey: .data), deletion.id == id {
      restoredAt = deletion.restoredAt
    }
    if entity == "record", operation != "delete" {
      record = try values.decode(ServiceRecord.self, forKey: .data)
    }
    if entity == "message", operation != "delete" {
      message = try values.decode(ServiceMessage.self, forKey: .data)
    }
    if entity == "run", operation != "delete" {
      run = try values.decode(ServiceRun.self, forKey: .data)
    }
  }
}
private struct FailureResponse: Decodable {
  struct Detail: Decodable {
    var code: String
    var message: String
  }
  var error: Detail
}

// Preserve status for delivery decisions; product copy remains the service's
// bounded message. Authentication is handled before this error is constructed.
struct ServiceRequestError: LocalizedError {
  // Definitive rejections of a selected source on POST /messages. A generic
  // route failure and an interrupted response are not source decisions.
  var rejectedQuote: Bool {
    switch (status, code) {
    case (400, "invalid_source_quote"), (404, "source_unavailable"), (404, "source_version_missing"),
      (409, "source_version_missing"), (409, "source_version_conflict"), (409, "source_excluded"): return true
    case (404, "not_found"): return message == "Record not found."
    default: return false
    }
  }
  // Applies only to a direct GET of an individual, unversioned record.
  // A proxy error page, a missing historical version and a rejected write
  // are not evidence that access to the original has been withdrawn.
  var recordReadUnavailable: Bool {
    guard let code, !code.isEmpty else { return false }
    switch status {
    case 403: return !voiceDenied
    case 404: return ["not_found", "record_not_found"].contains(code)
    case 410: return ["gone", "not_found", "record_gone", "record_not_found"].contains(code)
    default: return false
    }
  }
  var voiceDenied: Bool { status == 403 && code == "voice_consent_required" }
  var rejectedOriginal: Bool {
    (status == 409 && code == "asset_mismatch") ||
      (status == 404 && (code == "asset_not_found" || (code == "not_found" && message == "Asset not found.")))
  }
  let status: Int
  let message: String
  let code: String?
  let retryAfter: Date?
  init(status: Int, message: String, code: String? = nil, retryAfter: Date? = nil) {
    self.status = status; self.message = message; self.code = code
    self.retryAfter = retryAfter
  }
  /// Retry-After can be a delay or an HTTP date. Prefer the server's clock
  /// for the latter, especially after a device has been offline for days.
  static func retryDate(_ header: String?, serverDate: String? = nil, now: Date = .now) -> Date? {
    guard let raw = header?.trimmingCharacters(in: .whitespacesAndNewlines),
      !raw.isEmpty, raw.utf8.count <= 64 else { return nil }
    let delay: TimeInterval
    if raw.utf8.allSatisfy({ (48...57).contains($0) }), let seconds = UInt(raw) {
      delay = TimeInterval(seconds)
    } else {
      let format = DateFormatter()
      format.locale = Locale(identifier: "en_US_POSIX")
      format.timeZone = TimeZone(secondsFromGMT: 0)
      format.dateFormat = "EEE',' dd MMM yyyy HH':'mm':'ss 'GMT'"
      guard let deadline = format.date(from: raw) else { return nil }
      delay = deadline.timeIntervalSince(serverDate.flatMap { format.date(from: $0) } ?? now)
    }
    // Do not let an overflowing or corrupt response strand local originals.
    guard delay > 0, delay <= 7 * 24 * 3600 else { return nil }
    return now.addingTimeInterval(delay)
  }
  var errorDescription: String? { message }
}

struct ServiceClient: Sendable {
  static let recordPageSize = 30
  // Authentication belongs to each URLRequest. This pool retains connections,
  // never credentials, cookies, cached responses or account-owned client state.
  private static let standardTransport = newTransport(NoRedirects())
  fileprivate static func newTransport(_ delegate: NoRedirects) -> URLSession {
    let config = URLSessionConfiguration.ephemeral
    config.httpShouldSetCookies = false
    // The first request can overlap both Local Network and wireless-data prompts.
    if delegate.pin != nil {
      config.waitsForConnectivity = true
      config.timeoutIntervalForResource = 90
    }
    config.httpCookieStorage = nil
    config.urlCredentialStorage = nil
    config.urlCache = nil
    config.requestCachePolicy = .reloadIgnoringLocalCacheData
    return URLSession(configuration: config, delegate: delegate, delegateQueue: nil)
  }
  private let transport: URLSession
  private let certificatePin: String?
  let baseURL: URL
  var token: String? = nil
  private let expectedUserID: UUID?
  private let onAuthenticationFailure: (@Sendable () async -> Void)?
  private var decoder: JSONDecoder {
    let value = JSONDecoder()
    value.keyDecodingStrategy = .convertFromSnakeCase
    return value
  }
  init(baseURL: URL, token: String? = nil, expectedUserID: UUID? = nil,
    pairingPin: String? = nil, onAuthenticationFailure: (@Sendable () async -> Void)? = nil) throws {
    _ = try WorkspaceIdentity(baseURL: baseURL, userID: UUID())
    self.certificatePin = pairingPin ?? PhoneInvitation.savedPin(baseURL)
    self.transport = certificatePin.map { PinnedTransport.shared.session(baseURL, $0) } ?? Self.standardTransport
    self.baseURL = baseURL
    self.token = token
    self.expectedUserID = expectedUserID
    self.onAuthenticationFailure = onAuthenticationFailure
  }
  private func checkAuthentication(status: Int, data: Data = Data()) async throws {
    let code = status == 409 ? (try? decoder.decode(FailureResponse.self, from: data).error.code) : nil
    if status == 401 || code == "user_context_required" || code == "user_context_mismatch" {
      await onAuthenticationFailure?()
      throw WorkspaceError.notAuthenticated
    }
  }
  func request<T: Decodable & Sendable>(
    _ path: String, method: String = "GET", query: [URLQueryItem] = [], body: Data? = nil,
    contentType: String = "application/json", idempotency: String? = nil, filename: String? = nil,
    sha256: String? = nil, timeout: TimeInterval = 60, chatTools: Bool = true,
    requireUnrestored: Bool = false, voiceJobIDs: [String] = [], saveOnly: Bool = false
  ) async throws -> T {
    let url = baseURL.appendingPathComponent("api/v1").appendingPathComponent(path)
    guard var parts = URLComponents(url: url, resolvingAgainstBaseURL: false) else {
      throw WorkspaceError.invalidServer
    }
    if !query.isEmpty {
      parts.queryItems = query
      parts.percentEncodedQuery = parts.percentEncodedQuery?.replacingOccurrences(
        of: "+", with: "%2B")
    }
    guard let target = parts.url else { throw WorkspaceError.invalidServer }
    var req = URLRequest(url: target)
    req.httpMethod = method
    req.httpBody = body
    req.timeoutInterval = timeout
    req.setValue("application/json", forHTTPHeaderField: "Accept")
    #if os(iOS)
    let deviceClient = await MainActor.run { UIDevice.current.userInterfaceIdiom == .pad ? "ipados" : "ios" }
    req.setValue(deviceClient, forHTTPHeaderField: "X-Tormie-Client")
    #endif
    if chatTools { req.setValue("1", forHTTPHeaderField: "X-Tormie-Chat-Tools") }
    if requireUnrestored { req.setValue("1", forHTTPHeaderField: "X-Tormie-Require-Unrestored") }
    if saveOnly { req.setValue("1", forHTTPHeaderField: "X-Tormie-Save-Only") }
    if !voiceJobIDs.isEmpty {
      guard voiceJobIDs.allSatisfy({ id in !id.isEmpty && id.utf8.count <= 128 &&
        id.allSatisfy { $0.isASCII && ($0.isLetter || $0.isNumber || $0 == "-" || $0 == "_") }
      }) else { throw WorkspaceError.invalidResponse }
      req.setValue(voiceJobIDs.joined(separator: ","), forHTTPHeaderField: "X-Tormie-Voice-Jobs")
    }
    if chatTools && path == "messages" && method == "POST" {
      req.setValue("1", forHTTPHeaderField: "X-Tormie-Answer-View")
      req.setValue("1", forHTTPHeaderField: "X-Tormie-Contact-Cards")
      req.setValue("1", forHTTPHeaderField: "X-Tormie-Schedule-Cards")
      req.setValue("1", forHTTPHeaderField: "X-Tormie-Reminder-Cards")
    }
    if body != nil { req.setValue(contentType, forHTTPHeaderField: "Content-Type") }
    if let token { req.setValue("Bearer " + token, forHTTPHeaderField: "Authorization") }
    if let expectedUserID { req.setValue(expectedUserID.uuidString.lowercased(), forHTTPHeaderField: "X-Tormie-User-ID") }
    if let idempotency { req.setValue(idempotency, forHTTPHeaderField: "Idempotency-Key") }
    if let filename {
      req.setValue(
        filename.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed),
        forHTTPHeaderField: "X-Filename")
    }
    if let sha256 { req.setValue(sha256, forHTTPHeaderField: "X-Content-SHA256") }
    let (data, response) = try await transport.data(for: req)
    guard let http = response as? HTTPURLResponse else { throw WorkspaceError.invalidResponse }
    try await checkAuthentication(status: http.statusCode, data: data)
    // A hotel sign-in page can be a successful HTTP response. It is never
    // an API receipt. Keep the session and never follow the portal redirect.
    if (200..<300).contains(http.statusCode) && ["text/html", "application/xhtml+xml"].contains(http.mimeType ?? "") ||
      (300..<400).contains(http.statusCode) || [407, 511].contains(http.statusCode) {
      throw URLError(.cannotConnectToHost)
    }
    guard (200...299).contains(http.statusCode) else {
      let failure = try? decoder.decode(FailureResponse.self, from: data)
      let message = failure?.error.message ?? "The service could not complete this request. Try again."
      let retry = [429, 503].contains(http.statusCode) ? ServiceRequestError.retryDate(
        http.value(forHTTPHeaderField: "Retry-After"), serverDate: http.value(forHTTPHeaderField: "Date")) : nil
      throw ServiceRequestError(status: http.statusCode, message: String(message.prefix(400)),
        code: failure?.error.code, retryAfter: retry ?? (http.statusCode == 429 ? Date().addingTimeInterval(30) : nil))
    }
    do { return try decoder.decode(T.self, from: data) } catch {
      throw WorkspaceError.invalidResponse
    }
  }
  func json(_ value: [String: Any]) throws -> Data {
    try JSONSerialization.data(withJSONObject: value)
  }
  func config() async throws -> ServiceConfig { try await request("config", timeout: 12) }
  func signIn(email: String, password: String, register: Bool = false) async throws -> AuthResponse
  {
    try await request(
      "auth/email/" + (register ? "register" : "login"), method: "POST",
      body: json([
        "email": email.trimmingCharacters(in: .whitespacesAndNewlines), "password": password,
        "client": "native",
      ]))
  }
  func exchange(code: String) async throws -> AuthResponse {
    try await request(
      "auth/exchange", method: "POST", body: json(["code": code, "client": "native"]))
  }
  func nativeLinkURL(provider: String) async throws -> URL {
    guard ["apple", "google"].contains(provider), token != nil, expectedUserID != nil else {
      throw WorkspaceError.providerUnavailable
    }
    struct NativeLinkResponse: Decodable, Sendable { var url: String }
    let response: NativeLinkResponse = try await request(
      "auth/link/native", method: "POST", body: json(["provider": provider, "redirect_uri": "tormie://auth-callback"]))
    return try NativeIdentityLink.url(response.url, baseURL: baseURL)
  }
  func completeNativeLink(code: String) async throws -> AuthResponse {
    try await request("auth/link/native/complete", method: "POST", body: json(["code": code]))
  }
  func session() async throws -> AuthResponse { try await request("auth/session", timeout: 12) }
  func setPassword(_ password: String) async throws {
    let _: EmptyResponse = try await request(
      "auth/email/password", method: "POST", body: json(["password": password]))
  }
  func logout() async throws {
    let _: EmptyResponse = try await request("auth/logout", method: "POST", body: json([:]))
  }
  func records(cursor: String? = nil, query: String = "", tag: String? = nil, day: DateInterval? = nil,
    oldestFirst: Bool = false, includeReplies: Bool = true,
    timeout: TimeInterval = 60) async throws -> RecordPage {
    var items = [URLQueryItem(name: "limit", value: String(Self.recordPageSize))]
    if oldestFirst { items.append(URLQueryItem(name: "sort", value: "oldest")) }
    if includeReplies { items.append(URLQueryItem(name: "include_replies", value: "true")) }
    if let cursor { items.append(URLQueryItem(name: "cursor", value: cursor)) }
    if !query.isEmpty {
      items.append(URLQueryItem(name: "q", value: query))
      items.append(URLQueryItem(name: "match", value: "keywords"))
      let timeZone = TimeZone.current.identifier
      if !timeZone.isEmpty { items.append(URLQueryItem(name: "timezone", value: timeZone)) }
    }
    if let tag, !tag.isEmpty { items.append(URLQueryItem(name: "tag", value: tag)) }
    if let day {
      items.append(URLQueryItem(name: "captured_from", value: day.start.ISO8601Format()))
      items.append(URLQueryItem(name: "captured_before", value: day.end.ISO8601Format()))
    }
    let page: RecordPage = try await request("records", query: items, timeout: timeout)
    if oldestFirst && page.sortScope != "oldest" { throw WorkspaceError.invalidResponse }
    if let day {
      guard let scope = page.captureScope, let from = scope.from, let before = scope.before,
        RecordTimestamp.date(from) == day.start, RecordTimestamp.date(before) == day.end
      else { throw WorkspaceError.invalidResponse }
    }
    return page
  }
  func monthCounts(boundaries: [Date], owner: WorkspaceIdentity) async throws -> [Int] {
    guard expectedUserID == owner.userID,
      try WorkspaceIdentity(baseURL: baseURL, userID: owner.userID) == owner else { throw WorkspaceError.notAuthenticated }
    struct Response: Decodable { let counts: [Int] }
    let days = boundaries.map { String(Int64($0.timeIntervalSince1970)) }.joined(separator: ",")
    let response: Response = try await request("records/month-counts",
      query: [URLQueryItem(name: "days", value: days)], timeout: 10)
    guard response.counts.count == boundaries.count - 1,
      response.counts.allSatisfy({ (0...Int.max / 31).contains($0) }) else { throw WorkspaceError.invalidResponse }
    return response.counts
  }
  func canManageReadingLinks(for owner: WorkspaceIdentity) -> Bool {
    expectedUserID == owner.userID && token != nil &&
      (try? WorkspaceIdentity(baseURL: baseURL, userID: owner.userID)) == owner
  }
  func shareStats(owner: WorkspaceIdentity) async throws -> ServiceShareStats {
    guard expectedUserID == owner.userID,
      try WorkspaceIdentity(baseURL: baseURL, userID: owner.userID) == owner else { throw WorkspaceError.notAuthenticated }
    return try await request("records/share-stats", timeout: 10)
  }
  func recordTrash(cursor: String? = nil) async throws -> RecordTrashPage {
    var query = [URLQueryItem(name: "limit", value: "60")]
    if let cursor { query.append(URLQueryItem(name: "cursor", value: cursor)) }
    return try await request("records/trash", query: query)
  }
  func deleteRecord(_ record: ServiceRecord, requestID: UUID) async throws -> RecordDeletionReceipt {
    var input: [String: Any] = ["expected_version": record.version]
    if let updatedAt = record.updatedAt { input["expected_updated_at"] = updatedAt }
    if let job = record.voiceJobToRetire { input["cancel_voice_job_id"] = job }
    return try await request("records/" + record.id, method: "DELETE",
      body: json(input), idempotency: requestID.uuidString.lowercased())
  }
  func restoreRecord(_ receipt: RecordDeletionReceipt, requestID: UUID) async throws -> RecordRestoreResponse {
    try await request("records/" + receipt.recordID + "/restore", method: "POST",
      body: json(["expected_deleted_at": receipt.deletedAt]), idempotency: requestID.uuidString.lowercased())
  }
  func restoreWords(_ plan: WordRestoration) async throws -> RecordResponse {
    let name = plan.layer.rawValue
    var fields: [String: Any] = [
      "restore_" + name + "_from_version": plan.fromVersion,
      "expected_version": plan.basis.version, "expected_updated_at": plan.updatedAt
    ]
    if let asset = plan.audioID { fields["original_asset_id"] = asset }
    return try await request("records/" + plan.basis.id + "/" + name + "-restoration", method: "POST",
      body: json(fields), idempotency: plan.id.uuidString.lowercased())
  }
  func record(_ id: String, version: Int? = nil) async throws -> RecordResponse {
    try await request("records/" + id + (version.map { "/versions/\($0)" } ?? ""))
  }
  func notePlaces(recordID: String? = nil) async throws -> NotePlacesPage {
    let query = recordID.map { [URLQueryItem(name: "record_id", value: $0)] } ?? []
    return try await request("places", query: query, timeout: 15)
  }
  func searchNotePlaces(query: String = "", recordID: String? = nil,
    discover: Bool = false) async throws -> NotePlaceSearchResponse {
    var items = [URLQueryItem]()
    if !query.isEmpty { items.append(URLQueryItem(name: "q", value: query)) }
    if !discover, let recordID { items.append(URLQueryItem(name: "record_id", value: recordID)) }
    if discover, !query.isEmpty { items.append(URLQueryItem(name: "discover", value: "1")) }
    return try await request("places/search", query: items, timeout: 15)
  }
  func searchSavedNotePlaces(query: String) async throws -> NotePlaceSearchResponse {
    try await request("places/search", query: [URLQueryItem(name: "q", value: query),
      URLQueryItem(name: "saved", value: "1")], timeout: 15)
  }
  func setNotePlace(recordID: String, role: NotePlaceRole, selectionToken: String?) async throws -> NotePlacesPage {
    let token: Any = selectionToken.map { $0 as Any } ?? NSNull()
    return try await request("records/" + recordID + "/places", method: "PUT",
      body: json(["role": role.rawValue, "selection_token": token]), timeout: 15)
  }
  func noteEditProposal(messageID: String) async throws -> NoteEditProposal {
    guard UUID(uuidString: messageID) != nil else { throw WorkspaceError.invalidResponse }
    struct Response: Decodable, Sendable { let proposal: NoteEditProposal }
    let response: Response = try await request("messages/" + messageID.lowercased() + "/note-edit")
    let proposal = response.proposal
    guard UUID(uuidString: proposal.recordId) != nil,
      proposal.baseVersion > 0, proposal.baseVersion < Int.max, proposal.currentVersion >= proposal.baseVersion,
      proposal.appliedVersion.map({ $0 == proposal.baseVersion + 1 && $0 <= proposal.currentVersion }) ?? true,
      !proposal.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { throw WorkspaceError.invalidResponse }
    return proposal
  }
  func applyNoteEdit(_ proposal: NoteEditProposal, messageID: String, conversationID: String) async throws -> ServiceRecord {
    guard proposal.canSave, proposal.baseVersion > 0, UUID(uuidString: messageID) != nil,
      UUID(uuidString: proposal.recordId) != nil else { throw WorkspaceError.invalidResponse }
    let messageID = messageID.lowercased()
    let receipt: RecordResponse = try await request("records/" + proposal.recordId.lowercased() + "/note-edit",
      method: "POST", body: json(["message_id": messageID, "expected_version": proposal.baseVersion]),
      idempotency: "note-edit:" + messageID)
    let record = receipt.record
    guard record.id.lowercased() == proposal.recordId.lowercased(), record.version == proposal.baseVersion + 1,
      !record.bodyIsDerivedTranscript, record.text.utf8.elementsEqual(proposal.text.utf8),
      let lineage = record.meta?.noteEdit, lineage.messageId.lowercased() == messageID,
      lineage.conversationId.lowercased() == conversationID.lowercased(),
      lineage.fromVersion == proposal.baseVersion, lineage.toVersion == record.version else { throw WorkspaceError.invalidResponse }
    return record
  }
  func recordFeedbackWork(_ ids: [String]) async throws -> [RecordFeedbackWork] {
    struct Response: Decodable, Sendable { var work: [RecordFeedbackWork] }
    let response: Response = try await request("record-work", query: [URLQueryItem(name: "record_ids", value: ids.joined(separator: ","))])
    return response.work
  }
  func feedbackIncludesAttachedTranscript(recordID: String, version: Int, runID: String) async throws -> Bool {
    struct Activity: Decodable, Sendable {
      struct Source: Decodable, Sendable {
        var recordId: String
        var version: Int
        var coordinate: String?
      }
      var run: ServiceRun
      var sources: [Source]
    }
    struct Response: Decodable, Sendable { var activity: [Activity] }
    let response: Response = try await request("record-activity", query: [URLQueryItem(name: "ids", value: recordID)])
    guard let activity = response.activity.first(where: { $0.run.id == runID }),
      !activity.sources.isEmpty, activity.sources.allSatisfy({ $0.recordId == recordID && $0.version == version })
    else { throw WorkspaceError.invalidResponse }
    let coordinates = Set(activity.sources.map { $0.coordinate ?? "original_text" })
    return coordinates.contains("original_text") && coordinates.contains("derived_transcript")
  }
  func inspectedMessage(_ id: String) async throws -> ServiceMessage {
    struct Response: Decodable, Sendable { var message: ServiceMessage }
    let response: Response = try await request("messages/" + id + "/inspection")
    return response.message
  }
  func recordReplies(_ id: String, cursor: String? = nil, limit: Int = 60) async throws -> MessagePage {
    var query = [URLQueryItem(name: "limit", value: String(limit))]
    if let cursor { query.append(URLQueryItem(name: "cursor", value: cursor)) }
    return try await request("records/" + id + "/replies", query: query)
  }
  func recordReplySummaries(_ ids: [String]) async throws -> [RecordReplySummary] {
    let page: RecordReplySummaryPage = try await request("record-replies", query: [URLQueryItem(name: "record_ids", value: ids.joined(separator: ","))])
    return page.replySummaries
  }
  func captureBody(_ capture: QueuedCapture) throws -> Data { try Self.encodedCapture(capture) }
  static func encodedCapture(_ capture: QueuedCapture) throws -> Data {
    var metadata: [String: Any] = [
      "source": "ios", "timezone": capture.timezone ?? TimeZone.current.identifier,
      "text_layer": capture.transcriptProvider == nil || capture.separateVoiceTranscript == true
        ? "original_text" : "derived_transcript",
    ]
    if capture.savesWithoutProcessing { metadata["capture_mode"] = "save_only" }
    if capture.recordedWhileWriting == true { metadata["transcript_placement"] = "attachment" }
    if let context = capture.captureContext {
      let encoder = JSONEncoder(); encoder.keyEncodingStrategy = .convertToSnakeCase
      metadata["capture_context"] = try JSONSerialization.jsonObject(with: encoder.encode(context))
    }
    if let provider = capture.transcriptProvider {
      var provenance: [String: Any] = [
        "provider": provider, "derived": true, "original_asset_id": capture.asset?.id ?? "",
        "edited": provider.hasSuffix("-edited"),
      ]
      if capture.separateVoiceTranscript == true {
        guard let speech = capture.localMedia?.transcript, speech.provider == provider else {
          throw WorkspaceError.invalidResponse
        }
        provenance["text"] = speech.text
      }
      metadata["transcript"] = provenance
    }
    if capture.localMedia?.transcriptionFailed == true { metadata["transcription_failed"] = true }
    if let duration = capture.localMedia?.durationSeconds, duration.isFinite, duration > 0 {
      metadata["audio_duration_seconds"] = duration
    }
    if let view = capture.viewingAsset, let original = capture.asset {
      metadata["viewing_copy"] = ["asset_id": view.id, "source_asset_id": original.id, "derived": true]
    }
    var value: [String: Any] = [
      "id": capture.id.uuidString.lowercased(), "text": capture.text,
      "kind": capture.kind ?? "text", "captured_at": capture.createdAt,
      "meta": metadata,
    ]
    // Only a Notes recording carries the capture choice. Chat attachments
    // and older recovered audio without that choice never start a review.
    let voiceNote = capture.kind == "audio" && capture.askFeedback != nil &&
      capture.reviewVoiceNote == true &&
      (capture.transcriptProvider != nil || capture.localMedia?.transcribeOnSend == true)
    if !capture.savesWithoutProcessing, capture.revisionMedia.isEmpty,
      capture.kind == "text" || capture.kind == nil || voiceNote {
      value["task_capture"] = capture.requestsCaptureFeedback ? "digest" : "new"
    }
    let extraOriginals = capture.additionalMedia ?? []
    let extraAssets = extraOriginals.compactMap(\.asset)
    guard extraAssets.count == extraOriginals.count, extraAssets.isEmpty || capture.asset != nil else {
      throw WorkspaceError.invalidResponse
    }
    if let asset = capture.asset {
      let encoder = JSONEncoder()
      encoder.keyEncodingStrategy = .convertToSnakeCase
      value["assets"] = try JSONSerialization.jsonObject(with: encoder.encode([asset] + extraAssets))
    }
    return try JSONSerialization.data(withJSONObject: value)
  }
  func create(_ capture: QueuedCapture, frozenBody: Data? = nil) async throws -> RecordResponse {
    let body = try frozenBody ?? captureBody(capture)
    guard capture.route != .resolve else { throw WorkspaceError.invalidResponse }
    let path = capture.route == .library ? "library/captures" : "records"
    // Older pending requests are byte-for-byte replays. Carry any known
    // restriction separately so a lost acknowledgement never forks the note.
    return try await request(path, method: "POST", body: body, idempotency: capture.id.uuidString,
      saveOnly: capture.savesWithoutProcessing)
  }

  func librarySearch(query: String = "", entityType: String? = nil, cursor: String? = nil) async throws -> LibrarySearchPage {
    var payload: [String: Any] = ["limit": 20]
    if !query.isEmpty { payload["query"] = String(decoding: query.utf16.prefix(500), as: UTF16.self) }
    if let entityType { payload["entity_type"] = entityType }
    if let cursor { payload["cursor"] = cursor }
    return try await request("library/search", method: "POST", body: json(payload), timeout: 20)
  }

  func libraryEntity(_ id: String, cursor: String? = nil) async throws -> LibraryEntityPage {
    var query = [URLQueryItem(name: "limit", value: "20")]
    if let cursor { query.append(URLQueryItem(name: "cursor", value: cursor)) }
    let page: LibraryEntityPage = try await request("library/entities/" + id, query: query, timeout: 20)
    guard page.entity.id == id else { throw WorkspaceError.invalidResponse }
    return page
  }

  func libraryOrganization(recordID: String) async throws -> LibraryRecordOrganization {
    let result: LibraryRecordOrganization = try await request("library/records/" + recordID + "/organization", timeout: 20)
    guard result.recordId == recordID else { throw WorkspaceError.invalidResponse }
    return result
  }

  func searchPeople(_ query: String, offset: Int = 0) async throws -> PersonDirectory {
    try await request("library/contacts/search", method: "POST", body: json(["query":query,"offset":offset]), timeout: 20)
  }
  func reviewPerson(_ card: PersonCard, profile: PersonProfile?, key: UUID) async throws -> PersonCard {
    var data: [String:Any] = [:]
    if !card.id.isEmpty {
      data["card_id"] = card.id
      if card.state == "saved" { data["expected_revision"] = card.target?.revision }
    }
    else if let target = card.target {
      data["target"] = try JSONSerialization.jsonObject(with: JSONEncoder().encode(target))
    }
    if let profile { data["profile"] = try JSONSerialization.jsonObject(with: JSONEncoder().encode(profile)) }
    let result: PersonCard = try await request("library/contacts/" + (profile == nil ? "dismiss" : "save"),
      method: "POST", body: json(data), idempotency: key.uuidString, timeout: 20)
    guard card.id.isEmpty || result.id == card.id, result.state == (profile == nil ? "dismissed" : "saved")
      else { throw WorkspaceError.invalidResponse }
    return result
  }
  func reviewMemoryCard(_ card: MemoryCard, action: String, profile: MemoryCardProfile? = nil, key: UUID) async throws -> MemoryCard {
    var data: [String: Any] = ["card_id": card.id]
    if card.state == "saved" { data["expected_revision"] = card.target?.revision }
    if let profile { data["profile"] = try JSONSerialization.jsonObject(with: JSONEncoder().encode(profile)) }
    let result: MemoryCard = try await request("personal-memory/cards/" + action,
      method: "POST", body: json(data), idempotency: key.uuidString, timeout: 20)
    guard result.id == card.id, result.state == (action == "dismiss" ? "dismissed" : "saved")
      else { throw WorkspaceError.invalidResponse }
    return result
  }
  func reviewCollectionCard(_ card: CollectionCard, action: String, profile: CollectionCardProfile? = nil, key: UUID) async throws -> CollectionCard {
    var data: [String: Any] = ["card_id": card.id]
    if card.state == "saved" { data["expected_revision"] = card.target?.revision }
    if let profile { data["profile"] = try JSONSerialization.jsonObject(with: JSONEncoder().encode(profile)) }
    let result: CollectionCard = try await request("library/collections/cards/" + action,
      method: "POST", body: json(data), idempotency: key.uuidString, timeout: 20)
    guard result.id == card.id, result.state == (action == "dismiss" ? "dismissed" : "saved")
      else { throw WorkspaceError.invalidResponse }
    return result
  }
  func undoPerson(_ card: PersonCard, key: UUID) async throws -> PersonCard {
    guard let revision = card.target?.revision else { throw WorkspaceError.invalidResponse }
    let result: PersonCard = try await request("library/contacts/undo", method: "POST",
      body: json(["card_id": card.id, "expected_revision": revision]), idempotency: key.uuidString, timeout: 20)
    guard result.id == card.id, result.state == "saved" else { throw WorkspaceError.invalidResponse }
    return result
  }
  func librarySettings() async throws -> LibrarySettings {
    try await request("library/settings", timeout: 20)
  }

  func setLibraryPreference(_ preference: LibrarySettings.Preference, enabled: Bool, disclosureVersion: String? = nil) async throws -> LibrarySettings {
    var payload: [String: Any] = [preference.rawValue: enabled]
    if let disclosureVersion { payload["disclosure_version"] = disclosureVersion }
    return try await request("library/settings", method: "PATCH", body: json(payload), timeout: 20)
  }

  func proposeLibraryChange(_ operation: LibraryChange.Operation, targetID: String, revision: Int,
    entityID: String? = nil, summary: String? = nil, requestID: UUID) async throws -> LibraryChange
  {
    var payload: [String: Any] = ["operation": operation.rawValue, "target_id": targetID, "expected_revision": revision]
    if let entityID { payload["entity_id"] = entityID }
    if let summary { payload["summary"] = summary }
    let proposal: LibraryChange = try await request("library/changes", method: "POST", body: json(payload),
      idempotency: requestID.uuidString, timeout: 20)
    guard proposal.operation == operation, proposal.targetId == targetID, proposal.expectedRevision == revision,
      proposal.entityId == entityID, proposal.summary == summary else { throw WorkspaceError.invalidResponse }
    return proposal
  }

  func confirmLibraryChange(_ proposal: LibraryChange, requestID: UUID) async throws -> LibraryChange {
    let result: LibraryChange = try await request("library/changes/" + proposal.id + "/confirm", method: "POST", body: json([:]),
      idempotency: requestID.uuidString, timeout: 20)
    guard result.id == proposal.id, result.operation == proposal.operation, result.targetId == proposal.targetId,
      result.expectedRevision == proposal.expectedRevision, result.entityId == proposal.entityId,
      result.summary == proposal.summary else { throw WorkspaceError.invalidResponse }
    return result
  }

  func librarySource(_ source: LibrarySource) async throws -> LibrarySourceSnapshot {
    let response = try await record(source.recordID)
    guard response.record.id == source.recordID,
      let exact = response.versions?.first(where: { $0.version == source.version })
    else { throw WorkspaceError.invalidResponse }
    let derivedBody = exact.meta?.bodyIsDerived(kind: exact.kind ?? response.record.kind, text: exact.text) == true
    let words: String
    switch source.coordinate {
    case "original_text" where !derivedBody:
      words = exact.text
    case "derived_transcript" where derivedBody:
      words = exact.text
    case "derived_transcript":
      guard let transcript = exact.meta?.transcript, transcript.derived, let text = transcript.text
      else { throw WorkspaceError.invalidResponse }
      words = text
    default:
      throw WorkspaceError.invalidResponse
    }
    guard source.quote.isEmpty || (words as NSString).range(of: source.quote, options: .literal).location != NSNotFound
    else { throw WorkspaceError.invalidResponse }
    return LibrarySourceSnapshot(text: words, assets: exact.assets ?? [])
  }
  func edit(_ record: ServiceRecord, text: String, removingImages: [String] = [],
    appendingAssets: [String] = [], idempotency: UUID = UUID()) async throws -> RecordResponse {
    var input: [String: Any] = ["text": text, "expected_version": record.version, "tags": record.tags ?? []]
    if !removingImages.isEmpty { input["remove_image_asset_ids"] = removingImages }
    if !appendingAssets.isEmpty { input["append_asset_ids"] = appendingAssets }
    return try await request(
      "records/" + record.id, method: "PATCH",
      body: JSONSerialization.data(withJSONObject: input, options: .sortedKeys),
      idempotency: idempotency.uuidString)
  }
  func replayCaptureRevision(_ revision: QueuedCaptureRevision, of record: ServiceRecord,
    removingImages: Set<String>) async throws -> RecordResponse {
    let source = revision.comparisonSource ?? record
    guard source.id == record.id, revision.comparisonSource == nil || source.version == revision.comparedVersion else {
      throw WorkspaceError.invalidResponse
    }
    let stamp = revision.observesSourceUpdate == true && source.version == (revision.comparedVersion ?? record.version)
      ? source.updatedAt : nil
    if let words = revision.transcriptText {
      guard record.editableTranscript != nil, record.transcriptSourceIDs == revision.transcriptSourceIDs,
        removingImages.isEmpty, revision.comparedRemovedImageIDs == nil,
        revision.appendedMedia == nil else { throw WorkspaceError.invalidResponse }
      var basis = record
      basis.version = revision.comparedVersion ?? record.version
      return try await editTranscript(basis, text: words, idempotency: revision.id, observedUpdate: stamp)
    }
    var input: [String: Any] = ["expected_version": revision.comparedVersion ?? record.version]
    if let asset = revision.captionAssetID {
      guard source.derivedCaptionSource == asset else { throw WorkspaceError.invalidResponse }
      input["audio_caption"] = ["text":revision.text, "asset_id":asset]
    } else { input["text"] = revision.text }
    if let stamp { input["expected_updated_at"] = stamp }
    let images = revision.removedImages(from: record, uploadedIDs: removingImages)
    if !images.isEmpty { input["remove_image_asset_ids"] = images }
    if let media = revision.appendedMedia, !media.isEmpty {
      let receipts = media.compactMap { $0.asset?.id }
      guard receipts.count == media.count, Set(receipts).count == receipts.count else { throw WorkspaceError.invalidResponse }
      input["append_asset_ids"] = receipts
    }
    let body = try JSONSerialization.data(withJSONObject: input, options: .sortedKeys)
    return try await request("records/" + record.id, method: "PATCH", body: body, idempotency: revision.id.uuidString,
      requireUnrestored: stamp == nil)
  }
  func editTranscript(_ record: ServiceRecord, text: String, idempotency: UUID = UUID(),
    observedUpdate: String? = nil) async throws -> RecordResponse {
    var input: [String: Any] = ["transcript_text": text, "expected_version": record.version]
    if let observedUpdate { input["expected_updated_at"] = observedUpdate }
    let body = try JSONSerialization.data(withJSONObject: input, options: .sortedKeys)
    return try await request("records/" + record.id, method: "PATCH", body: body, idempotency: idempotency.uuidString,
      requireUnrestored: observedUpdate == nil)
  }
  func agentsForConversation() async throws -> [AgentIdentity] {
    do {
      let response: AgentListResponse = try await request("conversation-agents")
      return response.agents
    } catch let error as ServiceRequestError where error.status == 404 {
      let response: AgentListResponse = try await request("agents")
      return response.agents
    }
  }
  func sharedConversation() async throws -> AgentConversation {
    let response: AgentConversationResponse = try await request("conversation")
    return response.conversation
  }
  func createNoteResearchSession(id: UUID) async throws -> AgentConversation {
    let body = try json(["kind": "topic", "agent_id": "tormie", "title": "Notes research"])
    let response: AgentConversationResponse = try await request(
      "conversations", method: "POST", body: body, idempotency: id.uuidString)
    guard UUID(uuidString: response.conversation.id) != nil else { throw WorkspaceError.invalidResponse }
    return response.conversation
  }

  func sendNoteResearchQuestion(_ question: NoteResearchSession.Question, conversationID: String) async throws -> SendResponse {
    guard UUID(uuidString: conversationID) != nil else { throw WorkspaceError.invalidResponse }
    var payload: [String: Any] = [
      "id": question.id.uuidString.lowercased(), "text": question.text, "conversation_id": conversationID,
      "agent_id": "tormie", "note_research": true, "note_research_session": true, "request_ai": true
    ]
    if let scope = question.scope { payload["note_research_scope"] = scope.request }
    let response: SendResponse = try await request("messages", method: "POST",
      body: json(payload), idempotency: question.id.uuidString)
    guard response.message.id.lowercased() == question.id.uuidString.lowercased(),
      response.message.conversationID == conversationID, response.run?.conversationID == conversationID,
      let runID = response.run?.id, UUID(uuidString: runID) != nil else { throw WorkspaceError.invalidResponse }
    return response
  }

  func agentConversation(agentID: String) async throws -> AgentConversation {
    // Matches the shared Agent module: the primary alias or an owned UUID.
    // Reject path/query characters before constructing a scoped route.
    guard agentID == "tormie" || UUID(uuidString: agentID) != nil else { throw WorkspaceError.invalidResponse }
    let response: AgentConversationResponse = try await request("agents/" + agentID + "/conversation")
    return response.conversation
  }
  func messages(cursor: String? = nil, conversationID: String? = nil) async throws -> MessagePage {
    var items = [URLQueryItem(name: "limit", value: "60")]
    if let cursor { items.append(URLQueryItem(name: "cursor", value: cursor)) }
    if let conversationID { items.append(URLQueryItem(name: "conversation_id", value: conversationID)) }
    return try await request("messages", query: items)
  }
  func discussionBinding(_ record: ServiceRecord, shared: Bool) async throws -> NoteDiscussionBinding {
    var query = [URLQueryItem(name: "record_id", value: record.id),
      URLQueryItem(name: "version", value: String(record.version)),
      URLQueryItem(name: "coordinate", value: record.bodyIsDerivedTranscript ? "derived_transcript" : "original_text"),
      URLQueryItem(name: "agent_id", value: "tormie")]
    if shared { query.append(URLQueryItem(name: "reuse_across_agents", value: "true")) }
    var binding: NoteDiscussionBinding = try await request("conversations/card-context", query: query)
    guard binding.anchor.matches(record) else { throw WorkspaceError.invalidResponse }
    if let thread = binding.conversation {
      guard thread.kind == "card", UUID(uuidString: thread.id) != nil,
        thread.anchor.matches(record) else { throw WorkspaceError.invalidResponse }
      if thread.archivedAt != nil { binding.conversation = nil }
    }
    binding.reuseAcrossAgents = shared
    return binding
  }

  func discussionBody(_ binding: NoteDiscussionBinding, text: String, id: UUID, insight: Bool,
    imageTools: Bool, noteCreateReview: Bool) throws -> Data {
    var payload: [String: Any] = ["id": id.uuidString.lowercased(), "text": text, "sources": [],
      "agent_id": "tormie", "request_ai": true, "context_timezone": TimeZone.current.identifier]
    let first = binding.conversation == nil || (insight && binding.messageCount == 0)
    if !first, let thread = binding.conversation {
      payload["conversation_id"] = thread.id
      payload["context_revision"] = thread.contextRevision
    } else {
      var card: [String: Any] = ["record_id": binding.anchor.recordId, "version": binding.anchor.version,
        "coordinate": binding.anchor.coordinate ?? "original_text", "space_version": binding.latestSpaceVersion,
        "match_initial_sources": true, "require_version_choice": true]
      if binding.reuseAcrossAgents { card["reuse_across_agents"] = true }
      payload["card_context"] = card
    }
    if insight { payload["card_reflection"] = first ? "start" : "further" }
    else if noteCreateReview { payload["note_create_review"] = true }
    if imageTools { payload["image_tools"] = true }
    return try json(payload)
  }

  func discussionPage(_ thread: NoteDiscussionPage.Thread, cursor: String? = nil) async throws -> NoteDiscussionPage {
    var query = [URLQueryItem(name: "conversation_id", value: thread.id)]
    if let cursor { query.append(URLQueryItem(name: "cursor", value: cursor)) }
    let page: NoteDiscussionPage = try await request("messages", query: query)
    guard page.conversation.kind == "card", page.conversation.id == thread.id,
      page.conversation.anchor.recordId == thread.anchor.recordId,
      page.conversation.anchor.version == thread.anchor.version,
      page.conversation.anchor.coordinate == thread.anchor.coordinate,
      page.messages.allSatisfy({ $0.conversationID == thread.id }),
      page.runs.allSatisfy({ $0.conversationID == thread.id }) else { throw WorkspaceError.invalidResponse }
    return page
  }

  func discussionPage(_ work: RecordFeedbackWork, cursor: String? = nil) async throws -> NoteDiscussionPage {
    guard work.kind == "conversation", let id = work.conversationID, UUID(uuidString: id) != nil else {
      throw WorkspaceError.invalidResponse
    }
    var query = [URLQueryItem(name: "conversation_id", value: id)]
    if let cursor { query.append(URLQueryItem(name: "cursor", value: cursor)) }
    let page: NoteDiscussionPage = try await request("messages", query: query)
    guard page.matches(work) else { throw WorkspaceError.invalidResponse }
    return page
  }
  func react(messageID: String, emoji: String?, id: UUID) async throws -> ServiceMessage {
    let payload: [String: Any] = ["emoji": emoji.map { $0 as Any } ?? NSNull()]
    let result: MessageReactionResponse = try await request("messages/" + messageID + "/reaction",
      method: "PUT", body: json(payload), idempotency: id.uuidString)
    return result.message
  }
  func messageBody(text: String, sources: [SourceReference], requestAI: Bool, id: UUID, analyzeImages: Bool = false, allowReaction: Bool = false, agentID: String? = nil, conversationID: String? = nil, replyTo: String? = nil, noteResearch: Bool = false, acceptWhileReplying: Bool = false, referenceDay: ChatReferenceDay? = nil, noteCreateReview: Bool = false, noteEditTarget: NoteEditTarget? = nil, contextRevision: Int? = nil, reminderCardStates: [[String: Any]] = []) throws -> Data {
    guard sources.allSatisfy({ $0.version > 0 && $0.localOperation == nil }) else {
      throw WorkspaceError.invalidResponse
    }
    let refs = sources.map {
      var value: [String: Any] = ["record_id": $0.recordID, "version": $0.version, "quote": $0.quote]
      if let purpose = $0.purpose { value["purpose"] = purpose }
      if $0.purpose == "attachment", let stamp = $0.attachmentUpdatedAt { value["expected_updated_at"] = stamp }
      if let coordinate = $0.coordinate { value["coordinate"] = coordinate }
      if let hash = $0.sourceHash { value["source_hash"] = hash }
      return value
    }
    var value: [String: Any] = ["id": id.uuidString.lowercased(), "text": text, "sources": refs, "request_ai": requestAI]
    if let agentID { value["agent_id"] = agentID }
    if let conversationID { value["conversation_id"] = conversationID }
    if let contextRevision { value["context_revision"] = contextRevision }
    if let replyTo { value["reply_to_message_id"] = replyTo }
    if analyzeImages { value["analyze_images"] = true }
    if allowReaction { value["allow_reaction"] = true }
    if let noteEditTarget {
      value["note_edit_target"] = ["record_id": noteEditTarget.recordID, "version": noteEditTarget.version,
        "coordinate": "original_text"]
    }
    if noteResearch || noteEditTarget != nil { value["note_research"] = true }
    if requestAI && acceptWhileReplying { value["accept_while_replying"] = true }
    if requestAI && !reminderCardStates.isEmpty { value["reminder_card_states"] = reminderCardStates }
    if requestAI && (agentID == nil || agentID == "tormie") {
      value["context_timezone"] = TimeZone.current.identifier
    }
    if requestAI && noteCreateReview && !noteResearch && noteEditTarget == nil && !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
      value["note_create_review"] = true
    }
    if requestAI, let referenceDay, sources.contains(where: { $0.purpose != "attachment" }) {
      value["reference_day"] = ["date": referenceDay.date, "timezone": referenceDay.timezone]
    }
    return try json(value)
  }
  func send(text: String, sources: [SourceReference], requestAI: Bool, id: UUID, frozenBody: Data? = nil, agentID: String? = nil, conversationID: String? = nil, voiceJobIDs: [String] = []) async throws -> SendResponse {
    // A retry never derives a request from the current selection or draft.
    let body = try frozenBody ?? messageBody(text: text, sources: sources, requestAI: requestAI, id: id, agentID: agentID, conversationID: conversationID)
    return try await request("messages", method: "POST", body: body, idempotency: id.uuidString, voiceJobIDs: voiceJobIDs)
  }
  func sendMessageOnly(text: String, id: UUID, conversationID: String, acceptWhileReplying: Bool) async throws -> SendResponse {
    var payload: [String: Any] = ["id": id.uuidString.lowercased(), "text": text,
      "conversation_id": conversationID, "agent_id": "tormie"]
    if acceptWhileReplying { payload["accept_while_replying"] = true }
    let body = try JSONSerialization.data(withJSONObject: payload, options: [.sortedKeys])
    return try await request("messages/message-only", method: "POST", body: body, idempotency: id.uuidString, chatTools: false)
  }
  func run(_ id: String) async throws -> ServiceRun {
    let result: RunResponse = try await request("runs/" + id)
    return result.run
  }
  func changeReplyRun(_ id: String, retry: Bool) async throws -> ServiceRun {
    guard UUID(uuidString: id) != nil else { throw WorkspaceError.invalidResponse }
    let response: RunResponse = try await request("runs/" + id + (retry ? "/retry" : "/cancel"),
      method: "POST", body: json([String: String]()))
    return response.run
  }
  func feedback(_ record: ServiceRecord, idempotency: UUID? = nil, includeTranscript: Bool = false, captureEvent: Bool = false) async throws -> ServiceRun {
    try await feedback(recordID: record.id, version: record.version, idempotency: idempotency ?? UUID(),
      includeTranscript: includeTranscript, captureEvent: captureEvent, expectedUpdatedAt: record.updatedAt)
  }
  func feedback(recordID: String, version: Int, idempotency: UUID, includeTranscript: Bool = false, captureEvent: Bool = false,
    retryRunID: String? = nil, expectedUpdatedAt: String? = nil) async throws -> ServiceRun {
    var payload: [String: Any] = ["expected_version": version]
    if let expectedUpdatedAt { payload["expected_updated_at"] = expectedUpdatedAt }
    if let retryRunID { payload["retry_run_id"] = retryRunID }
    else {
      if includeTranscript { payload["include_transcript"] = true }
      if captureEvent { payload["trigger"] = "note.created" }
    }
    let response: RunResponse = try await request(
      "records/" + recordID + "/feedback", method: "POST", body: json(payload),
      idempotency: idempotency.uuidString, requireUnrestored: expectedUpdatedAt == nil)
    return response.run
  }
  func transcribe(data: Data, filename: String) async throws -> VoiceResponse {
    try await request(
      "voice/transcribe", method: "POST", body: data, contentType: "audio/mp4",
      idempotency: UUID().uuidString, filename: filename)
  }
  func upload(data: Data, filename: String, contentType: String, sha256: String, id: UUID)
    async throws -> ServiceAsset
  {
    let response: AssetResponse = try await request(
      "assets", method: "POST", body: data, contentType: contentType, idempotency: id.uuidString,
      filename: filename, sha256: sha256)
    return response.asset
  }
  func transcribe(asset: ServiceAsset, id: UUID) async throws -> VoiceResponse {
    try await request("voice/transcribe", method: "POST", body: json(["asset_id": asset.id]), idempotency: id.uuidString)
  }
  func voiceCallSocket(owner: WorkspaceIdentity) throws -> URLSessionWebSocketTask {
    guard expectedUserID == owner.userID, let token,
          (try? WorkspaceIdentity(baseURL: baseURL, userID: owner.userID).origin) == owner.origin,
          var parts = URLComponents(url: baseURL.appendingPathComponent("api/v1/voice/call"), resolvingAgainstBaseURL: false)
    else { throw WorkspaceError.notAuthenticated }
    parts.scheme = parts.scheme == "https" ? "wss" : "ws"
    guard let url = parts.url else { throw WorkspaceError.invalidServer }
    var request = URLRequest(url: url)
    request.timeoutInterval = 20
    request.setValue("Bearer " + token, forHTTPHeaderField: "Authorization")
    request.setValue(owner.userID.uuidString.lowercased(), forHTTPHeaderField: "X-Tormie-User-ID")
    return transport.webSocketTask(with: request)
  }
  func liveCaptionSocket(owner: WorkspaceIdentity, clientID: UUID = UUID(), attempt: Int = 1) throws -> URLSessionWebSocketTask {
    guard expectedUserID == owner.userID, token != nil,
      (try? WorkspaceIdentity(baseURL: baseURL, userID: owner.userID).origin) == owner.origin,
      var parts = URLComponents(url: baseURL.appendingPathComponent("api/v1/voice/live"), resolvingAgainstBaseURL: false)
    else { throw WorkspaceError.notAuthenticated }
    parts.scheme = parts.scheme == "https" ? "wss" : "ws"
    guard let url = parts.url else { throw WorkspaceError.invalidServer }
    var request = URLRequest(url: url); request.timeoutInterval = 5
    request.setValue("Bearer " + token!, forHTTPHeaderField: "Authorization")
    request.setValue(owner.userID.uuidString.lowercased(), forHTTPHeaderField: "X-Tormie-User-ID")
    request.setValue(clientID.uuidString.lowercased(), forHTTPHeaderField: "X-Tormie-Caption-Client")
    request.setValue(String(attempt), forHTTPHeaderField: "X-Tormie-Caption-Attempt")
    return transport.webSocketTask(with: request)
  }
  func transcribe(record: ServiceRecord, id: UUID) async throws -> RecordResponse {
    try await request("records/" + record.id + "/transcript", method: "POST",
      body: json(["expected_version": record.version]), idempotency: id.uuidString)
  }
  func requestTranscription(recordID: String, expectedVersion: Int, assetID: String?, id: UUID,
    expectedUpdatedAt: String? = nil, attachmentOnly: Bool = false) async throws -> VoiceJobResponse {
    guard UUID(uuidString: recordID) != nil, expectedVersion > 0,
      assetID == nil || UUID(uuidString: assetID!) != nil else { throw WorkspaceError.invalidResponse }
    var payload: [String: Any] = ["expected_version": expectedVersion]
    if let assetID { payload["asset_id"] = assetID }
    if let expectedUpdatedAt { payload["expected_updated_at"] = expectedUpdatedAt }
    let operation = attachmentOnly ? "/attachment-transcription" : "/transcription"
    return try await request("records/" + recordID + operation, method: "POST",
      body: json(payload), idempotency: id.uuidString, requireUnrestored: expectedUpdatedAt == nil)
  }
  func transcription(_ recordID: String) async throws -> VoiceJobResponse {
    guard UUID(uuidString: recordID) != nil else { throw WorkspaceError.invalidResponse }
    return try await request("records/" + recordID + "/transcription")
  }
  func waveform(asset: ServiceAsset, start: Double? = nil, end: Double? = nil) async throws -> VoiceWaveform {
    guard UUID(uuidString: asset.id) != nil else { throw WorkspaceError.invalidResponse }
    var query: [URLQueryItem] = []
    if let start, let end {
      guard start.isFinite, end.isFinite, start >= 0, end > start else { throw WorkspaceError.invalidResponse }
      query = [.init(name: "start", value: String(start)), .init(name: "end", value: String(end))]
    }
    let response: VoiceWaveformResponse = try await request("assets/" + asset.id + "/waveform", query: query)
    guard response.waveform.isValid else { throw WorkspaceError.invalidResponse }
    return response.waveform
  }
  /// The URL carries no credentials. The native resource loader attaches these
  /// owner-bound headers to each HEAD/range request and refuses redirects.
  func audioPlaybackRequest(asset: ServiceAsset, owner: WorkspaceIdentity) throws -> URLRequest {
    guard expectedUserID == owner.userID, let token,
      (try? WorkspaceIdentity(baseURL: baseURL, userID: owner.userID).origin) == owner.origin,
      asset.mimeType?.lowercased().hasPrefix("audio/") == true,
      UUID(uuidString: asset.id) != nil else { throw WorkspaceError.notAuthenticated }
    var request = URLRequest(url: baseURL.appendingPathComponent("api/v1/assets/" + asset.id),
      cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 30)
    request.setValue("Bearer " + token, forHTTPHeaderField: "Authorization")
    request.setValue(owner.userID.uuidString.lowercased(), forHTTPHeaderField: "X-Tormie-User-ID")
    request.setValue("identity", forHTTPHeaderField: "Accept-Encoding")
    return request
  }
  func audioRange(asset: ServiceAsset, owner: WorkspaceIdentity, start: Int64, end: Int64) async throws -> VoiceAudioRange {
    guard start >= 0, end >= start, end - start < 131_072 else { throw WorkspaceError.invalidResponse }
    var request = try audioPlaybackRequest(asset: asset, owner: owner)
    request.setValue("bytes=\(start)-\(end)", forHTTPHeaderField: "Range")
    let configuration = URLSessionConfiguration.ephemeral
    configuration.urlCache = nil; configuration.httpCookieStorage = nil; configuration.urlCredentialStorage = nil
    let session = URLSession(configuration: configuration, delegate: NoRedirects(origin: baseURL, pin: certificatePin), delegateQueue: nil)
    // Keep the session valid while Foundation creates the request task. A
    // cancellation handler may run before, or concurrently with, its operation.
    defer { session.invalidateAndCancel() }
    try Task.checkCancellation()
    let (stream, response) = try await session.bytes(for: request)
    defer { stream.task.cancel() }
    return try await withTaskCancellationHandler {
      try Task.checkCancellation()
      guard let http = response as? HTTPURLResponse else { throw WorkspaceError.invalidResponse }
      try await checkAuthentication(status: http.statusCode)
      guard http.statusCode == 206,
        let contentRange = http.value(forHTTPHeaderField: "Content-Range"), contentRange.hasPrefix("bytes "),
        let slash = contentRange.firstIndex(of: "/"), let total = Int64(contentRange[contentRange.index(after: slash)...]),
        total > start, total <= 1_073_741_824 else { throw WorkspaceError.invalidResponse }
      let actualEnd = min(end, total - 1)
      guard contentRange == "bytes \(start)-\(actualEnd)/\(total)" else { throw WorkspaceError.invalidResponse }
      let count = Int(actualEnd - start + 1)
      var data = Data(); data.reserveCapacity(count)
      for try await byte in stream {
        guard data.count < count else { throw WorkspaceError.invalidResponse }
        if data.count.isMultiple(of: 4096) { try Task.checkCancellation() }
        data.append(byte)
      }
      try Task.checkCancellation()
      guard data.count == count else { throw WorkspaceError.invalidResponse }
      return VoiceAudioRange(data: data, totalBytes: total)
    } onCancel: { stream.task.cancel() }
  }
  func sync(cursor: String) async throws -> SyncPage {
    try await request(
      "sync",
      query: [
        URLQueryItem(name: "cursor", value: cursor), URLQueryItem(name: "limit", value: "100"),
      ])
  }
  func bytes(asset: ServiceAsset) async throws -> Data {
    let url = baseURL.appendingPathComponent("api/v1/assets/" + asset.id)
    var request = URLRequest(url: url)
    if let token { request.setValue("Bearer " + token, forHTTPHeaderField: "Authorization") }
    if let expectedUserID { request.setValue(expectedUserID.uuidString.lowercased(), forHTTPHeaderField: "X-Tormie-User-ID") }
    let (data, response) = try await transport.data(for: request)
    guard let status = (response as? HTTPURLResponse)?.statusCode else { throw WorkspaceError.invalidResponse }
    try await checkAuthentication(status: status, data: data)
    guard (200...299).contains(status) else { throw WorkspaceError.invalidResponse }
    return data
  }
  /// Playback downloads to disk rather than materializing a recording in UI
  /// memory. The temporary copy is owned by one player and never enters caches.
  func audioPlaybackFile(asset: ServiceAsset, owner: WorkspaceIdentity) async throws -> URL {
    let maximum = 30 * 1024 * 1024
    guard expectedUserID == owner.userID,
      (try? WorkspaceIdentity(baseURL: baseURL, userID: owner.userID).origin) == owner.origin,
      asset.mimeType?.lowercased().hasPrefix("audio/") == true,
      (asset.sizeBytes ?? 0) <= maximum, UUID(uuidString: asset.id) != nil else { throw WorkspaceError.invalidResponse }
    var request = URLRequest(url: baseURL.appendingPathComponent("api/v1/assets/" + asset.id))
    if let token { request.setValue("Bearer " + token, forHTTPHeaderField: "Authorization") }
    if let expectedUserID { request.setValue(expectedUserID.uuidString.lowercased(), forHTTPHeaderField: "X-Tormie-User-ID") }
    let (file, response) = try await transport.download(for: request)
    defer { try? FileManager.default.removeItem(at: file) }
    guard let http = response as? HTTPURLResponse else { throw WorkspaceError.invalidResponse }
    if !(200...299).contains(http.statusCode) {
      let bytes = (try? Data(contentsOf: file)) ?? Data()
      try await checkAuthentication(status: http.statusCode, data: Data(bytes.prefix(4096)))
      throw WorkspaceError.invalidResponse
    }
    let result = try await Task.detached(priority: .utility) {
      let size = try file.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? 0
      guard size > 0, size <= maximum, asset.sizeBytes == nil || asset.sizeBytes == size else { throw WorkspaceError.invalidResponse }
      if let expected = asset.sha256 {
        let handle = try FileHandle(forReadingFrom: file)
        defer { try? handle.close() }
        var hash = SHA256()
        while let chunk = try handle.read(upToCount: 65_536), !chunk.isEmpty { hash.update(data: chunk) }
        guard hash.finalize().map({ String(format: "%02x", $0) }).joined() == expected.lowercased() else { throw WorkspaceError.invalidResponse }
      }
      let ext = asset.mimeType == "audio/wav" ? "wav" : (asset.mimeType == "audio/mpeg" ? "mp3" : (asset.mimeType == "audio/ogg" ? "ogg" : "m4a"))
      let target = FileManager.default.temporaryDirectory.appendingPathComponent("Tormie-Playback-" + UUID().uuidString + "." + ext)
      try FileManager.default.moveItem(at: file, to: target)
      #if os(iOS)
      try FileManager.default.setAttributes([.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication], ofItemAtPath: target.path)
      #endif
      return target
    }.value
    if Task.isCancelled { try? FileManager.default.removeItem(at: result); throw CancellationError() }
    return result
  }
  func ownedPreviewBytes(asset: ServiceAsset, owner: WorkspaceIdentity) async throws -> Data {
    guard token != nil, expectedUserID == owner.userID,
      try WorkspaceIdentity(baseURL: baseURL, userID: owner.userID) == owner
    else { throw WorkspaceError.notAuthenticated }
    return try await previewBytes(asset: asset, rendition: true)
  }
  /// Automatic image previews use a bounded, memory-only reader. Original export keeps `bytes`.
  func previewBytes(asset: ServiceAsset, maximumBytes: Int = 8 * 1024 * 1024, rendition: Bool = false) async throws -> Data {
    guard asset.mimeType?.lowercased().hasPrefix("image/") == true else {
      throw PreviewReadError.unsupportedType
    }
    let allowedID = CharacterSet(charactersIn: "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-_")
    guard !asset.id.isEmpty, asset.id.unicodeScalars.allSatisfy({ allowedID.contains($0) }) else {
      throw PreviewReadError.invalidResponse
    }
    var expectedSHA = rendition ? nil : asset.sha256?.lowercased()
    if let expectedSHA {
      guard expectedSHA.utf8.count == 64,
        expectedSHA.utf8.allSatisfy({ (48...57).contains($0) || (97...102).contains($0) })
      else { throw PreviewReadError.invalidResponse }
    }
    let limit = min(maximumBytes, 8 * 1024 * 1024)
    _ = try PreviewByteBudget(maximumBytes: limit, declaredLength: rendition ? nil : asset.sizeBytes.map(Int64.init))
    let originalURL = baseURL.appendingPathComponent("api/v1/assets").appendingPathComponent(asset.id)
    let url = rendition ? originalURL.appendingPathComponent("preview").appending(queryItems: [URLQueryItem(name: "size", value: "960")]) : originalURL
    var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 30)
    request.setValue("image/*", forHTTPHeaderField: "Accept")
    request.setValue("identity", forHTTPHeaderField: "Accept-Encoding")
    if let token { request.setValue("Bearer " + token, forHTTPHeaderField: "Authorization") }
    if let expectedUserID { request.setValue(expectedUserID.uuidString.lowercased(), forHTTPHeaderField: "X-Tormie-User-ID") }
    let session = transport
    try Task.checkCancellation()
    let (stream, response) = try await session.bytes(for: request)
    defer { stream.task.cancel() }
    return try await withTaskCancellationHandler {
      try Task.checkCancellation()
      guard let http = response as? HTTPURLResponse else { throw PreviewReadError.invalidResponse }
      if rendition && [404, 422].contains(http.statusCode) {
        stream.task.cancel()
        return try await previewBytes(asset: asset, maximumBytes: maximumBytes, rendition: false)
      }
      if http.statusCode == 409 {
        var failure = Data()
        for try await byte in stream { failure.append(byte); if failure.count >= 4096 { break } }
        try await checkAuthentication(status: http.statusCode, data: failure)
      } else { try await checkAuthentication(status: http.statusCode) }
      guard http.statusCode == 200 else { throw PreviewReadError.invalidResponse }
      if rendition {
        guard let hash = http.value(forHTTPHeaderField: "X-Content-SHA256"), hash.count == 64,
          hash.utf8.allSatisfy({ (48...57).contains($0) || (65...70).contains($0) || (97...102).contains($0) })
        else { throw PreviewReadError.invalidResponse }
        expectedSHA = hash.lowercased()
      }
      guard http.mimeType?.lowercased().hasPrefix("image/") == true else {
        throw PreviewReadError.unsupportedType
      }
      let length = http.expectedContentLength >= 0 ? http.expectedContentLength : nil
      var bytes = try PreviewByteBudget(maximumBytes: limit, declaredLength: length)
      for try await byte in stream {
        if bytes.data.count.isMultiple(of: 4096) { try Task.checkCancellation() }
        try bytes.append(byte)
      }
      try Task.checkCancellation()
      if let expectedSHA {
        let actualSHA = SHA256.hash(data: bytes.data).map { String(format: "%02x", $0) }.joined()
        guard actualSHA == expectedSHA else { throw PreviewReadError.invalidResponse }
      }
      try Task.checkCancellation()
      return bytes.data
    } onCancel: { stream.task.cancel() }
  }
}
enum PreviewReadError: LocalizedError, Equatable {
  case invalidLimit, tooLarge, unsupportedType, invalidResponse
  var errorDescription: String? {
    switch self {
    case .tooLarge: "This image is too large for an automatic preview. You can open its original."
    case .unsupportedType: "This attachment does not have an image preview."
    case .invalidLimit, .invalidResponse: "The image preview could not load. You can open its original."
    }
  }
}
struct PreviewByteBudget {
  let maximumBytes: Int
  private(set) var data = Data()
  init(maximumBytes: Int, declaredLength: Int64?) throws {
    guard maximumBytes > 0 else { throw PreviewReadError.invalidLimit }
    if let declaredLength {
      guard declaredLength >= 0 else { throw PreviewReadError.invalidResponse }
      guard declaredLength <= Int64(maximumBytes) else { throw PreviewReadError.tooLarge }
    }
    self.maximumBytes = maximumBytes
  }
  mutating func append(_ byte: UInt8) throws {
    guard data.count < maximumBytes else { throw PreviewReadError.tooLarge }
    data.append(byte)
  }
}
enum PhoneConnectionError: Error {
  case address, invitation, incompatible
}

struct PhoneInvitation: Sendable {
  let origin: URL
  let code: String
  let pin: String?
  static func trustKey(_ origin: URL) -> String { "tormie.phone.trust." + origin.absoluteString }
  static func savedPin(_ origin: URL) -> String? { UserDefaults.standard.string(forKey: trustKey(origin)) }
  static func scan(_ text: String) throws -> Self {
    struct Payload: Decodable { let type, server, code: String; let pin: String? }
    guard text.utf8.count <= 1024, let value = try? JSONDecoder().decode(Payload.self, from: Data(text.utf8)),
      value.type == "tormie-phone-v1", value.server.hasPrefix("https://"), !value.server.contains("!")
    else { throw PhoneConnectionError.invitation }
    return try Self(server: value.server, code: value.code, pin: value.pin)
  }
  init(server: String, code: String, pin: String? = nil) throws {
    let pieces = server.trimmingCharacters(in: .whitespacesAndNewlines).components(separatedBy: "!")
    let name = pieces[0].lowercased()
    let raw = name.hasPrefix("https://") ? String(name.dropFirst(8)) : name
    guard pieces.count == 1 || (pieces.count == 2 && pin == nil),
      raw.utf8.count < 261, raw.range(of: "^[a-z0-9.-]+(:[0-9]{1,5})?$", options: .regularExpression) != nil,
      let url = URL(string: "https://" + raw), let host = url.host, host.contains("."),
      host != "localhost", !host.hasSuffix(".localhost"), !host.hasPrefix("127."), host != "0.0.0.0",
      (1...65535).contains(url.port ?? 443),
      host.components(separatedBy: ".").allSatisfy({ !$0.isEmpty && $0.count < 64 && !$0.hasPrefix("-") && !$0.hasSuffix("-") }),
      host + (url.port.map { ":" + String($0) } ?? "") == raw
    else { throw PhoneConnectionError.address }
    let ip = host.components(separatedBy: ".")
    if ip.last?.first?.isNumber == true {
      guard ip.count == 4, ip.allSatisfy({ UInt8($0).map(String.init) == $0 }) else { throw PhoneConnectionError.address }
    }
    guard code.utf8.count == 6, code.range(of: "^[0-9]{6}$", options: .regularExpression) != nil else { throw PhoneConnectionError.invitation }
    let presented = pieces.count == 2 ? pieces[1] : pin
    if let presented {
      guard presented.utf8.count == 64, presented.range(of: "^[0-9a-f]{64}$", options: .regularExpression) != nil,
        host.hasSuffix(".local") || (ip.count == 4 && ip.allSatisfy({ UInt8($0) != nil }) &&
          (ip[0] == "10" || host.hasPrefix("192.168.") || (ip[0] == "172" && (16...31).contains(Int(ip[1]) ?? 0))))
      else { throw PhoneConnectionError.invitation }
    }
    self.origin = url
    self.code = code
    self.pin = presented ?? Self.savedPin(url)
  }
  func connect(proof: String) async throws -> (ServiceConfig, AuthResponse) {
    let service = try ServiceClient(baseURL: origin, pairingPin: pin)
    let config: ServiceConfig
    do { config = try await service.config() }
    catch let error as URLError where [.notConnectedToInternet, .cannotFindHost, .cannotConnectToHost, .networkConnectionLost].contains(error.code) {
      try await Task.sleep(for: .seconds(1))
      config = try await service.config()
    }
    guard config.product == "Tormie", config.apiVersion == "1", config.capabilities.phoneCodeV1 == true else {
      throw PhoneConnectionError.incompatible
    }
    try Task.checkCancellation()
    let body = try service.json(["code": code, "proof": proof])
    let claim: () async throws -> AuthResponse = {
      try await service.request("auth/phone/redeem", method: "POST", body: body, timeout: 10)
    }
    let result: AuthResponse
    do { result = try await claim() }
    catch let error as URLError where [.timedOut, .networkConnectionLost].contains(error.code) {
      try Task.checkCancellation()
      result = try await claim()
    }
    guard result.session?.realm == origin.absoluteString, let user = result.user,
      let token = result.accessToken, token.hasPrefix("tms_"), result.effectiveExpiresAt != nil else {
      throw PhoneConnectionError.incompatible
    }
    let session = try await ServiceClient(baseURL: origin, token: token, expectedUserID: user.id, pairingPin: pin).session()
    guard session.session?.realm == origin.absoluteString, session.user?.id == user.id,
      let address = ServiceSession.normalizedEmail(user.email),
      address == ServiceSession.normalizedEmail(session.user?.email) else { throw PhoneConnectionError.incompatible }
    return (config, result)
  }
  func cancel(proof: String) async {
    guard let service = try? ServiceClient(baseURL: origin, pairingPin: pin) else { return }
    let _: EmptyResponse? = try? await service.request("auth/phone/cancel", method: "POST",
      body: service.json(["code": code, "proof": proof]), timeout: 8)
  }
}

// Keep a local server's trust decision out of system trust and out of every
// other origin. The invitation is used only for this connection until verified.
private final class PinnedTransport: @unchecked Sendable {
  static let shared = PinnedTransport()
  private let lock = NSLock()
  private var pool: [String: URLSession] = [:]
  func session(_ origin: URL, _ pin: String) -> URLSession {
    let key = origin.absoluteString + "|" + pin
    lock.lock()
    defer { lock.unlock() }
    if let saved = pool[key] { return saved }
    if pool.count >= 8, let oldest = pool.keys.first {
      pool.removeValue(forKey: oldest)?.finishTasksAndInvalidate()
    }
    let created = ServiceClient.newTransport(NoRedirects(origin: origin, pin: pin))
    pool[key] = created
    return created
  }
}

private final class NoRedirects: NSObject, URLSessionTaskDelegate, @unchecked Sendable {
  let origin: URL?
  let pin: String?
  init(origin: URL? = nil, pin: String? = nil) { self.origin = origin; self.pin = pin }
  func urlSession(_ session: URLSession, didReceive challenge: URLAuthenticationChallenge,
    completionHandler: @escaping (URLSession.AuthChallengeDisposition, URLCredential?) -> Void) {
    let space = challenge.protectionSpace
    guard let pin, let origin, space.authenticationMethod == NSURLAuthenticationMethodServerTrust
    else { completionHandler(.performDefaultHandling, nil); return }
    guard space.host.lowercased() == origin.host, space.port == (origin.port ?? 443),
      let trust = space.serverTrust,
      let leaf = (SecTrustCopyCertificateChain(trust) as? [SecCertificate])?.first,
      SHA256.hash(data: SecCertificateCopyData(leaf) as Data).map({ String(format:"%02x", $0) }).joined() == pin,
      SecTrustSetPolicies(trust, SecPolicyCreateSSL(true, space.host as CFString)) == errSecSuccess,
      SecTrustSetAnchorCertificates(trust, [leaf] as CFArray) == errSecSuccess,
      SecTrustSetAnchorCertificatesOnly(trust, true) == errSecSuccess,
      SecTrustEvaluateWithError(trust, nil)
    else { completionHandler(.cancelAuthenticationChallenge, nil); return }
    completionHandler(.useCredential, URLCredential(trust: trust))
  }
  func urlSession(
    _ session: URLSession, task: URLSessionTask,
    willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest,
    completionHandler: @escaping (URLRequest?) -> Void
  ) { completionHandler(nil) }
}

struct ChatToolRequest:Decodable,Identifiable,Equatable,Sendable {
 var id:String
 var connectionID:String
 var service:String
 var tool:String
 var arguments:MCPJSON
 var status:String
 var result:MCPJSON?
 var error:MCPJSON?
 var referenceDayRead:Bool? = nil
 var noteProposal:String? {
  guard connectionID=="tormie-note-review",tool=="tormie_create_note",
    case .object(let fields)=arguments, case .string(let text)=fields["text"] else{return nil}
  return text
 }
 var savedNote:SourceReference? {
  guard noteProposal != nil, status=="complete", case .object(let fields)=result,
    case .string(let id)=fields["record_id"],UUID(uuidString:id) != nil,
    case .number(let number)=fields["version"],number==1 else{return nil}
  return SourceReference(recordID:id,version:1,quote:"",coordinate:"original_text")
 }
 var needsApproval:Bool{["pending","awaiting_approval"].contains(status)}
 var noteReadingTitle: String? {
  guard connectionID == "tormie_cards" else { return nil }
  switch tool {
  case "tormie_notes_search": return "Search notes"
  case "tormie_notes_list": return "Browse notes"
  case "tormie_notes_read": return "Read a note"
  case "tormie_notes_on_date": return "Find notes by date"
  case "tormie_notes_stats": return "Count notes"
  case "tormie_notes_related": return "Find related notes"
  case "tormie_notes_terms": return "Find matching terms"
  case "tormie_notes_compare_versions": return "Compare note versions"
  case "tormie_context_build": return "Build note context"
  case "tormie_groups_preview": return "Preview note groups"
  case "tormie_eval": return "Check note evidence"
  default: return nil
  }
 }
 enum CodingKeys:String,CodingKey{case id,service,tool,arguments,status,result,error,referenceDayRead;case connectionID="connectionId"}
 var statusLabel:String {
  switch status{case "pending","awaiting_approval":"Permission needed";case "approved":"Allowed · waiting for service";case "running","dispatching":"Running on connected service…";case "waiting_for_agent":"Waiting for delegated Agent…";case "complete":"External result";case "cancelled":"Cancelled · no further tool will run";case "denied":"Declined · no tool was run";case "failed":"Tool failed";case "uncertain":"Outcome unconfirmed · check the external service before trying again";default:"Status unavailable"}
 }
}
enum ChatToolWire {
 static func decision(approved:Bool,noteText:String?=nil)throws->Data {
  var body:[String:Any]=["approved":approved]
  if approved,let noteText {body["confirmation"]=["type":"note_create","text":noteText]}
  return try JSONSerialization.data(withJSONObject:body)
 }
 static func route(runID:String,requestID:String)throws->String {
  guard UUID(uuidString:runID) != nil,UUID(uuidString:requestID) != nil else{throw WorkspaceError.invalidResponse}
  return "runs/"+runID+"/tools/"+requestID+"/decision"
 }
}
extension ServiceClient {
 func decideTool(runID:String,requestID:String,approved:Bool,key:String,noteText:String?=nil)async throws->ServiceRun {
  let response:RunResponse=try await request(ChatToolWire.route(runID:runID,requestID:requestID),method:"POST",body:ChatToolWire.decision(approved:approved,noteText:noteText),idempotency:key)
  return response.run
 }
}

struct DeviceSession: Decodable, Identifiable, Sendable, Equatable {
  var id: String
  var client: String
  var platform: String
  var browser: String?
  var signInMethod: String
  var createdAt: String
  var lastSeenAt: String?
  var endedAt: String?
  var expiresAt: String?
  var status: String
  var current: Bool
  var name: String {
    switch client {
    case "macos": return "Tormie for Mac"
    case "ios": return "Tormie for iPhone"
    case "ipados": return "Tormie for iPad"
    case "cli": return "Tormie CLI"
    case "native": return "Tormie app"
    default: return browser.map { $0 + (platform == "Unknown" ? "" : " on " + platform) } ?? "Unidentified device"
    }
  }
  var symbol: String {
    if client == "ios" || platform == "iOS" || platform == "Android" { return "iphone" }
    if client == "ipados" || platform == "iPadOS" { return "ipad" }
    return "desktopcomputer"
  }
  var statusLabel: String {
    switch status {case "online": "Online";case "offline": "Offline";case "signed_out": "Signed out";case "expired": "Expired";default: "Activity unknown"}
  }
  var signInLabel: String {
    switch signInMethod {case "email": "Email and password";case "google": "Google";case "apple": "Apple";default: "Sign-in method not recorded"}
  }
  func formattedDate(_ value: String?) -> String {
    guard let value else { return "Not recorded" }
    let formatter = ISO8601DateFormatter();formatter.formatOptions = [.withInternetDateTime,.withFractionalSeconds]
    guard let date = formatter.date(from: value) ?? ISO8601DateFormatter().date(from: value) else { return "Not recorded" }
    return date.formatted(date: .abbreviated, time: .shortened)
  }
  func displayName(language: InterfaceLanguage) -> String {
    switch client {
    case "macos": return language.text(.iosDevicesTormieMac)
    case "ios": return language.text(.iosDevicesTormieIphone)
    case "ipados": return language.text(.iosDevicesTormieIpad)
    case "cli": return language.text(.iosDevicesTormieCli)
    case "native": return language.text(.iosDevicesTormieApp)
    default:
      if let browser {
        guard platform != "Unknown" else { return browser }
        return language.text(.iosDevicesOnPlatform)
          .replacingOccurrences(of: "{browser}", with: browser)
          .replacingOccurrences(of: "{platform}", with: platform)
      }
      return language.text(.iosDevicesUnidentified)
    }
  }
  func localizedStatusLabel(language: InterfaceLanguage) -> String {
    switch status {
    case "online": language.text(.iosDeviceStatusOnline)
    case "offline": language.text(.iosDeviceStatusOffline)
    case "signed_out": language.text(.iosDeviceStatusSignedOut)
    case "expired": language.text(.iosDeviceStatusExpired)
    default: language.text(.iosDeviceStatusUnknown)
    }
  }
  func localizedSignInLabel(language: InterfaceLanguage) -> String {
    switch signInMethod {
    case "email": language.text(.iosSignInEmailPassword)
    case "google": "Google"
    case "apple": "Apple"
    default: language.text(.iosSignInNotRecorded)
    }
  }
  func formattedDate(_ value: String?, language: InterfaceLanguage) -> String {
    guard let value else { return language.text(.iosNotRecorded) }
    let formatter = ISO8601DateFormatter();formatter.formatOptions = [.withInternetDateTime,.withFractionalSeconds]
    guard let date = formatter.date(from: value) ?? ISO8601DateFormatter().date(from: value) else { return language.text(.iosNotRecorded) }
    let style = DateFormatter()
    style.locale = Locale(identifier: language.rawValue)
    style.dateStyle = .medium
    style.timeStyle = .short
    return style.string(from: date)
  }
}
struct DeviceSessionsResponse: Decodable, Sendable {
  var userId: UUID
  var serverTime: String
  var devices: [DeviceSession]
  var recentSignIns: [DeviceSession]
  func validate(owner: UUID) throws {
    guard userId == owner, devices.allSatisfy({ UUID(uuidString:$0.id) != nil }), recentSignIns.allSatisfy({ UUID(uuidString:$0.id) != nil }) else { throw WorkspaceError.invalidResponse }
  }
}
enum DeviceSessionWire {
  static func route(id: String) throws -> String {
    guard UUID(uuidString:id) != nil else { throw WorkspaceError.invalidResponse }
    return "auth/devices/" + id
  }
}
extension ServiceClient {
  func deviceSessions() async throws -> DeviceSessionsResponse {
    let response: DeviceSessionsResponse = try await request("auth/devices", timeout: 15)
    guard let expectedUserID else { throw WorkspaceError.invalidResponse }
    try response.validate(owner:expectedUserID)
    return response
  }
  func signOutDevice(_ id: String) async throws {
    let _: EmptyResponse = try await request(DeviceSessionWire.route(id:id), method:"DELETE", timeout:15)
  }
  func signOutOtherDevices() async throws {
    let _: EmptyResponse = try await request("auth/devices/sign-out-others", method:"POST", body:Data("{}".utf8), timeout:15)
  }
}

// Account permissions are server-owned and bound to the displayed disclosure.
struct ProcessingPrivacy: Decodable, Sendable {
  struct ChatModel: Decodable, Sendable, Identifiable { let id: String; let label: String }
  var chatModel: String? = nil
  struct Disclosure: Decodable, Sendable {
    struct Provider: Decodable, Sendable { var provider: String; var model: String?; var description: String; var chatModels: [ChatModel]? = nil }
    var version: String; var ai: Provider; var voice: Provider; var terms: String; var policyUrl: String
  }
  var agentDefaults: Bool? = nil
  var userId: UUID; var aiProcessing: Bool; var voiceTranscription: Bool; var disclosure: Disclosure
  func validate(owner: UUID) throws { guard userId == owner, !disclosure.version.isEmpty else { throw WorkspaceError.invalidResponse } }
}
extension ServiceClient {
  func processingPrivacy() async throws -> ProcessingPrivacy {
    let response: ProcessingPrivacy = try await request("privacy", timeout:15)
    guard let expectedUserID else { throw WorkspaceError.invalidResponse }; try response.validate(owner:expectedUserID); return response
  }
  func updateProcessingPrivacy(ai: Bool, voice: Bool, disclosureVersion: String, model: String? = nil,
    previous: String? = nil, observed: ProcessingPrivacy? = nil) async throws -> ProcessingPrivacy {
    var body: [String: Any] = ["ai_processing":ai,"voice_transcription":voice,"disclosure_version":disclosureVersion]
    if let observed {
      guard observed.userId == expectedUserID, observed.disclosure.version == disclosureVersion else {
        throw WorkspaceError.invalidResponse
      }
      let changes = [observed.aiProcessing != ai, observed.voiceTranscription != voice, model != nil]
      guard changes.filter({ $0 }).count == 1, model == nil || previous == observed.chatModel && previous != nil else {
        throw WorkspaceError.invalidResponse
      }
      body["previous_ai_processing"] = observed.aiProcessing
      body["previous_voice_transcription"] = observed.voiceTranscription
      body[changes[0] ? "ai_only" : changes[1] ? "voice_only" : "model_only"] = true
    }
    if let model, let previous { body["chat_model"] = model; body["previous_chat_model"] = previous }
    let response: ProcessingPrivacy = try await request("privacy", method:"PUT", body:json(body), timeout:15)
    guard let expectedUserID else { throw WorkspaceError.invalidResponse }; try response.validate(owner:expectedUserID); return response
  }
  func deleteAccount(confirmation: String) async throws {
    struct Deleted: Decodable, Sendable { var deleted: Bool }
    let response: Deleted = try await request("auth/account", method:"DELETE", body:json(["confirmation":confirmation]), timeout:30)
    guard response.deleted else { throw WorkspaceError.invalidResponse }
  }
}
