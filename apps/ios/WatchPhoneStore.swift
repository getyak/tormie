import Foundation

enum WatchPhoneConnectionState: Equatable, Sendable {
  case unsupported, checking, unpaired, notInstalled, signedOut, ready, offline, needsAttention
  init(supported: Bool, activated: Bool, paired: Bool, installed: Bool, signedIn: Bool, reachable: Bool) {
    if !supported { self = .unsupported }
    else if !signedIn { self = .signedOut }
    else if !activated { self = .checking }
    else if !paired { self = .unpaired }
    else if !installed { self = .notInstalled }
    else { self = reachable ? .ready : .offline }
  }
  var title: String {
    switch self {
    case .unsupported: "Apple Watch unavailable"
    case .checking: "Checking Apple Watch…"
    case .unpaired: "No Apple Watch paired"
    case .notInstalled: "Install Tormie on Watch"
    case .signedOut: "Sign in on iPhone"
    case .ready: "Ready"
    case .offline: "Waiting for Watch"
    case .needsAttention: "Connection needs attention"
    }
  }
  var guidance: String {
    switch self {
    case .unsupported: "Apple Watch connectivity is unavailable on this device."
    case .checking: "Your Watch connects automatically."
    case .unpaired: "Pair your Apple Watch using the Watch app on iPhone. Tormie will connect automatically."
    case .notInstalled: "Open the Watch app on iPhone and install Tormie. No separate sign-in is needed on Watch."
    case .signedOut: "Sign in to Tormie on iPhone. Your paired Watch will use the same account."
    case .ready: "Your Watch uses this Tormie account. Recordings sync automatically."
    case .offline: "Open Tormie on Watch for live text. Original recordings stay safe and sync when available."
    case .needsAttention: "Your originals are kept. Try the connection again."
    }
  }
  func localizedTitle(language: InterfaceLanguage) -> String {
    switch self {
    case .unsupported: language.text(.iosWatchUnavailable)
    case .checking: language.text(.iosWatchChecking)
    case .unpaired: language.text(.iosWatchUnpaired)
    case .notInstalled: language.text(.iosWatchNotInstalled)
    case .signedOut: language.text(.iosWatchSignIn)
    case .ready: language.text(.iosWatchReady)
    case .offline: language.text(.iosWatchWaiting)
    case .needsAttention: language.text(.iosWatchAttention)
    }
  }
  func localizedGuidance(language: InterfaceLanguage) -> String {
    switch self {
    case .unsupported: language.text(.iosWatchUnsupportedGuidance)
    case .checking: language.text(.iosWatchCheckingGuidance)
    case .unpaired: language.text(.iosWatchUnpairedGuidance)
    case .notInstalled: language.text(.iosWatchNotInstalledGuidance)
    case .signedOut: language.text(.iosWatchSignedOutGuidance)
    case .ready: language.text(.iosWatchReadyGuidance)
    case .offline: language.text(.iosWatchOfflineGuidance)
    case .needsAttention: language.text(.iosWatchAttentionGuidance)
    }
  }
}

struct WatchPhoneOriginal: Codable, Identifiable, Equatable, Sendable {
  enum Phase: String, Codable, Sendable { case receiving, received, staged, synced }
  var id: UUID { capture.id }
  let capture: WatchCaptureManifest
  var phase: Phase = .receiving
  var version: Int?
  var textPhase: WatchTextPhase = .off
  var textRevision = 0
  var transcript: String?
}
private struct WatchPhoneApprovals: Codable {
  var active: WatchBinding?
  var known: [WatchBinding] = []
}
struct WatchReminderAction: Codable, Sendable {
  let id: UUID
  let pointer: WatchReminderPointer
  let kind: WatchRequest.Kind
  let createdAt: Date
  let fireAt: Date?
  var completed = false
  var authorizedRecordID: String?
  var authorizedVersion: Int?
}

/// The receive obligation and original are secured synchronously inside the
/// WCSession callback. Main-actor/network work happens only after it returns.
struct WatchPhoneStore: Sendable {
  private static let originalLock = NSRecursiveLock()
  var root = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
    .appendingPathComponent("Tormie-Watch-Inbox", isDirectory: true)
  private var approvalsURL: URL { root.appendingPathComponent("approvals.json") }
  private func folder(_ id: UUID) -> URL { root.appendingPathComponent(id.uuidString.lowercased(), isDirectory: true) }
  private func manifestURL(_ id: UUID) -> URL { folder(id).appendingPathComponent("obligation.json") }
  func audioURL(_ item: WatchPhoneOriginal) -> URL { folder(item.id).appendingPathComponent("original.m4a") }
  private func secure(_ url: URL) throws {
    try FileManager.default.createDirectory(at: url, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
    let info = try url.resourceValues(forKeys: [.isDirectoryKey, .isSymbolicLinkKey])
    guard info.isDirectory == true, info.isSymbolicLink != true else { throw WatchCaptureError.damaged }
  }
  private func write<T: Encodable>(_ item: T, to url: URL) throws {
    try secure(url.deletingLastPathComponent())
    let encoder = JSONEncoder(); encoder.outputFormatting = [.sortedKeys]
    let data = try encoder.encode(item)
    guard data.count <= 4 * 1024 * 1024 else { throw WatchCaptureError.tooLarge }
    #if os(iOS)
    try data.write(to: url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
    #else
    try data.write(to: url, options: .atomic)
    #endif
  }
  private func read<T: Decodable>(_ type: T.Type, at url: URL) throws -> T {
    let info = try url.resourceValues(forKeys: [.isRegularFileKey, .isSymbolicLinkKey, .fileSizeKey])
    guard info.isRegularFile == true, info.isSymbolicLink != true, (info.fileSize ?? Int.max) <= 4 * 1024 * 1024 else { throw WatchCaptureError.damaged }
    return try JSONDecoder().decode(type, from: Data(contentsOf: url))
  }
  private func approvals() throws -> WatchPhoneApprovals {
    guard FileManager.default.fileExists(atPath: approvalsURL.path) else { return .init() }
    let value = try read(WatchPhoneApprovals.self, at: approvalsURL)
    guard value.known.count <= 4096, Set(value.known.map(\.id)).count == value.known.count,
      value.known.allSatisfy({ $0.isValid(at: $0.approvedAt) }),
      value.active == nil || value.known.contains(value.active!) else { throw WatchCaptureError.damaged }
    return value
  }
  private func current(_ context: SystemCaptureContext) throws -> WatchBinding {
    guard context.expiresAt > Date(), let active = try approvals().active,
      active.account == context.account, active.generation == context.generation, active.isValid() else { throw WatchCaptureError.connect }
    return active
  }
  func binding(context: SystemCaptureContext) throws -> WatchBinding? {
    guard let active = try approvals().active, active.account == context.account,
      active.generation == context.generation, context.expiresAt > Date() else { return nil }
    return active
  }
  func backgroundBinding() throws -> WatchBinding? { try approvals().active }
  func isApproved(_ binding: WatchBinding, context: SystemCaptureContext) throws -> Bool {
    _ = try current(context)
    let known = try approvals().known
    return binding.isValid() && binding.account == context.account && binding.generation == context.generation &&
      known.contains(binding)
  }
  private func actionURL(_ id: UUID) -> URL { root.appendingPathComponent("actions", isDirectory: true).appendingPathComponent(id.uuidString.lowercased() + ".json") }
  func reminderAction(_ request: WatchRequest, context: SystemCaptureContext) throws -> WatchReminderAction {
    try request.validate()
    guard let binding = request.binding, try isApproved(binding, context: context),
      let pointer = request.reminder, pointer.belongs(to: binding),
      request.kind == .snooze || request.kind == .reviewed else { throw WatchCaptureError.connect }
    let url = actionURL(request.id)
    if FileManager.default.fileExists(atPath: url.path) {
      let previous = try read(WatchReminderAction.self, at: url)
      guard previous.id == request.id, previous.pointer == pointer, previous.kind == request.kind,
        Date().timeIntervalSince(previous.createdAt) <= 86400 else { throw WatchCaptureError.conflict }
      return previous
    }
    let directory = url.deletingLastPathComponent(); try secure(directory)
    let prior = try FileManager.default.contentsOfDirectory(at: directory, includingPropertiesForKeys: nil)
    for old in prior where UUID(uuidString: old.deletingPathExtension().lastPathComponent) != nil {
      if let action = try? read(WatchReminderAction.self, at: old), Date().timeIntervalSince(action.createdAt) > 86400 {
        try FileManager.default.removeItem(at: old)
      }
    }
    guard try FileManager.default.contentsOfDirectory(atPath: directory.path).count < 2048 else { throw WatchCaptureError.tooLarge }
    let now = Date(), next = WatchReminderAction(id: request.id, pointer: pointer, kind: request.kind,
      createdAt: now, fireAt: request.kind == .snooze ? now.addingTimeInterval(3600) : nil)
    try write(next, to: url); return next
  }
  func completeReminderAction(_ id: UUID, context: SystemCaptureContext) throws {
    let binding = try current(context), url = actionURL(id)
    var item = try read(WatchReminderAction.self, at: url)
    guard item.pointer.belongs(to: binding) else { throw WatchCaptureError.connect }
    item.completed = true; try write(item, to: url)
  }
  func authorizeReminderAction(_ id: UUID, context: SystemCaptureContext, recordID: String, version: Int) throws {
    let binding = try current(context), url = actionURL(id)
    var item = try read(WatchReminderAction.self, at: url)
    guard item.pointer.belongs(to: binding), UUID(uuidString: recordID) != nil, version > 0,
      item.authorizedRecordID == nil || (item.authorizedRecordID == recordID && item.authorizedVersion == version) else { throw WatchCaptureError.conflict }
    item.authorizedRecordID = recordID; item.authorizedVersion = version
    try write(item, to: url)
  }
  /// Only the verified phone account and its paired, installed companion may
  /// create an automatic approval. Existing capture manifests keep their consent.
  func connect(context: SystemCaptureContext, paired: Bool, installed: Bool, liveTextAllowed: Bool = false) throws -> WatchBinding? {
    guard paired && installed else { return nil }
    let previous = try binding(context: context)
    let next = try approve(context: context, liveTextAllowed: liveTextAllowed)
    if previous?.id != next.id {
      for item in try originals(context: context)
        where item.phase == .synced && [.queued, .transcribing].contains(item.textPhase) {
        if try !allowsText(for: item.capture, context: context) {
          try setText(id: item.id, context: context, phase: .off)
        }
      }
    }
    return next
  }
  func approve(context: SystemCaptureContext, liveTextAllowed: Bool, at now: Date = Date()) throws -> WatchBinding {
    guard context.expiresAt > now else { throw WatchCaptureError.connect }
    var value = try approvals()
    if let active = value.active, active.account == context.account, active.generation == context.generation,
      active.expiresAt.timeIntervalSince(now) > 2 * 86400,
      active.liveTextPolicyVersion == WatchBinding.currentLiveTextPolicyVersion, active.liveTextAllowed == liveTextAllowed { return active }
    let next = WatchBinding(id: UUID(), account: context.account, generation: context.generation,
      approvedAt: now, liveTextAllowed: liveTextAllowed)
    guard value.known.count < 4096 else { throw WatchCaptureError.tooLarge }
    value.known.append(next); value.active = next
    try write(value, to: approvalsURL); return next
  }
  /// Text authority is the exact current permission period, not a historical
  /// original's immutable liveText intention. Original intake remains separate.
  func allowsText(for capture: WatchCaptureManifest, context: SystemCaptureContext) throws -> Bool {
    try current(context).allowsLiveText(for: capture)
  }
  func erase(_ account: SystemCaptureAccount) throws {
    try Self.originalLock.withLock {
      let fm = FileManager.default
      guard fm.fileExists(atPath: root.path) else { return }
      var failed = false
      do {
        var value = try approvals()
        if value.active?.account == account { value.active = nil }
        value.known.removeAll { $0.account == account }
        try write(value, to: approvalsURL)
      } catch { failed = true }
      for url in try fm.contentsOfDirectory(at: root, includingPropertiesForKeys: nil) {
        guard let id = UUID(uuidString: url.lastPathComponent) else { continue }
        do {
          if try original(id).capture.binding.account == account { try fm.removeItem(at: url) }
        } catch { failed = true }
      }
      let actions = root.appendingPathComponent("actions")
      if fm.fileExists(atPath: actions.path) {
        for url in try fm.contentsOfDirectory(at: actions, includingPropertiesForKeys: nil)
          where url.pathExtension == "json" {
          do {
            if try read(WatchReminderAction.self, at: url).pointer.accountKey == account.key {
              try fm.removeItem(at: url)
            }
          } catch { failed = true }
        }
      }
      // Unknown or corrupt obligations cannot safely be attributed to an owner.
      if failed { throw WatchCaptureError.damaged }
    }
  }
  func deactivate() throws {
    var value = try approvals(); value.active = nil; try write(value, to: approvalsURL)
  }
  private func original(_ id: UUID) throws -> WatchPhoneOriginal {
    let info = try folder(id).resourceValues(forKeys: [.isDirectoryKey, .isSymbolicLinkKey])
    guard info.isDirectory == true, info.isSymbolicLink != true else { throw WatchCaptureError.damaged }
    let item = try read(WatchPhoneOriginal.self, at: manifestURL(id)); try item.capture.validate()
    guard item.id == id, (item.transcript?.utf8.count ?? 0) <= WatchWire.maximumTextBytes else { throw WatchCaptureError.damaged }
    return item
  }
  func originals(context: SystemCaptureContext) throws -> [WatchPhoneOriginal] {
    _ = try current(context)
    guard FileManager.default.fileExists(atPath: root.path) else { return [] }
    return try FileManager.default.contentsOfDirectory(at: root, includingPropertiesForKeys: nil).compactMap { url in
      guard let id = UUID(uuidString: url.lastPathComponent) else { return nil }
      guard let item = try? original(id) else { return nil }
      return item.capture.binding.account == context.account ? item : nil
    }.sorted { $0.capture.createdAt < $1.capture.createdAt }
  }
  func recoveryIssueCount() throws -> Int {
    guard FileManager.default.fileExists(atPath: root.path) else { return 0 }
    return try FileManager.default.contentsOfDirectory(at: root, includingPropertiesForKeys: nil).filter { url in
      guard let id = UUID(uuidString: url.lastPathComponent) else { return false }
      return (try? original(id)) == nil
    }.count
  }
  @discardableResult func receive(file: URL, envelope: WatchAudioEnvelope, context: SystemCaptureContext,
    isCurrent: () -> Bool) throws -> WatchPhoneOriginal {
    try Self.originalLock.withLock {
    try envelope.validate(); _ = try current(context)
    let capture = envelope.capture, known = try approvals().known
    guard isCurrent(), capture.binding.account == context.account,
      known.contains(capture.binding) else { throw WatchCaptureError.connect }
    let incoming = try WatchJournal.fingerprint(file)
    guard incoming.bytes == capture.bytes, incoming.sha256 == capture.sha256 else { throw WatchCaptureError.conflict }
    var item: WatchPhoneOriginal
    let manifest = manifestURL(capture.id)
    if FileManager.default.fileExists(atPath: manifest.path) {
      item = try original(capture.id)
      guard item.capture.binding == capture.binding, item.capture.sha256 == capture.sha256,
        item.capture.createdAt == capture.createdAt, item.capture.timezone == capture.timezone,
        item.capture.liveText == capture.liveText, item.capture.bytes == capture.bytes else { throw WatchCaptureError.conflict }
    } else {
      item = WatchPhoneOriginal(capture: capture)
      // The intent retains the owner even if termination occurs during copy.
      let staging = root.appendingPathComponent(".receiving-" + capture.id.uuidString, isDirectory: true)
      defer { try? FileManager.default.removeItem(at: staging) }
      try write(item, to: staging.appendingPathComponent("obligation.json"))
      try FileManager.default.moveItem(at: staging, to: folder(capture.id))
    }
    let destination = audioURL(item)
    if FileManager.default.fileExists(atPath: destination.path) {
      let saved = try WatchJournal.fingerprint(destination)
      guard saved.bytes == capture.bytes, saved.sha256 == capture.sha256 else { throw WatchCaptureError.conflict }
    } else {
      let temp = folder(capture.id).appendingPathComponent("incoming-" + UUID().uuidString)
      defer { try? FileManager.default.removeItem(at: temp) }
      try SystemCaptureJournal.copyOriginal(file, to: temp, maximumBytes: WatchWire.maximumAudioBytes)
      let saved = try WatchJournal.fingerprint(temp)
      guard saved.bytes == capture.bytes, saved.sha256 == capture.sha256 else { throw WatchCaptureError.conflict }
      try FileManager.default.moveItem(at: temp, to: destination)
    }
    if item.phase == .receiving { item.phase = .received; try write(item, to: manifest) }
    guard isCurrent(), (try? current(context)) != nil else { throw WatchCaptureError.connect }
    return item
    }
  }
  func reconcile(context: SystemCaptureContext) throws {
    try Self.originalLock.withLock {
      for var item in try originals(context: context) where item.phase == .receiving {
        guard let actual = try? WatchJournal.fingerprint(audioURL(item)),
          actual.sha256 == item.capture.sha256, actual.bytes == item.capture.bytes else { continue }
        item.phase = .received; try write(item, to: manifestURL(item.id))
      }
    }
  }
  private func mutate(_ id: UUID, context: SystemCaptureContext, update: (inout WatchPhoneOriginal) throws -> Void) throws {
    try Self.originalLock.withLock {
    _ = try current(context); var item = try original(id)
    guard item.capture.binding.account == context.account else { throw WatchCaptureError.connect }
    try update(&item); try write(item, to: manifestURL(id))
    }
  }
  // An invalid item can wait for recovery. Session, lock and shared I/O
  // failures, including a protected device, must still stop the batch.
  func stageIfReadable(id: UUID, context: SystemCaptureContext, journal: SystemCaptureJournal,
    voice: SystemVoiceCapture?) throws -> Bool {
    do {
      try stageForDelivery(id: id, context: context, journal: journal, voice: voice)
      return true
    } catch SystemCaptureError.damaged, SystemCaptureError.conflict,
      SystemCaptureError.unsupported, SystemCaptureError.tooLarge,
      WatchCaptureError.damaged, WatchCaptureError.conflict, is DecodingError {
      return false
    } catch let error as CocoaError where [.fileReadNoSuchFile, .fileNoSuchFile].contains(error.code) {
      return false
    }
  }
  // Either the receiver or the shared uploader may resume first. Recover the
  // exact durable receipt, including any live caption lost during restart.
  func stageForDelivery(id: UUID, context: SystemCaptureContext, journal: SystemCaptureJournal,
    voice: SystemVoiceCapture?) throws {
    try Self.originalLock.withLock {
      _ = try current(context)
      guard try journal.currentContext() == context else { throw WatchCaptureError.connect }
      let item = try original(id)
      guard item.capture.binding.account == context.account else { throw WatchCaptureError.connect }
      guard item.phase == .received else { return }
      guard let digest = item.capture.sha256 else { throw WatchCaptureError.damaged }
      if let existing = try journal.watchReceipt(id: id, context: context) {
        try confirmStaging(existing, context: context)
        return
      }
      let receipt = try journal.stage(id: id, context: context, text: voice?.onDeviceText ?? "", channel: "watch",
        files: [.init(url: audioURL(item), filename: id.uuidString.lowercased() + ".m4a", mime: "audio/mp4")],
        capturedAt: item.capture.createdAt, timezone: item.capture.timezone, voice: voice,
        expectedWatchAudio: (item.capture.bytes, digest))
      try confirmStaging(receipt, context: context)
    }
  }

  // A pending system receipt was already authorized. An unavailable Watch
  // must not prevent the phone from completing this local handoff.
  func confirmStaging(_ receipt: SystemCaptureReceipt, context: SystemCaptureContext) throws {
    try Self.originalLock.withLock {
      guard receipt.account == context.account, receipt.channel == "watch", receipt.files.count == 1,
        let file = receipt.files.first, let item = try? original(receipt.id),
        item.capture.binding.account == context.account,
        item.capture.sha256 == file.sha256, item.capture.bytes == file.size,
        file.mime == "audio/mp4", item.phase != .receiving else { throw SystemCaptureError.damaged }
      guard item.phase == .received else { return }
      var confirmed = item
      confirmed.phase = .staged
      try write(confirmed, to: manifestURL(item.id))
    }
  }

  func markStaged(id: UUID, context: SystemCaptureContext) throws {
    try mutate(id, context: context) { item in
      guard item.phase != .receiving else { throw WatchCaptureError.damaged }
      if item.phase == .received { item.phase = .staged }
    }
  }
  func markSynced(id: UUID, context: SystemCaptureContext, version: Int) throws {
    guard version > 0 else { throw WatchCaptureError.damaged }
    try mutate(id, context: context) { item in
      guard item.phase == .staged || item.phase == .synced else { throw WatchCaptureError.damaged }
      item.phase = .synced; item.version = version
      if item.textPhase == .off {
        if try allowsText(for: item.capture, context: context) { item.textPhase = .queued; item.textRevision += 1 }
        else if item.capture.liveText, !item.capture.wasRecovered, item.textRevision == 0 {
          // Watch saved its initial queued intent at revision 0. The phone's
          // denied first-sync receipt must supersede it without queuing work.
          item.textRevision += 1
        }
      }
    }
  }
  func setText(id: UUID, context: SystemCaptureContext, phase: WatchTextPhase, text: String? = nil, version: Int? = nil) throws {
    guard (text?.utf8.count ?? 0) <= WatchWire.maximumTextBytes else { throw WatchCaptureError.tooLarge }
    try mutate(id, context: context) { item in
      guard item.capture.liveText, !item.capture.wasRecovered, item.phase == .synced,
        phase != .ready || (text != nil && (version ?? 0) > 0) else { throw WatchCaptureError.connect }
      if item.textPhase != phase || item.transcript != text || (version != nil && item.version != version) { item.textRevision += 1 }
      item.textPhase = phase; item.transcript = text
      if let version { item.version = version }
    }
  }
  func receipt(id: UUID, context: SystemCaptureContext) throws -> WatchReceipt {
    _ = try current(context); let item = try original(id)
    guard item.capture.binding.account == context.account, item.phase == .staged || item.phase == .synced else { throw WatchCaptureError.unavailable }
    var result = WatchReceipt(capture: item.capture, scope: item.phase == .synced ? .service : .phone)
    result.textPhase = item.textPhase; result.transcript = item.transcript; result.recordVersion = item.version
    result.textRevision = item.textRevision
    return result
  }
}
