import Foundation

@main struct AgentSpaceModelTests {
 @MainActor static func main()async throws {
  var checks=0
  func check(_ value:Bool,_ text:String){checks+=1;if !value{print("FAIL \(text)");exit(1)}}
  let base=URL(string:CommandLine.arguments[1])!
  let ownerClient=try ServiceClient(baseURL:base,token:"tms_synthetic-space-session")
  let peerClient=try ServiceClient(baseURL:base,token:"tms_synthetic-peer-session")
  let slow=try ServiceClient(baseURL:base,token:"tms_synthetic-slow-session")
  let a:AuthResponse=try await ownerClient.request("auth/session"),b:AuthResponse=try await peerClient.request("auth/session")
  guard let firstUser=a.user,let secondUser=b.user else{throw WorkspaceError.notAuthenticated}
  let owner=try WorkspaceIdentity(baseURL:base,userID:firstUser.id),peer=try WorkspaceIdentity(baseURL:base,userID:secondUser.id)
  let root=FileManager.default.temporaryDirectory.appendingPathComponent("agent-model-"+UUID().uuidString)
  defer{try? FileManager.default.removeItem(at:root)}
  let model=AgentSpaceModel(disk:AgentSpaceDisk(root:root))
  let old=Task{await model.activate(owner:owner,client:slow)}
  try await Task.sleep(for:.milliseconds(30))
  await model.activate(owner:peer,client:peerClient)
  await old.value
  check(model.document.soul=="PEER_ONLY_SOUL","A former account’s delayed load cannot replace the active space")
  await model.activate(owner:owner,client:ownerClient)
  check(model.agents.count==2&&model.document.memory.count==1,"The shared Agent module returns owned agents and curated Memory")
  var schedule=AgentTaskDraft()
  schedule.title="A synthetic draft";schedule.prompt="Suggest a writing exercise."
  schedule.rrule="DTSTART;TZID=Asia/Shanghai:20991201T090000\nRRULE:FREQ=DAILY;COUNT=1"
  check(await model.saveTask(schedule),"Create a one-time schedule")
  let review=AgentSpaceModel(disk:AgentSpaceDisk(root:root))
  await review.openTaskReview(owner:owner,client:ownerClient)
  check(review.tasks.first(where:{$0.id==schedule.id})?.card?.state=="draft","Read a fresh draft from the service")
  var approval=review.tasks.first(where:{$0.id==schedule.id})!.draft;approval.enabled=true
  check(await review.saveTask(approval),"Enable the reviewed version")
  check(!(await model.saveTask(model.tasks.first(where:{$0.id==schedule.id})!.draft)),"A stale draft cannot replace an enabled task")
  await model.reload()
  check(model.tasks.first(where:{$0.id==schedule.id})?.card?.state=="active","Reload the current task after a conflict")
  var pause=model.tasks.first(where:{$0.id==schedule.id})!.draft;pause.enabled=false
  check(await model.saveTask(pause),"Pause a schedule")
  check(model.tasks.first(where:{$0.id==schedule.id})?.card?.state=="paused","A paused task is distinct from a new draft")
  check(await model.removeTask(schedule.id),"Remove a scheduled task")
  await review.reload()
  check(!review.tasks.contains(where:{$0.id==schedule.id}) && review.tasks.contains(where:{$0.rrule==nil}),"Review excludes removed tasks")
  review.deactivate()
  var follow=AgentTaskDraft(title:"Synthetic follow-up",prompt:"Report a useful next step.")
  follow.trigger="note.created"
  check(await model.saveTask(follow),"Save a paused note trigger without processing notes")
  await model.reload()
  var confirmed=model.tasks.first(where:{$0.id==follow.id})!.draft
  check(confirmed.trigger=="note.created" && !confirmed.enabled,"Preserve trigger and paused state through reload")
  confirmed.enabled=true
  check(await model.saveTask(confirmed),"Enable an explicitly reviewed note trigger")
  var stopped=model.tasks.first(where:{$0.id==follow.id})!.draft
  stopped.enabled=false
  check(await model.saveTask(stopped),"Pause a note trigger without turning it into a clock schedule")
  check(await model.removeTask(follow.id),"Remove the synthetic follow-up")
  let before=model.document.version
  var edited=model.document;edited.prompt="A synthetic native edit."
  check(await model.commit(edited),"Native edits save through the real local module")
  check(model.document.version==before+1 && !model.dirty,"The acknowledged version becomes the clean baseline")
  let custom=model.agents.first{$0.id != "tormie"}!
  await model.activate(owner:owner,client:ownerClient,agentID:custom.id)
  check(model.document.memory.isEmpty&&model.document.prompt.isEmpty,"Switching agents cannot inherit another agent’s instructions or Memory")
  var task=AgentTaskDraft();task.agentID=custom.id;task.title="A custom agent’s task";task.prompt="A synthetic task prompt."
  check(await model.saveTask(task),"A non-default agent can create a paused task")
  check(model.tasks.first?.draft.agentID==custom.id,"Task decoding preserves its Agent identity")
  var taskEdit=model.tasks.first!.draft;taskEdit.enabled=true
  check(await model.saveTask(taskEdit),"A non-default agent can enable its own task")
  taskEdit=model.tasks.first!.draft;taskEdit.enabled=false
  check(await model.saveTask(taskEdit),"A non-default agent can pause its own task")
  await model.activate(owner:owner,client:ownerClient)
  check(model.document.prompt=="A synthetic native edit.","Returning to an agent restores its own saved configuration")
  let transitioning=Task{await model.activate(owner:peer,client:slow)}
  await Task.yield()
  check(model.agents.isEmpty&&model.document.memory.isEmpty,"Switching account clears the former account’s visible agents and Memory before loading")
  transitioning.cancel();await transitioning.value
  await model.activate(owner:owner,client:ownerClient)
  let cached=model.document
  var remote=(try await ownerClient.agentSpace()).space;remote.soul="A changed synthetic service version."
  _=try await ownerClient.saveAgentSpace(remote)
  var stale=cached;stale.soul="A retained native draft."
  check(!(await model.commit(stale))&&model.incoming != nil,"Concurrent saves retain the draft and expose a reviewable newer version")
  await model.rebaseDraft()
  check(await model.save(),"An explicit rebase can save as a new version")
  struct Counts:Decodable,Sendable{var providerCalls:Int;var slowTaskRequests:Int;var slowDocumentRequests:Int;var slowDirectoryRequests:Int}
  let count:Counts=try await ownerClient.request("__fixture_counts")
  check(count.providerCalls==0,"Opening and editing spaces never call a model")
  let delayed=AgentSpaceModel(disk:DelayedSpaceDisk(root:root.appendingPathComponent("delayed")))
  await delayed.activate(owner:owner,client:ownerClient)
  let peerBefore=try await peerClient.agentSpace().space.version
  var pending=delayed.document;pending.prompt="An old screen’s in-flight local draft."
  let commit=Task{await delayed.commit(pending)}
  try await Task.sleep(for:.milliseconds(20))
  await delayed.activate(owner:peer,client:peerClient)
  _=await commit.value
  let peerAfter=try await peerClient.agentSpace().space.version
  check(peerBefore==peerAfter,"An old commit cannot start a write in the next account after awaiting disk")
  for token in ["tms_synthetic-directory-failure","tms_synthetic-activity-failure"] {
   let auxiliary=try ServiceClient(baseURL:base,token:token)
   await model.activate(owner:owner,client:auxiliary)
   check(model.serviceAvailable && !model.loading && model.document.version>0,"Auxiliary failures leave the acknowledged Space usable")
   check(model.error != nil,"An auxiliary failure exposes a retry instead of pretending everything refreshed")
   var usable=model.document;usable.prompt="A synthetic edit after an auxiliary failure."
   check(await model.commit(usable),"An auxiliary failure does not block explicit Space saves")
  }
  let slowDirectory=try ServiceClient(baseURL:base,token:"tms_synthetic-directory-slow")
  let firstDirectoryCount:Counts=try await ownerClient.request("__fixture_counts")
  var directoryFinished=false
  let opening=Task{await model.activate(owner:owner,client:slowDirectory);directoryFinished=true}
  await Task.yield()
  for _ in 0..<100 {
   let counts:Counts=try await ownerClient.request("__fixture_counts")
   if counts.slowDirectoryRequests>firstDirectoryCount.slowDirectoryRequests && model.serviceAvailable && !model.loading {break}
   try await Task.sleep(for:.milliseconds(10))
  }
  check(model.serviceAvailable && !model.loading && !directoryFinished,"The Space opens before a slow directory finishes")
  opening.cancel();await opening.value
  check(!model.loading,"Cancelling a same-screen refresh cannot leave Opening space stuck")
  let cancelledOpening=Task{await model.activate(owner:owner,client:slow)}
  try await Task.sleep(for:.milliseconds(30))
  cancelledOpening.cancel();await cancelledOpening.value
  check(!model.loading,"Cancelling the initial document fetch also releases the opening state")
  check(model.error != nil,"An interrupted initial load exposes a reachable retry")
  let retired=Task{await model.activate(owner:owner,client:slow)}
  try await Task.sleep(for:.milliseconds(30))
  let newest=Task{await model.activate(owner:owner,client:slow)}
  try await Task.sleep(for:.milliseconds(30))
  retired.cancel();await retired.value
  check(model.loading,"A retired activation cannot clear the newer activation’s loading state")
  await newest.value
  let slowTasks=try ServiceClient(baseURL:base,token:"tms_synthetic-tasks-slow")
  let refreshingTasks=Task{await model.activate(owner:owner,client:slowTasks)}
  var sawSlowTaskRequest=false
  for _ in 0..<100 {
   let counts:Counts=try await ownerClient.request("__fixture_counts")
   if counts.slowTaskRequests>0 {sawSlowTaskRequest=true;break}
   try await Task.sleep(for:.milliseconds(10))
  }
  check(sawSlowTaskRequest,"The stale activity response is genuinely pending before the new save")
  var newTask=AgentTaskDraft();newTask.title="Synthetic task saved during refresh";newTask.prompt="Keep this newly acknowledged task."
  check(await model.saveTask(newTask),"Activity can save while its earlier list refresh is pending")
  await refreshingTasks.value
  check(model.tasks.contains{$0.id==newTask.id},"A stale activity snapshot cannot erase a task saved while it was loading")
  await model.activate(owner:owner,client:ownerClient)
  check(model.error==nil && model.serviceAvailable && !model.loading,"A retry restores the complete Space after an auxiliary error")
  let auxiliaryDirectoryCount:Counts=try await ownerClient.request("__fixture_counts")
  let auxiliarySave=Task{await model.activate(owner:owner,client:slowDirectory)}
  await Task.yield()
  for _ in 0..<100 {
   let counts:Counts=try await ownerClient.request("__fixture_counts")
   if counts.slowDirectoryRequests>auxiliaryDirectoryCount.slowDirectoryRequests && model.serviceAvailable && !model.loading{break}
   try await Task.sleep(for:.milliseconds(10))
  }
  var saveDuringAuxiliary=model.document;saveDuringAuxiliary.prompt="A synthetic save during auxiliary loading."
  check(await model.commit(saveDuringAuxiliary),"Saving the open document does not cancel its auxiliary refresh")
  await auxiliarySave.value
  check(model.agents.count==2 && !model.tasks.isEmpty,"Directory and activity still arrive after a document save")
  let renameDirectoryCount:Counts=try await ownerClient.request("__fixture_counts")
  let directoryRename=Task{await model.activate(owner:owner,client:slowDirectory)}
  await Task.yield()
  for _ in 0..<100 {
   let counts:Counts=try await ownerClient.request("__fixture_counts")
   if counts.slowDirectoryRequests>renameDirectoryCount.slowDirectoryRequests && model.serviceAvailable && !model.loading{break}
   try await Task.sleep(for:.milliseconds(10))
  }
  var renamedDuringDirectory=model.document;renamedDuringDirectory.profile.name="Synthetic renamed during directory load"
  check(await model.commit(renamedDuringDirectory),"A profile rename can finish while the directory is pending")
  await directoryRename.value
  check(model.agents.count==2 && model.agents.first{$0.id=="tormie"}?.name==renamedDuringDirectory.profile.name,"A delayed directory retains other Agents and the newly acknowledged name")
  let slowDocument=try ServiceClient(baseURL:base,token:"tms_synthetic-document-slow")
  await model.activate(owner:owner,client:slowDocument)
  let documentCount:Counts=try await ownerClient.request("__fixture_counts")
  let staleRead=Task{await model.reload()}
  var sawDocumentRead=false
  for _ in 0..<100 {
   let counts:Counts=try await ownerClient.request("__fixture_counts")
   if counts.slowDocumentRequests>documentCount.slowDocumentRequests{sawDocumentRead=true;break}
   try await Task.sleep(for:.milliseconds(10))
  }
  check(sawDocumentRead,"The stale document response is genuinely pending before the new save")
  var savedDuringRead=model.document;savedDuringRead.prompt="A synthetic save while an older document read is pending."
  check(await model.commit(savedDuringRead),"A document save can retire an older pending refresh")
  let acknowledged=model.document
  await staleRead.value
  check(model.document==acknowledged && model.baseline==acknowledged && !model.loading,"An old document response cannot roll back a successful save")
  let olderRefresh=Task{await model.reload()}
  try await Task.sleep(for:.milliseconds(40))
  let newerRefresh=Task{await model.reload()}
  await olderRefresh.value
  check(model.loading,"An earlier same-activation refresh cannot clear the newest request’s loading state")
  await newerRefresh.value
  check(!model.loading && !model.dirty && model.document.version==acknowledged.version && model.document.prompt==acknowledged.prompt && model.document.profile==acknowledged.profile,"The newest same-activation refresh completes normally")

  guard let task=model.tasks.first else{throw WorkspaceError.server("Synthetic task is missing")}
  let run=await model.runTask(task.id,key:UUID().uuidString)
  let history=try await model.history(task.id)
  check(run?.kind=="scheduled" && run?.id != nil && history.filter{$0.run.id==run?.id}.count==1,
    "Run now returns the exact admitted occurrence that task history later reconciles")
  print("\(checks) agent space model checks, 0 failures")
 }
}

actor DelayedSpaceDisk:AgentSpacePersistence {
 let inner:AgentSpaceDisk
 init(root:URL){inner=AgentSpaceDisk(root:root)}
 func begin(owner:WorkspaceIdentity,agentID:String)async->UUID{await inner.begin(owner:owner,agentID:agentID)}
 func load(owner:WorkspaceIdentity,agentID:String)async throws->AgentSpaceCached?{try await inner.load(owner:owner,agentID:agentID)}
 func save(owner:WorkspaceIdentity,draft:AgentSpaceDocument,baseline:AgentSpaceDocument,revision:Int,agentID:String,session:UUID?)async throws{
  try await Task.sleep(for:.milliseconds(150))
  try await inner.save(owner:owner,draft:draft,baseline:baseline,revision:revision,agentID:agentID,session:session)
 }
}
