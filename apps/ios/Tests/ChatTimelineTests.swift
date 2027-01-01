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
    let readingFixture = URL(fileURLWithPath: #filePath).deletingLastPathComponent().appendingPathComponent("../../../tests/fixtures/answer-view-reading.json")
    let reading = try! decoder.decode(ServiceMessage.self, from: Data(contentsOf: readingFixture))
    if case .object(let view) = reading.answerView, case .object(let spec) = view["spec"],
       case .object(let nodes) = spec["elements"],
       case .object(let title) = nodes["title"], case .object(let titleProps) = title["props"],
       case .object(let left) = nodes["left"], case .object(let leftProps) = left["props"],
       case .object(let detail) = nodes["detail"], case .object(let detailProps) = detail["props"] {
      check(titleProps["level"] == .number(1), "Heading level survives service decoding")
      check(leftProps["label"] == .string("Draft"), "Passage source label survives service decoding")
      check(detailProps["open"] == .bool(true), "Disclosure open state survives service decoding")
    } else { check(false, "The reading page fixture must decode") }
    let checklistFixture = URL(fileURLWithPath: #filePath).deletingLastPathComponent().appendingPathComponent("../../../tests/fixtures/answer-view-checklist.json")
    let checklist = try! decoder.decode(ServiceMessage.self, from: Data(contentsOf: checklistFixture))
    if case .object(let view) = checklist.answerView, case .object(let spec) = view["spec"],
       case .object(let nodes) = spec["elements"], case .object(let steps) = nodes["steps"],
       case .object(let props) = steps["props"], case .array(let items) = props["items"],
       case .object(let firstItem) = items.first, case .object(let checked) = firstItem["checked"] {
      check(checked["$bindState"] == .string("/step1"), "Checklist keeps its boolean state binding")
    } else { check(false, "The checklist fixture must decode") }
    let tableFixture = URL(fileURLWithPath: #filePath).deletingLastPathComponent().appendingPathComponent("../../../tests/fixtures/answer-view-table.json")
    let tableMessage = try! decoder.decode(ServiceMessage.self, from: Data(contentsOf: tableFixture))
    if case .object(let view) = tableMessage.answerView, case .object(let spec) = view["spec"],
       case .object(let nodes) = spec["elements"], case .object(let books) = nodes["books"],
       case .object(let props) = books["props"], case .array(let columns) = props["columns"],
       case .array(let rows) = props["rows"], case .object(let metric) = nodes["mentioned"],
       case .object(let metricProps) = metric["props"] {
      check(columns.count == 3 && rows.count == 3, "Table fixture keeps its columns and rows")
      check(metricProps["value"] == .number(12), "Metric keeps its numeric value")
    } else { check(false, "The table fixture must decode") }
    let memoryFixture = URL(fileURLWithPath: #filePath).deletingLastPathComponent().appendingPathComponent("../../../tests/fixtures/chat-memory-cards.json")
    let memoryMessage = try! decoder.decode(ServiceMessage.self, from: Data(contentsOf: memoryFixture))
    if let cards = memoryMessage.memoryCards, cards.count == 3 {
      check(cards[0].state == "pending" && cards[0].profile?.section == "now" && cards[0].profile?.until == "2027-01-15T09:00:00.000Z", "Pending Memory card keeps its profile and end date")
      check(cards[1].previous?.value == "I prefer evening walks." && cards[1].target?.revision == 3, "Saved Memory card keeps its previous wording and target revision")
      check(cards[2].state == "dismissed" && cards[2].profile == nil, "Dismissed Memory card decodes without a profile")
    } else { check(false, "The Memory card fixture must decode") }
    let placeFixture = URL(fileURLWithPath: #filePath).deletingLastPathComponent().appendingPathComponent("../../../tests/fixtures/chat-place-cards.json")
    let placeMessage = try! decoder.decode(ServiceMessage.self, from: Data(contentsOf: placeFixture))
    if let cards = placeMessage.placeCards, let place = cards.first?.places?.first, let notes = place.notes, notes.count == 2 {
      check(place.label == "Kyoto" && place.category == "City" && place.detail == "Kyoto Prefecture, Japan", "Place card keeps its saved place")
      check(cards.first?.query == "Kyoto" && notes.last?.title == "Tea by the river.", "Place card keeps its query and note references")
      check(notes.first?.version == 2 && notes.first?.quote == "A quiet morning in Kyoto.", "Place card note keeps the exact version to open")
    } else { check(false, "The Place card fixture must decode") }
    let collectionFixture = URL(fileURLWithPath: #filePath).deletingLastPathComponent().appendingPathComponent("../../../tests/fixtures/chat-collection-cards.json")
    let collectionMessage = try! decoder.decode(ServiceMessage.self, from: Data(contentsOf: collectionFixture))
    if let cards = collectionMessage.collectionCards, let film = cards.first, let schema = film.schema, let profile = film.profile {
      var stars = 0
      if let value = profile.fields["stars"], case .number(let number) = value { stars = Int(number) }
      check(cards.count == 2 && film.state == "saved" && profile.title == "Spirited Away" && stars == 4, "Saved collection card keeps its profile and typed fields")
      check(schema.count == 4 && schema.first?.key == "status" && film.target?.revision == 4 && film.source?.recordId.isEmpty == false, "Collection card keeps its schema, target revision and source")
      check(cards.last?.state == "dismissed" && cards.last?.profile == nil && cards.last?.title == "Piranesi", "Dismissed collection card decodes as a minimal receipt")
    } else { check(false, "The collection card fixture must decode") }
    let profileJSON = try! JSONEncoder().encode(CollectionCardProfile(title: "Spirited Away", summary: "A train across the water.",
      fields: ["status": .string("Watched"), "stars": .number(4)]))
    if let object = try? JSONSerialization.jsonObject(with: profileJSON) as? [String: Any],
       let fields = object["fields"] as? [String: Any] {
      check(object["title"] as? String == "Spirited Away" && object["summary"] as? String == "A train across the water."
        && fields["status"] as? String == "Watched" && (fields["stars"] as? NSNumber)?.doubleValue == 4,
        "Collection profile encodes typed schema fields for saving")
    } else { check(false, "The collection profile must encode") }
    let reminderFixture = URL(fileURLWithPath: #filePath).deletingLastPathComponent().appendingPathComponent("../../../tests/fixtures/chat-reminder-cards.json")
    let reminderMessage = try! decoder.decode(ServiceMessage.self, from: Data(contentsOf: reminderFixture))
    if let cards = reminderMessage.reminderCards, let reminder = cards.first {
      check(cards.count == 1 && reminder.state == "proposed" && reminder.source.recordId == "12121212-1111-4111-8111-111111111111" && reminder.source.version == 1, "Reminder card keeps its exact source version")
      check(reminder.preview == "Book the Kyoto tea house before the trip." && reminder.at == "2027-01-01T09:00:00.000Z", "Reminder card keeps its preview and suggested time")
    } else { check(false, "The Reminder card fixture must decode") }
    let contactFixture = URL(fileURLWithPath: #filePath).deletingLastPathComponent().appendingPathComponent("../../../tests/fixtures/chat-contact-cards.json")
    let contactMessage = try! decoder.decode(ServiceMessage.self, from: Data(contentsOf: contactFixture))
    if let cards = contactMessage.contactCards, let saved = cards.first {
      check(saved.state == "saved" && saved.target?.revision == 5, "Saved contact card keeps its target revision")
      check(saved.previous?.notes.contains("Fridays") == true && saved.profile?.notes == "We run together on Fridays.", "Saved contact card keeps previous wording for Undo")
    } else { check(false, "The contact card fixture must decode") }
    let wireClient = try! ServiceClient(baseURL: URL(string: "https://example.invalid")!)
    let reminderStates: [[String: Any]] = [["card_id": "88888888-1111-4111-8111-111111111111", "state": "saved", "at": "2027-01-01T09:00:00.000Z"]]
    let reminderBody = try! wireClient.messageBody(text: "Remind me", sources: [], requestAI: true, id: UUID(), reminderCardStates: reminderStates)
    if let object = try? JSONSerialization.jsonObject(with: reminderBody) as? [String: Any],
       let list = object["reminder_card_states"] as? [[String: Any]] {
      check(list.count == 1 && list.first?["state"] as? String == "saved" && list.first?["card_id"] as? String == "88888888-1111-4111-8111-111111111111", "Reminder card states serialize for AI requests")
    } else { check(false, "Reminder card states must serialize into the message body") }
    let quietBody = try! wireClient.messageBody(text: "Plain", sources: [], requestAI: false, id: UUID(), reminderCardStates: reminderStates)
    let quietObject = try? JSONSerialization.jsonObject(with: quietBody) as? [String: Any]
    check(quietObject?["reminder_card_states"] == nil, "Non-AI messages do not send reminder card states")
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
