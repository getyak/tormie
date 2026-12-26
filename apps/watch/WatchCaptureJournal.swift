import CryptoKit
import Darwin
import Foundation

/// No credentials or provider work. The manifest is the original's local commit
/// point; a transfer callback alone never permits deletion of audio.
struct WatchJournal: Sendable {
  let root: URL
  var minimumFreeBytes: Int64 = 24 * 1024 * 1024
  static func live() -> Self {
    Self(root: FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
      .appendingPathComponent("TormieWatch", isDirectory: true))
  }
  private var activeURL: URL { root.appendingPathComponent("binding.json") }
  private func secureFolder(_ url: URL) throws {
    try FileManager.default.createDirectory(at: url, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
    let info = try url.resourceValues(forKeys: [.isDirectoryKey, .isSymbolicLinkKey])
    guard info.isDirectory == true, info.isSymbolicLink != true else { throw WatchCaptureError.damaged }
  }
  private func locked<T>(_ operation: () throws -> T) throws -> T {
    try secureFolder(root)
    let fd = open(root.appendingPathComponent("journal.lock").path, O_CREAT | O_RDWR | O_NOFOLLOW, 0o600)
    guard fd >= 0 else { throw WatchCaptureError.damaged }; defer { close(fd) }
    guard flock(fd, LOCK_EX | LOCK_NB) == 0 else { throw WatchCaptureError.busy }
    defer { flock(fd, LOCK_UN) }; return try operation()
  }
  private func write<T: Encodable>(_ value: T, to url: URL) throws {
    let bytes = try WatchWire.encode(value)
    #if os(iOS) || os(watchOS)
    try bytes.write(to: url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
    #else
    try bytes.write(to: url, options: .atomic)
    #endif
  }
  private func read<T: Decodable>(_ type: T.Type, at url: URL) throws -> T {
    let fd = open(url.path, O_RDONLY | O_NOFOLLOW)
    guard fd >= 0 else { throw WatchCaptureError.damaged }
    let handle = FileHandle(fileDescriptor: fd, closeOnDealloc: true)
    defer { try? handle.close() }
    var stat = Darwin.stat()
    guard fstat(fd, &stat) == 0, stat.st_mode & S_IFMT == S_IFREG,
      stat.st_size >= 0, stat.st_size <= WatchWire.maximumMessageBytes else { throw WatchCaptureError.damaged }
    return try WatchWire.decode(type, data: handle.readToEnd() ?? Data())
  }
  private func captureFolder(_ id: UUID) -> URL { root.appendingPathComponent(id.uuidString.lowercased(), isDirectory: true) }
  private func manifestURL(_ id: UUID) -> URL { captureFolder(id).appendingPathComponent("original.json") }
  func audioURL(_ capture: WatchCaptureManifest) -> URL { captureFolder(capture.id).appendingPathComponent("original.m4a") }
  func binding(at now: Date = Date()) throws -> WatchBinding {
    let value = try read(WatchBinding.self, at: activeURL)
    guard value.isValid(at: now) else { throw WatchCaptureError.expired }; return value
  }
  func activate(_ binding: WatchBinding) throws {
    guard binding.isValid() else { throw WatchCaptureError.expired }
    try locked { try write(binding, to: activeURL) }
  }
  func deactivate() throws {
    try locked { if FileManager.default.fileExists(atPath: activeURL.path) { try FileManager.default.removeItem(at: activeURL) } }
  }
  private func scan() throws -> (items: [WatchCaptureManifest], damaged: Int) {
    guard FileManager.default.fileExists(atPath: root.path) else { return ([], 0) }
    let urls = try FileManager.default.contentsOfDirectory(at: root, includingPropertiesForKeys: [.isDirectoryKey, .isSymbolicLinkKey])
    var result: [WatchCaptureManifest] = []
    var damaged = 0
    for url in urls {
      guard let id = UUID(uuidString: url.lastPathComponent) else { continue }
      do {
        let folder = try url.resourceValues(forKeys: [.isDirectoryKey, .isSymbolicLinkKey])
        guard folder.isDirectory == true, folder.isSymbolicLink != true else { throw WatchCaptureError.damaged }
        let capture = try read(WatchCaptureManifest.self, at: manifestURL(id))
        try capture.validate(); guard capture.id == id else { throw WatchCaptureError.damaged }
        result.append(capture)
      } catch { damaged += 1 } // Retain unreadable originals without blocking healthy captures.
    }
    return (result.sorted { $0.createdAt > $1.createdAt }, damaged)
  }
  private func all() throws -> [WatchCaptureManifest] { try scan().items }
  func recoveryIssueCount() throws -> Int { try locked { try scan().damaged } }
  func records(binding: WatchBinding) throws -> [WatchCaptureManifest] {
    try locked { try all().filter { $0.binding.account == binding.account } }
  }
  func pending(binding: WatchBinding) throws -> [WatchCaptureManifest] {
    try records(binding: binding).filter { $0.hasOriginal && $0.phase.rank >= 1 && $0.phase != .synced }
  }
  // Give originals without a phone receipt first access to the two transfer
  // slots. Validate independently so an unreadable item never takes a slot.
  func transferBatch(binding: WatchBinding, excluding: Set<UUID>, slots: Int,
    sent: [UUID: Date], at now: Date = Date(), verify: (URL) throws -> Void) throws
    -> (items: [WatchCaptureManifest], damaged: Set<UUID>, wake: Date?) {
    guard binding.isValid(at: now), try self.binding(at: now) == binding else { throw WatchCaptureError.connect }
    var items = [WatchCaptureManifest](), damaged = Set<UUID>(), wake: Date?
    let candidates = try pending(binding: binding).sorted { lhs, rhs in
      if lhs.phase.rank != rhs.phase.rank { return lhs.phase.rank < rhs.phase.rank }
      return lhs.createdAt < rhs.createdAt
    }
    for item in candidates where !excluding.contains(item.id) {
      guard items.count < slots else { break }
      if let previous = sent[item.id] {
        let next = previous.addingTimeInterval(item.phase == .onPhone ? 300 : 30)
        if next > now { wake = min(wake ?? next, next); continue }
      }
      do {
        let file = audioURL(item), actual = try Self.fingerprint(file)
        guard actual.sha256 == item.sha256, actual.bytes == item.bytes else { throw WatchCaptureError.conflict }
        try verify(file)
        items.append(item)
      } catch { damaged.insert(item.id) }
    }
    return (items, damaged, wake)
  }
  func begin(id: UUID = UUID(), liveText: Bool, at now: Date = Date()) throws -> WatchCaptureManifest {
    try locked {
      let approved = try binding(at: now)
      let entries = try all()
      guard !FileManager.default.fileExists(atPath: captureFolder(id).path) else { throw WatchCaptureError.conflict }
      guard !entries.contains(where: { $0.phase == .recording }) else { throw WatchCaptureError.busy }
      guard entries.filter({ $0.phase != .synced }).count < 200 else { throw WatchCaptureError.tooLarge }
      let capacity = try FileManager.default.attributesOfFileSystem(forPath: root.path)[.systemFreeSize] as? NSNumber
      guard let capacity, capacity.int64Value >= minimumFreeBytes else { throw WatchCaptureError.tooLarge }
      let value = WatchCaptureManifest(id: id, binding: approved, createdAt: now,
        timezone: TimeZone.current.identifier, liveText: liveText && approved.isLiveTextAuthorized)
      let staging = root.appendingPathComponent(".preparing-" + value.id.uuidString, isDirectory: true)
      try secureFolder(staging)
      defer { try? FileManager.default.removeItem(at: staging) }
      try write(value, to: staging.appendingPathComponent("original.json"))
      try FileManager.default.moveItem(at: staging, to: captureFolder(value.id))
      return value
    }
  }
  static func fingerprint(_ url: URL) throws -> (bytes: Int, sha256: String) {
    let fd = open(url.path, O_RDONLY | O_NOFOLLOW)
    guard fd >= 0 else { throw WatchCaptureError.damaged }
    let file = FileHandle(fileDescriptor: fd, closeOnDealloc: true); defer { try? file.close() }
    var info = Darwin.stat()
    guard fstat(fd, &info) == 0, info.st_mode & S_IFMT == S_IFREG, info.st_size > 0 else { throw WatchCaptureError.empty }
    guard info.st_size <= WatchWire.maximumAudioBytes else { throw WatchCaptureError.tooLarge }
    var hash = SHA256(), count = 0
    while let data = try file.read(upToCount: 65536), !data.isEmpty {
      count += data.count; guard count <= WatchWire.maximumAudioBytes else { throw WatchCaptureError.tooLarge }; hash.update(data: data)
    }
    guard count == info.st_size else { throw WatchCaptureError.conflict }
    return (count, hash.finalize().map { String(format: "%02x", $0) }.joined())
  }
  func finish(id: UUID, duration: Double, recovered: Bool = false) throws -> WatchCaptureManifest {
    try locked {
      var value = try read(WatchCaptureManifest.self, at: manifestURL(id)); try value.validate()
      guard value.id == id, duration.isFinite, duration >= 0, duration <= 305 else { throw WatchCaptureError.damaged }
      let actual = try Self.fingerprint(audioURL(value))
      if let saved = value.sha256 {
        guard saved == actual.sha256, value.bytes == actual.bytes else { throw WatchCaptureError.conflict }
        if value.phase.rank == 0 {
          value.phase = .recovered; value.wasRecovered = true; value.textPhase = .off; value.duration = duration
          try write(value, to: manifestURL(id))
        } else if recovered, value.wasRecovered, value.duration == 0 { value.duration = duration; try write(value, to: manifestURL(id)) }
        return value
      }
      value.bytes = actual.bytes; value.sha256 = actual.sha256; value.duration = duration
      value.wasRecovered = value.wasRecovered || recovered
      value.phase = value.wasRecovered ? .recovered : .onWatch
      value.textPhase = value.liveText && !value.wasRecovered ? .queued : .off
      try write(value, to: manifestURL(id)); return value
    }
  }
  func needsRecovery(_ id: UUID) throws {
    try locked {
      var value = try read(WatchCaptureManifest.self, at: manifestURL(id))
      guard value.phase != .synced else { return }
      value.phase = .recovery; value.wasRecovered = true; value.textPhase = .off
      try write(value, to: manifestURL(id))
    }
  }
  @discardableResult func recover() throws -> [WatchCaptureManifest] {
    try locked {
      for var value in try all() where value.phase == .recording || value.phase == .recovery {
        if let actual = try? Self.fingerprint(audioURL(value)) {
          value.sha256 = actual.sha256; value.bytes = actual.bytes; value.phase = .recovered
          // Recovery never grants transcription of a prior recording.
          value.textPhase = .off
        } else { value.phase = .recovery }
        value.wasRecovered = true
        try write(value, to: manifestURL(value.id))
      }
      return try all()
    }
  }
  func apply(_ receipt: WatchReceipt, at now: Date = Date()) throws {
    try locked {
      var value = try read(WatchCaptureManifest.self, at: manifestURL(receipt.captureID)); try value.validate()
      guard value.id == receipt.captureID, value.binding.id == receipt.bindingID,
        value.binding.account.key == receipt.accountKey, value.sha256 == receipt.sha256,
        (receipt.transcript?.utf8.count ?? 0) <= WatchWire.maximumTextBytes,
        receipt.recordVersion == nil || receipt.recordVersion! > 0 else { throw WatchCaptureError.conflict }
      let next: WatchSavedPhase = receipt.scope == .phone ? .onPhone : .synced
      if next.rank > value.phase.rank { value.phase = next }
      if next == .synced, value.syncedAt == nil { value.syncedAt = now }
      if value.liveText, !value.wasRecovered, let phase = receipt.textPhase, receipt.textRevision > value.textRevision {
        guard phase != .ready || (receipt.transcript != nil && receipt.recordVersion != nil) else { throw WatchCaptureError.damaged }
        value.textPhase = phase; value.textRevision = receipt.textRevision
        if phase == .ready { value.transcript = receipt.transcript; value.recordVersion = receipt.recordVersion }
      }
      try write(value, to: manifestURL(value.id))
    }
  }
  func cleanup(at now: Date = Date()) throws {
    try locked {
      let acknowledged = try all().filter { $0.phase == .synced }
      for (index, value) in acknowledged.enumerated() {
        guard let synced = value.syncedAt, now.timeIntervalSince(synced) >= 86400 else { continue }
        let audio = audioURL(value)
        if FileManager.default.fileExists(atPath: audio.path) { try FileManager.default.removeItem(at: audio) }
        if index >= 20 { try FileManager.default.removeItem(at: captureFolder(value.id)) }
      }
    }
  }
}
