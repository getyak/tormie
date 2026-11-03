import Foundation
import Observation

@MainActor @Observable final class SystemCaptureBridge {
  static let shared = SystemCaptureBridge()
  private(set) var context: SystemCaptureContext?
  var route: SystemCaptureRoute?
  var notice: String?
  var error: String?
  private(set) var pendingCount = 0
  @ObservationIgnored private weak var store: WorkspaceStore?
  @ObservationIgnored private var draining = false
  @ObservationIgnored private var routeQueue: [SystemCaptureRoute] = []

  func bind(_ store: WorkspaceStore) {
    self.store = store
    guard let identity = store.state?.identity, store.session != nil else { invalidate(); return }
    do {
      let account = try SystemCaptureAccount(origin: identity.origin, userID: identity.userID)
      let next = try SystemCaptureJournal.live().activate(account)
      if context?.account != next.account { route = nil; routeQueue = []; notice = nil; error = nil }
      context = next
    } catch { context = nil; route = nil; routeQueue = []; self.error = error.localizedDescription }
  }
  func invalidate() {
    context = nil; route = nil; routeQueue = []; pendingCount = 0; notice = nil
    do { try SystemCaptureJournal.live().deactivate() }
    catch SystemCaptureError.unavailable { /* Historical prototype has no group entitlement. */ }
    catch { self.error = "Quick capture could not be closed. Open Tormie again before using system capture." }
  }
  private func accepts(_ expected: SystemCaptureContext) -> Bool {
    guard context == expected, let identity = store?.state?.identity, store?.session != nil,
      identity.origin == expected.account.origin, identity.userID == expected.account.userID else { return false }
    return (try? SystemCaptureJournal.live().currentContext()) == expected
  }
  func resume(_ store: WorkspaceStore) async {
    bind(store)
    guard let context, accepts(context) else { return }
    do {
      let journal = try SystemCaptureJournal.live()
      routeQueue += try journal.takeRoutes(context: context)
      nextRoute()
      try await drain(journal, context: context)
    } catch {
      if accepts(context) { self.error = "Saved captures remain on this device. " + error.localizedDescription }
    }
  }
  func open(_ mode: SystemCaptureMode) {
    guard let context, accepts(context) else { error = SystemCaptureError.signIn.localizedDescription; return }
    routeQueue.append(SystemCaptureRoute(mode: mode, context: context)); nextRoute()
  }
  func nextRoute() {
    guard route == nil else { return }
    while !routeQueue.isEmpty {
      let next = routeQueue.removeFirst()
      if accepts(next.context), Date().timeIntervalSince(next.createdAt) < 60 { route = next; return }
    }
  }
  func finishRoute() { route = nil; nextRoute() }
  func save(id: UUID, text: String, files: [SystemCaptureFileInput] = []) async throws {
    guard let expected = context, accepts(expected) else { throw SystemCaptureError.signIn }
    let journal = try SystemCaptureJournal.live()
    _ = try await Task.detached(priority: .userInitiated) {
      try journal.stage(id: id, context: expected, text: text, channel: "quick-editor", files: files)
    }.value
    guard accepts(expected) else { throw SystemCaptureError.signIn }
    notice = "Saved on this device. Waiting to sync."
    pendingCount = (try? journal.pending(account: expected.account).count) ?? pendingCount + 1
    Task {
      do { try await self.drain(journal, context: expected) }
      catch { if self.accepts(expected) { self.error = "Saved here. Sync didn’t finish. " + error.localizedDescription } }
    }
  }
  private func drain(_ journal: SystemCaptureJournal, context expected: SystemCaptureContext) async throws {
    guard !draining, accepts(expected), let store, let client = store.client else { return }
    draining = true; defer { draining = false }
    let saved = try await Task.detached { try journal.pending(account: expected.account) }.value
    guard accepts(expected) else { return }
    pendingCount = saved.count
    for var receipt in saved {
      guard accepts(expected), !Task.isCancelled else { return }
      for file in receipt.files where receipt.uploadedAssets[file.id] == nil {
        let original = receipt
        let bytes = try await Task.detached { try journal.bytes(file, receipt: original) }.value
        guard accepts(expected) else { return }
        let asset = try await client.upload(data: bytes, filename: file.filename, contentType: file.mime, sha256: file.sha256, id: file.id)
        guard accepts(expected) else { return }
        guard asset.sha256 == file.sha256, asset.sizeBytes == file.size else { throw SystemCaptureError.damaged }
        let encoder = JSONEncoder(); encoder.keyEncodingStrategy = .convertToSnakeCase
        receipt.uploadedAssets[file.id] = try encoder.encode(asset)
        try journal.checkpoint(receipt, context: expected)
      }
      if receipt.frozenBody == nil {
        var provenance: [String: Any] = ["channel": receipt.channel, "source_urls": receipt.sourceURLs]
        if let text = receipt.suppliedText { provenance["supplied_text"] = text }
        let assets: [Any] = try receipt.files.map { file in
          guard let data = receipt.uploadedAssets[file.id] else { throw SystemCaptureError.damaged }
          return try JSONSerialization.jsonObject(with: data)
        }
        let mime = receipt.files.first?.mime ?? ""
        let kind = receipt.files.isEmpty ? "text" : mime.hasPrefix("audio/") ? "audio" : mime.hasPrefix("image/") ? "image" : mime.hasPrefix("video/") ? "video" : "file"
        receipt.frozenBody = try JSONSerialization.data(withJSONObject: [
          "id": receipt.id.uuidString.lowercased(), "text": receipt.text, "kind": kind,
          "captured_at": ISO8601DateFormatter().string(from: receipt.createdAt), "assets": assets,
          "meta": ["source": "ios", "timezone": receipt.timezone, "text_layer": "original_text", "system_capture": provenance],
        ], options: [.sortedKeys])
        try journal.checkpoint(receipt, context: expected)
      }
      guard accepts(expected) else { return }
      let input = QueuedCapture(id: receipt.id, text: receipt.text, createdAt: ISO8601DateFormatter().string(from: receipt.createdAt))
      let response = try await client.create(input, frozenBody: receipt.frozenBody)
      guard accepts(expected) else { return }
      guard response.record.id.lowercased() == receipt.id.uuidString.lowercased(), response.record.text == receipt.text,
        Set(response.record.assets?.map(\.id) ?? []) == Set(try receipt.uploadedAssets.values.map { try JSONDecoder.systemCaptureAsset.decode(ServiceAsset.self, from: $0).id })
      else { throw SystemCaptureError.damaged }
      try journal.acknowledge(receipt, context: expected)
      pendingCount -= 1
    }
    if accepts(expected), !saved.isEmpty {
      error = nil; notice = "Saved and synced."
      await store.refresh()
    }
  }
}
private extension JSONDecoder {
  static var systemCaptureAsset: JSONDecoder { let decoder = JSONDecoder(); decoder.keyDecodingStrategy = .convertFromSnakeCase; return decoder }
}
