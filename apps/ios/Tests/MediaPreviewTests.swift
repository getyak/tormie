import CoreGraphics
import Foundation
import ImageIO

private actor FetchCount {
  var value = 0
  func increment() { value += 1 }
}
private actor DeferredImage {
  private var continuation: CheckedContinuation<Data, Never>?
  private var observer: CheckedContinuation<Void, Never>?
  func bytes() async -> Data {
    await withCheckedContinuation { value in
      continuation = value
      observer?.resume()
      observer = nil
    }
  }
  func waitUntilStarted() async {
    if continuation != nil { return }
    await withCheckedContinuation { observer = $0 }
  }
  func finish(_ data: Data) {
    continuation?.resume(returning: data)
    continuation = nil
  }
}

@main struct MediaPreviewTests {
  static func image(width: Int, height: Int, red: CGFloat = 0.2, orientation: Int = 1) throws -> Data {
    let context = CGContext(data: nil, width: width, height: height, bitsPerComponent: 8,
      bytesPerRow: width * 4, space: CGColorSpaceCreateDeviceRGB(),
      bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
    context.setFillColor(CGColor(red: red, green: 0.5, blue: 0.3, alpha: 1))
    context.fill(CGRect(x: 0, y: 0, width: width, height: height))
    let data = NSMutableData()
    let destination = CGImageDestinationCreateWithData(data, "public.jpeg" as CFString, 1, nil)!
    CGImageDestinationAddImage(destination, context.makeImage()!,
      [kCGImagePropertyOrientation: orientation] as CFDictionary)
    guard CGImageDestinationFinalize(destination) else { throw MediaPreviewError.invalidImage }
    return data as Data
  }

  static func layeredPNG() throws -> Data {
    let width = 1200, height = 1200
    // Deterministic high-entropy alpha and color bytes produce a large disk entry.
    var seed: UInt32 = 42
    let pixels = Data((0..<(width * height * 4)).map { _ -> UInt8 in
      seed ^= seed << 13; seed ^= seed >> 17; seed ^= seed << 5
      return UInt8(truncatingIfNeeded: seed)
    })
    let source = CGImage(width: width, height: height, bitsPerComponent: 8, bitsPerPixel: 32,
      bytesPerRow: width * 4, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.last.rawValue),
      provider: CGDataProvider(data: pixels as CFData)!, decode: nil, shouldInterpolate: false, intent: .defaultIntent)!
    let output = NSMutableData()
    let destination = CGImageDestinationCreateWithData(output, "public.png" as CFString, 1, nil)!
    CGImageDestinationAddImage(destination, source, nil)
    guard CGImageDestinationFinalize(destination) else { throw MediaPreviewError.invalidImage }
    return output as Data
  }

  static func main() async throws {
    var checks = 0, failures = 0
    func check(_ condition: Bool, _ name: String) {
      checks += 1
      if condition { print("PASS \(name)") } else { failures += 1; print("FAIL \(name)") }
    }
    let owner = try WorkspaceIdentity(baseURL: URL(string: "https://preview.example")!, userID: UUID())
    let peer = try WorkspaceIdentity(baseURL: URL(string: "https://preview.example")!, userID: UUID())
    let original = try image(width: 2400, height: 1200)
    let asset = ServiceAsset(id: "synthetic-image", sha256: "synthetic-v1", filename: "example.jpg",
      mimeType: "image/jpeg", sizeBytes: original.count, url: "https://private.example/never-fetch")
    let key = MediaPreviewKey(identity: owner, asset: asset)
    check(key != MediaPreviewKey(identity: peer, asset: asset), "Accounts never share thumbnail cache keys")
    var revised = asset; revised.sha256 = "synthetic-v2"
    check(key != MediaPreviewKey(identity: owner, asset: revised), "Asset revisions invalidate cached previews")
    var privateURL = asset; privateURL.url = "https://another.example/secret"
    check(key == MediaPreviewKey(identity: owner, asset: privateURL), "Private URLs never participate in preview identity")
    let thumbnail = try MediaPreviewDecoder.thumbnail(from: original)
    check(thumbnail.pixelWidth == 1200 && thumbnail.pixelHeight == 600,
      "Large originals are downsampled to at most 1200 pixels without changing aspect ratio")
    let padded = original + Data("Synthetic transport padding".utf8)
    do {
      let preview = try MediaPreviewDecoder.thumbnail(from: padded)
      check(preview.pixelWidth == thumbnail.pixelWidth && preview.pixelHeight == thumbnail.pixelHeight,
        "A complete JPEG with trailing transport bytes retains its preview")
    } catch { check(false, "A complete JPEG with trailing transport bytes retains its preview") }
    let embedded = try image(width: 8, height: 8)
    let segmentLength = embedded.count + 2
    let appSegment = Data([0xff, 0xe2, UInt8(segmentLength >> 8), UInt8(segmentLength & 255)]) + embedded
    let missingOuterEnd = Data(original.prefix(2)) + appSegment + original.dropFirst(2).dropLast(2)
    check(!MediaPreviewDecoder.hasJPEGEndOfImage(missingOuterEnd),
      "An EXIF or APP thumbnail terminator cannot disguise a truncated outer JPEG")
    check(MediaPreviewDecoder.hasJPEGEndOfImage(Data(original.prefix(2)) + appSegment + original.dropFirst(2)),
      "A complete JPEG may contain an embedded thumbnail and retain its own terminator")
    check(!MediaPreviewDecoder.hasJPEGEndOfImage(Data([0xff, 0xd8, 0xff, 0xe1, 0, 1, 0xff, 0xd9])),
      "Malformed JPEG segment lengths fail closed")
    let rotated = try MediaPreviewDecoder.thumbnail(from: image(width: 200, height: 100, orientation: 6))
    check(rotated.pixelWidth == 100 && rotated.pixelHeight == 200,
      "EXIF orientation is applied to thumbnail pixels")
    do { _ = try MediaPreviewDecoder.thumbnail(from: Data("broken image".utf8)); check(false, "Damaged images are rejected") }
    catch { check(true, "Damaged images are rejected") }
    do { _ = try MediaPreviewDecoder.thumbnail(from: original.prefix(original.count / 2)); check(false, "Truncated originals do not become misleading partial previews") }
    catch { check(true, "Truncated originals do not become misleading partial previews") }
    do { try MediaPreviewDecoder.validateDimensions(width: 24001, height: 100); check(false, "Excessive source dimensions are rejected before decoding") }
    catch { check(true, "Excessive source dimensions are rejected before decoding") }
    do { try MediaPreviewDecoder.validateDimensions(width: 9000, height: 9000); check(false, "Excessive source pixel counts are rejected before decoding") }
    catch { check(true, "Excessive source pixel counts are rejected before decoding") }
    do { _ = try PreviewByteBudget(maximumBytes: 8, declaredLength: 9); check(false, "Oversized declared Content-Length is rejected") }
    catch { check(true, "Oversized declared Content-Length is rejected") }
    var budget = try PreviewByteBudget(maximumBytes: 3, declaredLength: nil)
    try budget.append(1); try budget.append(2); try budget.append(3)
    check(budget.data.count == 3, "Unknown Content-Length accepts data up to the exact byte limit")
    do { try budget.append(4); check(false, "Actual streaming bytes cannot exceed the byte limit") }
    catch { check(budget.data.count == 3, "Actual streaming bytes cannot exceed the byte limit") }
    do { _ = try PreviewByteBudget(maximumBytes: 0, declaredLength: nil); check(false, "Invalid byte budgets fail closed") }
    catch { check(true, "Invalid byte budgets fail closed") }
    let photoRoot = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    try FileManager.default.createDirectory(at: photoRoot, withIntermediateDirectories: true)
    defer { try? FileManager.default.removeItem(at: photoRoot) }
    let input = photoRoot.appendingPathComponent("Synthetic.jpg")
    try original.write(to: input)
    let originalsRoot = photoRoot.appendingPathComponent("owned-photos")
    let originals = ChatMediaStore(root: originalsRoot)
    let staged = try await originals.stage(input, owner: owner, mime: "image/jpeg")
    try await originals.retainRecordPhoto(staged, owner: owner)
    try await originals.remove(staged, owner: owner)
    var receipt = staged.previewAsset
    receipt.id = UUID().uuidString
    let restarted = ChatMediaStore(root: originalsRoot)
    check(try await restarted.recordPhotoBytes(receipt, owner: owner) == original,
      "A server asset ID change and relaunch still resolve the unchanged local photo bytes")
    check(try await restarted.recordPhotoBytes(receipt, owner: peer) == nil,
      "An identical photo fingerprint does not cross account boundaries")
    let localPool = MediaPreviewCache(maximumConcurrentLoads: 1)
    let remoteGate = DeferredImage()
    let remoteLoad = Task { try await localPool.thumbnail(for: key) { await remoteGate.bytes() } }
    await remoteGate.waitUntilStarted()
    let localKey = MediaPreviewKey(identity: owner, recordPhoto: receipt)!
    check(localKey == MediaPreviewKey(identity: owner, recordPhoto: staged.previewAsset),
      "The timeline and share preview keep the same photo identity after acknowledgement")
    let local = try await localPool.localThumbnail(for: localKey) { original }
    check(local?.pixelWidth == thumbnail.pixelWidth, "A local preview displays while the remote slot is blocked")
    await remoteGate.finish(original)
    _ = try await remoteLoad.value

    let cache = MediaPreviewCache(byteBudget: thumbnail.data.count * 2)
    let count = FetchCount()
    let fetch: @Sendable () async throws -> Data = { await count.increment(); return original }
    _ = try await cache.thumbnail(for: key, fetch: fetch)
    _ = try await cache.thumbnail(for: key, fetch: fetch)
    check(await count.value == 1, "A cached thumbnail does not fetch its original again")
    let isolated = MediaPreviewCache()
    let ownerFetches = FetchCount()
    let ownerFetch: @Sendable () async throws -> Data = { await ownerFetches.increment(); return original }
    _ = try await isolated.thumbnail(for: key, fetch: ownerFetch)
    _ = try await isolated.thumbnail(for: MediaPreviewKey(identity: peer, asset: asset), fetch: ownerFetch)
    check(await ownerFetches.value == 2, "A second account must fetch its own authorized original even when asset metadata matches")
    let secondKey = MediaPreviewKey(identity: owner, asset: revised)
    _ = try await cache.thumbnail(for: secondKey, fetch: fetch)
    _ = try await cache.thumbnail(for: key, fetch: fetch)
    var third = revised; third.sha256 = "synthetic-v3"
    _ = try await cache.thumbnail(for: MediaPreviewKey(identity: owner, asset: third), fetch: fetch)
    let stats = await cache.statistics()
    check(stats.totalBytes <= stats.byteBudget && stats.entryCount == 2,
      "The shared cache stays within its compressed-thumbnail byte budget")
    _ = try await cache.thumbnail(for: secondKey, fetch: fetch)
    check(await count.value == 4, "Least recently used thumbnails are evicted and can be fetched again")
    let tinyCache = MediaPreviewCache(byteBudget: 1)
    _ = try await tinyCache.thumbnail(for: key, fetch: fetch)
    check(await tinyCache.statistics().entryCount == 0, "A thumbnail larger than the cache budget is displayed without being retained")
    let limited = MediaPreviewCache(maximumDownloadBytes: 8)
    do {
      _ = try await limited.thumbnail(for: key, fetch: { Data(repeating: 0, count: 9) })
      check(false, "Injected fetches cannot bypass the maximum original byte size")
    } catch { check(await limited.statistics().entryCount == 0, "Injected fetches cannot bypass the maximum original byte size") }
    let deferred = DeferredImage()
    let beforeCancellation = await cache.statistics().entryCount
    let cancelled = Task {
      try await cache.thumbnail(for: MediaPreviewKey(identity: peer, asset: asset)) {
        await deferred.bytes()
      }
    }
    await deferred.waitUntilStarted()
    cancelled.cancel()
    await deferred.finish(original)
    do { _ = try await cancelled.value; check(false, "Cancelled requests cannot insert late thumbnails") }
    catch { check(await cache.statistics().entryCount == beforeCancellation, "Cancelled requests cannot insert late thumbnails") }
    let diskRoot = FileManager.default.temporaryDirectory.appendingPathComponent("tormie-preview-tests-" + UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: diskRoot) }
    let diskCount = FetchCount()
    let diskFetch: @Sendable () async throws -> Data = { await diskCount.increment(); return original }
    let cold = MediaPreviewCache(diskDirectory: diskRoot)
    _ = try await cold.thumbnail(for: key, fetch: diskFetch)
    let relaunched = MediaPreviewCache(diskDirectory: diskRoot)
    _ = try await relaunched.thumbnail(for: key, fetch: diskFetch)
    check(await diskCount.value == 1, "A fresh cache instance reuses the account-bound disk thumbnail without downloading")
    _ = try await relaunched.thumbnail(for: MediaPreviewKey(identity: peer, asset: asset), fetch: diskFetch)
    check(await diskCount.value == 2, "Disk cache never reuses another account's thumbnail")
    let peerBytes = try await relaunched.diskBytes(ownerKey: peer.storageKey)
    let mine = try await relaunched.diskBytes(ownerKey: key.ownerKey)
    check(mine > 0 && peerBytes > 0, "S-05 preview usage is measured independently for each account")
    let take = photoRoot.appendingPathComponent("synthetic-take.m4a")
    let unsubmitted = Data(repeating: 7, count: 16_384)
    try unsubmitted.write(to: take)
    let voice = try await originals.stage(take, owner: owner, mime: "audio/mp4")
    let draft = ChatDraftSnapshot(owner: owner, text: "Synthetic text still being edited", media: [voice])
    try await originals.save(draft, revision: 1)
    let journal = WorkspaceCache(root: photoRoot.appendingPathComponent("pending"))
    var workspace = CachedWorkspace(identity: owner)
    let picture = try await originals.stage(input, owner: owner, mime: "image/jpeg")
    workspace.pending.items = [
      QueuedCapture(text: "", createdAt: voice.createdAt, kind: "audio", localMedia: voice),
      QueuedCapture(text: "Synthetic revised caption", createdAt: picture.createdAt, kind: "image", localMedia: picture)
    ]
    try journal.save(workspace)
    await relaunched.clear(ownerKey: key.ownerKey)
    check(try await relaunched.diskBytes(ownerKey: key.ownerKey) == 0,
      "S-05 clearing previews removes this account's disk thumbnails")
    check(try await relaunched.diskBytes(ownerKey: peer.storageKey) == peerBytes,
      "S-05 another account's previews are not cleared")
    let reopenedFiles = ChatMediaStore(root: originalsRoot)
    let saved = try await reopenedFiles.load(owner: owner)
    let queued = try journal.load(identity: owner)
    check(saved?.text == draft.text && saved?.media == [voice] && queued?.pending.items == workspace.pending.items,
      "S-05 an offline restart retains all pending records and unsent draft text")
    check(try await reopenedFiles.bytes(voice, owner: owner) == unsubmitted,
      "S-05 clearing previews retains the byte-exact recording")
    check(try await reopenedFiles.bytes(picture, owner: owner) == original,
      "S-05 clearing previews retains the original offline photo")
    let afterLogout = MediaPreviewCache(diskDirectory: diskRoot)
    _ = try await afterLogout.thumbnail(for: key, fetch: diskFetch)
    check(await diskCount.value == 3, "Signing out removes this account's disk previews")

    let legacyRoot = diskRoot.appendingPathComponent("legacy"), persistentRoot = diskRoot.appendingPathComponent("durable")
    let legacy = MediaPreviewCache(diskDirectory: legacyRoot)
    let layered = try layeredPNG()
    let legacyPhoto = try await legacy.thumbnail(for: key) { layered }
    check((try JSONEncoder().encode(legacyPhoto)).count > 3 * 1024 * 1024, "The PNG regression exceeds the old disk reader limit")
    // Manufacture an actual v1 JSON entry. Using the current writer alone
    // would silently stop exercising migration as the on-disk format changes.
    let ownerFolder = try FileManager.default.contentsOfDirectory(at: legacyRoot, includingPropertiesForKeys: nil)[0]
    let binary = try FileManager.default.contentsOfDirectory(at: ownerFolder, includingPropertiesForKeys: nil)[0]
    let encoded = try JSONEncoder().encode(legacyPhoto)
    let binaryData = try Data(contentsOf: binary)
    check(binaryData.starts(with: Data("bplist".utf8)) && binaryData.count < encoded.count,
      "PREVIEW-01 Large previews use binary storage without Base64 expansion")
    let json = binary.deletingPathExtension().appendingPathExtension("json")
    try encoded.write(to: json)
    try FileManager.default.removeItem(at: binary)
    let durable = MediaPreviewCache(diskDirectory: persistentRoot, legacyDirectory: legacyRoot)
    let offline: @Sendable () async throws -> Data = { throw URLError(.notConnectedToInternet) }
    let migrated = try await durable.thumbnail(for: key, fetch: offline)
    check(migrated.data == legacyPhoto.data, "A large image cached by an older build still works offline after upgrade")
    check(!FileManager.default.fileExists(atPath: json.path), "PREVIEW-02 Legacy bytes retire only after promotion")
    // A new instance can use the durable directory alone, even after the cache folder is purged.
    try FileManager.default.removeItem(at: legacyRoot)
    let reopened = MediaPreviewCache(diskDirectory: persistentRoot)
    let durablePhoto = try await reopened.thumbnail(for: key, fetch: offline)
    check(durablePhoto.data == legacyPhoto.data, "The promoted preview survives a purge of the old cache folder")
    _ = try await legacy.thumbnail(for: secondKey) { original }
    await durable.clear(ownerKey: key.ownerKey)
    let signedOut = MediaPreviewCache(diskDirectory: persistentRoot, legacyDirectory: legacyRoot)
    for revoked in [key, secondKey] {
      do {
        _ = try await signedOut.thumbnail(for: revoked, fetch: offline)
        check(false, "Signing out clears both old and durable preview directories")
      } catch { check(true, "Signing out clears both old and durable preview directories") }
    }

    let parallel = MediaPreviewCache()
    let one = DeferredImage(), two = DeferredImage(), three = DeferredImage()
    let taskOne = Task { try await parallel.thumbnail(for: key) { await one.bytes() } }
    let taskTwo = Task { try await parallel.thumbnail(for: secondKey) { await two.bytes() } }
    let thirdKey = MediaPreviewKey(identity: owner, asset: third)
    let taskThree = Task { try await parallel.thumbnail(for: thirdKey) { await three.bytes() } }
    await one.waitUntilStarted(); await two.waitUntilStarted(); await three.waitUntilStarted()
    check(true, "Three different visible images can download concurrently")
    await one.finish(original); await two.finish(original); await three.finish(original)
    _ = try await taskOne.value; _ = try await taskTwo.value; _ = try await taskThree.value

    let deduplicated = MediaPreviewCache(), duplicateCount = FetchCount(), duplicate = DeferredImage()
    let firstLoad = Task { try await deduplicated.thumbnail(for: key) { await duplicateCount.increment(); return await duplicate.bytes() } }
    await duplicate.waitUntilStarted()
    let secondLoad = Task { try await deduplicated.thumbnail(for: key) { await duplicateCount.increment(); return original } }
    await duplicate.finish(original)
    _ = try await firstLoad.value; _ = try await secondLoad.value
    check(await duplicateCount.value == 1, "Overlapping requests for one image share a download")
    let clearing = MediaPreviewCache(diskDirectory: diskRoot.appendingPathComponent("late")), late = DeferredImage()
    let lateLoad = Task { try await clearing.thumbnail(for: key) { await late.bytes() } }
    await late.waitUntilStarted(); await clearing.clear(ownerKey: key.ownerKey); await late.finish(original)
    do { _ = try await lateLoad.value; check(false, "Signing out rejects late disk writes") }
    catch { check(await clearing.statistics().entryCount == 0, "Signing out rejects late disk writes") }
    print("\(checks) checks, \(failures) failures")
    if failures > 0 { exit(1) }
  }
}
