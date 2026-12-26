import AppIntents
import Foundation

struct StartSystemRecordingIntent: AudioRecordingIntent, LiveActivityIntent {
  static let title: LocalizedStringResource = "Start Voice Recording"
  static let description = IntentDescription("Record original audio with a visible Live Activity. New recordings follow your transcription settings.")
  static var supportedModes: IntentModes { .background }
  static var authenticationPolicy: IntentAuthenticationPolicy { .requiresLocalDeviceAuthentication }
  func perform() async throws -> some IntentResult {
    #if TORMIE_WIDGET_EXTENSION
    throw SystemCaptureError.unavailable
    #else
    try await SystemRecordingCoordinator.shared.start()
    #endif
    return .result()
  }
}
struct FinishSystemRecordingIntent: AudioRecordingIntent, LiveActivityIntent {
  static let title: LocalizedStringResource = "Finish & Save Recording"
  static let isDiscoverable = false
  static var supportedModes: IntentModes { .background }
  static var authenticationPolicy: IntentAuthenticationPolicy { .requiresLocalDeviceAuthentication }
  @Parameter(title: "Recording") var sessionID: String
  init() {}
  init(sessionID: String) { self.sessionID = sessionID }
  func perform() async throws -> some IntentResult {
    #if TORMIE_WIDGET_EXTENSION
    throw SystemCaptureError.unavailable
    #else
    guard let id = UUID(uuidString: sessionID) else { throw SystemRecordingError.inactive }
    try await SystemRecordingCoordinator.shared.finish(id: id)
    #endif
    return .result()
  }
}
