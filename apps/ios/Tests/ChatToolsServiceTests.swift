import Foundation
@main struct ChatToolsServiceTests {
 @MainActor static func main()async throws {
  var checks=0
  func check(_ value:Bool,_ label:String){checks+=1;if !value{print("FAIL \(label)");exit(1)}}
  let base=URL(string:CommandLine.arguments[1])!,root=FileManager.default.temporaryDirectory.appendingPathComponent("native-tools-"+UUID().uuidString)
  defer{try? FileManager.default.removeItem(at:root)}
  let publicClient=try ServiceClient(baseURL:base)
  let auth=try await publicClient.signIn(email:"native-tools-\(UUID().uuidString)@synthetic.invalid",password:"synthetic-password",register:true)
  let client=try ServiceClient(baseURL:base,token:auth.accessToken,expectedUserID:auth.user!.id)
  let privacy=try await client.processingPrivacy()
  _=try await client.updateProcessingPrivacy(ai:true,voice:false,disclosureVersion:privacy.disclosure.version)
  struct Info:Decodable,Sendable{var remoteUrl:String;var calls:Int}
  let info:Info=try await client.request("__fixture_info")
  let body=try client.json(["name":"Synthetic native counter","url":info.remoteUrl,"auth":["type":"none"]])
  let connection=try await client.createConnection(agentID:"tormie",body:body,key:UUID().uuidString)
  check(connection.connection.isEnabled,"Connection starts enabled, with ask-before-call policy")
  let connectionModel=AgentConnectionsModel()
  await connectionModel.activate(owner:try WorkspaceIdentity(baseURL:base,userID:auth.user!.id),client:client,agentID:"tormie")
  check(!connectionModel.presets.isEmpty,"Native connection settings load common service presets")
  check(await connectionModel.policy(connection.connection,enabled:false,tools:["counter_add"]),"Native policy writes exact explicit named grants")
  check(connectionModel.connections.first?.isEnabled==false && connectionModel.connections.first?.autoApprovedTools==["counter_add"],"Disablement and auto-grant have independent service-backed state")
  check(await connectionModel.policy(connection.connection,enabled:true,tools:[]),"Restore ask-before-call before interactive test")
  let config=try await client.config();check(config.capabilities.chatTools==true,"Live service advertises chat MCP separately")
  let store=WorkspaceStore(cache:WorkspaceDisk(cache:WorkspaceCache(root:root)))
  store.serverAddress=base.absoluteString;store.config=config
  try await store.activate(ServiceSession(user:auth.user!,accessToken:auth.accessToken!))
  let sent=try await client.send(text:"Add seven to the synthetic counter.",sources:[],requestAI:true,id:UUID())
  let runID=sent.run!.id!
  var pending=sent.run!
  for _ in 0..<200{pending=try await client.run(runID);if pending.status=="awaiting_approval"{break};try await Task.sleep(for:.milliseconds(25))}
  check(pending.status=="awaiting_approval","Native HTTP reaches a durable approval after model discovery")
  let before:Info=try await client.request("__fixture_info");check(before.calls==0,"Discovery and waiting do not execute an external tool")
  await store.refresh()
  let requestID=store.toolRuns[runID]!.toolRequests![0].id
  store.recordDraft="Synthetic unsaved original.";store.messageDraft="Synthetic unsent message."
  await store.decideTool(runID:runID,requestID:requestID,approved:true)
  for _ in 0..<100{await store.refresh();if store.toolRuns[runID]?.status=="complete"{break};try await Task.sleep(for:.milliseconds(25))}
  check(store.toolRuns[runID]?.toolRequests?.first?.status=="complete","Native model receives the actual MCP result after explicit approval")
  let after:Info=try await client.request("__fixture_info");check(after.calls==1,"Consent dispatched exactly one local MCP call")
  check(store.recordDraft=="Synthetic unsaved original." && store.messageDraft=="Synthetic unsent message.","Approval and refresh preserve both native drafts")
  check(store.messages.filter{$0.role=="user"}.count==1 && store.records.isEmpty,"Tool events do not invent human messages or originals")
  let second=try await client.send(text:"A second synthetic request.",sources:[],requestAI:true,id:UUID())
  let secondID=second.run!.id!
  var next=second.run!
  for _ in 0..<200{next=try await client.run(secondID);if next.status=="awaiting_approval"{break};try await Task.sleep(for:.milliseconds(25))}
  await store.refresh();await store.decideTool(runID:secondID,requestID:next.toolRequests![0].id,approved:false)
  for _ in 0..<100{await store.refresh();if store.toolRuns[secondID]?.status=="complete"{break};try await Task.sleep(for:.milliseconds(25))}
  let denied:Info=try await client.request("__fixture_info");check(denied.calls==1 && store.toolRuns[secondID]?.toolRequests?.first?.status=="denied","Native denial resumes the reply without dispatch")
  await store.decideTool(runID:runID,requestID:requestID,approved:true)
  let stale:Info=try await client.request("__fixture_info");check(stale.calls==1,"A stale native approval cannot run a completed request again")
  let peer=try await publicClient.signIn(email:"native-tools-peer-\(UUID().uuidString)@synthetic.invalid",password:"synthetic-password",register:true)
  let peerClient=try ServiceClient(baseURL:base,token:peer.accessToken)
  do{_=try await peerClient.decideTool(runID:runID,requestID:requestID,approved:true,key:UUID().uuidString);check(false,"Another owner must not approve a tool")}catch{check(true,"Another owner cannot approve a tool")}
  try await store.activate(ServiceSession(user:peer.user!,accessToken:peer.accessToken!))
  check(store.toolRuns.isEmpty && store.toolDecisionBusy.isEmpty && store.messageDraft.isEmpty,"Switching accounts removes old tool events and decisions")
  await store.logout()
  print("\(checks) native real MCP chat checks, 0 failures")
 }
}
