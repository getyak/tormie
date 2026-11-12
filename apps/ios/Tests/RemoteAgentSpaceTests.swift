import Foundation

private final class RemoteSpaceFixture {
 let process=Process(),pipe=Pipe();let baseURL:URL
 init()throws {
  process.executableURL=URL(fileURLWithPath:"/usr/bin/env")
  process.arguments=["python3","-u","-c",#"""
import http.server,json,urllib.parse
grant={'enabled':False,'tools':[],'scope':{'kind':'selected','refs':[]},'allow_collection_save':False,'generation':0}
version=4;name='Synthetic Mac';prompt='Acknowledged instructions';mode='queued';desired=None
class H(http.server.BaseHTTPRequestHandler):
 def log_message(self,*args):pass
 def reply(self,value):
  raw=json.dumps(value).encode();self.send_response(200);self.send_header('Content-Type','application/json');self.send_header('Content-Length',str(len(raw)));self.end_headers();self.wfile.write(raw)
 def value(self):
  return {'space':{'schema_version':1,'version':version,'updated_at':'2026-11-12T00:00:00Z','profile':{'name':name,'tagline':'Runs on My Mac','role':'','pose':'idle'},'soul':'','prompt':prompt,'memory':[],'skills':[],'links':[]},'runtime':{'configured':True,'provider':'pi','model':'synthetic','behavior_version':'remote-v1','skills_mode':'mac_managed','external_tools':False,'scheduled_tasks':False,'location':'mac','editable_fields':['profile.name','prompt']},**({'pending_update':{'id':'synthetic-command','status':mode,'expected_version':4,'created_at':'2026-11-12T00:01:00Z','updated_at':'2026-11-12T00:01:00Z'}} if desired else {})}
 def do_GET(self):
  global mode,version,name,prompt
  p=urllib.parse.urlsplit(self.path)
  if p.path=='/api/v1/qa/applied':mode='applied';version=5;name=desired['profile']['name'];prompt=desired['prompt'];return self.reply({})
  if p.path.endswith('/card-tools'):return self.reply({'grant':grant,'tools':[{'name':'tormie_notes_read','description':'Read exact versions.'}]})
  if p.path=='/api/v1/agents':return self.reply({'agents':[{'id':'tormie','name':'Tormie'}]})
  if p.path.endswith('/tasks'):return self.reply({'tasks':[]})
  return self.reply(self.value())
 def do_PATCH(self):
  global grant
  value=json.loads(self.rfile.read(int(self.headers['Content-Length'])));assert value.pop('expected_generation')==grant['generation'];grant=dict(value,generation=grant['generation']+1);self.reply({'grant':grant})
 def do_PUT(self):
  global desired
  desired=json.loads(self.rfile.read(int(self.headers['Content-Length'])));return self.reply(self.value())
s=http.server.ThreadingHTTPServer(('127.0.0.1',0),H);print(s.server_port,flush=True);s.serve_forever()
"""#]
  process.standardOutput=pipe;try process.run();var bytes=Data()
  while true {let b=pipe.fileHandleForReading.readData(ofLength:1);if b==Data([10]){break};guard !b.isEmpty else{throw WorkspaceError.invalidResponse};bytes.append(b)}
  baseURL=URL(string:"http://127.0.0.1:"+String(data:bytes,encoding:.utf8)!)!
 }
 func stop(){if process.isRunning{process.terminate();process.waitUntilExit()}}
}
@main @MainActor struct RemoteAgentSpaceTests {
 static func main()async throws {
  let fixture=try RemoteSpaceFixture();defer{fixture.stop()}
  let root=FileManager.default.temporaryDirectory.appendingPathComponent("remote-space-"+UUID().uuidString);defer{try? FileManager.default.removeItem(at:root)}
  var checks=0
  func check(_ value:Bool,_ label:String){checks+=1;if !value{print("FAIL \(label)");fixture.stop();exit(1)};print("PASS \(label)")}
  let client=try ServiceClient(baseURL:fixture.baseURL),owner=try WorkspaceIdentity(baseURL:fixture.baseURL,userID:UUID())
  let model=AgentSpaceModel(disk:AgentSpaceDisk(root:root)),id="11111111-1111-4111-8111-111111111111"
  await model.activate(owner:owner,client:client,agentID:id)
  var draft=model.document;draft.prompt="Pending synthetic instructions"
  check(await model.commit(draft),"Remote settings command can be submitted")
  check(model.dirty && model.document.prompt==draft.prompt && model.baseline.prompt=="Acknowledged instructions" && model.baseline.version==4,"Queued Mac settings remain a local draft against the acknowledged revision")
  await model.reload()
  check(model.dirty && model.document.prompt==draft.prompt && model.baseline.version==4,"Reload cannot falsely acknowledge a pending command")
  await model.activate(owner:owner,client:client,agentID:"tormie")
  await model.activate(owner:owner,client:client,agentID:id)
  check(model.document.prompt==draft.prompt && model.dirty,"Inspecting another Agent preserves this Agent's pending settings draft")
  let _:EmptyResponse=try await client.request("qa/applied")
  await model.reload()
  check(!model.dirty && model.document.prompt==draft.prompt && model.baseline.version==5,"Only Mac acknowledgement advances the clean baseline")
  let access=try await client.agentNoteAccess(agentID:id)
  check(!access.grant.enabled && access.grant.tools.isEmpty && access.grant.scope.kind=="selected","Opening note access does not grant or widen library authority")
  var permission=access.grant;permission.enabled=true;permission.tools=["tormie_notes_read"]
  let saved=try await client.saveAgentNoteAccess(permission,agentID:id,key:"synthetic-permission")
  check(saved.generation==1 && saved.scope.kind=="selected" && saved.scope.refs==[] && !saved.allowCollectionSave,"Explicit read permission keeps exact-source scope and no write grant")
  print("\(checks) Remote Agent Space checks, 0 failures")
 }
}
