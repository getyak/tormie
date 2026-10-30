import CoreGraphics
import CryptoKit
import Foundation
import ImageIO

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
}

enum MediaPreviewError: LocalizedError, Equatable {
  case invalidImage, excessiveDimensions, unavailable
  var errorDescription: String? {
    switch self {
    case .excessiveDimensions: "This image is too large for an automatic preview. You can open its original."
    case .invalidImage, .unavailable: "The image preview is unavailable. You can open its original."
    }
  }
}

struct MediaThumbnail: Sendable {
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
    // ImageIO intentionally tolerates some truncated JPEG/PNG files. A preview
    // must not silently show repaired or partial pixels as the complete image.
    if let sourceType = CGImageSourceGetType(source) {
      switch sourceType as String {
      case "public.jpeg":
        guard data.suffix(2) == Data([0xff, 0xd9]) else { throw MediaPreviewError.invalidImage }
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
  static let shared = MediaPreviewCache()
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
    let continuation: CheckedContinuation<Void, Error>
  }
  private var entries: [MediaPreviewKey: Entry] = [:]
  private var totalBytes = 0
  private var clock: UInt64 = 0
  private let byteBudget: Int
  private let maximumDownloadBytes: Int
  private var loading = false
  private var waiters: [Waiter] = []

  init(byteBudget: Int = 16 * 1024 * 1024, maximumDownloadBytes: Int = 8 * 1024 * 1024) {
    self.byteBudget = max(0, min(byteBudget, 16 * 1024 * 1024))
    self.maximumDownloadBytes = max(1, min(maximumDownloadBytes, 8 * 1024 * 1024))
  }
  func statistics() -> Statistics {
    Statistics(entryCount: entries.count, totalBytes: totalBytes, byteBudget: byteBudget)
  }
  func thumbnail(for key: MediaPreviewKey, fetch: @Sendable () async throws -> Data) async throws -> MediaThumbnail {
    try Task.checkCancellation()
    if let cached = cached(key) { return cached }
    // Only one original is fetched/decoded at a time; a long list cannot start
    // an unbounded number of simultaneous 8 MiB downloads.
    try await acquireLoad()
    defer { releaseLoad() }
    try Task.checkCancellation()
    if let cached = cached(key) { return cached }
    let original = try await fetch()
    try Task.checkCancellation()
    guard original.count <= maximumDownloadBytes else { throw PreviewReadError.tooLarge }
    let thumbnail = try MediaPreviewDecoder.thumbnail(from: original)
    try Task.checkCancellation()
    guard thumbnail.data.count <= byteBudget else { return thumbnail }
    while totalBytes + thumbnail.data.count > byteBudget,
      let oldest = entries.min(by: { $0.value.lastUse < $1.value.lastUse })?.key {
      if let removed = entries.removeValue(forKey: oldest) { totalBytes -= removed.thumbnail.data.count }
    }
    clock &+= 1
    entries[key] = Entry(thumbnail: thumbnail, lastUse: clock)
    totalBytes += thumbnail.data.count
    return thumbnail
  }
  private func cached(_ key: MediaPreviewKey) -> MediaThumbnail? {
    guard var entry = entries[key] else { return nil }
    clock &+= 1
    entry.lastUse = clock
    entries[key] = entry
    return entry.thumbnail
  }
  private func acquireLoad() async throws {
    try Task.checkCancellation()
    if !loading { loading = true; return }
    let id = UUID()
    try await withTaskCancellationHandler {
      try await withCheckedThrowingContinuation { continuation in
        waiters.append(Waiter(id: id, continuation: continuation))
      }
    } onCancel: {
      Task { await self.cancelWaiter(id) }
    }
  }
  private func cancelWaiter(_ id: UUID) {
    guard let index = waiters.firstIndex(where: { $0.id == id }) else { return }
    waiters.remove(at: index).continuation.resume(throwing: CancellationError())
  }
  private func releaseLoad() {
    if waiters.isEmpty { loading = false }
    else { waiters.removeFirst().continuation.resume() }
  }
}
