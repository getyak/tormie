import Foundation

// These disposable fixtures deliberately exercise AI/ASR after account permission.
@MainActor private func grantSyntheticProcessing(_ store: WorkspaceStore) {
  guard let user = store.session?.user.id else { preconditionFailure("Synthetic processing requires a bound account") }
  store.processingPrivacy = ProcessingPrivacy(userId: user, aiProcessing: true, voiceTranscription: true,
    disclosure: .init(version: "synthetic-permission-v1",
      ai: .init(provider: "Synthetic fixture", model: "synthetic", description: "Only explicit synthetic test text."),
      voice: .init(provider: "Synthetic fixture", model: "synthetic", description: "Only explicit synthetic test audio."),
      terms: "Synthetic local fixture; no real provider calls.", policyUrl: "https://tormie.com/app-privacy/"))
}

// Disposable loopback routes, generated text, temporary files, no providers.
private extension WorkspaceDisk {
  func hold(ready: AsyncStream<Void>.Continuation, release: DispatchSemaphore) { ready.yield(); release.wait() }
}
private extension ChatMediaStore {
  func hold(ready: AsyncStream<Void>.Continuation, release: DispatchSemaphore) { ready.yield(); release.wait() }
}

private final class AgentStoreFixture {
  let process = Process(), output = Pipe()
  let baseURL: URL
  init() throws {
    process.executableURL = URL(fileURLWithPath: "/usr/bin/env")
    process.arguments = ["python3", "-u", "-c", #"""
import http.server,json,urllib.parse,threading,uuid,datetime
A='11111111-1111-4111-8111-111111111111';B='22222222-2222-4222-8222-222222222222';C='33333333-3333-4333-8333-333333333333'
IDS={'tormie':'44444444-4444-4444-8444-444444444444',A:'55555555-5555-4555-8555-555555555555',B:'66666666-6666-4666-8666-666666666666',C:'77777777-7777-4777-8777-777777777777'}
NAMES={'tormie':'Tormie',A:'Synthetic Alpha',B:'Synthetic Beta',C:'Unavailable'}
HISTORY={a:[dict(id=str(uuid.uuid4()),conversation_id=c,agent_id=a,role='assistant',text='Synthetic history '+NAMES[a],sources=[],created_at='2026-11-11T00:00:00Z',status='complete')] for a,c in IDS.items()}
selection=threading.Event();selection_release=threading.Event();send=threading.Event();send_release=threading.Event();primary_fetch=threading.Event();primary_release=threading.Event();hold_selection=False;hold_send=False;hold_primary=False;mode='partial';sent=[];runs={};changes=[];decisions=0;message_status=200
beta_history=threading.Event();beta_release=threading.Event();hold_beta=False;beta_status=200;beta_send_status=200;sync_reads=0
remote_status=None;directory_status=200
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
  global hold_selection,hold_send,hold_primary,mode,message_status,hold_beta,beta_status,beta_send_status,sync_reads,remote_status,directory_status
  u=urllib.parse.urlsplit(self.path);q=urllib.parse.parse_qs(u.query);p=u.path
  if p=='/qa/remote':remote_status=q.get('status',['online'])[0];directory_status=int(q.get('directory',['200'])[0]);return self.reply({})
  if p=='/qa/hold-selection':hold_selection=True;selection.clear();selection_release.clear();return self.reply({})
  if p=='/qa/release-selection':hold_selection=False;selection_release.set();return self.reply({})
  if p=='/qa/hold-primary':hold_primary=True;primary_fetch.clear();primary_release.clear();return self.reply({})
  if p=='/qa/release-primary':hold_primary=False;primary_release.set();return self.reply({})
  if p=='/qa/hold-send':hold_send=q.get('agent',[True])[0];send.clear();send_release.clear();return self.reply({})
  if p=='/qa/release-send':hold_send=False;send_release.set();return self.reply({})
  if p=='/qa/hold-beta':hold_beta=True;beta_status=200;beta_history.clear();beta_release.clear();return self.reply({})
  if p=='/qa/release-beta':hold_beta=False;beta_status=int(q.get('status',['200'])[0]);beta_release.set();return self.reply({})
  if p=='/qa/beta-send-status':beta_send_status=int(q['value'][0]);return self.reply({})
  if p=='/qa/publish-terminal':
   for run_id in q['id']:
    r=dict(runs[run_id],status='failed');changes.append(dict(seq=len(changes)+1,entity='run',id=run_id,operation='upsert',data=r))
   return self.reply({})
  if p=='/qa/publish-task-run':
   a=q['agent'][0];run_id=str(uuid.uuid4())
   r=dict(id=run_id,agent_id=a,conversation_id=IDS[a],kind='scheduled',status='complete')
   changes.append(dict(seq=len(changes)+1,entity='run',id=run_id,operation='upsert',data=r));return self.reply({})
  if p=='/qa/message-status':message_status=int(q.get('value',['200'])[0]);return self.reply({})
  if p=='/qa/mode':mode=q.get('value',['partial'])[0];return self.reply({})
  if p=='/qa/state':return self.reply(dict(beta_started=beta_history.is_set(),sync_reads=sync_reads,selection_started=selection.is_set(),send_started=send.is_set(),primary_started=primary_fetch.is_set(),sent=sent,decisions=decisions))
  if p=='/qa/publish':
   for a in [A,B]:
    m=dict(id=str(uuid.uuid4()),conversation_id=IDS[a],agent_id=a,role='assistant',text='Synthetic synced '+NAMES[a],sources=[],created_at='2026-11-11T00:04:00Z',status='complete');HISTORY[a].append(m);changes.append(dict(seq=len(changes)+1,entity='message',id=m['id'],operation='upsert',data=m))
   return self.reply({})
  if p=='/api/v1/agents':return self.reply({'agents':[dict(id=a,name=n) for a,n in NAMES.items()]})
  if p=='/api/v1/conversation-agents':
   if directory_status!=200:return self.reply({'error':{'message':'Synthetic directory unavailable'}},directory_status)
   agents=[dict(id=a,name=n) for a,n in NAMES.items()]
   if remote_status:
    for a in agents:
     if a['id']==B:a.update(location='mac',host_name='Synthetic Mac',status=remote_status,last_seen_at=datetime.datetime.now(datetime.timezone.utc).isoformat())
   return self.reply({'agents':agents})
  if p.startswith('/api/v1/agents/') and p.endswith('/conversation'):
   a=p.split('/')[-2]
   if a==C:return self.reply({'error':{'message':'Synthetic selection denied'}},403)
   if hold_selection and a==A:selection.set();selection_release.wait(10)
   return self.reply({'conversation':{'id':IDS[a],'title':NAMES[a]}})
  if p=='/api/v1/messages':
   c=q.get('conversation_id',[IDS['tormie']])[0];a=next(a for a,v in IDS.items() if v==c);older='cursor' in q
   if hold_beta and a==B:beta_history.set();beta_release.wait(10)
   if a==B and beta_status!=200:return self.reply({'error':{'code':'beta_history','message':'Synthetic Beta history denied'}},beta_status)
   if hold_primary and a=='tormie':primary_fetch.set();primary_release.wait(10)
   values=HISTORY[a] if not older else [dict(id='older-'+a,conversation_id=c,agent_id=a,role='user',text='Synthetic older '+a,sources=[],created_at='2026-11-10T00:00:00Z',status='complete')]
   return self.reply(dict(messages=values,conversation_id=c,next_cursor=None if older or a=='tormie' else 'older-'+a,runs=[run_value(r) for r in runs.values() if r['agent_id']==a]))
  if p.startswith('/api/v1/runs/'):return self.reply({'run':run_value(runs[p.split('/')[-1]])})
  if p=='/api/v1/sync':
   sync_reads+=1;cursor=int(q.get('cursor',['0'])[0]);return self.reply(dict(changes=changes[cursor:],cursor=str(len(changes)),has_more=False))
  if p=='/api/v1/config':return self.reply(dict(auth=dict(mode='synthetic-loopback',providers={}),capabilities=dict(ai=False,voice=False,sync=True)))
  if p=='/api/v1/privacy':return self.reply(dict(user_id=self.headers.get('X-Tormie-User-ID'),ai_processing=True,voice_transcription=True,disclosure=dict(version='synthetic-permission-v1',ai=dict(provider='Synthetic fixture',model='synthetic',description='Only explicit synthetic test text.'),voice=dict(provider='Synthetic fixture',model='synthetic',description='Only explicit synthetic test audio.'),terms='Synthetic local fixture; no real provider calls.',policy_url='https://tormie.com/app-privacy/')))
  if p=='/api/v1/auth/session':return self.reply({'user':{'id':'12345678-1234-4234-8234-123456789012','email':'synthetic@example.test'}})
  if p=='/api/v1/records':return self.reply(dict(records=[],total=0,next_cursor=None))
  return self.reply({'error':{'message':'Unexpected synthetic route'}},404)
 def do_POST(self):
  global decisions
  value=json.loads(self.rfile.read(int(self.headers.get('Content-Length',0))));p=urllib.parse.urlsplit(self.path).path
  if p=='/api/v1/messages':
   sent.append(value)
   if hold_send is True or hold_send==value.get('agent_id'):send.set();send_release.wait(10)
   status=beta_send_status if value.get('agent_id')==B and beta_send_status!=200 else message_status
   if status!=200:return self.reply({'error':{'code':'synthetic_delivery_rejected','message':'Synthetic queued delivery rejected'}},status)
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
    grantSyntheticProcessing(store)
    store.state = CachedWorkspace(identity: owner, primaryConversationID: primary)
    let fixtureConfig = ServiceConfig(auth: .init(mode: "server", providers: [:]), capabilities: .init(ai: true, voice: false, sync: true, chatTools: true))
    store.config = fixtureConfig
    store.setChatVoiceActive(true)
    func control(_ route: String) async throws { _ = try await URLSession.shared.data(from: URL(string: route, relativeTo: fixture.baseURL)!) }
    struct Probe: Decodable { var betaStarted: Bool; var syncReads: Int; var selectionStarted: Bool; var sendStarted: Bool; var primaryStarted: Bool; var decisions: Int; var sent: [[String: WireValue]] }
    enum WireValue: Decodable, Equatable { case string(String), bool(Bool), other
      init(from decoder: Decoder) throws {
        let c = try decoder.singleValueContainer()
        self = (try? c.decode(String.self)).map(Self.string) ?? (try? c.decode(Bool.self)).map(Self.bool) ?? .other
      }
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
    let access = WorkspaceSessionAccess(store: store, epoch: store.connectionOwnerEpoch!)
    try access.checkCurrent()
    check(access.client != nil, "An active sheet can use its own workspace")
    let expired = WorkspaceSessionAccess(store: store, epoch: UUID())
    do { try expired.checkCurrent(); check(false, "Retired sheets must cancel") }
    catch is CancellationError { check(expired.client == nil, "Retired sheets cannot get a client") }
    store.serverAddress = "https://other.invalid"
    check(access.client == nil, "A service switch blocks late sheet reads")
    store.serverAddress = fixture.baseURL.absoluteString
    store.session = ServiceSession(user: ServiceUser(id: UUID(), email: "other@example.invalid"), accessToken: "synthetic-only")
    check(access.client == nil, "Another user cannot reuse sheet access")
    store.session = session
    check(store.config == nil && !store.selectedConversationCanReply,
      "Switching the service clears capabilities even after restoring the previous address")
    // The next scenarios use the original synthetic service with AI and tools.
    store.config = fixtureConfig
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
    check(!(await store.selectConversationAgent("unknown")) && store.conversationPresentationKey == initialKey &&
      store.messageDraft == "  Primary draft 中文\n" && store.chatMedia == primaryMedia,
      "A stale directory selection cannot redirect the current draft or originals")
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
    check(store.pendingMessages.last?.requestAI == true, "The queued Beta message requests an Agent reply")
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
    check(!store.conversationTimelineRows.contains { $0.id == "run:" + run || $0.partialText?.contains("Synthetic partial") == true },
      "Alpha's assembled timeline hides Beta's streamed text")
    check(store.conversationReplyOrder.isEmpty && store.runDrafts[run]?.contains("Synthetic partial") == true, "Late partial output is retained only under its original Agent")
    check(await store.selectConversationAgent(beta) && store.conversationActiveRuns.contains(run) && store.conversationReplyOrder.contains(run), "Returning to the original Agent restores its active partial row")
    check(store.conversationTimelineRows.first { $0.id == "run:" + run }?.partialText == "Synthetic partial " + beta, "Beta's actual row presents the retained streamed text")
    check(await store.selectConversationAgent("tormie"), "Switch away before a synthetic failure")
    try await control("/qa/mode?value=failed")
    try await waitUntil { !store.activeRuns.contains(run) }
    check(store.replyErrors[run] != nil && store.error == nil && store.conversationReplyOrder.isEmpty, "Inactive run failure cannot paint an error into the selected Agent")
    check(!store.conversationTimelineRows.contains { $0.failure != nil || $0.id == "run:" + run }, "Primary timeline has no row or failure from Beta")
    check(await store.selectConversationAgent(beta) && store.conversationTimelineRows.first { $0.id == "run:" + run }?.failure == "Synthetic scoped failure", "Returning to Beta restores the failed row with its actual error")
    check(await store.selectConversationAgent("tormie"), "Primary selection is restored for sync")
    try await control("/qa/publish")
    await store.synchronize()
    check(store.state?.syncCursor == "2" && store.state?.agentChats?[alpha]?.messages.contains { $0.text == "Synthetic synced Synthetic Alpha" } == true && store.state?.agentChats?[beta]?.messages.contains { $0.text == "Synthetic synced Synthetic Beta" } == true, "Account-wide sync drains one cursor and updates both separate Agent caches")
    check(store.messages.allSatisfy { $0.conversationID == primary } && store.state?.primaryConversationID == primary, "Background secondary sync preserves the primary message scope")
    // A primary refresh and a different Agent acknowledgement can cross safely.
    let completing = WorkspaceStore(cache: WorkspaceDisk(cache: WorkspaceCache(root: root.appendingPathComponent("completion-cache"))))
    completing.serverAddress = fixture.baseURL.absoluteString; completing.session = session
    grantSyntheticProcessing(completing)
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
    grantSyntheticProcessing(delivery)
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
    delivery.messageDraft = "Beta follows the failing request"; await delivery.sendMessage(deliveryInBackground: true)
    let waitingBeta = delivery.pendingMessages.last!.id
    check(await delivery.selectConversationAgent(alpha), "Service-wide failure is checked after switching away from its request")
    try await control("/qa/message-status?value=503"); try await control("/qa/release-send"); await unavailableSend.value
    let outageAttempts = try await probe().sent
    check(!outageAttempts.contains { $0["id"]?.text == waitingBeta.uuidString.lowercased() } && delivery.pendingMessages.count == 2,
      "An account-wide 503 stops the pass before the failed conversation's next message")
    check(delivery.syncDeliveryIssue == "Synthetic queued delivery rejected" && delivery.error == nil && delivery.deliveryFailures.isEmpty,
      "Actual service unavailability stays account-wide rather than becoming an Agent rejection")
    try await control("/qa/message-status?value=200"); await delivery.flush()
    check(delivery.pendingMessages.isEmpty && delivery.syncDeliveryIssue == nil && delivery.error == nil && delivery.notice == nil,
      "A recovered account-wide delivery clears its own error and retry notice")

    check(await delivery.selectConversationAgent(beta), "Held request test opens Beta")
    try await control("/qa/hold-send?agent=" + beta)
    delivery.messageDraft = "Held Beta request"; await delivery.sendMessage(deliveryInBackground: true)
    try await waitUntil { try await probe().sendStarted }
    delivery.messageDraft = "Beta still follows its predecessor"; await delivery.sendMessage(deliveryInBackground: true)
    let heldBeta = delivery.pendingMessages.map(\.id)
    check(await delivery.selectConversationAgent(alpha), "A held Beta request permits switching to Alpha")
    delivery.messageDraft = "Alpha sent while Beta is held"; await delivery.sendMessage(deliveryInBackground: true)
    for _ in 0..<100 {
      if delivery.messages.contains(where: { $0.text == "Alpha sent while Beta is held" }) { break }
      try await Task.sleep(for: .milliseconds(10))
    }
    let independentAttempts = try await probe().sent
    let alphaAcknowledged = delivery.messages.contains { $0.text == "Alpha sent while Beta is held" }
    let betaStillQueued = delivery.pendingMessages.map(\.id) == heldBeta
    try await control("/qa/release-send")
    check(alphaAcknowledged && betaStillQueued,
      "An independent conversation acknowledges its message before the held request is released")
    check(heldBeta.count == 2 && !independentAttempts.contains { $0["id"]?.text == heldBeta[1].uuidString.lowercased() },
      "The held conversation never sends its second message ahead of its first acknowledgement")
    try await waitUntil { !delivery.syncing && delivery.pendingMessages.isEmpty }
    // Beta stays rejected on every retry. A later Beta must stay behind its head while Alpha progresses.
    delivery.syncing = true
    check(await delivery.selectConversationAgent(beta), "Independent queue test opens Beta")
    delivery.messageDraft = "Beta blocked head"; await delivery.sendMessage()
    delivery.messageDraft = "Beta dependent second"; await delivery.sendMessage()
    let betaHead = delivery.pendingMessages[0].id, betaSecond = delivery.pendingMessages[1].id
    check(await delivery.selectConversationAgent(alpha), "Independent queue test opens Alpha")
    delivery.messageDraft = "Alpha independent"; await delivery.sendMessage()
    let alphaID = delivery.pendingMessages.last!.id
    delivery.syncing = false
    try await control("/qa/beta-send-status?value=403")
    await delivery.flush()
    let frozenBeta = delivery.pendingMessages.first?.wireBody
    await delivery.flush()
    let deliveries = try await probe().sent
    check(delivery.pendingMessages.map(\.id) == [betaHead, betaSecond] && frozenBeta != nil && frozenBeta == delivery.pendingMessages.first?.wireBody,
      "Persistent Beta rejection keeps exact body and both Beta queue positions")
    check(deliveries.filter { $0["id"]?.text == alphaID.uuidString.lowercased() }.count == 1
      && !deliveries.contains { $0["id"]?.text == betaSecond.uuidString.lowercased() }
      && delivery.messages.contains { $0.id == alphaID.uuidString.lowercased() }, "Independent Alpha is acknowledged exactly once while Beta keeps FIFO")
    try await control("/qa/beta-send-status?value=200"); await delivery.flush()

    // A missing original is local to its target; the next target is still eligible.
    check(await delivery.selectConversationAgent(beta), "Missing-original test opens Beta")
    check(await delivery.stageChatMedia(original, mime: "text/plain"), "Original is staged before simulating a missing file")
    let missingFile = try await delivery.chatMediaURL(delivery.chatMedia[0])
    delivery.syncing = true; delivery.messageDraft = "Synthetic missing original"; await delivery.sendMessage()
    let missingID = delivery.pendingMessages.first!.id
    try FileManager.default.removeItem(at: missingFile)
    check(await delivery.selectConversationAgent(alpha), "Missing-original test opens Alpha")
    delivery.messageDraft = "Independent of missing Beta original"; await delivery.sendMessage()
    delivery.syncing = false; await delivery.flush()
    check(delivery.pendingMessages.map(\.id) == [missingID] && delivery.deliveryFailures[missingID] != nil
      && delivery.messages.contains { $0.text == "Independent of missing Beta original" }, "Missing Beta original retains the receipt and permits Alpha acknowledgement")
    try Data(contentsOf: original).write(to: missingFile)

    // The menu, library and empty state share this exact collection. Stale editor callbacks cannot send.
    check(await delivery.selectConversationAgent(beta), "Recovery test opens Beta")
    delivery.syncing = true; delivery.messageDraft = "Synthetic undo kept for Beta"
    check(await delivery.stageChatMedia(original, mime: "text/plain"), "Recovery test attaches an original to the unsent message")
    await delivery.sendMessage(undoWindow: 60)
    let undoID = delivery.pendingMessages.last!.id
    try await waitUntil { delivery.pendingMessages.last?.canUndo(at: .now) == true && delivery.canSwitchConversationAgent }
    let undone = await delivery.undoMessage(undoID)!
    check(delivery.recoverableCaptures.map(\.id) == [undone.id] && delivery.recoverableCaptures.first?.text == undone.text,
      "Beta recovery library exposes the actual undone message")
    check(await delivery.selectConversationAgent(alpha) && delivery.recoverableCaptures.isEmpty,
      "Switching to Alpha removes Beta's unsent words and original from recovery and its menu")
    check(delivery.recoveryRecipient(for: undone) == "Synthetic Beta", "Recovery list and editor label the immutable Beta recipient even when Alpha is current")
    delivery.updateUnsentCapture(undone.id, text: "Stale Alpha editor")
    check(!(await delivery.resendMessage(undone, text: "Stale Beta editor")) && delivery.unsentMessageDrafts.first?.text == undone.text && !delivery.pendingMessages.contains { $0.id == undone.id },
      "A stale recovery editor cannot submit while another recipient is selected")
    check(await delivery.selectConversationAgent(beta), "Return to Beta to recover its frozen draft")
    guard case .message(let recoverable) = delivery.recoverableCaptures.first else { fatalError("Missing Beta recovery row") }
    let recovered = await delivery.resendMessage(recoverable, text: "Reviewed Beta recovery")
    check(recoverable.attachments == undone.attachments && recoverable.agentID == beta && recovered,
      "Reopening Beta preserves the original and resends to the frozen recipient")
    check(delivery.pendingMessages.last?.conversationID == betaChat && delivery.pendingMessages.last?.text == "Reviewed Beta recovery", "Edited recovery journal retains the route")
    // Dismissal does not derive the settings target from the underlying Notes page.
    let pickerRoute = delivery.selectedAgentSettings
    check(pickerRoute == .agentSpace(beta) && WorkspaceSheet.identityButton(onChat: false) == .agentSpace("tormie")
      && WorkspaceSheet.identityButton(onChat: true, agentID: beta) == .agentSpace(beta), "Picker settings and direct Notes title open their distinct concrete destinations")
    delivery.pause()

    let raceRoot = root.appendingPathComponent("handoff")
    let raceDisk = WorkspaceDisk(cache: WorkspaceCache(root: raceRoot.appendingPathComponent("cache")))
    let raceFiles = ChatMediaStore(root: raceRoot.appendingPathComponent("media"))
    let handoff = WorkspaceStore(cache: raceDisk, chatFiles: raceFiles)
    handoff.serverAddress = fixture.baseURL.absoluteString; handoff.session = session
    grantSyntheticProcessing(handoff)
    handoff.state = CachedWorkspace(identity: owner, primaryConversationID: primary)
    await handoff.refreshConversationAgents()
    check(await handoff.selectConversationAgent(beta), "Account handoff opens the outgoing secondary recipient")
    handoff.messageDraft = "Outgoing Beta exact words"; handoff.referenceRecord(record)
    check(await handoff.stageChatMedia(original, mime: "text/plain"), "Outgoing composer has an original")
    let outgoingMedia = handoff.chatMedia
    handoff.analyzeChatImages = true
    let incoming = ServiceSession(user: otherUser, accessToken: "synthetic-opening")
    let nextOwner = try WorkspaceIdentity(baseURL: fixture.baseURL, userID: otherUser.id)
    let incomingMedia = try await raceFiles.stage(original, owner: nextOwner, mime: "text/plain")
    let nextDraft = ChatDraftSnapshot(owner: nextOwner, text: "Incoming exact words", reference: record.reference,
      referenceRecord: record, media: [incomingMedia], analyzeImages: true)
    try await raceFiles.save(nextDraft, revision: 0)
    let diskReady = AsyncStream<Void>.makeStream(), diskRelease = DispatchSemaphore(value: 0)
    let mediaReady = AsyncStream<Void>.makeStream(), mediaRelease = DispatchSemaphore(value: 0)
    let diskHold = Task.detached { await raceDisk.hold(ready: diskReady.continuation, release: diskRelease) }
    let mediaHold = Task.detached { await raceFiles.hold(ready: mediaReady.continuation, release: mediaRelease) }
    var diskIterator = diskReady.stream.makeAsyncIterator(), mediaIterator = mediaReady.stream.makeAsyncIterator()
    _ = await diskIterator.next(); _ = await mediaIterator.next()
    let previousGeneration = handoff.writingSessionID
    let switchingAccount = Task { try await handoff.activate(incoming) }
    try await waitUntil { handoff.writingSessionID != previousGeneration }
    check(handoff.selectedConversationAgentID == "tormie" && handoff.messageDraft.isEmpty && handoff.reference == nil
      && handoff.chatMedia.isEmpty && !handoff.analyzeChatImages && !handoff.canSendChat, "Suspended activation retires the old secondary input before its recipient can reset")
    await handoff.sendMessage()
    let stagedDuringHandoff = await handoff.stageChatMedia(original, mime: "text/plain")
    check(handoff.pendingMessages.isEmpty && !stagedDuringHandoff,
      "A Send or attachment callback during the blocked account checkpoint cannot journal under the reset recipient")
    diskRelease.signal(); await diskHold.value
    try await waitUntil { handoff.state?.identity == nextOwner }
    await handoff.refreshConversationAgents()
    // Simulate a stale platform text callback after the new cache appears but before its draft is readable.
    handoff.messageDraft = "Stale deferred editor text"
    check(!handoff.canSendChat, "Nonempty placeholder text still has no send authority while the incoming draft is loading")
    await handoff.sendMessage()
    check(handoff.pendingMessages.isEmpty, "The real send entry cannot submit a nonempty placeholder")
    check(!(await handoff.selectConversationAgent(alpha)) && !handoff.canSwitchConversationAgent,
      "Published account cannot switch its unrestored placeholder away while draft storage is held")
    await handoff.prepareChatDraft(); handoff.scheduleChatDraftSave(immediate: true)
    mediaRelease.signal(); await mediaHold.value; try await switchingAccount.value
    let outgoing = try await raceFiles.load(owner: owner, agentID: beta)
    let oldCache = try await raceDisk.load(identity: owner)
    check(outgoing?.text == "Outgoing Beta exact words" && outgoing?.reference == record.reference && outgoing?.media == outgoingMedia
      && outgoing?.analyzeImages == true && oldCache?.pendingMessages.isEmpty == true && handoff.pendingMessages.isEmpty,
      "Immutable old-owner checkpoint retains exact secondary words, original, quote and consent with no send in either account")
    check(await handoff.selectConversationAgent(alpha), "Selection opens when the new owner's draft restoration finishes")
    check(await handoff.selectConversationAgent("tormie") && handoff.messageDraft == nextDraft.text && handoff.reference == nextDraft.reference
      && handoff.referenceRecordSnapshot == record && handoff.chatMedia == [incomingMedia] && handoff.analyzeChatImages,
      "Switching away and back preserves the previously unread file's exact text, reference, original and consent")
    handoff.pause()

    let refreshDisk = WorkspaceDisk(cache: WorkspaceCache(root: root.appendingPathComponent("history-refresh")))
    let reload = WorkspaceStore(cache: refreshDisk)
    reload.serverAddress = fixture.baseURL.absoluteString; reload.session = session
    grantSyntheticProcessing(reload)
    reload.state = CachedWorkspace(identity: owner, primaryConversationID: primary)
    await reload.refreshConversationAgents()
    check(await reload.selectConversationAgent(beta), "Secondary refresh test opens Beta")
    try await control("/qa/hold-beta")
    let betaRefresh = Task { await reload.refresh() }
    try await waitUntil { try await probe().betaStarted }
    check(await reload.selectConversationAgent(alpha), "Alpha opens while Beta's background history is held")
    let readsBefore = try await probe().syncReads
    try await control("/qa/release-beta?status=403"); await betaRefresh.value
    let refreshedCache = try await refreshDisk.load(identity: owner)
    check(reload.hasLoadedWorkspace && reload.config?.auth.mode == "synthetic-loopback" && reload.error == nil && refreshedCache?.messages.contains { $0.text == "Synthetic history Tormie" } == true
      && refreshedCache?.syncCursor == "2", "A late secondary 403 leaves Alpha clear and commits successful primary history and sync cursor")
    try await waitUntil { try await probe().syncReads >= readsBefore + 2 }
    check(reload.error == nil, "Periodic synchronization continues after the failed inactive history request")
    try await control("/qa/release-beta?status=200")
    check(await reload.selectConversationAgent(beta), "Open Beta for a mixed terminal sync page")
    reload.config?.capabilities.ai = true
    try await control("/qa/mode?value=partial")
    reload.messageDraft = "Synthetic Beta terminal"; await reload.sendMessage()
    let betaRun = reload.conversationActiveRuns.first!
    check(await reload.selectConversationAgent("tormie"), "Open Tormie for its own mixed-page terminal")
    reload.messageDraft = "Synthetic primary terminal"; await reload.sendMessage()
    let primaryRun = reload.conversationActiveRuns.first!
    try await control("/qa/publish-terminal?id=" + betaRun + "&id=" + primaryRun)
    await reload.synchronize()
    check(reload.conversationTimelineRows.first { $0.id == "run:" + primaryRun }?.failure == "Tormie couldn’t finish this reply.",
      "Mixed page assigns the primary terminal error to the primary bubble")
    check(await reload.selectConversationAgent(beta) && reload.conversationTimelineRows.first { $0.id == "run:" + betaRun }?.failure == "The Agent couldn’t finish this reply.",
      "The secondary failed bubble retains its own fallback after both runs are reconciled")
    reload.pause()
    // A revoked session retires the outbox and keeps unfinished routes on disk.
    reload.config?.capabilities.ai = false; reload.syncing = true
    reload.messageDraft = "Beta detects revoked session"; await reload.sendMessage()
    reload.messageDraft = "The Beta follower cannot use a retired session"; await reload.sendMessage()
    check(await reload.selectConversationAgent(alpha), "Authentication boundary queues a second owned route")
    reload.messageDraft = "Alpha stays local after revocation"; await reload.sendMessage()
    let authIDs = reload.pendingMessages.map(\.id)
    try await control("/qa/message-status?value=401")
    reload.syncing = false; await reload.flush()
    let authCache = try await refreshDisk.load(identity: owner)
    let authAttempts = try await probe().sent
    check(reload.session == nil && authCache?.pendingMessages.map(\.id) == authIDs && authIDs.count == 3
      && !authAttempts.contains { $0["id"]?.text == authIDs[1].uuidString.lowercased() },
      "An HTTP 401 retires the session before a lane can send its next message and retains the full queue")
    let correctionStore = WorkspaceStore(cache: WorkspaceDisk(cache: WorkspaceCache(root: root.appendingPathComponent("correction-cache"))))
    correctionStore.serverAddress = fixture.baseURL.absoluteString; correctionStore.session = session
    grantSyntheticProcessing(correctionStore)
    correctionStore.state = CachedWorkspace(identity: owner, primaryConversationID: primary)
    await correctionStore.refreshConversationAgents()
    correctionStore.messageDraft = "Primary correction draft"
    check(await correctionStore.selectConversationAgent(alpha), "Reply correction starts from a separate Agent")
    correctionStore.messageDraft = "Alpha draft stays separate"
    let savedReply = ServiceMessage(id: UUID().uuidString.lowercased(), conversationID: primary, role: "assistant", text: "Synthetic prior interpretation",
      sources: [record.reference], createdAt: "2026-11-12T00:00:00Z", status: "complete")
    let replyContext = RecordReplyContext(record: record, owner: owner, sessionID: correctionStore.writingSessionID)
    check(await correctionStore.continueRecordReply(savedReply, context: replyContext, correction: "Synthetic human correction"),
      "A correction reopens its primary conversation before editing the draft")
    check(correctionStore.selectedConversationAgentID == "tormie" && correctionStore.messageDraft == "Primary correction draft\n\nSynthetic human correction",
      "The correction joins the preserved Tormie draft")
    check(await correctionStore.selectConversationAgent(alpha) && correctionStore.messageDraft == "Alpha draft stays separate",
      "The unrelated Agent draft receives no correction text")
    correctionStore.pause()
    // The Mac's presence and execution do not depend on the service's cloud AI.
    try await control("/qa/message-status?value=200")
    try await control("/qa/remote?status=online")
    let remote = WorkspaceStore(cache: WorkspaceDisk(cache: WorkspaceCache(root: root.appendingPathComponent("remote-cache"))),
      chatFiles: ChatMediaStore(root: root.appendingPathComponent("remote-media")))
    remote.serverAddress = fixture.baseURL.absoluteString; remote.session = session
    grantSyntheticProcessing(remote)
    remote.state = CachedWorkspace(identity: owner, primaryConversationID: primary)
    remote.config = ServiceConfig(auth: .init(mode: "server", providers: [:]), capabilities: .init(ai: false, voice: false, sync: true))
    remote.setChatVoiceActive(true)
    await remote.refreshConversationAgents()
    remote.messageDraft = "Primary stays here"
    check(await remote.selectConversationAgent(beta), "Registered Mac contact opens shared history")
    check(remote.selectedConversationAgentIsMac && remote.selectedAgentSettings == .agentSpace(beta) && remote.selectedConversationCanReply,
      "Mac contact uses its own availability and opens its own Agent Space")
    remote.messageDraft = "Synthetic remote unsent"
    check(remote.canSendChat && !remote.canAttachChatMedia && !remote.canRecordChatVoice,
      "Online Mac enables text while keeping media and voice capture out of remote messages")
    check(!(await remote.stageChatMedia(original, mime: "text/plain")) && remote.chatMedia.isEmpty,
      "A retained attachment callback cannot import into a Mac draft")
    remote.messageDraft = String(repeating: "中", count: 2_667)
    check(!remote.canSendChat && remote.conversationSendDisabledReason != nil,
      "Mac input rejects more than 8000 UTF-8 bytes with a visible reason")
    remote.messageDraft = "Synthetic remote unsent"
    remote.reference = SourceReference(recordID: record.id, version: record.version, quote: String(repeating: "中", count: 5_334))
    check(!remote.canSendChat && remote.conversationSendDisabledReason != nil,
      "Mac quotes reject more than 16000 UTF-8 bytes before admission")
    remote.messageDraft = String(repeating: "a", count: 8_000)
    remote.reference = SourceReference(recordID: record.id, version: record.version, quote: String(repeating: "b", count: 16_000))
    check(remote.canSendChat, "Exact Mac text and quote byte limits remain sendable")
    remote.messageDraft = "Synthetic remote unsent"
    let asset = ServiceAsset(id: "synthetic-private-media", mimeType: "image/png")
    remote.reference = SourceReference(recordID: record.id, version: record.version, quote: record.text, assets: [asset], viewingAsset: asset)
    remote.syncing = true
    await remote.sendMessage()
    let remotePending = remote.pendingMessages.last!
    check(remotePending.requestAI && remotePending.agentID == beta && remotePending.conversationID == betaChat,
      "Remote reply request stays true when cloud AI is disabled")
    check(remotePending.sources.first?.quote == record.text && remotePending.sources.first?.assets == nil
      && remotePending.sources.first?.viewingAsset == nil && remote.reference == nil,
      "Selected exact-version text is frozen without forwarding original or viewing assets")
    try await control("/qa/mode?value=waiting_for_agent")
    remote.syncing = false; await remote.flush()
    let remoteRun = remote.conversationActiveRuns.first!
    check(remote.pendingMessages.isEmpty && remote.conversationActiveRuns.contains(remoteRun),
      "Remote transport tracks a real waiting run without cloud AI or cloud tools")
    remote.messageDraft = "Mac draft stays here"
    check(await remote.selectConversationAgent("tormie") && remote.messageDraft == "Primary stays here",
      "Mac selection preserves the original primary draft")
    check(await remote.selectConversationAgent(beta) && remote.messageDraft == "Mac draft stays here",
      "Stable Mac identity restores its own independent draft")
    let resumedRemote = WorkspaceStore(cache: WorkspaceDisk(cache: WorkspaceCache(root: root.appendingPathComponent("remote-resumed-cache"))))
    resumedRemote.serverAddress = fixture.baseURL.absoluteString; resumedRemote.session = session
    grantSyntheticProcessing(resumedRemote)
    resumedRemote.state = CachedWorkspace(identity: owner, primaryConversationID: primary); resumedRemote.config = remote.config
    await resumedRemote.refreshConversationAgents()
    check(await resumedRemote.selectConversationAgent(beta) && resumedRemote.conversationActiveRuns.contains(remoteRun),
      "Reopening Mac history resumes waiting_for_agent even when chat tools are unavailable")
    resumedRemote.pause()
    try await control("/qa/remote?status=offline")
    await remote.refreshConversationAgents()
    let retainedHistory = remote.messages.map(\.id), pendingBeforeOffline = remote.pendingMessages.count
    await remote.sendMessage()
    check(remote.selectedConversationAvailability == .offline && !remote.canSendChat && remote.conversationSendDisabledReason != nil
      && remote.messages.map(\.id) == retainedHistory && remote.messageDraft == "Mac draft stays here"
      && remote.pendingMessages.count == pendingBeforeOffline,
      "Offline selected Mac keeps history and draft readable and refuses a new send")
    let openedPrimaryOffline = await remote.selectConversationAgent("tormie")
    let openedMacOffline = await remote.selectConversationAgent(beta)
    check(openedPrimaryOffline && openedMacOffline,
      "Offline contacts remain selectable for history")
    for status in ["busy", "paused", "unavailable"] {
      try await control("/qa/remote?status=" + status); await remote.refreshConversationAgents()
      check(!remote.canSendChat && remote.conversationSendDisabledReason != nil, "\(status) Mac cannot accept a second request")
    }
    remote.config?.capabilities.continuousChat = true
    try await control("/qa/remote?status=busy"); await remote.refreshConversationAgents()
    check(remote.canSendChat && remote.selectedConversationCanReply,
      "Continuous chat keeps a busy Mac's text composer available for a follow-up")
    await remote.sendMessage()
    let busyMacSend = try await probe().sent.last
    check(busyMacSend?["agent_id"]?.text == beta && busyMacSend?["accept_while_replying"] == .bool(true),
      "The follow-up to a busy Mac requests its reply through the continuous admission contract")
    remote.messageDraft = "New Mac draft"
    try await control("/qa/remote?status=offline"); await remote.refreshConversationAgents()
    check(!remote.canSendChat && !remote.selectedConversationCanReply,
      "Continuous chat still keeps an offline Mac's new draft local")
    try await control("/qa/remote?status=online")
    await remote.refreshConversationAgents()
    remote.updateConversationPresence(at: Date().addingTimeInterval(46))
    check(remote.selectedConversationAvailability == .offline && !remote.canSendChat, "A quiet foreground clock expires Mac availability")
    try await control("/qa/remote?status=online&directory=503")
    await remote.refreshConversationAgents()
    check(remote.selectedConversationAvailability == .offline && !remote.canSendChat && remote.conversationDirectoryFailed,
      "Failed directory refresh immediately grays a previously online Mac")
    remote.pause()
    try await control("/qa/remote?status=online")
    let recoveryStore = WorkspaceStore(cache: WorkspaceDisk(cache: WorkspaceCache(root: root.appendingPathComponent("remote-recovery-cache"))))
    recoveryStore.serverAddress = fixture.baseURL.absoluteString; recoveryStore.session = session
    grantSyntheticProcessing(recoveryStore)
    recoveryStore.state = CachedWorkspace(identity: owner, primaryConversationID: primary); recoveryStore.config = remote.config
    await recoveryStore.refreshConversationAgents()
    check(await recoveryStore.selectConversationAgent(beta), "Recovery admission opens the owned Mac conversation")
    recoveryStore.syncing = true; recoveryStore.messageDraft = "Small independent composer"
    let recovery = QueuedMessage(text: "Synthetic saved recovery", sources: [record.reference], requestAI: true,
      createdAt: "2026-11-12T00:00:00Z", agentID: beta, conversationID: betaChat)
    recoveryStore.state?.messageDrafts = [recovery]
    let oversizedRecoveryText = String(repeating: "x", count: 9_000)
    check(!(await recoveryStore.resendMessage(recovery, text: oversizedRecoveryText))
      && recoveryStore.pendingMessages.isEmpty && recoveryStore.unsentMessageDrafts == [recovery]
      && recoveryStore.messageRecoveryDisabledReason(recovery, text: oversizedRecoveryText) != nil,
      "Recovery validates its edited payload rather than the short composer and keeps the saved draft")
    var oversizedQuoteRecovery = recovery
    oversizedQuoteRecovery.sources = [SourceReference(recordID: record.id, version: record.version, quote: String(repeating: "q", count: 16_001))]
    recoveryStore.state?.messageDrafts = [oversizedQuoteRecovery]
    check(!(await recoveryStore.resendMessage(recovery, text: "Small recovered message"))
      && recoveryStore.pendingMessages.isEmpty && recoveryStore.unsentMessageDrafts == [oversizedQuoteRecovery]
      && recoveryStore.messageRecoveryDisabledReason(recovery, text: "Small recovered message") != nil,
      "Recovery validates the actual saved quote rather than stale editor metadata and retains it on rejection")
    var excessiveReferences = recovery
    excessiveReferences.sources = Array(repeating: record.reference, count: 21)
    recoveryStore.state?.messageDrafts = [excessiveReferences]
    check(!(await recoveryStore.resendMessage(recovery, text: "Small recovered message")) && recoveryStore.unsentMessageDrafts == [excessiveReferences],
      "Recovered Mac messages enforce the source count before queue admission")
    excessiveReferences.sources = (0..<3).map { SourceReference(recordID: "synthetic-\($0)", version: 1, quote: String(repeating: "q", count: 11_000)) }
    recoveryStore.state?.messageDrafts = [excessiveReferences]
    check(!(await recoveryStore.resendMessage(recovery, text: "Small recovered message")) && recoveryStore.unsentMessageDrafts == [excessiveReferences],
      "Recovered Mac messages enforce the combined quote byte limit")
    recoveryStore.state?.messageDrafts = [recovery]; recoveryStore.messageDraft = oversizedRecoveryText
    check(await recoveryStore.resendMessage(recovery, text: "Valid recovered message")
      && recoveryStore.unsentMessageDrafts.isEmpty && recoveryStore.pendingMessages.first?.text == "Valid recovered message"
      && recoveryStore.messageDraft == oversizedRecoveryText,
      "Valid recovery uses its own payload even when the unrelated current composer is oversized")
    recoveryStore.pause()

    let continuous = WorkspaceStore(cache: WorkspaceDisk(cache: WorkspaceCache(root: root.appendingPathComponent("continuous-chat-cache"))))
    continuous.serverAddress = fixture.baseURL.absoluteString; continuous.session = session
    continuous.state = CachedWorkspace(identity: owner, primaryConversationID: primary, sharedConversationID: primary)
    grantSyntheticProcessing(continuous)
    try await control("/qa/mode?value=partial")
    continuous.config = ServiceConfig(auth: .init(mode: "server", providers: [:]),
      capabilities: .init(ai: true, voice: false, sync: true, sharedAgentConversation: true))
    continuous.messageDraft = "Shared first message starts a reply"
    await continuous.sendMessage()
    check(continuous.conversationActiveRuns.count == 1, "Shared chat fixture has an unfinished reply")
    continuous.messageDraft = "Shared next message during a reply"
    check(!continuous.canSendChat, "A legacy shared service still waits for its current reply")
    let configJSON = #"{"auth":{"mode":"server","providers":{}},"capabilities":{"ai":true,"voice":false,"sync":true,"shared_agent_conversation":true,"continuous_chat":true}}"#
    let configDecoder = JSONDecoder()
    configDecoder.keyDecodingStrategy = .convertFromSnakeCase
    continuous.config = try configDecoder.decode(ServiceConfig.self, from: Data(configJSON.utf8))
    check(continuous.canSendChat, "Continuous chat keeps the composer sendable during an unfinished reply")
    await continuous.sendMessage()
    let sentContinuously = try await probe().sent.suffix(2)
    check(continuous.pendingMessages.isEmpty && continuous.conversationActiveRuns.count == 2
      && sentContinuously.first?["accept_while_replying"] == nil
      && sentContinuously.last?["accept_while_replying"] == .bool(true),
      "The fresh follow-up is admitted with the negotiated flag while legacy requests omit it")
    continuous.pause()

    let taskSync = WorkspaceStore(cache: WorkspaceDisk(cache: WorkspaceCache(root: root.appendingPathComponent("task-sync"))))
    taskSync.serverAddress = fixture.baseURL.absoluteString; taskSync.session = session
    taskSync.state = CachedWorkspace(identity: owner, primaryConversationID: primary)
    await taskSync.synchronize()
    check(taskSync.scheduledRunSequence(for: alpha) == 0 && taskSync.scheduledRunSequence(for: beta) == 0,
      "Conversation run events do not invalidate scheduled task history")
    try await control("/qa/publish-task-run?agent=" + alpha)
    await taskSync.synchronize()
    let alphaRunSequence = taskSync.scheduledRunSequence(for: alpha)
    check(alphaRunSequence > 0 && taskSync.state?.syncCursor == String(alphaRunSequence)
      && taskSync.scheduledRunSequence(for: beta) == 0,
      "A committed scheduled run invalidates history only for its Agent")
    try await control("/qa/publish-task-run?agent=" + beta)
    await taskSync.synchronize()
    let betaRunSequence = taskSync.scheduledRunSequence(for: beta)
    await taskSync.synchronize()
    check(taskSync.scheduledRunSequence(for: alpha) == alphaRunSequence
      && betaRunSequence > alphaRunSequence && taskSync.scheduledRunSequence(for: beta) == betaRunSequence,
      "An unrelated Agent or an empty sync page does not request history again")

    try await control("/qa/hold-primary")
    try await control("/qa/publish-task-run?agent=tormie")
    let retiredSync = Task { await taskSync.synchronize() }
    try await waitUntil { try await probe().primaryStarted }
    await taskSync.logout(revoke: false)
    try await control("/qa/release-primary"); await retiredSync.value
    check(taskSync.connectionOwnerEpoch == nil && taskSync.scheduledRunSequence(for: "tormie") == 0
      && taskSync.scheduledRunSequence(for: alpha) == 0 && taskSync.scheduledRunSequence(for: beta) == 0,
      "A delayed scheduled run cannot survive retirement of its account activation")
    delivery.pause(); store.pause(); reopened.pause()
    print("\(checks) Agent conversation controller checks, 0 failures")
  }
}
