import Foundation

@main struct AgentGlanceTests {
  static func main() throws {
    let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: root) }
    let journal = SystemCaptureJournal(root: root)
    let owner = try SystemCaptureAccount(origin: "https://example.org", userID: UUID())
    let context = try journal.activate(owner)
    let id = UUID().uuidString
    let plan = AgentDestination(.plan, generation: context.generation, id: id)
    let reply = AgentDestination(.reply, generation: context.generation, id: id)
    precondition(plan != reply && !plan.url.absoluteString.contains(id))
    precondition(AgentDestination(url: reply.url) == reply)
    for suffix in ["?text=test", "/other", "#fragment", "/"] {
      precondition(AgentDestination(url: URL(string: plan.url.absoluteString + suffix)!) == nil)
    }
    let now = Date(timeIntervalSince1970: 1800000000)
    let next = now.addingTimeInterval(301)
    func eligible(_ active: Bool = true, _ ended: Bool = false, _ review: Bool = false,
                  _ trigger: String? = nil, _ date: Date? = nil) -> Bool {
      AgentGlance.Plan.eligible(enabled: active, ended: ended, pendingReview: review, trigger: trigger, next: date ?? next, now: now)
    }
    precondition(eligible() && !eligible(false) && !eligible(true, true) && !eligible(true, false, true))
    precondition(!eligible(true, false, false, "note.created") && !eligible(true, false, false, nil, now))
    let first = AgentGlance.Plan(destination: plan, date: next, title: nil)
    let later = AgentGlance.Plan(destination: plan, date: next.addingTimeInterval(60), title: nil)
    var value = AgentGlance(generation: context.generation, plans: [later, first, first], latestReply: reply, unread: 1)
    precondition(value.notificationPlans(at: now, coveredByActivity: nil) == [first, later])
    precondition(value.notificationPlans(at: now, coveredByActivity: first.eventID) == [later])
    precondition(value.upcoming(at: next) == [later])
    value.plans = [later]
    precondition(value.notificationPlans(at: now, coveredByActivity: nil).allSatisfy { $0.eventID != first.eventID })
    try journal.writeGlance(value)
    precondition(journal.readGlance() == value)
    let bytes = String(decoding: try JSONEncoder().encode(value), as: UTF8.self)
    precondition(!bytes.contains(id) && !bytes.contains(owner.origin) && !bytes.contains(owner.userID.uuidString))
    try journal.deactivate()
    precondition(journal.readGlance() == nil)
    let nextContext = try journal.activate(owner)
    precondition(nextContext.generation != context.generation && journal.readGlance() == nil)
    do { try journal.writeGlance(value); fatalError("Stale widget write") } catch SystemCaptureError.signIn {}
    journal.clearGlance()
    print("Agent updates: private routes, next occurrence, deduplication, account revocation passed")
  }
}
