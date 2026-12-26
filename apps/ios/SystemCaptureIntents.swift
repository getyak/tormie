import AppIntents
import Foundation

extension SystemCaptureMode: AppEnum {
  static let typeDisplayRepresentation = TypeDisplayRepresentation(name: "Capture mode")
  static let caseDisplayRepresentations: [Self: DisplayRepresentation] = [
    .write: "Write a Record", .voice: "Record Voice", .attachment: "Add Attachment", .search: "Search Records",
  ]
}

struct OpenCaptureIntent: OpenIntent {
  static let title: LocalizedStringResource = "Open Capture"
  static let description = IntentDescription("Open Tormie for a new original or a deliberate search.")
  static var authenticationPolicy: IntentAuthenticationPolicy { .requiresLocalDeviceAuthentication }
  @Parameter(title: "Capture mode") var target: SystemCaptureMode
  init() { target = .write }
  init(mode: SystemCaptureMode) { target = mode }
  func perform() async throws -> some IntentResult {
    try SystemCaptureJournal.live().enqueueRoute(target)
    NotificationCenter.default.post(name: .tormieSystemCapture, object: nil)
    return .result()
  }
}

struct CaptureTextIntent: AppIntent {
  static let title: LocalizedStringResource = "Capture Text"
  static let description = IntentDescription("Save an original record on this device. Open Tormie to sync. No AI request.")
  static var supportedModes: IntentModes { .background }
  static var authenticationPolicy: IntentAuthenticationPolicy { .requiresLocalDeviceAuthentication }
  @Parameter(title: "Text", requestValueDialog: "What would you like to keep?") var text: String
  func perform() async throws -> some IntentResult & ReturnsValue<String> & ProvidesDialog {
    let journal = try SystemCaptureJournal.live(), context = try journal.currentContext()
    let value = text
    let saved = try await Task.detached {
      try journal.stage(context: context, text: value)
    }.value
    NotificationCenter.default.post(name: .tormieSystemCapture, object: nil)
    return .result(value: saved.id.uuidString, dialog: "Saved on this device. Open Tormie to sync.")
  }
}

#if !TORMIE_WIDGET_EXTENSION
struct SearchRecordsIntent: AppIntent {
  static let title: LocalizedStringResource = "Search Records"
  static var supportedModes: IntentModes { .foreground }
  static var authenticationPolicy: IntentAuthenticationPolicy { .requiresLocalDeviceAuthentication }
  func perform() async throws -> some IntentResult {
    try await OpenCaptureIntent(mode: .search).perform()
  }
}

struct TormieAppShortcuts: AppShortcutsProvider {
  static var appShortcuts: [AppShortcut] {
    AppShortcut(intent: CaptureTextIntent(), phrases: ["Capture text in \(.applicationName)", "Save a thought in \(.applicationName)"], shortTitle: "Capture Text", systemImageName: "square.and.pencil")
    AppShortcut(intent: OpenCaptureIntent(mode: .write), phrases: ["Write a record in \(.applicationName)"], shortTitle: "Write a Record", systemImageName: "keyboard")
    AppShortcut(intent: SearchRecordsIntent(), phrases: ["Search records in \(.applicationName)"], shortTitle: "Search Records", systemImageName: "magnifyingglass")
    AppShortcut(intent: StartSystemRecordingIntent(), phrases: ["Record voice in \(.applicationName)"], shortTitle: "Record Voice", systemImageName: "mic")
  }
}
#endif
