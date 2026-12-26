import Foundation
import Observation

@MainActor @Observable final class AgentSpaceModel {
 var document=AgentSpaceDocument.empty
 var baseline=AgentSpaceDocument.empty
 var incoming:AgentSpaceDocument?
 var pendingUpdate:AgentSpacePendingUpdate?
 var runtime:AgentSpaceRuntime?
 var agents:[AgentIdentity]=[]
 var tasks:[AgentSpaceTask]=[]
 var tasksPaused=false
 var tasksReady=false
 var agentID="tormie"
 var loading=false
 var busy=false
 var serviceAvailable=false
 var hasLocalCopy=false
 var error:String?
 private(set) var client:ServiceClient?
 private(set) var owner:WorkspaceIdentity?
 @ObservationIgnored private static let sharedDisk=AgentSpaceDisk.shared
 @ObservationIgnored private let disk:any AgentSpacePersistence
 @ObservationIgnored private var generation=UUID()
 @ObservationIgnored private var active=false
 @ObservationIgnored private var lease:UUID?
 @ObservationIgnored private var revision=0
 @ObservationIgnored private var directoryRevision=0
 @ObservationIgnored private var taskRevision=0
 @ObservationIgnored private var documentRevision=0
 @ObservationIgnored private var reloadRequest=UUID()
 var dirty:Bool {document != baseline}
 var isRemote:Bool {runtime?.location == "mac"}
 var pendingStatus:String? {
  guard let pendingUpdate else{return nil}
  switch pendingUpdate.status {
  case "queued":return "Waiting for Mac acknowledgement"
  case "applying":return "Mac is applying this change"
  case "conflict":return "Mac settings changed. Review your draft."
  case "failed":return "Mac couldn’t apply this change. Your draft stays here."
  case "uncertain":return "Mac acknowledgement is unavailable. Your draft stays here."
  default:return nil
  }
 }
 init(disk:(any AgentSpacePersistence)?=nil){self.disk=disk ?? Self.sharedDisk}
 func activate(owner:WorkspaceIdentity?,client:ServiceClient?,agentID:String="tormie")async {
  let previousOwner=self.owner,previousLease=lease,previousID=self.agentID,previousDraft=document,previousBaseline=baseline,previousRevision=revision+1
  let preservePrevious=active && (hasLocalCopy || serviceAvailable || dirty)
  generation=UUID();let stamp=generation
  var handedToReload=false
  defer{if !handedToReload && generation==stamp{loading=false;if Task.isCancelled && active && !serviceAvailable{error="Opening this space was interrupted. Try again."}}}
  active=owner != nil && client != nil
  self.owner=owner;self.client=client;self.agentID=agentID
  document = .empty;baseline = .empty;incoming=nil;runtime=nil;pendingUpdate=nil;agents=[];tasks=[];tasksPaused=false;tasksReady=false;error=nil;hasLocalCopy=false;serviceAvailable=false;revision=0;busy=false;loading=true
  if preservePrevious,let previousOwner,let previousLease {
   try? await disk.save(owner:previousOwner,draft:previousDraft,baseline:previousBaseline,revision:previousRevision,agentID:previousID,session:previousLease)
  }
  guard generation==stamp,!Task.isCancelled else{return}
  guard active,let owner else{loading=false;return}
  lease=await disk.begin(owner:owner,agentID:agentID)
  guard current(stamp)else{return}
  do {
   if let saved=try await disk.load(owner:owner,agentID:agentID),current(stamp){document=saved.draft;baseline=saved.baseline;hasLocalCopy=true}
  }catch{if current(stamp){self.error="The local space draft couldn’t be opened. Its file has not been removed."}}
  guard current(stamp)else{return}
  handedToReload=true
  await reload()
 }
 // A review sheet is read-only with respect to the Agent settings draft.
 // Opening it must not take the disk lease from a settings editor.
 func openTaskReview(owner:WorkspaceIdentity?,client:ServiceClient?,agentID:String="tormie")async {
  deactivate()
  self.agentID=agentID
  lease=nil
  self.owner=owner;self.client=client;active=owner != nil && client != nil
  await reload()
 }
 func deactivate(){active=false;generation=UUID();client=nil;owner=nil;document = .empty;baseline = .empty;incoming=nil;runtime=nil;pendingUpdate=nil;agents=[];tasks=[];tasksPaused=false;tasksReady=false;busy=false;loading=false;error=nil;hasLocalCopy=false;serviceAvailable=false}
 private func current(_ stamp:UUID)->Bool {active && generation==stamp && !Task.isCancelled}
 private func keepDraft()async {
  guard let owner,let lease else{return}
  revision+=1;let number=revision,stamp=generation,id=agentID,draft=document,saved=baseline
  do {
   try await disk.save(owner:owner,draft:draft,baseline:saved,revision:number,agentID:id,session:lease)
   if current(stamp){hasLocalCopy=true}
  }catch{if current(stamp){self.error="This draft couldn’t be kept on this device. Keep the editor open and try again."}}
 }
 func reload()async {
  guard let client,owner != nil else{return}
  let stamp=generation,id=agentID,request=UUID(),documentStamp=documentRevision
  reloadRequest=request
  loading=true
  // Cancellation retires this request, but must not strand the same screen in
  // its disabled opening state. A newer activation still owns its own flag.
  defer{if active && generation==stamp && reloadRequest==request{loading=false;if Task.isCancelled && !serviceAvailable{error="Opening this space was interrupted. Try again."}}}
  do {
   // Swift 6.3 can corrupt async-let teardown for these large response values
   // (swiftlang/swift#87481). Keep the settings fetches structured and sequential.
   let response=try await client.agentSpace(agentID:id)
   guard current(stamp),reloadRequest==request,documentRevision==documentStamp else{return}
   guard response.space.version >= baseline.version else{return}
   let acknowledgesDraft=response.pendingUpdate?.status == "applied"
    && document.prompt == response.space.prompt && document.profile.name == response.space.profile.name
   if !dirty || acknowledgesDraft {document=response.space;baseline=response.space;incoming=nil}
   else if response.space.version != baseline.version {incoming=response.space}
   runtime=response.runtime;pendingUpdate=response.pendingUpdate;serviceAvailable=true;error=nil;loading=false
   await keepDraft()
   guard current(stamp),reloadRequest==request else{return}
   // The selected Space is usable as soon as its own document arrives.
   // Directory/task failures must not hide an acknowledged document or block
   // Continue, editing, or the retry control.
   do {
    let directoryStamp=directoryRevision
    let list=try await client.agents()
    guard current(stamp),reloadRequest==request else{return}
    if directoryRevision==directoryStamp{agents=list}
    else {
     // Keep the full directory while retaining names/Agents acknowledged by a
     // write that finished after this list request began.
     let acknowledged=agents
     agents=list.map{agent in
      var value=acknowledged.first{$0.id==agent.id} ?? agent
      if value.id==id{value.name=baseline.profile.name}
      return value
     }
     agents.append(contentsOf:acknowledged.filter{saved in !list.contains{$0.id==saved.id}})
    }
    let taskStamp=taskRevision
    let taskList=response.runtime?.location == "mac" ? AgentTasksResponse(tasks:[]) : try await client.agentTaskList(agentID:id)
    guard current(stamp),reloadRequest==request else{return}
    if taskRevision==taskStamp{tasks=taskList.all;tasksPaused=taskList.paused==true;tasksReady=true}
   }catch {
    if current(stamp),reloadRequest==request{self.error="This space is open. The Agent list or activity couldn’t refresh. Try again."}
   }
  }catch {
   if current(stamp),reloadRequest==request,documentRevision==documentStamp{serviceAvailable=false;self.error="The agent space couldn’t be reached. Your local edits stay here. Check the service or try again."}
  }
 }
 func commit(_ value:AgentSpaceDocument)async->Bool {
  guard active,!busy,let client,owner != nil else{return false}
  let stamp=generation,id=agentID
  retireDocumentRead();busy=true;document=value;error=nil
  await keepDraft()
  guard current(stamp)else{return false}
  return await push(value,client:client,id:id,stamp:stamp)
 }
 func save()async->Bool {
  guard active,!busy,let client,owner != nil else{return false}
  let stamp=generation,id=agentID,value=document
  retireDocumentRead();busy=true;error=nil
  return await push(value,client:client,id:id,stamp:stamp)
 }
 private func retireDocumentRead(){documentRevision+=1;loading=false}
 private func push(_ value:AgentSpaceDocument,client:ServiceClient,id:String,stamp:UUID)async->Bool {
  defer{if generation==stamp{busy=false}}
  guard current(stamp)else{return false}
  do {
   let response=try await client.saveAgentSpace(value,agentID:id)
   guard current(stamp)else{return false}
   let renamed=baseline.profile.name != response.space.profile.name
   retireDocumentRead();baseline=response.space;incoming=nil;serviceAvailable=true;runtime=response.runtime;pendingUpdate=response.pendingUpdate
   if let pending=response.pendingUpdate,pending.status != "applied" {
    document=value;document.version=response.space.version;document.updatedAt=response.space.updatedAt
   }else{document=response.space}
   if renamed{directoryRevision+=1}
   agents=agents.map{agent in var next=agent;if agent.id==id{next.name=response.space.profile.name};return next}
   await keepDraft();return current(stamp)
  }catch {
   guard current(stamp)else{return false}
   self.error=error.localizedDescription
   if let latest=try? await client.agentSpace(agentID:id),current(stamp),latest.space.version != baseline.version {incoming=latest.space}
   await keepDraft();return false
  }
 }
 func useLatest()async {guard let incoming else{return};document=incoming;baseline=incoming;self.incoming=nil;error=nil;await keepDraft()}
 func rebaseDraft()async {guard let incoming else{return};baseline=incoming;document.version=incoming.version;document.updatedAt=incoming.updatedAt;self.incoming=nil;error=nil;await keepDraft()}
 func createAgent(name:String,id:String)async->String? {
  guard active,!busy,let client else{return nil}
  let stamp=generation;busy=true;defer{if current(stamp){busy=false}}
  do {let value=try await client.createAgent(name:name,id:id);guard current(stamp)else{return nil};directoryRevision+=1;agents.append(value);return value.id}
  catch{if current(stamp){self.error=error.localizedDescription};return nil}
 }
 func saveTask(_ value:AgentTaskDraft)async->Bool {
  guard active,!busy,let client,value.agentID==agentID else{return false}
  let stamp=generation;busy=true;defer{if current(stamp){busy=false}}
  do {
   let saved=try await client.saveAgentTask(value)
   guard current(stamp)else{return false}
   taskRevision+=1
   tasks.removeAll{$0.id==saved.id};tasks.insert(saved,at:0);error=nil;return true
  }catch{if current(stamp){self.error=error.localizedDescription};return false}
 }
 func removeTask(_ id:String)async->Bool {
  guard active,!busy,let client,tasks.contains(where:{$0.id==id}) else{return false}
  let stamp=generation;busy=true;defer{if current(stamp){busy=false}}
  do {
   try await client.removeAgentTask(id,agentID:agentID)
   guard current(stamp)else{return false}
   taskRevision+=1;tasks.removeAll{$0.id==id};error=nil;return true
  }catch{if current(stamp){self.error=error.localizedDescription};return false}
 }
 func history(_ id:String)async throws->[AgentTaskOccurrence] {
  guard active,let client else{throw CancellationError()}
  let stamp=generation
  let rows=try await client.agentTaskHistory(id,agentID:agentID)
  guard current(stamp)else{throw CancellationError()}
  return rows
 }
 func runTask(_ id:String,key:String)async->ServiceRun? {
  guard active,!busy,let client else{return nil};let stamp=generation,agent=agentID
  busy=true;defer{if current(stamp){busy=false}}
  do{let run=try await client.runAgentTask(id,key:key,agentID:agent,expectedVersion:tasks.first{$0.id==id && $0.rrule != nil}?.version);guard current(stamp)else{return nil};await reload();return current(stamp) ? run:nil}
  catch{if current(stamp){self.error=error.localizedDescription};return nil}
 }
 func cancelRun(_ id:String)async {
  guard active,let client else{return};let stamp=generation
  do{try await client.cancelAgentTaskRun(id);if current(stamp){await reload()}}
  catch{if current(stamp){self.error=error.localizedDescription}}
 }
}

@MainActor @Observable final class AgentPreviousConversationModel {
 private(set) var owner:WorkspaceIdentity?
 private(set) var messages:[ServiceMessage]=[]
 private(set) var nextCursor:String?
 private(set) var loading=false
 private(set) var error:String?
 private(set) var conversationID:String?
 @ObservationIgnored private var client:ServiceClient?
 @ObservationIgnored private var agentID="tormie"
 @ObservationIgnored private var generation=UUID()
 func deactivate(){generation=UUID();owner=nil;client=nil;messages=[];nextCursor=nil;conversationID=nil;loading=false;error=nil}
 func activate(owner:WorkspaceIdentity?,client:ServiceClient?,agentID:String,sharedConversationID:String?)async {
  deactivate();self.owner=owner;self.client=client;self.agentID=agentID
  guard owner != nil,let client else{return}
  let stamp=generation;loading=true
  defer{if generation==stamp{loading=false}}
  do {
   let conversation=try await client.agentConversation(agentID:agentID)
   guard generation==stamp,!Task.isCancelled else{return}
   // The primary alias now names the mounted shared conversation. It is never
   // presented as an older separate thread or copied into this history view.
   guard conversation.id != sharedConversationID else{return}
   conversationID=conversation.id
   try await page(cursor:nil,stamp:stamp)
  }catch{if generation==stamp,!Task.isCancelled{self.error="Earlier messages couldn’t be reached."}}
 }
 func loadEarlier()async {
  guard !loading,let nextCursor else{return}
  let stamp=generation;loading=true;error=nil
  defer{if generation==stamp{loading=false}}
  do{try await page(cursor:nextCursor,stamp:stamp)}catch{if generation==stamp,!Task.isCancelled{self.error="Earlier messages couldn’t be reached. Try again."}}
 }
 private func page(cursor:String?,stamp:UUID)async throws {
  guard let client,let conversationID else{return}
  let page=try await client.messages(cursor:cursor,conversationID:conversationID)
  guard generation==stamp,!Task.isCancelled else{return}
  guard page.conversationID==nil || page.conversationID==conversationID,
   page.messages.allSatisfy({($0.conversationID==nil || $0.conversationID==conversationID) && ($0.agentID==nil || $0.agentID==agentID)}) else{throw WorkspaceError.invalidResponse}
  var values=Dictionary(uniqueKeysWithValues:messages.map{($0.id,$0)})
  for message in page.messages{values[message.id]=message}
  messages=values.values.sorted{$0.createdAt < $1.createdAt || ($0.createdAt==$1.createdAt && $0.id<$1.id)}
  nextCursor=page.nextCursor;error=nil
 }
}

extension AgentSpaceModel {
  func localizedPendingStatus(_ language: InterfaceLanguage) -> String? {
    guard let pendingUpdate else { return nil }
    switch pendingUpdate.status {
    case "queued": return language.text(.iosSpacePendingQueued)
    case "applying": return language.text(.iosSpacePendingApplying)
    case "conflict": return language.text(.iosSpacePendingConflict)
    case "failed": return language.text(.iosSpacePendingFailed)
    case "uncertain": return language.text(.iosSpacePendingUncertain)
    default: return nil
    }
  }
  func localizedError(_ language: InterfaceLanguage) -> String? {
    localizedAgentSpaceError(error, language)
  }
}

extension AgentPreviousConversationModel {
  func localizedError(_ language: InterfaceLanguage) -> String? {
    localizedAgentSpaceError(error, language)
  }
}

func localizedAgentSpaceError(_ error: String?, _ language: InterfaceLanguage) -> String? {
  guard let error else { return nil }
  switch error {
  case "Opening this space was interrupted. Try again.":
    return language.text(.iosSpaceErrInterrupted)
  case "The local space draft couldn’t be opened. Its file has not been removed.":
    return language.text(.iosSpaceErrDraftOpen)
  case "This draft couldn’t be kept on this device. Keep the editor open and try again.":
    return language.text(.iosSpaceErrDraftKeep)
  case "This space is open. The Agent list or activity couldn’t refresh. Try again.":
    return language.text(.iosSpaceErrRefresh)
  case "The agent space couldn’t be reached. Your local edits stay here. Check the service or try again.":
    return language.text(.iosSpaceErrUnreachable)
  case "Earlier messages couldn’t be reached.":
    return language.text(.iosSpaceErrEarlier)
  case "Earlier messages couldn’t be reached. Try again.":
    return language.text(.iosSpaceErrEarlierRetry)
  default:
    return error
  }
}

extension Notification.Name {
  static let agentPlansChanged = Notification.Name("TormieAgentPlansChanged")
}
