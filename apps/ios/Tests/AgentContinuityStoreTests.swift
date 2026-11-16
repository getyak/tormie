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

private final class AgentContinuityFixture {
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
remote_status=None;directory_status=200;history_terminal={};shared_config=False;hold_config=False;config_started=threading.Event();config_release=threading.Event()
def run_value(run):
 r=dict(run);r['status']='running' if mode=='partial' else ('awaiting_approval' if mode=='approval' else mode);r['partial_text']='Synthetic partial '+r['agent_id']
 if mode=='approval':r['tool_requests']=[dict(id='99999999-9999-4999-8999-999999999999',connection_id='synthetic-connection',service='Synthetic service',tool='synthetic.lookup',arguments={},status='awaiting_approval')]
 if mode=='failed':r['error']={'message':'Synthetic scoped failure'}
 if mode=='complete':
  r['message_id']='answer-'+r['id']
  if not any(m['id']==r['message_id'] for m in HISTORY[r['agent_id']]):
   HISTORY['tormie'].append(dict(id=r['message_id'],conversation_id=IDS['tormie'],agent_id=r['agent_id'],agent_name=NAMES[r['agent_id']],role='assistant',text='Synthetic complete '+r['agent_id'],sources=[],created_at='2026-11-11T00:03:00Z',status='complete'))
 return r
class Handler(http.server.BaseHTTPRequestHandler):
 def log_message(self,*args):pass
 def reply(self,value,status=200):
  raw=json.dumps(value).encode();self.send_response(status);self.send_header('Content-Type','application/json');self.send_header('Content-Length',str(len(raw)));self.end_headers()
  try:self.wfile.write(raw)
  except BrokenPipeError:pass
 def do_GET(self):
  global hold_selection,hold_send,hold_primary,mode,message_status,hold_beta,beta_status,beta_send_status,sync_reads,remote_status,directory_status,shared_config,hold_config,history_terminal
  u=urllib.parse.urlsplit(self.path);q=urllib.parse.parse_qs(u.query);p=u.path
  if p=='/qa/history-terminal':
   for run_id in q.get('id',list(runs)):
    history_terminal[run_id]=q.get('status',['failed'])[0]
    if q.get('publish')==['true']:
     r=runs[run_id];HISTORY['tormie'].append(dict(id='answer-'+run_id,conversation_id=IDS['tormie'],agent_id=r['agent_id'],role='assistant',text='Synthetic recovered final reply',sources=[],created_at='2026-11-11T00:03:00Z',status='complete'))
   return self.reply({})
  if p=='/qa/config':shared_config=q.get('value',['false'])[0]=='true';return self.reply({})
  if p=='/qa/hold-config':hold_config=True;config_started.clear();config_release.clear();return self.reply({})
  if p=='/qa/release-config':hold_config=False;config_release.set();return self.reply({})
  if p=='/qa/rename':NAMES[q['agent'][0]]=q['name'][0];return self.reply({})
  if p=='/qa/remote':remote_status=q.get('status',['online'])[0];directory_status=int(q.get('directory',['200'])[0]);return self.reply({})
  if p=='/qa/hold-selection':hold_selection=True;selection.clear();selection_release.clear();return self.reply({})
  if p=='/qa/release-selection':hold_selection=False;selection_release.set();return self.reply({})
  if p=='/qa/hold-primary':hold_primary=True;primary_fetch.clear();primary_release.clear();return self.reply({})
  if p=='/qa/release-primary':hold_primary=False;primary_release.set();return self.reply({})
  if p=='/qa/hold-send':hold_send=True;send.clear();send_release.clear();return self.reply({})
  if p=='/qa/release-send':hold_send=False;send_release.set();return self.reply({})
  if p=='/qa/hold-beta':hold_beta=True;beta_status=200;beta_history.clear();beta_release.clear();return self.reply({})
  if p=='/qa/release-beta':hold_beta=False;beta_status=int(q.get('status',['200'])[0]);beta_release.set();return self.reply({})
  if p=='/qa/beta-send-status':beta_send_status=int(q['value'][0]);return self.reply({})
  if p=='/qa/publish-terminal':
   for run_id in q['id']:
    r=dict(runs[run_id],status='failed');changes.append(dict(seq=len(changes)+1,entity='run',id=run_id,operation='upsert',data=r))
   return self.reply({})
  if p=='/qa/message-status':message_status=int(q.get('value',['200'])[0]);return self.reply({})
  if p=='/qa/mode':mode=q.get('value',['partial'])[0];return self.reply({})
  if p=='/qa/state':return self.reply(dict(config_started=config_started.is_set(),beta_started=beta_history.is_set(),sync_reads=sync_reads,selection_started=selection.is_set(),send_started=send.is_set(),primary_started=primary_fetch.is_set(),sent=sent,decisions=decisions))
  if p=='/qa/publish':
   for a in [A,B]:
    m=dict(id=str(uuid.uuid4()),conversation_id=IDS[a],agent_id=a,role='assistant',text='Synthetic synced '+NAMES[a],sources=[],created_at='2026-11-11T00:04:00Z',status='complete');HISTORY[a].append(m);changes.append(dict(seq=len(changes)+1,entity='message',id=m['id'],operation='upsert',data=m))
   return self.reply({})
  if p=='/api/v1/conversation':
   if hold_selection:selection.set();selection_release.wait(10)
   return self.reply({'conversation':{'id':IDS['tormie'],'user_id':'12345678-1234-4234-8234-123456789012','title':'Shared synthetic'}})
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
   return self.reply(dict(messages=values,conversation_id=c,next_cursor=None if older or False else 'older-'+a,runs=[dict(run_value(r),status=history_terminal[r['id']],message_id='answer-'+r['id'],error={'message':'Synthetic terminal history'}) if r['id'] in history_terminal else run_value(r) for r in runs.values()]))
  if p.startswith('/api/v1/runs/'):return self.reply({'run':run_value(runs[p.split('/')[-1]])})
  if p=='/api/v1/sync':
   sync_reads+=1;cursor=int(q.get('cursor',['0'])[0]);return self.reply(dict(changes=changes[cursor:],cursor=str(len(changes)),has_more=False))
  if p=='/api/v1/config':
   if hold_config:config_started.set();config_release.wait(10)
   return self.reply(dict(auth=dict(mode='synthetic-loopback',providers={}),capabilities=dict(ai=False,voice=False,sync=True,shared_agent_conversation=shared_config)))
  if p=='/api/v1/privacy':return self.reply(dict(user_id=self.headers.get('X-Tormie-User-ID'),ai_processing=True,voice_transcription=True,disclosure=dict(version='synthetic-permission-v1',ai=dict(provider='Synthetic fixture',model='synthetic',description='Only explicit synthetic test text.'),voice=dict(provider='Synthetic fixture',model='synthetic',description='Only explicit synthetic test audio.'),terms='Synthetic local fixture; no real provider calls.',policy_url='https://tormie.com/app-privacy/')))
  if p=='/api/v1/auth/session':return self.reply({'user':{'id':'12345678-1234-4234-8234-123456789012','email':'synthetic@example.test'}})
  if p=='/api/v1/records':return self.reply(dict(records=[],total=0,next_cursor=None))
  return self.reply({'error':{'message':'Unexpected synthetic route'}},404)
 def do_POST(self):
  global decisions
  value=json.loads(self.rfile.read(int(self.headers.get('Content-Length',0))));p=urllib.parse.urlsplit(self.path).path
  if p=='/api/v1/messages':
   sent.append(value)
   if hold_send:send.set();send_release.wait(10)
   status=beta_send_status if value.get('agent_id')==B and beta_send_status!=200 else message_status
   if status!=200:return self.reply({'error':{'code':'synthetic_delivery_rejected','message':'Synthetic queued delivery rejected'}},status)
   a=value.get('agent_id','tormie');c=value.get('conversation_id',IDS[a]);m=dict(id=value['id'],conversation_id=c,agent_id=a,role='user',text=value['text'],sources=[],created_at='2026-11-11T00:02:00Z',status='complete');HISTORY['tormie'].append(m)
   run=None
   if value.get('request_ai'):
    run=dict(id=str(uuid.uuid4()),agent_id=a,agent_name=NAMES[a],status='running');runs[run['id']]=run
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

private final class SyntheticSessionPersistence:SessionPersistence {
 var value:ServiceSession?
 init(_ value:ServiceSession){self.value=value}
 func read()throws->ServiceSession?{value}
 func save(_ session:ServiceSession)throws{value=session}
 func clear()throws{value=nil}
}

@main @MainActor struct AgentContinuityStoreTests {
 static func main() async throws {
  let fixture=try AgentContinuityFixture();defer{fixture.stop()}
  var checks=0
  func check(_ value:Bool,_ label:String){checks+=1;if !value{print("FAIL \(label)");fixture.stop();exit(1)};print("PASS \(label)")}
  check(WorkspaceSheet.identityButton(onChat:true) == .agentSpace("tormie"),"Chat avatar opens Agent Space directly")
  let root=FileManager.default.temporaryDirectory.appendingPathComponent("continuity-"+UUID().uuidString);defer{try? FileManager.default.removeItem(at:root)}
  let user=ServiceUser(id:UUID(uuidString:"12345678-1234-4234-8234-123456789012")!,email:"synthetic@example.test")
  let owner=try WorkspaceIdentity(baseURL:fixture.baseURL,userID:user.id)
  let store=WorkspaceStore(cache:WorkspaceDisk(cache:WorkspaceCache(root:root.appendingPathComponent("cache"))),chatFiles:ChatMediaStore(root:root.appendingPathComponent("media")))
  store.serverAddress=fixture.baseURL.absoluteString;store.session=ServiceSession(user:user,accessToken:"synthetic-only")
  grantSyntheticProcessing(store)
  let primary="44444444-4444-4444-8444-444444444444",alpha="11111111-1111-4111-8111-111111111111",beta="22222222-2222-4222-8222-222222222222"
  store.state=CachedWorkspace(identity:owner,primaryConversationID:primary)
  let decoder=JSONDecoder();decoder.keyDecodingStrategy = .convertFromSnakeCase
  store.config=try decoder.decode(ServiceConfig.self,from:Data(#"{"auth":{"mode":"server","providers":{}},"capabilities":{"ai":true,"voice":false,"sync":true,"chat_tools":true,"shared_agent_conversation":true}}"#.utf8))
  await store.refreshConversationAgents()
  store.messageDraft="  Same unsent draft 中文\n"
  let record=ServiceRecord(id:"synthetic-note",text:"Synthetic exact version",kind:"text",capturedAt:"2026-11-12T00:00:00Z",version:3)
  store.referenceRecord(record)
  let key=store.conversationPresentationKey,refRevision=store.referenceSelectionRevision
  check(await store.selectConversationAgent(alpha),"Continue selects an owned responder")
  check(store.messageDraft=="  Same unsent draft 中文\n" && store.reference==record.reference && store.referenceRecordSnapshot==record,"Responder switch retains exact draft and source version")
  check(store.conversationPresentationKey==key && store.referenceSelectionRevision==refRevision,"Responder switch preserves mounted timeline and reference context")
  check(store.state?.primaryConversationID==primary && store.state?.agentChats?[alpha]==nil,"Shared conversation never adopts or merges legacy Agent history")
  check(await store.selectConversationAgent(beta),"A second responder continues the same conversation")
  check(store.messageDraft=="  Same unsent draft 中文\n" && store.reference==record.reference,"Repeated switching retains the draft")
  store.reference=nil;store.messageDraft="Synthetic turn for Beta"
  await store.sendMessage()
  check(store.conversationActiveRuns.count==1,"Sent responder's active run stays in shared timeline")
  let run=store.conversationActiveRuns.first!
  check(await store.selectConversationAgent(alpha),"Next responder may change while a reply is active")
  check(store.conversationActiveRuns.contains(run),"Switching next responder cannot hide or reassign the in-flight reply")
  let _=try await URLSession.shared.data(from:URL(string:"qa/rename?agent="+beta+"&name=Renamed%20Beta",relativeTo:fixture.baseURL)!)
  await store.refreshConversationAgents()
  check(store.runAuthor(run)=="Synthetic Beta","An active reply retains its frozen author name after responder selection and directory rename")
  store.messageDraft="Next synthetic turn"
  check(!store.canSendChat,"A shared conversation serializes another send behind the active reply")
  let data=try await URLSession.shared.data(from:fixture.baseURL.appendingPathComponent("qa/state")).0
  let object=try JSONSerialization.jsonObject(with:data) as! [String:Any]
  let sent=(object["sent"] as! [[String:Any]])
  check(sent.count==1 && sent[0]["agent_id"] as? String==beta && sent[0]["conversation_id"] as? String==primary,"Outbox freezes Beta and the stable shared conversation")
  let recovered=QueuedMessage(text:"Recovered synthetic next turn",sources:[],requestAI:true,createdAt:"2026-11-12T00:00:00Z",agentID:alpha,conversationID:primary)
  store.state?.pendingMessages.append(recovered)
  await store.flush()
  let serializedData=try await URLSession.shared.data(from:fixture.baseURL.appendingPathComponent("qa/state")).0
  let serialized=try JSONSerialization.jsonObject(with:serializedData) as! [String:Any]
  check((serialized["sent"] as! [[String:Any]]).count==1 && store.pendingMessages.contains(where:{$0.id==recovered.id}),"Recovered outbox work waits behind the frozen shared-conversation reply")
  // The history endpoint can learn a terminal result before the run poll does.
  let _=try await URLSession.shared.data(from:fixture.baseURL.appendingPathComponent("qa/history-terminal"))
  await store.refresh()
  check(!store.conversationActiveRuns.contains(run),"Terminal history releases a stale active run immediately")
  check(store.replyErrors[run]=="Synthetic terminal history","Terminal history preserves a visible failed reply")
  await store.flush()
  check(!store.pendingMessages.contains(where:{$0.id==recovered.id}) && store.messages.contains(where:{$0.id==recovered.id.uuidString.lowercased()}),"The queued next message resumes after history reports failure")
  let finishing=store.conversationActiveRuns.first!
  store.runDrafts[finishing]="Synthetic visible partial before final history"
  let terminalURL=URL(string:"qa/history-terminal?id="+finishing+"&status=complete",relativeTo:fixture.baseURL)!
  let _=try await URLSession.shared.data(from:terminalURL)
  await store.refresh()
  check(!store.conversationActiveRuns.contains(finishing) && store.runDrafts[finishing]=="Synthetic visible partial before final history",
    "A completed run retains its visible partial until the final assistant message is available")
  let _=try await URLSession.shared.data(from:URL(string:terminalURL.absoluteString+"&publish=true")!)
  await store.refresh()
  check(store.runDrafts[finishing]==nil && store.conversationTimelineRows.first(where:{$0.id=="run:"+finishing})?.message?.id=="answer-"+finishing,
    "The recovered final message replaces its partial in the same timeline row")
  let authored=try decoder.decode(ServiceMessage.self,from:Data(#"{"id":"88888888-8888-4888-8888-888888888888","conversation_id":"44444444-4444-4444-8444-444444444444","role":"assistant","text":"Synthetic authored reply","agent_id":"22222222-2222-4222-8222-222222222222","agent_name":"Original Beta","created_at":"2026-11-12T00:00:00Z","status":"complete"}"#.utf8))
  store.state?.messages.append(authored)
  check(store.messages.contains(where:{$0.id==authored.id}),"Shared history admits a reply authored by a different responder")
  check(store.prepareReply(messageID:authored.id,owner:owner) && ChatReplyText.split(store.messageDraft)?.author=="Original Beta","Quoting an earlier reply retains its actual author after a switch")
  await store.prepareChatDraft()
  let reopened=WorkspaceStore(cache:WorkspaceDisk(cache:WorkspaceCache(root:root.appendingPathComponent("reopen-cache"))),chatFiles:ChatMediaStore(root:root.appendingPathComponent("media")))
  reopened.serverAddress=fixture.baseURL.absoluteString;reopened.session=store.session;reopened.config=store.config;reopened.state=store.state
  grantSyntheticProcessing(reopened)
  await reopened.refreshConversationAgents()
  check(await reopened.selectConversationAgent(beta),"Responder selection restores independently of a shared draft")
  await reopened.restoreChatDraft()
  check(reopened.messageDraft==store.messageDraft,"Reopening the shared conversation restores the same device-local draft")
  let previous=AgentPreviousConversationModel()
  let sharedDraft=store.messageDraft,sharedMessages=store.messages.map(\.id),sharedKey=store.conversationPresentationKey
  await previous.activate(owner:owner,client:store.client,agentID:alpha,sharedConversationID:primary)
  check(previous.conversationID=="55555555-5555-4555-8555-555555555555" && !previous.messages.isEmpty,"Previous conversation opens the explicit legacy Agent route read-only")
  await previous.loadEarlier()
  check(previous.messages.contains(where:{$0.id=="older-"+alpha}) && previous.nextCursor==nil,"Previous conversation paginates its own earlier messages")
  check(store.messageDraft==sharedDraft && store.messages.map(\.id)==sharedMessages && store.conversationPresentationKey==sharedKey,"Reading legacy history leaves the shared draft, timeline and sources mounted")
  await previous.activate(owner:owner,client:store.client,agentID:"tormie",sharedConversationID:primary)
  check(previous.messages.isEmpty,"The shared primary is never relabeled as an older Agent history")
  let migrationMedia=ChatMediaStore(root:root.appendingPathComponent("migration-media"))
  try await migrationMedia.save(ChatDraftSnapshot(owner:owner,text:"Saved primary draft",reference:record.reference),revision:1)
  let migration=WorkspaceStore(cache:WorkspaceDisk(cache:WorkspaceCache(root:root.appendingPathComponent("migration-cache"))),chatFiles:migrationMedia)
  migration.serverAddress=fixture.baseURL.absoluteString;migration.session=store.session;migration.state=CachedWorkspace(identity:owner,primaryConversationID:primary)
  grantSyntheticProcessing(migration)
  migration.config=ServiceConfig(auth:.init(mode:"server",providers:[:]),capabilities:.init(ai:true,voice:false,sync:true))
  await migration.refreshConversationAgents();check(await migration.selectConversationAgent(alpha),"Migration starts in a real legacy Agent conversation")
  migration.messageDraft="Legacy Alpha draft";await migration.prepareChatDraft();migration.config=store.config
  check(await migration.selectConversationAgent(beta),"Explicit Continue adopts the shared primary after capability upgrade")
  check(migration.messageDraft=="Saved primary draft" && migration.reference==record.reference,"First shared adoption restores the primary draft without merging a legacy Agent draft")
  check(try await migrationMedia.load(owner:owner,agentID:alpha)?.text=="Legacy Alpha draft","The earlier Agent draft remains preserved under its own legacy identity")
  migration.pause()
  // Exercise configure's actual cold session/cache restoration order. The
  // capability response is deliberately held until the first draft is visible.
  let coldCache=WorkspaceCache(root:root.appendingPathComponent("cold-cache"))
  let coldMedia=ChatMediaStore(root:root.appendingPathComponent("cold-media"))
  var coldState=CachedWorkspace(identity:owner,primaryConversationID:primary,sharedConversationID:primary)
  coldState.selectedConversationAgentID=alpha
  coldState.agentChats=[alpha:CachedAgentConversation(conversationID:"55555555-5555-4555-8555-555555555555",agentName:"Synthetic Alpha",agentIdentity:AgentIdentity(id:alpha,name:"Synthetic Alpha"))]
  try coldCache.save(coldState)
  try await coldMedia.save(ChatDraftSnapshot(owner:owner,text:"Exact cold shared draft",reference:record.reference,agentID:"conversation:"+primary),revision:1)
  try await coldMedia.save(ChatDraftSnapshot(owner:owner,text:"Separate legacy Alpha draft",agentID:alpha),revision:1)
  let vault=SyntheticSessionPersistence(ServiceSession(user:user,accessToken:"synthetic-cold-session",verifiedEmail:"synthetic@example.test"))
  let cold=WorkspaceStore(cache:WorkspaceDisk(cache:coldCache),chatFiles:coldMedia,sessionVault:{_ in vault})
  cold.serverAddress=fixture.baseURL.absoluteString
  check(cold.config==nil && cold.session==nil,"Cold configure starts without injected configuration or session")
  let _=try await URLSession.shared.data(from:URL(string:"qa/config?value=true",relativeTo:fixture.baseURL)!)
  let _=try await URLSession.shared.data(from:fixture.baseURL.appendingPathComponent("qa/hold-config"))
  let configuring=Task{await cold.configure()}
  for _ in 0..<200 {
   let probe=try await URLSession.shared.data(from:fixture.baseURL.appendingPathComponent("qa/state")).0
   if (try JSONSerialization.jsonObject(with:probe) as! [String:Any])["config_started"] as? Bool == true {break}
   try await Task.sleep(for:.milliseconds(10))
  }
  check(cold.config==nil && cold.messageDraft=="Exact cold shared draft" && cold.reference==record.reference,"Cold configure restores the cached shared draft before service configuration arrives")
  check(!cold.canSendChat,"A cached shared conversation cannot send before its capability is confirmed")
  cold.messageDraft="Edited while capability loads";await cold.prepareChatDraft()
  let _=try await URLSession.shared.data(from:fixture.baseURL.appendingPathComponent("qa/release-config"))
  await configuring.value;cold.pause()
  check(cold.config?.capabilities.sharedAgentConversation==true && cold.messageDraft=="Edited while capability loads" && cold.reference==record.reference,"Capability discovery preserves edits made to the restored shared draft")
  check(try await coldMedia.load(owner:owner,agentID:"conversation:"+primary)?.text=="Edited while capability loads","The first cold-start edit writes only the shared draft")
  check(try await coldMedia.load(owner:owner,agentID:alpha)?.text=="Separate legacy Alpha draft","Cold restoration never reads or overwrites the selected Agent's legacy draft")
  cold.config=ServiceConfig(auth:.init(mode:"server",providers:[:]),capabilities:.init(ai:false,voice:false,sync:true))
  let downgradedSelection=await cold.selectConversationAgent(beta)
  check(!cold.canSendChat && !downgradedSelection && cold.messageDraft=="Edited while capability loads","A service downgrade keeps the shared draft and denies implicit legacy routing")
  let downgradeQueue=QueuedMessage(text:"Frozen queued shared message",sources:[],requestAI:false,createdAt:"2026-11-12T00:00:00Z",agentID:alpha,conversationID:primary)
  let downgradeDelivery=WorkspaceStore(cache:WorkspaceDisk(cache:WorkspaceCache(root:root.appendingPathComponent("downgrade-outbox"))),sessionVault:{_ in vault})
  downgradeDelivery.serverAddress=fixture.baseURL.absoluteString;downgradeDelivery.session=cold.session;downgradeDelivery.config=cold.config
  downgradeDelivery.state=CachedWorkspace(identity:owner,primaryConversationID:primary,sharedConversationID:primary,pendingMessages:[downgradeQueue])
  await downgradeDelivery.flush()
  let downgradeProbe=try await URLSession.shared.data(from:fixture.baseURL.appendingPathComponent("qa/state")).0
  let downgradeSent=(try JSONSerialization.jsonObject(with:downgradeProbe) as! [String:Any])["sent"] as! [[String:Any]]
  check(downgradeDelivery.pendingMessages.contains(where:{$0.id==downgradeQueue.id}) && !downgradeSent.contains(where:{$0["id"] as? String==downgradeQueue.id.uuidString.lowercased()}),"A downgraded service cannot dispatch a frozen shared outbox item through legacy routing")
  let primaryColdCache=WorkspaceCache(root:root.appendingPathComponent("primary-cold-cache"))
  let primaryColdMedia=ChatMediaStore(root:root.appendingPathComponent("primary-cold-media"))
  var primaryColdState=CachedWorkspace(identity:owner,primaryConversationID:primary,sharedConversationID:primary);primaryColdState.selectedConversationAgentID="tormie"
  try primaryColdCache.save(primaryColdState)
  try await primaryColdMedia.save(ChatDraftSnapshot(owner:owner,text:"Shared draft for Tormie",agentID:"conversation:"+primary),revision:1)
  try await primaryColdMedia.save(ChatDraftSnapshot(owner:owner,text:"Separate legacy Tormie draft"),revision:1)
  let primaryCold=WorkspaceStore(cache:WorkspaceDisk(cache:primaryColdCache),chatFiles:primaryColdMedia,sessionVault:{_ in vault});primaryCold.serverAddress=fixture.baseURL.absoluteString
  await primaryCold.configure();primaryCold.pause()
  check(primaryCold.messageDraft=="Shared draft for Tormie" && primaryCold.selectedConversationAgentID=="tormie","Cold configure with Tormie selected also restores the shared conversation draft")
  check(try await primaryColdMedia.load(owner:owner,agentID:"tormie")?.text=="Separate legacy Tormie draft","Cold Tormie restoration keeps the earlier primary draft separate")
  let stale=WorkspaceStore(cache:WorkspaceDisk(cache:WorkspaceCache(root:root.appendingPathComponent("stale"))))
  stale.serverAddress=fixture.baseURL.absoluteString;stale.session=store.session;stale.config=store.config;stale.state=CachedWorkspace(identity:owner,primaryConversationID:primary)
  grantSyntheticProcessing(stale)
  await stale.refreshConversationAgents()
  let _=try await URLSession.shared.data(from:fixture.baseURL.appendingPathComponent("qa/hold-selection"))
  let selection=Task{await stale.selectConversationAgent(alpha)}
  for _ in 0..<100 {
   let probe=try await URLSession.shared.data(from:fixture.baseURL.appendingPathComponent("qa/state")).0
   if (try JSONSerialization.jsonObject(with:probe) as! [String:Any])["selection_started"] as? Bool == true {break}
   try await Task.sleep(for:.milliseconds(10))
  }
  await stale.logout(revoke:false)
  let _=try await URLSession.shared.data(from:fixture.baseURL.appendingPathComponent("qa/release-selection"))
  check(!(await selection.value) && stale.session==nil && stale.state==nil,"Delayed shared routing cannot publish after account authority changes")
  store.pause();reopened.pause()
  print("\(checks) Agent continuity checks, 0 failures")
 }
}
