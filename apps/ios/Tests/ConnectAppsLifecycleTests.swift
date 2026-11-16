import Foundation

@main struct ConnectAppsLifecycleTests {
 @MainActor static func main()async throws {
  var checks=0,failures=0
  func check(_ value:Bool,_ label:String){checks+=1;if !value{failures+=1;print("FAIL \(label)")}}
  let base=URL(string:CommandLine.arguments[1])!
  let owner=try WorkspaceIdentity(baseURL:base,userID:UUID()),peer=try WorkspaceIdentity(baseURL:base,userID:UUID())
  let client=try ServiceClient(baseURL:base,token:"tms_synthetic-owner")
  let peerClient=try ServiceClient(baseURL:base,token:"tms_synthetic-peer")
  func mode(_ name:String)async throws{let _:EmptyResponse=try await client.request("__fixture_mode",method:"POST",body:client.json(["mode":name]))}
  func release()async throws{let _:EmptyResponse=try await client.request("__fixture_release",method:"POST",body:Data("{}".utf8))}
  func entered()async throws {
   struct State:Decodable,Sendable{var entered:Bool}
   for _ in 0..<200{let value:State=try await client.request("__fixture_state");if value.entered{return};try await Task.sleep(for:.milliseconds(10))}
   throw WorkspaceError.server("Synthetic HTTP barrier was not reached")
  }
  let model=AgentConnectionsModel()
  check(!model.hasConnectionSnapshot,"A new manager does not claim a verified zero count")
  await model.activate(owner:owner,client:client,agentID:"tormie",accountLibrary:true)
  check(model.presets.count==1 && model.connections.count==1,"The native model loads both real HTTP catalog and account routes")
  try await mode("hold_first")
  let obsolete=Task{await model.reload()};try await entered()
  await model.reload();try await release();await obsolete.value
  check(model.connections.first?.name=="Synthetic current snapshot","An older refresh cannot overwrite the latest connection snapshot")
  try await mode("catalog_error");await model.reload()
  check(model.presets.count==1 && model.presetsError != nil,"A failed catalog refresh retains the last verified service directory and exposes retry")
  try await mode("hold_first")
  let beforeAdd=Task{await model.reload()};try await entered()
  let added=await model.add(name:"Synthetic new connector",url:"https://synthetic.invalid/mcp",authType:"none",token:"")
  try await release();await beforeAdd.value
  check(added != nil && model.connections.contains{$0.id=="10000000-0000-4000-8000-000000000002"},"A pre-connect response cannot erase a newly confirmed connection")
  try await mode("hold_first")
  let cancelled=Task{await model.reload()};try await entered();cancelled.cancel();try await release();await cancelled.value
  check(!model.loading,"Cancelling a visible refresh clears its loading state")
  try await mode("hold_first")
  let retired=Task{await model.reload()};try await entered()
  await model.activate(owner:peer,client:peerClient,agentID:"tormie",accountLibrary:true)
  try await release();await retired.value
  check(model.connections.first?.name=="Synthetic peer","A retired account cannot replace another account’s connection state")
  model.deactivate()
  check(model.connections.isEmpty && model.presets.isEmpty && model.client==nil && !model.hasConnectionSnapshot,"Retiring the manager clears all account-owned metadata")
  try await mode("connections_error")
  await model.activate(owner:owner,client:client,agentID:"tormie",accountLibrary:true)
  check(!model.hasConnectionSnapshot && model.error != nil,"An initial HTTP failure cannot become a successful empty connection snapshot")
  check(model.presets.count==1 && model.presetsError==nil,"A valid service directory remains usable when only account metadata fails")
  try await mode("empty");await model.reload()
  check(model.hasConnectionSnapshot && model.connections.isEmpty && model.error==nil,"A successful empty HTTP response establishes a verified zero count")
  try await mode("normal")
  var currentOwner=owner
  let originalEpoch=UUID();var currentEpoch=originalEpoch
  await model.activate(owner:owner,client:client,agentID:"tormie",accountLibrary:true,ownerIsCurrent:{currentOwner==owner && currentEpoch==originalEpoch})
  guard let oldConnection=model.connections.first,let oldTool=oldConnection.tools.first else{throw WorkspaceError.invalidResponse}
  check(model.isBound(owner:owner),"A live account binding is usable before retirement")
  currentOwner=peer
  currentEpoch=UUID()
  check(!model.isBound(owner:owner) && model.boundOwnerKey==nil,"Replacing the root model cannot leave its former account binding usable")
  currentOwner=owner;currentEpoch=UUID()
  check(!model.isBound(owner:owner) && model.boundOwnerKey==nil,"Logging back into the same account cannot revive an older screen’s activation")
  struct Counts:Decodable,Sendable{var reads:Int;var mutations:Int}
  let before:Counts=try await client.request("__fixture_state")
  let retiredAdd=await model.add(name:"Synthetic retired form",url:"https://synthetic.invalid/mcp",authType:"none",token:"")
  let retiredRetry=await model.retry(oldConnection)
  let retiredPolicy=await model.policy(oldConnection,enabled:false,tools:[])
  let retiredCall=await model.call(connectionID:oldConnection.id,tool:oldTool,arguments:"{}")
  await model.disconnect(oldConnection);await model.reload()
  let after:Counts=try await client.request("__fixture_state")
  check(retiredAdd==nil && retiredRetry==nil && !retiredPolicy && retiredCall==nil,"Queued actions on a retired screen cannot start another owned operation")
  check(after.mutations==0 && after.reads==before.reads,"A retired screen dispatches neither HTTP mutations nor refreshes")
  print("\(checks) Connect Apps HTTP lifecycle checks, \(failures) failures")
  if failures>0{exit(1)}
 }
}
