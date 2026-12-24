import Foundation

@main struct ChatTimelineTests {
  static func main() {
    var checks = 0
    func check(_ value: Bool, _ label: String) { checks += 1; if !value { print("FAIL \(label)"); exit(1) } }
    let decoder = JSONDecoder()
    decoder.keyDecodingStrategy = .convertFromSnakeCase
    let fixture = URL(fileURLWithPath: #filePath).deletingLastPathComponent().appendingPathComponent("../../../tests/fixtures/answer-view.json")
    let saved = try! decoder.decode(ServiceMessage.self, from: Data(contentsOf: fixture))
    if case .object(let view) = saved.answerView, case .object(let refs) = view["refs"],
       case .object(let spec) = view["spec"], case .object(let nodes) = spec["elements"],
       case .object(let filter) = nodes["filter"], case .object(let props) = filter["props"] {
      check(refs["s2"] == .string(saved.citationSources![1].citationKey), "The transcript keeps its exact version and layer")
      check(props["value"] == .object(["$bindState":.string("/topic")]), "The service decoder keeps control bindings")
    } else { check(false, "The interactive answer fixture must decode") }
    let repliesFixture = URL(fileURLWithPath: #filePath).deletingLastPathComponent().appendingPathComponent("../../../tests/fixtures/answer-view-replies.json")
    let replyMessage = try! decoder.decode(ServiceMessage.self, from: Data(contentsOf: repliesFixture))
    if case .object(let view) = replyMessage.answerView, case .object(let spec) = view["spec"],
       case .object(let nodes) = spec["elements"], case .object(let options) = nodes["options"],
       case .object(let props) = options["props"], case .array(let entries) = props["options"],
       case .object(let first) = entries.first, case .string(let text) = first["text"] {
      check(text == "Draft an opening from the three questions", "Replies keep the exact text to send")
    } else { check(false, "The bounded replies fixture must decode") }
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
    check(rows([second], pending: [queued], active: []).map(\.id) == [first.id, second.id],
      "a local failure stays before a later synced question")
    let between = QueuedMessage(text: "Synthetic offline", sources: [], requestAI: true, createdAt: "2026-11-04T01:00:00.500Z")
    let mixed = rows([first, second, answer], pending: [between], ids: [answer.id: "z"])
    check(mixed.map(\.id) == [first.id, "run:z", between.id.uuidString.lowercased(), second.id, "run:a"],
      "a delayed answer stays attached when a local message belongs between turns")
    var newer = second; newer.createdAt = "2026-11-04T01:00:03Z"
    let orphan = rows([answer, newer], active: [], ids: [answer.id: "z"])
    check(orphan.first?.message?.id == answer.id, "a reply with an unloaded trigger keeps its server position")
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
    let search = ChatToolRequest(id: "search", connectionID: "tormie_cards", service: "Tormie cards",
      tool: "tormie_notes_search", arguments: .null, status: "complete")
    var hiddenRead = search
    hiddenRead.id = "reference-day"
    hiddenRead.referenceDayRead = true
    let history = ServiceRun(id: "history", status: "complete", messageID: answer.id.uppercased(),
      toolRequests: [search, hiddenRead], triggerMessageID: first.id)
    var approval = search
    approval.id = "approval"
    approval.connectionID = "synthetic-connection"
    approval.status = "awaiting_approval"
    let awaiting = ServiceRun(id: "a", status: "awaiting_approval", toolRequests: [approval], triggerMessageID: second.id)
    let noParent = ServiceRun(id: "orphan", status: "awaiting_approval", toolRequests: [approval])
    let current = rows([first, second, answer], active: ["a"])
    let tools = ChatTimeline.toolActivity(rows: current, runs: ["history": history, "a": awaiting, "orphan": noParent])
    let cells = ChatListCell.cells(current, tools: tools)
    check(cells.map(\.id) == current.flatMap { row in
      tools.byRow[row.id] == nil ? [row.id] : [row.id, "tool-activity:" + row.id]
    }, "Each tool editor follows its message in a separately identified cell")
    check(ChatListCell.cells(waiting, tools: .init()).map(\.id) == ChatListCell.cells(finished, tools: .init()).map(\.id),
      "Typing, streaming, and completed messages keep the same list identity")
    check(tools.byRow[answer.id]?.first?.requests.map(\.id) == ["search"], "Historical searches belong to their exact assistant reply")
    check(tools.byRow["run:a"]?.first?.requests.first?.needsApproval == true, "An approval stays with the active Agent turn")
    check(tools.unplaced.map(\.id) == ["orphan"], "An unplaced approval remains reachable")
    check(search.noteReadingTitle == "Search notes" && approval.noteReadingTitle == nil, "Friendly titles are limited to first-party note reads")
    var sourcedReply = answer
    sourcedReply.sources = [SourceReference(recordID: UUID().uuidString, version: 1, quote: "HIDDEN ORIGINAL MUST NOT BE SHARED")]
    check(ChatMessageShare.text(sourcedReply) == answer.text, "Sharing a reply never silently exports hidden original source quotes")
    print("\(checks) chat timeline checks, 0 failures")
  }
}
