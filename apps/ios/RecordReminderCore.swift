import Foundation

enum RecordReminderError: LocalizedError {
  case invalidTarget, invalidDate, denied, stale, limit
  var errorDescription: String? {
    switch self {
    case .invalidTarget: "This original version is unavailable for a reminder."
    case .invalidDate: "Choose a reminder time in the future."
    case .denied: "Notifications are off for Tormie. You can enable them in system Settings."
    case .stale: "This reminder is no longer active in your current account."
    case .limit: "You have 50 pending reminders. Complete or cancel one before adding another."
    }
  }
}
struct RecordReminder: Codable, Identifiable, Equatable, Sendable {
  enum Phase: String, Codable { case preparing, scheduled, paused, completed }
  var id: UUID
  let account: SystemCaptureAccount
  var generation: UUID
  let recordID: String
  let version: Int
  var fireAt: Date
  var phase: Phase
  var sound: Bool
  init(id: UUID = UUID(), context: SystemCaptureContext, recordID: String, version: Int, fireAt: Date, sound: Bool = false) throws {
    guard let record = UUID(uuidString: recordID), version > 0 else { throw RecordReminderError.invalidTarget }
    guard fireAt.timeIntervalSinceNow >= 5 else { throw RecordReminderError.invalidDate }
    self.id = id; account = context.account; generation = context.generation
    self.recordID = record.uuidString.lowercased(); self.version = version; self.fireAt = fireAt
    self.phase = .preparing; self.sound = sound
  }
  var notificationID: String { "tormie.reminder." + id.uuidString.lowercased() }
  func isScheduled(for cardID: UUID, account: SystemCaptureAccount, recordID: String, version: Int) -> Bool {
    phase == .scheduled && id == cardID && self.account == account
      && self.recordID == recordID.lowercased() && self.version == version
  }
  func canAct(in context: SystemCaptureContext) -> Bool {
    account == context.account && generation == context.generation && phase == .scheduled && context.expiresAt > Date()
  }
}
struct RecordReminderStore: Sendable {
  var root = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent("Tormie-Record-Reminders")
  func load(account: SystemCaptureAccount) throws -> [RecordReminder] {
    let url = root.appendingPathComponent(account.key + ".json")
    guard FileManager.default.fileExists(atPath: url.path) else { return [] }
    let size = try url.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? Int.max
    guard size < 1024 * 1024 else { throw SystemCaptureError.damaged }
    let reminders = try JSONDecoder().decode([RecordReminder].self, from: Data(contentsOf: url))
    guard reminders.allSatisfy({ $0.account == account && UUID(uuidString: $0.recordID) != nil && $0.version > 0 }),
      Set(reminders.map(\.id)).count == reminders.count else { throw SystemCaptureError.damaged }
    return reminders
  }
  func save(_ reminders: [RecordReminder], account: SystemCaptureAccount) throws {
    guard reminders.allSatisfy({ $0.account == account }), reminders.count <= 1000 else { throw SystemCaptureError.damaged }
    try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
    let data = try JSONEncoder().encode(reminders), url = root.appendingPathComponent(account.key + ".json")
    #if os(iOS)
    try data.write(to: url, options: [.atomic, .completeFileProtection])
    #else
    try data.write(to: url, options: .atomic)
    #endif
  }
}
enum RecordReminderReconciliation {
  static func apply(_ items: [RecordReminder], knownIDs: Set<UUID>, snapshotRevision: Int,
    currentRevision: Int, installing: Bool, at now: Date = Date()) -> [RecordReminder]? {
    guard snapshotRevision == currentRevision, !installing else { return nil }
    var next = items
    for index in next.indices {
      if next[index].phase == .preparing, knownIDs.contains(next[index].id) { next[index].phase = .scheduled }
      else if next[index].phase == .scheduled, next[index].fireAt > now, !knownIDs.contains(next[index].id) { next[index].phase = .paused }
    }
    return next
  }
}
