import ActivityKit
import Foundation

struct RecordingActivityAttributes: ActivityAttributes {
  struct ContentState: Codable, Hashable {
    var phase: String
    var startedAt: Date
    var endedAt: Date?
  }
  let sessionID: String
}
