import Foundation
import CryptoKit

// Only a revocable, read-only destination crosses the lock screen. No prompts,
// record bodies, reply text, service identifiers or credentials in widget URLs.
struct AgentDestination: Codable, Equatable, Hashable, Sendable {
  enum Kind: String, Codable { case plan, reply }
  let kind: Kind
  let generation: UUID
  let token: String
  init(_ kind: Kind, generation: UUID, id: String) {
    self.kind = kind
    self.generation = generation
    token = SHA256.hash(data: Data("\(generation)/\(kind.rawValue)/\(id)".utf8))
      .map { String(format: "%02x", $0) }.joined()
  }
  var url: URL { URL(string: "tormie://updates/\(kind.rawValue)/\(generation)/\(token)")! }
  init?(url: URL) {
    let parts = url.pathComponents
    guard parts.count == 4, let kind = Kind(rawValue: parts[1]), let generation = UUID(uuidString: parts[2]),
      parts[3].count == 64, parts[3].allSatisfy({ $0.isASCII && $0.isHexDigit }) else { return nil }
    self.kind = kind
    self.generation = generation
    token = parts[3]
    guard self.url.absoluteString == url.absoluteString else { return nil }
  }
}

struct AgentGlance: Codable, Equatable, Sendable {
  static let widgetKind = "com.tormie.updates"
  struct Plan: Codable, Equatable, Sendable {
    let destination: AgentDestination
    let date: Date
    let title: String?
    var eventID: String { "plan." + destination.token + "." + String(Int(date.timeIntervalSince1970)) }
    static func eligible(enabled: Bool, ended: Bool?, pendingReview: Bool?, trigger: String?,
                         next: Date?, now: Date) -> Bool {
      enabled && ended != true && pendingReview != true && trigger != "note.created" && (next ?? .distantPast) > now
    }
  }
  let generation: UUID
  var plans: [Plan] = []
  var latestReply: AgentDestination?
  var unread = 0
  var replyDate: Date?

  // UNUserNotificationCenter also holds up to 50 explicit record reminders.
  func notificationPlans(at date: Date, coveredByActivity: String?) -> [Plan] {
    var seen = Set<String>()
    return upcoming(at: date).filter { $0.eventID != coveredByActivity && seen.insert($0.eventID).inserted }.prefix(12).map { $0 }
  }

  func upcoming(at date: Date) -> [Plan] {
    plans.filter { $0.date > date }.sorted { ($0.date, $0.eventID) < ($1.date, $1.eventID) }
  }
}

extension SystemCaptureJournal {
  private var glanceURL: URL { root.appendingPathComponent("updates.json") }
  func readGlance() -> AgentGlance? {
    guard let data = try? Data(contentsOf: glanceURL),
      let value = try? JSONDecoder().decode(AgentGlance.self, from: data),
      value.generation == (try? currentContext())?.generation else { return nil }
    return value
  }
  func writeGlance(_ value: AgentGlance) throws {
    guard try currentContext().generation == value.generation else { throw SystemCaptureError.signIn }
    let data = try JSONEncoder().encode(value)
    #if os(iOS)
    try data.write(to: glanceURL, options: [.atomic, .completeFileProtection])
    #else
    try data.write(to: glanceURL, options: .atomic)
    #endif
  }
  func clearGlance() { try? FileManager.default.removeItem(at: glanceURL) }
}
