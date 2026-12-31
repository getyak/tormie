import Foundation

@main struct RecordReminderTests {
  static func main() throws {
    let a = try SystemCaptureAccount(origin: "https://example.com", userID: UUID())
    let b = try SystemCaptureAccount(origin: "https://example.com", userID: UUID())
    let context = SystemCaptureContext(account: a, generation: UUID(), expiresAt: Date().addingTimeInterval(3600))
    let date = Date().addingTimeInterval(600), recordID = UUID().uuidString
    var reminder = try RecordReminder(context: context, recordID: recordID, version: 3, fireAt: date)
    precondition(reminder.recordID == recordID.lowercased() && reminder.version == 3)
    for phase in [RecordReminder.Phase.preparing, .paused, .completed] {
      reminder.phase = phase
      precondition(!reminder.isScheduled(for: reminder.id, account: a, recordID: recordID, version: 3))
    }
    reminder.phase = .scheduled
    precondition(reminder.isScheduled(for: reminder.id, account: a, recordID: recordID, version: 3))
    precondition(!reminder.isScheduled(for: reminder.id, account: b, recordID: recordID, version: 3))
    precondition(!reminder.isScheduled(for: reminder.id, account: a, recordID: recordID, version: 4))
    precondition(RecordReminderReconciliation.apply([reminder], knownIDs: [], snapshotRevision: 7, currentRevision: 8, installing: false) == nil)
    var preparing = reminder; preparing.phase = .preparing
    precondition(RecordReminderReconciliation.apply([preparing], knownIDs: [reminder.id], snapshotRevision: 7, currentRevision: 7, installing: true) == nil)
    precondition(RecordReminderReconciliation.apply([preparing], knownIDs: [reminder.id], snapshotRevision: 8, currentRevision: 8, installing: false)?.first?.phase == .scheduled)
    precondition(reminder.canAct(in: context))
    precondition(!reminder.canAct(in: SystemCaptureContext(account: b, generation: context.generation, expiresAt: context.expiresAt)))
    precondition(!reminder.canAct(in: SystemCaptureContext(account: a, generation: UUID(), expiresAt: context.expiresAt)))
    let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: root) }
    let store = RecordReminderStore(root: root)
    try store.save([reminder], account: a)
    let persisted = try store.load(account: a)
    precondition(persisted.count == 1 && persisted[0].fireAt == date)
    let other = try store.load(account: b)
    precondition(other.isEmpty)
    let bytes = try Data(contentsOf: root.appendingPathComponent(a.key + ".json"))
    let object = try JSONSerialization.jsonObject(with: bytes) as! [[String: Any]]
    precondition(object[0]["text"] == nil && object[0]["quote"] == nil)
    var completed = reminder; completed.phase = .completed
    precondition(!completed.canAct(in: context))
    do { _ = try RecordReminder(context: context, recordID: "../another-account", version: 1, fireAt: date); fatalError("Unsafe record path accepted") } catch RecordReminderError.invalidTarget {}
    do { _ = try RecordReminder(context: context, recordID: recordID, version: 0, fireAt: date); fatalError("Invalid version accepted") } catch RecordReminderError.invalidTarget {}
    do { _ = try RecordReminder(context: context, recordID: recordID, version: 1, fireAt: .distantPast); fatalError("Past reminder accepted") } catch RecordReminderError.invalidDate {}
    print("Reminder exact-version pointers, absolute time, private payload storage and owner/generation gates passed.")
  }
}
