import Foundation

// Disposable loopback routes, generated text, temporary files, no providers.
private final class AgentStoreFixture {
  let process = Process(), output = Pipe()
  let baseURL: URL
  init() throws {
    process.executableURL = URL(fileURLWithPath: "/usr/bin/env")
    process.arguments = ["python3", "-u", "-c", #"""
import http.server,json,urllib.parse,threading,uuid
A='11111111-1111-4111-8111-111111111111';B='22222222-2222-4222-8222-222222222222';C='33333333-3333-4333-8333-333333333333'
IDS={'tormie':'44444444-4444-4444-8444-444444444444',A:'55555555-5555-4555-8555-555555555555',B:'66666666-6666-4666-8666-666666666666',C:'77777777-7777-4777-8777-777777777777'}
NAMES={'tormie':'Tormie',A:'Synthetic Alpha',B:'Synthetic Beta',C:'Unavailable'}
HISTORY={a:[dict(id=str(uuid.uuid4()),conversation_id=c,agent_id=a,role='assistant',text='Synthetic history '+NAMES[a],sources=[],created_at='2026-11-11T00:00:00Z',status='complete')] for a,c in IDS.items()}
selection=threading.Event();selection_release=threading.Event();send=threading.Event();send_release=threading.Event();primary_fetch=threading.Event();primary_release=threading.Event();hold_selection=False;hold_send=False;hold_primary=False;mode='partial';sent=[];runs={};changes=[];decisions=0;message_status=200
def run_value(run):
 r=dict(run);r['status']='running' if mode=='partial' else ('awaiting_approval' if mode=='approval' else mode);r['partial_text']='Synthetic partial '+r['agent_id']
 if mode=='approval':r['tool_requests']=[dict(id='99999999-9999-4999-8999-999999999999',connection_id='synthetic-connection',service='Synthetic service',tool='synthetic.lookup',arguments={},status='awaiting_approval')]
 if mode=='failed':r['error']={'message':'Synthetic scoped failure'}
 if mode=='complete':
  r['message_id']='answer-'+r['id']
  if not any(m['id']==r['message_id'] for m in HISTORY[r['agent_id']]):
   HISTORY[r['agent_id']].append(dict(id=r['message_id'],conversation_id=IDS[r['agent_id']],agent_id=r['agent_id'],role='assistant',text='Synthetic complete '+r['agent_id'],sources=[],created_at='2026-11-11T00:03:00Z',status='complete'))
 return r
class Handler(http.server.BaseHTTPRequestHandler):
 def log_message(self,*args):pass
 def reply(self,value,status=200):
  raw=json.dumps(value).encode();self.send_response(status);self.send_header('Content-Type','application/json');self.send_header('Content-Length',str(len(raw)));self.end_headers()
  try:self.wfile.write(raw)
  except BrokenPipeError:pass
 def do_GET(self):
  global hold_selection,hold_send,hold_primary,mode,message_status
  u=urllib.parse.urlsplit(self.path);q=urllib.parse.parse_qs(u.query);p=u.path
  if p=='/qa/hold-selection':hold_selection=True;selection.clear();selection_release.clear();return self.reply({})
  if p=='/qa/release-selection':hold_selection=False;selection_release.set();return self.reply({})
  if p=='/qa/hold-primary':hold_primary=True;primary_fetch.clear();primary_release.clear();return self.reply({})
  if p=='/qa/release-primary':hold_primary=False;primary_release.set();return self.reply({})
  if p=='/qa/hold-send':hold_send=True;send.clear();send_release.clear();return self.reply({})
  if p=='/qa/release-send':hold_send=False;send_release.set();return self.reply({})
  if p=='/qa/message-status':message_status=int(q.get('value',['200'])[0]);return self.reply({})
  if p=='/qa/mode':mode=q.get('value',['partial'])[0];return self.reply({})
  if p=='/qa/state':return self.reply(dict(selection_started=selection.is_set(),send_started=send.is_set(),primary_started=primary_fetch.is_set(),sent=sent,decisions=decisions))
  if p=='/qa/publish':
   for a in [A,B]:
    m=dict(id=str(uuid.uuid4()),conversation_id=IDS[a],agent_id=a,role='assistant',text='Synthetic synced '+NAMES[a],sources=[],created_at='2026-11-11T00:04:00Z',status='complete');HISTORY[a].append(m);changes.append(dict(seq=len(changes)+1,entity='message',id=m['id'],operation='upsert',data=m))
   return self.reply({})
  if p=='/api/v1/agents':return self.reply({'agents':[dict(id=a,name=n) for a,n in NAMES.items()]})
  if p.startswith('/api/v1/agents/') and p.endswith('/conversation'):
   a=p.split('/')[-2]
   if a==C:return self.reply({'error':{'message':'Synthetic selection denied'}},403)
   if hold_selection and a==A:selection.set();selection_release.wait(10)
   return self.reply({'conversation':{'id':IDS[a],'title':NAMES[a]}})
  if p=='/api/v1/messages':
   c=q.get('conversation_id',[IDS['tormie']])[0];a=next(a for a,v in IDS.items() if v==c);older='cursor' in q
   if hold_primary and a=='tormie':primary_fetch.set();primary_release.wait(10)
   values=HISTORY[a] if not older else [dict(id='older-'+a,conversation_id=c,agent_id=a,role='user',text='Synthetic older '+a,sources=[],created_at='2026-11-10T00:00:00Z',status='complete')]
   return self.reply(dict(messages=values,conversation_id=c,next_cursor=None if older or a=='tormie' else 'older-'+a,runs=[run_value(r) for r in runs.values() if r['agent_id']==a]))
  if p.startswith('/api/v1/runs/'):return self.reply({'run':run_value(runs[p.split('/')[-1]])})
  if p=='/api/v1/sync':
   cursor=int(q.get('cursor',['0'])[0]);return self.reply(dict(changes=changes[cursor:],cursor=str(len(changes)),has_more=False))
  if p=='/api/v1/auth/session':return self.reply({'user':{'id':'12345678-1234-4234-8234-123456789012','email':'synthetic@example.test'}})
  if p=='/api/v1/records':return self.reply(dict(records=[],total=0,next_cursor=None))
  return self.reply({'error':{'message':'Unexpected synthetic route'}},404)
 def do_POST(self):
  global decisions
  value=json.loads(self.rfile.read(int(self.headers.get('Content-Length',0))));p=urllib.parse.urlsplit(self.path).path
  if p=='/api/v1/messages':
   sent.append(value)
   if hold_send:send.set();send_release.wait(10)
   if message_status!=200:return self.reply({'error':{'code':'synthetic_delivery_rejected','message':'Synthetic queued delivery rejected'}},message_status)
   a=value.get('agent_id','tormie');c=value.get('conversation_id',IDS[a]);m=dict(id=value['id'],conversation_id=c,agent_id=a,role='user',text=value['text'],sources=[],created_at='2026-11-11T00:02:00Z',status='complete');HISTORY[a].append(m)
   run=None
   if value.get('request_ai'):
    run=dict(id=str(uuid.uuid4()),agent_id=a,status='running');runs[run['id']]=run
   return self.reply(dict(message=m,run=run))
  if p.startswith('/api/v1/runs/') and p.endswith('/decision'):
   decisions+=1;return self.reply({'run':run_value(runs[p.split('/')[4]])})
  if p=='/api/v1/auth/logout':return self.reply({})
  return self.reply({'error':{'message':'Unexpected synthetic write'}},404)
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

@main @MainActor struct AgentConversationStoreTests {
  static func main() async throws {
    let fixture = try AgentStoreFixture()
    defer { fixture.stop() }
    var checks = 0
    func check(_ value: Bool, _ label: String) { checks += 1; if !value { print("FAIL \(label)"); fixture.stop(); exit(1) }; print("PASS \(label)") }
    let root = FileManager.default.temporaryDirectory.appendingPathComponent("synthetic-agent-store-" + UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: root) }
    let alpha = "11111111-1111-4111-8111-111111111111", beta = "22222222-2222-4222-8222-222222222222"
    let unavailable = "33333333-3333-4333-8333-333333333333"
    let primary = "44444444-4444-4444-8444-444444444444", alphaChat = "55555555-5555-4555-8555-555555555555", betaChat = "66666666-6666-4666-8666-666666666666"
    let user = ServiceUser(id: UUID(uuidString: "12345678-1234-4234-8234-123456789012")!, email: "synthetic@example.test")
    let owner = try WorkspaceIdentity(baseURL: fixture.baseURL, userID: user.id)
    let session = ServiceSession(user: user, accessToken: "synthetic-only")
    let disk = WorkspaceDisk(cache: WorkspaceCache(root: root.appendingPathComponent("cache")))
    let media = ChatMediaStore(root: root.appendingPathComponent("media"))
    let store = WorkspaceStore(cache: disk, chatFiles: media)
    store.serverAddress = fixture.baseURL.absoluteString; store.session = session
    store.state = CachedWorkspace(identity: owner, primaryConversationID: primary)
    store.config = ServiceConfig(auth: .init(mode: "server", providers: [:]), capabilities: .init(ai: true, voice: false, sync: true, chatTools: true))
    store.setChatVoiceActive(true)
    func control(_ route: String) async throws { _ = try await URLSession.shared.data(from: URL(string: route, relativeTo: fixture.baseURL)!) }
    struct Probe: Decodable { var selectionStarted: Bool; var sendStarted: Bool; var primaryStarted: Bool; var decisions: Int; var sent: [[String: WireValue]] }
    enum WireValue: Decodable { case string(String), other
      init(from decoder: Decoder) throws { let c = try decoder.singleValueContainer(); self = (try? c.decode(String.self)).map(Self.string) ?? .other }
      var text: String? { if case let .string(value) = self { return value }; return nil }
    }
    func probe() async throws -> Probe {
      let data = try await URLSession.shared.data(from: fixture.baseURL.appendingPathComponent("qa/state")).0
      let decoder = JSONDecoder(); decoder.keyDecodingStrategy = .convertFromSnakeCase
      return try decoder.decode(Probe.self, from: data)
    }
    func waitUntil(_ condition: () async throws -> Bool) async throws {
      for _ in 0..<600 { if try await condition() { return }; try await Task.sleep(for: .milliseconds(10)) }
      throw WorkspaceError.server("Synthetic race did not reach its expected checkpoint")
    }
    check(store.selectedConversationAgentID == "tormie" && store.selectedConversationAgentName == "Tormie", "Primary is the initial conversation")
    let initialKey = store.conversationPresentationKey
    await store.refreshConversationAgents()
    let directoryProbe = try await probe()
    check(store.conversationAgents.count == 4 && directoryProbe.sent.isEmpty, "Opening directory lists identities without sending or invoking AI")
    check(store.conversationPresentationKey == initialKey, "Directory refresh cannot change composer authority")
    store.messageDraft = "  Primary draft 中文\n"
    let original = root.appendingPathComponent("synthetic-original.txt")
    try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
    try Data("Synthetic unchanged original".utf8).write(to: original)
    check(await store.stageChatMedia(original, mime: "text/plain"), "Primary draft stages an owned original")
    let primaryMedia = store.chatMedia
    let record = ServiceRecord(id: "synthetic-record", text: "Synthetic immutable quote", kind: "text", capturedAt: "2026-11-11T00:00:00Z", version: 7)
    store.referenceRecord(record); store.analyzeChatImages = true
    let oldVoice = store.chatVoiceContext!, oldEmoji = store.chatEmojiContext!
    check(await store.selectConversationAgent(alpha), "Owned secondary selection resolves and loads its history")
    check(store.selectedConversationAgentName == "Synthetic Alpha" && store.messages.allSatisfy { $0.conversationID == alphaChat }, "Secondary identity and history are independent")
    check(store.messageDraft.isEmpty && store.chatMedia.isEmpty && store.reference == nil && !store.analyzeChatImages, "New Agent starts with its own empty draft and consent")
    check(!store.acceptsChatVoice(oldVoice) && store.chatEmojiContext != oldEmoji, "Target adoption invalidates retained voice and emoji callbacks")
    check(!store.prepareReply(messageID: "missing-primary-message", owner: owner), "Old saved-message callbacks cannot invent a reply in the new target")
    store.messageDraft = "Alpha unsent\n"; store.referenceRecord(record)
    check(await store.stageChatMedia(original, mime: "text/plain"), "Secondary draft stages its own original")
    let alphaMedia = store.chatMedia
    store.chatMedia[0].transcribeOnSend = true; store.chatMedia[0].transcript = .init(text: "Synthetic transcript", provider: "synthetic")
    let alphaStoredMedia = store.chatMedia
    store.analyzeChatImages = true
    check(await store.selectConversationAgent("tormie"), "Primary remains selectable")
    check(store.messageDraft == "  Primary draft 中文\n" && store.chatMedia == primaryMedia && store.reference == record.reference && store.referenceRecordSnapshot == record && store.analyzeChatImages, "Primary exact text, quote, snapshot, media and consent survive a switch")
    check(store.state?.primaryConversationID == primary && store.state?.agentChats?[alpha]?.conversationID == alphaChat, "Secondary history never replaces primary identity")
    check(await store.selectConversationAgent(alpha), "Secondary draft can be reopened")
    check(store.messageDraft == "Alpha unsent\n" && store.chatMedia == alphaStoredMedia && store.reference == record.reference && store.analyzeChatImages, "Secondary exact draft, transcription choice, reference and consent survive a switch")
    let keyBeforeFailure = store.conversationPresentationKey
    check(!(await store.selectConversationAgent(unavailable)) && store.selectedConversationAgentID == alpha && store.conversationPresentationKey == keyBeforeFailure && store.messageDraft == "Alpha unsent\n", "Selection failure preserves current draft, history and authority")
    store.conversationComposerBusy = true
    check(!(await store.selectConversationAgent(beta)) && !store.canSwitchConversationAgent, "Recording/import/presentation work blocks selection")
    store.conversationComposerBusy = false; store.preparingChatMedia = true
    check(!(await store.selectConversationAgent(beta)), "Preparing an original blocks selection")
    store.preparingChatMedia = false; store.savingMessage = true
    check(!(await store.selectConversationAgent(beta)), "Local message commit blocks selection")
    store.savingMessage = false
    // Preserve unsent Alpha media while network-only sends exercise ownership.
    check(await store.selectConversationAgent(beta), "Beta has a separate empty draft")
    store.syncing = true; store.messageDraft = "Synthetic queued Beta"
    await store.sendMessage()
    check(store.pendingMessages.last?.agentID == beta && store.pendingMessages.last?.conversationID == betaChat, "Admission freezes both Agent and conversation before network delivery")
    let queuedID = store.pendingMessages.last!.id
    check(await store.selectConversationAgent("tormie"), "Selection can change while a durable send waits")
    check(store.conversationPendingMessages.isEmpty && store.pendingMessages.contains { $0.id == queuedID }, "Inactive pending rows are hidden without losing the global outbox")
    try await control("/qa/hold-send")
    store.syncing = false
    let send = Task { await store.flush() }
    try await waitUntil { try await probe().sendStarted }
    check(await store.selectConversationAgent(alpha), "An in-flight network send does not own the new composer")
    try await control("/qa/release-send"); await send.value
    let sentWire = try await probe().sent.last!
    check(sentWire["agent_id"]?.text == beta && sentWire["conversation_id"]?.text == betaChat, "Actual HTTP send keeps its frozen target after switching twice")
    check(store.state?.primaryConversationID == primary && store.state?.agentChats?[beta]?.messages.contains { $0.id == queuedID.uuidString.lowercased() } == true && !store.messages.contains { $0.id == queuedID.uuidString.lowercased() }, "Late acknowledgement updates the original Agent cache only")
    check(store.conversationActiveRuns.isEmpty && !store.activeRuns.isEmpty, "An inactive Agent reply retains global polling without a visible partial row")
    let run = store.activeRuns.first!
    try await waitUntil { store.runDrafts[run] != nil }
    check(store.conversationReplyOrder.isEmpty && store.runDrafts[run]?.contains("Synthetic partial") == true, "Late partial output is retained only under its original Agent")
    check(await store.selectConversationAgent(beta) && store.conversationActiveRuns.contains(run) && store.conversationReplyOrder.contains(run), "Returning to the original Agent restores its active partial row")
    check(await store.selectConversationAgent("tormie"), "Switch away before a synthetic failure")
    try await control("/qa/mode?value=failed")
    try await waitUntil { !store.activeRuns.contains(run) }
    check(store.replyErrors[run] != nil && store.error == nil && store.conversationReplyOrder.isEmpty, "Inactive run failure cannot paint an error into the selected Agent")
    try await control("/qa/publish")
    await store.synchronize()
    check(store.state?.syncCursor == "2" && store.state?.agentChats?[alpha]?.messages.contains { $0.text == "Synthetic synced Synthetic Alpha" } == true && store.state?.agentChats?[beta]?.messages.contains { $0.text == "Synthetic synced Synthetic Beta" } == true, "Account-wide sync drains one cursor and updates both separate Agent caches")
    check(store.messages.allSatisfy { $0.conversationID == primary } && store.state?.primaryConversationID == primary, "Background secondary sync preserves the primary message scope")
    // A primary refresh and a different Agent acknowledgement can cross safely.
    let completing = WorkspaceStore(cache: WorkspaceDisk(cache: WorkspaceCache(root: root.appendingPathComponent("completion-cache"))))
    completing.serverAddress = fixture.baseURL.absoluteString; completing.session = session
    completing.state = CachedWorkspace(identity: owner, primaryConversationID: primary)
    completing.config = store.config
    await completing.refreshConversationAgents()
    check(await completing.selectConversationAgent(beta), "Completion test resolves a separate owned secondary context")
    try await control("/qa/hold-primary")
    let refreshing = Task { await completing.refresh() }
    try await waitUntil { try await probe().primaryStarted }
    try await control("/qa/mode?value=approval")
    completing.messageDraft = "Synthetic approval ownership"
    await completing.sendMessage()
    let completingRun = completing.activeRuns.first!
    check(completing.state?.primaryConversationID == primary && completing.messages.contains { $0.text == "Synthetic approval ownership" }, "Secondary acknowledgement during a suspended primary refresh cannot replace primary identity")
    try await control("/qa/release-primary"); await refreshing.value; completing.pause()
    try await waitUntil { completing.conversationToolRuns[completingRun]?.toolRequests?.first?.needsApproval == true }
    check(completing.conversationToolRuns[completingRun]?.agentID == beta, "Tool approval appears only in its owning Agent conversation")
    check(await completing.selectConversationAgent("tormie") && completing.conversationToolRuns.isEmpty, "Switching hides the inactive Agent’s retained tool requests")
    let decisionsBefore = try await probe().decisions
    await completing.decideTool(runID: completingRun, requestID: "99999999-9999-4999-8999-999999999999", approved: true)
    check(try await probe().decisions == decisionsBefore, "A late approval callback has no authority after switching targets")
    try await control("/qa/mode?value=complete")
    try await waitUntil { !completing.activeRuns.contains(completingRun) }
    check(completing.state?.agentChats?[beta]?.messages.contains { $0.id == "answer-" + completingRun } == true && !completing.messages.contains { $0.id == "answer-" + completingRun } && completing.state?.primaryConversationID == primary, "Late final reply completes in its original Agent cache without entering primary history")
    completing.pause()
    // Legacy nil targets remain primary regardless of the current selection.
    check(await store.selectConversationAgent(beta), "Secondary selection precedes a legacy retry")
    store.config = ServiceConfig(auth: .init(mode: "server", providers: [:]), capabilities: .init(ai: false, voice: false, sync: true))
    let legacyID = UUID(), legacyBody = Data((" { \"id\":\"" + legacyID.uuidString.lowercased() + "\", \"text\":\"Synthetic legacy primary\", \"sources\":[], \"request_ai\":false } ").utf8)
    store.state?.pendingMessages.append(QueuedMessage(id: legacyID, text: "Synthetic legacy primary", sources: [], requestAI: false, createdAt: "2026-11-11T00:00:00Z", wireBody: legacyBody))
    await store.flush()
    check((try await probe()).sent.last?["agent_id"] == nil && store.state?.messages.contains { $0.id == legacyID.uuidString.lowercased() } == true && !store.messages.contains { $0.id == legacyID.uuidString.lowercased() }, "Legacy frozen retry remains byte-defined primary routing under secondary selection")
    check(await store.selectConversationAgent(alpha), "Reopen test selects Alpha")
    await store.prepareChatDraft(); store.pause()
    let reopened = WorkspaceStore(cache: disk, chatFiles: ChatMediaStore(root: root.appendingPathComponent("media")))
    reopened.serverAddress = fixture.baseURL.absoluteString
    try await reopened.activate(session)
    check(reopened.selectedConversationAgentID == alpha && reopened.selectedConversationAgentName == "Synthetic Alpha" && reopened.messageDraft == "Alpha unsent\n" && reopened.chatMedia == alphaStoredMedia && reopened.reference == record.reference && reopened.analyzeChatImages, "Process reopen restores selection plus its exact independent draft and originals")
    check(try Data(contentsOf: await reopened.chatMediaURL(alphaMedia[0])) == Data("Synthetic unchanged original".utf8), "Reopened media preserves original bytes")
    await reopened.refreshConversationAgents()
    await reopened.loadOlderMessages()
    check(reopened.messages.contains { $0.text == "Synthetic older " + alpha } && reopened.state?.primaryConversationID == primary, "Secondary older paging uses its own cursor and keeps primary identity")
    // Selection cancellation and account changes must reject the delayed owned-route reply.
    check(await reopened.selectConversationAgent("tormie"), "Race test returns to primary")
    reopened.messageDraft = "Synthetic current draft"
    try await control("/qa/hold-selection")
    let canceled = Task { await reopened.selectConversationAgent(alpha) }
    try await waitUntil { try await probe().selectionStarted }
    canceled.cancel(); try await control("/qa/release-selection")
    check(!(await canceled.value) && reopened.selectedConversationAgentID == "tormie" && reopened.messageDraft == "Synthetic current draft", "Canceled selection cannot adopt its late owned conversation")
    try await control("/qa/hold-selection")
    let stale = Task { await reopened.selectConversationAgent(alpha) }
    try await waitUntil { try await probe().selectionStarted }
    let otherUser = ServiceUser(id: UUID(), email: "synthetic-other@example.test")
    try await reopened.activate(ServiceSession(user: otherUser, accessToken: "synthetic-other"))
    reopened.messageDraft = "Synthetic next account draft"
    try await control("/qa/release-selection")
    check(!(await stale.value) && reopened.selectedConversationAgentID == "tormie" && reopened.messageDraft == "Synthetic next account draft" && reopened.messages.isEmpty, "Late old-account selection cannot adopt history, identity or draft into another owner")
    // A request-specific delivery rejection belongs to the admitted queue target.
    let delivery = WorkspaceStore(cache: WorkspaceDisk(cache: WorkspaceCache(root: root.appendingPathComponent("delivery-failure-cache"))))
    delivery.serverAddress = fixture.baseURL.absoluteString; delivery.session = session
    delivery.state = CachedWorkspace(identity: owner, primaryConversationID: primary)
    delivery.config = ServiceConfig(auth: .init(mode: "server", providers: [:]), capabilities: .init(ai: false, voice: false, sync: true))
    await delivery.refreshConversationAgents()
    check(await delivery.selectConversationAgent(beta), "Delivery-failure test resolves Beta’s owned target")
    delivery.syncing = true; delivery.messageDraft = "Synthetic Beta retained failed delivery"
    await delivery.sendMessage()
    let failedID = delivery.pendingMessages.first!.id
    delivery.syncing = false
    try await control("/qa/hold-send")
    let failedSend = Task { await delivery.flush() }
    try await waitUntil { try await probe().sendStarted }
    check(await delivery.selectConversationAgent(alpha), "Held Beta delivery permits selecting Alpha after local commit")
    try await control("/qa/message-status?value=403"); try await control("/qa/release-send")
    await failedSend.value
    check(delivery.error == nil && delivery.notice == nil && delivery.conversationPendingMessages.isEmpty,
      "Inactive Beta HTTP rejection cannot publish its error or retry notice into Alpha")
    check(delivery.pendingMessages.first?.id == failedID && delivery.deliveryFailures[failedID] == "Synthetic queued delivery rejected" && delivery.deliveryStatus(failedID) == "Saved here · needs attention",
      "Failed delivery retains its original queue item and actionable failure receipt")
    let frozenRetryBody = delivery.pendingMessages.first!.wireBody
    check(await delivery.selectConversationAgent(beta) && delivery.conversationPendingMessages.first?.id == failedID && delivery.error == "Synthetic queued delivery rejected" && delivery.notice?.contains("Sync retries") == true,
      "Returning to Beta projects its retained failure and retry guidance")
    try await control("/qa/message-status?value=200"); try await control("/qa/hold-send")
    let retry = Task { await delivery.flush() }
    try await waitUntil { try await probe().sendStarted }
    check(await delivery.selectConversationAgent(alpha), "Retry remains pinned while another conversation is selected")
    delivery.error = "Synthetic current Alpha error"; delivery.notice = "Synthetic current Alpha notice"
    try await control("/qa/release-send"); await retry.value
    check(delivery.pendingMessages.isEmpty && delivery.deliveryFailures[failedID] == nil && frozenRetryBody != nil,
      "Successful retry acknowledges the original frozen queue item and clears only its failure")
    check(delivery.error == "Synthetic current Alpha error" && delivery.notice == "Synthetic current Alpha notice",
      "Inactive Beta delivery completion cannot erase Alpha’s current error or notice")
    let retryWire = try await probe().sent.last!
    check(retryWire["agent_id"]?.text == beta && retryWire["conversation_id"]?.text == betaChat && retryWire["id"]?.text == failedID.uuidString.lowercased(),
      "Actual retry retains Beta route and original idempotency identity")
    delivery.error = nil; delivery.notice = nil
    check(await delivery.selectConversationAgent(beta), "Service-failure distinction reuses the owned Beta target")
    delivery.syncing = true; delivery.messageDraft = "Synthetic service-wide unavailable"
    await delivery.sendMessage(); delivery.syncing = false
    try await control("/qa/hold-send")
    let unavailableSend = Task { await delivery.flush() }
    try await waitUntil { try await probe().sendStarted }
    check(await delivery.selectConversationAgent(alpha), "Service-wide failure is checked after switching away from its request")
    try await control("/qa/message-status?value=503"); try await control("/qa/release-send"); await unavailableSend.value
    check(delivery.error == "Synthetic queued delivery rejected" && delivery.notice?.contains("Sync retries") == true && delivery.deliveryFailures.isEmpty,
      "Actual service unavailability stays account-wide rather than becoming an Agent rejection")
    try await control("/qa/message-status?value=200"); await delivery.flush()
    check(delivery.pendingMessages.isEmpty && delivery.error == nil && delivery.notice == nil,
      "A recovered account-wide delivery clears its own error and retry notice")
    delivery.pause(); store.pause(); reopened.pause()
    print("\(checks) Agent conversation controller checks, 0 failures")
  }
}
