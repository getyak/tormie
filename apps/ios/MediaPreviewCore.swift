import CoreGraphics
import CryptoKit
import Foundation
import ImageIO
#if os(iOS)
import SwiftUI
import UIKit
#endif

struct MediaPreviewKey: Hashable, Sendable {
  let ownerKey: String
  let assetID: String
  let versionHash: String
  init(identity: WorkspaceIdentity, asset: ServiceAsset) {
    ownerKey = identity.storageKey
    assetID = asset.id
    // Hash metadata, never bearer credentials or the optional original URL.
    let metadata = [asset.id, asset.sha256 ?? "", asset.mimeType ?? "",
      asset.filename ?? "", asset.sizeBytes.map(String.init) ?? ""]
    let encoded = (try? JSONEncoder().encode(metadata)) ?? Data()
    versionHash = SHA256.hash(data: encoded).map { String(format: "%02x", $0) }.joined()
  }
  init?(identity: WorkspaceIdentity, recordPhoto: ServiceAsset) {
    guard recordPhoto.mimeType?.lowercased().hasPrefix("image/") == true,
      let hash = recordPhoto.sha256?.lowercased(), hash.utf8.count == 64,
      hash.utf8.allSatisfy({ (48...57).contains($0) || (97...102).contains($0) }),
      let size = recordPhoto.sizeBytes, (1...ChatMediaStore.maximumBytes).contains(size)
    else { return nil }
    ownerKey = identity.storageKey
    assetID = "local-record-photo"
    versionHash = hash + ":" + String(size)
  }
}

typealias RecordPhotoLoader = @MainActor @Sendable (ServiceAsset, WorkspaceIdentity) async throws -> Data?

enum MediaPreviewError: LocalizedError, Equatable {
  case invalidImage, excessiveDimensions, unavailable
  var errorDescription: String? {
    switch self {
    case .excessiveDimensions: "This image is too large for an automatic preview. You can open its original."
    case .invalidImage, .unavailable: "The image preview is unavailable. You can open its original."
    }
  }
}

struct MediaThumbnail: Codable, Sendable {
  let data: Data
  let pixelWidth: Int
  let pixelHeight: Int
}

enum MediaPreviewDecoder {
  static let maximumPixelSize = 1200
  static func validateDimensions(width: Int, height: Int) throws {
    guard width > 0, height > 0 else { throw MediaPreviewError.invalidImage }
    // Allow ordinary 48 MP camera images, while rejecting decompression bombs.
    guard width <= 24_000, height <= 24_000, width <= 64_000_000 / height else {
      throw MediaPreviewError.excessiveDimensions
    }
  }
  /// Walk T.81 marker segments, skipping APP/EXIF payloads and stuffed scan
  /// bytes. An embedded thumbnail's EOI cannot stand in for the outer image.
  /// ImageIO still validates headers and decoded image status separately.
  static func hasJPEGEndOfImage(_ data: Data) -> Bool {
    data.withUnsafeBytes { (bytes: UnsafeRawBufferPointer) in
      guard bytes.count >= 4, bytes[0] == 0xff, bytes[1] == 0xd8 else { return false }
      var index = 2
      var frame = false
      var scan = false
      var entropy = false
      while index < bytes.count {
        if entropy {
          while index < bytes.count {
            if bytes[index] != 0xff { index += 1; continue }
            let markerStart = index
            while index < bytes.count, bytes[index] == 0xff { index += 1 }
            guard index < bytes.count else { return false }
            let marker = bytes[index]
            if marker == 0 || (0xd0...0xd7).contains(marker) || marker == 0x01 {
              index += 1; continue
            }
            index = markerStart
            break
          }
          entropy = false
        }
        guard index < bytes.count, bytes[index] == 0xff else { return false }
        while index < bytes.count, bytes[index] == 0xff { index += 1 }
        guard index < bytes.count else { return false }
        let marker = bytes[index]; index += 1
        if marker == 0xd9 { return frame && scan }
        if marker == 0x01 { continue }
        guard marker != 0, marker != 0xd8, !(0xd0...0xd7).contains(marker),
          index <= bytes.count - 2 else { return false }
        let length = Int(bytes[index]) * 256 + Int(bytes[index + 1])
        guard length >= 2, length <= bytes.count - index else { return false }
        switch marker {
        case 0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf:
          frame = true
        case 0xda: scan = true; entropy = true
        case 0xdc: entropy = scan // DNL can occur inside a scan.
        default: break
        }
        index += length
      }
      return false
    }
  }
  static func thumbnail(from data: Data) throws -> MediaThumbnail {
    try Task.checkCancellation()
    guard let source = CGImageSourceCreateWithData(data as CFData,
      [kCGImageSourceShouldCache: false] as CFDictionary),
      CGImageSourceGetStatus(source) == .statusComplete,
      CGImageSourceGetCount(source) > 0,
      let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
      let width = (properties[kCGImagePropertyPixelWidth] as? NSNumber)?.intValue,
      let height = (properties[kCGImagePropertyPixelHeight] as? NSNumber)?.intValue
    else { throw MediaPreviewError.invalidImage }
    // ImageIO tolerates some truncated files. Verify the main image terminator;
    // harmless bytes after a complete JPEG must not hide an otherwise valid photo.
    if let sourceType = CGImageSourceGetType(source) {
      switch sourceType as String {
      case "public.jpeg":
        guard hasJPEGEndOfImage(data) else { throw MediaPreviewError.invalidImage }
      case "public.png":
        guard data.suffix(12) == Data([0, 0, 0, 0, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82])
        else { throw MediaPreviewError.invalidImage }
      default: break
      }
    }
    try validateDimensions(width: width, height: height)
    let options: [CFString: Any] = [
      kCGImageSourceCreateThumbnailFromImageAlways: true,
      kCGImageSourceCreateThumbnailWithTransform: true,
      kCGImageSourceThumbnailMaxPixelSize: maximumPixelSize,
      kCGImageSourceShouldCacheImmediately: true,
    ]
    guard let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary),
      image.width <= maximumPixelSize, image.height <= maximumPixelSize,
      CGImageSourceGetStatusAtIndex(source, 0) == .statusComplete
    else { throw MediaPreviewError.invalidImage }
    try Task.checkCancellation()
    let hasAlpha = ![CGImageAlphaInfo.none, .noneSkipFirst, .noneSkipLast].contains(image.alphaInfo)
    let output = NSMutableData()
    let type = hasAlpha ? "public.png" : "public.jpeg"
    guard let destination = CGImageDestinationCreateWithData(output, type as CFString, 1, nil)
    else { throw MediaPreviewError.invalidImage }
    CGImageDestinationAddImage(destination, image,
      [kCGImageDestinationLossyCompressionQuality: 0.82] as CFDictionary)
    guard CGImageDestinationFinalize(destination) else { throw MediaPreviewError.invalidImage }
    try Task.checkCancellation()
    return MediaThumbnail(data: output as Data, pixelWidth: image.width, pixelHeight: image.height)
  }
}

actor MediaPreviewCache {
  static let shared = MediaPreviewCache(
    diskDirectory: FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first?
      .appendingPathComponent("TormieImagePreviews-v1", isDirectory: true),
    legacyDirectory: FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first?
      .appendingPathComponent("TormieImagePreviews-v1", isDirectory: true))
  // A 1200px RGBA PNG can exceed 3 MiB with its JSON/base64 envelope.
  private static let maximumDiskEntryBytes = 8 * 1024 * 1024

  struct Statistics: Sendable {
    let entryCount: Int
    let totalBytes: Int
    let byteBudget: Int
  }
  private struct Entry {
    let thumbnail: MediaThumbnail
    var lastUse: UInt64
  }
  private struct Waiter {
    let id: UUID
    let key: MediaPreviewKey
    let continuation: CheckedContinuation<Void, Error>
  }
  private var entries: [MediaPreviewKey: Entry] = [:]
  private var totalBytes = 0
  private var clock: UInt64 = 0
  private let byteBudget: Int
  private let maximumDownloadBytes: Int
  private var activeKeys = Set<MediaPreviewKey>()
  private let maximumConcurrentLoads: Int
  private let diskDirectory: URL?
  private let legacyDirectory: URL?
  private let diskBudget: Int
  private var ownerGenerations: [String: UInt64] = [:]
  private var waiters: [Waiter] = []

  init(byteBudget: Int = 16 * 1024 * 1024, maximumDownloadBytes: Int = 8 * 1024 * 1024,
    maximumConcurrentLoads: Int = 3, diskDirectory: URL? = nil, legacyDirectory: URL? = nil,
    diskBudget: Int = 128 * 1024 * 1024) {
    self.maximumConcurrentLoads = max(1, min(3, maximumConcurrentLoads))
    self.diskDirectory = diskDirectory
    self.legacyDirectory = legacyDirectory
    self.diskBudget = max(0, min(diskBudget, 128 * 1024 * 1024))
    self.byteBudget = max(0, min(byteBudget, 16 * 1024 * 1024))
    self.maximumDownloadBytes = max(1, min(maximumDownloadBytes, 8 * 1024 * 1024))
  }
  func statistics() -> Statistics {
    Statistics(entryCount: entries.count, totalBytes: totalBytes, byteBudget: byteBudget)
  }
  func thumbnail(for key: MediaPreviewKey, fetch: @Sendable () async throws -> Data) async throws -> MediaThumbnail {
    try Task.checkCancellation()
    if let cached = cachedThumbnail(key) { return cached }
    let generation = ownerGenerations[key.ownerKey, default: 0]
    try await acquireLoad(key)
    defer { releaseLoad(key) }
    guard generation == ownerGenerations[key.ownerKey, default: 0] else { throw CancellationError() }
    try Task.checkCancellation()
    if let cached = cachedThumbnail(key) { return cached }
    let original = try await fetch()
    try Task.checkCancellation()
    guard generation == ownerGenerations[key.ownerKey, default: 0] else { throw CancellationError() }
    guard original.count <= maximumDownloadBytes else { throw PreviewReadError.tooLarge }
    let thumbnail = try MediaPreviewDecoder.thumbnail(from: original)
    try Task.checkCancellation()
    _ = writeDisk(thumbnail, for: key)
    retain(thumbnail, for: key)
    return thumbnail
  }
  // Local work does not wait for a free network slot. The caller supplies
  // verified owner-bound bytes, with the capture limit instead of the HTTP cap.
  func localThumbnail(for key: MediaPreviewKey, read: @Sendable () async throws -> Data?) async throws -> MediaThumbnail? {
    try Task.checkCancellation()
    if let cached = cachedThumbnail(key) { return cached }
    let generation = ownerGenerations[key.ownerKey, default: 0]
    let bytes = try await read()
    try Task.checkCancellation()
    guard generation == ownerGenerations[key.ownerKey, default: 0] else { throw CancellationError() }
    if let cached = cachedThumbnail(key) { return cached }
    guard let bytes, bytes.count <= ChatMediaStore.maximumBytes else { return nil }
    let thumbnail = try MediaPreviewDecoder.thumbnail(from: bytes)
    _ = writeDisk(thumbnail, for: key)
    retain(thumbnail, for: key)
    return thumbnail
  }
  private func cachedThumbnail(_ key: MediaPreviewKey) -> MediaThumbnail? {
    if let memory = cached(key) { return memory }
    guard diskBudget > 0 else { return nil }
    let current = diskURL(key, directory: diskDirectory)
    for directory in [diskDirectory, legacyDirectory] {
      guard let binary = diskURL(key, directory: directory) else { continue }
      for url in [binary, binary.deletingPathExtension().appendingPathExtension("json")] {
        guard let thumbnail = readDisk(url) else { continue }
        if url != current, writeDisk(thumbnail, for: key) { try? FileManager.default.removeItem(at: url) }
        retain(thumbnail, for: key)
        return thumbnail
      }
    }
    return nil
  }
  private func retain(_ thumbnail: MediaThumbnail, for key: MediaPreviewKey) {
    guard thumbnail.data.count <= byteBudget else { return }
    if let old = entries.removeValue(forKey: key) { totalBytes -= old.thumbnail.data.count }
    while totalBytes + thumbnail.data.count > byteBudget,
      let oldest = entries.min(by: { $0.value.lastUse < $1.value.lastUse })?.key {
      if let removed = entries.removeValue(forKey: oldest) { totalBytes -= removed.thumbnail.data.count }
    }
    clock &+= 1
    entries[key] = Entry(thumbnail: thumbnail, lastUse: clock)
    totalBytes += thumbnail.data.count
  }
  private func cached(_ key: MediaPreviewKey) -> MediaThumbnail? {
    guard var entry = entries[key] else { return nil }
    clock &+= 1
    entry.lastUse = clock
    entries[key] = entry
    return entry.thumbnail
  }
  private func acquireLoad(_ key: MediaPreviewKey) async throws {
    try Task.checkCancellation()
    if activeKeys.count < maximumConcurrentLoads && !activeKeys.contains(key) { activeKeys.insert(key); return }
    let id = UUID()
    try await withTaskCancellationHandler {
      try await withCheckedThrowingContinuation { continuation in
        waiters.append(Waiter(id: id, key: key, continuation: continuation))
      }
    } onCancel: {
      Task { await self.cancelWaiter(id) }
    }
  }
  private func cancelWaiter(_ id: UUID) {
    guard let index = waiters.firstIndex(where: { $0.id == id }) else { return }
    waiters.remove(at: index).continuation.resume(throwing: CancellationError())
  }
  private func releaseLoad(_ key: MediaPreviewKey) {
    activeKeys.remove(key)
    while activeKeys.count < maximumConcurrentLoads,
      let index = waiters.firstIndex(where: { !activeKeys.contains($0.key) }) {
      let waiter = waiters.remove(at: index)
      activeKeys.insert(waiter.key)
      waiter.continuation.resume()
    }
  }
  private func digest(_ value: String) -> String {
    SHA256.hash(data: Data(value.utf8)).map { String(format: "%02x", $0) }.joined()
  }
  private func diskURL(_ key: MediaPreviewKey, directory: URL?) -> URL? {
    directory?.appendingPathComponent(digest(key.ownerKey), isDirectory: true)
      .appendingPathComponent(digest(key.assetID + ":" + key.versionHash) + ".plist")
  }
  private func readDisk(_ url: URL?) -> MediaThumbnail? {
    guard let url, let size = try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize,
      size > 0, size <= Self.maximumDiskEntryBytes,
      let data = try? Data(contentsOf: url),
      let value = try? (url.pathExtension == "json"
        ? JSONDecoder().decode(MediaThumbnail.self, from: data)
        : PropertyListDecoder().decode(MediaThumbnail.self, from: data)),
      let verified = try? MediaPreviewDecoder.thumbnail(from: value.data),
      verified.pixelWidth == value.pixelWidth, verified.pixelHeight == value.pixelHeight else { return nil }
    try? FileManager.default.setAttributes([.modificationDate: Date()], ofItemAtPath: url.path)
    return value
  }
  private func writeDisk(_ thumbnail: MediaThumbnail, for key: MediaPreviewKey) -> Bool {
    let encoder = PropertyListEncoder()
    encoder.outputFormat = .binary
    guard let diskDirectory, let url = diskURL(key, directory: diskDirectory),
      let data = try? encoder.encode(thumbnail),
      data.count <= min(diskBudget, Self.maximumDiskEntryBytes) else { return false }
    let manager = FileManager.default
    do {
      try manager.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true,
        attributes: [.posixPermissions: 0o700])
      var root = diskDirectory
      var values = URLResourceValues(); values.isExcludedFromBackup = true
      try root.setResourceValues(values)
      #if os(iOS)
      try data.write(to: url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
      #else
      try data.write(to: url, options: .atomic)
      #endif
      try manager.setAttributes([.posixPermissions: 0o600], ofItemAtPath: url.path)
      trimDisk()
      return true
    } catch { return false }
  }
  private func trimDisk() {
    guard let diskDirectory,
      let iterator = FileManager.default.enumerator(at: diskDirectory,
        includingPropertiesForKeys: [.isRegularFileKey, .fileSizeKey, .contentModificationDateKey], options: [.skipsHiddenFiles]) else { return }
    var files: [(URL, Int, Date)] = []
    for case let url as URL in iterator {
      if let values = try? url.resourceValues(forKeys: [.isRegularFileKey, .fileSizeKey, .contentModificationDateKey]),
        values.isRegularFile == true { files.append((url, values.fileSize ?? 0, values.contentModificationDate ?? .distantPast)) }
    }
    var total = files.reduce(0) { $0 + $1.1 }
    for file in files.sorted(by: { $0.2 < $1.2 }) where total > diskBudget {
      if (try? FileManager.default.removeItem(at: file.0)) != nil { total -= file.1 }
    }
  }
  // Count only this owner's disk entries, including pre-migration thumbnails.
  // Originals and outbox files live outside both of these directories.
  func diskBytes(ownerKey: String) throws -> Int64 {
    var total: Int64 = 0
    let keys: Set<URLResourceKey> = [.fileSizeKey, .isRegularFileKey, .isSymbolicLinkKey]
    for root in Set([diskDirectory, legacyDirectory].compactMap({ $0 })) {
      let folder = root.appendingPathComponent(digest(ownerKey), isDirectory: true)
      do {
        guard try folder.resourceValues(forKeys: [.isSymbolicLinkKey]).isSymbolicLink != true
        else { throw WorkspaceError.storage }
        let files = try FileManager.default.contentsOfDirectory(at: folder,
          includingPropertiesForKeys: Array(keys), options: [.skipsHiddenFiles])
        for file in files {
          try Task.checkCancellation()
          let values = try file.resourceValues(forKeys: keys)
          guard values.isRegularFile == true, values.isSymbolicLink != true else { continue }
          total += Int64(values.fileSize ?? 0)
        }
      } catch let error as CocoaError where [.fileReadNoSuchFile, .fileNoSuchFile].contains(error.code) { continue }
    }
    return total
  }
  func clear(ownerKey: String) { try? erase(ownerKey: ownerKey) }
  func erase(ownerKey: String) throws {
    ownerGenerations[ownerKey, default: 0] &+= 1
    for key in entries.keys.filter({ $0.ownerKey == ownerKey }) {
      if let value = entries.removeValue(forKey: key) { totalBytes -= value.thumbnail.data.count }
    }
    var failed = false
    for root in [diskDirectory, legacyDirectory].compactMap({ $0 }) {
      do { try FileManager.default.removeItem(at: root.appendingPathComponent(digest(ownerKey), isDirectory: true)) }
      catch CocoaError.fileNoSuchFile { }
      catch { failed = true }
    }
    if failed { throw WorkspaceError.storage }
  }
}

#if os(iOS)
extension EnvironmentValues {
  @Entry var recordPhotoLoader: RecordPhotoLoader? = nil
}

extension MediaPreviewCache {
  static func displayImage(asset: ServiceAsset, owner: WorkspaceIdentity, client: ServiceClient?,
    localPhoto: RecordPhotoLoader? = nil) async throws -> UIImage {
    if let localPhoto, let key = MediaPreviewKey(identity: owner, recordPhoto: asset) {
      do {
        if let thumbnail = try await shared.localThumbnail(for: key, read: { try await localPhoto(asset, owner) }) {
          return try await displayImage(thumbnail)
        }
      } catch is CancellationError { throw CancellationError() }
      catch { if client == nil { throw error } }
    }
    let key = MediaPreviewKey(identity: owner, asset: asset)
    guard let client else {
      // A local miss can return immediately while the ordinary preview
      // request for the same key is still waiting on the server.
      guard let thumbnail = try await shared.localThumbnail(for: key, read: { nil }) else {
        throw MediaPreviewError.unavailable
      }
      return try await displayImage(thumbnail)
    }
    let thumbnail = try await shared.thumbnail(for: key) {
      return try await client.ownedPreviewBytes(asset: asset, owner: owner)
    }
    return try await displayImage(thumbnail)
  }
  private static func displayImage(_ thumbnail: MediaThumbnail) async throws -> UIImage {
    let decoded = await Task.detached(priority: .utility) {
      UIImage(data: thumbnail.data)?.preparingForDisplay()
    }.value
    try Task.checkCancellation()
    guard let decoded else { throw MediaPreviewError.invalidImage }
    return decoded
  }
}
#endif
