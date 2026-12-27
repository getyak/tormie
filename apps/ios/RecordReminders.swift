import Foundation
import Observation
import UserNotifications

@MainActor @Observable final class RecordReminders: NSObject, UNUserNotificationCenterDelegate {
  static let shared = RecordReminders()
  static let category = "TORMIE_RECORD_REMINDER"
  private(set) var reminders: [RecordReminder] = []
  private(set) var authorization = "Not requested"
  var pendingOpen: RecordReminder?
  var foregroundReminder: RecordReminder?
  var error: String?
  var notice: String?
  @ObservationIgnored private var context: SystemCaptureContext?
  @ObservationIgnored private var openQueue: [RecordReminder] = []
  @ObservationIgnored private var installs: Set<UUID> = []
  @ObservationIgnored private var mutationRevision = 0
  @ObservationIgnored private let storage = RecordReminderStore()
  @ObservationIgnored private let center = UNUserNotificationCenter.current()
  func localizedAuthorization(language:InterfaceLanguage)->String {
    switch authorization {
    case "Allowed": language.text(.iosReminderAuthAllowed)
    case "Off in system Settings": language.text(.iosReminderAuthOff)
    case "Quiet delivery": language.text(.iosReminderAuthQuiet)
    default: language.text(.iosReminderAuthNotRequested)
    }
  }
  func register() {
    center.delegate = self
    center.setNotificationCategories([
      UNNotificationCategory(identifier: AgentUpdates.category, actions: [], intentIdentifiers: []),
      UNNotificationCategory(identifier: Self.category, actions: [
      UNNotificationAction(identifier: "SNOOZE", title: "Snooze 1 Hour", options: [.authenticationRequired]),
      UNNotificationAction(identifier: "REVIEWED", title: "Mark Reviewed", options: [.authenticationRequired]),
    ], intentIdentifiers: [], hiddenPreviewsBodyPlaceholder: "Record reminder", options: [])])
  }
  func bind(_ account: SystemCaptureAccount?) async {
    guard let account, let next = try? SystemCaptureJournal.live().currentContext(), account == next.account else { return }
    if let previous = context?.account, previous != next.account { reminders = []; pendingOpen = nil; openQueue = []; foregroundReminder = nil; error = nil; notice = nil }
    if pendingOpen?.canAct(in: next) != true { pendingOpen = nil }
    openQueue = openQueue.filter { $0.canAct(in: next) }
    context = next
    do { reminders = try storage.load(account: next.account) }
    catch { self.error = "Reminders could not be read. Original records are unchanged." }
    let snapshotRevision = mutationRevision
    let settings = await center.notificationSettings()
    guard context == next else { return }
    switch settings.authorizationStatus {
    case .authorized: authorization = "Allowed"
    case .denied: authorization = "Off in system Settings"
    case .provisional: authorization = "Quiet delivery"
    default: authorization = "Not requested"
    }
    let pending = await center.pendingNotificationRequests()
    let delivered = await center.deliveredNotifications()
    guard context == next, (try? current()) == next else { return }
    do {
      let all = try storage.load(account: next.account)
      let known = pending + delivered.map(\.request)
      let knownIDs = Set(known.compactMap { request -> UUID? in
        guard request.content.userInfo["account_key"] as? String == next.account.key,
          request.content.userInfo["generation"] as? String == next.generation.uuidString,
          let raw = request.content.userInfo["reminder_id"] as? String else { return nil }
        return UUID(uuidString: raw)
      })
      if let updated = RecordReminderReconciliation.apply(all, knownIDs: knownIDs, snapshotRevision: snapshotRevision,
        currentRevision: mutationRevision, installing: !installs.isEmpty) {
        mutationRevision &+= 1
        try storage.save(updated, account: next.account); reminders = updated
      }
    } catch { self.error = "Reminder status could not be refreshed. Original records are unchanged." }
  }
  private func current() throws -> SystemCaptureContext {
    let current = try SystemCaptureJournal.live().currentContext()
    if let context, context != current { throw RecordReminderError.stale }
    return current
  }
  func schedule(id: UUID, account: SystemCaptureAccount, recordID: String, version: Int, fireAt: Date, sound: Bool) async throws {
    let expected = try current()
    guard expected.account == account else { throw RecordReminderError.stale }
    let settings = await center.notificationSettings()
    if settings.authorizationStatus == .notDetermined {
      guard try await center.requestAuthorization(options: [.alert, .sound]) else { throw RecordReminderError.denied }
    } else if settings.authorizationStatus != .authorized && settings.authorizationStatus != .provisional { throw RecordReminderError.denied }
    guard try current() == expected else { throw RecordReminderError.stale }
    let reminder = try RecordReminder(id: id, context: expected, recordID: recordID, version: version, fireAt: fireAt, sound: sound)
    try await install(reminder, expected: expected)
    notice = "Reminder set. Its notification hides the original text."
  }
  private func install(_ reminder: RecordReminder, expected: SystemCaptureContext) async throws {
    guard installs.insert(reminder.id).inserted else { throw SystemCaptureError.busy }
    mutationRevision &+= 1
    defer { installs.remove(reminder.id); mutationRevision &+= 1 }
    var all = try storage.load(account: expected.account)
    guard all.filter({ ($0.phase == .scheduled || $0.phase == .preparing) && $0.id != reminder.id }).count < 50 else { throw RecordReminderError.limit }
    all.removeAll { $0.id == reminder.id }; all.append(reminder)
    try storage.save(all, account: expected.account)
    let content = UNMutableNotificationContent()
    content.title = "Reminder"; content.body = "A record you chose to revisit is ready."
    content.categoryIdentifier = Self.category; content.interruptionLevel = .active
    content.threadIdentifier = "tormie.reminders"
    content.userInfo = ["reminder_id": reminder.id.uuidString, "account_key": expected.account.key, "generation": expected.generation.uuidString]
    if reminder.sound { content.sound = .default }
    var calendar = Calendar(identifier: .gregorian); calendar.timeZone = TimeZone(secondsFromGMT: 0)!
    var components = calendar.dateComponents([.year, .month, .day, .hour, .minute, .second], from: reminder.fireAt)
    components.calendar = calendar; components.timeZone = calendar.timeZone
    do {
      try await center.add(UNNotificationRequest(identifier: reminder.notificationID, content: content,
        trigger: UNCalendarNotificationTrigger(dateMatching: components, repeats: false)))
      guard try current() == expected else { throw RecordReminderError.stale }
      // Reload after await: another reminder/action may have completed meanwhile.
      all = try storage.load(account: expected.account)
      guard let index = all.firstIndex(where: { $0.id == reminder.id && $0.phase == .preparing }) else { throw RecordReminderError.stale }
      all[index].phase = .scheduled
      try storage.save(all, account: expected.account); reminders = all; context = expected; error = nil
    } catch {
      center.removePendingNotificationRequests(withIdentifiers: [reminder.notificationID])
      throw error
    }
  }
  func complete(_ reminder: RecordReminder) throws {
    mutationRevision &+= 1
    let expected = try current()
    var all = try storage.load(account: expected.account)
    guard reminder.account == expected.account else { throw RecordReminderError.stale }
    guard let index = all.firstIndex(where: { $0.id == reminder.id }) else { return }
    all.remove(at: index)
    try storage.save(all, account: expected.account)
    center.removePendingNotificationRequests(withIdentifiers: [reminder.notificationID])
    center.removeDeliveredNotifications(withIdentifiers: [reminder.notificationID])
    reminders = all; foregroundReminder = nil; notice = "Reminder completed."
  }
  func cancelRecords(_ ids: Set<String>) {
    mutationRevision &+= 1
    guard let expected = context, let current = try? current(), current == expected else { return }
    do {
      var all = try storage.load(account: expected.account)
      let affected = all.filter { ids.contains($0.recordID) }
      all.removeAll { ids.contains($0.recordID) }
      try storage.save(all, account: expected.account)
      center.removePendingNotificationRequests(withIdentifiers: affected.map(\.notificationID))
      center.removeDeliveredNotifications(withIdentifiers: affected.map(\.notificationID))
      reminders = all
    } catch { self.error = "The record was removed, but reminder cleanup needs another try." }
  }
  func invalidate() {
    mutationRevision &+= 1
    // This center is scoped to Tormie. Clear even orphaned requests whose local
    // journal was interrupted or unreadable; no other app is affected.
    center.removeAllPendingNotificationRequests()
    center.removeAllDeliveredNotifications()
    if let old = context ?? (try? SystemCaptureJournal.live().currentContext()) {
      if var all = try? storage.load(account: old.account) {
        let identifiers = all.map(\.notificationID)
        center.removePendingNotificationRequests(withIdentifiers: identifiers)
        center.removeDeliveredNotifications(withIdentifiers: identifiers)
        for index in all.indices where all[index].phase != .completed { all[index].phase = .paused }
        try? storage.save(all, account: old.account)
      }
    }
    context = nil; reminders = []; pendingOpen = nil; openQueue = []; foregroundReminder = nil; error = nil; notice = nil
  }
  func finishOpen() { pendingOpen = openQueue.isEmpty ? nil : openQueue.removeFirst() }
  func watchTarget(_ pointer: WatchReminderPointer, context expected: SystemCaptureContext) throws -> RecordReminder? {
    guard try current() == expected, pointer.accountKey == expected.account.key,
      pointer.generation == expected.generation else { throw RecordReminderError.stale }
    guard let target = try storage.load(account: expected.account).first(where: { $0.id == pointer.id }) else { return nil }
    guard target.canAct(in: expected) else { throw RecordReminderError.stale }
    return target
  }
  func snooze(_ reminder: RecordReminder, until instant: Date) async throws {
    let expected = try current()
    guard reminder.canAct(in: expected) else { throw RecordReminderError.stale }
    let next = try RecordReminder(id: reminder.id, context: expected, recordID: reminder.recordID,
      version: reminder.version, fireAt: instant, sound: reminder.sound)
    try await install(next, expected: expected)
    center.removeDeliveredNotifications(withIdentifiers: [reminder.notificationID])
  }
  func canOpen(_ reminder: RecordReminder) -> Bool {
    guard let expected = try? current() else { return false }
    return reminder.canAct(in: expected)
  }
  func open(_ reminder: RecordReminder) {
    guard canOpen(reminder) else { error = RecordReminderError.stale.localizedDescription; return }
    if pendingOpen?.id == reminder.id || openQueue.contains(where: { $0.id == reminder.id }) { return }
    if pendingOpen == nil { pendingOpen = reminder } else if openQueue.count < 8 { openQueue.append(reminder) }
    foregroundReminder = nil
  }
  private func resolve(_ notification: UNNotification) throws -> RecordReminder? {
    guard notification.request.content.categoryIdentifier == Self.category else { throw RecordReminderError.stale }
    let data = notification.request.content.userInfo, expected = try current()
    guard let raw = data["reminder_id"] as? String, let id = UUID(uuidString: raw),
      data["account_key"] as? String == expected.account.key,
      data["generation"] as? String == expected.generation.uuidString else { throw RecordReminderError.stale }
    guard let reminder = try storage.load(account: expected.account).first(where: { $0.id == id }) else { return nil }
    guard reminder.canAct(in: expected) else { throw RecordReminderError.stale }
    return reminder
  }
  nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse) async {
    await handle(response)
  }
  private func handle(_ response: UNNotificationResponse) async {
    let content = response.notification.request.content
    if content.categoryIdentifier == AgentUpdates.category {
      if response.actionIdentifier == UNNotificationDefaultActionIdentifier,
        let raw = content.userInfo["destination"] as? String, let url = URL(string: raw) {
        AgentUpdates.shared.open(url)
      }
      return
    }
    do {
      guard let reminder = try resolve(response.notification) else { return }
      switch response.actionIdentifier {
      case "SNOOZE":
        let expected = try current()
        let next = try RecordReminder(id: reminder.id, context: expected, recordID: reminder.recordID, version: reminder.version,
          fireAt: Date().addingTimeInterval(3600), sound: reminder.sound)
        try await install(next, expected: expected)
        center.removeDeliveredNotifications(withIdentifiers: [reminder.notificationID])
      case "REVIEWED": try complete(reminder)
      case UNNotificationDefaultActionIdentifier: open(reminder)
      default: break
      }
    } catch { self.error = error.localizedDescription }
  }
  nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification) async -> UNNotificationPresentationOptions {
    if notification.request.content.categoryIdentifier == AgentUpdates.category {
      return notification.request.identifier.hasPrefix("plan.") ? [.banner] : []
    }
    await showForeground(notification)
    return []
  }
  private func showForeground(_ notification: UNNotification) { foregroundReminder = try? resolve(notification) }
}
