import Foundation

@main struct OnboardingServiceTests {
 @MainActor static func main()async throws {
  var checks=0
  func check(_ value:Bool,_ text:String){checks+=1;if !value{print("FAIL \(text)");exit(1)}}
  let base=URL(string:CommandLine.arguments[1])!
  let unauthenticated=try ServiceClient(baseURL:base)
  let auth=try await unauthenticated.signIn(email:"native-\(UUID().uuidString)@synthetic.invalid",password:"synthetic-only-pass",register:true)
  let client=try ServiceClient(baseURL:base,token:auth.accessToken)
  let owner=try WorkspaceIdentity(baseURL:base,userID:auth.user!.id)
  let config=try await client.config()
  check(config.capabilities.onboarding==true && config.capabilities.mcpConnections==true,"The actual service advertises onboarding and remote connection capabilities")
  let model=ConversationOnboardingModel();model.bind(owner:owner,service:client);await model.load(available:true)
  check(model.progress?.version==0 && model.page==1,"A newly registered native account receives initial Chat progress over HTTP")
  guard var mode = model.progress?.proactive else { fatalError("Proactive Mode unavailable") }
  check(mode.enabled && !mode.configured,"The first visit shows the default, without granting AI processing")
  check(mode.start.isEmpty && mode.end.isEmpty,"No availability is assumed on first use")
  mode.enabled=false
  await model.setProactive(mode)
  let otherSession = try await client.onboardingProgress()
  check(otherSession.proactive?.enabled == false && otherSession.proactive?.configured == true,"Another client sees the same opt-out")
  mode.enabled=true
  mode.start="22:15"
  mode.end="01:30"
  await model.setProactive(mode)
  let reloaded = try await client.onboardingProgress()
  check(reloaded.proactive?.start == "22:15" && reloaded.proactive?.end == "01:30","A window can cross midnight")
  model.choosePage(0)
  model.receivedUpdate("2026-12-16T12:30:00.000Z")
  check(model.hasProactiveUpdate,"An Agent delivery is visible regardless of preferred hours")
  model.choosePage(1)
  model.choosePage(0)
  model.receivedUpdate("2026-12-16T12:30:00.000Z")
  check(!model.hasProactiveUpdate,"Replaying a seen receipt keeps the indicator clear")
  model.choosePage(1)
  _=try await client.send(text:"A synthetic onboarding question.",sources:[],requestAI:false,id:UUID())
  check(try await client.records().total==0,"An ordinary question never silently creates an original")
  let original=try await client.create(QueuedCapture(text:"A synthetic first original.",createdAt:"2026-10-31T10:00:00Z"))
  check(await model.recordSaved(original.record.id),"Only an acknowledged owned original advances native progress")
  check(model.progress?.firstRecordID==original.record.id && model.progress?.step == .connections,"The service round trip preserves the exact first-record identity")
  let edited=try await client.edit(original.record,text:"A later edit to the synthetic original.")
  let exact=try await client.record(original.record.id,version:1)
  check(edited.record.version==2 && exact.record.version==1 && exact.record.text==original.record.text,
    "A later edit cannot replace the exact source behind the first-record suggestion")
  check(await model.finish(skipped:false) && model.page==1,"Service completion keeps the native live page in Chat")
  model.bind(owner:owner,service:client);await model.load(available:true)
  check(model.page==0 && model.progress?.status == .completed,"A new native session respects durable completion")
  struct Info:Decodable,Sendable{var remoteUrl:String;var calls:Int}
  let info:Info=try await client.request("__fixture_info")
  // A loopback endpoint is allowed only by this explicitly test-owned server.
  let body=try client.json(["name":"Synthetic native service","url":info.remoteUrl,"auth":["type":"none"]])
  let response=try await client.createConnection(agentID:"tormie",body:body,key:UUID().uuidString)
  check(response.connection.isConnected && response.connection.tools.first?.name=="echo","Native decoding reflects tools discovered from an actual local MCP server")
  let connectionModel=AgentConnectionsModel();await connectionModel.activate(owner:owner,client:client,agentID:"tormie")
  let before:Info=try await client.request("__fixture_info")
  check(before.calls==info.calls,"Adding and opening a connection never runs its tools")
  let result=await connectionModel.call(connectionID:response.connection.id,tool:response.connection.tools[0],arguments:"{\"value\":\"synthetic native result\"}")
  check(result?.pretty.contains("synthetic native result")==true,"A deliberately requested native tool call returns the real remote result")
  let _:EmptyResponse=try await client.request("__fixture_drop_next_call",method:"POST",body:Data("{}".utf8))
  let lost=await connectionModel.call(connectionID:response.connection.id,tool:response.connection.tools[0],arguments:"{\"value\":\"unconfirmed synthetic action\"}")
  check(lost==nil,"A lost response remains an unconfirmed result")
  _=await connectionModel.call(connectionID:response.connection.id,tool:response.connection.tools[0],arguments:"{\"value\":\"unconfirmed synthetic action\"}")
  let afterRetry:Info=try await client.request("__fixture_info")
  check(afterRetry.calls==info.calls+2,"Repeating an unconfirmed reviewed call reuses its identity and cannot perform a second remote action")
  let peerAuth=try await unauthenticated.signIn(email:"peer-\(UUID().uuidString)@synthetic.invalid",password:"synthetic-only-pass",register:true)
  let peerClient=try ServiceClient(baseURL:base,token:peerAuth.accessToken),peer=try WorkspaceIdentity(baseURL:base,userID:peerAuth.user!.id)
  await connectionModel.activate(owner:peer,client:peerClient,agentID:"tormie")
  check(connectionModel.connections.isEmpty,"Switching accounts cannot inherit remote tools or grants")
  await connectionModel.activate(owner:owner,client:client,agentID:"tormie")
  await connectionModel.disconnect(response.connection)
  check(connectionModel.connections.first?.status=="disconnected" && connectionModel.connections.first?.tools.isEmpty==true,"Disconnect clears usable tools after real service confirmation")
  struct Discussion:Decodable,Sendable{let recordId:String}
  let note:Discussion=try await client.request("__fixture_discussion",method:"POST",body:Data("{}".utf8))
  let synced=try await client.sync(cursor:"0")
  check(synced.changes.contains { $0.run?.proactiveRecordID==note.recordId },"Sync locates the trigger without guessing from citations")
  let results=try await client.recordFeedbackWork([note.recordId])
  guard let work=results.first,let thread=work.conversationID else { fatalError("Missing note discussion") }
  let page=try await client.discussionPage(work)
  check(page.messages.first?.text=="Synthetic note connection." && page.runs.first?.kind=="scheduled","Automatic responses open the exact note discussion")
  var stale=work
  stale.version+=1
  check(!page.matches(stale),"Reject a different version of the same note")
  let key=UUID()
  let frozen=try client.messageBody(text:"Continue here",sources:[],requestAI:true,id:key,agentID:"tormie",
    conversationID:thread,noteCreateReview:true,contextRevision:page.conversation.contextRevision)
  let sent=try await client.send(text:"Continue here",sources:[],requestAI:true,id:key,frozenBody:frozen)
  check(sent.message.conversationID==thread && sent.run?.kind=="conversation","Continue through the interactive tool-enabled path in the same thread")
  let fresh = try await client.create(QueuedCapture(text:"Synthetic blue notebook.",createdAt:"2026-10-31T12:00:00Z")).record
  let empty = try await client.discussionBinding(fresh, shared:true)
  check(empty.conversation == nil && empty.messageCount == 0,"Opening a note creates no discussion or turn")
  func post(_ binding: NoteDiscussionBinding, insight: Bool) async throws -> SendResponse {
    let id = UUID(), label = insight ? "Insight" : "What color?"
    let body = try client.discussionBody(binding,text:label,id:id,insight:insight,imageTools:false,noteCreateReview:true)
    let receipt = try await client.send(text:label,sources:[],requestAI:true,id:id,frozenBody:body)
    let replay = try await client.send(text:label,sources:[],requestAI:true,id:id,frozenBody:body)
    check(receipt.message.id == replay.message.id && receipt.run?.id == replay.run?.id,"Replay does not duplicate work")
    if let runID = receipt.run?.id {
      while ["pending","running"].contains(try await client.run(runID).status) { try await Task.sleep(for:.milliseconds(50)) }
    }
    return receipt
  }
  let initial = try await post(empty, insight:true)
  let opened = try await client.discussionBinding(fresh, shared:true)
  guard let bound = opened.conversation else { fatalError("Missing Insight thread") }
  check(initial.message.conversationID == bound.id && opened.messageCount > 0,"Insight creates the card thread")
  let loaded = try await client.discussionPage(bound)
  check(loaded.messages.contains { $0.id == initial.message.id },"Opening Chat loads the Insight turn")
  let more = try await post(opened, insight:true)
  let question = try await post(try await client.discussionBinding(fresh, shared:true), insight:false)
  check(more.message.conversationID == bound.id && question.message.conversationID == bound.id,"Another Insight and a question stay together")
  let manual = try await post(try await client.discussionBinding(edited.record, shared:true), insight:false)
  let reopened = try await client.discussionBinding(edited.record, shared:true)
  check(manual.message.conversationID == reopened.conversation?.id && reopened.anchor.version == 2,"A manual first turn retains the cited version")
  print("\(checks) native onboarding and MCP HTTP checks, 0 failures")
 }
}
