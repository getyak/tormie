import CryptoKit
import Foundation
import Darwin

enum SystemCaptureError: LocalizedError {
  case unavailable, signIn, busy, empty, tooLarge, unsupported, conflict, damaged
  var errorDescription: String? {
    switch self {
    case .unavailable: "Quick capture is unavailable in this build. Open Tormie to record."
    case .signIn: "Open Tormie and sign in before using quick capture. Your existing originals remain saved."
    case .busy: "Another capture is being saved. Try again in a moment."
    case .empty: "Write something or choose an original before saving."
    case .tooLarge: "Choose up to 20 items, 25 MB in total, and text shorter than 256 KB."
    case .unsupported: "This original cannot be opened. Keep it in the source app and try another format."
    case .conflict: "This capture already has a saved original. Start a new capture for your changes."
    case .damaged: "A saved capture could not be read. Its original files have not been removed."
    }
  }
}

struct SystemShareTextItem: Sendable {
  let attributedText: String?
  var providerTexts: [String] = []
}

enum SystemShareText {
  static func assemble(_ items: [SystemShareTextItem], sourceURLs: [String] = []) throws -> String {
    var fragments: [String] = []
    for item in items {
      // A description can repeat an attachment's text. Keep every provider
      // occurrence; omit only this item's byte-identical description alias.
      if let attributed = item.attributedText,
        !item.providerTexts.contains(where: { $0.utf8.elementsEqual(attributed.utf8) }) {
        fragments.append(attributed)
      }
      fragments.append(contentsOf: item.providerTexts)
    }
    fragments.append(contentsOf: sourceURLs)
    var bytes = 0
    for (index, fragment) in fragments.enumerated() {
      if index > 0 { bytes += 2 }
      bytes += fragment.utf8.count
      guard bytes <= 256_000 else { throw SystemCaptureError.tooLarge }
    }
    return fragments.joined(separator: "\n\n")
  }
}

struct SystemCaptureAccount: Codable, Equatable, Sendable {
  let origin: String
  let userID: UUID
  init(origin: String, userID: UUID) throws {
    guard var parts = URLComponents(string: origin), let host = parts.host?.lowercased(),
      parts.user == nil, parts.password == nil, parts.query == nil, parts.fragment == nil,
      parts.path.isEmpty || parts.path == "/",
      parts.scheme == "https" || (parts.scheme == "http" && ["localhost", "127.0.0.1", "::1"].contains(host))
    else { throw SystemCaptureError.signIn }
    parts.host = host; parts.path = ""
    guard let normalized = parts.url?.absoluteString else { throw SystemCaptureError.signIn }
    self.origin = normalized; self.userID = userID
  }
  var key: String { SHA256.hash(data: Data((origin + "|" + userID.uuidString.lowercased()).utf8)).map { String(format: "%02x", $0) }.joined() }
}
struct SystemCaptureContext: Codable, Equatable, Sendable {
  let account: SystemCaptureAccount
  let generation: UUID
  let expiresAt: Date
}
enum SystemCaptureMode: String, Codable, CaseIterable, Sendable {
  case write, voice, attachment, search
  var url: URL { URL(string: "tormie://capture?mode=" + rawValue)! }
  init?(quickActionType: String) {
    let prefix = "com.tormie.capture."
    guard quickActionType.hasPrefix(prefix) else { return nil }
    self.init(rawValue: String(quickActionType.dropFirst(prefix.count)))
  }
  init?(url: URL) {
    guard let parts = URLComponents(url: url, resolvingAgainstBaseURL: false),
      parts.scheme == "tormie", parts.host == "capture", parts.user == nil, parts.password == nil,
      parts.port == nil, parts.path.isEmpty, parts.fragment == nil,
      let items = parts.queryItems, items.count == 1, items[0].name == "mode",
      let raw = items[0].value, let mode = Self(rawValue: raw) else { return nil }
    self = mode
  }
}
struct SystemCaptureRoute: Codable, Identifiable, Sendable {
  var id = UUID()
  let mode: SystemCaptureMode
  let context: SystemCaptureContext
  var createdAt = Date()
  var recordingID: UUID? = nil
}
struct SystemCaptureRouteBuffer {
  static let lifetime: TimeInterval = 300
  private var items: [SystemCaptureRoute] = []
  var count: Int { items.count }
  mutating func enqueue(_ route: SystemCaptureRoute) throws {
    guard items.count < 8 else { throw SystemCaptureError.busy }
    items.append(route)
  }
  mutating func clear() { items = [] }
  mutating func retain(context: SystemCaptureContext) { items = items.filter { $0.context == context } }
  mutating func next(context: SystemCaptureContext, at now: Date = Date()) -> SystemCaptureRoute? {
    while !items.isEmpty {
      let next = items.removeFirst(), age = now.timeIntervalSince(next.createdAt)
      if next.context == context, age >= 0, age < Self.lifetime { return next }
    }
    return nil
  }
}
struct PendingCaptureQuickAction {
  let mode: SystemCaptureMode
  let context: SystemCaptureContext?
  var createdAt = Date()

  func route(in active: SystemCaptureContext, at now: Date = Date()) -> SystemCaptureRoute? {
    let age = now.timeIntervalSince(createdAt)
    guard age >= 0, age < SystemCaptureRouteBuffer.lifetime,
      context == nil || context == active else { return nil }
    return SystemCaptureRoute(mode: mode, context: active, createdAt: createdAt)
  }
}
struct SystemCaptureFileInput: Sendable {
  let url: URL
  let filename: String
  let mime: String
  var recordingBytes: Int? = nil
}
// Only the transition that wins may notify NSExtensionContext. Disabling a
// button is insufficient when a second action is already on the main queue.
enum SystemShareCompletion {
  case editing, saving, saved, cancelled

  mutating func begin() -> Bool {
    guard self == .editing else { return false }
    self = .saving; return true
  }
  mutating func finish() -> Bool {
    guard self == .saving else { return false }
    self = .saved; return true
  }
  mutating func failed() {
    if self == .saving { self = .editing }
  }
  mutating func cancel() -> Bool {
    guard self == .editing else { return false }
    self = .cancelled; return true
  }
}

// A share is one ordered selection. A provider can be slow, disappear or
// supply a cloud placeholder. Advance only after a verified private copy.
struct SystemShareSelection: Sendable {
  let context: SystemCaptureContext
  private var items: [SystemShareTextItem]
  private let order: [Int]
  private var totalBytes = 0
  private(set) var completed = 0
  private(set) var files: [SystemCaptureFileInput] = []
  private(set) var urls: [String] = []
  private(set) var supplied = ""
  var count: Int { order.count }
  var ready: Bool { completed == count }

  init(context: SystemCaptureContext, descriptions: [String?], providerCounts: [Int]) throws {
    guard descriptions.count == providerCounts.count, descriptions.count <= 20,
      providerCounts.allSatisfy({ (0...20).contains($0) }), providerCounts.reduce(0, +) <= 20
      else { throw SystemCaptureError.tooLarge }
    self.context = context
    items = descriptions.map { SystemShareTextItem(attributedText: $0) }
    order = providerCounts.indices.flatMap { Array(repeating: $0, count: providerCounts[$0]) }
    supplied = try SystemShareText.assemble(items)
    guard !order.isEmpty || !supplied.isEmpty else { throw SystemCaptureError.empty }
  }

  mutating func accept(_ content: SystemSharedContent, slot: Int, link: Bool,
    current: SystemCaptureContext) throws {
    guard current == context else { throw SystemCaptureError.signIn }
    guard !ready, completed == slot else { throw SystemCaptureError.conflict }
    switch content {
    case .text(let value):
      var next = items, sources = urls
      if link {
        guard value.utf8.count <= 8192, let url = URLComponents(string: value),
          ["http", "https"].contains(url.scheme ?? ""), url.host != nil,
          url.user == nil, url.password == nil else { throw SystemCaptureError.unsupported }
        sources.append(value)
      } else { next[order[slot]].providerTexts.append(value) }
      supplied = try SystemShareText.assemble(next, sourceURLs: sources)
      items = next; urls = sources
    case .file(let original):
      let info = try original.url.resourceValues(forKeys: [.fileSizeKey, .isRegularFileKey, .isSymbolicLinkKey])
      guard info.isRegularFile == true, info.isSymbolicLink != true, let bytes = info.fileSize, bytes > 0
        else { throw SystemCaptureError.unsupported }
      guard bytes <= SystemCaptureJournal.maximumBytes - totalBytes else { throw SystemCaptureError.tooLarge }
      files.append(original); totalBytes += bytes
    }
    completed += 1
  }

  // The editable annotation is never assigned from a provider callback.
  // Keep the untouched source in provenance even if its visible copy changes.
  func stage(in journal: SystemCaptureJournal, id: UUID, annotation: String, visibleSource: String) throws -> SystemCaptureReceipt {
    guard ready else { throw SystemCaptureError.unavailable }
    let body = [annotation, visibleSource].filter { !$0.isEmpty }.joined(separator: "\n\n")
    return try journal.stage(id: id, context: context, text: body, suppliedText: supplied, sourceURLs: urls,
      channel: "share", files: files)
  }
}

enum SystemSharedContent: Sendable {
  case text(String), file(SystemCaptureFileInput)
  /// Item-provider file URLs can expire as soon as their callback returns.
  static func decode(_ value: Any?, mime: String, into folder: URL) throws -> Self {
    if let url = value as? URL, url.isFileURL {
      let target = folder.appendingPathComponent(UUID().uuidString)
      try SystemCaptureJournal.copyOriginal(url, to: target, maximumBytes: SystemCaptureJournal.maximumBytes)
      return .file(.init(url: target, filename: url.lastPathComponent, mime: mime))
    }
    let text: String?
    if let url = value as? URL { text = url.absoluteString }
    else if let string = value as? String { text = string }
    else if let data = value as? Data, data.count <= 256_000 { text = String(data: data, encoding: .utf8) }
    else { text = nil }
    guard let text, text.utf8.count <= 256_000 else { throw SystemCaptureError.tooLarge }
    return .text(text)
  }
}
struct SystemCaptureFile: Codable, Identifiable, Equatable, Sendable {
  var id = UUID()
  let filename: String
  let mime: String
  let size: Int
  let sha256: String
}
struct SystemVoiceCapture: Codable, Equatable, Sendable {
  let duration: Double
  let onDeviceText: String?
  let transcribe: Bool
  // Optional for older journals. A deliberately cleared draft is still reviewed.
  var reviewed: Bool? = nil
  var streamFinal: Bool? = nil
  var provider: String { reviewed == true ? "user-edited" : streamFinal == true ? "doubao" : "apple-on-device" }

  var withoutAutomaticTranscription: Self {
    .init(duration: duration, onDeviceText: onDeviceText, transcribe: false, reviewed: reviewed, streamFinal: streamFinal)
  }
}
struct SystemCaptureReceipt: Codable, Identifiable, Sendable {
  let id: UUID
  let account: SystemCaptureAccount
  let text: String
  let suppliedText: String?
  let sourceURLs: [String]
  let channel: String
  let createdAt: Date
  let timezone: String
  let files: [SystemCaptureFile]
  var voice: SystemVoiceCapture?
  var uploadedAssets: [UUID: Data] = [:]
  var frozenBody: Data?
  static func metadata(channel: String, suppliedText: String?, sourceURLs: [String], timezone: String) -> [String: Any] {
    var provenance: [String: Any] = ["channel": channel, "source_urls": sourceURLs]
    if let suppliedText { provenance["supplied_text"] = suppliedText }
    return ["source": channel == "watch" ? "watchos" : "ios", "timezone": timezone, "text_layer": "original_text", "system_capture": provenance]
  }
  var kind: String {
    guard let mime = files.first?.mime.lowercased() else { return "text" }
    if mime.hasPrefix("audio/") { return "audio" }
    if mime.hasPrefix("image/") { return "image" }
    if mime.hasPrefix("video/") { return "video" }
    return "file"
  }
  private func verifiedAsset(_ file: SystemCaptureFile) throws -> [String: Any] {
    // Check the encoded asset *inside* the Codable journal too. A valid
    // outer manifest need not contain a valid upload acknowledgment.
    struct Upload: Decodable {
      let id: UUID
      let sha256: String
      let sizeBytes: Int
      let filename, mimeType, url: String?
      let userId: UUID?
    }
    let decoder = JSONDecoder()
    decoder.keyDecodingStrategy = .convertFromSnakeCase
    guard let data = uploadedAssets[file.id], let upload = try? decoder.decode(Upload.self, from: data),
      upload.sha256 == file.sha256, upload.sizeBytes == file.size,
      upload.userId == nil || upload.userId == account.userID,
      let asset = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else {
      throw SystemCaptureError.damaged
    }
    return asset
  }
  func matchesDelivery(id: String, text: String,
    assets: [(id: String, sha256: String?, size: Int?, owner: String?)]) -> Bool {
    guard id.lowercased() == self.id.uuidString.lowercased(), text.utf8.elementsEqual(self.text.utf8),
      assets.count == files.count else { return false }
    for (file, delivered) in zip(files, assets) {
      guard let original = try? verifiedAsset(file),
        original["id"] as? String == delivered.id, delivered.sha256 == file.sha256, delivered.size == file.size,
        delivered.owner == nil || delivered.owner.flatMap(UUID.init(uuidString:)) == account.userID else { return false }
    }
    return true
  }
  // A pre-checkpoint Watch uploader could consume a captioned request before
  // recording .staged. A replay with no caption can recognize the existing
  // record by the Watch capture and the complete original, never by ID alone.
  func matchesEarlierWatchDelivery(id: String, kind: String, source: String?, channel: String?,
    assets: [(sha256: String?, size: Int?, owner: String?)]) -> Bool {
    guard self.channel == "watch", text.isEmpty, voice == nil, UUID(uuidString: id) == self.id,
      kind == "audio", source == "watchos", channel == "watch",
      files.count == 1, let file = files.first, file.mime == "audio/mp4",
      assets.count == 1, let asset = assets.first, asset.sha256 == file.sha256,
      asset.size == file.size else { return false }
    return asset.owner == nil || asset.owner.flatMap(UUID.init(uuidString:)) == account.userID
  }
  func validateCheckpoint() throws {
    let ids = Set(files.map(\.id))
    guard ids.count == files.count, Set(uploadedAssets.keys).isSubset(of: ids) else { throw SystemCaptureError.damaged }
    guard let frozenBody else {
      for file in files where uploadedAssets[file.id] != nil { _ = try verifiedAsset(file) }
      return
    }
    // Never reconstruct a different request under the original idempotency
    // key. Normalize key order but keep the original replay bytes untouched.
    let expected = try recordBody()
    if frozenBody == expected { return }
    guard let object = (try? JSONSerialization.jsonObject(with: frozenBody)) as? [String: Any],
      try JSONSerialization.data(withJSONObject: object, options: [.sortedKeys]) == expected
      else { throw SystemCaptureError.damaged }
  }
  func recordBody() throws -> Data {
    let assets: [Any] = try files.map { try verifiedAsset($0) }
    var metadata = Self.metadata(channel: channel, suppliedText: suppliedText, sourceURLs: sourceURLs, timezone: timezone)
    if let voice, let asset = assets.first as? [String: Any], let assetID = asset["id"] as? String {
      metadata["audio_duration_seconds"] = voice.duration
      if voice.onDeviceText != nil {
        metadata["text_layer"] = "derived_transcript"
        metadata["transcript"] = ["provider": voice.provider, "derived": true, "original_asset_id": assetID, "edited": voice.reviewed == true]
      }
    }
    return try JSONSerialization.data(withJSONObject: [
      "id": id.uuidString.lowercased(), "text": text, "kind": kind,
      "captured_at": ISO8601DateFormatter().string(from: createdAt), "assets": assets,
      "meta": metadata,
    ], options: [.sortedKeys])
  }
}

/// Credential-free, cross-process staging. All identifiers become paths only
/// after decoding as UUIDs; the original manifest is the commit point.
struct SystemCaptureJournal: Sendable {
  static let appGroup = "group.com.tormie.capture"
  static let maximumBytes = 25 * 1024 * 1024
  // Two 256 KB text fields may each expand sixfold in JSON. The frozen request
  // repeats them as base64; reserve room for that replay and bounded metadata.
  static let maximumManifestBytes = 16 * 1024 * 1024
  let root: URL
  static func live() throws -> Self {
    #if TORMIE_STANDALONE_CAPTURE
    // The standalone development app has no shared extensions or App Group.
    let url = try FileManager.default.url(for: .applicationSupportDirectory, in: .userDomainMask,
      appropriateFor: nil, create: true)
    #else
    guard let url = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: appGroup) else { throw SystemCaptureError.unavailable }
    #endif
    return Self(root: url.appendingPathComponent("SystemCapture", isDirectory: true))
  }
  private var contextURL: URL { root.appendingPathComponent("active.json") }
  private var generationURL: URL { root.appendingPathComponent("generation.json") }
  private func locked<T>(_ body: () throws -> T) throws -> T {
    try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
    #if os(iOS)
    try FileManager.default.setAttributes([.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication], ofItemAtPath: root.path)
    #endif
    let fd = open(root.appendingPathComponent("journal.lock").path, O_CREAT | O_RDWR | O_NOFOLLOW, 0o600)
    guard fd >= 0 else { throw SystemCaptureError.unavailable }
    defer { close(fd) }
    guard flock(fd, LOCK_EX | LOCK_NB) == 0 else { throw SystemCaptureError.busy }
    defer { flock(fd, LOCK_UN) }
    return try body()
  }
  private func write<T: Encodable>(_ item: T, to url: URL) throws {
    let data = try JSONEncoder().encode(item)
    guard data.count <= Self.maximumManifestBytes else { throw SystemCaptureError.tooLarge }
    #if os(iOS)
    try data.write(to: url, options: [.atomic, .completeFileProtection])
    #else
    try data.write(to: url, options: .atomic)
    #endif
  }
  private func read<T: Decodable>(_ type: T.Type, at url: URL) throws -> T {
    let info = try url.resourceValues(forKeys: [.fileSizeKey, .isRegularFileKey, .isSymbolicLinkKey])
    guard info.isRegularFile == true, info.isSymbolicLink != true, (info.fileSize ?? Int.max) <= Self.maximumManifestBytes else { throw SystemCaptureError.damaged }
    return try JSONDecoder().decode(type, from: Data(contentsOf: url))
  }
  func currentContext(at now: Date = Date()) throws -> SystemCaptureContext {
    guard let context = try? read(SystemCaptureContext.self, at: contextURL), context.expiresAt > now,
      (try? SystemCaptureAccount(origin: context.account.origin, userID: context.account.userID)) == context.account,
      generationIsActive(context, at: now)
    else { throw SystemCaptureError.signIn }
    return context
  }
  /// This opaque revocation marker remains readable while locked; account
  /// identity and content keep Complete protection. Never read active.json in
  /// a background recording heartbeat on a locked device.
  func generationIsActive(_ context: SystemCaptureContext, at now: Date = Date()) -> Bool {
    context.expiresAt > now && (try? read(UUID.self, at: generationURL)) == context.generation
  }
  private func validate(_ context: SystemCaptureContext) throws {
    guard try currentContext() == context else { throw SystemCaptureError.signIn }
  }
  func activate(_ account: SystemCaptureAccount) throws -> SystemCaptureContext {
    try locked {
      if let old = try? currentContext(), old.account == account { return old }
      // This is a local owner publication, not a credential or server session.
      // It survives time away from the app; logout, account/origin changes and
      // observed authentication revocation remove its generation marker.
      let next = SystemCaptureContext(account: account, generation: UUID(), expiresAt: .distantFuture)
      try write(next, to: contextURL)
      let marker = try JSONEncoder().encode(next.generation)
      #if os(iOS)
      try marker.write(to: generationURL, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
      #else
      try marker.write(to: generationURL, options: .atomic)
      #endif
      return next
    }
  }
  // A pending deletion may complete after another account has taken over.
  // Serialize with extension admission and revoke only the matching context.
  func erase(_ account: SystemCaptureAccount) throws {
    try locked {
      let fm = FileManager.default
      let directory = root.appendingPathComponent(account.key)
      if fm.fileExists(atPath: directory.path) { try fm.removeItem(at: directory) }
      if fm.fileExists(atPath: contextURL.path),
         try read(SystemCaptureContext.self, at: contextURL).account == account {
        if fm.fileExists(atPath: generationURL.path) { try fm.removeItem(at: generationURL) }
        try fm.removeItem(at: contextURL)
      }
      let target = root.appendingPathComponent("routes.json")
      if fm.fileExists(atPath: target.path) {
        let routes = try read([SystemCaptureRoute].self, at: target)
        let remaining = routes.filter { $0.context.account != account }
        if remaining.count != routes.count { try write(remaining, to: target) }
      }
    }
  }
  func deactivate() throws {
    // Revocation cannot wait behind an extension copying files. Its final
    // generation check observes this atomic unlink and rejects the save.
    if FileManager.default.fileExists(atPath: generationURL.path) { try FileManager.default.removeItem(at: generationURL) }
    if FileManager.default.fileExists(atPath: contextURL.path) { try FileManager.default.removeItem(at: contextURL) }
    let routes = root.appendingPathComponent("routes.json")
    if FileManager.default.fileExists(atPath: routes.path) { try FileManager.default.removeItem(at: routes) }
  }
  private func folder(_ account: SystemCaptureAccount, id: UUID) -> URL {
    root.appendingPathComponent(account.key, isDirectory: true).appendingPathComponent(id.uuidString.lowercased(), isDirectory: true)
  }
  private func manifest(_ receipt: SystemCaptureReceipt) -> URL { folder(receipt.account, id: receipt.id).appendingPathComponent("receipt.json") }

  func stage(id: UUID = UUID(), context: SystemCaptureContext, text: String,
    suppliedText: String? = nil, sourceURLs: [String] = [], channel: String = "shortcut",
    files: [SystemCaptureFileInput] = [], capturedAt: Date = Date(), timezone: String = TimeZone.current.identifier,
    voice: SystemVoiceCapture? = nil, recoveringVoice: Bool = false,
    expectedWatchAudio: (bytes: Int, sha256: String)? = nil) throws -> SystemCaptureReceipt {
    guard text.utf8.count <= 256_000, (suppliedText?.utf8.count ?? 0) <= 256_000,
      files.count <= 20, sourceURLs.count <= 20 else { throw SystemCaptureError.tooLarge }
    guard !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || !files.isEmpty else { throw SystemCaptureError.empty }
    if let voice {
      guard channel == "voice" || (channel == "watch" && voice.streamFinal == true && !voice.transcribe && !text.isEmpty), files.count == 1, files[0].mime.lowercased().hasPrefix("audio/"),
        voice.duration.isFinite, voice.duration > 0, text == (voice.onDeviceText ?? "") else { throw SystemCaptureError.unsupported }
    }
    guard ["shortcut", "share", "voice", "quick-editor", "watch"].contains(channel), sourceURLs.allSatisfy({ raw in
      guard raw.utf8.count <= 8192, let p = URLComponents(string: raw) else { return false }
      return ["https", "http"].contains(p.scheme ?? "") && p.host != nil && p.user == nil && p.password == nil
    }) else { throw SystemCaptureError.unsupported }
    let metadata = SystemCaptureReceipt.metadata(channel: channel, suppliedText: suppliedText, sourceURLs: sourceURLs, timezone: timezone)
    // Match the API's metadata budget before acknowledging a durable capture.
    guard try JSONSerialization.data(withJSONObject: metadata).count <= 1024 * 1024 else { throw SystemCaptureError.tooLarge }
    return try locked {
      try validate(context)
      let destination = folder(context.account, id: id)
      let finalManifest = destination.appendingPathComponent("receipt.json")
      if FileManager.default.fileExists(atPath: finalManifest.path) {
        let existing = try read(SystemCaptureReceipt.self, at: finalManifest)
        // A recovery may reuse an already committed admission for this exact
        // original. A fresh recovery never requests automatic transcription.
        let sameVoice = existing.voice == voice ||
          (recoveringVoice && existing.voice?.withoutAutomaticTranscription == voice)
        guard existing.account == context.account, existing.id == id, existing.text == text,
          existing.suppliedText == suppliedText, existing.sourceURLs == sourceURLs,
          existing.channel == channel, existing.files.count == files.count, sameVoice else { throw SystemCaptureError.conflict }
        // Retry must not silently accept changed incoming bytes.
        for (saved, input) in zip(existing.files, files) {
          guard saved.filename == String(input.filename.prefix(200)), saved.mime == input.mime,
            try hash(input.url).sha == saved.sha256 else { throw SystemCaptureError.conflict }
        }
        return existing
      }
      let temporary = root.appendingPathComponent("staging-" + UUID().uuidString, isDirectory: true)
      try FileManager.default.createDirectory(at: temporary, withIntermediateDirectories: true)
      defer { try? FileManager.default.removeItem(at: temporary) }
      var originals: [SystemCaptureFile] = []; var total = 0
      for input in files {
        guard !input.mime.isEmpty, input.mime.utf8.count <= 120 else { throw SystemCaptureError.unsupported }
        let info = try input.url.resourceValues(forKeys: [.isRegularFileKey, .fileSizeKey, .isSymbolicLinkKey])
        guard info.isRegularFile == true, info.isSymbolicLink != true, let size = info.fileSize, size > 0 else { throw SystemCaptureError.unsupported }
        total += size; guard total <= Self.maximumBytes else { throw SystemCaptureError.tooLarge }
        let fingerprint = try hash(input.url)
        guard fingerprint.size == size else { throw SystemCaptureError.damaged }
        if let expectedWatchAudio {
          guard channel == "watch", files.count == 1, fingerprint.size == expectedWatchAudio.bytes,
            fingerprint.sha == expectedWatchAudio.sha256 else { throw SystemCaptureError.damaged }
        }
        let file = SystemCaptureFile(filename: String(input.filename.prefix(200)), mime: input.mime, size: size, sha256: fingerprint.sha)
        let copy = temporary.appendingPathComponent(file.id.uuidString.lowercased())
        try Self.copyOriginal(input.url, to: copy, maximumBytes: Self.maximumBytes)
        let result = try hash(copy)
        guard result.sha == file.sha256, result.size == size else { throw SystemCaptureError.damaged }
        if let expected = input.recordingBytes {
          guard expected == result.size else { throw SystemCaptureError.damaged }
          let output = try FileHandle(forWritingTo: copy)
          defer { try? output.close() }
          try output.synchronize()
        }
        #if os(iOS)
        try FileManager.default.setAttributes([.protectionKey: FileProtectionType.complete], ofItemAtPath: copy.path)
        #endif
        originals.append(file)
      }
      try validate(context)
      let receipt = SystemCaptureReceipt(id: id, account: context.account, text: text, suppliedText: suppliedText,
        sourceURLs: sourceURLs, channel: channel, createdAt: capturedAt, timezone: timezone, files: originals, voice: voice)
      let stagedManifest = temporary.appendingPathComponent("receipt.json")
      try write(receipt, to: stagedManifest)
      // Validate the protected manifest before the atomic publication. A lock
      // immediately after the move must not turn a durable save into an error.
      let confirmed = try read(SystemCaptureReceipt.self, at: stagedManifest)
      guard confirmed.id == id, confirmed.account == context.account, confirmed.files == originals
        else { throw SystemCaptureError.damaged }
      try FileManager.default.createDirectory(at: destination.deletingLastPathComponent(), withIntermediateDirectories: true)
      try validate(context)
      try FileManager.default.moveItem(at: temporary, to: destination)
      return confirmed
    }
  }
  func watchReceipt(id: UUID, context: SystemCaptureContext) throws -> SystemCaptureReceipt? {
    try locked {
      try validate(context)
      let directory = folder(context.account, id: id)
      guard FileManager.default.fileExists(atPath: directory.path) else { return nil }
      let info = try directory.resourceValues(forKeys: [.isSymbolicLinkKey, .isDirectoryKey])
      guard info.isDirectory == true, info.isSymbolicLink != true else { throw SystemCaptureError.damaged }
      let receipt = try read(SystemCaptureReceipt.self, at: directory.appendingPathComponent("receipt.json"))
      guard receipt.channel == "watch", receipt.account == context.account, receipt.id == id else {
        throw SystemCaptureError.conflict
      }
      try receipt.validateCheckpoint()
      return receipt
    }
  }
  func pending(account: SystemCaptureAccount) throws -> [SystemCaptureReceipt] {
    let scan = try inspectPending(account: account)
    guard scan.unreadable == 0 else { throw SystemCaptureError.damaged }
    return scan.receipts
  }
  // Display and delivery can use healthy receipts independently. The strict
  // inventory above must still fail when a complete list cannot be proven.
  func inspectPending(account: SystemCaptureAccount) throws -> (receipts: [SystemCaptureReceipt], unreadable: Int) {
    try locked {
      let parent = root.appendingPathComponent(account.key)
      guard FileManager.default.fileExists(atPath: parent.path) else { return ([], 0) }
      guard try parent.resourceValues(forKeys: [.isSymbolicLinkKey]).isSymbolicLink != true else { throw SystemCaptureError.damaged }
      var unreadable = 0, healthy: [SystemCaptureReceipt] = []
      for directory in try FileManager.default.contentsOfDirectory(at: parent, includingPropertiesForKeys: nil) {
        guard UUID(uuidString: directory.lastPathComponent) != nil else { continue }
        do {
          let info = try directory.resourceValues(forKeys: [.isSymbolicLinkKey, .isDirectoryKey])
          guard info.isDirectory == true, info.isSymbolicLink != true else { throw SystemCaptureError.damaged }
          let value = try read(SystemCaptureReceipt.self, at: directory.appendingPathComponent("receipt.json"))
          guard value.account == account, directory.lastPathComponent == value.id.uuidString.lowercased()
            else { throw SystemCaptureError.damaged }
          try value.validateCheckpoint()
          healthy.append(value)
        } catch { unreadable += 1 }
      }
      return (healthy.sorted { $0.createdAt < $1.createdAt }, unreadable)
    }
  }
  func checkpoint(_ receipt: SystemCaptureReceipt, context: SystemCaptureContext) throws {
    try locked {
      try validate(context)
      guard context.account == receipt.account else { throw SystemCaptureError.signIn }
      let original = try read(SystemCaptureReceipt.self, at: manifest(receipt))
      guard original.id == receipt.id, original.account == receipt.account, original.createdAt == receipt.createdAt,
        original.timezone == receipt.timezone, original.text == receipt.text, original.files == receipt.files, original.sourceURLs == receipt.sourceURLs,
        original.suppliedText == receipt.suppliedText, original.channel == receipt.channel, original.voice == receipt.voice,
        original.frozenBody == nil || original.frozenBody == receipt.frozenBody else { throw SystemCaptureError.conflict }
      try write(receipt, to: manifest(receipt))
    }
  }
  func bytes(_ file: SystemCaptureFile, receipt: SystemCaptureReceipt) throws -> Data {
    guard receipt.files.contains(file) else { throw SystemCaptureError.damaged }
    let url = folder(receipt.account, id: receipt.id).appendingPathComponent(file.id.uuidString.lowercased())
    let fingerprint = try hash(url)
    guard fingerprint.size == file.size, fingerprint.sha == file.sha256 else { throw SystemCaptureError.damaged }
    return try Data(contentsOf: url, options: .mappedIfSafe)
  }
  func acknowledge(_ receipt: SystemCaptureReceipt, context: SystemCaptureContext) throws {
    try locked {
      try validate(context)
      guard context.account == receipt.account else { throw SystemCaptureError.signIn }
      try FileManager.default.removeItem(at: folder(receipt.account, id: receipt.id))
    }
  }
  func enqueueRoute(_ mode: SystemCaptureMode) throws {
    try locked {
      let context = try currentContext()
      let target = root.appendingPathComponent("routes.json")
      var routes = (try? read([SystemCaptureRoute].self, at: target)) ?? []
      routes = routes.filter { $0.context == context && Date().timeIntervalSince($0.createdAt) < SystemCaptureRouteBuffer.lifetime }
      guard routes.count < 8 else { throw SystemCaptureError.busy }
      routes.append(SystemCaptureRoute(mode: mode, context: context))
      try write(routes, to: target)
    }
  }
  func takeRoutes(context: SystemCaptureContext) throws -> [SystemCaptureRoute] {
    try locked {
      try validate(context)
      let target = root.appendingPathComponent("routes.json")
      let routes = (try? read([SystemCaptureRoute].self, at: target)) ?? []
      if FileManager.default.fileExists(atPath: target.path) { try FileManager.default.removeItem(at: target) }
      return routes.filter { $0.context == context && Date().timeIntervalSince($0.createdAt) < SystemCaptureRouteBuffer.lifetime }
    }
  }
  private func hash(_ url: URL) throws -> (sha: String, size: Int) {
    let info = try url.resourceValues(forKeys: [.isRegularFileKey, .isSymbolicLinkKey, .fileSizeKey])
    guard info.isRegularFile == true, info.isSymbolicLink != true, (info.fileSize ?? Int.max) <= Self.maximumBytes else { throw SystemCaptureError.unsupported }
    let handle = try FileHandle(forReadingFrom: url); defer { try? handle.close() }
    var digest = SHA256(); var size = 0
    while let chunk = try handle.read(upToCount: 64 * 1024), !chunk.isEmpty {
      size += chunk.count; guard size <= Self.maximumBytes else { throw SystemCaptureError.tooLarge }
      digest.update(data: chunk)
    }
    return (digest.finalize().map { String(format: "%02x", $0) }.joined(), size)
  }
  static func copyOriginal(_ source: URL, to target: URL, maximumBytes: Int) throws {
    let values = try source.resourceValues(forKeys: [.fileSizeKey, .isRegularFileKey, .isSymbolicLinkKey])
    guard values.isRegularFile == true, values.isSymbolicLink != true, let expected = values.fileSize, expected > 0 else { throw SystemCaptureError.unsupported }
    guard expected <= maximumBytes else { throw SystemCaptureError.tooLarge }
    let inputFD = open(source.path, O_RDONLY | O_NOFOLLOW)
    guard inputFD >= 0 else { throw SystemCaptureError.unsupported }
    let input = FileHandle(fileDescriptor: inputFD, closeOnDealloc: true)
    defer { try? input.close() }
    let outputFD = open(target.path, O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW, 0o600)
    guard outputFD >= 0 else { throw SystemCaptureError.unavailable }
    let output = FileHandle(fileDescriptor: outputFD, closeOnDealloc: true)
    var complete = false
    defer { try? output.close(); if !complete { try? FileManager.default.removeItem(at: target) } }
    var total = 0
    while let chunk = try input.read(upToCount: 64 * 1024), !chunk.isEmpty {
      total += chunk.count; guard total <= maximumBytes else { throw SystemCaptureError.tooLarge }
      try output.write(contentsOf: chunk)
    }
    guard total == expected else { throw SystemCaptureError.damaged }
    try output.synchronize(); complete = true
  }
}

extension Notification.Name {
  static let tormieSystemCapture = Notification.Name("tormie.system-capture.route")
}
