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
class Handler(http.server.BaseHTTPRequestHandler):
 def log_message(self,*args): pass
 def reply(self,value):
  data=json.dumps(value).encode();self.send_response(200);self.send_header('Content-Type','application/json');self.send_header('Content-Length',str(len(data)));self.end_headers();self.wfile.write(data)
 def do_GET(self):
  path=urllib.parse.urlsplit(self.path);q=urllib.parse.parse_qs(path.query)
  if path.path=='/api/v1/agents': self.reply({'agents':[{'id':'tormie','name':'Tormie'},{'id':'11111111-1111-4111-8111-111111111111','name':'Synthetic Agent'}]})
  elif path.path=='/api/v1/agents/11111111-1111-4111-8111-111111111111/conversation': self.reply({'conversation':{'id':'22222222-2222-4222-8222-222222222222','title':'With Synthetic Agent'}})
  elif path.path=='/api/v1/messages':
   cid=q.get('conversation_id',['primary'])[0];self.reply({'messages':[{'id':'33333333-3333-4333-8333-333333333333','conversation_id':cid,'role':'user','text':q.get('cursor',[''])[0],'created_at':'2026-11-11T00:00:00Z'}],'conversation_id':cid,'next_cursor':None})
  else: self.send_error(404)
 def do_POST(self):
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
    var checks = 0
    let fixture = try AgentConversationFixture()
    defer { fixture.stop() }
    func check(_ value: Bool, _ label: String) { checks += 1; if !value { print("FAIL \(label)"); fixture.stop(); exit(1) } }
    let client = try ServiceClient(baseURL: fixture.baseURL)
    let agentID = "11111111-1111-4111-8111-111111111111", conversationID = "22222222-2222-4222-8222-222222222222"
    let agents = try await client.agentsForConversation()
    check(agents.map(\.id) == ["tormie", agentID], "Shared directory compiles without AgentSpaceCore")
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
    let legacyBody = try client.messageBody(text: "Synthetic primary", sources: [], requestAI: false, id: UUID())
    let legacyWire = try JSONSerialization.jsonObject(with: legacyBody) as! [String: Any]
    check(legacyWire["agent_id"] == nil && legacyWire["conversation_id"] == nil, "Legacy request omits routes")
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
    print("\(checks) Agent conversation core checks, 0 failures")
  }
}
