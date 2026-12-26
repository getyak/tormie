import Foundation

/// A mixed note belongs to every media type it contains. Text is text-only.
enum NoteMediaKind: String, CaseIterable, Identifiable, Sendable {
  case all = "Any type", text = "Text", photo = "Photos", audio = "Voice", video = "Video"
  var id: Self { self }
  var symbol: String {
    switch self {
    case .all: "square.stack"
    case .text: "doc.text"
    case .photo: "photo"
    case .audio: "waveform"
    case .video: "play.rectangle"
    }
  }
  func matches(_ record: ServiceRecord) -> Bool {
    func contains(_ media: String) -> Bool {
      record.kind == media || record.assets?.contains { $0.mimeType?.lowercased().hasPrefix(media + "/") == true } == true
    }
    switch self {
    case .all: return true
    case .text: return record.kind == "text" && record.assets?.isEmpty != false
    case .photo: return record.kind == "photo" || contains("image")
    case .video: return contains("video")
    case .audio: return contains("audio")
    }
  }
}

extension ServiceRecord {
  var hasOriginalAudio: Bool {
    assets?.contains(where: { $0.mimeType?.lowercased().hasPrefix("audio/") == true }) == true
  }
  var canTranscribeOriginalAudio: Bool {
    kind == "audio" && meta?.transcriptPlacement != "attachment" && (text.isEmpty || bodyIsDerivedTranscript)
      && assets?.contains(where: { $0.mimeType?.lowercased().hasPrefix("audio/") == true }) == true
  }
}

extension QueuedCapture {
  var presentsInRecordFeed: Bool { acknowledgedOriginal != nil || (kind != "audio" && kind != "video") }
  // The same stable record ID moves from local original to receipt, then
  // to recognized text. This does not make a local file a server source.
  var hasPendingVoicePlayer: Bool {
    acknowledgedOriginal == nil && kind == "audio" && localMedia?.kind == "audio"
  }
  var canWriteAudioCaption: Bool {
    hasPendingVoicePlayer && (transcriptProvider == nil || separateVoiceTranscript == true)
  }
  var localRecord: ServiceRecord {
    let revisions = textRevisions ?? []
    let start = revisions.lastIndex { $0.comparisonSource != nil } ?? revisions.startIndex
    let active = revisions[start...]
    let basis = active.first?.comparisonSource ?? acknowledgedOriginal
    let originals = recordOriginals.isEmpty ? basis?.assets ?? asset.map { [$0] } : recordOriginals.map(\.previewAsset)
    var visible = originals
    for revision in active {
      if let compared = revision.comparedRemainingAssets {
        visible = compared
        continue
      }
      if let removed = revision.removedImageIDs {
        visible?.removeAll { $0.isImage && removed.contains($0.id) }
      }
      if let additions = revision.appendedMedia {
        visible = (visible ?? []) + additions.map(\.previewAsset)
      }
    }
    let body = active.last?.text ?? text
    var metadata = basis?.meta ?? RecordMetadata(captureContext: captureContext, timezone: timezone)
    if hasPendingVoicePlayer { metadata.audioDurationSeconds = localMedia?.durationSeconds }
    if recordedWhileWriting == true { metadata.transcriptPlacement = "attachment" }
    if separateVoiceTranscript == true, let speech = localMedia?.transcript {
      metadata.textLayer = "original_text"
      metadata.transcript = TranscriptProvenance(provider: speech.provider, derived: true,
        originalAssetID: asset?.id, text: speech.text, edited: speech.provider.hasSuffix("-edited"))
    } else if hasPendingVoicePlayer, let transcriptProvider {
      metadata.textLayer = "derived_transcript"
      metadata.transcript = TranscriptProvenance(provider: transcriptProvider, derived: true,
        originalAssetID: asset?.id, text: body, edited: transcriptProvider.hasSuffix("-edited"))
    }
    if let original = basis, original.meta?.transcript?.derived == true {
      // Decide which layer was spoken before applying edits. A handwritten
      // caption can be identical to the transcript and still be independent.
      let addingCaption = active.contains { $0.captionAssetID != nil }
      let derived = original.bodyIsDerivedTranscript && !addingCaption
      if addingCaption { metadata.transcript?.text = original.text }
      metadata.textLayer = derived ? "derived_transcript" : "original_text"
      if let correction = active.last(where: { $0.transcriptText != nil })?.transcriptText {
        metadata.transcript?.text = correction
        metadata.transcript?.edited = true
      } else if derived, !original.text.utf8.elementsEqual(body.utf8) {
        metadata.transcript?.text = body
        metadata.transcript?.edited = true
      }
    }
    if !body.utf8.elementsEqual((basis?.text ?? text).utf8) {
      metadata.originalHTML = nil; metadata.textSha256 = nil; metadata.noteEdit = nil
    }
    let tags = RecordTags.edited(body, original: basis?.text ?? "", tags: basis?.tags ?? [])
    return ServiceRecord(id: recordID, text: body, kind: basis?.kind ?? kind ?? "text",
      capturedAt: createdAt, version: 0, tags: tags.isEmpty ? nil : tags, assets: visible, meta: metadata)
  }
}

// Scoped to a single mounted row. A verified local original may outlive
// the outbox receipt, but never a session change or a different recording.
struct NoteAudioPreview: Sendable {
  let session: UUID
  let recordID: String
  private let owner: WorkspaceIdentity
  private let expected: ServiceAsset
  private let linked: Bool
  let file: URL
  init(session: UUID, recordID: String, media: ChatMediaDraft, file: URL) {
    self.session = session; self.recordID = recordID; self.file = file
    owner = media.owner; expected = media.previewAsset; linked = false
  }
  init(session: UUID, recordID: String, owner: WorkspaceIdentity, verified: ServiceAsset, file: URL) {
    self.session = session; self.recordID = recordID; self.file = file
    self.owner = owner; expected = verified; linked = true
  }
  func matches(session: UUID?, owner: WorkspaceIdentity?, recordID: String, asset: ServiceAsset) -> Bool {
    guard session == self.session, owner == self.owner, recordID.utf8.elementsEqual(self.recordID.utf8),
      !linked || expected.id == asset.id, let size = expected.sizeBytes, size > 0, size == asset.sizeBytes,
      let checksum = expected.sha256, !checksum.isEmpty, checksum == asset.sha256,
      expected.mimeType?.lowercased().hasPrefix("audio/") == true,
      asset.mimeType?.lowercased().hasPrefix("audio/") == true else { return false }
    return asset.userID.map { UUID(uuidString: $0) == self.owner.userID } ?? true
  }
}

struct RecordTextPreview: Equatable, Sendable {
  let text: String
  let hasOmittedText: Bool
  init(_ original: String) {
    let end = original.index(original.startIndex, offsetBy: 400, limitedBy: original.endIndex)
      ?? original.endIndex
    text = String(original[..<end])
    hasOmittedText = end != original.endIndex
  }
}
struct RecordCardItem: Equatable, Identifiable, Sendable {
  let record: ServiceRecord
  let capturedDate: Date?
  let displayText: String
  let preview: RecordTextPreview
  let attachedTranscriptPreview: RecordTextPreview?
  // A separately authored caption and its transcript share the media budget.
  var previewLines: Int {
    if attachedTranscriptPreview != nil && !displayText.isEmpty { return 2 }
    return record.assets?.isEmpty == false || attachedTranscriptPreview != nil ? 4 : 5
  }
  var id: String { record.id }
  init(_ record: ServiceRecord) {
    self.record = record
    capturedDate = RecordTimestamp.date(record.capturedAt)
    // Imported paragraphs can end with empty lines. Remove those only from
    // reading layout; exact text remains in record, editor and source snapshot.
    var end = record.text.endIndex
    while end > record.text.startIndex {
      let previous = record.text.index(before: end)
      guard record.text[previous].isNewline else { break }
      end = previous
    }
    displayText = String(record.text[..<end])
    preview = RecordTextPreview(displayText)
    attachedTranscriptPreview = record.attachedTranscriptText.map(RecordTextPreview.init)
  }
}
struct RecordFeedSnapshot: Equatable, Sendable {
  let identity: WorkspaceIdentity?
  // Prepared once off the UI actor; every List element has one stable row.
  let rows: [RecordCardItem]
  var count: Int { rows.count }
  private let positions: [String: Int]
  init(identity: WorkspaceIdentity?, rows: [RecordCardItem]) {
    self.identity = identity; self.rows = rows
    positions = Dictionary(uniqueKeysWithValues: rows.enumerated().map { ($0.element.id, $0.offset) })
  }
  func rows(including local: [RecordCardItem], replacingWithLocal ids: Set<String> = [],
    oldestFirst: Bool = false) -> [RecordCardItem] {
    func earlier(_ left: RecordCardItem, _ right: RecordCardItem) -> Bool {
      oldestFirst ? Self.newer(right, left) : Self.newer(left, right)
    }
    var seen = Set<String>()
    let waiting = local.filter {
      (positions[$0.id] == nil || ids.contains($0.id)) && seen.insert($0.id).inserted
    }.sorted(by: earlier)
    guard !waiting.isEmpty || !ids.isEmpty else { return rows }
    var merged: [RecordCardItem] = []
    merged.reserveCapacity(rows.count + waiting.count)
    var next = waiting.startIndex
    for item in rows where !ids.contains(item.id) {
      while next < waiting.endIndex, earlier(waiting[next], item) {
        merged.append(waiting[next]); next += 1
      }
      merged.append(item)
    }
    merged.append(contentsOf: waiting[next...])
    return merged
  }
  fileprivate static func newer(_ lhs: RecordCardItem, _ rhs: RecordCardItem) -> Bool {
    switch (lhs.capturedDate, rhs.capturedDate) {
    case let (left?, right?) where left != right: return left > right
    case (_?, nil): return true
    case (nil, _?): return false
    default: return lhs.id > rhs.id
    }
  }
  func shouldPrefetch(near recordID: String, total: Int) -> Bool {
    guard total > count, let index = positions[recordID] else { return false }
    return count - index - 1 <= ServiceClient.recordPageSize
  }
  static func == (lhs: Self, rhs: Self) -> Bool {
    lhs.identity == rhs.identity && lhs.rows == rhs.rows
  }
  static let empty = RecordFeedSnapshot(identity: nil, rows: [])
  var isEmpty: Bool { count == 0 }
}
struct PreparedRecordFeed: Sendable {
  let records: [ServiceRecord]
  let snapshot: RecordFeedSnapshot
}

/// This actor owns presentation preparation, not the canonical cache or outbox.
/// Only current retained records are memoized; original strings remain untouched.
actor RecordFeedBuilder {
  private var owner: WorkspaceIdentity?
  private var items: [String: RecordCardItem] = [:]
  private var prepared: PreparedRecordFeed?
  func clear() { owner = nil; items = [:]; prepared = nil }
  func merge(existing: [ServiceRecord], incoming: [ServiceRecord], deleting: Set<String>,
    identity: WorkspaceIdentity) -> PreparedRecordFeed {
    if owner != identity { clear(); owner = identity }
    if let prepared, deleting.isEmpty, prepared.records == existing,
      incoming.allSatisfy({ items[$0.id]?.record == $0 }) { return prepared }
    let retained = deleting.isEmpty ? existing : existing.filter { !deleting.contains($0.id) }
    // Reuse the parsed instant for unchanged source timestamps on warm
    // refresh. The cache belongs to this account and is cleared on switch.
    let records = RecordMerge.apply(existing: retained, incoming: incoming) { record in
      if let item = self.items[record.id], item.record.capturedAt == record.capturedAt {
        return item.capturedDate
      }
      return RecordTimestamp.date(record.capturedAt)
    }
    if let prepared, prepared.records == records { return prepared }
    var current: [String: RecordCardItem] = [:]
    current.reserveCapacity(records.count)
    let rows = records.map { record in
      let item: RecordCardItem
      if let saved = items[record.id], saved.record == record { item = saved }
      else { item = RecordCardItem(record) }
      current[record.id] = item
      return item
    }
    items = current
    // Older caches can be unsorted. Current pages normally arrive in this order.
    let ordered = zip(rows, rows.dropFirst()).contains(where: { RecordFeedSnapshot.newer($0.1, $0.0) })
      ? rows.sorted(by: RecordFeedSnapshot.newer) : rows
    let result = PreparedRecordFeed(records: records,
      snapshot: RecordFeedSnapshot(identity: identity, rows: ordered))
    prepared = result
    return result
  }
}
