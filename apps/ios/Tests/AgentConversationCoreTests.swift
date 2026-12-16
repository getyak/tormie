import Foundation

// Synthetic loopback HTTP. Echoing bytes catches retry re-encoding at the
// actual transport boundary; no account, provider, or external server is used.
private final class AgentConversationFixture {
  let process = Process(), output = Pipe()
  let baseURL: URL
  init() throws {
    process.executableURL = URL(fileURLWithPath: "/usr/bin/env")
    process.arguments = ["python3", "-u", "-c", #"""
import http.server,json,urllib.parse
directory_mode='legacy';legacy_reads=0
edit_message='77777777-7777-4777-8777-777777777777'
edit_record='88888888-8888-4888-8888-888888888888'
edit_conversation='22222222-2222-4222-8222-222222222222'
class Handler(http.server.BaseHTTPRequestHandler):
 def log_message(self,*args): pass
 def reply(self,value):
  data=json.dumps(value).encode();self.send_response(200);self.send_header('Content-Type','application/json');self.send_header('Content-Length',str(len(data)));self.end_headers();self.wfile.write(data)
 def do_GET(self):
  global directory_mode,legacy_reads
  path=urllib.parse.urlsplit(self.path);q=urllib.parse.parse_qs(path.query)
  if path.path=='/api/v1/qa/directory':directory_mode=q.get('mode',['legacy'])[0];self.reply({'ok':True})
  elif path.path=='/api/v1/qa/legacy-reads':self.reply({'count':legacy_reads})
  elif path.path=='/api/v1/conversation-agents':
   if directory_mode=='legacy':self.send_error(404)
   elif directory_mode=='denied':self.send_error(403)
   elif directory_mode=='failed':self.send_error(503)
   else:self.reply({'agents':[{'id':'tormie','name':'Tormie'},{'id':'11111111-1111-4111-8111-111111111111','name':'Synthetic Mac','location':'mac','host_name':'Synthetic Host','status':'online','last_seen_at':'2026-11-12T00:00:00Z'}]})
  elif path.path=='/api/v1/agents':
   legacy_reads+=1;self.reply({'agents':[{'id':'tormie','name':'Tormie'},{'id':'11111111-1111-4111-8111-111111111111','name':'Synthetic Agent'}]})
  elif path.path=='/api/v1/agents/11111111-1111-4111-8111-111111111111/conversation': self.reply({'conversation':{'id':'22222222-2222-4222-8222-222222222222','title':'With Synthetic Agent'}})
  elif path.path==f'/api/v1/messages/{edit_message}/note-edit':
   self.reply({'proposal':{'record_id':edit_record,'base_version':2,'current_version':2,'current_text':'Original wording','text':'Cafe\u0301\n'}})
  elif path.path=='/api/v1/messages':
   cid=q.get('conversation_id',['primary'])[0];self.reply({'messages':[{'id':'33333333-3333-4333-8333-333333333333','conversation_id':cid,'role':'user','text':q.get('cursor',[''])[0],'created_at':'2026-11-11T00:00:00Z'}],'conversation_id':cid,'next_cursor':None})
  else: self.send_error(404)
 def do_POST(self):
  if self.path==f'/api/v1/records/{edit_record}/note-edit':
   body=json.loads(self.rfile.read(int(self.headers.get('Content-Length','0'))))
   if body!={'message_id':edit_message,'expected_version':2} or self.headers.get('Idempotency-Key')!=f'note-edit:{edit_message}':
    self.send_error(400);return
   self.reply({'record':{'id':edit_record,'version':3,'kind':'text','captured_at':'2026-11-11T00:00:00Z','text':'Cafe\u0301\n','meta':{'note_edit':{'message_id':edit_message,'conversation_id':edit_conversation,'from_version':2,'to_version':3}}}})
   return
  if self.path!='/api/v1/messages': self.send_error(404);return
  body=self.rfile.read(int(self.headers.get('Content-Length','0')))
  self.reply({'message':{'id':self.headers.get('Idempotency-Key'),'role':'user','text':body.decode(),'created_at':'2026-11-11T00:00:00Z'},'run':{'status':'not_requested'}})
server=http.server.ThreadingHTTPServer(('127.0.0.1',0),Handler)
print(server.server_port,flush=True);server.serve_forever()
"""#]
    process.standardOutput = output
    try process.run()
    var bytes = Data()
    while true {
      let byte = output.fileHandleForReading.readData(ofLength: 1)
      guard !byte.isEmpty else { throw WorkspaceError.invalidResponse }
      if byte == Data([10]) { break }; bytes.append(byte)
    }
    guard let port = String(data: bytes, encoding: .utf8), let url = URL(string: "http://127.0.0.1:" + port) else { throw WorkspaceError.invalidResponse }
    baseURL = url
  }
  func stop() { if process.isRunning { process.terminate(); process.waitUntilExit() } }
  deinit { stop() }
}

@main struct AgentConversationCoreTests {
  static func main() async throws {
    let decoder = JSONDecoder()
    decoder.keyDecodingStrategy = .convertFromSnakeCase
    let usage = try decoder.decode(ServiceRun.self, from: Data(#"{"status":"complete","metrics":{"last_input_tokens":250,"context_input_limit":1000,"prompt_tokens":3200,"context_reductions":1}}"#.utf8))
    precondition(usage.metrics?.label(status: usage.status) == "Last input 25% · History condensed")
    let compacting = ChatContextMetrics(contextCompacting: true)
    precondition(compacting.label(status: "running") == "Condensing history…")
    precondition(compacting.label(status: "failed") == nil)
    precondition(ChatContextMetrics(contextInputLimit: 1000, lastInputTokens: 915).label(status: "complete") == "Last input 92% · Near input limit")
    precondition(ChatContextMetrics(contextRecoveryFailed: true).label(status: "failed") == "History compression interrupted")
    var checks = 0
    let fixture = try AgentConversationFixture()
    defer { fixture.stop() }
    func check(_ value: Bool, _ label: String) { checks += 1; if !value { print("FAIL \(label)"); fixture.stop(); exit(1) } }
    let client = try ServiceClient(baseURL: fixture.baseURL)
    let agentID = "11111111-1111-4111-8111-111111111111", conversationID = "22222222-2222-4222-8222-222222222222"
    let agents = try await client.agentsForConversation()
    check(agents.map(\.id) == ["tormie", agentID], "Shared directory compiles without AgentSpaceCore")
    check(agents[1].location == nil && !agents[1].isMac, "Legacy cloud identities decode without presence fields")
    let _: EmptyResponse = try await client.request("qa/directory", query: [.init(name: "mode", value: "combined")])
    let combined = try await client.agentsForConversation()
    check(combined[1].isMac && combined[1].hostName == "Synthetic Host" && combined[1].lastSeenAt != nil,
      "Conversation directory reads optional Mac identity and presence")
    struct Counter: Decodable { var count: Int }
    check(try await (client.request("qa/legacy-reads") as Counter).count == 1, "Supported directory never reads the legacy cloud list")
    for mode in ["denied", "failed"] {
      let _: EmptyResponse = try await client.request("qa/directory", query: [.init(name: "mode", value: mode)])
      do { _ = try await client.agentsForConversation(); check(false, "Directory errors cannot fall back") }
      catch let error as ServiceRequestError { check(error.status == (mode == "denied" ? 403 : 503), "Directory \(mode) propagates without fallback") }
    }
    check(try await (client.request("qa/legacy-reads") as Counter).count == 1, "Only HTTP 404 permits the legacy directory")
    let now = ISO8601DateFormatter().date(from: "2026-11-12T00:00:00Z")!
    let mac = combined[1]
    check(mac.availability(at: now, directoryRefreshedAt: now, directoryFailed: false) == .online, "Fresh online Mac can accept text")
    check(mac.availability(at: now.addingTimeInterval(45), directoryRefreshedAt: now, directoryFailed: false) == .offline, "Mac presence expires at 45 seconds without a network response")
    check(mac.availability(at: now, directoryRefreshedAt: nil, directoryFailed: false) == .offline, "A cached identity cannot claim a fresh lease")
    check(mac.availability(at: now, directoryRefreshedAt: now, directoryFailed: true) == .offline, "Network failure immediately invalidates online presence")
    for status in ["busy", "paused", "unavailable", "offline"] {
      var value = mac; value.status = status
      check(!value.availability(at: now, directoryRefreshedAt: now, directoryFailed: false).canSend, "\(status) Mac remains readable without send authority")
    }
    var missing = mac; missing.lastSeenAt = nil
    check(missing.availability(at: now, directoryRefreshedAt: now, directoryFailed: false) == .offline, "Unknown heartbeat is never treated as online")
    let swipeIDs = ["tormie", agentID, "second-synthetic-mac"]
    var swipe = ConversationAgentSwipeSelection()
    check(swipe.finish(visibleID: agentID, selectedID: "tormie", presentationKey: "one", orderedIDs: swipeIDs, canSwitch: true) == nil,
      "Programmatic scrolling never acquires swipe selection authority")
    swipe.begin(selectedID: "tormie", presentationKey: "one")
    check(swipe.finish(visibleID: swipeIDs.last, selectedID: "tormie", presentationKey: "one", orderedIDs: swipeIDs, canSwitch: true) == agentID,
      "One strip swipe moves only to the adjacent Agent even across a fast drag")
    swipe.begin(selectedID: agentID, presentationKey: "one")
    check(swipe.finish(visibleID: "tormie", selectedID: agentID, presentationKey: "one", orderedIDs: swipeIDs, canSwitch: true) == "tormie",
      "Reverse strip swipe selects the preceding Agent")
    swipe.begin(selectedID: "tormie", presentationKey: "one")
    check(swipe.finish(visibleID: "tormie", selectedID: "tormie", presentationKey: "one", orderedIDs: swipeIDs, canSwitch: true) == nil,
      "Boundary or retreated drag preserves the current Agent")
    swipe.begin(selectedID: "tormie", presentationKey: "one")
    check(swipe.finish(visibleID: agentID, selectedID: "tormie", presentationKey: "one", orderedIDs: swipeIDs, canSwitch: false) == nil,
      "Recording or draft commit blocks swipe selection")
    swipe.begin(selectedID: "tormie", presentationKey: "one")
    check(swipe.finish(visibleID: swipeIDs.last, selectedID: agentID, presentationKey: "one", orderedIDs: swipeIDs, canSwitch: true) == nil,
      "A drag cannot redirect a newer tap selection")
    swipe.begin(selectedID: "tormie", presentationKey: "one")
    check(swipe.finish(visibleID: agentID, selectedID: "tormie", presentationKey: "new-owner", orderedIDs: swipeIDs, canSwitch: true) == nil,
      "An old account or composer drag cannot select in a new presentation")
    func completedPan(_ x: Double, _ y: Double = 0, selected: String = agentID, completed: Bool = true,
      rightToLeft: Bool = false, canSwitch: Bool = true) -> String? {
      var gesture = ConversationAgentSwipeSelection()
      gesture.begin(selectedID: selected, presentationKey: "native-pan")
      return gesture.finish(horizontalTranslation: x, verticalTranslation: y, completed: completed,
        rightToLeft: rightToLeft, selectedID: selected, presentationKey: "native-pan", orderedIDs: swipeIDs, canSwitch: canSwitch)
    }
    check(completedPan(250) == "tormie", "A fast rightward native pan selects the preceding Agent without waiting for a scroll-position update")
    check(completedPan(-250) == swipeIDs.last, "A leftward native pan selects the next Agent")
    check(completedPan(60) == "tormie", "The 60-point native pan boundary accepts a deliberate horizontal swipe")
    check(completedPan(59.9) == nil, "A short native pan cannot switch Agents")
    check(completedPan(70, 100) == nil, "Vertical reading motion cannot select another Agent")
    check(completedPan(250, completed: false) == nil, "A cancelled native pan cannot switch Agents")
    check(completedPan(250, selected: "tormie") == nil, "A rightward pan at the first Agent retains its identity")
    check(completedPan(-250, selected: swipeIDs.last!) == nil, "A leftward pan at the last Agent retains its identity")
    check(completedPan(250, rightToLeft: true) == swipeIDs.last, "Native pan direction follows right-to-left layout")
    check(completedPan(250, canSwitch: false) == nil, "Native pan respects recording and commit exclusion")
    check(completedPan(.infinity) == nil, "Invalid native translation cannot gain selection authority")
    swipe.begin(selectedID: agentID, presentationKey: "old-native-pan")
    check(swipe.finish(horizontalTranslation: 250, verticalTranslation: 0, completed: true,
      selectedID: agentID, presentationKey: "new-native-pan", orderedIDs: swipeIDs, canSwitch: true) == nil,
      "Native pan completion cannot cross an account or composer presentation change")
    do {
      _ = try await client.agentConversation(agentID: "../other/conversation")
      check(false, "Malformed Agent route is rejected")
    } catch WorkspaceError.invalidResponse { check(true, "Malformed Agent route is rejected before transport") }
    let target = try await client.agentConversation(agentID: agentID)
    check(target.id == conversationID, "Owned Agent route resolves its own conversation")
    let cursor = "opaque +/中文?&"
    let page = try await client.messages(cursor: cursor, conversationID: target.id)
    check(page.conversationID == conversationID && page.messages.first?.conversationID == conversationID && page.messages.first?.text == cursor, "Selected conversation and opaque cursor survive transport")
    check(try await client.messages().conversationID == "primary", "Default read remains primary")
    let messageID = UUID()
    let body = try client.messageBody(text: "  Synthetic original\n", sources: [], requestAI: false, id: messageID, agentID: agentID, conversationID: conversationID)
    let wire = try JSONSerialization.jsonObject(with: body) as! [String: Any]
    check(wire["agent_id"] as? String == agentID && wire["conversation_id"] as? String == conversationID, "Admission freezes both route identities")
    let quotedID = UUID().uuidString.lowercased()
    let transcript = SourceReference(recordID: UUID().uuidString, version: 2, quote: "Synthetic transcript",
      coordinate: "derived_transcript", sourceHash: "synthetic-immutable-hash")
    let typedBody = try client.messageBody(text: "", sources: [transcript], requestAI: true, id: messageID,
      agentID: agentID, conversationID: conversationID, replyTo: quotedID)
    let typedWire = try JSONSerialization.jsonObject(with: typedBody) as! [String: Any]
    let typedSource = (typedWire["sources"] as? [[String: Any]])?.first
    check(typedWire["reply_to_message_id"] as? String == quotedID && typedWire["text"] as? String == ""
      && typedWire["request_ai"] as? Bool == true && typedSource?["version"] as? Int == 2
      && typedSource?["coordinate"] as? String == "derived_transcript"
      && typedSource?["source_hash"] as? String == transcript.sourceHash, "Explicit feedback and transcript reuse freezes the quote and exact layer")
    check(typedWire["reference_day"] == nil, "A plain reference does not include any day context")
    let utcEvening = ISO8601DateFormatter().date(from: "2026-11-28T17:00:00Z")!
    let localDay = ChatReferenceDay(at: utcEvening, timeZone: TimeZone(identifier: "Asia/Shanghai")!)
    let dayBody = try client.messageBody(text: "Compare this with today's notes.", sources: [transcript], requestAI: true,
      id: messageID, referenceDay: localDay)
    let dayWire = try JSONSerialization.jsonObject(with: dayBody) as! [String: Any]
    check(dayWire["reference_day"] as? [String: String] == ["date": "2026-11-29", "timezone": "Asia/Shanghai"],
      "Reference Send carries the local day across the UTC midnight boundary")
    let searchBody = try client.messageBody(text: "What did I write about travel?", sources: [],
      requestAI: true, id: messageID, agentID: "tormie", conversationID: conversationID, noteResearch: true)
    let searchWire = try JSONSerialization.jsonObject(with: searchBody) as! [String: Any]
    check(searchWire["note_research"] as? Bool == true && searchWire["request_ai"] as? Bool == true
      && searchWire["agent_id"] as? String == "tormie" && (searchWire["sources"] as? [[String: String]])?.isEmpty == true,
      "Explicit Notes search reaches Tormie as a source-backed question, without attaching search results")
    let editMessageID = "77777777-7777-4777-8777-777777777777"
    let editRecordID = "88888888-8888-4888-8888-888888888888"
    let source = SourceReference(recordID: editRecordID, version: 2, quote: "  Synthetic original\n",
      purpose: "reference", coordinate: "original_text")
    let editTarget = NoteEditTarget(recordID: editRecordID, version: 2)
    let updateWords = "  Add what we learned today.\n"
    let updateBody = try client.messageBody(text: updateWords, sources: [source], requestAI: true, id: messageID,
      agentID: "tormie", conversationID: conversationID, noteCreateReview: true, noteEditTarget: editTarget)
    let updateWire = try JSONSerialization.jsonObject(with: updateBody) as! [String: Any]
    let targetWire = updateWire["note_edit_target"] as? [String: Any]
    check(updateWire["text"] as? String == updateWords && (updateWire["sources"] as? [[String: Any]])?.first?["quote"] as? String == source.quote,
      "An update separates literal typed words from the complete original")
    check(updateWire["note_research"] as? Bool == true && updateWire["note_create_review"] == nil
      && targetWire?.count == 3 && targetWire?["record_id"] as? String == editRecordID
      && targetWire?["version"] as? Int == 2 && targetWire?["coordinate"] as? String == "original_text",
      "Update mode requests grounded research and an exact original-text target")
    let createBody = try client.messageBody(text: "Draft a new note.", sources: [], requestAI: true, id: messageID,
      agentID: "tormie", conversationID: conversationID, noteCreateReview: true)
    let createWire = try JSONSerialization.jsonObject(with: createBody) as! [String: Any]
    check(createWire["note_create_review"] as? Bool == true && createWire["note_edit_target"] == nil,
      "Ordinary chat can still request a separately reviewed new note")
    let proposal = try await client.noteEditProposal(messageID: editMessageID)
    check(proposal.canSave && proposal.currentText == "Original wording", "Review reads the original and proposed wording")
    let applied = try await client.applyNoteEdit(proposal, messageID: editMessageID, conversationID: conversationID)
    let repeated = try await client.applyNoteEdit(proposal, messageID: editMessageID, conversationID: conversationID)
    check(applied == repeated && applied.version == 3, "Save uses the stable reply key and checks the incremented version")
    var changed = proposal
    changed.text = "Café\n"
    do {
      _ = try await client.applyNoteEdit(changed, messageID: editMessageID, conversationID: conversationID)
      check(false, "An unverified original receipt cannot be accepted")
    } catch WorkspaceError.invalidResponse {
      check(true, "Canonical Unicode equivalence does not confirm the exact saved bytes")
    }
    changed = proposal
    changed.currentVersion = 3
    check(!changed.canSave, "A stale review cannot save over a newer version")
    let legacyBody = try client.messageBody(text: "Synthetic primary", sources: [], requestAI: false, id: UUID())
    let legacyWire = try JSONSerialization.jsonObject(with: legacyBody) as! [String: Any]
    check(legacyWire["agent_id"] == nil && legacyWire["conversation_id"] == nil && legacyWire["note_research"] == nil && legacyWire["reference_day"] == nil,
      "An ordinary message omits explicit route and research flags")
    let frozen = Data(#" { "text" : "Synthetic frozen", "agent_id" : "11111111-1111-4111-8111-111111111111", "conversation_id" : "22222222-2222-4222-8222-222222222222" } "#.utf8)
    var queued = QueuedMessage(id: messageID, text: "Synthetic editable", sources: [], requestAI: false, createdAt: "2026-11-11T00:00:00Z", wireBody: frozen, agentID: agentID, conversationID: conversationID)
    queued = try JSONDecoder().decode(QueuedMessage.self, from: JSONEncoder().encode(queued))
    check(queued.agentID == agentID && queued.conversationID == conversationID && queued.wireBody == frozen, "Queue round trip preserves route and exact frozen bytes")
    let sent = try await client.send(text: "Changed selection", sources: [], requestAI: true, id: queued.id, frozenBody: queued.wireBody, agentID: "tormie", conversationID: nil)
    check(Data(sent.message.text.utf8) == frozen && sent.message.id.lowercased() == messageID.uuidString.lowercased(), "Frozen retries ignore changed selection and retain idempotency identity")
    let frozenLegacy = Data(#" { "text" : "Synthetic primary frozen", "request_ai" : false } "#.utf8)
    let legacyRetry = try await client.send(text: "Selected Agent changed", sources: [], requestAI: true, id: UUID(), frozenBody: frozenLegacy, agentID: agentID, conversationID: conversationID)
    check(Data(legacyRetry.message.text.utf8) == frozenLegacy, "Legacy frozen request cannot acquire a newly selected Agent route")
    let fresh = try await client.send(text: "Synthetic fresh", sources: [], requestAI: false, id: UUID(), agentID: agentID, conversationID: conversationID)
    let freshWire = try JSONSerialization.jsonObject(with: Data(fresh.message.text.utf8)) as! [String: Any]
    check(freshWire["agent_id"] as? String == agentID && freshWire["conversation_id"] as? String == conversationID, "Unfrozen send uses selected route")
    let owner = try WorkspaceIdentity(baseURL: URL(string: "https://synthetic.invalid")!, userID: UUID())
    let root = FileManager.default.temporaryDirectory.appendingPathComponent("agent-core-" + UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: root) }
    let cache = WorkspaceCache(root: root.appendingPathComponent("cache"))
    var state = CachedWorkspace(identity: owner, primaryConversationID: "synthetic-primary")
    let oldData = try JSONSerialization.data(withJSONObject: [
      "identity": try JSONSerialization.jsonObject(with: JSONEncoder().encode(owner)),
      "records": [], "messages": [], "primaryConversationID": "synthetic-primary",
      "pending": ["items": []], "pendingMessages": [], "syncCursor": "0"
    ])
    let old = try JSONDecoder().decode(CachedWorkspace.self, from: oldData)
    check(old.agentChats == nil && old.selectedConversationAgentID == nil && old.primaryConversationID == "synthetic-primary", "Old cache decodes without secondary state")
    state.agentChats = [agentID: CachedAgentConversation(conversationID: conversationID, messages: page.messages, nextCursor: cursor)]
    state.selectedConversationAgentID = agentID; state.pendingMessages = [queued]
    try cache.save(state)
    let saved = try cache.load(identity: owner)
    check(saved?.agentChats?[agentID]?.conversationID == conversationID && saved?.agentChats?[agentID]?.messages.first?.conversationID == conversationID && saved?.agentChats?[agentID]?.nextCursor == cursor && saved?.primaryConversationID == "synthetic-primary" && saved?.selectedConversationAgentID == agentID, "Secondary cache retains separate primary and pagination")
    let oldQueue = try JSONDecoder().decode(QueuedMessage.self, from: Data(#"{"id":"33333333-3333-4333-8333-333333333333","text":"Synthetic legacy","sources":[],"requestAI":false,"createdAt":"2026-11-11T00:00:00Z"}"#.utf8))
    check(oldQueue.agentID == nil && oldQueue.conversationID == nil, "Legacy outbox infers no secondary route")
    let store = ChatMediaStore(root: root.appendingPathComponent("drafts"))
    try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
    let file = root.appendingPathComponent("synthetic.txt"), original = Data("Synthetic original media bytes".utf8)
    try original.write(to: file)
    let media = try await store.stage(file, owner: owner, mime: "text/plain")
    let reference = SourceReference(recordID: "synthetic-note", version: 2, quote: "Synthetic exact quote")
    try await store.save(ChatDraftSnapshot(owner: owner, text: "Synthetic primary draft", reference: reference, media: [media], analyzeImages: true), revision: 100)
    check(try await store.load(owner: owner, agentID: agentID) == nil, "New Agent inherits no primary reference, media or consent")
    try await store.save(ChatDraftSnapshot(owner: owner, text: "Synthetic Agent draft", agentID: agentID), revision: 1)
    try await store.save(ChatDraftSnapshot(owner: owner, text: "Synthetic stale draft", agentID: agentID), revision: 0)
    let secondary = try await store.load(owner: owner, agentID: agentID)
    check(secondary?.text == "Synthetic Agent draft" && secondary?.reference == nil && secondary?.media.isEmpty == true && secondary?.analyzeImages == nil, "Per-Agent revisions isolate context and reject stale writes")
    let primary = try await store.load(owner: owner, agentID: "tormie")
    check(primary?.text == "Synthetic primary draft" && primary?.reference == reference && primary?.media == [media], "Tormie retains legacy draft and original context")
    check(try await store.bytes(media, owner: owner) == original, "Draft isolation preserves owner-bound original bytes")
    let secondAgentID = "44444444-4444-4444-8444-444444444444"
    try await store.save(ChatDraftSnapshot(owner: owner, text: "Synthetic independent Agent", agentID: secondAgentID), revision: 200)
    try await store.save(ChatDraftSnapshot(owner: owner, text: "Synthetic Agent updated", agentID: agentID), revision: 2)
    check(try await store.load(owner: owner, agentID: secondAgentID)?.text == "Synthetic independent Agent", "Two secondary Agents never overwrite each other's text")
    check(try await store.load(owner: owner, agentID: agentID)?.text == "Synthetic Agent updated", "Another Agent's higher revision never suppresses this Agent's updates")
    try await store.save(ChatDraftSnapshot(owner: owner, text: "Synthetic Agent with originals", reference: reference, media: [media], analyzeImages: true, agentID: agentID), revision: 3)
    let populated = try await store.load(owner: owner, agentID: agentID)
    let isolated = try await store.load(owner: owner, agentID: secondAgentID)
    check(populated?.reference == reference && populated?.media == [media] && populated?.analyzeImages == true && isolated?.reference == nil && isolated?.media.isEmpty == true && isolated?.analyzeImages == nil, "Secondary Agent restores its own originals and consent without sharing them")
    let additional = SourceReference(recordID: "another-synthetic-note", version: 3, quote: "Second exact quote")
    let feedback = UUID().uuidString
    try await store.save(ChatDraftSnapshot(owner: owner, text: "Synthetic primary with two notes", reference: reference,
      additionalReferences: [additional], feedbackReplyID: feedback), revision: 101)
    let focused = try await store.load(owner: owner, agentID: "tormie")
    check(focused?.reference == reference && focused?.additionalReferences == [additional] &&
      focused?.feedbackReplyID == feedback, "The persisted draft retains all exact references and the typed feedback target")
    // Mismatched on-disk metadata must not import another Agent's consent.
    let draftFolder = root.appendingPathComponent("drafts").appendingPathComponent(owner.storageKey)
    let files = try FileManager.default.contentsOfDirectory(at: draftFolder, includingPropertiesForKeys: nil)
    guard let agentFile = files.first(where: { file in
      guard file.lastPathComponent.hasPrefix("draft-agent-"), let draft = try? JSONDecoder().decode(ChatDraftSnapshot.self, from: Data(contentsOf: file)) else { return false }
      return draft.agentID == agentID
    }) else { throw WorkspaceError.storage }
    try JSONEncoder().encode(ChatDraftSnapshot(owner: owner, text: "Synthetic wrong Agent", analyzeImages: true, agentID: secondAgentID)).write(to: agentFile)
    do {
      _ = try await store.load(owner: owner, agentID: agentID)
      check(false, "Mismatched draft metadata must fail closed")
    } catch ChatMediaError.wrongOwner { check(true, "Draft metadata cannot move consent into a different Agent") }
    let other = try WorkspaceIdentity(baseURL: URL(string: "https://synthetic.invalid")!, userID: UUID())
    check(try await store.load(owner: other, agentID: agentID) == nil, "Agent drafts stay isolated across owners")
    do {
      try await store.save(ChatDraftSnapshot(owner: other, media: [media], agentID: agentID), revision: 1)
      check(false, "Foreign-owner media must not persist")
    } catch ChatMediaError.wrongOwner { check(true, "Draft save rejects media from another owner") }
    #if AGENT_SPACE_DIRECTORY
    // The combined directory is currently failing. Editing must still read the
    // independent cloud-only route, never expose a registered Mac as editable.
    let editable = try await client.agents()
    check(editable[1].name == "Synthetic Agent" && editable.allSatisfy { !$0.isMac },
      "Agent Space reads its own cloud-only directory independently of Mac contacts")
    #endif
    print("\(checks) Agent conversation core checks, 0 failures")
  }
}
