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
  @ObservationIgnored private var routeQueue = SystemCaptureRouteBuffer()

  func bind(_ store: WorkspaceStore) {
    self.store = store
    if store.busy || store.restoringSession, store.session == nil, store.state == nil { return }
    guard let identity = store.state?.identity, store.session != nil else { invalidate(); return }
    do {
      let account = try SystemCaptureAccount(origin: identity.origin, userID: identity.userID)
      let next = try SystemCaptureJournal.live().activate(account)
      if let previous = context?.account, previous != next.account { route = nil; routeQueue.clear(); notice = nil; error = nil }
      routeQueue.retain(context: next)
      context = next
      WatchPhoneBridge.shared.bind(store, context: next)
    } catch { context = nil; route = nil; routeQueue.clear(); self.error = error.localizedDescription }
  }
  func invalidate() {
    WatchPhoneBridge.shared.invalidate()
    SystemRecordingCoordinator.shared.accountWillChange()
    RecordReminders.shared.invalidate()
    context = nil; route = nil; routeQueue.clear(); pendingCount = 0; notice = nil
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
      for next in try journal.takeRoutes(context: context) { try routeQueue.enqueue(next) }
      nextRoute()
      try await drain(journal, context: context)
    } catch {
      if accepts(context) { self.error = "Saved captures remain on this device. " + error.localizedDescription }
    }
  }
  func open(_ mode: SystemCaptureMode) {
    guard let expected = context ?? (try? SystemCaptureJournal.live().currentContext()) else { error = SystemCaptureError.signIn.localizedDescription; return }
    do { try routeQueue.enqueue(SystemCaptureRoute(mode: mode, context: expected)) } catch { self.error = error.localizedDescription }
    if accepts(expected) { nextRoute() }
  }
  func openRecording(_ id: UUID) {
    guard let expected = context ?? (try? SystemCaptureJournal.live().currentContext()) else { error = SystemCaptureError.signIn.localizedDescription; return }
    var next = SystemCaptureRoute(mode: .voice, context: expected)
    next.recordingID = id
    do { try routeQueue.enqueue(next) } catch { self.error = error.localizedDescription }
    if accepts(expected) { nextRoute() }
  }
  func nextRoute() {
    guard route == nil, let context, accepts(context) else { return }
    route = routeQueue.next(context: context)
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
        receipt.frozenBody = try receipt.recordBody()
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
