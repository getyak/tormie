import Foundation

@main struct ChatTimelineTests {
  static func main() {
    var checks = 0
    func check(_ value: Bool, _ label: String) { checks += 1; if !value { print("FAIL \(label)"); exit(1) } }
    let firstID = UUID(), secondID = UUID(), answerID = UUID()
    let first = ServiceMessage(id: firstID.uuidString.lowercased(), role: "user", text: "Synthetic first",
      createdAt: "2026-11-04T01:00:00Z")
    let second = ServiceMessage(id: secondID.uuidString.lowercased(), role: "user", text: "Synthetic second",
      createdAt: "2026-11-04T01:00:01Z")
    let answer = ServiceMessage(id: answerID.uuidString.lowercased(), role: "assistant", text: "Synthetic reply",
      createdAt: "2026-11-04T01:00:02Z")
    let queued = QueuedMessage(id: firstID, text: first.text, sources: [], requestAI: true, createdAt: first.createdAt)
    func rows(_ messages: [ServiceMessage], pending: [QueuedMessage] = [], active: Set<String> = ["z", "a"],
      drafts: [String: String] = [:], ids: [String: String] = [:]) -> [ChatTimelineRow] {
      ChatTimeline.rows(messages: messages, pending: pending, active: active, drafts: drafts, replyIDs: ids,
        order: ["z", "a"], anchors: ["z": first.id, "a": second.id])
    }
    let waiting = rows([first, second])
    check(waiting.map(\.id) == [first.id, "run:z", second.id, "run:a"], "concurrent replies stay beside their triggering message in send order")
    let finished = rows([first, second, answer], ids: [answer.id: "z"])
    check(finished.map(\.id) == waiting.map(\.id), "partial and completed replies retain both identity and position")
    check(finished.count == 4 && finished[1].message?.id == answer.id, "terminal event cannot leave a second responding row")
    let pending = rows([], pending: [queued], active: [])
    let acknowledged = rows([first], pending: [queued], active: [])
    check(pending.map(\.id) == acknowledged.map(\.id), "acknowledgment normalizes UUID case and deduplicates the local pending copy")
    let interrupted = rows([first], active: [], drafts: ["z": "A retained partial"])
    check(interrupted.map(\.id) == [first.id, "run:z"], "a failed final fetch keeps the readable partial in its original slot")
    let sameAnchor = ChatTimeline.rows(messages: [first], pending: [], active: ["z", "a"], drafts: [:],
      replyIDs: [:], order: ["z", "a"], anchors: ["z": first.id, "a": first.id])
    check(sameAnchor.map(\.id) == [first.id, "run:z", "run:a"], "multiple responses to the same anchor retain insertion order")
    var calendar = Calendar(identifier: .gregorian); calendar.timeZone = TimeZone(secondsFromGMT: 0)!
    var later = second; later.id = UUID().uuidString; later.createdAt = "2026-11-04T01:05:01Z"
    var tomorrow = answer; tomorrow.createdAt = "2026-11-05T00:00:00Z"
    let grouped = ChatTimeline.rows(messages: [first, second, later, tomorrow], pending: [], active: [], drafts: [:], replyIDs: [:], order: [], anchors: [:])
    let groups = ChatTimeline.timeGroups(grouped, calendar: calendar)
    check(groups[first.id] != nil && groups[tomorrow.id] != nil, "first message and day changes receive quiet centered times")
    check(groups.count == 3, "five-minute gap starts a group without repeating times for every bubble")
    let pendingGroups = ChatTimeline.timeGroups(pending, calendar: calendar)
    let acknowledgedGroups = ChatTimeline.timeGroups(acknowledged, calendar: calendar)
    check(pendingGroups == acknowledgedGroups, "acknowledging a pending message keeps its time group")
    var sourcedReply = answer
    sourcedReply.sources = [SourceReference(recordID: UUID().uuidString, version: 1, quote: "HIDDEN ORIGINAL MUST NOT BE SHARED")]
    check(ChatMessageShare.text(sourcedReply) == answer.text, "Sharing a reply never silently exports hidden original source quotes")
    print("\(checks) chat timeline checks, 0 failures")
  }
}
