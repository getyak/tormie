import Foundation

@main struct OnboardingTests {
 @MainActor static func main() async throws {
  var checks=0
  func check(_ value:Bool,_ text:String){checks+=1;if !value{print("FAIL \(text)");exit(1)}}
  let base=URL(string:"http://127.0.0.1:18888")!
  let owner=try WorkspaceIdentity(baseURL:base,userID:UUID()),peer=try WorkspaceIdentity(baseURL:base,userID:UUID())
  let fresh=OnboardingFixture(OnboardingProgress(version:0,status:.active,step:.welcome,firstRecordID:nil,updatedAt:nil))
  let model=ConversationOnboardingModel()
  model.bind(owner:owner,service:fresh)
  check(model.page==nil,"Account entry waits for service progress instead of flashing Records")
  await model.load(available:true)
  check(model.page==1 && model.progress?.status == .active,"A new account opens the real conversation")
  let entryModel=ConversationOnboardingModel();entryModel.bind(owner:owner,service:fresh)
  await entryModel.load(available:true,resolveEntry:false)
  check(entryModel.page==nil,"A pending explicit conversation entry waits for ownership verification before default routing")
  entryModel.choosePage(1);entryModel.resolveDefaultEntry()
  check(entryModel.page==1,"A verified explicit target takes precedence over the default route")
  model.choosePage(0);await model.load(available:true)
  check(model.page==0,"A foreground progress refresh preserves the mounted page")
  model.choosePage(1)
  check(!(await model.finish(skipped:false)),"Ordinary chat cannot complete first-record onboarding")
  check(await model.recordSaved("a77a9adf-b656-4894-8060-f56eac4c0c59"),"A confirmed original advances the guide")
  check(model.progress?.step == .connections,"An actual saved record reaches optional connections")
  check(await model.finish(skipped:false),"An acknowledged record allows completion")
  check(model.page==1,"Completing onboarding leaves the current conversation mounted")
  model.bind(owner:owner,service:fresh);await model.load(available:true)
  check(model.page==0,"A completed account starts a fresh session in Records")
  check(await model.restart(),"Settings can deliberately reopen the guide")
  check(model.page==1 && model.progress?.step == .welcome,"Restart explicitly returns to the conversation")
  check(await model.finish(skipped:true),"Skipping requires no record or integration")
  let staleService=OnboardingFixture(OnboardingProgress(version:2,status:.active,step:.finish,firstRecordID:"a77a9adf-b656-4894-8060-f56eac4c0c59",updatedAt:nil),delay:100)
  let monotonic=ConversationOnboardingModel();monotonic.bind(owner:owner,service:staleService);await monotonic.load(available:true)
  let staleRefresh=Task{await monotonic.load(available:true)}
  try await Task.sleep(for:.milliseconds(20))
  check(await monotonic.finish(skipped:false),"A completion can be acknowledged while an earlier progress GET is pending")
  await staleRefresh.value
  check(monotonic.progress?.status == .completed && monotonic.progress?.version==3,"A late older GET never reopens a completed guide or downgrades its acknowledged version")
  let delayed=OnboardingFixture(OnboardingProgress(version:0,status:.active,step:.welcome,firstRecordID:nil,updatedAt:nil),delay:150)
  model.bind(owner:owner,service:delayed)
  let old=Task{await model.load(available:true)}
  try await Task.sleep(for:.milliseconds(20))
  let established=OnboardingFixture(OnboardingProgress(version:1,status:.completed,step:.finish,firstRecordID:nil,updatedAt:nil))
  model.bind(owner:peer,service:established);await model.load(available:true);await old.value
  check(model.page==0 && model.progress?.status == .completed,"An old account’s delayed result cannot route the next owner")
  let id="A77A9ADF-B656-4894-8060-F56EAC4C0C59"
  let intent=ConversationEntryIntent(url:URL(string:"tormie://conversation?conversation_id=\(id)&message_id=\(id)")!)
  check(intent?.conversationID==id.lowercased(),"Owned conversation entry normalizes UUIDs")
  check(ConversationEntryIntent(url:URL(string:"tormie://conversation?conversation_id=other")!)==nil,"Malformed entry targets are rejected")
  check(ConversationEntryIntent(url:URL(string:"tormie://conversation?conversation_id=\(id)&token=secret")!)==nil,"Conversation entry accepts no credentials or extra authority")
  let body=try MCPConnectionWire.create(name:"Synthetic",url:"https://mcp.synthetic.invalid/mcp",authType:"bearer",token:"synthetic-secret")
  let object=try JSONSerialization.jsonObject(with:body) as! [String:Any]
  check((object["auth"] as? [String:String])?["token"]=="synthetic-secret" && object["text"]==nil,"Credentials use only the connection request, never a chat message")
  check((try? MCPConnectionWire.arguments("[]"))==nil,"A reviewed tool call requires an argument object")
  check((try? MCPConnectionWire.arguments("{\"city\":\"synthetic\"}")) != nil,"A bounded argument object can be reviewed before calling")
  let decoder=JSONDecoder();decoder.keyDecodingStrategy = .convertFromSnakeCase
  let connection=try decoder.decode(MCPConnection.self,from:Data("{\"id\":\"c1\",\"name\":\"Synthetic\",\"url\":\"https://mcp.synthetic.invalid/mcp\",\"status\":\"connected\",\"auth_type\":\"bearer\",\"tools\":[{\"name\":\"lookup\",\"description\":\"Synthetic tool\",\"inputSchema\":{\"type\":\"object\",\"properties\":{\"account_id\":{\"type\":\"string\"}}}}],\"updated_at\":\"2026-10-31\"}".utf8))
  check(connection.tools.first?.inputSchema.pretty.contains("account_id")==true,"Discovered tool schemas retain exact parameter names")
  check(!connection.tools.isEmpty && connection.isConnected,"Connected state reflects discovery")
  check(MCPConnectionWire.authorizationURL("https://evil.synthetic.invalid/start",service:base)==nil,"Authorization never opens an untrusted response URL")
  print("\(checks) onboarding and connection policy checks, 0 failures")
 }
}
actor OnboardingFixture:OnboardingService {
 var value:OnboardingProgress;let delay:Int
 init(_ value:OnboardingProgress,delay:Int=0){self.value=value;self.delay=delay}
 func onboardingProgress()async throws->OnboardingProgress{let snapshot=value;if delay>0{try await Task.sleep(for:.milliseconds(delay))};return snapshot}
 func saveOnboarding(_ update:OnboardingUpdate)async throws->OnboardingProgress {
  guard update.expectedVersion==value.version else{throw WorkspaceError.invalidResponse}
  if update.restart==true{value.status = .active;value.step = .welcome;value.firstRecordID=nil}
  else{if let step=update.step{value.step=step};if let status=update.status{value.status=status};if let id=update.firstRecordID{value.firstRecordID=id}}
  value.version+=1;return value
 }
}
