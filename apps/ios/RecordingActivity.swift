import ActivityKit
import Foundation

struct RecordingActivityAttributes: ActivityAttributes {
  struct ContentState: Codable, Hashable {
    var phase: String
    var startedAt: Date
    var endedAt: Date?
    var elapsed: TimeInterval?
    var destination: SystemRecordingDestination?
  }
  let sessionID: String
}

struct AgentActivityAttributes: ActivityAttributes {
  enum Phase: String, Codable { case scheduled, working, ready }
  struct ContentState: Codable, Hashable {
    let phase: Phase
    let date: Date
  }
  let destination: AgentDestination
  let eventID: String
}
