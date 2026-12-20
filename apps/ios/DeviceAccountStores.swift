import Foundation

/// Production stores outside the workspace snapshot. The test fixture injects
/// isolated directories but exercises the same account-scoped deletion code.
struct DeviceAccountStores: Sendable {
  var journal: @Sendable () throws -> SystemCaptureJournal = { try .live() }
  var recordings = SystemRecordingDraftStore()
  var reminders = RecordReminderStore()
  var spaces = AgentSpaceDisk.shared
  var watch = WatchPhoneStore()
  var temporary = FileManager.default.temporaryDirectory

  func erase(_ owner: WorkspaceIdentity) async throws {
    let account = try SystemCaptureAccount(origin: owner.origin, userID: owner.userID)
    guard account.key == owner.storageKey else { throw WorkspaceError.storage }
    var failed = false
    do { try journal().erase(account) } catch { failed = true }
    do { try watch.erase(account) } catch { failed = true }
    do { try await spaces.erase(owner: owner) } catch { failed = true }
    for url in [recordings.root.appendingPathComponent(account.key),
                reminders.root.appendingPathComponent(account.key + ".json"),
                temporary.appendingPathComponent("Tormie-Asset-Previews/" + account.key)] {
      do { try FileManager.default.removeItem(at: url) }
      catch CocoaError.fileNoSuchFile { }
      catch { failed = true }
    }
    if failed { throw WorkspaceError.storage }
  }
}
