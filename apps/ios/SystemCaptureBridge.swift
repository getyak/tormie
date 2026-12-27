import Foundation
import Observation
import UIKit

@MainActor @Observable final class SystemCaptureBridge {
  static let shared = SystemCaptureBridge()
  private(set) var context: SystemCaptureContext?
  var route: SystemCaptureRoute?
  var notice: String?
  var error: String?
  private(set) var pending: [SystemCaptureReceipt] = []
  private(set) var deliveringID: UUID?
  private(set) var failedID: UUID?
  private(set) var unreadableCount = 0
  private(set) var damagedOriginals: Set<UUID> = []
  var pendingCount: Int { pending.count }
  @ObservationIgnored private var pendingRevision = 0
  @ObservationIgnored private var nextRetry = Date.distantPast
  @ObservationIgnored private weak var store: WorkspaceStore?
  @ObservationIgnored private var drainTask: Task<Void, Never>?
  @ObservationIgnored private var routeQueue = SystemCaptureRouteBuffer()
  @ObservationIgnored private var quickAction: PendingCaptureQuickAction?

  private func bind(_ store: WorkspaceStore) throws {
    self.store = store
    if store.busy || store.restoringSession, store.session == nil, store.state == nil { return }
    guard let identity = store.identity, store.session != nil else { invalidate(); return }
    let account = try SystemCaptureAccount(origin: identity.origin, userID: identity.userID)
    let next = try SystemCaptureJournal.live().activate(account)
    if let previous = context, previous != next {
      resetDelivery()
      route = nil; routeQueue.clear(); notice = nil; error = nil
    }
    routeQueue.retain(context: next)
    context = next
    discoverRecordings()
    WatchPhoneBridge.shared.bind(store, context: next)
    AgentUpdates.shared.bind(store, owner: next)
  }
  func discoverRecordings() {
    guard let active = context, accepts(active), let store else { return }
    SystemRecordingCoordinator.shared.discoverDrafts(in: active, store: store) { [weak self] in
      self?.accepts(active) == true
    }
  }
  func invalidate(keepingColdQuickAction: Bool = false) {
    WatchPhoneBridge.shared.invalidate()
    SystemRecordingCoordinator.shared.accountWillChange()
    AgentUpdates.shared.invalidate()
    RecordReminders.shared.invalidate()
    resetDelivery()
    if !keepingColdQuickAction || quickAction?.context != nil { quickAction = nil }
    context = nil; route = nil; routeQueue.clear(); notice = nil; error = nil
    do { try SystemCaptureJournal.live().deactivate() }
    catch SystemCaptureError.unavailable { /* Historical prototype has no group entitlement. */ }
    catch { self.error = "Quick capture could not be closed. Open Tormie again before using system capture." }
  }
  func receiveQuickAction(_ mode: SystemCaptureMode) -> Bool {
    let published = context ?? (try? SystemCaptureJournal.live().currentContext())
    guard published != nil || store == nil || store?.restoringSession == true else { return false }
    // UIKit delivers the cold-launch action before SwiftUI can restore the workspace.
    quickAction = PendingCaptureQuickAction(mode: mode, context: published)
    NotificationCenter.default.post(name: .tormieSystemCapture, object: nil)
    return true
  }
  private func accepts(_ expected: SystemCaptureContext) -> Bool {
    guard UIApplication.shared.isProtectedDataAvailable, context == expected,
      let identity = store?.state?.identity, store?.session != nil,
      identity.origin == expected.account.origin, identity.userID == expected.account.userID else { return false }
    return (try? SystemCaptureJournal.live().currentContext()) == expected
  }
  // Read only the already-bound in-memory account while closing a recording.
  // The protected manifest is checked again when the original is handed off.
  func canRequestTranscription(_ expected: SystemCaptureContext) -> Bool {
    guard context == expected, let store, let owner = store.identity,
      owner.origin == expected.account.origin, owner.userID == expected.account.userID else { return false }
    return store.shouldTranscribeNewVoice
  }
  private func replacePending(_ receipts: [SystemCaptureReceipt]) {
    pending = receipts
    pendingRevision += 1
  }
  private func resetDelivery() {
    drainTask?.cancel(); drainTask = nil
    unreadableCount = 0; damagedOriginals.removeAll()
    deliveringID = nil; failedID = nil; nextRetry = .distantPast
    replacePending([])
  }
  func resume(_ store: WorkspaceStore, awaitingDelivery: Bool = false) async {
    let owner = store.identity, session = store.writingSessionID
    for attempt in 0..<5 {
      // A protected manifest can look absent while the phone is locked.
      // Never replace the owner generation or classify the queue in that state.
      guard UIApplication.shared.isProtectedDataAvailable, !Task.isCancelled,
        store.identity == owner, store.writingSessionID == session else { return }
      do {
        try bind(store)
        guard let active = context, accepts(active) else { return }
        if let action = quickAction {
          quickAction = nil
          if let request = action.route(in: active) { try routeQueue.enqueue(request) }
          nextRoute()
        }
        let journal = try SystemCaptureJournal.live()
        // Publish the app-group journal before starting any network work.
        let revision = pendingRevision
        let saved = try await Task.detached { try journal.inspectPending(account: active.account) }.value
        guard accepts(active), !Task.isCancelled else { return }
        if revision != pendingRevision { continue }
        unreadableCount = saved.unreadable
        damagedOriginals.formIntersection(saved.receipts.map(\.id))
        replacePending(saved.receipts)
        retryPending()
        for next in try journal.takeRoutes(context: active) { try routeQueue.enqueue(next) }
        nextRoute()
        if awaitingDelivery { await drainTask?.value }
        return
      } catch SystemCaptureError.signIn {
        return
      } catch SystemCaptureError.busy where attempt < 4 {
        do { try await Task.sleep(for: .milliseconds(200 * (attempt + 1))) } catch { return }
      } catch {
        if store.writingSessionID == session, !Task.isCancelled {
          self.error = "Saved captures remain on this device. " + error.localizedDescription
        }
        return
      }
    }
  }
  func retryPending(immediately: Bool = false) {
    guard !pending.isEmpty, drainTask == nil, immediately || Date() >= nextRetry,
      let expected = context, accepts(expected), store?.client != nil else { return }
    drainTask = Task {
      defer {
        if context == expected {
          drainTask = nil
          deliveringID = nil
        }
      }
      do {
        let journal = try SystemCaptureJournal.live()
        repeat {
          try await drain(journal, context: expected)
        } while accepts(expected) && !Task.isCancelled && pending.contains(where: { !damagedOriginals.contains($0.id) })
        if accepts(expected), !Task.isCancelled {
          failedID = nil; error = nil
          nextRetry = damagedOriginals.isEmpty ? .distantPast : Date().addingTimeInterval(30)
        }
      } catch is CancellationError {
        return
      } catch {
        if accepts(expected), !Task.isCancelled {
          failedID = deliveringID
          nextRetry = Date().addingTimeInterval(10)
          self.error = "Saved here. Sync didn’t finish. " + error.localizedDescription
        }
      }
    }
  }
  func photoBytes(_ asset: ServiceAsset, owner: WorkspaceIdentity) async throws -> Data? {
    guard let expected = context, expected.account.key == owner.storageKey else { return nil }
    for receipt in pending {
      guard let file = receipt.files.first(where: { $0.localAsset == asset }) else { continue }
      guard accepts(expected) else { throw CancellationError() }
      let journal = try SystemCaptureJournal.live()
      let data = try await Task.detached(priority: .userInitiated) { try journal.bytes(file, receipt: receipt) }.value
      guard accepts(expected) else { throw CancellationError() }
      return data
    }
    return nil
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
    let receipt = try await Task.detached(priority: .userInitiated) {
      try journal.stage(id: id, context: expected, text: text, channel: "quick-editor", files: files)
    }.value
    guard accepts(expected) else { throw SystemCaptureError.signIn }
    notice = "Saved on this device. Waiting to sync."
    if !pending.contains(where: { $0.id == receipt.id }) { replacePending(pending + [receipt]) }
    retryPending(immediately: true)
  }
  private func drain(_ journal: SystemCaptureJournal, context expected: SystemCaptureContext) async throws {
    guard accepts(expected), let store, let client = store.client, let owner = store.identity else { throw CancellationError() }
    // Reload the actual checkpoints so a retry cannot replace a frozen request
    // with the earlier presentation snapshot.
    let revision = pendingRevision
    let saved = try await Task.detached { try journal.inspectPending(account: expected.account) }.value
    guard accepts(expected), !Task.isCancelled else { return }
    if revision == pendingRevision {
      unreadableCount = saved.unreadable
      damagedOriginals.formIntersection(saved.receipts.map(\.id))
      replacePending(saved.receipts)
    }
    receipts: for var receipt in saved.receipts {
      guard accepts(expected), !Task.isCancelled else { return }
      deliveringID = receipt.id
      do {
        if receipt.channel == "watch" {
          // Never consume the shared receipt before the Watch inbox has
          // acknowledged the same account and original.
          let checkpoint = receipt
          try await Task.detached(priority: .utility) {
            try WatchPhoneStore().confirmStaging(checkpoint, context: expected)
          }.value
          guard accepts(expected), !Task.isCancelled else { return }
        }
        for file in receipt.files {
          let needsUpload = receipt.uploadedAssets[file.id] == nil
          let photo = file.localAsset.mimeType?.hasPrefix("image/") == true
          if !needsUpload && !photo { continue }
          let original = receipt
          let bytes: Data
          do {
            bytes = try await Task.detached { try journal.bytes(file, receipt: original) }.value
          } catch {
            guard accepts(expected), !Task.isCancelled else { return }
            // Only a local original is unavailable. Preserve the receipt and
            // let unrelated notes continue. No partial capture is submitted.
            damagedOriginals.insert(original.id)
            continue receipts
          }
          guard accepts(expected), !Task.isCancelled else { return }
          if photo { try await store.retainSystemPhoto(bytes, asset: file.localAsset, owner: owner) }
          guard accepts(expected), !Task.isCancelled else { return }
          if !needsUpload { continue }
          let asset = try await client.upload(data: bytes, filename: file.filename, contentType: file.mime, sha256: file.sha256, id: file.id)
          guard accepts(expected), !Task.isCancelled else { return }
          guard asset.sha256 == file.sha256, asset.sizeBytes == file.size else { throw SystemCaptureError.damaged }
          let encoder = JSONEncoder(); encoder.keyEncodingStrategy = .convertToSnakeCase
          receipt.uploadedAssets[file.id] = try encoder.encode(asset)
          try receipt.validateCheckpoint()
          try journal.checkpoint(receipt, context: expected)
        }
        damagedOriginals.remove(receipt.id)
        if receipt.frozenBody == nil {
          receipt.frozenBody = try receipt.recordBody()
          try journal.checkpoint(receipt, context: expected)
        }
        guard accepts(expected), !Task.isCancelled else { return }
        let input = QueuedCapture(id: receipt.id, text: receipt.text, createdAt: ISO8601DateFormatter().string(from: receipt.createdAt))
        let response: RecordResponse
        var recoveredWatchReceipt = false
        do {
          response = try await client.create(input, frozenBody: receipt.frozenBody)
        } catch let failure as ServiceRequestError where receipt.channel == "watch" &&
          failure.status == 409 && failure.code == "idempotency_mismatch" {
          guard accepts(expected), !Task.isCancelled else { return }
          do {
            response = try await client.record(receipt.id.uuidString.lowercased())
          } catch let read as ServiceRequestError where read.recordReadUnavailable {
            throw SystemCaptureError.damaged
          }
          guard accepts(expected), !Task.isCancelled else { return }
          let earlier = response.record
          guard receipt.matchesEarlierWatchDelivery(id: earlier.id, kind: earlier.kind,
            source: earlier.meta?.source, channel: earlier.meta?.systemCapture?.channel,
            assets: (earlier.assets ?? []).map { ($0.sha256, $0.sizeBytes, $0.userID) })
          else { throw SystemCaptureError.damaged }
          recoveredWatchReceipt = true
        } catch let failure as ServiceRequestError where !receipt.files.isEmpty && failure.rejectedOriginal {
          throw SystemCaptureError.damaged
        }
        guard accepts(expected), !Task.isCancelled else { return }
        guard recoveredWatchReceipt || receipt.matchesDelivery(id: response.record.id, text: response.record.text,
          assets: (response.record.assets ?? []).map { ($0.id, $0.sha256, $0.sizeBytes, $0.userID) })
        else { throw SystemCaptureError.damaged }
        try await store.acceptSystemRecord(response.record, owner: owner,
          transcribeOriginal: receipt.voice?.transcribe == true ? receipt.id : nil)
        guard accepts(expected), !Task.isCancelled else { return }
        try journal.acknowledge(receipt, context: expected)
        replacePending(pending.filter { $0.id != receipt.id })
        notice = "Saved and synced."
      } catch SystemCaptureError.damaged {
        guard accepts(expected), !Task.isCancelled else { return }
        // Isolate one unverifiable checkpoint. Account, transport and storage
        // errors still stop the pass and use the normal retry policy.
        damagedOriginals.insert(receipt.id)
      }
    }
  }

}
extension SystemCaptureFile {
  var localAsset: ServiceAsset {
    ServiceAsset(id: id.uuidString.lowercased(), sha256: sha256, filename: filename,
      mimeType: mime.lowercased(), sizeBytes: size, url: nil)
  }
}

extension SystemCaptureReceipt {
  var localRecord: ServiceRecord? {
    guard kind != "audio", kind != "video" else { return nil }
    return ServiceRecord(id: id.uuidString.lowercased(), text: text, kind: kind,
      capturedAt: ISO8601DateFormatter().string(from: createdAt), version: 0,
      assets: files.map(\.localAsset), meta: RecordMetadata(timezone: timezone))
  }
}
