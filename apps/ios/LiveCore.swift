import CryptoKit
import Foundation

enum NoteCopyLength {
  case none, short, medium, long

  init(_ text: String) {
    let copy = text.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !copy.isEmpty else { self = .none; return }
    var width = 0, lines = 1
    for scalar in copy.unicodeScalars {
      switch scalar.value {
      case 13: continue
      case 10: lines += 1
      default: width += scalar.value < 0x2E80 ? 1 : 2
      }
      if width > 480 || lines > 8 { self = .long; return }
    }
    self = width <= 160 && lines <= 3 ? .short : .medium
  }
}

enum VoiceDeliveryStage { case uploading, transcribing, sending
  var label: String { switch self { case .uploading: "Uploading…"; case .transcribing: "Transcribing…"; case .sending: "Sending…" } }
}

// A cache and its outbox belong to both the server origin and canonical user UUID.
struct WorkspaceIdentity: Codable, Equatable, Sendable {
  let origin: String
  let userID: UUID
  init(baseURL: URL, userID: UUID) throws {
    guard var parts = URLComponents(url: baseURL, resolvingAgainstBaseURL: false),
      let host = parts.host?.lowercased(), parts.user == nil, parts.password == nil,
      parts.query == nil, parts.fragment == nil, parts.path.isEmpty || parts.path == "/",
      parts.scheme == "https"
        || (parts.scheme == "http" && ["localhost", "127.0.0.1", "::1"].contains(host))
    else { throw WorkspaceError.invalidServer }
    parts.host = host
    parts.path = ""
    guard let origin = parts.url?.absoluteString else { throw WorkspaceError.invalidServer }
    self.origin = origin
    self.userID = userID
  }
  var storageKey: String {
    SHA256.hash(data: Data((origin + "|" + userID.uuidString.lowercased()).utf8)).map {
      String(format: "%02x", $0)
    }.joined()
  }
}
enum WorkspaceError: LocalizedError {
  case invalidServer, invalidResponse, notAuthenticated
  case server(String)
  case storage, providerUnavailable
  case secureStorage(Int32)
  case invalidSyncCursor
  var errorDescription: String? {
    switch self {
    case .invalidSyncCursor:
      return
        "Sync stopped because the service did not advance its cursor. Your saved records remain here; try again."
    case .invalidServer: return "Enter an HTTPS service address, or a local development address."
    case .invalidResponse: return "The service returned an unreadable response. Try again."
    case .notAuthenticated:
      return "Your session expired. Sign in again; your pending records remain on this device."
    case .server(let message): return message
    case .storage: return "This device could not save the record. Keep your draft and try again."
    case .secureStorage(let status):
      return "Secure sign-in storage is unavailable (\(status)). Your session has not been saved."
    case .providerUnavailable: return "This sign-in provider is not configured on the service yet."
    }
  }
}
extension WorkspaceError {
  func localizedMessage(_ language: InterfaceLanguage) -> String {
    switch self {
    case .invalidSyncCursor: return language.text(.iosErrSyncCursor)
    case .invalidServer: return language.text(.iosErrServer)
    case .invalidResponse: return language.text(.iosErrResponse)
    case .notAuthenticated: return language.text(.iosErrSession)
    case .server(let message): return message
    case .storage: return language.text(.iosErrStorage)
    case .secureStorage(let status):
      return language.text(.iosErrSecureStorage).replacingOccurrences(of: "{status}", with: String(status))
    case .providerUnavailable: return language.text(.iosErrProvider)
    }
  }
}
struct SourceReference: Codable, Equatable, Sendable {
  var recordID: String
  var version: Int
  var quote: String
  var purpose: String? = nil
  var kind: String? = nil
  var assets: [ServiceAsset]? = nil
  var coordinate: String? = nil
  var viewingAsset: ServiceAsset? = nil
  var sourceHash: String? = nil
  // Only an attachment carries this local observation. A quoted version
  // remains an ordinary citation after its original is restored.
  var attachmentUpdatedAt: String? = nil
  // Local-only identity for a particular save. A record can be edited again
  // while the question is waiting. Zero is never a service version.
  var localOperation: UUID? = nil
  var contextKey: String { recordID + ":" + (localOperation?.uuidString ?? String(version)) }
  var citationKey: String { contextKey.lowercased() + ":" + (coordinate ?? "original_text") }
  func isRecordingWithoutWords(_ attached: [ServiceAsset]) -> Bool {
    guard quote.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return false }
    return kind == "audio" || attached.contains { $0.mimeType?.lowercased().hasPrefix("audio/") == true }
  }
  enum CodingKeys: String, CodingKey {
    case recordID = "recordId"
    case version, quote, purpose, kind, assets, coordinate, viewingAsset, sourceHash, attachmentUpdatedAt, localOperation
  }
  static func citationKey(_ url: URL) -> String? {
    guard url.scheme == nil, url.path.isEmpty, let fragment = url.fragment else { return nil }
    let parts = fragment.split(separator: "/", omittingEmptySubsequences: false)
    guard parts.count == 4, parts[0] == "tormie-source", UUID(uuidString: String(parts[1])) != nil,
      let version = Int(parts[2]), version > 0, String(version) == parts[2],
      ["original_text", "derived_transcript"].contains(String(parts[3])) else { return nil }
    return parts[1].lowercased() + ":" + String(version) + ":" + String(parts[3])
  }
  static func resolveCitation(_ url: URL, in sources: [SourceReference]) -> SourceReference? {
    guard let key = citationKey(url) else { return nil }
    let matches = sources.filter { $0.citationKey == key }
    guard Set(matches.compactMap(\.sourceHash)).count <= 1 else { return nil }
    return matches.first
  }
}
// Only the POST/PATCH response to this specific operation is evidence. Neither
// the newest feed item nor a matching excerpt proves the intended version.
struct NoteQuoteReceipt: Codable, Equatable, Sendable {
  let operation: UUID
  let recordID: String
  let version: Int
  private let digest: Data

  init?(operation: UUID, record: ServiceRecord, text: String) {
    guard record.version > 0, record.kind == "text", record.assets?.isEmpty != false,
      record.meta?.transcript == nil, !text.isEmpty, text.utf8.count <= 16_000,
      text.utf8.elementsEqual(record.text.utf8) else { return nil }
    self.operation = operation
    recordID = record.id
    version = record.version
    digest = Data(SHA256.hash(data: Data(text.utf8)))
  }

  func resolve(_ source: SourceReference) -> SourceReference? {
    guard version > 0, source.version == 0, source.localOperation == operation,
      source.recordID == recordID, source.assets == nil, source.purpose == nil,
      source.coordinate == nil, source.viewingAsset == nil, source.sourceHash == nil,
      SHA256.hash(data: Data(source.quote.utf8)).elementsEqual(digest) else { return nil }
    return SourceReference(recordID: recordID, version: version, quote: source.quote)
  }
}

struct CaptureLocationSnapshot: Codable, Equatable, Sendable {
  var latitude: Double
  var longitude: Double
  var horizontalAccuracyMeters: Double
  var capturedAt: String
  var precision: String
  var source = "device_one_shot"
  // Matches the generated text in drafts from older clients.
  var markdown: String {
    let coordinate = String(format: "%.5f, %.5f", locale: Locale(identifier: "en_US_POSIX"), latitude, longitude)
    let link = String(format: "https://maps.apple.com/?ll=%.5f,%.5f", locale: Locale(identifier: "en_US_POSIX"), latitude, longitude)
    return "Location: [\(coordinate)](\(link)) · ±\(Int(horizontalAccuracyMeters.rounded(.up))) m · \(capturedAt)"
  }
}
struct CapturePlace: Codable, Equatable, Sendable {
  let city: String
  let district: String?

  var label: String {
    [city, district].compactMap { $0 }.joined(separator: " · ")
  }

  static func resolved(locality: String?, subLocality: String?, subAdministrativeArea: String?,
    administrativeArea: String?, countryCode: String?, precise: Bool, formattedCity: String? = nil,
    postalDistrict: String? = nil) -> Self? {
    let locality = clean(locality)
    let subLocality = clean(subLocality)
    let county = clean(subAdministrativeArea)
    let formattedCity = clean(formattedCity)
    var city = locality ?? formattedCity
    var district = subLocality.flatMap { isDistrictName($0) ? $0 : nil } ?? county
    if countryCode == "CN" {
      // Placemark locality can be the county-level city or district. Use the
      // enclosing city when Apple exposes it as a prefecture or municipality.
      let municipalities = ["北京市", "上海市", "天津市", "重庆市", "重慶市",
        "Beijing", "Shanghai", "Tianjin", "Chongqing"]
      let municipality = clean(administrativeArea).flatMap { municipalities.contains($0) ? $0 : nil }
      let prefecture = county.flatMap { name in
        isCityName(name) || (!isDistrictName(name) && formattedCity?.localizedCaseInsensitiveCompare(name) == .orderedSame)
          ? name : nil
      }
      let enclosingCity = municipality ?? prefecture
      if let enclosingCity { city = enclosingCity }
      else if let name = city, isDistrictName(name) {
        city = formattedCity.flatMap { isDistrictName($0) ? nil : $0 }
      }
      district = [subLocality, locality, county].compactMap { $0 }.first { name in
        guard name != city else { return false }
        return isDistrictName(name) || (enclosingCity != nil && isCityName(name))
      } ?? clean(postalDistrict)
    }
    guard let city else { return nil }
    let distinctDistrict = precise ? district.flatMap {
      $0.localizedCaseInsensitiveCompare(city) == .orderedSame ? nil : $0
    } : nil
    return Self(city: city, district: distinctDistrict)
  }

  private static func clean(_ name: String?) -> String? {
    guard let name else { return nil }
    let compact = name.split(whereSeparator: \.isWhitespace).joined(separator: " ")
    return compact.isEmpty ? nil : compact
  }

  private static func isDistrictName(_ name: String) -> Bool {
    let key = name.lowercased()
    return ["区", "區", "县", "縣", "旗", " district", " county", " borough", " banner"]
      .contains { key.hasSuffix($0) }
  }

  private static func isCityName(_ name: String) -> Bool {
    name.hasSuffix("市") || name.lowercased().hasSuffix(" city")
  }
}
// A selected public place is portable. Never copy a session token or a device fix.
struct SelectedCapturePlace: Codable, Equatable, Sendable, Identifiable {
  let id: String
  let label: String
  let detail: String
  let latitude: Double?
  let longitude: Double?
  let precision: String
  var aliases: [String]? = nil
  var category: String? = nil

  func matches(_ query: String) -> Bool {
    query.isEmpty || ([label, detail] + (aliases ?? [])).contains { $0.localizedStandardContains(query) }
  }
}

struct RecordCaptureContext: Codable, Equatable, Sendable {
  var format = "markdown"
  var writingStartedAt = ISO8601DateFormatter().string(from: Date())
  var timezone = TimeZone.current.identifier
  var locale = Locale.current.identifier
  var location: CaptureLocationSnapshot? = nil
  var place: CapturePlace? = nil

  var selectedPlace: SelectedCapturePlace?
  var placeText: String?

  mutating func replacePlace(_ selection: SelectedCapturePlace? = nil, text: String? = nil, city: CapturePlace? = nil) {
    selectedPlace = selection
    placeText = text
    place = city
    location = nil
  }

  var savedLocationLabel: String? {
    if let selectedPlace { return selectedPlace.label }
    if let placeText, !placeText.isEmpty { return placeText }
    if let label = place?.label.trimmingCharacters(in: .whitespacesAndNewlines), !label.isEmpty { return label }
    guard let location, (-90...90).contains(location.latitude), (-180...180).contains(location.longitude)
    else { return nil }
    return String(format: "%.2f, %.2f", locale: Locale(identifier: "en_US_POSIX"), location.latitude, location.longitude)
  }
}
struct RecordWritingDraft: Codable, Sendable {
  var text: String
  var context: RecordCaptureContext
  var attachmentID: UUID? = nil
  var importedText: Bool? = nil
}
enum CaptureRoute: String, Codable, Sendable {
  case resolve, records, library
}
struct NoteEditComparison: Equatable, Sendable {
  let base: String
  let local: String
  let canCopyText: Bool
  let unavailable: Bool
  var rejectedTagsText: String? = nil

  // Offer a draft only when each line has a single unambiguous author.
  // This is a preview, never an automatic replacement of either original.
  static func proposal(base: String, local: String, latest: String) -> String? {
    let values = [base, local, latest]
    guard values.allSatisfy({ $0.utf8.count <= 256_000 }) else { return nil }
    let lines = values.map { Data($0.utf8).split(separator: 10, maxSplits: 2048, omittingEmptySubsequences: false) }
    guard lines[0].count <= 2048, lines[0].count == lines[1].count, lines[0].count == lines[2].count else { return nil }
    var result = Data()
    for index in lines[0].indices {
      let before = lines[0][index], here = lines[1][index], there = lines[2][index]
      guard here == before || there == before || here == there else { return nil }
      if index > 0 { result.append(10) }
      result.append(here == before ? there : here)
    }
    guard result != Data(local.utf8), result != Data(latest.utf8), result.count <= 256_000 else { return nil }
    return String(decoding: result, as: UTF8.self)
  }
}
// A checkpoint is deliberately separate from the outbox. Recovering text
// after losing a session must never authorize a PATCH or a new capture.
struct RecordEditDraft: Codable, Sendable {
  enum Field: String, Codable, Sendable { case body, transcript }
  struct Slot: Codable, Equatable, Sendable {
    let owner: WorkspaceIdentity
    let recordID: String
    let field: Field
    var filename: String {
      SHA256.hash(data: Data(recordID.utf8)).map { String(format: "%02x", $0) }.joined()
        + "." + field.rawValue + ".json"
    }
    var key: String { owner.storageKey + "/" + filename }
  }
  let slot: Slot
  let base: ServiceRecord
  let text: String
  var removedImages: Set<String> = []
  var additions: [ChatMediaDraft] = []
  let operation: UUID
  // A draft which started on a recording without speech may have been
  // compared with a version whose visible body is now the transcript.
  var captionAssetID: String? = nil
  // All debounced snapshots of one unsaved edit share a local identity.
  // The service idempotency key still identifies the exact submitted body.
  var checkpointID: UUID? = nil
  var localID: UUID { checkpointID ?? operation }

  // Compare the actual editor bytes. A blank pre-transcription caption
  // sent with a photo is different from deliberately clearing a caption.
  static func reviewedBody(_ draft: String, from base: ServiceRecord, on latest: ServiceRecord) -> String {
    guard base.id == latest.id, draft.utf8.elementsEqual(base.text.utf8) else { return draft }
    return latest.text
  }

  func validates(_ target: Slot) -> Bool {
    guard slot == target, base.id.utf8.elementsEqual(target.recordID.utf8),
      slot.recordID.utf8.elementsEqual(base.id.utf8), !base.id.isEmpty,
      Set(additions.map(\.id)).count == additions.count,
      additions.allSatisfy({ $0.owner == target.owner && $0.asset == nil }),
      removedImages.isSubset(of: Set((base.assets ?? []).filter(\.isImage).map(\.id))) else { return false }
    if let captionAssetID {
      return slot.field == .body && base.derivedCaptionSource == captionAssetID
    }
    return slot.field == .body || (removedImages.isEmpty && additions.isEmpty && base.editableTranscript != nil)
  }

  func sameBasis(as latest: ServiceRecord) -> Bool {
    guard latest.id == base.id, latest.kind == base.kind, latest.version == base.version,
      (base.assets ?? []).map(\.id) == (latest.assets ?? []).map(\.id) else { return false }
    switch slot.field {
    case .body: return base.text.utf8.elementsEqual(latest.text.utf8)
    case .transcript:
      guard let words = base.editableTranscript, let current = latest.editableTranscript else { return false }
      return base.transcriptSourceIDs == latest.transcriptSourceIDs &&
        words.utf8.elementsEqual(current.utf8)
    }
  }
}

struct QueuedCaptureRevision: Codable, Equatable, Sendable {
  let id: UUID
  let text: String
  var captionAssetID: String? = nil
  // nil is a body edit. An empty string is an intentional correction that
  // clears only the attached transcript. Never serialize both text layers.
  var transcriptText: String? = nil
  var transcriptAssetID: String? = nil
  var transcriptAssetIDs: [String]? = nil
  var transcriptSourceIDs: [String] { transcriptAssetIDs ?? transcriptAssetID.map { [$0] } ?? [] }
  var comparedVersion: Int? = nil
  // New edits pin the exact saved revision (or the prior edit receipt).
  // Decoding an older queued row leaves this nil so its request bytes and
  // idempotency key still match a possibly committed, unacknowledged edit.
  var observesSourceUpdate: Bool? = true
  // Only the first revision after each explicit comparison holds the basis.
  // Independent captions, transcript corrections, tags and media start here.
  var comparisonSource: ServiceRecord? = nil
  // Explicitly dropping an unconfirmed addition can leave no write at
  // all. Re-read this exact basis before clearing the conflict locally.
  var acceptsComparisonOnly: Bool? = nil
  // IDs from the saved local note. Delivery uses that note's upload receipts.
  var removedImageIDs: [String]? = nil
  // An explicit comparison pins the subset still present on that version.
  var comparedRemovedImageIDs: [String]? = nil
  var comparedRemainingAssets: [ServiceAsset]? = nil
  // Keep the original create unchanged. Each addition has its own local
  // bytes and upload receipt, even if a later edit removes it again.
  var appendedMedia: [ChatMediaDraft]? = nil

  func removedImages(from record: ServiceRecord, uploadedIDs: Set<String>) -> [String] {
    comparedRemovedImageIDs
      ?? (record.assets ?? []).filter { $0.isImage && uploadedIDs.contains($0.id) }.map(\.id)
  }

  func confirmsAttachments(_ result: ServiceRecord, from record: ServiceRecord, uploadedIDs: Set<String>) -> Bool {
    let removed = Set(removedImages(from: record, uploadedIDs: uploadedIDs))
    let additions = appendedMedia ?? []
    guard !removed.isEmpty || !additions.isEmpty else { return true }
    let retained = (record.assets ?? []).filter { !removed.contains($0.id) }
    let received = result.assets ?? []
    // Exact order also detects an ignored removal. Re-adding an original
    // deliberately places its acknowledged ID at the end.
    guard received.count == retained.count + additions.count,
      received.prefix(retained.count).map(\.id) == retained.map(\.id) else { return false }
    return zip(received.dropFirst(retained.count), additions).allSatisfy { asset, media in
      asset.id == media.asset?.id && asset.sha256 == media.sha256 && asset.sizeBytes == media.size
    }
  }
}

enum AttachmentInput: String, Codable, Sendable { case files, photoPicker }

// A revision can add 20 files. The note can hold 100 attachments in
// total, of which the iPhone picker supports nine photos. Missing previews
// still count as retained originals. Only an explicit removal frees space.
struct RecordAttachmentCapacity {
  let attachments: Int
  let photos: Int
  let usedPhotos: Int

  init(retaining saved: [ServiceAsset], adding local: [ChatMediaDraft] = []) {
    attachments = max(0, min(20, 100 - saved.count) - local.count)
    usedPhotos = saved.filter(\.isImage).count + local.filter { $0.kind == "image" }.count
    photos = max(0, min(attachments, QueuedCapture.maximumRecordPhotos - usedPhotos))
  }

  func accepts(_ additions: [ChatMediaDraft]) -> Bool {
    additions.count <= attachments && additions.filter { $0.kind == "image" }.count <= photos
  }
}

/// Persist the original wait, never uptime. During this process a wall-clock
/// correction cannot shorten a server delay or extend a short undo window.
/// After a restart the remaining delay is bounded by the original interval.
struct DeliveryTimer: Codable, Equatable, Sendable {
  private let deadline: Date
  private let interval: TimeInterval
  private let end: ContinuousClock.Instant

  init?(_ date: Date?, now: Date = .now, clock: ContinuousClock.Instant = .now) {
    guard let date, date != .distantFuture else { return nil }
    let wait = date.timeIntervalSince(now)
    guard wait.isFinite, wait > 0, wait <= 7 * 86_400 else { return nil }
    deadline = date
    interval = wait
    end = clock.advanced(by: .seconds(wait))
  }
  enum CodingKeys: String, CodingKey { case deadline, interval }
  init(from decoder: Decoder) throws {
    let values = try decoder.container(keyedBy: CodingKeys.self)
    deadline = try values.decode(Date.self, forKey: .deadline)
    interval = try values.decode(TimeInterval.self, forKey: .interval)
    let bounded = min(7 * 86_400, max(0, interval))
    end = ContinuousClock.now.advanced(by: .seconds(min(bounded, max(0, deadline.timeIntervalSinceNow))))
  }
  static func == (lhs: Self, rhs: Self) -> Bool {
    lhs.deadline == rhs.deadline && lhs.interval == rhs.interval
  }
  func projected(for value: Date?, now: Date = .now, clock: ContinuousClock.Instant = .now) -> Date? {
    guard value == deadline, interval > 0, interval <= 7 * 86_400, deadline != .distantFuture else { return value }
    let elapsed = clock.duration(to: end).components
    let remaining = Double(elapsed.seconds) + Double(elapsed.attoseconds) / 1e18
    let wall = deadline.timeIntervalSince(now)
    if remaining <= 0 { return wall <= 0 ? deadline : .distantPast }
    // Stable dates keep displays and repeated status comparisons quiet.
    if wall > 0, abs(wall - remaining) < 0.1 { return deadline }
    return now.addingTimeInterval(remaining)
  }
}

struct QueuedCapture: Codable, Equatable, Identifiable, Sendable {
  static let maximumRecordPhotos = 9
  var id = UUID()
  var text: String
  var createdAt: String
  var kind: String? = nil
  var asset: ServiceAsset? = nil
  var transcriptProvider: String? = nil
  // A legacy service returns words before creating the note. Keep them on
  // the audio when the body belongs to a writer, even across lost receipts.
  var separateVoiceTranscript: Bool? = nil
  // An explicitly attached recording belongs to the writing draft even if
  // its author later clears the caption. Speech never owns that text field.
  var recordedWhileWriting: Bool? = nil
  mutating func acceptRecognition(_ media: ChatMediaDraft, writingCaption: Bool) {
    localMedia = media
    guard let transcript = media.transcript else { return }
    if recordedWhileWriting == true || writingCaption || !text.isEmpty || textRevisions?.isEmpty == false {
      separateVoiceTranscript = true
    } else {
      text = transcript.text
    }
    transcriptProvider = transcript.provider
  }
  var timezone: String? = nil
  var viewingAsset: ServiceAsset? = nil
  var localMedia: ChatMediaDraft? = nil
  var notBefore: Date? = nil { didSet { undoTimer = DeliveryTimer(notBefore) } }
  var undoTimer: DeliveryTimer? = nil
  var undoDeadline: Date? { undoTimer?.projected(for: notBefore) ?? notBefore }
  // Service backoff is independent of the user's undo window.
  var retryAfter: Date? = nil { didSet { retryTimer = DeliveryTimer(retryAfter) } }
  var retryTimer: DeliveryTimer? = nil
  var retryDeadline: Date? { retryTimer?.projected(for: retryAfter) ?? retryAfter }
  var frozenBody: Data? = nil
  // A confirmed item validation failure needs an explicit retry. Global
  // connectivity and storage errors never set this durable per-item flag.
  var syncBlocked: Bool? = nil
  // A deliberate hold also sets syncBlocked so older clients cannot
  // automatically deliver a draft after an app downgrade.
  var heldVoiceDraft: Bool? = nil
  var isHeldVoiceDraft: Bool { heldVoiceDraft == true }
  // Keep a confirmed payload limit separate from device file availability.
  // Never persist a server error body or change the frozen original.
  var exceededServiceLimit: Bool? = nil
  var blockedBySize: Bool { syncBlocked == true && exceededServiceLimit == true }
  // Only the exact local recording that failed its pre-upload read can
  // reopen automatically. Old and server-rejected items stay manual.
  var unreadableRecordingID: UUID? = nil
  var waitingForLocalRecording: Bool {
    guard syncBlocked == true, let media = localMedia, media.kind == "audio",
      media.id == unreadableRecordingID, media.asset == nil, asset == nil,
      acknowledgedOriginal == nil, conflictedTextRevision == nil, originalUnavailable != true else { return false }
    return true
  }
  // Permission belongs to this capture, never the default at delivery time.
  // Older queues and recovered originals without a choice remain opt-out.
  var askFeedback: Bool? = nil
  // Set only when a new Notes recording enters the outbox.
  var reviewVoiceNote: Bool? = nil
  // The editor may have copied file contents into the body before the user
  // removed that attachment. This origin belongs to the words, not the file.
  var importedText: Bool? = nil
  var recoveryCopy: Bool? = nil
  var hasImportedText: Bool {
    importedText == true || localMedia.map { ["txt", "md", "markdown"].contains($0.fileExtension) } == true
  }
  // Older Files drafts could inherit the global reply preference. A caption
  // or a picker flag on another photo is never consent to process an import.
  var savesWithoutProcessing: Bool {
    if hasImportedText || recoveryCopy == true { return true }
    guard localMedia != nil else {
      if asset == nil && (kind == nil || kind == "text") { return !revisionMedia.isEmpty }
      return kind != "audio" || reviewVoiceNote != true
    }
    return !retainedMedia.allSatisfy { original in
      if let input = original.attachmentInput { return input == .photoPicker && ["image", "video"].contains(original.kind) }
      // Live captures froze a choice even when transcription was off. Files
      // didn't. An unmarked photo might be from either picker, so save only.
      switch original.kind {
      case "audio": return original.recordingID != nil || original.transcribeOnSend != nil || reviewVoiceNote == true
      case "video": return original.videoDiaryID != nil || original.transcribeOnSend != nil
      default: return false
      }
    }
  }
  var requestsCaptureFeedback: Bool {
    !isHeldVoiceDraft && askFeedback == true && !savesWithoutProcessing && revisionMedia.isEmpty
  }
  var captureContext: RecordCaptureContext? = nil
  // Old queue entries have no route and keep using the original Records API.
  var route: CaptureRoute? = nil
  // The first original retains the legacy field used by voice and video drafts.
  var additionalMedia: [ChatMediaDraft]? = nil
  // Original creation bytes and each edited revision have separate receipts.
  var textRevisions: [QueuedCaptureRevision]? = nil
  var conflictedTextRevision: UUID? = nil
  var rejectedTagsRevision: UUID? = nil
  var comparisonBaseText: String? = nil
  var originalUnavailable: Bool? = nil
  // An acknowledgement can arrive after revocation or be replayed after a
  // restart. Restoring access must not re-authorize these earlier selections.
  var revokedQuoteOperations: Set<UUID>? = nil
  // The create may finish while an editor still holds its local snapshot.
  var acknowledgedOriginal: ServiceRecord? = nil
  // The local queue uses a UUID. A service record has an opaque string ID,
  // including its original spelling when the server accepted uppercase hex.
  var recordID: String { acknowledgedOriginal?.id ?? id.uuidString.lowercased() }
  var recordOriginals: [ChatMediaDraft] {
    get { (localMedia.map { [$0] } ?? []) + (additionalMedia ?? []) }
    set {
      localMedia = newValue.first
      additionalMedia = newValue.count > 1 ? Array(newValue.dropFirst()) : nil
    }
  }
  var revisionMedia: [ChatMediaDraft] { (textRevisions ?? []).flatMap { $0.appendedMedia ?? [] } }
  var retainedMedia: [ChatMediaDraft] { recordOriginals + revisionMedia }
  func canUndo(at now: Date) -> Bool { localMedia != nil && undoDeadline.map { $0 != .distantFuture && now < $0 } == true }
}
struct MediaSubmission: Equatable {
  let url: URL
  let owner: WorkspaceIdentity
  let mime, createdAt, timezone: String
  let text: Data
  let transcriptProvider: String?
  let recordingID, videoDiaryID: UUID?
  let transcribe: Bool?
  let duration, undoWindow: Double?
  let recoveredCapture: QueuedCapture?
  let recoveredBody: Data?
  var recordingBytes: Int? = nil
}

// One owner per generation. A duplicate cannot observe success from an
// optimistic row, and a different payload cannot borrow an in-flight receipt.
@MainActor final class MediaReceipts {
  private final class Receipt {
    let request: MediaSubmission
    var waiters: [CheckedContinuation<Bool, Never>] = []
    init(_ request: MediaSubmission) { self.request = request }
    func finish(_ saved: Bool) {
      for waiter in waiters { waiter.resume(returning: saved) }
      waiters.removeAll()
    }
  }
  private var active: [UUID: Receipt] = [:]

  func submit(id: UUID, request: MediaSubmission, commit: () async -> Bool) async -> Bool {
    if let current = active[id] {
      guard current.request == request else { return false }
      return await withCheckedContinuation { current.waiters.append($0) }
    }
    let receipt = Receipt(request)
    active[id] = receipt
    // Keep cancellation and the ordering of network handoff with the first caller.
    let saved = await commit()
    guard active[id] === receipt else { return false }
    active[id] = nil
    receipt.finish(saved)
    return saved
  }
  func retire() {
    for receipt in active.values { receipt.finish(false) }
    active.removeAll()
  }
}

// Preserve an unreadable row inside the same protected, account-bound file.
// Only a few safe fields can be recovered. Never infer an upload body, a new
// record identity or a processing choice from a partial decode.
struct IsolatedCapture: Codable, Identifiable, Equatable, Sendable {
  let id: UUID
  let owner: WorkspaceIdentity
  private let snapshot: Data
  fileprivate init(row: Any, owner: WorkspaceIdentity) throws {
    id = UUID()
    self.owner = owner
    snapshot = try JSONSerialization.data(withJSONObject: row, options: [.fragmentsAllowed, .sortedKeys])
  }
  // Blocking a duplicate needs only an identity. An unreadable media owner
  // must never turn the same recorder submission into a brand-new capture.
  var reservedIDs: (captures: Set<UUID>, media: Set<UUID>) {
    guard let row = try? JSONSerialization.jsonObject(with: snapshot) as? [String: Any] else { return ([], []) }
    let media = row["localMedia"] as? [String: Any]
    let identifiers = [row["id"], media?["recordingID"], media?["videoDiaryID"]]
    let captures = identifiers.compactMap { ($0 as? String).flatMap(UUID.init(uuidString:)) }
    var files = [media].compactMap { $0 }
    files += (row["additionalMedia"] as? [Any] ?? []).compactMap { $0 as? [String: Any] }
    for revision in row["textRevisions"] as? [Any] ?? [] {
      let added = (revision as? [String: Any])?["appendedMedia"] as? [Any] ?? []
      files += added.compactMap { $0 as? [String: Any] }
    }
    return (Set(captures), Set(files.compactMap { ($0["id"] as? String).flatMap(UUID.init(uuidString:)) }))
  }
  enum Edit: Equatable, Sendable {
    case words(String), cleared, unreadable
    init(_ value: Any?) {
      guard let text = value as? String, text.utf8.count <= 1024 * 1024 else { self = .unreadable; return }
      self = text.isEmpty ? .cleared : .words(text)
    }
  }
  struct Contents: Sendable {
    var original: String?
    var edit: Edit?
    var transcriptEdit: Edit?
    var media: [ChatMediaDraft] = []
  }
  func contents(for identity: WorkspaceIdentity) -> Contents? {
    guard identity == owner,
      let row = try? JSONSerialization.jsonObject(with: snapshot) as? [String: Any] else { return nil }
    func words(_ value: Any?) -> String? {
      guard let text = value as? String, !text.isEmpty, text.utf8.count <= 1024 * 1024 else { return nil }
      return text
    }
    let revisions = (row["textRevisions"] as? [Any] ?? []).compactMap { $0 as? [String: Any] }
    var originals = [row["localMedia"]].compactMap { $0 } + (row["additionalMedia"] as? [Any] ?? [])
    for revision in revisions { originals += revision["appendedMedia"] as? [Any] ?? [] }
    var media = [ChatMediaDraft]()
    for original in originals {
      guard let fields = original as? [String: Any], let value = fields["owner"] as? [String: Any],
        let encoded = try? JSONSerialization.data(withJSONObject: value),
        (try? JSONDecoder().decode(WorkspaceIdentity.self, from: encoded)) == owner else { return nil }
      if let encoded = try? JSONSerialization.data(withJSONObject: fields),
        let file = try? JSONDecoder().decode(ChatMediaDraft.self, from: encoded),
        file.owner == owner, !media.contains(where: { $0.id == file.id }) { media.append(file) }
    }
    let original = words(row["text"])
    let all = row["textRevisions"] as? [Any] ?? []
    let latest = all.last.map { Edit(($0 as? [String: Any])?["text"]) }
    let transcript = revisions.reversed().first { $0.keys.contains("transcriptText") }.map { Edit($0["transcriptText"]) }
    let duplicate: Bool
    if case let .words(edit)? = latest, let original {
      duplicate = edit.utf8.elementsEqual(original.utf8)
    } else { duplicate = false }
    return Contents(original: original, edit: duplicate ? nil : latest,
      transcriptEdit: transcript, media: media)
  }
}

private struct CaptureRecoverySource: Sendable {
  static let key = CodingUserInfoKey(rawValue: "tormie.workspace.captureRecovery")!
  let owner: WorkspaceIdentity
  let bytes: Data
  func rows() throws -> [Any] {
    guard let root = try JSONSerialization.jsonObject(with: bytes) as? [String: Any],
      let pending = root["pending"] as? [String: Any], let items = pending["items"] as? [Any]
    else { throw WorkspaceError.storage }
    return items
  }
}

struct CaptureOutbox: Codable, Sendable {
  var items: [QueuedCapture]
  private(set) var isolated: [IsolatedCapture]?
  private enum CodingKeys: String, CodingKey { case items, isolated }
  init(items: [QueuedCapture] = []) { self.items = items }
  init(from decoder: Decoder) throws {
    let values = try decoder.container(keyedBy: CodingKeys.self)
    isolated = try values.decodeIfPresent([IsolatedCapture].self, forKey: .isolated)
    do {
      items = try values.decode([QueuedCapture].self, forKey: .items)
    } catch let error as DecodingError {
      // The normal load takes a single typed pass. Only a well-formed array in
      // the outer workspace may be split. A damaged container still fails shut.
      guard decoder.codingPath.map(\.stringValue) == ["pending"],
        let source = decoder.userInfo[CaptureRecoverySource.key] as? CaptureRecoverySource else { throw error }
      let rows = try source.rows()
      var input = try values.nestedUnkeyedContainer(forKey: .items)
      guard input.count == rows.count else { throw error }
      var healthy = [QueuedCapture](), damaged = [IsolatedCapture]()
      while !input.isAtEnd {
        let index = input.currentIndex
        let element = try input.superDecoder()
        do { healthy.append(try QueuedCapture(from: element)) }
        catch is DecodingError { damaged.append(try IsolatedCapture(row: rows[index], owner: source.owner)) }
      }
      guard !damaged.isEmpty else { throw error }
      // If damage introduced a duplicate identity, uploading its apparent
      // neighbor could consume the same idempotency key for a different body.
      let held = Set(((isolated ?? []) + damaged).flatMap { $0.reservedIDs.captures })
      if !held.isEmpty {
        for item in healthy where held.contains(item.id) {
          let row = try JSONSerialization.jsonObject(with: JSONEncoder().encode(item))
          damaged.append(try IsolatedCapture(row: row, owner: source.owner))
        }
      }
      items = healthy.filter { !held.contains($0.id) }
      isolated = (isolated ?? []) + damaged
    }
  }
  mutating func enqueue(_ item: QueuedCapture) {
    if !items.contains(where: { $0.id == item.id }) { items.append(item) }
  }
  mutating func acknowledge(_ id: UUID) { items.removeAll { $0.id == id } }
}
struct QueuedVoiceTranscription: Codable, Equatable, Identifiable, Sendable {
  var id: UUID
  var recordID: String
  var expectedVersion: Int
  var blocked: Bool? = nil
  // Nil belongs only to an older admitted/retry body which omitted selection.
  var assetID: String? = nil
  var retryAfter: Date? = nil { didSet { retryTimer = DeliveryTimer(retryAfter) } }
  var retryTimer: DeliveryTimer? = nil
  var retryDeadline: Date? { retryTimer?.projected(for: retryAfter) ?? retryAfter }
  // Local admission gate only. Do not change replay request bodies.
  var requiresAttachmentPlacement: Bool? = nil
  // Keep a pre-upgrade retry byte-compatible. Never infer this from a later read.
  var expectedUpdatedAt: String? = nil
}
struct QueuedVoiceFeedback: Codable, Equatable, Identifiable, Sendable {
  var id: UUID
  var recordID: String
  var expectedVersion: Int
  var jobID: String? = nil
  var needsReview: Bool? = nil
  // New explicit post-ASR choices include that derived layer; older receipts
  // retain the exact body omission they were originally admitted with.
  var includeTranscript: Bool? = nil
}
struct CachedAgentConversation: Codable, Sendable {
  var conversationID: String
  var messages: [ServiceMessage] = []
  var nextCursor: String? = nil
  var agentName: String? = nil
  var agentIdentity: AgentIdentity? = nil
}
struct RecordReplySummary: Codable, Equatable, Sendable {
  var recordID: String
  var count: Int
  var latestMessageID: String
  var latestCreatedAt: String? = nil
  func hasUnread(lastReadMessageID: String?) -> Bool { count > 0 && latestMessageID != lastReadMessageID }
  enum CodingKeys: String, CodingKey {
    case recordID = "recordId", count, latestMessageID = "latestMessageId", latestCreatedAt
  }
  static func isCitedReply(_ message: ServiceMessage, in conversationID: String) -> Bool {
    message.role == "assistant" && (message.status == nil || message.status == "complete")
      && message.conversationID == conversationID && message.sources?.isEmpty == false
  }
  static func index(messages: [ServiceMessage], conversationID: String?, summaries: [String: Self] = [:]) -> [String: Self] {
    guard let conversationID else { return [:] }
    var grouped: [String: [String: ServiceMessage]] = [:]
    for message in messages where isCitedReply(message, in: conversationID) {
      for id in Set((message.sources ?? []).map(\.recordID)) { grouped[id, default: [:]][message.id] = message }
    }
    var result: [String: Self] = [:]
    for (recordID, values) in grouped {
      let latest = values.values.max { $0.createdAt < $1.createdAt || ($0.createdAt == $1.createdAt && $0.id < $1.id) }!
      result[recordID] = Self(recordID: recordID, count: values.count, latestMessageID: latest.id, latestCreatedAt: latest.createdAt)
    }
    for (recordID, summary) in summaries {
      guard let boundary = summary.latestCreatedAt else {
        if summary.count >= (result[recordID]?.count ?? 0) { result[recordID] = summary }
        continue
      }
      let newer = (grouped[recordID] ?? [:]).values.filter {
        $0.createdAt > boundary || ($0.createdAt == boundary && $0.id > summary.latestMessageID)
      }
      if let latest = newer.max(by: { $0.createdAt < $1.createdAt || ($0.createdAt == $1.createdAt && $0.id < $1.id) }) {
        result[recordID] = Self(recordID: recordID, count: summary.count + newer.count, latestMessageID: latest.id, latestCreatedAt: latest.createdAt)
      } else { result[recordID] = summary }
    }
    return result
  }
}

struct RecordReplyContext: Identifiable, Sendable {
  let record: ServiceRecord
  let owner: WorkspaceIdentity
  let sessionID: UUID
  var id: String { record.id + "|" + sessionID.uuidString }
}

enum ReplyIndicatorState: Equatable, Sendable {
  case queued, working, ready, attention
}

struct QueuedRecordFeedback: Codable, Equatable, Sendable {
  var id: UUID
  var recordID: String
  var version: Int
  var includeTranscript = false
  var captureEvent: Bool? = nil
  var retryRunID: String? = nil
  var runID: String? = nil
  var issue: String? = nil
  var expectedUpdatedAt: String? = nil
  // Only written after checking the original and every attachment revision.
  var verifiedCaptureSource: Bool? = nil
  // Older automatic requests used the original capture UUID as their key.
  var isCaptureFeedback: Bool { captureEvent ?? (retryRunID == nil && UUID(uuidString: recordID) == id) }
  func canRestore(in records: [ServiceRecord]) -> Bool {
    guard isCaptureFeedback, runID == nil, verifiedCaptureSource != true else { return true }
    // Legacy replies for Files and new media shared an idempotency format.
    // Never infer consent from an attachment or a different edition.
    guard let record = records.first(where: { $0.id == recordID }), record.version == version,
      expectedUpdatedAt == nil || expectedUpdatedAt == record.updatedAt else { return false }
    if includeTranscript {
      return record.kind == "audio" && record.recordingIDs.count == 1 && record.assets?.count == 1
    }
    return record.kind == "text" && (record.assets ?? []).isEmpty
  }
}

struct RecordFeedbackWork: Codable, Equatable, Sendable {
  var recordID: String
  var version: Int
  var agentID: String
  var kind: String
  var status: String
  var runID: String
  var conversationID: String?
  var messageID: String?
  var updatedAt: String
  var text: String
  enum CodingKeys: String, CodingKey {
    case recordID = "recordId", agentID = "agentId", runID = "runId"
    case conversationID = "conversationId", messageID = "messageId"
    case version, kind, status, updatedAt, text
  }
  var indicator: ReplyIndicatorState? {
    switch status {
    case "pending", "running", "waiting_for_agent": .working
    case "complete": messageID == nil ? nil : .ready
    case "failed", "cancelled", "awaiting_approval": .attention
    default: nil
    }
  }
}

struct SentReplyStatus: Codable, Equatable, Sendable {
  var runID: String
  var status: String
  var resultID: String?
  var issue: String? = nil
  var canRetry: Bool? = nil
  var indicator: ReplyIndicatorState {
    switch status {
    case "complete": resultID == nil ? .working : .ready
    case "failed", "cancelled", "awaiting_approval": .attention
    default: .working
    }
  }
}

enum RecordReplyTimeline {
  static func merging(_ cached: [ServiceMessage], with incoming: [ServiceMessage]) -> [ServiceMessage] {
    var unique = Dictionary(cached.map { ($0.id, $0) }, uniquingKeysWith: { _, last in last })
    for message in incoming { unique[message.id] = message }
    return unique.values.sorted { $0.createdAt > $1.createdAt || ($0.createdAt == $1.createdAt && $0.id > $1.id) }
  }
}
struct RecordSearchHistory: Codable, Equatable, Sendable {
  var queries: [String] = []
  var openedIDs: [String] = []

  mutating func remember(query: String?, openedID: String?) {
    if let query, !query.isEmpty {
      queries.removeAll { $0.caseInsensitiveCompare(query) == .orderedSame }
      queries.insert(query, at: 0)
      queries = Array(queries.prefix(6))
    }
    if let openedID {
      openedIDs.removeAll { $0 == openedID }
      openedIDs.insert(openedID, at: 0)
      openedIDs = Array(openedIDs.prefix(6))
    }
  }
}
struct NoteResearchScope: Codable, Hashable, Sendable {
  let q: String
  let tag: String?
  let capturedFrom: String?
  let kind: String?
  var capturedBefore: String? = nil

  func researchText(verbatim: Bool) -> String { verbatim ? q : question }

  var question: String {
    if q.hasSuffix("?") || q.hasSuffix("？") { return q }
    if q.range(of: "\\p{Han}", options: .regularExpression) != nil {
      return "我的笔记里有哪些内容和「\(q)」相关？"
    }
    return "What do my notes say about “\(q)”?"
  }

  var request: [String: String] {
    var value = ["q": q, "sort": "newest", "match": "literal"]
    value["tag"] = tag
    value["captured_from"] = capturedFrom
    value["captured_before"] = capturedBefore
    value["kind"] = kind
    return value
  }
}

struct NoteResearchSession: Codable, Equatable, Sendable {
  struct Question: Codable, Equatable, Sendable {
    let id: UUID
    let text: String
    var scope: NoteResearchScope? = nil
  }

  let id: UUID
  let keyword: String
  var scope: NoteResearchScope? = nil
  var conversationID: String? = nil
  var pending: Question? = nil
  var runID: String? = nil
}

// Owned by the same protected account file and revision writer as Main.
// Never use a record ID alone: the original and its transcript are distinct.
struct CachedCardSession: Codable, Sendable {
  struct Turn: Codable, Sendable {
    let id: UUID
    let body: Data
    let text: String
    let insight: Bool
    let record: ServiceRecord
    var blocked: String?
  }
  let recordID: String
  var draft = ""
  var binding: NoteDiscussionBinding?
  var shared = false
  var messages: [ServiceMessage] = []
  var pending: Turn?
  var cursor: String?

  static func key(_ record: ServiceRecord) -> String { record.attachmentReference.citationKey }
  mutating func keepLatest(_ values: [ServiceMessage]) {
    var size = 0
    let encoder = JSONEncoder()
    messages = values.suffix(50).reversed().map { message in
      var local = message
      local.answerView = nil
      return local
    }.prefix { row in
      guard let bytes = try? encoder.encode(row) else { return false }
      size += bytes.count
      return size <= 256 * 1024
    }.reversed()
  }
}

// Point at the existing account-scoped staged recording. Never persist an
// absolute path, audio bytes, transcript, or another copy of a draft here.
struct SavedNoteAudioLocation: Codable, Sendable, Equatable {
  let mediaID: UUID
  let fileExtension: String
  let assetID: String
  init?(media: ChatMediaDraft, asset: ServiceAsset, owner: WorkspaceIdentity) {
    guard media.owner == owner, media.kind == "audio", media.asset?.id == asset.id,
      asset.mimeType?.lowercased().hasPrefix("audio/") == true,
      asset.userID.map({ UUID(uuidString: $0) == owner.userID }) ?? true,
      media.size > 0, media.size == asset.sizeBytes, !media.sha256.isEmpty,
      media.sha256 == asset.sha256 else { return nil }
    mediaID = media.id
    fileExtension = media.fileExtension
    assetID = asset.id
  }
}

// Only the exact saved version seen at the time of the gesture is eligible.
// No note body, transcript or attachment is duplicated in the deletion queue.
struct DeferredRecordDeletion: Identifiable, Codable, Equatable, Sendable {
  enum Phase: String, Codable, Sendable { case waiting, submitted, review }
  let id: UUID
  let recordID: String
  let version: Int
  let updatedAt: String
  let capturedAt: String
  let voiceJob: String?
  var phase: Phase = .waiting

  init?(_ record: ServiceRecord) {
    guard record.version > 0, let updated = record.updatedAt,
      RecordTimestamp.date(updated) != nil, RecordTimestamp.date(record.capturedAt) != nil else { return nil }
    id = UUID()
    recordID = record.id
    version = record.version
    updatedAt = updated
    capturedAt = record.capturedAt
    voiceJob = record.voiceJobToRetire
  }
  func matches(_ record: ServiceRecord) -> Bool {
    record.id == recordID && record.version == version && record.updatedAt == updatedAt &&
      record.capturedAt == capturedAt && record.voiceJobToRetire == voiceJob
  }
}

struct CachedWorkspace: Codable, Sendable {
  var identity: WorkspaceIdentity
  var cardDiscussions: [String: CachedCardSession]? = nil
  var lastVerifiedCardAI: Bool? = nil
  var records: [ServiceRecord] = []
  var messages: [ServiceMessage] = []
  var primaryConversationID: String? = nil
  var sharedConversationID: String? = nil
  var agentChats: [String: CachedAgentConversation]? = nil
  var selectedConversationAgentID: String? = nil
  var recordReplySummaries: [String: RecordReplySummary]? = nil
  var recordReplyReadIDs: [String: String]? = nil
  var recordReplyMessages: [String: [ServiceMessage]]? = nil
  var recordFeedbackQueue: [String: QueuedRecordFeedback]? = nil
  var recordFeedbackWork: [String: RecordFeedbackWork]? = nil
  var sentReplyStatuses: [String: SentReplyStatus]? = nil
  var pending = CaptureOutbox()
  var savedNoteAudio: [String: SavedNoteAudioLocation]? = nil
  var pendingTranscriptions: [QueuedVoiceTranscription]? = nil
  // Lets already-enabled recording intent survive offline startup. Service
  // permission remains authoritative when the durable job reaches the backend.
  var lastVerifiedVoiceTranscriptionAvailability: Bool? = nil
  var lastVerifiedSharedVoiceJobs: Bool? = nil
  // An offline editor can stage local originals. Sending them still requires
  // an up-to-date server capability and the matching account.
  var lastVerifiedNoteAttachmentEdits: Bool? = nil
  var pendingVoiceFeedback: [QueuedVoiceFeedback]? = nil
  var pendingMessages: [QueuedMessage] = []
  // Bounded and scoped to this account cache. Retain receipts needed by
  // accepted sends and recovered messages even if the account writes heavily.
  var noteQuoteReceipts: [NoteQuoteReceipt]? = nil
  mutating func rememberQuote(_ receipt: NoteQuoteReceipt, protecting drafts: [SourceReference]) {
    var recent = noteQuoteReceipts ?? []
    if let known = recent.last(where: { $0.operation == receipt.operation }) {
      // A retry cannot redirect a previously confirmed question.
      guard known == receipt else { return }
      recent.removeAll { $0.operation == receipt.operation }
    }
    recent.append(receipt)
    if recent.count > 256 {
      let saved = (pendingMessages + (messageDrafts ?? [])).flatMap(\.sources)
      let needed = Set((drafts + saved).compactMap(\.localOperation))
      recent = recent.dropLast(256).filter { needed.contains($0.operation) } + recent.suffix(256)
    }
    noteQuoteReceipts = recent
  }
  func confirmedQuote(_ source: SourceReference) -> SourceReference? {
    guard let op = source.localOperation else { return source.version > 0 ? source : nil }
    return noteQuoteReceipts?.last { $0.operation == op }?.resolve(source)
  }
  var mediaDrafts: [QueuedCapture]? = nil
  // Written in the same snapshot as the original. A recorder manifest can
  // outlive the writer, including after the user removes the attachment.
  var writingRecordingClaims: Set<UUID>? = nil
  var messageDrafts: [QueuedMessage]? = nil
  var writingDraft: RecordWritingDraft? = nil
  // Written in the same atomic commit as the edit. A crash between that
  // commit and closing the editor must not resurrect an accepted draft.
  var acceptedEditorDrafts: [String: UUID]? = nil
  var recordSearchHistory: RecordSearchHistory? = nil
  var noteResearchSession: NoteResearchSession? = nil
  var recordTrashSyncBarriers: [String: Int]? = nil
  var lastVerifiedTrash: Bool? = nil
  var deferredDeletions: [DeferredRecordDeletion]? = nil
  var syncCursor = "0"
  // Rotated by the disk writer on every full commit. An old autosave can
  // never resurrect a draft consumed by a later outbox commit.
  var writingEpoch: UUID? = nil
}
struct WorkspaceCache: Sendable {
  private struct MessageOnlyOutbox: Codable {
    struct Intent: Codable, Equatable {
      var text: String
      var conversationID: String?
      var acceptWhileReplying: Bool?
      var attempted: Bool?
      var composerDigest: Data?
      var preparedAt: String?
    }
    let owner: WorkspaceIdentity
    let intents: [UUID: Intent]
  }
  var root: URL
  init(
    root: URL = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)
      .first!.appendingPathComponent("Tormie-Accounts")
  ) { self.root = root }
  private struct WritingCheckpoint: Codable {
    let owner: WorkspaceIdentity
    let epoch: UUID
    let draft: RecordWritingDraft?
  }
  func writingURL(_ owner: WorkspaceIdentity) -> URL {
    root.appendingPathComponent(owner.storageKey + ".writing")
  }
  func editorDirectory(_ owner: WorkspaceIdentity) -> URL {
    root.appendingPathComponent(owner.storageKey + ".record-edits", isDirectory: true)
  }
  func editorDraft(_ slot: RecordEditDraft.Slot) throws -> RecordEditDraft? {
    let url = editorDirectory(slot.owner).appendingPathComponent(slot.filename)
    guard let data = try readIfPresent(url) else { return nil }
    let draft = try JSONDecoder().decode(RecordEditDraft.self, from: data)
    guard draft.validates(slot) else { throw WorkspaceError.storage }
    return draft
  }
  func writeEditorDraft(_ draft: RecordEditDraft?, in slot: RecordEditDraft.Slot) throws {
    var folder = editorDirectory(slot.owner)
    let url = folder.appendingPathComponent(slot.filename)
    guard let draft else {
      do { try FileManager.default.removeItem(at: url) } catch CocoaError.fileNoSuchFile {}
      return
    }
    guard draft.validates(slot) else { throw WorkspaceError.storage }
    if !FileManager.default.fileExists(atPath: folder.path) {
      try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true,
        attributes: [.posixPermissions: 0o700])
    }
    var values = URLResourceValues()
    values.isExcludedFromBackup = true
    try folder.setResourceValues(values)
    try writeProtected(JSONEncoder().encode(draft), to: url)
  }
  func saveWriting(_ draft: RecordWritingDraft?, owner: WorkspaceIdentity, epoch: UUID) throws {
    let checkpoint = WritingCheckpoint(owner: owner, epoch: epoch, draft: draft)
    try writeProtected(JSONEncoder().encode(checkpoint), to: writingURL(owner))
  }
  private func readIfPresent(_ url: URL) throws -> Data? {
    // fileExists also returns false for inaccessible paths. Only genuine
    // absence may initialize an empty workspace.
    do { return try Data(contentsOf: url) }
    catch CocoaError.fileReadNoSuchFile { return nil }
  }
  func load(identity: WorkspaceIdentity) throws -> CachedWorkspace? {
    let url = root.appendingPathComponent(identity.storageKey + ".json")
    let checkpoint = try readIfPresent(writingURL(identity))
    guard let bytes = try readIfPresent(url) else {
      guard checkpoint == nil, try messageOnlyIntents(identity).isEmpty else { throw WorkspaceError.storage }
      return nil
    }
    let decoder = JSONDecoder()
    decoder.userInfo[CaptureRecoverySource.key] = CaptureRecoverySource(owner: identity, bytes: bytes)
    var value = try decoder.decode(CachedWorkspace.self, from: bytes)
    guard value.identity == identity, Set(value.records.map(\.id)).count == value.records.count,
      value.pending.isolated?.allSatisfy({ $0.owner == identity }) != false else {
      throw WorkspaceError.storage
    }
    // Retire only ambiguous, unsubmitted legacy automation. Uploaded notes,
    // manual requests, running work and the user's originals remain intact.
    if let queue = value.recordFeedbackQueue {
      value.recordFeedbackQueue = queue.filter { $0.value.canRestore(in: value.records) }
    }
    if let checkpoint {
      let saved = try JSONDecoder().decode(WritingCheckpoint.self, from: checkpoint)
      guard saved.owner == identity, value.writingEpoch != nil else { throw WorkspaceError.storage }
      if saved.epoch == value.writingEpoch { value.writingDraft = saved.draft }
    }
    let intents = try messageOnlyIntents(identity)
    if !intents.isEmpty {
      func restore(_ message: QueuedMessage) -> QueuedMessage {
        guard let intent = intents[message.id] else { return message }
        var restored = message
        restored.messageOnlyText = intent.text
        restored.messageOnlyAcceptWhileReplying = intent.acceptWhileReplying
        restored.messageOnlyDeliveryAttempted = intent.attempted
        restored.messageOnlyComposerDigest = intent.composerDigest
        restored.messageOnlyPreparingAdmission = intent.preparedAt != nil ? true : nil
        if message.text.isEmpty {
          // An older binary may have checkpointed its rejected, empty send.
          restored.wireBody = nil
          restored.requestAI = true
          restored.agentID = "tormie"
          restored.conversationID = intent.conversationID ?? message.conversationID
        }
        return restored
      }
      value.pendingMessages = value.pendingMessages.map(restore)
      value.messageDrafts = value.messageDrafts?.map(restore)
      let known = Set((value.pendingMessages + (value.messageDrafts ?? [])).map(\.id))
        .union(value.messages.compactMap { UUID(uuidString: $0.id) })
      for (id, intent) in intents {
        guard !known.contains(id), let preparedAt = intent.preparedAt, intent.composerDigest != nil,
          let conversationID = intent.conversationID, conversationID == value.sharedConversationID else { continue }
        if value.messageDrafts == nil { value.messageDrafts = [] }
        // Interruption between companion and workspace writes must not send.
        value.messageDrafts?.append(restore(QueuedMessage(id: id, text: "", sources: [], requestAI: true,
          createdAt: preparedAt, agentID: "tormie", conversationID: conversationID)))
      }
    }
    return value
  }
  @discardableResult func save(_ value: CachedWorkspace) throws -> UUID {
    try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
    var values = URLResourceValues()
    values.isExcludedFromBackup = true
    var folder = root
    try folder.setResourceValues(values)

    let owner = value.identity
    var intents: [UUID: MessageOnlyOutbox.Intent] = [:]
    for item in value.pendingMessages + (value.messageDrafts ?? []) {
      if let text = item.messageOnlyText {
        intents[item.id] = .init(text: text, conversationID: item.conversationID, acceptWhileReplying: item.messageOnlyAcceptWhileReplying,
          attempted: item.messageOnlyDeliveryAttempted, composerDigest: item.messageOnlyComposerDigest,
          preparedAt: item.messageOnlyPreparingAdmission == true ? item.createdAt : nil)
      }
    }
    let previous = try messageOnlyIntents(owner)
    // Protect new or edited text before publishing its placeholder. Keep any
    // retired intent until the workspace confirms its corresponding removal.
    let staged = previous.merging(intents, uniquingKeysWith: { _, current in current })
    if staged != previous { try saveMessageOnlyIntents(staged, owner: owner) }
    var legacy = value
    let epoch = UUID()
    legacy.writingEpoch = epoch
    if !intents.isEmpty {
      func placeholder(_ message: QueuedMessage) -> QueuedMessage {
        guard message.messageOnlyText != nil else { return message }
        var placeholder = message
        placeholder.text = ""; placeholder.wireBody = nil; placeholder.messageOnlyText = nil
        placeholder.messageOnlyAcceptWhileReplying = nil; placeholder.messageOnlyDeliveryAttempted = nil
        placeholder.messageOnlyComposerDigest = nil; placeholder.messageOnlyPreparingAdmission = nil
        return placeholder
      }
      legacy.pendingMessages = value.pendingMessages.map(placeholder)
      legacy.messageDrafts = value.messageDrafts?.map(placeholder)
    }
    try writeProtected(JSONEncoder().encode(legacy), to: root.appendingPathComponent(owner.storageKey + ".json"))
    // Cleanup is optional. The new epoch invalidates the previous checkpoint
    // at the very same atomic replace that publishes the queue and cursor.
    try? FileManager.default.removeItem(at: writingURL(owner))
    if staged != intents { try? saveMessageOnlyIntents(intents, owner: owner) }
    return epoch
  }
  private func messageOnlyURL(_ owner: WorkspaceIdentity) -> URL {
    root.appendingPathComponent("chat-drafts").appendingPathComponent(owner.storageKey).appendingPathComponent("message-only.json")
  }
  private func messageOnlyIntents(_ owner: WorkspaceIdentity) throws -> [UUID: MessageOnlyOutbox.Intent] {
    let url = messageOnlyURL(owner)
    guard let bytes = try readIfPresent(url) else { return [:] }
    let value = try JSONDecoder().decode(MessageOnlyOutbox.self, from: bytes)
    guard value.owner == owner else { throw WorkspaceError.storage }
    return value.intents
  }
  private func saveMessageOnlyIntents(_ intents: [UUID: MessageOnlyOutbox.Intent], owner: WorkspaceIdentity) throws {
    let url = messageOnlyURL(owner)
    if intents.isEmpty {
      if FileManager.default.fileExists(atPath: url.path) { try FileManager.default.removeItem(at: url) }
      return
    }
    try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
    try writeProtected(JSONEncoder().encode(MessageOnlyOutbox(owner: owner, intents: intents)), to: url)
  }
  func eraseMessageOnly(_ owner: WorkspaceIdentity) throws { try saveMessageOnlyIntents([:], owner: owner) }
  private func writeProtected(_ data: Data, to url: URL) throws {
    #if os(iOS)
    try data.write(to: url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
    #else
    try data.write(to: url, options: .atomic)
    #endif
  }
}
// Wire models are defined alongside the service client.

struct ChatReferenceDay: Codable, Equatable, Sendable {
  let date: String
  let timezone: String
  init(at instant: Date = Date(), timeZone: TimeZone = .current) {
    let formatter = DateFormatter()
    formatter.locale = Locale(identifier: "en_US_POSIX")
    formatter.calendar = Calendar(identifier: .gregorian)
    formatter.timeZone = timeZone
    formatter.dateFormat = "yyyy-MM-dd"
    date = formatter.string(from: instant)
    timezone = timeZone.identifier
  }
}

struct NoteEditTarget: Codable, Equatable, Sendable {
  let recordID: String
  let version: Int

  func matches(_ source: SourceReference) -> Bool {
    recordID.lowercased() == source.recordID.lowercased() && version == source.version
      && source.coordinate == "original_text" && source.purpose == "reference"
      && !source.quote.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
  }
}

struct QueuedMessage: Codable, Equatable, Identifiable, Sendable {
  var id = UUID()
  var text: String
  var sources: [SourceReference]
  var requestAI: Bool
  var createdAt: String
  var attachments: [ChatMediaDraft]? = nil
  var wireBody: Data? = nil
  var analyzeImages: Bool? = nil
  var notBefore: Date? = nil { didSet { undoTimer = DeliveryTimer(notBefore) } }
  var undoTimer: DeliveryTimer? = nil
  var undoDeadline: Date? { undoTimer?.projected(for: notBefore) ?? notBefore }
  // Frozen at admission, before uploads or other network work. Nil preserves
  // the pre-Agent primary conversation contract for existing queued messages.
  var agentID: String? = nil
  var conversationID: String? = nil
  var feedbackReplyID: String? = nil
  var noteResearch: Bool? = nil
  var noteEditTarget: NoteEditTarget? = nil
  var noteEditTargetChanged: Bool? = nil
  var reviewingQuotes: Bool? = nil
  var rejectedQuote: Bool? = nil
  var hasLocalQuotes: Bool { sources.contains { $0.localOperation != nil } }
  var canReviewQuotes: Bool { hasLocalQuotes || reviewingQuotes == true }
  var referenceDay: ChatReferenceDay? = nil
  // Keep these words out of the legacy text and wire body. An older app
  // reopening this outbox can only attempt an empty ordinary send.
  var messageOnlyText: String? = nil
  var messageOnlyAcceptWhileReplying: Bool? = nil
  var messageOnlyDeliveryAttempted: Bool? = nil
  var messageOnlyComposerDigest: Data? = nil
  var messageOnlyPreparingAdmission: Bool? = nil
  var displayText: String {
    get { messageOnlyText ?? text }
    set {
      if messageOnlyText != nil { messageOnlyText = newValue }
      else { text = newValue }
    }
  }
  func canUndo(at now: Date) -> Bool {
    undoDeadline.map { $0 != .distantFuture && now < $0 } == true && wireBody == nil && messageOnlyDeliveryAttempted != true
  }
}

enum ChatMessageShare {
  static func text(_ message: ServiceMessage) -> String {
    if !message.text.isEmpty { return message.text }
    let filenames = (message.sources ?? []).flatMap { $0.assets ?? [] }.compactMap(\.filename)
    return filenames.isEmpty ? "Attached original" : filenames.joined(separator: "\n")
  }
}

extension ServiceMessage {
  var inlineCitationSources: [SourceReference] { citationSources ?? sources ?? [] }
  var replySourceList: [SourceReference] {
    var seen = Set<String>()
    return ((sources ?? []) + (memorySources ?? []) + (citationSources ?? [])).filter {
      seen.insert($0.citationKey).inserted
    }
  }
  var canPrepareReply: Bool {
    UUID(uuidString: id) != nil && (role == "user" || role == "assistant") && (status == nil || status == "complete")
  }
}


struct ChatTimelineRow: Identifiable, Equatable {
  enum Content: Equatable { case message(ServiceMessage), pending(QueuedMessage), replying(String) }
  let id: String
  let content: Content
  var partialText: String? = nil
  var failure: String? = nil
  var fromUser: Bool {
    switch content { case .message(let message): message.role == "user"; case .pending: true; case .replying: false }
  }
  var timestamp: String? {
    switch content { case .message(let message): message.createdAt; case .pending(let message): message.createdAt; case .replying: nil }
  }
  var message: ServiceMessage? { if case .message(let message) = content { message } else { nil } }
}
struct ChatRunActivity: Identifiable {
  let id: String
  let requests: [ChatToolRequest]
}

struct ChatTimelineActivity {
  var byRow: [String: [ChatRunActivity]] = [:]
  var unplaced: [ChatRunActivity] = []
}

// One element per native List cell. Keep tool editors outside the message
// menu without asking List to build every message to discover its row count.
enum ChatListCell: Identifiable {
  case bubble(ChatTimelineRow)
  case activity(String, [ChatRunActivity])

  var id: String {
    switch self {
    case .bubble(let row): row.id
    case .activity(let id, _): "tool-activity:" + id
    }
  }
  static func cells(_ rows: [ChatTimelineRow], tools: ChatTimelineActivity) -> [Self] {
    var result: [Self] = []
    result.reserveCapacity(rows.count + tools.byRow.count)
    for row in rows {
      result.append(.bubble(row))
      if let actions = tools.byRow[row.id], !actions.isEmpty {
        result.append(.activity(row.id, actions))
      }
    }
    return result
  }
}

enum ChatTimeline {
  static func toolActivity(rows: [ChatTimelineRow], runs: [String: ServiceRun]) -> ChatTimelineActivity {
    guard !runs.isEmpty else { return ChatTimelineActivity() }
    let rowIDs = Set(rows.map(\.id))
    var assistantRows: [String: String] = [:]
    var userRows: [String: String] = [:]
    for row in rows {
      guard let message = row.message else { continue }
      if row.fromUser { userRows[message.id.lowercased()] = row.id }
      else { assistantRows[message.id.lowercased()] = row.id }
    }

    var result = ChatTimelineActivity()
    for (id, run) in runs.sorted(by: { $0.key < $1.key }) {
      let requests = (run.toolRequests ?? []).filter { $0.referenceDayRead != true }
      guard !requests.isEmpty else { continue }
      let activity = ChatRunActivity(id: id, requests: requests)
      let runRow = "run:" + id
      let replyRow = run.messageID.flatMap { assistantRows[$0.lowercased()] }
      let triggerRow = run.triggerMessageID.flatMap { userRows[$0.lowercased()] }
      if let row = rowIDs.contains(runRow) ? runRow : (replyRow ?? triggerRow) {
        result.byRow[row, default: []].append(activity)
      } else {
        result.unplaced.append(activity)
      }
    }
    return result
  }

  static func timeGroups(_ rows: [ChatTimelineRow], calendar: Calendar) -> [String: Date] {
    var result: [String: Date] = [:]
    var previous: Date?
    for row in rows {
      guard let stamp = row.timestamp, let date = RecordTimestamp.date(stamp) else { continue }
      if previous == nil || !calendar.isDate(date, inSameDayAs: previous!) || date.timeIntervalSince(previous!) >= 300 {
        result[row.id] = date
      }
      previous = date
    }
    return result
  }
  static func rows(messages: [ServiceMessage], pending: [QueuedMessage], active: Set<String>,
    drafts: [String: String], replyIDs: [String: String], order: [String], anchors: [String: String], errors: [String: String] = [:]) -> [ChatTimelineRow] {
    func key(_ id: String) -> String { replyIDs[id.lowercased()].map { "run:" + $0 } ?? id.lowercased() }
    let acknowledged = Set(messages.map { $0.id.lowercased() })
    let local = pending.filter { !acknowledged.contains($0.id.uuidString.lowercased()) }
    let visible = acknowledged.union(local.map { $0.id.uuidString.lowercased() })
    let slots = Set(order)
    var completed: [String: ServiceMessage] = [:]
    var rows: [ChatTimelineRow] = []
    var index = 0
    // Merge in queue order before placing replies. An unloaded trigger cannot anchor a reply.
    func appendLocal() {
      let item = local[index]
      rows.append(ChatTimelineRow(id: item.id.uuidString.lowercased(), content: .pending(item)))
      index += 1
    }
    for message in messages {
      if let id = replyIDs[message.id.lowercased()], slots.contains(id),
         let anchor = anchors[id], visible.contains(anchor.lowercased()) {
        completed[id] = message
        continue
      }
      if index < local.count, let saved = RecordTimestamp.date(message.createdAt) {
        while index < local.count, let time = RecordTimestamp.date(local[index].createdAt), time < saved {
          appendLocal()
        }
      }
      rows.append(ChatTimelineRow(id: key(message.id), content: .message(message)))
    }
    while index < local.count { appendLocal() }
    let renderedRuns = Set(rows.compactMap { $0.message.flatMap { replyIDs[$0.id.lowercased()] } })
    let runs = order + active.union(drafts.keys).subtracting(slots).sorted()
    var lastSlot: [String: String] = [:]
    for id in runs where !renderedRuns.contains(id) {
      let row: ChatTimelineRow
      if let message = completed[id] { row = ChatTimelineRow(id: "run:" + id, content: .message(message)) }
      else if active.contains(id) || drafts[id] != nil {
        row = ChatTimelineRow(id: "run:" + id, content: .replying(id), partialText: drafts[id], failure: errors[id])
      }
      else { continue }
      if let anchor = anchors[id]?.lowercased(),
        let index = rows.firstIndex(where: { $0.id == (lastSlot[anchor] ?? key(anchor)) }) {
        rows.insert(row, at: index + 1)
        lastSlot[anchor] = row.id
      } else { rows.append(row) }
    }
    return rows
  }
}

/// Streamed text and selection changes reuse time groups without ISO parsing.
final class ChatTimeGroupCache {
  private struct Stamp: Equatable { let id: String; let timestamp: String? }
  private var stamps: [Stamp] = []
  private var calendar: Calendar?
  private var value: [String: Date] = [:]
  func groups(_ rows: [ChatTimelineRow], calendar: Calendar) -> [String: Date] {
    let next = rows.map { Stamp(id: $0.id, timestamp: $0.timestamp) }
    if self.calendar == calendar && stamps == next { return value }
    stamps = next; self.calendar = calendar
    value = ChatTimeline.timeGroups(rows, calendar: calendar)
    return value
  }
}

// Disk I/O and JSON encoding stay off the UI actor. Revision checks prevent a
// delayed snapshot from overwriting a newer queue or sync cursor.
// A workspace snapshot can be captured by a second writer before a local
// decision reaches disk. Only the write owning that decision may commit it.
// These tokens travel with in-memory writes and never enter the JSON cache.
enum UncommittedWorkspaceDecision: Sendable {
  case voiceHold(id: UUID, held: Bool?, blocked: Bool?)
  case unsentVoice(message: QueuedMessage, replacement: UUID, predecessors: Set<UUID>)
  case queuedDeletion(UUID)
  case cancelledDeletion(DeferredRecordDeletion)
  case submittedDeletion(UUID)

  func restorePrevious(in value: inout CachedWorkspace) {
    switch self {
    case let .voiceHold(id, held, blocked):
      guard let index = value.pending.items.firstIndex(where: { $0.id == id }) else { return }
      value.pending.items[index].heldVoiceDraft = held
      value.pending.items[index].syncBlocked = blocked
    case let .unsentVoice(message, replacement, predecessors):
      value.messageDrafts?.removeAll { $0.id == replacement }
      guard !value.pendingMessages.contains(where: { $0.id == message.id }) else { return }
      // This may be a middle item. Keep surviving predecessors ahead of it
      // and place it before every later arrival, even if the old tail left.
      let index = value.pendingMessages.firstIndex { !predecessors.contains($0.id) } ?? value.pendingMessages.count
      value.pendingMessages.insert(message, at: index)
    case let .queuedDeletion(id):
      value.deferredDeletions?.removeAll { $0.id == id }
    case let .submittedDeletion(id):
      if let index = value.deferredDeletions?.firstIndex(where: { $0.id == id && $0.phase == .submitted }) {
        value.deferredDeletions?[index].phase = .waiting
      }
    case let .cancelledDeletion(item):
      if value.deferredDeletions?.contains(where: { $0.recordID == item.recordID }) != true {
        value.deferredDeletions = (value.deferredDeletions ?? []) + [item]
      }
    }
  }
}

actor WorkspaceDisk {
  private let cache: WorkspaceCache
  nonisolated let chatDraftRoot: URL
  init(cache: WorkspaceCache = WorkspaceCache()) {
    self.cache = cache; chatDraftRoot = cache.root.appendingPathComponent("chat-drafts")
  }
  private struct Commit {
    var revision = -1
    var confirmedDecisions = Set<UUID>()
    var epoch: UUID?
    var draftRevision = -1
    var draft: RecordWritingDraft?
  }
  private var commits: [String: Commit] = [:]
  private var erased: Set<String> = []
  private var unreadable: Set<String> = []

  func erase(identity: WorkspaceIdentity) throws {
    let key = identity.storageKey
    erased.insert(key)
    commits[key] = nil
    var failed = false
    for file in [cache.root.appendingPathComponent(key + ".json"), cache.writingURL(identity), cache.editorDirectory(identity)] {
      do { try FileManager.default.removeItem(at: file) }
      catch CocoaError.fileNoSuchFile { }
      catch { failed = true }
    }
    try cache.eraseMessageOnly(identity)
    if failed { throw WorkspaceError.storage }
  }
  func editorDraft(_ slot: RecordEditDraft.Slot) throws -> RecordEditDraft? {
    guard !erased.contains(slot.owner.storageKey) else { return nil }
    return try cache.editorDraft(slot)
  }
  func writeEditorDraft(_ draft: RecordEditDraft?, in slot: RecordEditDraft.Slot) throws {
    try Task.checkCancellation()
    guard !erased.contains(slot.owner.storageKey) else { throw CancellationError() }
    try cache.writeEditorDraft(draft, in: slot)
  }
  func load(identity: WorkspaceIdentity) throws -> CachedWorkspace? {
    let key = identity.storageKey
    guard !erased.contains(key) else { return nil }
    do {
      let value = try cache.load(identity: identity)
      unreadable.remove(key)
      commits[key, default: Commit()].epoch = value?.writingEpoch
      return value
    } catch {
      unreadable.insert(key)
      throw error
    }
  }
  func saveWriting(_ value: CachedWorkspace, revision: Int,
    decisions: [UUID: UncommittedWorkspaceDecision] = [:]) throws {
    let key = value.identity.storageKey
    guard !erased.contains(key), !unreadable.contains(key) else { throw WorkspaceError.storage }
    var current = commits[key] ?? Commit()
    guard revision > max(current.revision, current.draftRevision) else { return }
    // A first write (including upgrade from a legacy file) establishes a
    // durable base. Subsequent keystrokes only replace the small checkpoint.
    guard let epoch = current.epoch else {
      try save(value, revision: revision, decisions: decisions)
      return
    }
    try cache.saveWriting(value.writingDraft, owner: value.identity, epoch: epoch)
    current.draftRevision = revision
    current.draft = value.writingDraft
    commits[key] = current
  }
  func save(_ value: CachedWorkspace, revision: Int, decisions: [UUID: UncommittedWorkspaceDecision] = [:],
    confirming decision: UUID? = nil) throws {
    let key = value.identity.storageKey
    guard !erased.contains(key) else {
      if decision != nil { throw CancellationError() }
      return
    }
    guard !unreadable.contains(key) else { throw WorkspaceError.storage }
    var current = commits[key] ?? Commit()
    guard revision > current.revision else {
      if decision != nil { throw WorkspaceError.storage }
      return
    }
    // A partial write must never suppress an older, still outstanding full
    // commit. Preserve the newer draft while accepting the queue changes.
    var snapshot = value
    // If consent failed, any later snapshot taken during that wait still
    // contains the previous decision. If it succeeded, keep the new one.
    current.confirmedDecisions.formIntersection(decisions.keys)
    if let decision {
      guard decisions[decision] != nil else { throw WorkspaceError.storage }
      current.confirmedDecisions.insert(decision)
    }
    for (token, decision) in decisions where !current.confirmedDecisions.contains(token) {
      decision.restorePrevious(in: &snapshot)
    }
    if current.draftRevision > revision { snapshot.writingDraft = current.draft }
    current.epoch = try cache.save(snapshot)
    current.revision = revision
    if revision >= current.draftRevision { current.draft = nil; current.draftRevision = -1 }
    commits[key] = current
  }
}

enum RecordMerge {
  private static func stage(_ status: String) -> Int? {
    switch status {
    case "queued": return 0
    case "processing": return 1
    case "needs_review": return 2
    case "complete", "failed", "cancelled": return 3
    default: return nil
    }
  }

  private static func keepJob(_ prior: VoiceProcessing, over incoming: VoiceProcessing?) -> Bool {
    guard let incoming, incoming.recordID == prior.recordID else { return true }
    let before = RecordTimestamp.date(prior.updatedAt) ?? .distantPast
    let after = RecordTimestamp.date(incoming.updatedAt) ?? .distantPast
    if prior.id == incoming.id {
      // A busy provider can return a processing job to the queue.
      if prior.isActive && incoming.isActive && before != after { return before > after }
      if let from = stage(prior.status), let to = stage(incoming.status), from != to { return from > to }
    } else {
      // Attempt numbers restart for each saved version.
      if prior.expectedVersion != incoming.expectedVersion { return prior.expectedVersion > incoming.expectedVersion }
      if prior.attempt != incoming.attempt { return prior.attempt > incoming.attempt }
    }
    return before > after
  }

  static func apply(existing: [ServiceRecord], incoming: [ServiceRecord],
    instant: (ServiceRecord) -> Date? = { RecordTimestamp.date($0.capturedAt) }) -> [ServiceRecord] {
    guard !incoming.isEmpty else { return existing }
    var map = Dictionary(uniqueKeysWithValues: existing.map { ($0.id, $0) })
    var changed = false
    for var record in incoming {
      if let current = map[record.id], current.version > record.version { continue }
      if let current = map[record.id], current.version == record.version {
        // Restoring an original changes its timestamp without adding a version.
        // A delayed response from before the deletion must not resurrect its job.
        if current.updatedAt != record.updatedAt,
          let before = current.updatedAt.flatMap(RecordTimestamp.date),
          let after = record.updatedAt.flatMap(RecordTimestamp.date), before != after {
          if after > before { map[record.id] = record; changed = true }
          continue
        }
        if let prior = current.voiceProcessing, prior.recordID == record.id, keepJob(prior, over: record.voiceProcessing) {
          record.voiceProcessing = prior
        }
      }
      if map[record.id] == record { continue }
      map[record.id] = record
      changed = true
    }
    guard changed else { return existing }
    let timed: [(record: ServiceRecord, time: Double)] = map.values.map { record in
      (
        record: record,
        time: instant(record)?.timeIntervalSince1970 ?? 0
      )
    }
    return timed.sorted { a, b in a.time > b.time || (a.time == b.time && a.record.id > b.record.id)
    }.map(\.record)
  }
}

// Value format styles avoid the per-record ICU formatter cost of the former
// main-thread merge and grouping paths. Both wire timestamp forms remain valid.
enum RecordTimestamp {
  private static let whole = Date.ISO8601FormatStyle(includingFractionalSeconds: false)
  private static let fractional = Date.ISO8601FormatStyle(includingFractionalSeconds: true)
  static func date(_ timestamp: String) -> Date? {
    (try? fractional.parse(timestamp)) ?? (try? whole.parse(timestamp))
  }
  // A local clock can show the same minute twice during a backwards
  // transition. Test the actual offset on either side, including half-hour
  // changes, without changing the instant that sorts and groups the record.
  static func noteLabel(_ date: Date, timeZone: TimeZone) -> String {
    cardLabel(date, timeZone: timeZone) + (repeatedOffset(date, timeZone: timeZone).map { " " + $0 } ?? "")
  }
  static func repeatedOffset(_ date: Date, timeZone: TimeZone) -> String? {
    let offset = timeZone.secondsFromGMT(for: date)
    for delta in [-86_400.0, 86_400.0] {
      let other = timeZone.secondsFromGMT(for: date.addingTimeInterval(delta))
      guard other != offset,
        timeZone.secondsFromGMT(for: date.addingTimeInterval(Double(offset - other))) == other else { continue }
      return offsetLabel(offset)
    }
    return nil
  }
  private static func offsetLabel(_ seconds: Int) -> String {
    let minutes = abs(seconds / 60)
    return String(format: "UTC%@%02d:%02d", seconds < 0 ? "−" : "+", minutes / 60, minutes % 60)
  }
  static func captureLabel(_ date: Date, original: String?, viewing: TimeZone) -> String? {
    guard let original, let source = TimeZone(identifier: original) else { return nil }
    let offset = source.secondsFromGMT(for: date)
    guard offset != viewing.secondsFromGMT(for: date) else { return nil }
    return cardLabel(date, timeZone: source) + " " + offsetLabel(offset)
  }
  static func cardLabel(_ date: Date, timeZone: TimeZone) -> String {
    date.formatted(Date.VerbatimFormatStyle(
      format: "\(year: .defaultDigits)-\(month: .twoDigits)-\(day: .twoDigits) \(hour: .twoDigits(clock: .twentyFourHour, hourCycle: .zeroBased)):\(minute: .twoDigits)",
      locale: Locale(identifier: "en_US_POSIX"), timeZone: timeZone,
      calendar: Calendar(identifier: .gregorian)))
  }
}

struct ProductionEndpointSelection: Equatable {
  var address: String
  var switchedFromLegacy: Bool
  var showWorkspaceNotice: Bool
}

// This changes only a server preference. Credentials, caches, original records,
// UUIDs and queues remain in their existing origin-bound stores.
enum ProductionEndpoint {
  static let production = "https://api.tormie.com"
  // Match the retired default without shipping its private address.
  private static let legacyDefaultDigest: [UInt8] = [
    0xdd, 0x63, 0x5e, 0x58, 0x43, 0x41, 0x6c, 0x89,
    0x7d, 0xb9, 0x8b, 0x24, 0x67, 0x51, 0xe0, 0x5d,
    0x2f, 0xb7, 0x23, 0xa1, 0x99, 0x10, 0x2e, 0xed,
    0xcd, 0xf0, 0xfe, 0x6d, 0x22, 0xe9, 0xb3, 0x46
  ]
  static let serverKey = "tormie.live.server"
  static let appliedKey = "tormie.production.endpoint-selection.v1"
  static let previousKey = "tormie.production.previous-server.v1"
  static let noticeKey = "tormie.production.workspace-notice.v1"

  static func select(
    bundleID: String?,
    environmentOverride: String?,
    defaults: UserDefaults,
    legacyDigest: [UInt8] = legacyDefaultDigest
  ) -> ProductionEndpointSelection {
    // An explicit process setting is not a persisted user choice. QA/development
    // overrides must not consume the production app's one-time selection.
    if let environmentOverride {
      return ProductionEndpointSelection(address: environmentOverride, switchedFromLegacy: false, showWorkspaceNotice: false)
    }
    var address = defaults.string(forKey: serverKey) ?? production
    var switched = false
    if bundleID == "com.tormie.app", !defaults.bool(forKey: appliedKey) {
      if SHA256.hash(data: Data(address.utf8)).elementsEqual(legacyDigest) {
        defaults.set(address, forKey: previousKey)
        defaults.set(production, forKey: serverKey)
        defaults.set(true, forKey: noticeKey)
        address = production
        switched = true
      }
      // Consume this once for every real production startup, including clean
      // installs and custom origins. A later manual legacy recovery choice wins.
      defaults.set(true, forKey: appliedKey)
    }
    let showNotice = bundleID == "com.tormie.app" && address == production && defaults.bool(forKey: noticeKey)
    return ProductionEndpointSelection(address: address, switchedFromLegacy: switched, showWorkspaceNotice: showNotice)
  }

  static func acknowledgeNotice(defaults: UserDefaults) {
    defaults.set(false, forKey: noticeKey)
  }
}
